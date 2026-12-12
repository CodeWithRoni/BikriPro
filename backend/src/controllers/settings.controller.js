/**
 * Shop Setup / Admin Settings — shop info, loyalty & SMS config, security PIN,
 * database Export / Import / Reset.
 */
import crypto from 'node:crypto';
import { Buffer } from 'node:buffer';
import bcrypt from 'bcryptjs';
import * as settings from '../services/settings.service.js';
import { one } from '../config/db.js';
import * as backup from '../services/backup.service.js';
import * as drive from '../services/drive.service.js';
import zlib from 'node:zlib';
import { saveShopLogo } from '../services/image.service.js';
import { sendSms, balance as smsBalance, recentLog as smsRecentLog, safeGatewayUrl, ownerRecipients } from '../services/sms.service.js';
import { runBirthdayWishes, runDueReminders, runDailyJobs } from '../services/cron.service.js';
import { asyncHandler, badRequest, forbidden, requireFields } from '../utils/http.js';
import { logActivity } from '../utils/activity.js';

export const getSettings = asyncHandler(async (req, res) => {
  const all = await settings.getAll();
  all.security_pin_set = Boolean(await settings.get('security_pin_hash'));
  const key = await settings.get('sms_api_key');
  all.sms_api_key_hint = key ? `••••${String(key).slice(-4)}` : '';
  // The gateway set-up is the owner's: not shown to cashiers and managers
  if (req.user?.role !== 'admin') for (const k of ['sms_url', 'sms_body', 'sms_headers', 'sms_sender_id', 'sms_api_key_hint']) delete all[k];
  res.json(all);
});

/** Public subset for the login screen / receipts (no auth). */
export const publicSettings = asyncHandler(async (req, res) => {
  const s = await settings.getAll();
  res.json({ shop_name: s.shop_name, shop_logo: s.shop_logo, shop_address: s.shop_address, shop_phone: s.shop_phone, currency_symbol: s.currency_symbol });
});

export const updateSettings = asyncHandler(async (req, res) => {
  // The SMS gateway account and Google Drive schedule stay with the admin, even for staff allowed into Shop Setup
  const ADMIN_ONLY = ['sms_enabled', 'sms_url', 'sms_method', 'sms_body', 'sms_body_type', 'sms_headers', 'sms_sender_id', 'sms_number_format', 'gdrive_on', 'gdrive_time', 'gdrive_keep', 'cashier_max_discount'];
  const allowed = Object.keys(settings.DEFAULTS).filter((k) => req.user.role === 'admin' || !ADMIN_ONLY.includes(k));
  const body = Object.fromEntries(Object.entries(req.body || {}).filter(([k]) => allowed.includes(k)));
  if (body.loyalty_spend_per_point !== undefined && !(Number(body.loyalty_spend_per_point) > 0)) throw badRequest('Spend per point must be greater than 0');
  if (body.loyalty_point_value !== undefined && !(Number(body.loyalty_point_value) >= 0)) throw badRequest('Point value cannot be negative');
  if (body.sms_method !== undefined && !['GET', 'POST'].includes(String(body.sms_method).toUpperCase())) throw badRequest('Method must be GET or POST');
  for (const k of ['sms_url']) {
    if (body[k]) { try { safeGatewayUrl(String(body[k]).replace(/\{\w+\}/g, 'x')); } catch (e) { throw badRequest(e.message); } }
  }
  if (Object.hasOwn(body, 'owner_phone')) {
    const { invalid } = ownerRecipients(body.owner_phone);
    if (invalid) throw badRequest('Enter valid Bangladeshi mobile numbers separated by commas.');
    body.owner_phone = String(body.owner_phone ?? '').split(',').map((entry) => entry.trim()).filter(Boolean).join(', ');
  }
  await settings.setMany(body);
  // A new API key (sent only when changed; never sent back)
  if (req.user.role === 'admin' && typeof req.body?.sms_api_key === 'string' && req.body.sms_api_key.trim()) await settings.setSecret('sms_api_key', req.body.sms_api_key.trim());
  if (req.user.role === 'admin' && req.body?.sms_api_key === null) await settings.setSecret('sms_api_key', '');
  await logActivity(req, 'settings', 'update', null, Object.keys(body));
  res.json(await settings.getAll());
});

