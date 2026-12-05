// SMS to shop owners before their BikriPro subscription ends. Once a day (after `sms_send_hour`, Bangladesh time)
// every active shop with an owner phone whose paid-until date is exactly one of `sms_days` away gets one SMS.
// Each (shop, paid-until date, days) is sent at most once, so a restart or a second server never repeats it.
// The gateway is set in the admin panel: either a URL with {api_key}, {sender_id}, {number}, {message} and
// {sms_type}, called with GET (BulkSMSBD, MRAM…), or OneCodeSoft's Bulk SMS API v3 (POST JSON, bearer key).
import {textSettings} from './billing.mjs';

/**
 * Bangladeshi gateways (MRAM, BulkSMSBD and similar panels) answer HTTP 200 even when nothing was sent,
 * with an error code in the body: a bare number such as "1003", or JSON like {"response_code":1007}.
 * 202 / "SMS SUBMITTED" means accepted. Anything else is treated as sent.
 */
export function replyFailed(text) {
  const t = String(text || '').trim();
  if (t.charAt(0) === '{') {
    try {
      const j = JSON.parse(t);
      if (String(j.status).toLowerCase() === 'error' || j.success === false) return true;
      const rs = (j.data && j.data.results) || j.results;
      if (Array.isArray(rs) && rs.length && rs.every(r => /^(failed|blocked|spam|error|rejected)$/i.test(String(r.status)))) return true;
      if (String(j.status).toLowerCase() === 'success') return false;
    } catch { /* not JSON */ }
  }
  if (/^\d{4}$/.test(t) && t !== '0000') return true;
  const m = t.match(/"(?:response_code|code|status_code)"\s*:\s*"?(\d+)"?/i);
  if (m && m[1] !== '202' && m[1] !== '200' && /^1\d{3}$/.test(m[1])) return true;
  return /\b(invalid|insufficient|not found|error|failed|unauthori[sz]ed)\b/i.test(t) && !/submitted|success/i.test(t);
}
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const dhakaNow = (d = new Date()) => new Date(d.getTime() + 6 * 3600000); // read with getUTC*
const dayText = iso => { const [y, m, d] = String(iso).split('-').map(Number); return `${d} ${MONTHS[m - 1]} ${y}`; };

export function smsNumber(phone, format = 'intl') {
  let d = String(phone || '').replace(/\D/g, '');
  if (d.startsWith('880') && d.length === 13) d = d.slice(2);
  if (d.startsWith('80') && d.length === 12) d = d.slice(1);
  if (!/^01[3-9]\d{8}$/.test(d)) return '';
  return format === 'intl' ? '88' + d : d;
}

export const parseDays = text => [...new Set(String(text || '').split(/[,\s]+/).map(Number)
  .filter(n => Number.isInteger(n) && n >= 0 && n <= 60))].sort((a, b) => b - a);

export function fill(template, vars) {
  return String(template || '').replace(/\{(\w+)\}/g, (m, k) => Object.hasOwn(vars, k) ? String(vars[k]) : m).slice(0, 480);
}

function safeGatewayUrl(raw) {
  const url = new URL(raw);
  if (url.protocol !== 'https:' || url.username || url.password || !url.hostname.includes('.') ||
      /^(localhost|127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.)|\.(local|internal)$|:/.test(url.hostname)) {
    throw new Error('Only public HTTPS SMS gateways are allowed');
  }
  return url;
}

const isOcs = s => s.sms_provider === 'onecodesoft';
const ocsUrl = (s, path) => safeGatewayUrl(String(s.sms_ocs_base || '').replace(/\/+$/, '') + path);
const ocsHeaders = s => ({Authorization: 'Bearer ' + (s.sms_api_key || ''), Accept: 'application/json'});

/** OneCodeSoft Bulk SMS API v3: POST <base>/v3/send-sms, JSON {number, message, senderid}, the key as a bearer token. */
async function sendOcs(settings, number, message, fetchImpl) {
  if (!settings.sms_ocs_base) return {status: 'skipped', response: 'No OneCodeSoft base URL set'};
  if (!settings.sms_api_key) return {status: 'skipped', response: 'No API key set'};
  let url;
  try { url = ocsUrl(settings, '/v3/send-sms'); } catch (e) { return {status: 'failed', response: e.message}; }
  const body = {number, message, ...(String(settings.sms_sender_id || '').trim() ? {senderid: String(settings.sms_sender_id).trim()} : {})};
  try {
    const res = await fetchImpl(url, {method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15000),
      headers: {...ocsHeaders(settings), 'Content-Type': 'application/json'}, body: JSON.stringify(body)});
    const text = (await res.text()).slice(0, 300);
    return {status: !res.ok || replyFailed(text) ? 'failed' : 'sent', response: text};
  } catch (e) {
    return {status: 'unknown', response: 'No answer from the gateway: ' + String(e.message || e).slice(0, 150)};
  }
}

