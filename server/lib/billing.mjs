// Subscriptions in the control database: plans, each shop's paid-until date, payments, and the super admin's
// own sign-in. Dates are Bangladesh calendar days: a shop paid until 3 Dec works through 3 Dec, then gets
// `grace_days` more, then pauses itself until the next payment.
import {randomBytes, scrypt as scryptCb, timingSafeEqual, createHash} from 'node:crypto';
import {promisify} from 'node:util';
import {verify as verifyTotp} from './totp.mjs';

const scrypt = promisify(scryptCb);
const TODAY = `(now() at time zone 'Asia/Dhaka')::date`;

export const BILLING_SQL = `
create table if not exists plans(
 code text primary key check (code ~ '^[a-z0-9-]{1,20}$'),
 label text not null,
 months integer not null check (months between 1 and 60),
 price numeric(12,2) not null check (price >= 0),
 sort integer not null default 0
);
insert into plans(code,label,months,price,sort) values
 ('monthly','Monthly',1,1500,1),('half-yearly','6 months',6,7500,2),('yearly','Yearly',12,12000,3)
on conflict (code) do nothing;
create table if not exists admin_settings(key text primary key, value text not null);
insert into admin_settings values ('grace_days','3'),('trial_days','7'),('warn_days','7') on conflict (key) do nothing;
alter table shops add column if not exists plan text references plans(code) on update cascade;
alter table shops add column if not exists paid_until date;
alter table shops add column if not exists pause_reason text check (pause_reason in ('manual','expired'));
alter table shops add column if not exists phone text;
alter table shops add column if not exists note text;
alter table shops add column if not exists lifetime boolean not null default false;
create table if not exists payments(
 id bigserial primary key,
 subdomain text not null references shops(subdomain) on delete cascade,
 amount numeric(12,2) not null check (amount > 0),
 method text not null,
 plan text references plans(code) on update cascade,
 months integer not null check (months between 0 and 60),
 from_date date,
 to_date date,
 paid_on date not null default ${TODAY},
 note text,
 recorded_by text,
 created_at timestamptz not null default now()
);
create index if not exists payments_shop on payments(subdomain, id desc);
-- Administrator password reset keys given out from the admin panel (the key itself lives hashed in the shop).
create table if not exists owner_resets(
 id bigserial primary key,
 subdomain text not null,
 created_by text,
 created_at timestamptz not null default now(),
 expires_at timestamptz not null,
 used_at timestamptz
);
create index if not exists owner_resets_shop on owner_resets(subdomain, id desc);
-- Shops removed for good: their payments stay (income history, receipts) and point here instead.
create table if not exists deleted_shops(
 id bigserial primary key,
 subdomain text not null,
 name text not null,
 phone text,
 plan text,
 created_at timestamptz,
 deleted_at timestamptz not null default now(),
 deleted_by text,
 last_copy text
);
alter table payments add column if not exists deleted_shop bigint references deleted_shops(id);
do $$ declare c text; begin
  select conname into c from pg_constraint where conrelid='payments'::regclass and contype='f' and confrelid='shops'::regclass;
  if c is not null then execute format('alter table payments drop constraint %I', c); end if;
end $$;
create index if not exists payments_paid_on on payments(paid_on);
create table if not exists admins(
 username text primary key check (username ~ '^[a-z0-9._-]{3,32}$'),
 password_hash text not null,
 created_at timestamptz not null default now()
);
alter table admins add column if not exists totp_secret text;
alter table admins add column if not exists totp_pending text;
alter table admins add column if not exists totp_enabled boolean not null default false;
alter table admins add column if not exists totp_last_step bigint not null default -1;
insert into admin_settings values ('sms_enabled','0'),('sms_days','7,3,1'),('sms_url',''),('sms_api_key',''),('sms_sender_id',''),
 ('sms_number_format','intl'),('sms_template','{shop}: your BikriPro subscription ends on {date}. Please pay {amount} to keep using BikriPro. Thank you.'),
 ('sms_send_hour','10'),('sms_last_run',''),('sms_provider','url'),('sms_ocs_base',''),
 ('app_link_windows',''),('app_link_android',''),('app_link_ios',''),('app_link_mac',''),('app_link_linux','')
on conflict (key) do nothing;
create table if not exists sms_reminders(
 id bigserial primary key,
 subdomain text not null references shops(subdomain) on delete cascade,
 paid_until date not null,
 days_before integer not null,
 phone text not null,
 message text not null,
 status text not null,
 response text,
 created_at timestamptz not null default now(),
 unique (subdomain, paid_until, days_before)
);
create table if not exists admin_sessions(
 token_hash text primary key,
 username text not null references admins(username) on delete cascade,
 expires_at timestamptz not null,
 created_at timestamptz not null default now()
);
create table if not exists trial_requests(
 id bigserial primary key,
 shop_name text not null check (length(shop_name) between 1 and 120),
 phone text not null check (length(phone) between 6 and 30),
 subdomain text not null check (subdomain ~ '^[a-z0-9-]{1,32}$'),
 status text not null default 'new' check (status in ('new','done','dismissed')),
 ip text,
 handled_by text,
 handled_at timestamptz,
 created_at timestamptz not null default now()
);
create index if not exists trial_requests_status on trial_requests(status, id desc);
-- the one-time setup fee the person agreed to on the website when they asked for a trial (null = none was shown)
alter table trial_requests add column if not exists setup_fee numeric(12,2);
insert into admin_settings values ('setup_fee','10000') on conflict (key) do nothing;`;