export const uploadLogo = asyncHandler(async (req, res) => {
  if (!req.file) throw badRequest('No image uploaded');
  const path = await saveShopLogo(req.file.buffer);
  await settings.setMany({ shop_logo: path });
  await logActivity(req, 'settings', 'logo');
  res.json({ shop_logo: path });
});

// ---------- Security PIN (protects reset/restore) ----------
const { verifyPin } = settings;

export const setPin = asyncHandler(async (req, res) => {
  requireFields(req.body, ['new_pin', 'password']);
  if (!/^\d{4,8}$/.test(String(req.body.new_pin))) throw badRequest('PIN must be 4–8 digits');
  // Re-confirm the admin's password before changing the PIN
  const u = await one('SELECT password_hash FROM users WHERE id = ?', [req.user.id]);
  if (!(await bcrypt.compare(req.body.password, u.password_hash))) throw forbidden('Wrong password');
  await settings.setSecret('security_pin_hash', await bcrypt.hash(String(req.body.new_pin), 10));
  await logActivity(req, 'settings', 'set_pin');
  res.json({ message: 'Security PIN updated' });
});

// ---------- Export / Import / Reset ----------
export const exportDb = asyncHandler(async (req, res) => {
  const dump = await backup.exportAll();
  await settings.setSecret('last_export_at', new Date().toISOString());
  await logActivity(req, 'backup', 'export', null, { tables: Object.keys(dump.tables).length });
  const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Content-Disposition', `attachment; filename="bikripro-backup-${stamp}.json"`);
  res.send(JSON.stringify(dump));
});

export const importDb = asyncHandler(async (req, res) => {
  await verifyPin(req.body.pin);
  if (!req.file) throw badRequest('Choose a backup file');
  let dump;
  try {
    // Google Drive backups are gzip-compressed (.json.gz)
    const buf = req.file.buffer[0] === 0x1f && req.file.buffer[1] === 0x8b ? zlib.gunzipSync(req.file.buffer) : req.file.buffer;
    dump = JSON.parse(buf.toString('utf8'));
  } catch { throw badRequest('This is not a BikriPro backup file'); }
  const counts = await backup.importAll(dump);
  await settings.setSecret('last_restore_at', new Date().toISOString());
  await logActivity(req, 'backup', 'import', null, { from: dump.exported_at, counts });
  res.json({ message: 'Database restored', exported_at: dump.exported_at, counts });
});

export const resetModules = (req, res) => res.json(backup.RESET_MODULES);

/**
 * POST /settings/reset { pin, confirm_text: 'RESET', all: true } — the whole shop back to new
 * (users, branches, settings and expense categories stay). Older callers may still send modules: [...].
 */
export const resetDb = asyncHandler(async (req, res) => {
  const { pin, modules, all, confirm_text: confirmText } = req.body;
  if (confirmText !== 'RESET') throw badRequest('Type RESET to confirm');
  if (!all && (!Array.isArray(modules) || !modules.length)) throw badRequest('Select at least one module');
  await verifyPin(pin);
  if (all) {
    const r = await backup.resetAll();
    await logActivity(req, 'backup', 'reset_all', null, r);
    return res.json({ message: 'The shop is empty and ready to set up again', ...r });
  }
  const done = await backup.resetModules(modules);
  await logActivity(req, 'backup', 'reset', null, { modules: done });
  res.json({ message: 'Reset complete', modules: done });
});

// ---------- SMS tools ----------
export const testSms = asyncHandler(async (req, res) => {
  requireFields(req.body, ['phone']);
  const s = await settings.getAll();
  const r = await sendSms({ phone: req.body.phone, message: req.body.message || `Test SMS from ${s.shop_name} (BikriPro)`, purpose: 'custom' });
  res.json({ ...r, error: r.error || (r.status !== 'sent' ? r.ref : undefined), response: r.ref || r.error || '' });
});

