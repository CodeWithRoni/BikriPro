/**
 * SMS module. Every message is written to sms_logs; delivery goes through the shop's own SMS gateway,
 * set in Shop Setup → SMS (each shop uses its own gateway account and Sender ID):
 *   mram         MRAM (GET)                         — API key + Sender ID
 *   onecodesoft  OneCodeSoft Bulk SMS API v3 (POST)  — base URL from its dashboard + API key + Sender ID
 *   custom       any gateway: GET or POST, address / body / headers with {api_key} {sender_id} {number} {message} {sms_type}
 * Without a gateway nothing is sent (status "skipped"); a single-shop server may still use the old SMS_* .env.
 */
import env from '../config/env.js';
import { query } from '../config/db.js';
import * as settings from './settings.service.js';

function render(template, vars) {
  return String(template || '').replace(/\{(\w+)\}/g, (_, k) => (vars[k] !== undefined && vars[k] !== null ? vars[k] : ''));
}

/** Normalise BD numbers to 8801XXXXXXXXX. Returns null if invalid. */
function normalisePhone(phone) {
  if (!phone) return null;
  let p = String(phone).replace(/[^\d]/g, '');
  if (p.startsWith('01') && p.length === 11) p = `88${p}`;
  if (p.startsWith('1') && p.length === 10) p = `880${p}`;
  return /^8801[3-9]\d{8}$/.test(p) ? p : null;
}

/** Ready-made gateways. Anything else is "custom". */
const PRESETS = {
  mram: { method: 'GET', url: 'https://sms.mram.com.bd/smsapi?api_key={api_key}&type={sms_type}&contacts={number}&senderid={sender_id}&msg={message}&label=transactional', number_format: 'intl' },
  onecodesoft: { method: 'POST', body_type: 'json', path: '/v3/send-sms', body: '{"number":"{number}","message":"{message}","senderid":"{sender_id}"}', headers: 'Authorization: Bearer {api_key}\nAccept: application/json', number_format: 'intl' },
};

