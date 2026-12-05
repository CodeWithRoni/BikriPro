// The shop list (control database) and creating a shop: its own PostgreSQL database with every migration.
import {randomBytes, randomInt} from 'node:crypto';
import pg from 'pg';
import bcrypt from 'bcryptjs';
import fs from 'node:fs/promises';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {createPool, migrate} from './db.mjs';
import {initBilling} from './billing.mjs';

export const RESERVED = new Set(['www', 'api', 'app', 'admin', 'mail', 'smtp', 'ftp', 'static', 'cdn', 'status', 'docs', 'help', 'support', 'bikripro', 'demo']);
export const validSubdomain = s => typeof s === 'string' && /^[a-z0-9](?:[a-z0-9-]{0,30}[a-z0-9])?$/.test(s) && !RESERVED.has(s);
export const dbNameFor = sub => 'bikripro_shop_' + sub.replace(/-/g, '_');
/** Where a shop's product photos and logo live on the server. */
export const uploadDirFor = sub => path.join(process.env.BIKRIPRO_UPLOAD_ROOT || '/srv/bikripro/uploads', sub);

const CONTROL_SQL = `
create table if not exists shops(
 subdomain text primary key,
 name text not null check (length(name) between 1 and 120),
 db_name text not null unique,
 status text not null default 'active' check (status in ('active','suspended')),
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now()
);`;

export async function initControl(control) { await control.query(CONTROL_SQL); await initBilling(control); }
export async function listShops(control) {
  return (await control.query('select subdomain, name, db_name, status, pause_reason, plan, paid_until, created_at from shops order by created_at')).rows;
}
export async function setStatus(control, sub, status) {
  const r = await control.query(`update shops set status=$2, pause_reason=case when $2='active' then null else 'manual' end, updated_at=now() where subdomain=$1`, [sub, status]);
  if (!r.rowCount) throw new Error(`No shop "${sub}"`);
}

/** A password that is easy to read out on the phone: 10 letters and digits, no look-alikes (0/O, 1/l). */
export function newPassword(length = 10) {
  const chars = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ23456789';
  let out = '';
  for (let i = 0; i < length; i++) out += chars[randomInt(chars.length)];
  return out;
}
const newPin = () => String(randomInt(1000, 10000));

/**
 * The owner's sign-in: user "admin" (the shop's Administrator) gets a new random password, and the
 * security PIN (needed for deletes, resets, restores) a new random 4 digits. Old sign-ins stop working.
 * Returns {username, password, pin}. Shown once in the admin panel; never stored in the control database.
 */
export async function setOwnerLogin(shopPool, {pin = true} = {}) {
  const password = newPassword();
  const r = await shopPool.query(
    `update users set password_hash=$1, is_active=true where id = (select id from users where role='admin' order by (username='admin') desc, id limit 1) returning username`,
    [await bcrypt.hash(password, 10)]);
  if (!r.rowCount) throw new Error('This shop has no Administrator account');
  // A new signing secret signs everyone out (the owner's old password may have been seen by others).
  await shopPool.query(`update settings set setting_value=$1 where setting_key='jwt_secret'`, [randomBytes(32).toString('hex')]);
  let newPinValue = null;
  if (pin) {
    newPinValue = newPin();
    await shopPool.query(`insert into settings(setting_key, setting_value) values('security_pin_hash',$1)
      on conflict (setting_key) do update set setting_value=excluded.setting_value`, [await bcrypt.hash(newPinValue, 10)]);
  }
  return {username: r.rows[0].username, password, pin: newPinValue};
}

/** Create a shop: database, migrations, owner sign-in. Returns { subdomain, db_name, owner: {username, password, pin} }. */
export async function createShop({control, connection = {}, subdomain, name, phone}) {
  if (!validSubdomain(subdomain)) throw new Error('Subdomain: 1-32 lower-case letters, digits or dashes, not a reserved name');
  if (!name || !String(name).trim()) throw new Error('Shop name required');
  const exists = await control.query('select 1 from shops where subdomain=$1', [subdomain]);
  if (exists.rowCount) throw new Error(`Shop "${subdomain}" already exists`);
  const dbName = dbNameFor(subdomain);
  // CREATE DATABASE cannot take parameters; the name is checked above (letters, digits, underscores only).
  await control.query(`create database ${pg.escapeIdentifier(dbName)} template template0 encoding 'UTF8'`);
  const pool = createPool(dbName, {connection, max: 1});
  try {
    await migrate(pool);
    // The shop's name and phone on receipts and the sign-in screen
    for (const [k, v] of [['shop_name', String(name).trim()], ['shop_phone', String(phone || '').trim()]]) {
      if (!v) continue;
      await pool.query(`insert into settings(setting_key, setting_value) values($1,$2) on conflict (setting_key) do update set setting_value=excluded.setting_value`, [k, v]);
    }
    const owner = await setOwnerLogin(pool);
    await control.query('insert into shops(subdomain, name, db_name) values($1,$2,$3)', [subdomain, String(name).trim(), dbName]);
    await pool.end();
    await fs.mkdir(uploadDirFor(subdomain), {recursive: true}).catch(() => {});
    return {subdomain, db_name: dbName, owner};
  } catch (e) {
    // Half-made: remove the database so the same shop can be created again.
    await pool.end().catch(() => {});
    await control.query(`drop database if exists ${pg.escapeIdentifier(dbName)}`).catch(() => {});
    throw e;
  }
}