export async function initBilling(control) { await control.query(BILLING_SQL); }

const NUMERIC = ['grace_days', 'trial_days', 'warn_days', 'setup_fee'];
const settingsOf = async q => Object.fromEntries((await q.query('select key, value from admin_settings')).rows
  .filter(r => NUMERIC.includes(r.key)).map(r => [r.key, Number(r.value)]));
/** Text settings (SMS reminders). The API key is only ever returned as "set" / "not set". */
export async function textSettings(control) {
  return Object.fromEntries((await control.query('select key, value from admin_settings')).rows.filter(r => !NUMERIC.includes(r.key)).map(r => [r.key, r.value]));
}
const money = v => Math.round(Number(v) * 100) / 100;
const iso = d => d ? (d instanceof Date ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` : String(d).slice(0, 10)) : null;

/** Everything the admin page shows: totals, shops with days left, plans and settings. */
export async function overview(control) {
  const settings = await settingsOf(control);
  const shops = (await control.query(`select s.subdomain, s.name, s.status, s.pause_reason, s.plan, s.paid_until, s.phone, s.note, s.lifetime, s.created_at,
      (s.paid_until - ${TODAY}) as days_left,
      (select max(paid_on) from payments p where p.subdomain=s.subdomain and p.deleted_shop is null) as last_paid
    from shops s order by s.created_at`)).rows.map(s => ({...s, paid_until: iso(s.paid_until), last_paid: iso(s.last_paid), days_left: s.days_left === null ? null : Number(s.days_left)}));
  const plans = (await control.query('select code, label, months, price::float8 as price from plans order by sort, months')).rows;
  const month = (await control.query(`select coalesce(sum(amount),0)::float8 as total, count(*)::int as n from payments
    where date_trunc('month', paid_on) = date_trunc('month', ${TODAY})`)).rows[0];
  const prev = (await control.query(`select coalesce(sum(amount),0)::float8 as total from payments
    where date_trunc('month', paid_on) = date_trunc('month', ${TODAY}) - interval '1 month'`)).rows[0];
  const warn = settings.warn_days ?? 7;
  return {
    today: iso((await control.query(`select ${TODAY} as d`)).rows[0].d),
    totals: {
      active: shops.filter(s => s.status === 'active').length,
      due_soon: shops.filter(s => s.status === 'active' && s.days_left !== null && s.days_left <= warn).length,
      paused: shops.filter(s => s.status !== 'active').length,
      month_received: money(month.total), month_payments: month.n, last_month_received: money(prev.total),
      due_amount: money(shops.filter(s => s.status === 'active' && s.days_left !== null && s.days_left >= 0 && s.days_left <= warn)
        .reduce((sum, s) => sum + (plans.find(p => p.code === s.plan)?.price || 0), 0)),
      new_this_month: (await control.query(`select count(*)::int n from shops where date_trunc('month', (created_at at time zone 'Asia/Dhaka')::date) = date_trunc('month', ${TODAY})`)).rows[0].n,
    },
    series: await monthlySeries(control),
    shops, plans, settings,
  };
}

export async function shopPayments(control, subdomain, limit = 50) {
  return (await control.query(`select id, amount::float8 as amount, method, plan, months, from_date, to_date, paid_on, note, recorded_by, created_at
    from payments where subdomain=$1 and deleted_shop is null order by id desc limit $2`, [subdomain, limit])).rows
    .map(p => ({...p, from_date: iso(p.from_date), to_date: iso(p.to_date), paid_on: iso(p.paid_on)}));
}

/**
 * Record a payment and move the shop's paid-until date forward by the plan's months: from the current
 * paid-until date if it hasn't passed, otherwise from today. A shop paused for non-payment starts again.
 */
export async function recordPayment(control, {subdomain, amount, method, plan, months, note, paid_on, by}) {
  const value = money(amount);
  if (!(value > 0) || value > 10_000_000) throw new Error('Enter the amount received');
  if (!['bKash', 'Nagad', 'Rocket', 'Bank', 'Cash', 'Other'].includes(method)) throw new Error('Choose how it was paid');
  const client = await control.connect();
  try {
    await client.query('begin');
    const shop = (await client.query(`select subdomain, plan, paid_until, status, pause_reason, lifetime, (paid_until >= ${TODAY}) as current from shops where subdomain=$1 for update`, [subdomain])).rows[0];
    if (!shop) throw new Error('Shop not found');
    const planCode = plan || shop.plan || 'monthly';
    const p = (await client.query('select code, months from plans where code=$1', [planCode])).rows[0];
    if (!p) throw new Error('Choose a plan');
    // A shop with no end date: the money is recorded, the date stays empty.
    const add = shop.lifetime ? 0 : months === undefined || months === null || months === '' ? p.months : Number(months);
    if (!Number.isInteger(add) || add < 0 || add > 60) throw new Error('Months: 0 to 60');
    const range = (await client.query(`select $1::date as from_date, ($1::date + make_interval(months => $2))::date as to_date`,
      [shop.current ? iso(shop.paid_until) : iso((await client.query(`select ${TODAY} as d`)).rows[0].d), add])).rows[0];
    const paidOn = paid_on && /^\d{4}-\d{2}-\d{2}$/.test(paid_on) ? paid_on : null;
    const row = (await client.query(`insert into payments(subdomain, amount, method, plan, months, from_date, to_date, paid_on, note, recorded_by)
      values($1,$2,$3,$4,$5,$6,$7,coalesce($8::date, ${TODAY}),nullif($9,''),$10) returning id`,
      [subdomain, value, method, p.code, add, add ? range.from_date : null, add ? range.to_date : null, paidOn, String(note || '').slice(0, 300), by || null])).rows[0];
    const resume = shop.status !== 'active' && shop.pause_reason === 'expired';
    await client.query(`update shops set plan=$2, paid_until=case when $3 > 0 then $4::date else paid_until end,
        status=case when $5 then 'active' else status end, pause_reason=case when $5 then null else pause_reason end, updated_at=now()
      where subdomain=$1`, [subdomain, p.code, add, range.to_date, resume]);
    await client.query('commit');
    return {id: row.id, paid_until: add ? iso(range.to_date) : iso(shop.paid_until), resumed: resume};
  } catch (e) { await client.query('rollback').catch(() => {}); throw e; }
  finally { client.release(); }
}

/** A new shop starts with a trial (no payment) or its first payment. */
export async function startSubscription(control, {subdomain, plan, phone, note, trial = true}) {
  const s = await settingsOf(control);
  const p = (await control.query('select code from plans where code=$1', [plan || 'monthly'])).rows[0];
  if (!p) throw new Error('Choose a plan');
  await control.query(`update shops set plan=$2, phone=nullif($3,''), note=nullif($4,''), paid_until=${TODAY} + $5::int, updated_at=now() where subdomain=$1`,
    [subdomain, p.code, String(phone || '').slice(0, 30), String(note || '').slice(0, 300), trial ? Math.max(0, s.trial_days ?? 7) : 0]);
}

/** lifetime: true = no end date, always on (never paused for payment, no renewal SMS). */
export async function updateShop(control, {subdomain, name, plan, phone, note, paid_until, lifetime}) {
  if (name !== undefined && !String(name).trim()) throw new Error('Shop name required');
  if (lifetime === true) paid_until = null;
  if (lifetime === false && !paid_until) throw new Error('Choose the paid-until date, or keep "no end date"');
  if (paid_until !== undefined && paid_until !== null && !/^\d{4}-\d{2}-\d{2}$/.test(paid_until)) throw new Error('Paid until: a date');
  const r = await control.query(`update shops set
      name=coalesce(nullif(trim($2),''), name),
      plan=coalesce($3, plan),
      phone=case when $4::text is null then phone else nullif($4,'') end,
      note=case when $5::text is null then note else nullif($5,'') end,
      paid_until=case when coalesce($8, lifetime) then null when $6 then $7::date else paid_until end,
      lifetime=coalesce($8, lifetime),
      status=case when $8 and pause_reason='expired' then 'active' else status end,
      pause_reason=case when $8 and pause_reason='expired' then null else pause_reason end,
      updated_at=now()
    where subdomain=$1`, [subdomain, name ?? null, plan || null, phone ?? null, note ?? null, paid_until !== undefined, paid_until ?? null, typeof lifetime === 'boolean' ? lifetime : null]);
  if (!r.rowCount) throw new Error('Shop not found');
}

export async function pauseShop(control, subdomain, paused) {
  const r = await control.query(`update shops set status=$2, pause_reason=$3, updated_at=now() where subdomain=$1`,
    [subdomain, paused ? 'suspended' : 'active', paused ? 'manual' : null]);
  if (!r.rowCount) throw new Error('Shop not found');
}

export async function savePlans(control, plans) {
  if (!Array.isArray(plans) || !plans.length) throw new Error('Keep at least one plan');
  if (plans.length > 20) throw new Error('At most 20 plans');
  const client = await control.connect();
  try {
    await client.query('begin');
    const existing = new Set((await client.query('select code from plans')).rows.map(r => r.code));
    const kept = new Set();
    let sort = 0;
    for (const p of plans) {
      const price = money(p.price), months = Number(p.months), label = String(p.label || '').trim().slice(0, 40);
      if (!(price >= 0) || !Number.isInteger(months) || months < 1 || months > 60 || !label) throw new Error('Each plan needs a name, 1-60 months and a price');
      sort++;
      if (p.code) {
        if (!existing.has(p.code)) throw new Error(`No plan "${p.code}"`);
        await client.query('update plans set label=$2, months=$3, price=$4, sort=$5 where code=$1', [p.code, label, months, price, sort]);
        kept.add(p.code);
      } else {
        // A new plan: its code comes from the name (letters and digits), made unique.
        const stem = (label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 14) || `plan-${months}m`).replace(/-+$/, '');
        let code = stem, n = 2;
        while (existing.has(code) || kept.has(code)) code = `${stem.slice(0, 16)}-${n++}`;
        await client.query('insert into plans(code,label,months,price,sort) values($1,$2,$3,$4,$5)', [code, label, months, price, sort]);
        kept.add(code);
      }
    }
    // Plans left out are removed, unless a shop or a payment still uses them.
    for (const code of existing) {
      if (kept.has(code)) continue;
      const used = (await client.query(`select (select count(*) from shops where plan=$1)::int shops, (select count(*) from payments where plan=$1)::int pays`, [code])).rows[0];
      const label = (await client.query('select label from plans where code=$1', [code])).rows[0]?.label || code;
      if (used.shops) throw Object.assign(new Error(`"${label}" is used by ${used.shops} shop(s). Move them to another plan first.`), {plan_in_use: label});
      if (used.pays) throw Object.assign(new Error(`"${label}" has past payments, so it cannot be removed. Rename it instead.`), {plan_in_use: label});
      await client.query('delete from plans where code=$1', [code]);
    }
    await client.query('commit');
  } catch (e) { await client.query('rollback').catch(() => {}); throw e; }
  finally { client.release(); }
}

export async function saveSettings(control, settings) {
  for (const key of ['grace_days', 'trial_days', 'warn_days']) {
    if (settings[key] === undefined) continue;
    const v = Number(settings[key]);
    if (!Number.isInteger(v) || v < 0 || v > 60) throw new Error('Days: 0 to 60');
    await control.query('update admin_settings set value=$2 where key=$1', [key, String(v)]);
  }
  // One-time, non-refundable setup fee shown on the website (0 = not shown).
  if (settings.setup_fee !== undefined) {
    const fee = Number(settings.setup_fee);
    if (!Number.isInteger(fee) || fee < 0 || fee > 1000000) throw new Error('Setup fee: 0 to 1,000,000 taka, whole taka');
    await control.query(`insert into admin_settings(key, value) values('setup_fee',$1) on conflict (key) do update set value=excluded.value`, [String(fee)]);
  }
}

/** Daily: pause every active shop whose paid-until date plus the grace days has passed. Returns the paused shops. */
export async function pauseExpired(control) {
  const s = await settingsOf(control);
  return (await control.query(`update shops set status='suspended', pause_reason='expired', updated_at=now()
    where status='active' and not lifetime and paid_until is not null and paid_until + $1::int < ${TODAY} returning subdomain`, [s.grace_days ?? 3])).rows.map(r => r.subdomain);
}

/** What a shop's own users see: days left, for the "renew soon" notice. */
export async function subscriptionOf(control, subdomain) {
  const s = await settingsOf(control);
  const r = (await control.query(`select paid_until, lifetime, (paid_until - ${TODAY}) as days_left from shops where subdomain=$1`, [subdomain])).rows[0];
  if (!r || !r.paid_until || r.lifetime) return {paid_until: null, days_left: null, warn: false, grace_days: s.grace_days ?? 3};
  const days = Number(r.days_left);
  return {paid_until: iso(r.paid_until), days_left: days, warn: days <= (s.warn_days ?? 7), grace_days: s.grace_days ?? 3};
}

/** The last 12 months (Bangladesh calendar): money received, payments, and how many shops existed at month end. */
export async function monthlySeries(control) {
  return (await control.query(`with m as (
      select generate_series(date_trunc('month', ${TODAY}) - interval '11 months', date_trunc('month', ${TODAY}), interval '1 month')::date as month)
    select to_char(m.month, 'YYYY-MM') as month,
      coalesce((select sum(amount) from payments p where date_trunc('month', p.paid_on) = m.month), 0)::float8 as income,
      (select count(*) from payments p where date_trunc('month', p.paid_on) = m.month)::int as payments,
      (select count(*) from shops s where (s.created_at at time zone 'Asia/Dhaka')::date < (m.month + interval '1 month'))::int as shops
    from m order by m.month`)).rows;
}

const RECEIPT = id => 'BP-' + String(id).padStart(6, '0');
/** Every payment, newest first, with filters. */
export async function listPayments(control, {from, to, method, subdomain, limit = 200, offset = 0} = {}) {
  const where = [], args = [];
  const add = (sql, v) => { args.push(v); where.push(sql.replace('?', '$' + args.length)); };
  if (from && /^\d{4}-\d{2}-\d{2}$/.test(from)) add('p.paid_on >= ?::date', from);
  if (to && /^\d{4}-\d{2}-\d{2}$/.test(to)) add('p.paid_on <= ?::date', to);
  if (method) add('p.method = ?', String(method));
  if (subdomain) { add('p.subdomain = ?', String(subdomain)); where.push('p.deleted_shop is null'); }
  const w = where.length ? 'where ' + where.join(' and ') : '';
  const lim = Math.min(Math.max(Number(limit) || 200, 1), 5000), off = Math.max(Number(offset) || 0, 0);
  const rows = (await control.query(`select p.id, p.subdomain, coalesce(s.name, d.name, p.subdomain) as shop, (s.subdomain is null) as deleted, p.amount::float8 as amount, p.method, p.plan, p.months,
      p.from_date, p.to_date, p.paid_on, p.note, p.recorded_by, p.created_at
    from payments p left join shops s on s.subdomain=p.subdomain and p.deleted_shop is null left join deleted_shops d on d.id=p.deleted_shop ${w} order by p.paid_on desc, p.id desc limit ${lim} offset ${off}`, args)).rows
    .map(p => ({...p, receipt: RECEIPT(p.id), from_date: iso(p.from_date), to_date: iso(p.to_date), paid_on: iso(p.paid_on)}));
  const sum = (await control.query(`select coalesce(sum(p.amount),0)::float8 as total, count(*)::int as n from payments p ${w}`, args)).rows[0];
  return {rows, total: money(sum.total), count: sum.n};
}

export async function paymentReceipt(control, id) {
  if (!/^\d{1,12}$/.test(String(id))) return null;
  const p = (await control.query(`select p.id, p.subdomain, coalesce(s.name, d.name, p.subdomain) as shop, coalesce(s.phone, d.phone) as phone, (s.subdomain is null) as deleted,
      p.amount::float8 as amount, p.method, p.plan, pl.label as plan_label, p.months, p.from_date, p.to_date, p.paid_on, p.note, p.recorded_by, p.created_at
    from payments p left join shops s on s.subdomain=p.subdomain and p.deleted_shop is null left join deleted_shops d on d.id=p.deleted_shop
      left join plans pl on pl.code=p.plan where p.id=$1`, [id])).rows[0];
  return p ? {...p, receipt: RECEIPT(p.id), from_date: iso(p.from_date), to_date: iso(p.to_date), paid_on: iso(p.paid_on)} : null;
}

export async function shopReminders(control, subdomain, limit = 20) {
  return (await control.query(`select paid_until, days_before, phone, status, response, created_at from sms_reminders
    where subdomain=$1 order by id desc limit $2`, [subdomain, limit])).rows.map(r => ({...r, paid_until: iso(r.paid_until)}));
}

// ---- Super admin sign-in (scrypt passwords, 12-hour sessions stored hashed).
const sha = s => createHash('sha256').update(s).digest('hex');
export async function hashPassword(pw) {
  const salt = randomBytes(16);
  const key = await scrypt(String(pw), salt, 64, {N: 16384, r: 8, p: 1});
  return `scrypt$${salt.toString('base64')}$${key.toString('base64')}`;
}
async function checkPassword(pw, stored) {
  const [kind, salt, key] = String(stored).split('$');
  if (kind !== 'scrypt' || !salt || !key) return false;
  const want = Buffer.from(key, 'base64');
  const got = await scrypt(String(pw), Buffer.from(salt, 'base64'), want.length, {N: 16384, r: 8, p: 1});
  return timingSafeEqual(got, want);
}
/** For dangerous actions: the signed-in admin's password again, and the 6-digit code when two-step sign-in is on. */
export async function confirmAdmin(control, username, password, code) {
  const row = (await control.query('select username, password_hash, totp_enabled, totp_secret, totp_last_step from admins where username=$1', [String(username || '')])).rows[0];
  if (!row || !(await checkPassword(password, row.password_hash))) throw new Error('Wrong password');
  if (row.totp_enabled) {
    const step = verifyTotp(row.totp_secret, code, {lastStep: Number(row.totp_last_step)});
    if (step === null) throw new Error('Enter the newest 6-digit code from your authenticator app');
    const used = await control.query('update admins set totp_last_step=$2 where username=$1 and totp_last_step < $2', [row.username, step]);
    if (!used.rowCount) throw new Error('Enter the newest 6-digit code from your authenticator app');
  }
}
export async function setAdminPassword(control, username, password) {
  if (!/^[a-z0-9._-]{3,32}$/.test(username)) throw new Error('Username: 3-32 lower-case letters, digits, dot, dash or underscore');
  if (String(password).length < 10) throw new Error('Password: at least 10 characters');
  await control.query(`insert into admins(username, password_hash) values($1,$2) on conflict (username) do update set password_hash=excluded.password_hash`,
    [username, await hashPassword(password)]);
  await control.query('delete from admin_sessions where username=$1', [username]);
}
const DUMMY = 'scrypt$AAAAAAAAAAAAAAAAAAAAAA==$' + Buffer.alloc(64).toString('base64');
/**
 * Password, then (when two-step sign-in is on) the 6-digit code. Returns {token, username}, {need_code: true}
 * (password right, code missing or wrong) or null (wrong password).
 */
export async function adminLogin(control, username, password, code) {
  const row = (await control.query('select username, password_hash, totp_enabled, totp_secret, totp_last_step from admins where username=$1', [String(username || '').toLowerCase()])).rows[0];
  const ok = await checkPassword(password, row?.password_hash || DUMMY); // same work whether or not the user exists
  if (!row || !ok) return null;
  if (row.totp_enabled) {
    const step = verifyTotp(row.totp_secret, code, {lastStep: Number(row.totp_last_step)});
    if (step === null) return {need_code: true, wrong_code: !!String(code || '').trim()};
    // A code works once: refuse it if it is replayed, even within its 30 seconds.
    const used = await control.query('update admins set totp_last_step=$2 where username=$1 and totp_last_step < $2', [row.username, step]);
    if (!used.rowCount) return {need_code: true, wrong_code: true};
  }
  const token = randomBytes(32).toString('base64url');
  await control.query(`delete from admin_sessions where expires_at < now()`);
  await control.query(`insert into admin_sessions(token_hash, username, expires_at) values($1,$2, now() + interval '12 hours')`, [sha(token), row.username]);
  return {token, username: row.username};
}

/** Two-step sign-in: start (new secret, not yet on), confirm with a code (on), or turn off (needs a code). */
export async function totpStatus(control, username) {
  const r = (await control.query('select totp_enabled from admins where username=$1', [username])).rows[0];
  return {enabled: !!r?.totp_enabled};
}
export async function totpBegin(control, username, secret) {
  await control.query('update admins set totp_pending=$2 where username=$1', [username, secret]);
}
export async function totpConfirm(control, username, code) {
  const r = (await control.query('select totp_pending from admins where username=$1', [username])).rows[0];
  if (!r?.totp_pending) throw new Error('Start again: the setup has expired');
  const step = verifyTotp(r.totp_pending, code);
  if (step === null) throw new Error('That code is not right. Check the time on your phone and try the newest code.');
  await control.query('update admins set totp_secret=totp_pending, totp_pending=null, totp_enabled=true, totp_last_step=$2 where username=$1', [username, step]);
}
export async function totpDisable(control, username, code) {
  const r = (await control.query('select totp_secret, totp_last_step from admins where username=$1 and totp_enabled', [username])).rows[0];
  if (!r) return;
  if (verifyTotp(r.totp_secret, code, {lastStep: Number(r.totp_last_step)}) === null) throw new Error('That code is not right');
  await control.query('update admins set totp_enabled=false, totp_secret=null, totp_pending=null, totp_last_step=-1 where username=$1', [username]);
}
/** Lost phone: from the server only (bikripro admin:2fa-off <name>). */
export async function totpReset(control, username) {
  const r = await control.query('update admins set totp_enabled=false, totp_secret=null, totp_pending=null, totp_last_step=-1 where username=$1', [username]);
  if (!r.rowCount) throw new Error(`No admin "${username}"`);
  await control.query('delete from admin_sessions where username=$1', [username]);
}

export async function adminSession(control, token) {
  if (!token || token.length > 100) return null;
  return (await control.query('select username from admin_sessions where token_hash=$1 and expires_at > now()', [sha(token)])).rows[0]?.username || null;
}
export async function adminLogout(control, token) { if (token) await control.query('delete from admin_sessions where token_hash=$1', [sha(token)]); }
export async function hasAdmin(control) { return (await control.query('select 1 from admins limit 1')).rowCount > 0; }

/** SMS reminder settings from the admin panel. An empty API key keeps the saved one. */
export async function saveTextSettings(control, input = {}) {
  const set = async (k, v) => control.query('update admin_settings set value=$2 where key=$1', [k, String(v)]);
  if (input.sms_enabled !== undefined) await set('sms_enabled', input.sms_enabled ? '1' : '0');
  if (input.sms_days !== undefined) {
    const days = [...new Set(String(input.sms_days).split(/[,\s]+/).filter(Boolean).map(Number))];
    if (!days.length || days.some(n => !Number.isInteger(n) || n < 0 || n > 60)) throw new Error('Days before: whole numbers 0-60, separated by commas (e.g. 7, 3, 1)');
    await set('sms_days', days.sort((a, b) => b - a).join(','));
  }
  if (input.sms_provider !== undefined) await set('sms_provider', input.sms_provider === 'onecodesoft' ? 'onecodesoft' : 'url');
  if (input.sms_ocs_base !== undefined) {
    // OneCodeSoft: the base URL from its dashboard (Dashboard › API), e.g. https://sms.ocs-api.top/api
    const b = String(input.sms_ocs_base).trim().replace(/\/+$/, '').replace(/\/v3(\/(send-sms|balance))?$/i, '');
    if (b && (!/^https:\/\/[^\s{}]+$/i.test(b) || b.length > 300)) throw new Error('OneCodeSoft base URL must start with https://');
    await set('sms_ocs_base', b);
  }
  if (input.sms_url !== undefined) {
    const u = String(input.sms_url).trim();
    if (u && (!/^https:\/\/[^\s]+$/i.test(u) || u.length > 600)) throw new Error('Gateway URL must start with https://');
    if (u && !u.includes('{number}')) throw new Error('Gateway URL must contain {number} and {message}');
    if (u && !u.includes('{message}')) throw new Error('Gateway URL must contain {number} and {message}');
    await set('sms_url', u);
  }
  if (input.sms_api_key) await set('sms_api_key', String(input.sms_api_key).trim().slice(0, 300));
  if (input.sms_api_key_clear) await set('sms_api_key', '');
  if (input.sms_sender_id !== undefined) await set('sms_sender_id', String(input.sms_sender_id).trim().slice(0, 40));
  if (input.sms_number_format !== undefined) await set('sms_number_format', input.sms_number_format === 'local' ? 'local' : 'intl');
  if (input.sms_template !== undefined) {
    const t = String(input.sms_template).trim();
    if (!t || t.length > 480) throw new Error('Message: 1-480 characters');
    await set('sms_template', t);
  }
  if (input.sms_send_hour !== undefined) {
    const h = Number(input.sms_send_hour);
    if (!Number.isInteger(h) || h < 0 || h > 23) throw new Error('Send time: an hour from 0 to 23');
    await set('sms_send_hour', String(h));
  }
}
export async function publicTextSettings(control) {
  const s = await textSettings(control);
  return {sms_enabled: s.sms_enabled === '1', sms_days: s.sms_days, sms_provider: s.sms_provider === 'onecodesoft' ? 'onecodesoft' : 'url', sms_ocs_base: s.sms_ocs_base || '',
    sms_url: s.sms_url, sms_api_key_set: !!s.sms_api_key,
    sms_sender_id: s.sms_sender_id, sms_number_format: s.sms_number_format, sms_template: s.sms_template,
    sms_send_hour: Number(s.sms_send_hour || 10), sms_last_run: s.sms_last_run || ''};
}

/** What the public website shows: plans (cheapest per month first) and the free-trial length. */
export async function publicOffer(control) {
  const plans = (await control.query('select code, label, months, price::float8 as price from plans order by sort, months')).rows
    .map(p => ({...p, per_month: Math.round(p.price / p.months)}));
  const s = await settingsOf(control);
  const t = await textSettings(control);
  // App download links set in the admin panel (Settings → Website app links); empty = no link.
  const apps = Object.fromEntries(APP_KEYS.map(k => [k, t['app_link_' + k] || '']).filter(([, v]) => v));
  return {plans, trial_days: s.trial_days ?? 7, setup_fee: s.setup_fee ?? 0, apps};
}
export const APP_KEYS = ['windows', 'android', 'ios', 'mac', 'linux'];
export async function appLinks(control) {
  const t = await textSettings(control);
  return Object.fromEntries(APP_KEYS.map(k => [k, t['app_link_' + k] || '']));
}
/** Each link: empty, or a public https address (a file, a Google Drive or Play Store page …). */
export async function saveAppLinks(control, links = {}) {
  for (const k of APP_KEYS) {
    if (links[k] === undefined) continue;
    const v = String(links[k] || '').trim();
    if (v) {
      let u; try { u = new URL(v); } catch { throw new Error(`${k}: enter a full link starting with https://`); }
      if (u.protocol !== 'https:' || u.username || u.password || v.length > 500) throw new Error(`${k}: enter a full link starting with https://`);
    }
    await control.query(`insert into admin_settings(key, value) values($1,$2) on conflict (key) do update set value=excluded.value`, ['app_link_' + k, v]);
  }
  return appLinks(control);
}
/** A free-trial request from the website. Returns {id} or throws a message the visitor can read. */
export async function addTrialRequest(control, {shop_name, phone, subdomain, ip, fee_ok}) {
  const name = String(shop_name || '').trim().replace(/\s+/g, ' ').slice(0, 120);
  const tel = String(phone || '').replace(/[^0-9+]/g, '').slice(0, 30);
  const sub = String(subdomain || '').trim().toLowerCase();
  if (!name) throw new Error('name');
  if (!/^(\+?880|0)1[3-9][0-9]{8}$/.test(tel)) throw new Error('phone');
  if (!/^[a-z0-9](?:[a-z0-9-]{0,30}[a-z0-9])?$/.test(sub)) throw new Error('address');
  if ((await control.query('select 1 from shops where subdomain=$1', [sub])).rowCount) throw new Error('taken');
  // With a setup fee set, the person must tick that they understand it (one time, non-refundable).
  const fee = (await settingsOf(control)).setup_fee || 0;
  if (fee > 0 && fee_ok !== true) throw new Error('fee');
  // The same request twice (a double click, or coming back later) is one request.
  const dup = (await control.query(`select id from trial_requests where status='new' and (subdomain=$1 or phone=$2) limit 1`, [sub, tel])).rows[0];
  if (dup) return {id: Number(dup.id), duplicate: true};
  const r = await control.query('insert into trial_requests(shop_name, phone, subdomain, ip, setup_fee) values($1,$2,$3,$4,$5) returning id', [name, tel, sub, String(ip || '').slice(0, 64), fee > 0 ? fee : null]);
  return {id: Number(r.rows[0].id)};
}
export async function trialRequests(control, {status = 'new', limit = 200} = {}) {
  const where = status === 'all' ? '' : 'where t.status=$2';
  const args = status === 'all' ? [Math.min(Number(limit) || 200, 500)] : [Math.min(Number(limit) || 200, 500), String(status)];
  return (await control.query(`select t.id::int, t.shop_name, t.phone, t.subdomain, t.setup_fee::float8 as setup_fee, t.status, t.handled_by, t.handled_at, t.created_at,
      exists(select 1 from shops s where s.subdomain=t.subdomain) as taken
    from trial_requests t ${where} order by t.id desc limit $1`, args)).rows;
}
export async function countNewTrials(control) { return (await control.query(`select count(*)::int n from trial_requests where status='new'`)).rows[0].n; }
export async function setTrialStatus(control, id, status, by) {
  if (!['new', 'done', 'dismissed'].includes(status)) throw new Error('Unknown status');
  const r = await control.query(`update trial_requests set status=$2, handled_by=case when $2='new' then null else $3 end,
    handled_at=case when $2='new' then null else now() end where id=$1`, [Number(id) || 0, status, by]);
  if (!r.rowCount) throw new Error('Request not found');
}