/** Only public HTTPS gateways (a shop must not make the server call its own network). */
function safeGatewayUrl(raw) {
  let url;
  try { url = new URL(raw); } catch { throw new Error('The SMS gateway address is not a valid web address'); }
  if (url.protocol !== 'https:' || url.username || url.password || !url.hostname.includes('.')
    || /^(localhost|127\.|0\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.)|\.(local|internal|localhost)$|^\[|:/.test(url.hostname)) {
    throw new Error('Only public HTTPS SMS gateways are allowed');
  }
  return url;
}

/** {placeholders} filled for where they go: a web address, a form body or JSON. */
function fill(tpl, vars, mode) {
  return String(tpl || '').replace(/\{(\w+)\}/g, (m, k) => {
    if (!Object.hasOwn(vars, k)) return m;
    const v = String(vars[k] ?? '');
    if (mode === 'url' || mode === 'form') return encodeURIComponent(v);
    if (mode === 'json') return JSON.stringify(v).slice(1, -1);
    return v;
  });
}

/**
 * Bangladeshi gateways (MRAM, BulkSMSBD and similar panels) answer HTTP 200 even when nothing was sent,
 * with an error code in the body: a bare number such as "1003", or JSON like {"response_code":1007}.
 * 202 / "SMS SUBMITTED" means accepted.
 */
function replyFailed(text) {
  const t = String(text || '').trim();
  if (t.charAt(0) === '{') {
    try {
      const j = JSON.parse(t);
      if (String(j.status).toLowerCase() === 'error' || j.success === false) return true;
      const rs = (j.data && j.data.results) || j.results;
      if (Array.isArray(rs) && rs.length && rs.every((r) => /^(failed|blocked|spam|error|rejected)$/i.test(String(r.status)))) return true;
      if (String(j.status).toLowerCase() === 'success') return false;
    } catch { /* not JSON */ }
  }
  if (/^\d{4}$/.test(t) && t !== '0000') return true;
  const m = t.match(/"(?:response_code|code|status_code)"\s*:\s*"?(\d+)"?/i);
  if (m && m[1] !== '202' && m[1] !== '200' && /^1\d{3}$/.test(m[1])) return true;
  return /\b(invalid|insufficient|not found|error|failed|unauthori[sz]ed)\b/i.test(t) && !/submitted|success/i.test(t);
}

/** The shop's gateway, with the preset filled in. null = no gateway. */
async function gateway() {
  const s = await settings.getAll({ includeSecret: true });
  const kind = s.sms_gateway || '';
  if (!kind) return null;
  const g = { kind, api_key: s.sms_api_key || '', sender_id: s.sms_sender_id || '', number_format: s.sms_number_format || 'intl',
    method: (s.sms_method || 'GET').toUpperCase(), url: s.sms_url || '', body: s.sms_body || '', body_type: s.sms_body_type || 'form', headers: s.sms_headers || '' };
  if (kind === 'mram') Object.assign(g, PRESETS.mram);
  if (kind === 'onecodesoft') {
    const base = String(s.sms_ocs_base || '').trim().replace(/\/+$/, '');
    Object.assign(g, PRESETS.onecodesoft, { url: base ? base + PRESETS.onecodesoft.path : '', base });
  }
  return g;
}

let fetchImpl = (...a) => globalThis.fetch(...a);
/** Tests replace the network with a fake. */
function setFetch(f) { fetchImpl = f || ((...a) => globalThis.fetch(...a)); }

async function dispatch(phone, message) {
  const g = await gateway();
  if (!g) {
    // Single-shop servers set up before Shop Setup → SMS existed
    const { provider, apiUrl, apiKey, senderId } = env.sms;
    if (provider === 'log' || !apiUrl) return { status: 'skipped', ref: 'No SMS gateway set (Shop Setup → SMS)' };
    if (provider === 'bulksmsbd') {
      const qs = new URLSearchParams({ api_key: apiKey, type: 'text', number: phone, senderid: senderId, message });
      const res = await fetchImpl(`${apiUrl}?${qs}`, { signal: AbortSignal.timeout(10000) });
      const text = (await res.text()).slice(0, 200);
      return { status: !res.ok || replyFailed(text) ? 'failed' : 'sent', ref: text };
    }
    const res = await fetchImpl(apiUrl, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` }, body: JSON.stringify({ to: phone, sender_id: senderId, message }), signal: AbortSignal.timeout(10000) });
    const text = (await res.text()).slice(0, 200);
    return { status: !res.ok || replyFailed(text) ? 'failed' : 'sent', ref: text };
  }
  if (!g.url) return { status: 'skipped', ref: g.kind === 'onecodesoft' ? 'Set the OneCodeSoft base URL' : 'Set the SMS gateway address' };
  if (!g.api_key && g.kind !== 'custom') return { status: 'skipped', ref: 'Set the SMS API key' };
  const number = g.number_format === 'local' ? phone.replace(/^88/, '') : phone;
  const vars = { api_key: g.api_key, sender_id: g.sender_id, number, message, sms_type: /[^\x00-\x7f]/.test(message) ? 'unicode' : 'text' };
  const url = safeGatewayUrl(fill(g.url, vars, 'url'));
  const headers = {};
  for (const line of String(g.headers || '').split(/\r?\n/)) {
    const i = line.indexOf(':');
    if (i < 1) continue;
    const k = line.slice(0, i).trim();
    if (k && !/^(content-type|host|content-length)$/i.test(k)) headers[k] = fill(line.slice(i + 1).trim(), vars, 'raw');
  }
  const init = { method: g.method === 'POST' ? 'POST' : 'GET', headers, redirect: 'error', signal: AbortSignal.timeout(12000) };
  if (init.method === 'POST') {
    let body = fill(g.body, vars, g.body_type === 'json' ? 'json' : 'form');
    if (g.body_type === 'json') {
      // leave out optional fields that are empty (e.g. no Sender ID)
      try { const o = JSON.parse(body); for (const k of Object.keys(o)) if (o[k] === '') delete o[k]; body = JSON.stringify(o); } catch { /* sent as typed */ }
      headers['Content-Type'] = 'application/json';
    } else headers['Content-Type'] = 'application/x-www-form-urlencoded';
    init.body = body;
  }
  let res;
  try { res = await fetchImpl(url, init); } catch (e) {
    // a timeout can follow a real send: logged as failed, never retried automatically
    throw new Error(`No answer from the gateway (the SMS may still arrive): ${String(e.message || e).slice(0, 120)}`);
  }
  const text = (await res.text()).slice(0, 300);
  if (!res.ok || replyFailed(text)) throw new Error(`Gateway: ${text.slice(0, 150) || `HTTP ${res.status}`}`);
  return { status: 'sent', ref: text.slice(0, 120) };
}

/** Account balance where the gateway tells it (OneCodeSoft). */
async function balance() {
  const g = await gateway();
  if (!g || g.kind !== 'onecodesoft') return { error: 'Balance is shown for OneCodeSoft only — check other gateways in their own panel.' };
  if (!g.base || !g.api_key) return { error: 'Save the OneCodeSoft base URL and API key first' };
  try {
    const res = await fetchImpl(safeGatewayUrl(`${g.base}/v3/balance`), { headers: { Authorization: `Bearer ${g.api_key}`, Accept: 'application/json' }, redirect: 'error', signal: AbortSignal.timeout(12000) });
    const text = await res.text();
    let j = null; try { j = JSON.parse(text); } catch { /* not JSON */ }
    if (res.ok && j && String(j.status).toLowerCase() !== 'error' && j.data && j.data.balance !== undefined) {
      return { balance: Number(j.data.balance), estimate_sms: j.data.estimate_sms === undefined ? null : Number(j.data.estimate_sms) };
    }
    return { error: String(j?.message || `The gateway answered ${res.status}`).slice(0, 200) };
  } catch (e) { return { error: `No answer from the gateway: ${String(e.message || e).slice(0, 150)}` }; }
}

/** Send and log. Never throws. */
async function sendSms({ phone, message, purpose = 'custom', customerId = null }) {
  const to = normalisePhone(phone);
  const ins = await query(
    'INSERT INTO sms_logs (customer_id, phone, purpose, message, status) VALUES (?,?,?,?,?)',
    [customerId, to || String(phone || ''), purpose, message, to ? 'queued' : 'skipped']
  );
  if (!to) return { status: 'skipped', error: 'Invalid phone number' };
  try {
    const r = await dispatch(to, message);
    await query('UPDATE sms_logs SET status=?, provider_ref=? WHERE id=?', [r.status, r.ref, ins.insertId]);
    return r;
  } catch (e) {
    await query("UPDATE sms_logs SET status='failed', error=? WHERE id=?", [e.message.slice(0, 250), ins.insertId]);
    return { status: 'failed', error: e.message };
  }
}

/**
 * The customer's receipt page on the shop's own address (<shop>.bikripro.bd/#/r/<token>), made here on the
 * server from the shop's address — never taken from the app. Gives the invoice a link token if it has none.
 */
async function receiptLink(saleId) {
  if (!saleId) return '';
  let row = (await query('SELECT public_token FROM sales WHERE id = ?', [saleId]))[0];
  if (!row) return '';
  if (!row.public_token) {
    const { randomBytes } = await import('node:crypto');
    row = (await query('UPDATE sales SET public_token = COALESCE(public_token, ?) WHERE id = ? RETURNING public_token', [randomBytes(12).toString('base64url'), saleId]))[0];
  }
  const base = String((await settings.getAll()).public_app_url || '').replace(/#.*$/, '').replace(/\/?$/, '/');
  return `${base}#/r/${row.public_token}`;
}

async function sendSaleSms(sale, customer) {
  const s = await settings.getAll();
  if (s.sms_on_sale !== '1' || !customer?.phone || customer.is_walk_in) return null;
  const message = render(s.sms_sale_template, {
    name: customer.name, shop: s.shop_name, invoice: sale.invoice_no,
    total: sale.grand_total, paid: sale.paid_amount, due: sale.due_amount,
    points: customer.loyalty_points ?? '',
    link: /\{link\}/.test(s.sms_sale_template || '') ? await receiptLink(sale.id) : '',
  });
  const r = await sendSms({ phone: customer.phone, message, purpose: 'sale', customerId: customer.id });
  if (r.status === 'sent') await query('UPDATE sales SET sms_sent = true WHERE id = ?', [sale.id]);
  return r;
}

export { render, normalisePhone, sendSms, sendSaleSms, receiptLink, balance, setFetch, replyFailed, safeGatewayUrl, PRESETS };
