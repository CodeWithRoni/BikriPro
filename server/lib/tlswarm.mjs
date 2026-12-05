// A new shop's HTTPS certificate is made the first time someone opens its address (Caddy's on-demand TLS),
// which takes a few seconds; a phone opening it in that moment can show an empty page. So right after a shop
// is created, the server opens the address once itself, through the local Caddy, until the certificate works.
import https from 'node:https';

function tryOnce(name, port, timeout, ca) {
  return new Promise(resolve => {
    const req = https.request({host: '127.0.0.1', port, servername: name, path: '/', method: 'HEAD', headers: {Host: name}, timeout, ...(ca ? {ca} : {})},
      res => { res.resume(); resolve(res.statusCode > 0); });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', () => resolve(false));
    req.end();
  });
}

/** Resolves true once https://<name>/ answers with a valid certificate, false after `within` ms. Never throws. */
export async function warmCertificate(name, {port = 443, within = 30000, ca, wait = ms => new Promise(r => setTimeout(r, ms))} = {}) {
  const until = Date.now() + within;
  while (Date.now() < until) {
    if (await tryOnce(name, port, Math.max(1000, Math.min(15000, until - Date.now())), ca)) return true;
    await wait(2000);
  }
  return false;
}
