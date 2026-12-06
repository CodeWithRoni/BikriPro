// Google Drive backup against a fake Google: connect, back up, keep N, scheduler, disconnect.
// Needs DATABASE_URL (a BikriPro database). Run: node tests/api/drive.mjs
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
const drive = await import('../../backend/src/services/drive.service.js');
const settings = await import('../../backend/src/services/settings.service.js');
const { pool } = await import('../../backend/src/config/db.js');

const files = new Map(); let n = 0; const calls = [];
drive.setFetch(async (url, opt = {}) => {
  const u = new URL(url); calls.push(`${opt.method || 'GET'} ${u.pathname}`);
  const ok = (data) => new Response(JSON.stringify(data), { status: 200 });
  if (u.pathname === '/token') {
    const f = new URLSearchParams(opt.body);
    assert.equal(f.get('client_secret'), 'GOCSPX-test-secret');
    if (f.get('grant_type') === 'authorization_code') { assert.equal(f.get('code'), 'good-code'); return ok({ access_token: 'at1', refresh_token: 'rt-secret' }); }
    assert.equal(f.get('refresh_token'), 'rt-secret'); return ok({ access_token: 'at2' });
  }
  if (u.pathname === '/v1/userinfo') return ok({ email: 'owner@example.com' });
  if (u.pathname === '/drive/v3/files' && opt.method === 'POST') { const id = `folder${++n}`; files.set(id, { folder: true }); return ok({ id }); }
  if (u.pathname.startsWith('/drive/v3/files/') && opt.method === 'DELETE') { files.delete(u.pathname.split('/').pop()); return new Response('', { status: 204 }); }
  if (u.pathname.startsWith('/drive/v3/files/')) { const f = files.get(u.pathname.split('/').pop()); return f ? ok({ id: 'x', trashed: false }) : new Response('{"error":{"message":"not found"}}', { status: 404 }); }
  if (u.pathname === '/drive/v3/files') { // list
    const list = [...files.entries()].filter(([, f]) => !f.folder).map(([id, f]) => ({ id, name: f.name, createdTime: f.at })).sort((a, b) => b.createdTime.localeCompare(a.createdTime));
    return ok({ files: list });
  }
  if (u.pathname === '/upload/drive/v3/files') {
    const body = Buffer.from(opt.body); const meta = JSON.parse(body.toString('latin1').match(/\r\n\r\n(\{.*?\})\r\n/)[1]);
    const start = body.indexOf(Buffer.from('application/gzip\r\n\r\n')) + 'application/gzip\r\n\r\n'.length;
    const gz = body.subarray(start, body.lastIndexOf(Buffer.from('\r\n--')));
    const json = JSON.parse(zlib.gunzipSync(gz).toString());
    assert.equal(json.app, 'BikriPro');
    assert.ok(!json.tables.settings.some((r) => /^gdrive_|jwt_secret/.test(r.setting_key)), 'no secrets in the backup');
    const id = `file${++n}`; files.set(id, { name: meta.name, at: new Date(Date.now() + n).toISOString() }); return ok({ id, name: meta.name });
  }
  if (u.pathname === '/revoke') return ok({});
  throw new Error(`unexpected ${url}`);
});

// Step 2: the shop's own Google keys
await assert.rejects(drive.saveKeys({ client_id: 'nope', client_secret: 'GOCSPX-123456789' }), /Client ID/);
await drive.saveKeys({ client_id: '123-abc.apps.googleusercontent.com', client_secret: 'GOCSPX-test-secret' });
assert.equal((await drive.status('https://shop.test')).redirect_uri, 'https://shop.test/api/drive/callback');
assert.ok(!(await pool.query("select setting_value from settings where setting_key='gdrive_client_secret'")).rows[0].setting_value.includes('GOCSPX'), 'secret sealed');
const url = new URL(await drive.authUrl(1, 'https://shop.test'));
assert.equal(url.searchParams.get('client_id'), '123-abc.apps.googleusercontent.com');
assert.equal(url.searchParams.get('redirect_uri'), 'https://shop.test/api/drive/callback');
assert.match(url.searchParams.get('scope'), /drive\.file/);
const state = url.searchParams.get('state');
assert.equal((await drive.finishConnect({ code: 'good-code', state: state.replace(/.$/, 'x') })).redirect, null, 'tampered state refused');
const r = await drive.finishConnect({ code: 'good-code', state });
assert.equal(r.redirect, 'https://shop.test/#/settings?tab=drive&drive=connected');
let st = await drive.status();
assert.equal(st.connected, true); assert.equal(st.email, 'owner@example.com'); assert.equal(st.on, true);
const raw = (await pool.query("select setting_value from settings where setting_key='gdrive_token'")).rows[0].setting_value;
assert.ok(!raw.includes('rt-secret'), 'sign-in is sealed');
assert.ok(!('gdrive_token' in await settings.getAll()), 'token never sent to the app');

await settings.setMany({ gdrive_keep: '2' });
for (let i = 0; i < 3; i++) await drive.backupNow();
assert.equal([...files.values()].filter((f) => !f.folder).length, 2, 'keeps the newest 2');
st = await drive.status(); assert.ok(st.last_ok); assert.equal(st.last_error, '');

// scheduler: already done today → nothing; tomorrow after the hour → runs
assert.equal(await drive.runIfDue(new Date()), null);
await settings.setSecret('gdrive_last_try', '');
const tomorrow = new Date(Date.now() + 864e5); tomorrow.setUTCHours(18 + 2, 0, 0, 0); // 02:00 next day+ in Dhaka
await settings.setMany({ gdrive_time: '01:30' });
assert.ok((await drive.status()).next_at);
const due = await drive.runIfDue(new Date(tomorrow.getTime() + 864e5));
assert.equal(due.ok, true);

await drive.disconnect();
st = await drive.status(); assert.equal(st.connected, false); assert.equal(st.on, false); assert.equal(st.google.saved, true, 'keys stay for the next connect');
console.log('✔ drive backup', calls.length, 'Google calls');
await pool.end();