export const runBirthdays = asyncHandler(async (req, res) => {
  const r = await runBirthdayWishes();
  await logActivity(req, 'sms', 'birthday_run', null, r);
  res.json(r);
});

/** POST /cron/birthdays — called daily by Supabase pg_cron with header x-cron-secret. */
export const cronBirthdays = asyncHandler(async (req, res) => {
  const given = Buffer.from(String(req.get('x-cron-secret') || ''));
  const expected = Buffer.from(await settings.appSecret('cron_secret'));
  if (!expected.length || given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) {
    throw forbidden('Invalid cron secret');
  }
  res.json(await runDailyJobs()); // birthday wishes + due reminders (the daily pg_cron job calls this)
});

/** POST /settings/sms/due-reminders { customer_id? } — send due reminders now */
export const runDueRemindersNow = asyncHandler(async (req, res) => {
  res.json(await runDueReminders({ force: true, customerId: req.body?.customer_id || null }));
});

// ---------- Google Drive backup ----------
export const driveStatus = asyncHandler(async (req, res) => res.json(await drive.status(drive.shopOrigin(req))));

/** PUT /settings/drive/keys { client_id, client_secret } — the shop's own Google keys */
export const driveKeys = asyncHandler(async (req, res) => {
  await drive.saveKeys(req.body || {});
  await logActivity(req, 'backup', 'drive_keys');
  res.json(await drive.status(drive.shopOrigin(req)));
});

export const driveConnect = asyncHandler(async (req, res) => {
  res.json({ url: await drive.authUrl(req.user.id, drive.shopOrigin(req)) });
});

/** GET /drive/callback — Google sends the owner back here (no login: the signed state proves the shop and the user). */
export const driveCallback = asyncHandler(async (req, res) => {
  const r = await drive.finishConnect({ code: req.query.code, state: req.query.state, error: req.query.error });
  if (!r.redirect) {
    res.status(400).type('text/plain').send(r.error || 'Could not connect Google Drive.');
    return;
  }
  if (r.userId) await logActivity({ user: { id: r.userId }, ip: req.ip }, 'backup', 'drive_connect');
  res.redirect(302, r.redirect);
});

export const driveUpdate = asyncHandler(async (req, res) => {
  const b = req.body || {};
  const out = {};
  if (b.on !== undefined) out.gdrive_on = b.on ? '1' : '0';
  if (b.time !== undefined) { if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(String(b.time))) throw badRequest('Choose a time'); out.gdrive_time = String(b.time); }
  if (b.keep !== undefined) { const k = Number(b.keep); if (!(k >= 1 && k <= 365)) throw badRequest('Keep 1–365 backups'); out.gdrive_keep = String(Math.floor(k)); }
  await settings.setMany(out);
  res.json(await drive.status(drive.shopOrigin(req)));
});

export const driveBackupNow = asyncHandler(async (req, res) => {
  const r = await drive.backupNow().catch((e) => { throw badRequest(e.message); });
  await logActivity(req, 'backup', 'drive_backup', null, r);
  res.json({ ...r, status: await drive.status(drive.shopOrigin(req)) });
});

export const driveDisconnect = asyncHandler(async (req, res) => {
  await drive.disconnect();
  await logActivity(req, 'backup', 'drive_disconnect');
  res.json(await drive.status(drive.shopOrigin(req)));
});

/** GET /settings/sms/balance — what is left on the SMS account (OneCodeSoft). */
export const smsBalanceInfo = asyncHandler(async (req, res) => res.json(await smsBalance()));

/** GET /settings/sms/log — this shop's last SMS with the gateway's reply. */
export const smsLog = asyncHandler(async (req, res) => res.json(await smsRecentLog(30)));

/** GET /settings/database/info — Database tab: records per table, last download / restore. */
export const databaseInfo = asyncHandler(async (req, res) => {
  const tables = await backup.tableCounts();
  const s = await settings.getAll({ includeSecret: true });
  res.json({ tables, total: tables.reduce((a, t) => a + t.rows, 0), last_export: s.last_export_at || null, last_restore: s.last_restore_at || null });
});