/** OneCodeSoft account balance: {balance, estimate_sms} or {error}. */
export async function ocsBalance(settings, {fetchImpl = globalThis.fetch} = {}) {
  if (!isOcs(settings)) return {error: 'Balance is only available for OneCodeSoft'};
  if (!settings.sms_ocs_base || !settings.sms_api_key) return {error: 'Save the OneCodeSoft base URL and API key first'};
  try {
    const res = await fetchImpl(ocsUrl(settings, '/v3/balance'), {method: 'GET', redirect: 'error', signal: AbortSignal.timeout(12000), headers: ocsHeaders(settings)});
    const text = await res.text();
    let j = null; try { j = JSON.parse(text); } catch { /* not JSON */ }
    if (res.ok && j && String(j.status).toLowerCase() !== 'error' && j.data && j.data.balance !== undefined)
      return {balance: Number(j.data.balance), estimate_sms: j.data.estimate_sms === undefined ? null : Number(j.data.estimate_sms)};
    return {error: String(j?.message || `The gateway answered ${res.status}`).slice(0, 200)};
  } catch (e) {
    return {error: 'No answer from the gateway: ' + String(e.message || e).slice(0, 150)};
  }
}

/** Send one SMS through the admin's gateway. {status: sent|failed|unknown, response}. */
export async function sendSms(settings, phone, message, {fetchImpl = globalThis.fetch} = {}) {
  // OneCodeSoft wants 8801XXXXXXXXX.
  const number = smsNumber(phone, isOcs(settings) ? 'intl' : settings.sms_number_format || 'intl');
  if (!number) return {status: 'skipped', response: 'Not a Bangladeshi mobile number'};
  if (isOcs(settings)) return sendOcs(settings, number, message, fetchImpl);
  if (!settings.sms_url) return {status: 'skipped', response: 'No SMS gateway set'};
  const vars = {api_key: settings.sms_api_key || '', sender_id: settings.sms_sender_id || '', number, message,
    sms_type: /[^\x00-\x7f]/.test(message) ? 'unicode' : 'text'};
  let url;
  try { url = safeGatewayUrl(String(settings.sms_url).replace(/\{(\w+)\}/g, (m, k) => Object.hasOwn(vars, k) ? encodeURIComponent(vars[k]) : m)); }
  catch (e) { return {status: 'failed', response: e.message}; }
  try {
    const res = await fetchImpl(url, {method: 'GET', redirect: 'error', signal: AbortSignal.timeout(12000)});
    const text = (await res.text()).slice(0, 300);
    return {status: !res.ok || replyFailed(text) ? 'failed' : 'sent', response: text};
  } catch (e) {
    // A timeout can follow a real send: never retried automatically.
    return {status: 'unknown', response: 'No answer from the gateway: ' + String(e.message || e).slice(0, 150)};
  }
}

export function reminderText(settings, shop, plan, daysLeft) {
  return fill(settings.sms_template, {
    shop: shop.name, address: shop.subdomain, date: dayText(shop.paid_until), days: daysLeft,
    amount: plan ? `Tk ${Number(plan.price).toLocaleString('en-IN')}` : '', plan: plan?.label || '',
  });
}

/** Run once a day. Returns what was sent (or would be sent, with dryRun). */
export async function runReminders(control, {now = new Date(), fetchImpl, force = false, dryRun = false} = {}) {
  const s = await textSettings(control);
  if (s.sms_enabled !== '1' && !dryRun) return {skipped: 'off'};
  const local = dhakaNow(now), today = local.toISOString().slice(0, 10);
  if (!force && !dryRun) {
    if (local.getUTCHours() < Number(s.sms_send_hour || 10)) return {skipped: 'too early'};
    if (s.sms_last_run === today) return {skipped: 'done today'};
    // Claim today's run (two servers or a restart never both send).
    const claim = await control.query(`update admin_settings set value=$1 where key='sms_last_run' and value is distinct from $1`, [today]);
    if (!claim.rowCount) return {skipped: 'done today'};
  }
  const days = parseDays(s.sms_days);
  if (!days.length) return {sent: []};
  const shops = (await control.query(`select s.subdomain, s.name, s.phone, s.plan, s.paid_until::text as paid_until,
      (s.paid_until - (now() at time zone 'Asia/Dhaka')::date) as days_left
    from shops s where s.status='active' and not s.lifetime and s.paid_until is not null and coalesce(s.phone,'') <> ''`)).rows;
  const plans = Object.fromEntries((await control.query('select code, label, price::float8 as price from plans')).rows.map(p => [p.code, p]));
  const out = [];
  for (const shop of shops) {
    const left = Number(shop.days_left);
    if (!days.includes(left)) continue;
    const message = reminderText(s, shop, plans[shop.plan], left);
    if (dryRun) { out.push({subdomain: shop.subdomain, days: left, message}); continue; }
    const row = await control.query(`insert into sms_reminders(subdomain, paid_until, days_before, phone, message, status)
      values($1,$2,$3,$4,$5,'sending') on conflict (subdomain, paid_until, days_before) do nothing returning id`,
      [shop.subdomain, shop.paid_until, left, shop.phone, message]);
    if (!row.rowCount) continue; // already sent for this date
    const r = await sendSms(s, shop.phone, message, {fetchImpl});
    await control.query('update sms_reminders set status=$2, response=$3 where id=$1', [row.rows[0].id, r.status, r.response]);
    out.push({subdomain: shop.subdomain, days: left, status: r.status});
  }
  return {sent: out};
}
