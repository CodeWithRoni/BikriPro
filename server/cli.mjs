// BikriPro server administration. Run on the VPS as the bikripro user, with /etc/bikripro/bikripro.env loaded
// (the `bikripro` command does both):
//   bikripro init                          create the shop list (once)
//   bikripro shop:create <shop> "<name>"   new shop at <shop>.<base domain>; prints the owner's sign-in
//   bikripro shop:list
//   bikripro shop:pause <shop> | shop:resume <shop>
//   bikripro shop:owner-password <shop>    new password + security PIN for the shop's owner (forgotten password)
//   bikripro migrate                       bring every shop database up to date (run on each deploy)
//   bikripro admin:password <name>         create a super admin (admin.<base domain>) or change its password
//   bikripro admin:2fa-off <name>          turn off two-step sign-in (lost phone)
import process from 'node:process';
import pg from 'pg';
import {createPool, migrate} from './lib/db.mjs';
import {createShop, initControl, listShops, resetOwnerLogin, setStatus} from './lib/shops.mjs';
import {setAdminPassword, startSubscription, totpReset} from './lib/billing.mjs';

// Typed without showing on screen (and never passed on the command line, where it would land in the shell history).
async function askHidden(question) {
  const {stdin, stdout} = process;
  if (!stdin.isTTY) { let text = ''; for await (const c of stdin) text += c; return text.split('\n')[0].replace(/\r$/, ''); }
  stdout.write(question);
  stdin.setRawMode(true); stdin.resume(); stdin.setEncoding('utf8');
  return new Promise((resolve, reject) => {
    let value = '';
    const done = fn => { stdin.setRawMode(false); stdin.pause(); stdin.removeListener('data', on); stdout.write('\n'); fn(); };
    const on = ch => {
      for (const c of ch) {
        if (c === '\r' || c === '\n') return done(() => resolve(value));
        if (c === '\u0003') return done(() => reject(new Error('Cancelled')));
        if (c === '\u007f' || c === '\b') value = value.slice(0, -1); else if (c >= ' ') value += c;
      }
    };
    stdin.on('data', on);
  });
}

const [command, ...args] = process.argv.slice(2);
const base = process.env.BIKRIPRO_BASE_DOMAIN || '<base domain>';
const control = new pg.Pool({database: process.env.BIKRIPRO_CONTROL_DB || 'bikripro_control', max: 2});
const printOwner = (o) => {
  console.log(`  Username: ${o.username}`);
  console.log(`  Password: ${o.password}`);
  if (o.pin) console.log(`  Security PIN: ${o.pin}`);
  console.log('Give these to the owner once; they should change the password after signing in.');
};

async function main() {
  switch (command) {
    case 'init': await initControl(control); console.log('Shop list ready.'); break;
    case 'shop:create': {
      const [sub, name] = args;
      if (!sub || !name) throw new Error('Usage: shop:create <shop> "<Shop name>"');
      await initControl(control);
      const r = await createShop({control, subdomain: sub.toLowerCase(), name});
      await startSubscription(control, {subdomain: r.subdomain, plan: 'monthly'});
      console.log(`Shop created: https://${r.subdomain}.${base}  (database ${r.db_name})`);
      printOwner(r.owner);
      break;
    }
    case 'shop:list': {
      for (const s of await listShops(control)) console.log(`${s.subdomain.padEnd(24)} ${s.status.padEnd(10)} ${s.db_name.padEnd(36)} ${s.name}`);
      break;
    }
    case 'shop:pause': case 'shop:resume': {
      if (!args[0]) throw new Error(`Usage: ${command} <shop>`);
      await setStatus(control, args[0], command === 'shop:pause' ? 'suspended' : 'active');
      console.log(`${args[0]}: ${command === 'shop:pause' ? 'paused' : 'active'} (the server picks it up within 30 seconds)`);
      break;
    }
    case 'shop:owner-password': {
      if (!args[0]) throw new Error('Usage: shop:owner-password <shop>');
      const r = await resetOwnerLogin({control, subdomain: args[0], by: 'server'});
      console.log(`New sign-in for ${args[0]}:`);
      printOwner(r.owner);
      break;
    }
    case 'migrate': {
      const shops = await listShops(control);
      for (const shop of shops) {
        const pool = createPool(shop.db_name, {max: 1});
        try { await migrate(pool); console.log(`${shop.subdomain}: up to date`); }
        finally { await pool.end(); }
      }
      if (!shops.length) console.log('No shops yet.');
      break;
    }
    case 'admin:password': {
      const name = String(args[0] || '').toLowerCase();
      if (!name) throw new Error('Usage: admin:password <name>');
      await initControl(control);
      const pw = await askHidden(`Password for ${name} (at least 10 characters): `);
      const again = process.stdin.isTTY ? await askHidden('Same password again: ') : pw;
      if (pw !== again) throw new Error('The two passwords are different');
      await setAdminPassword(control, name, pw);
      console.log(`Admin "${name}" can now sign in at https://admin.${base}`);
      break;
    }
    case 'admin:2fa-off': {
      const name = String(args[0] || '').toLowerCase();
      if (!name) throw new Error('Usage: admin:2fa-off <name>');
      await totpReset(control, name);
      console.log(`Two-step sign-in is off for "${name}". Sign in with the password, then turn it on again in Settings.`);
      break;
    }
    default:
      console.log('Commands: init | shop:create <shop> "<name>" | shop:list | shop:pause <shop> | shop:resume <shop> | shop:owner-password <shop> | migrate | admin:password <name> | admin:2fa-off <name>');
      process.exitCode = command ? 1 : 0;
  }
}
main().catch(e => { console.error(e.message); process.exitCode = 1; }).finally(() => control.end());
