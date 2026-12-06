// Per-shop SMS gateway against a fake network: MRAM (GET), OneCodeSoft (POST JSON + balance), custom form POST,
// blocked addresses, gateway error replies, and the receipt link built on the server.
// Needs DATABASE_URL (a BikriPro database). Run: node tests/api/sms.mjs
import assert from 'node:assert/strict';
const sms = await import('../../backend/src/services/sms.service.js');
const settings = await import('../../backend/src/services/settings.service.js');
const { pool, query } = await import('../../backend/src/config/db.js');

const seen = [];
let answer = '202';
sms.setFetch(async (url, init = {}) => { seen.push({ url: String(url), init }); return new Response(answer, { status: 200 }); });
const reset = async (o) => { await settings.setMany({ sms_enabled: '0', sms_sender_id: '', sms_method: 'GET', sms_url: '', sms_body: '', sms_body_type: 'form', sms_headers: '', sms_number_format: 'intl', ...o }); seen.length = 0; };
// the templates the Shop Setup → SMS gateway tab fills in
const MRAM = { sms_method: 'GET', sms_url: 'https://sms.mram.com.bd/smsapi?api_key={api_key}&type={sms_type}&contacts={number}&senderid={sender_id}&msg={message}&label=transactional' };
const OCS = (base) => ({ sms_method: 'POST', sms_body_type: 'json', sms_url: `${base}/v3/send-sms`, sms_body: '{"number":"{number}","message":"{message}","senderid":"{sender_id}"}', sms_headers: 'Authorization: Bearer {api_key}\nAccept: application/json' });

// gateway off → skipped, nothing called
await reset({ ...MRAM });
let r = await sms.sendSms({ phone: '01711111111', message: 'hi' });
assert.equal(r.status, 'skipped'); assert.equal(seen.length, 0);

// MRAM
await settings.setSecret('sms_api_key', 'KEY123');
await reset({ sms_enabled: '1', ...MRAM, sms_sender_id: 'MyShop' });
r = await sms.sendSms({ phone: '01711111111', message: 'দাম ১০০ টাকা & ok' });
assert.equal(r.status, 'sent');
const u = new URL(seen[0].url);
assert.equal(u.origin + u.pathname, 'https://sms.mram.com.bd/smsapi');
assert.equal(u.searchParams.get('api_key'), 'KEY123'); assert.equal(u.searchParams.get('contacts'), '8801711111111');
assert.equal(u.searchParams.get('senderid'), 'MyShop'); assert.equal(u.searchParams.get('type'), 'unicode'); assert.equal(u.searchParams.get('msg'), 'দাম ১০০ টাকা & ok');
answer = '1007'; r = await sms.sendSms({ phone: '01711111111', message: 'x' }); assert.equal(r.status, 'failed', 'MRAM error code = failed'); answer = '202';

// OneCodeSoft
await reset({ sms_enabled: '1', ...OCS('https://ocs.example.com/api'), sms_sender_id: '' });
r = await sms.sendSms({ phone: '01811111111', message: 'Hello "you"' });
assert.equal(r.status, 'sent');
assert.equal(seen[0].url, 'https://ocs.example.com/api/v3/send-sms');
assert.equal(seen[0].init.headers.Authorization, 'Bearer KEY123');
assert.deepEqual(JSON.parse(seen[0].init.body), { number: '8801811111111', message: 'Hello "you"' }, 'empty sender id left out');
answer = JSON.stringify({ status: 'success', data: { balance: 512.5, estimate_sms: 1281 } });
assert.deepEqual(await sms.balance(), { balance: 512.5, estimate_sms: 1281 });
answer = JSON.stringify({ status: 'error', message: 'Invalid number' });
r = await sms.sendSms({ phone: '01811111111', message: 'x' }); assert.equal(r.status, 'failed'); answer = '202';

// custom form POST, local numbers, header
await reset({ sms_enabled: '1', sms_method: 'POST', sms_url: 'https://gw.example.net/send', sms_body_type: 'form', sms_body: 'key={api_key}&to={number}&text={message}&from={sender_id}', sms_headers: 'X-Token: {api_key}\nHost: evil', sms_number_format: 'local', sms_sender_id: 'Shop' });
r = await sms.sendSms({ phone: '8801911111111', message: 'a&b=c' });
assert.equal(r.status, 'sent');
assert.equal(seen[0].init.body, 'key=KEY123&to=01911111111&text=a%26b%3Dc&from=Shop');
assert.equal(seen[0].init.headers['X-Token'], 'KEY123'); assert.equal(seen[0].init.headers.Host, undefined);

// a shop cannot make the server call its own network
for (const bad of ['http://gw.example.net/send', 'https://127.0.0.1/x', 'https://localhost/x', 'https://10.0.0.5/x', 'https://192.168.1.1/x', 'https://[::1]/x', 'https://shop.local/x']) {
  await reset({ sms_enabled: '1', sms_url: bad });
  r = await sms.sendSms({ phone: '01711111111', message: 'x' });
  assert.equal(r.status, 'failed', bad); assert.equal(seen.length, 0, bad);
}

// receipt link: made on the server from the shop's address
const [sale] = await query('SELECT id, public_token FROM sales ORDER BY id LIMIT 1');
if (sale) {
  const link = await sms.receiptLink(sale.id);
  const base = (await settings.getAll()).public_app_url.replace(/\/?$/, '/');
  assert.ok(link.startsWith(`${base}#/r/`), link);
  assert.ok(link.endsWith(sale.public_token || link.split('/').pop()));
}
await settings.setSecret('sms_api_key', '');
await reset({});
console.log('✔ sms gateways');
await pool.end();
