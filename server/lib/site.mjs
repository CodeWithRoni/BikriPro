// The public website at <base domain>: one page (site/index.html) and a small JSON API under /site.
//  GET  /site/info          plans and free-trial length (from the admin panel)
//  POST /site/trial         a free-trial request; it appears in the admin panel under "Trial requests"
//  GET  /site/shop?name=…   whether <name>.<base domain> is a shop (for "Go to my shop")
import fs from 'node:fs';
import * as billing from './billing.mjs';
import {validSubdomain} from './shops.mjs';

const PAGE = new URL('../site/index.html', import.meta.url);
const ASSETS = new URL('../admin/assets/', import.meta.url);
const ASSET_TYPES = {'.png': 'image/png', '.woff2': 'font/woff2', '.svg': 'image/svg+xml'};
const MAX_BODY = 4 * 1024;

const security = {
  'X-Frame-Options': 'DENY',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
};
const json = (status, data, extra = {}) => new Response(JSON.stringify(data), {status, headers: {'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...security, ...extra}});

export function createSite({control, now = () => Date.now()}) {
  let page = null;
  const assetCache = new Map();
  const tries = new Map(); // ip → {n, until}: 5 trial requests an hour from one address
  async function handle(request) {
    const url = new URL(request.url), path = url.pathname;
    if (request.method === 'GET' && (path === '/' || path === '/index.html')) {
      page ||= fs.readFileSync(PAGE);
      return new Response(page, {headers: {'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache', ...security}});
    }
    if (request.method === 'GET' && path === '/robots.txt') return new Response(`User-agent: *\nAllow: /\n`, {headers: {'Content-Type': 'text/plain'}});
    if (request.method === 'GET' && path.startsWith('/assets/')) {
      const rel = path.slice('/assets/'.length);
      if (!/^(fonts\/)?[a-z0-9-]+\.(png|woff2|svg)$/.test(rel)) return json(404, {ok: false});
      if (!assetCache.has(rel)) { try { assetCache.set(rel, fs.readFileSync(new URL(rel, ASSETS))); } catch { return json(404, {ok: false}); } }
      return new Response(assetCache.get(rel), {headers: {'Content-Type': ASSET_TYPES[rel.slice(rel.lastIndexOf('.'))], 'Cache-Control': 'public, max-age=86400', 'X-Content-Type-Options': 'nosniff'}});
    }
    if (request.method === 'GET' && path === '/site/info') {
      // App download links come from the admin panel (Settings → Website app links).
      return json(200, {ok: true, data: await billing.publicOffer(control)}, {'Cache-Control': 'public, max-age=60'});
    }
    if (request.method === 'GET' && path === '/site/shop') {
      const name = String(url.searchParams.get('name') || '').trim().toLowerCase();
      if (!/^[a-z0-9](?:[a-z0-9-]{0,30}[a-z0-9])?$/.test(name)) return json(200, {ok: true, data: {exists: false}});
      const r = await control.query(`select 1 from shops where subdomain=$1`, [name]);
      return json(200, {ok: true, data: {exists: r.rowCount > 0}});
    }
    if (path === '/site/trial') {
      if (request.method !== 'POST') return json(405, {ok: false, error: 'POST only'});
      const origin = request.headers.get('origin');
      if (!/application\/json/.test(request.headers.get('content-type') || '') || (origin && new URL(origin).host !== (request.headers.get('host') || url.host)))
        return json(403, {ok: false, error: 'forbidden'});
      const text = await request.text();
      if (text.length > MAX_BODY) return json(413, {ok: false, error: 'too_large'});
      let body; try { body = JSON.parse(text || '{}'); } catch { return json(400, {ok: false, error: 'bad_request'}); }
      // A hidden field people never fill: anything in it is a bot. Answer as if it worked.
      if (body.website) return json(200, {ok: true, data: {}});
      const ip = String(request.headers.get('x-forwarded-for') || '').split(',')[0].trim() || 'local';
      const t = tries.get(ip);
      if (t && t.until > now() && t.n >= 5) return json(429, {ok: false, error: 'too_many'});
      if (!validSubdomain(String(body.subdomain || '').trim().toLowerCase())) return json(400, {ok: false, error: 'address'});
      try {
        const r = await billing.addTrialRequest(control, {...body, ip});
        if (!r.duplicate) { const cur = t && t.until > now() ? t : {n: 0, until: now() + 3600e3}; cur.n++; tries.set(ip, cur); }
        return json(200, {ok: true, data: {}});
      } catch (e) {
        if (['name', 'phone', 'address', 'taken', 'fee'].includes(e.message)) return json(400, {ok: false, error: e.message});
        console.error('Trial request failed', e.message);
        return json(500, {ok: false, error: 'server'});
      }
    }
    return json(404, {ok: false, error: 'not_found'});
  }
  return {handle};
}
