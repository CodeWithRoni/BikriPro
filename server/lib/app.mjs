// The BikriPro server for one VPS: every shop at <shop>.<base domain>, each with its own PostgreSQL database,
// all served by the same BikriPro API and web app (backend/src/app.js) — the request's shop is picked from the
// address and the API then reads and writes only that shop's database. Plus the super admin panel at
// admin.<base domain> and the public website at <base domain>. Caddy in front terminates HTTPS.
import shopApp from '../../backend/src/app.js';
import {createPool as createShopPool} from '../../backend/src/config/db.js';
import {runWithContext} from '../../backend/src/utils/context.js';
import {createAdmin} from './admin.mjs';
import {createSite} from './site.mjs';
import {warmCertificate} from './tlswarm.mjs';
import {uploadDirFor} from './shops.mjs';
import {pauseExpired, subscriptionOf} from './billing.mjs';
import {shopOfState} from '../../backend/src/services/drive.service.js';
import {runReminders} from './reminders.mjs';

const json = (res, status, data, extra = {}) => {
  res.writeHead(status, {'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...extra});
  res.end(JSON.stringify(data));
};
const MAX_BODY = 32 * 1024 * 1024;

/** Node request → fetch Request (the admin panel and the website are written against fetch). */
async function toRequest(req) {
  const chunks = []; let size = 0;
  for await (const c of req) { size += c.length; if (size > MAX_BODY) throw Object.assign(new Error('Request too large'), {status: 413}); chunks.push(c); }
  const headers = new Headers();
  for (const [k, v] of Object.entries(req.headers)) if (v !== undefined) headers.set(k, Array.isArray(v) ? v.join(', ') : v);
  return new Request(`http://${req.headers.host || 'localhost'}${req.url}`,
    {method: req.method, headers, body: ['GET', 'HEAD'].includes(req.method) ? undefined : Buffer.concat(chunks)});
}
async function sendResponse(res, response) {
  const headers = {};
  response.headers.forEach((v, k) => { headers[k] = v; });
  res.writeHead(response.status, headers);
  res.end(Buffer.from(await response.arrayBuffer()));
}

/**
 * createApp({control, baseDomain, devShop, scheme, poolSize, warmCertificates})
 *  handle(req, res)   Node http handler for every address
 *  tick(date)         once a minute: pause expired shops, renewal SMS
 *  eachShop(fn)       run fn inside every active shop (daily SMS jobs)
 *  close()            closes every shop pool
 */
export function createApp({control, baseDomain, devShop = '', scheme = 'https', poolSize = 3, warmCertificates = false, fetchImpl = globalThis.fetch, backupDir, dumpImpl}) {
  const base = String(baseDomain || '').toLowerCase();
  const tenants = new Map(); // subdomain → tenant
  let shops = new Map(), loadedAt = 0, loading = null;
  const admin = createAdmin({control, secure: scheme === 'https', fetchImpl, onShopsChanged: () => { loadedAt = 0; },
    // A new shop's certificate is made now, so its first visitor does not wait for it.
    warmShop: warmCertificates && base ? sub => warmCertificate(`${sub}.${base}`) : async () => false,
    // A deleted shop: the server lets go of its database before it is dropped.
    closeShop: async sub => { const t = tenants.get(sub); tenants.delete(sub); shops.delete(sub); if (t) await t.pool.end().catch(() => {}); },
    backupDir, dumpImpl,
    // Run fn() inside one shop (its database): backups and Drive status for the admin panel
    inShop: async (sub, fn) => {
      const shop = (await loadShops(true)).get(sub);
      if (!shop) throw new Error('Shop not found');
      return runWithContext({tenant: tenantFor(shop)}, fn);
    }});
  const site = createSite({control});

  async function loadShops(force = false) {
    if (!force && Date.now() - loadedAt < 30000) return shops;
    loading ||= control.query('select subdomain, name, db_name, status, pause_reason from shops').then(r => {
      shops = new Map(r.rows.map(s => [s.subdomain, s])); loadedAt = Date.now(); return shops;
    }).finally(() => { loading = null; });
    return loading;
  }

  function tenantFor(shop) {
    let t = tenants.get(shop.subdomain);
    if (t && t.db_name === shop.db_name) return t;
    t = {
      key: shop.subdomain,
      db_name: shop.db_name,
      pool: createShopPool({database: shop.db_name, max: poolSize, appName: `bikripro-${shop.subdomain}`.slice(0, 60)}),
      // receipt links and the like point at the shop's own address
      baseUrl: devShop ? '' : `${scheme}://${shop.subdomain}.${base}`,
      uploadDir: uploadDirFor(shop.subdomain),
    };
    tenants.set(shop.subdomain, t);
    return t;
  }

  function subdomainOf(host) {
    const h = String(host || '').toLowerCase().replace(/:\d+$/, '');
    if (devShop && (h === 'localhost' || h === '127.0.0.1')) return devShop;
    if (!base || !h.endsWith('.' + base)) return '';
    const sub = h.slice(0, -(base.length + 1));
    return /^[a-z0-9-]+$/.test(sub) ? sub : '';
  }

  async function handle(req, res) {
    const url = new URL(req.url, 'http://x');
    const host = String(req.headers.host || '').toLowerCase().replace(/:\d+$/, '');
    if (url.pathname === '/healthz') return json(res, 200, {ok: true});
    // Caddy asks before getting a certificate for a new name: only the main site, admin and real shops.
    if (url.pathname === '/internal/tls-allowed') {
      const domain = String(url.searchParams.get('domain') || '').toLowerCase();
      if (domain === base || domain === 'www.' + base || domain === 'admin.' + base) return json(res, 200, {ok: true});
      const sub = subdomainOf(domain);
      return sub && (await loadShops()).has(sub) ? json(res, 200, {ok: true}) : json(res, 404, {ok: false});
    }
    // Google Drive sign-in for every shop comes back to one address (GOOGLE_REDIRECT_URI=https://<base>/oauth/google):
    // the signed state names the shop, which finishes it (backend /api/drive/callback checks the signature).
    if (base && (host === base || host === 'www.' + base) && url.pathname === '/oauth/google') {
      const s = (await loadShops()).get(shopOfState(url.searchParams.get('state')));
      if (!s) { res.writeHead(400, {'Content-Type': 'text/plain; charset=utf-8'}); return res.end('Unknown shop. Start “Connect Google Drive” again from the shop.'); }
      req.url = '/api/drive/callback' + url.search;
      req.bpContext = {tenant: tenantFor(s)};
      return runWithContext(req.bpContext, () => shopApp(req, res));
    }
    // The public website (Caddy sends www.<base> to <base>).
    if (base && (host === base || host === 'www.' + base)) return sendResponse(res, await site.handle(await toRequest(req)));
    const sub = subdomainOf(req.headers.host);
    if (sub === 'admin') return sendResponse(res, await admin.handle(await toRequest(req)));

    let shop = sub ? (await loadShops()).get(sub) : null;
    if (sub && !shop) shop = (await loadShops(true)).get(sub); // a shop created a moment ago
    if (!shop) {
      if (url.pathname.startsWith('/api')) return json(res, 404, {message: 'Unknown shop address'}, {'Access-Control-Allow-Origin': '*'});
      res.writeHead(404, {'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store'});
      return res.end(notFoundPage(base));
    }
    // The shop's own users see "renew soon" from this; it says nothing beyond the dates.
    if (url.pathname === '/api/subscription' && req.method === 'GET') {
      return json(res, 200, {...(await subscriptionOf(control, shop.subdomain)), status: shop.status, pause_reason: shop.pause_reason || null},
        {'Access-Control-Allow-Origin': '*'});
    }
    if (shop.status !== 'active' && url.pathname.startsWith('/api') && !['/api/health', '/api/settings/public'].includes(url.pathname)) {
      return json(res, 403, {paused: true, message: shop.pause_reason === 'expired'
        ? 'Your BikriPro subscription has ended. Renew it to continue — your data is safe.'
        : 'This shop is paused. Please contact BikriPro support.'}, {'Access-Control-Allow-Origin': '*'});
    }
    const tenant = tenantFor(shop);
    // The context also rides on the request: body parsers and uploads continue from stream events,
    // outside it, and the app re-enters it from req.bpContext (backend/src/app.js).
    req.bpContext = {tenant};
    return runWithContext(req.bpContext, () => shopApp(req, res));
  }

  /** Run fn() inside every active shop (its database, uploads and links). Errors are logged per shop. */
  async function eachShop(fn, label = 'job') {
    const list = [...(await loadShops(true)).values()].filter(s => s.status === 'active');
    const out = {};
    for (const shop of list) {
      try { out[shop.subdomain] = await runWithContext({tenant: tenantFor(shop)}, fn); }
      catch (e) { console.error(`${label} failed for shop`, shop.subdomain, e.message?.slice(0, 200)); }
    }
    return out;
  }

  /** One scheduler minute: shops past their paid-until date + grace pause, renewal SMS go out. */
  async function tick(date = new Date()) {
    try {
      const paused = await pauseExpired(control);
      if (paused.length) { loadedAt = 0; console.log('Paused for non-payment:', paused.join(', ')); }
    } catch (e) { console.error('Expiry check failed', e.message); }
    try {
      const r = await runReminders(control, {now: date, fetchImpl});
      if (r.sent?.length) console.log('Renewal SMS:', r.sent.map(x => `${x.subdomain} (${x.days}d): ${x.status}`).join(', '));
    } catch (e) { console.error('Renewal SMS failed', e.message); }
  }

  async function close() {
    await Promise.allSettled([...tenants.values()].map(t => t.pool.end()));
  }

  return {handle, tick, eachShop, close, loadShops, tenants, admin, site};
}

const notFoundPage = base => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex">
<title>Shop not found · BikriPro</title><style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0b1220;color:#e6edf6;font:16px/1.6 system-ui,'Segoe UI',sans-serif;padding:24px;text-align:center}
h1{font-size:22px;margin:0 0 8px}p{color:#8a9bb8;margin:0 0 4px}a{color:#5fb3ff}</style></head><body><div>
<h1>Shop not found</h1><p>There is no BikriPro shop at this address.</p><p>এই ঠিকানায় কোনো BikriPro দোকান নেই।</p>
${base ? `<p style="margin-top:16px"><a href="https://${base}">${base}</a></p>` : ''}</div></body></html>`;

