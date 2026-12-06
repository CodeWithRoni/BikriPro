// What the admin panel shows about the server and each shop: memory, disk, load, the nightly copies on disk,
// and how much a shop is used. Read-only; nothing secret is returned.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createPool} from './db.mjs';

const BACKUP_DIR = () => process.env.BIKRIPRO_BACKUP_DIR || '/srv/bikripro/backups';

async function meminfo() {
  try {
    const text = await fs.readFile('/proc/meminfo', 'utf8');
    const kb = k => Number((text.match(new RegExp(`^${k}:\\s+(\\d+)`, 'm')) || [])[1] || 0) * 1024;
    return {total: kb('MemTotal'), available: kb('MemAvailable') || os.freemem(), swap_total: kb('SwapTotal'), swap_free: kb('SwapFree')};
  } catch { return {total: os.totalmem(), available: os.freemem(), swap_total: 0, swap_free: 0}; }
}

export async function serverStatus(control) {
  const mem = await meminfo();
  let disk = null;
  try { const s = await fs.statfs('/'); disk = {total: s.blocks * s.bsize, free: s.bavail * s.bsize}; } catch { /* not available */ }
  const cpus = os.cpus().length || 1, load = os.loadavg();
  const release = path.basename(path.resolve(new URL('../..', import.meta.url).pathname));
  let revision = '';
  try { revision = (await fs.readFile(new URL('../../REVISION', import.meta.url), 'utf8')).trim().slice(0, 40); } catch { /* development */ }
  const db = (await control.query(`select coalesce(sum(pg_database_size(datname)),0)::float8 as bytes from pg_database where datname like 'bikripro%'`)).rows[0];
  const pg = (await control.query('show server_version')).rows[0].server_version;
  return {
    hostname: os.hostname(), uptime: Math.round(os.uptime()), cpus, load: load.map(n => Math.round(n * 100) / 100),
    cpu_percent: Math.min(100, Math.round(load[0] / cpus * 100)),
    memory: {...mem, used_percent: mem.total ? Math.round((1 - mem.available / mem.total) * 100) : 0},
    disk: disk && {...disk, used_percent: Math.round((1 - disk.free / disk.total) * 100)},
    databases_bytes: db.bytes, postgres: pg.split(' ')[0], node: process.version, release, revision,
  };
}

/** The nightly copies (and pre-update copies) in the backup folder. */
export async function diskBackups(shops) {
  const dir = BACKUP_DIR();
  let names;
  try { names = await fs.readdir(dir); } catch { return {available: false, dir}; }
  const nightly = names.filter(n => /^\d{4}-\d{2}-\d{2}$/.test(n)).sort().reverse();
  const preUpdate = names.filter(n => n.startsWith('pre-update-')).sort().reverse();
  const latest = nightly[0] || null;
  const files = {};
  if (latest) for (const s of shops) {
    try { const st = await fs.stat(path.join(dir, latest, `${s.db_name}.dump`)); files[s.subdomain] = {bytes: st.size, at: st.mtime.toISOString()}; }
    catch { files[s.subdomain] = null; }
  }
  let latestAt = null;
  if (latest) try { latestAt = (await fs.stat(path.join(dir, latest))).mtime.toISOString(); } catch { /* gone */ }
  return {available: true, dir, latest, latest_at: latestAt, days_kept: nightly.length, pre_update: preUpdate.slice(0, 5), files};
}

/** One shop's numbers: users, branches, products, sales this month, last sale and sign-in, database size. */
export async function shopUsage(control, shop, {connection = {}} = {}) {
  const pool = createPool(shop.db_name, {connection, max: 1});
  try {
    const q = async (sql, args) => (await pool.query(sql, args)).rows[0] || {};
    const users = await q(`select count(*) filter (where is_active)::int as active, count(*)::int as total, max(last_login_at)::text as last_login from users`);
    const branches = await q(`select count(*)::int as n from branches where is_active`);
    const products = await q(`select count(*)::int as n from products where is_active`);
    const month = await q(`select count(*)::int as n, coalesce(sum(grand_total),0)::float8 as total from sales
      where status <> 'cancelled' and date_trunc('month', sale_date) = date_trunc('month', bp_today())`);
    const lastSale = await q(`select max(sale_date)::text as at from sales`);
    const size = (await control.query('select pg_database_size($1)::float8 as bytes', [shop.db_name])).rows[0].bytes;
    return {
      users: users.active ?? 0, users_total: users.total ?? 0, set_up: !!users.last_login, branches: branches.n ?? 1, products: products.n ?? 0,
      sales_month: month.n ?? 0, sales_month_total: month.total ?? 0, last_sale: lastSale.at || null,
      last_seen: users.last_login || null, db_bytes: size,
    };
  } finally { await pool.end(); }
}

/** A shop database: size of each table and its rows (admin → shop → "Where the space goes"). */
export async function shopTables(control, shop, {connection = {}} = {}) {
  const pool = createPool(shop.db_name, {connection, max: 1});
  try {
    const {rows} = await pool.query(`select n.nspname as schema, c.relname as name, pg_total_relation_size(c.oid)::float8 as bytes,
        greatest(coalesce(s.n_live_tup, 0), c.reltuples::bigint, 0)::float8 as estimate
      from pg_class c join pg_namespace n on n.oid = c.relnamespace left join pg_stat_user_tables s on s.relid = c.oid
      where c.relkind in ('r', 'p', 'm') and n.nspname not in ('pg_catalog', 'information_schema') and n.nspname not like 'pg_toast%' and n.nspname not like 'pg_temp%'
      order by 3 desc, 2`);
    // Exact row counts for the shop's own tables (small shops; the count stops at a sane limit for very big ones).
    for (const r of rows) {
      if (r.schema !== 'public') continue;
      try { r.rows = Number((await pool.query(`select count(*)::float8 as n from (select 1 from public."${r.name.replace(/"/g, '""')}" limit 5000000) x`)).rows[0].n); }
      catch { r.rows = Math.round(r.estimate); }
    }
    for (const r of rows) { if (r.rows === undefined) r.rows = Math.round(r.estimate); delete r.estimate; }
    const total = (await control.query('select pg_database_size($1)::float8 as bytes', [shop.db_name])).rows[0].bytes;
    const tables = rows.reduce((t, r) => t + r.bytes, 0);
    return {total, tables, system: Math.max(total - tables, 0), list: rows};
  } finally { await pool.end(); }
}
