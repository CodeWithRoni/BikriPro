/**
 * Automatic backup to the shop owner's own Google Drive (Shop Setup → Backup → Google Drive).
 *
 *  - The owner connects a Google account once (OAuth, scope drive.file: BikriPro only sees the files it made).
 *    The sign-in (refresh token) is sealed with AES-256-GCM and kept in settings as `gdrive_token`; it is never
 *    sent to a browser and never written into a backup file.
 *  - Once a day, at the hour the owner chose (Asia/Dhaka), a full backup — the same file as Backup → Download,
 *    gzip-compressed — goes into the folder "BikriPro backups · <shop>". Older ones beyond `gdrive_keep` are removed.
 *  - The file restores from Backup → Restore like any other BikriPro backup.
 *
 * Each shop uses its own Google Cloud OAuth client (Shop Setup → Google Drive: Client ID + secret, sealed like the sign-in).
 */
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { promisify } from 'node:util';
import { Buffer } from 'node:buffer';
import env from '../config/env.js';
import * as settings from './settings.service.js';
import { exportAll } from './backup.service.js';
import { currentTenant, tenantKey } from '../utils/context.js';

const gzip = promisify(zlib.gzip);
const AUTH = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN = 'https://oauth2.googleapis.com/token';
const REVOKE = 'https://oauth2.googleapis.com/revoke';
const USERINFO = 'https://openidconnect.googleapis.com/v1/userinfo';
const FILES = 'https://www.googleapis.com/drive/v3/files';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3/files';
const SCOPE = 'openid email https://www.googleapis.com/auth/drive.file';

let fetchImpl = globalThis.fetch;
/** Tests replace Google with a fake. */
export function setFetch(f) { fetchImpl = f || globalThis.fetch; }

/**
 * The shop's own Google keys (Shop Setup → Google Drive → Step 2), like Karvio: each shop makes its own
 * Google Cloud OAuth client. A server-wide GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET is used only when a shop has none.
 */
async function creds() {
  const s = await settings.getAll({ includeSecret: true });
  if (s.gdrive_client_id && s.gdrive_client_secret) {
    const secret = await unseal(s.gdrive_client_secret);
    if (secret) return { id: s.gdrive_client_id, secret, own: true };
  }
  if (env.google.clientId && env.google.clientSecret) return { id: env.google.clientId, secret: env.google.clientSecret, own: false };
  return null;
}
export const configured = async () => Boolean(await creds());

// ---------- sealing the Google sign-in ----------
async function sealKey() {
  const base = env.backupKey || await settings.appSecret('gdrive_state_key');
  return crypto.createHash('sha256').update(`bikripro-drive|${base}`).digest();
}
async function seal(text) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', await sealKey(), iv);
  const out = Buffer.concat([c.update(String(text), 'utf8'), c.final()]);
  return `v1.${iv.toString('base64url')}.${c.getAuthTag().toString('base64url')}.${out.toString('base64url')}`;
}
async function unseal(sealed) {
  const [v, iv, tag, data] = String(sealed || '').split('.');
  if (v !== 'v1' || !data) return null;
  try {
    const d = crypto.createDecipheriv('aes-256-gcm', await sealKey(), Buffer.from(iv, 'base64url'));
    d.setAuthTag(Buffer.from(tag, 'base64url'));
    return Buffer.concat([d.update(Buffer.from(data, 'base64url')), d.final()]).toString('utf8');
  } catch { return null; }
}

// ---------- the sign-in round trip ----------
/** Where Google sends the owner back to: the shop's own address (or the server's shared one with server keys). */
export function redirectUri(origin, own = true) {
  return (!own && env.google.redirectUri) || `${origin}/api/drive/callback`;
}
/** The shop's own web address (for the way back after the Google sign-in). */
export function shopOrigin(req) {
  const t = currentTenant();
  if (t?.baseUrl) return t.baseUrl;
  const proto = String(req?.headers?.['x-forwarded-proto'] || req?.protocol || 'http').split(',')[0];
  return `${proto}://${req?.headers?.host || 'localhost'}`;
}