/**
 * Remove a shop for good: a last copy of its database and photos (backups/deleted-<shop>-<time>, removed with
 * the other copies after 7 days), its payments kept for the income history (moved to deleted_shops), its row
 * (renewal SMS records go with it) and its database. `beforeDrop` closes the server's own connections to it.
 * Returns {last_copy, database_removed}.
 */
export async function deleteShop({control, subdomain, by, backupDir = process.env.BIKRIPRO_BACKUP_DIR || '/srv/bikripro/backups', dump = dumpDatabase, beforeDrop = async () => {}}) {
  const shop = (await control.query('select subdomain, name, db_name, phone, plan, created_at from shops where subdomain=$1', [String(subdomain || '')])).rows[0];
  if (!shop) throw new Error('Shop not found');
  // The last copy first: without it nothing is removed.
  const stamp = new Date(Date.now() + 6 * 3600e3).toISOString().slice(0, 16).replace(/[-:T]/g, '');
  const dir = path.join(backupDir, `deleted-${shop.subdomain}-${stamp}`);
  try {
    await fs.mkdir(dir, {recursive: true, mode: 0o700});
    await dump(shop.db_name, path.join(dir, shop.db_name + '.dump'));
    const uploads = uploadDirFor(shop.subdomain);
    if (await fs.stat(uploads).then(() => true, () => false)) await fs.cp(uploads, path.join(dir, 'uploads'), {recursive: true});
  } catch (e) {
    await fs.rm(dir, {recursive: true, force: true}).catch(() => {});
    throw new Error('Could not make the last copy of this shop, so nothing was deleted: ' + String(e.message || e).slice(0, 160));
  }
  const client = await control.connect();
  try {
    await client.query('begin');
    const d = (await client.query(`insert into deleted_shops(subdomain, name, phone, plan, created_at, deleted_by, last_copy) values($1,$2,$3,$4,$5,$6,$7) returning id`,
      [shop.subdomain, shop.name, shop.phone, shop.plan, shop.created_at, by || null, dir])).rows[0];
    await client.query('update payments set deleted_shop=$2 where subdomain=$1 and deleted_shop is null', [shop.subdomain, d.id]);
    await client.query('delete from owner_resets where subdomain=$1', [shop.subdomain]);
    await client.query('delete from shops where subdomain=$1', [shop.subdomain]);
    await client.query('commit');
  } catch (e) { await client.query('rollback').catch(() => {}); throw e; }
  finally { client.release(); }
  // The shop is gone from the list; now its database and photos.
  let removed = true;
  try {
    await beforeDrop(shop.subdomain);
    await control.query(`drop database if exists ${pg.escapeIdentifier(shop.db_name)} with (force)`);
    await fs.rm(uploadDirFor(shop.subdomain), {recursive: true, force: true});
  } catch (e) {
    removed = false;
    console.error('Deleted shop, but its database stayed', shop.db_name, e.message);
  }
  return {last_copy: dir, database_removed: removed};
}

/** pg_dump of one database (custom format), written next to the target and renamed when complete. */
export function dumpDatabase(dbName, file) {
  return new Promise((resolve, reject) => {
    execFile('pg_dump', ['-Fc', '-Z', '6', '-d', dbName, '-f', file + '.tmp'], {timeout: 10 * 60000, maxBuffer: 1 << 20}, async (err, _out, stderr) => {
      if (err) return reject(new Error(String(stderr || err.message).trim().slice(0, 200)));
      try { await fs.rename(file + '.tmp', file); resolve(); } catch (e) { reject(e); }
    });
  });
}

/**
 * Forgotten owner password: a new random password (and PIN) for the shop's Administrator, shown once in
 * the admin panel. Recorded (who, when — not the password) in owner_resets.
 */
export async function resetOwnerLogin({control, connection = {}, subdomain, by, pin = true}) {
  const shop = (await control.query('select subdomain, db_name from shops where subdomain=$1', [String(subdomain || '')])).rows[0];
  if (!shop) throw new Error('Shop not found');
  const pool = createPool(shop.db_name, {connection, max: 1});
  try {
    const owner = await setOwnerLogin(pool, {pin});
    await control.query(`insert into owner_resets(subdomain, created_by, expires_at, used_at) values($1,$2,now(),now())`, [shop.subdomain, by || null]);
    return {owner};
  } finally { await pool.end().catch(() => {}); }
}
