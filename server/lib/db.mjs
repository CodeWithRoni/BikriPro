// PostgreSQL for the BikriPro multi-shop server: one small pool per database, and the shop migrations.
// Every shop database is built from the same supabase/migrations as a single shop (idempotent, safe to rerun).
import pg from 'pg';
import migrateShop from '../../backend/src/db/migrate.js';

/** A small pool for one database. Shops share one PostgreSQL server, so each keeps only a few connections. */
export function createPool(database, {connection = {}, max = 3} = {}) {
  const pool = new pg.Pool({...connection, database, max, idleTimeoutMillis: 30000, connectionTimeoutMillis: 10000, application_name: 'bikripro'});
  pool.on('error', () => {}); // an idle connection dropped by the server; the next query reconnects
  return pool;
}

/** Bring one shop database up to date. */
export async function migrate(pool) {
  await migrateShop(pool, {quiet: true});
}