/** state = "<shop>.<expiry>.<user>.<origin b64>.<signature>" — the shop part lets one shared redirect address find the shop. */
async function signState(userId, origin) {
  const shop = tenantKey() || 'default';
  const body = `${shop}.${Date.now() + 15 * 60000}.${userId}.${Buffer.from(origin).toString('base64url')}`;
  const sig = crypto.createHmac('sha256', await settings.appSecret('gdrive_state_key')).update(body).digest('base64url');
  return `${body}.${sig}`;
}
async function checkState(state) {
  const parts = String(state || '').split('.');
  if (parts.length !== 5) return null;
  const [shop, exp, user, origin64, sig] = parts;
  const body = parts.slice(0, 4).join('.');
  const want = crypto.createHmac('sha256', await settings.appSecret('gdrive_state_key')).update(body).digest('base64url');
  if (sig.length !== want.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(want))) return null;
  if (Number(exp) < Date.now()) return null;
  if (shop !== (tenantKey() || 'default')) return null;
  return { userId: Number(user), origin: Buffer.from(origin64, 'base64url').toString('utf8') };
}
/** The shop a state belongs to (the multi-shop server routes the shared redirect address with it). */
export const shopOfState = (state) => String(state || '').split('.')[0] || '';

/** Google sign-in address for "Connect Google Drive". */
export async function authUrl(userId, origin) {
  const c = await creds();
  if (!c) throw Object.assign(new Error('Save your Google keys first (Step 2).'), { status: 400 });
  const q = new URLSearchParams({
    client_id: c.id, redirect_uri: redirectUri(origin, c.own), response_type: 'code', scope: SCOPE,
    access_type: 'offline', prompt: 'consent', include_granted_scopes: 'true', state: await signState(userId, origin),
  });
  return `${AUTH}?${q}`;
}

