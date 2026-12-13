import bcrypt from 'bcryptjs';
import { query } from '../config/db.js';
import { badRequest, forbidden } from '../utils/http.js';
import { currentTenant, tenantKey } from '../utils/context.js';

/** Defaults are returned for any key not yet saved in the settings table. */
const DEFAULTS = {
  shop_name: 'BikriPro Fashion',
  shop_address: '',
  shop_phone: '',
  shop_email: '',
  shop_logo: '',
  shop_bin: '',                     // VAT BIN
  currency_symbol: '৳',
  invoice_footer: 'Thank you for shopping with us!',
  vat_percent: '0',
  allow_negative_stock: '0',
  receipt_width_mm: '80',
  // Loyalty
  loyalty_enabled: '1',
  loyalty_spend_per_point: '100',   // spend X BDT => 1 point
  loyalty_point_value: '1',         // 1 point = Y BDT when redeemed
  loyalty_min_redeem_points: '50',
  // SMS
  sms_on_sale: '1',
  sms_birthday: '1',
  sms_sale_template: 'Thanks for shopping at {shop}. Invoice {invoice}: {total} Tk, due {due} Tk. Receipt: {link}',
  sms_birthday_template: 'Happy Birthday {name}! 🎉 Wishing you a wonderful year from all of us at {shop}.',
  sms_due_template: 'Dear {name}, a reminder from {shop}: your due of {due} Tk was scheduled for {date}. {link}',
  sms_due_reminder: '1',             // auto SMS on the next payment date
  sms_due_repeat_days: '3',          // repeat for overdue dues every N days (0 = only on the date)
  sms_receipt_template: 'Dear {name}, thanks for shopping at {shop}. Invoice {invoice}, Total {total} Tk. View receipt: {link}',
  public_app_url: 'https://codewithroni.github.io/BikriPro/app/', // where shared receipt links open
  shift_required: '0',               // 1 = cashier must open a shift before selling
  // Owner alerts
  owner_phone: '',                   // daily summary & big-sale SMS go here
  owner_daily_sms: '0',              // 1 = SMS yesterday's summary every morning
  big_sale_amount: '0',              // bills at or above this are highlighted (0 = off)
  big_sale_sms: '0',                 // 1 = SMS the owner on a big sale
  online_default_delivery: '60',     // delivery charge suggested on a new online order
  // POS controls
  cashier_max_discount: '10',        // % of the bill a cashier may give off (price cuts, discounts, round-off); more needs the security PIN; '' = no limit
  // Products: names of the two variation columns (Size / Colour for clothes, Shade / Volume for cosmetics…)
  variant_label_1: 'Size',
  variant_label_2: 'Colour',
  track_expiry: '0', // expiry date + batch per variant (cosmetics, food, medicine)
  expiry_alert_days: '30',
  business_type: '',
  // Shop profile switches for the product form ('' = follow the kind of shop; '1' on; '0' off)
  feat_variants: '',
  feat_serial: '',
  feat_packs: '',
  feat_weight: '',
  product_fields: '',        // extra fields on every product, comma separated: "Fabric, Origin, Model no"
  // Weighing-scale labels: <prefix><item code 5 digits><weight in grams or price 5 digits><check digit>
  scale_barcode: '0',
  scale_prefix: '2',
  scale_mode: 'weight',      // weight | price
  scale_price_decimals: '0', // price on the label in paisa → 2
  // SMS gateway of this shop (Shop Setup → SMS gateway; the API key is a secret)
  sms_enabled: '0',          // main switch: off = no SMS at all
  sms_sender_id: '',
  sms_method: 'GET',         // GET | POST
  sms_url: '',               // address with {api_key} {sender_id} {number} {message} {sms_type}
  sms_body: '',              // POST body
  sms_body_type: 'form',     // form | json
  sms_headers: '',           // one "Name: value" per line
  sms_number_format: 'intl', // intl = 8801XXXXXXXXX, local = 01XXXXXXXXX
  // Google Drive backup: on/off, time of day and how many backups to keep
  gdrive_on: '0',
  gdrive_time: '00:00',     // HH:MM, Asia/Dhaka
  gdrive_keep: '30',
  // Receipt
  receipt_language: 'en',            // en | bn (Bangla labels and digits)
  receipt_format: 'standard',        // standard | mushak (Mushak-6.3 tax invoice for VAT-registered shops)
  cash_drawer: 'off',                // off | printer (the printer driver opens it) | serial (BikriPro sends the kick code)
};

// Keys never sent to the client
const SECRET_KEYS = ['security_pin_hash', 'jwt_secret', 'cron_secret', 'gdrive_token', 'gdrive_state_key', 'gdrive_client_secret', 'sms_api_key'];

async function getAll({ includeSecret = false } = {}) {
  const rows = await query('SELECT setting_key, setting_value FROM settings');
  const out = { ...DEFAULTS };
  for (const r of rows) out[r.setting_key] = r.setting_value;
  // On a multi-shop server, shared receipt links open on the shop's own address
  const t = currentTenant();
  if (t?.baseUrl && (!out.public_app_url || out.public_app_url === DEFAULTS.public_app_url)) out.public_app_url = `${t.baseUrl}/`;
  if (!includeSecret) for (const k of SECRET_KEYS) delete out[k];
  return out;
}

async function get(key) {
  const all = await getAll({ includeSecret: true });
  return all[key];
}

async function setMany(obj) {
  const entries = Object.entries(obj).filter(([k]) => !SECRET_KEYS.includes(k));
  for (const [k, v] of entries) {
    await query(
      'INSERT INTO settings (setting_key, setting_value) VALUES (?, ?) ON CONFLICT (setting_key) DO UPDATE SET setting_value = EXCLUDED.setting_value, updated_at = bp_now()',
      [k, v === null || v === undefined ? null : String(v)]
    );
  }
}

async function setSecret(key, value) {
  await query(
    'INSERT INTO settings (setting_key, setting_value) VALUES (?, ?) ON CONFLICT (setting_key) DO UPDATE SET setting_value = EXCLUDED.setting_value, updated_at = bp_now()',
    [key, value]
  );
}

/**
 * Server-only random secret stored in the settings table (created on first
 * use if missing, e.g. after a restore). Cached in memory.
 */
const secretCache = {}; // `${shop}:${key}` → { value, at } (re-read every minute: the super admin may rotate it)
async function appSecret(key) {
  const ck = `${tenantKey()}:${key}`;
  if (secretCache[ck] && Date.now() - secretCache[ck].at < 60000) return secretCache[ck].value;
  await query(
    `INSERT INTO settings (setting_key, setting_value)
     VALUES (?, replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''))
     ON CONFLICT (setting_key) DO NOTHING`,
    [key]
  );
  const row = (await query('SELECT setting_value FROM settings WHERE setting_key = ?', [key]))[0];
  secretCache[ck] = { value: row.setting_value, at: Date.now() };
  return row.setting_value;
}

/** Check the shop's security PIN (owner / manager approval). Throws 403 when wrong. */
async function verifyPin(pin) {
  const hash = await get('security_pin_hash');
  if (!hash) throw badRequest('Set a security PIN first in Shop Setup → Security');
  if (!pin || !(await bcrypt.compare(String(pin), hash))) throw forbidden('Wrong security PIN');
}

export { DEFAULTS, SECRET_KEYS, getAll, get, setMany, setSecret, appSecret, verifyPin };
