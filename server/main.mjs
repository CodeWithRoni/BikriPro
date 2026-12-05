// BikriPro multi-shop server entry point (systemd runs `node main.mjs`). Settings come from /etc/bikripro/bikripro.env:
//   BIKRIPRO_BASE_DOMAIN   e.g. bikripro.com.bd — shops live at <shop>.bikripro.com.bd, the panel at admin.…
//   BIKRIPRO_PORT          default 8788 (Caddy forwards here; listen on localhost only)
//   PGHOST, PGPORT, PGUSER, PGPASSWORD   the PostgreSQL login (role "bikripro", owns every shop database)
//   BIKRIPRO_CONTROL_DB    default bikripro_control (the shop list, plans, payments, admins)
//   BIKRIPRO_UPLOAD_ROOT   default /srv/bikripro/uploads (each shop's photos in <root>/<shop>)
//   BIKRIPRO_BACKUP_DIR    default /srv/bikripro/backups (nightly copies, read by the admin panel)
//   BIKRIPRO_DEV_SHOP      development only: the shop served at http://localhost:<port>
//   BIKRIPRO_SCHEME        https (default) or http for local testing
import http from 'node:http';
import process from 'node:process';
import pg from 'pg';
import {createApp} from './lib/app.mjs';
import {initControl} from './lib/shops.mjs';
import {startCron} from '../backend/src/services/cron.service.js';

const env = process.env;
const baseDomain = (env.BIKRIPRO_BASE_DOMAIN || '').trim().toLowerCase();
if (!baseDomain && !env.BIKRIPRO_DEV_SHOP) { console.error('Set BIKRIPRO_BASE_DOMAIN (for example bikripro.com.bd)'); process.exit(1); }
const port = Number(env.BIKRIPRO_PORT || 8788), host = env.BIKRIPRO_HOST || '127.0.0.1';
const scheme = env.BIKRIPRO_SCHEME || 'https';

const control = new pg.Pool({database: env.BIKRIPRO_CONTROL_DB || 'bikripro_control', max: 3, idleTimeoutMillis: 30000, application_name: 'bikripro-control'});
control.on('error', () => {});
await initControl(control);
const app = createApp({control, baseDomain, devShop: env.BIKRIPRO_DEV_SHOP || '', scheme,
  warmCertificates: scheme === 'https' && !env.BIKRIPRO_DEV_SHOP});

const server = http.createServer((req, res) => {
  app.handle(req, res).catch(e => {
    if (!res.headersSent) res.writeHead(e.status || 500, {'Content-Type': 'application/json'});
    res.end(JSON.stringify({message: e.status === 413 ? 'Request too large' : 'Server error'}));
    if (!e.status) console.error('Request failed', e.message);
  });
});
server.requestTimeout = 10 * 60 * 1000; // large backup downloads and restores
server.listen(port, host, () => console.log(`BikriPro server on http://${host}:${port} for *.${baseDomain || '(dev)'}`));

// Daily shop jobs (birthday wishes, due reminders, owner summary) in every active shop.
startCron({eachShop: app.eachShop});

// Once a minute, on the minute: subscriptions (pause expired shops, renewal SMS).
let ticking = false, timer;
const schedule = () => { timer = setTimeout(async () => {
  if (!ticking) { ticking = true; try { await app.tick(new Date()); } catch (e) { console.error('Scheduler error', e.message); } finally { ticking = false; } }
  schedule();
}, 60000 - (Date.now() % 60000) + 500); };
schedule();

const stop = async () => {
  clearTimeout(timer);
  server.close();
  await app.close();
  await control.end().catch(() => {});
  process.exit(0);
};
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