async function google(url, { method = 'GET', token, body, headers = {}, form } = {}) {
  const h = { ...headers };
  if (token) h.Authorization = `Bearer ${token}`;
  let payload = body;
  if (form) { h['Content-Type'] = 'application/x-www-form-urlencoded'; payload = new URLSearchParams(form).toString(); }
  else if (body && !(body instanceof Uint8Array) && typeof body !== 'string') { h['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
  const r = await fetchImpl(url, { method, headers: h, body: payload });
  const text = await r.text();
  let data = null; try { data = text ? JSON.parse(text) : null; } catch { data = { raw: text }; }
  if (!r.ok) {
    const msg = data?.error_description || data?.error?.message || (typeof data?.error === 'string' ? data.error : '') || `Google answered ${r.status}`;
    throw Object.assign(new Error(msg), { status: r.status, google: data?.error });
  }
  return data;
}

/** After the Google sign-in: keep the sign-in, make the folder. Returns the address to send the browser to. */
export async function finishConnect({ code, state, error }) {
  const st = await checkState(state);
  if (!st) return { redirect: null, error: 'This Google sign-in link is old or not for this shop. Try Connect again.' };
  const back = (result) => `${st.origin}/${currentTenant()?.baseUrl ? '' : '#/'}settings?tab=drive&drive=${result}`;
  if (error || !code) return { redirect: back('cancelled') };
  try {
    const c = await creds();
    if (!c) throw new Error('The Google keys were removed. Save them again.');
    const tok = await google(TOKEN, { method: 'POST', form: { code, client_id: c.id, client_secret: c.secret, redirect_uri: redirectUri(st.origin, c.own), grant_type: 'authorization_code' } });
    if (!tok.refresh_token) throw new Error('Google did not give a lasting sign-in. Remove BikriPro from your Google account’s third-party access and connect again.');
    const me = await google(USERINFO, { token: tok.access_token }).catch(() => ({}));
    const s = await settings.getAll();
    const folder = await google(FILES, { method: 'POST', token: tok.access_token, body: { name: `BikriPro backups · ${s.shop_name || 'Shop'}`, mimeType: 'application/vnd.google-apps.folder' } });
    await settings.setSecret('gdrive_token', await seal(tok.refresh_token));
    await settings.setSecret('gdrive_email', me.email || '');
    await settings.setSecret('gdrive_folder', folder.id);
    await settings.setSecret('gdrive_last_error', '');
    await settings.setMany({ gdrive_on: '1' });
    return { redirect: back('connected'), userId: st.userId };
  } catch (e) {
    return { redirect: back(`error&msg=${encodeURIComponent(e.message.slice(0, 160))}`) };
  }
}

async function accessToken() {
  const sealed = await settings.get('gdrive_token');
  const refresh = await unseal(sealed);
  if (!refresh) throw new Error('Google Drive is not connected');
  const c = await creds();
  if (!c) throw new Error('The Google keys are missing. Save them again and connect Google Drive.');
  try {
    const t = await google(TOKEN, { method: 'POST', form: { refresh_token: refresh, client_id: c.id, client_secret: c.secret, grant_type: 'refresh_token' } });
    return t.access_token;
  } catch (e) {
    if (e.google === 'invalid_grant') throw new Error('Google sign-in was removed or expired. Connect Google Drive again.');
    throw e;
  }
}

const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;
const timeOf = (s) => (TIME.test(s.gdrive_time || '') ? s.gdrive_time : '00:00');
/** When the next daily backup is due (ISO). */
function nextAt(s, now = new Date()) {
  const [h, m] = timeOf(s).split(':').map(Number);
  const local = dhaka(now);
  let day = local.slice(0, 10);
  const doneToday = s.gdrive_last_ok && dhaka(new Date(s.gdrive_last_ok)).slice(0, 10) === day;
  if (doneToday) day = new Date(Date.parse(`${day}T00:00:00Z`) + 864e5).toISOString().slice(0, 10);
  const at = new Date(Date.parse(`${day}T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00Z`) - 6 * 3600e3);
  return (at < now && !doneToday ? now : at).toISOString();
}

/** What the Settings page and the super admin see (no secrets). */
export async function status(origin = '') {
  const s = await settings.getAll({ includeSecret: true });
  const c = await creds();
  return {
    configured: Boolean(c),
    google: { saved: Boolean(s.gdrive_client_id && s.gdrive_client_secret), client_id: s.gdrive_client_id || '', server_keys: Boolean(c && !c.own) },
    redirect_uri: origin ? redirectUri(origin, !c || c.own) : '',
    connected: Boolean(s.gdrive_token),
    email: s.gdrive_email || '',
    folder: s.gdrive_folder ? `BikriPro backups · ${s.shop_name || 'Shop'}` : '',
    on: s.gdrive_on === '1',
    time: timeOf(s),
    next_at: s.gdrive_token && s.gdrive_on === '1' ? nextAt(s) : null,
    keep: Number(s.gdrive_keep) || 30,
    last_ok: s.gdrive_last_ok || null,
    last_try: s.gdrive_last_try || null,
    last_error: s.gdrive_last_error || '',
    last_file: s.gdrive_last_file || '',
  };
}

/** Step 2: save the shop's own Google keys. Changing them disconnects Drive (the old sign-in belongs to the old keys). */
export async function saveKeys({ client_id: id, client_secret: secret }) {
  const cid = String(id || '').trim(), sec = String(secret || '').trim();
  if (!/^[\w.-]+\.apps\.googleusercontent\.com$/.test(cid)) throw Object.assign(new Error('The Client ID ends with .apps.googleusercontent.com — copy it again from Google.'), { status: 400 });
  if (sec.length < 10 || /\s/.test(sec)) throw Object.assign(new Error('Paste the Client secret from Google (it often starts with GOCSPX-).'), { status: 400 });
  const s = await settings.getAll({ includeSecret: true });
  if (s.gdrive_token && s.gdrive_client_id !== cid) await disconnect();
  await settings.setSecret('gdrive_client_id', cid);
  await settings.setSecret('gdrive_client_secret', await seal(sec));
}

export async function disconnect() {
  const refresh = await unseal(await settings.get('gdrive_token'));
  if (refresh) await google(`${REVOKE}?token=${encodeURIComponent(refresh)}`, { method: 'POST' }).catch(() => {});
  await settings.setSecret('gdrive_token', '');
  for (const k of ['gdrive_token', 'gdrive_email', 'gdrive_folder', 'gdrive_last_error', 'gdrive_last_file']) await settings.setSecret(k, '');
  await settings.setMany({ gdrive_on: '0' });
}

const dhaka = (d = new Date()) => new Date(d.getTime() + 6 * 3600e3).toISOString(); // "2026-12-06T14:30:…" in Dhaka time

/** Make one backup now and upload it. Returns { file, bytes }. */
export async function backupNow() {
  const s = await settings.getAll({ includeSecret: true });
  await settings.setSecret('gdrive_last_try', new Date().toISOString());
  try {
    const token = await accessToken();
    let folder = s.gdrive_folder;
    if (folder) { // the owner may have deleted the folder
      const f = await google(`${FILES}/${encodeURIComponent(folder)}?fields=id,trashed`, { token }).catch(() => null);
      if (!f || f.trashed) folder = '';
    }
    if (!folder) {
      folder = (await google(FILES, { method: 'POST', token, body: { name: `BikriPro backups · ${s.shop_name || 'Shop'}`, mimeType: 'application/vnd.google-apps.folder' } })).id;
      await settings.setSecret('gdrive_folder', folder);
    }
    const data = await gzip(Buffer.from(JSON.stringify(await exportAll())));
    const stamp = dhaka().slice(0, 16).replace('T', '-').replace(':', '');
    const slug = String(s.shop_name || 'shop').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'shop';
    const name = `BikriPro-${slug}-${stamp}.json.gz`;
    const boundary = `bp${crypto.randomBytes(12).toString('hex')}`;
    const meta = JSON.stringify({ name, parents: [folder], mimeType: 'application/gzip', description: 'BikriPro backup — restore it in BikriPro: Shop Setup → Backup → Restore.' });
    const body = Buffer.concat([
      Buffer.from(`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${meta}\r\n--${boundary}\r\nContent-Type: application/gzip\r\n\r\n`),
      data, Buffer.from(`\r\n--${boundary}--`),
    ]);
    const up = await google(`${UPLOAD}?uploadType=multipart&fields=id,name,size`, { method: 'POST', token, body, headers: { 'Content-Type': `multipart/related; boundary=${boundary}` } });
    // keep the newest N
    const keep = Math.max(1, Math.min(365, Number(s.gdrive_keep) || 30));
    const q = encodeURIComponent(`'${folder}' in parents and trashed = false and name contains 'BikriPro-'`);
    const list = await google(`${FILES}?q=${q}&orderBy=createdTime desc&pageSize=1000&fields=files(id,name,createdTime)`, { token }).catch(() => ({ files: [] }));
    for (const f of (list.files || []).slice(keep)) await google(`${FILES}/${f.id}`, { method: 'DELETE', token }).catch(() => {});
    await settings.setSecret('gdrive_last_ok', new Date().toISOString());
    await settings.setSecret('gdrive_last_error', '');
    await settings.setSecret('gdrive_last_file', name);
    return { file: up.name || name, bytes: data.length };
  } catch (e) {
    await settings.setSecret('gdrive_last_error', String(e.message || e).slice(0, 300));
    throw e;
  }
}

/**
 * Scheduler (every 5 minutes): today's backup once the chosen time has come. A failed try waits an hour.
 * Returns what happened (for the log), or null when nothing was due.
 */
export async function runIfDue(now = new Date()) {
  const s = await settings.getAll({ includeSecret: true });
  if (s.gdrive_on !== '1' || !s.gdrive_token) return null;
  const local = dhaka(now);
  const today = local.slice(0, 10);
  if (local.slice(11, 16) < timeOf(s)) return null;
  if (s.gdrive_last_ok && dhaka(new Date(s.gdrive_last_ok)).slice(0, 10) === today) return null;
  if (s.gdrive_last_try && now - new Date(s.gdrive_last_try) < 3600e3) return null;
  try { return { ok: true, ...(await backupNow()) }; } catch (e) { return { ok: false, error: e.message }; }
}
