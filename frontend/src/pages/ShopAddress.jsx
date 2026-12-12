import { useState } from 'react';
import { Store, ArrowRight } from 'lucide-react';
import { SHOPS_DOMAIN, setServerUrl } from '../api/client';
import { Spinner } from '../components/ui';

/**
 * First screen of the desktop / phone app for the multi-shop server: the shop's address
 * (e.g. "rupa" for rupa.bikripro.bd). Saved on this device; "Change shop" on the sign-in screen clears it.
 */
export default function ShopAddress() {
  const [sub, setSub] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const clean = sub.trim().toLowerCase().replace(/^https?:\/\//, '').replace(new RegExp(`\\.${SHOPS_DOMAIN.replace(/\./g, '\\.')}.*$`), '').replace(/[^a-z0-9-]/g, '');

  const go = async (e) => {
    e.preventDefault();
    if (!clean) return;
    setBusy(true); setErr('');
    const url = `https://${clean}.${SHOPS_DOMAIN}`;
    try {
      const r = await fetch(`${url}/api/settings/public`, { cache: 'no-store' });
      if (r.status === 404) throw new Error(`There is no shop at ${clean}.${SHOPS_DOMAIN}. Check the spelling.`);
      if (!r.ok && r.status !== 403) throw new Error('The shop could not be reached. Try again in a moment.');
      setServerUrl(url);
      window.location.hash = '#/login';
      window.location.reload();
    } catch (x) {
      setErr(x instanceof TypeError ? `Could not reach ${clean}.${SHOPS_DOMAIN}. Check the address and the internet connection.` : x.message);
    } finally { setBusy(false); }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-gradient-to-br from-ocean-50 via-white to-sky-100 p-4 dark:from-slate-950 dark:via-slate-900 dark:to-ocean-950">
      <form onSubmit={go} className="card w-full max-w-sm p-7 shadow-pop">
        <div className="mb-6 flex flex-col items-center text-center">
          <img src={`${import.meta.env.BASE_URL}logo.png`} alt="BikriPro" className="mb-3 h-12 object-contain dark:hidden" />
          <img src={`${import.meta.env.BASE_URL}logo-dark.png`} alt="BikriPro" className="mb-3 hidden h-12 object-contain dark:block" />
          <p className="text-sm text-slate-500">Your shop's address</p>
          <p className="text-xs text-slate-400">আপনার দোকানের ঠিকানা লিখুন</p>
        </div>
        <label className="flex h-12 items-center rounded-xl border border-slate-200 bg-white px-3 focus-within:border-ocean-400 focus-within:ring-2 focus-within:ring-ocean-200 dark:border-slate-700 dark:bg-slate-900">
          <Store className="mr-2 h-4 w-4 shrink-0 text-slate-400" />
          <input className="min-w-0 flex-1 bg-transparent text-[15px] outline-none" autoFocus autoCapitalize="none" autoCorrect="off" spellCheck={false}
            placeholder="yourshop" value={sub} onChange={(e) => setSub(e.target.value)} aria-label="Shop address" />
          <span className="shrink-0 text-sm text-slate-400">.{SHOPS_DOMAIN}</span>
        </label>
        {err && <p className="mt-3 rounded-xl bg-rose-50 p-3 text-xs text-rose-700 dark:bg-rose-900/30 dark:text-rose-300">{err}</p>}
        <button type="submit" className="btn-primary mt-4 w-full py-3" disabled={busy || !clean}>
          {busy ? <Spinner className="h-4 w-4 text-white" /> : <ArrowRight className="h-4 w-4" />} Continue
        </button>
        <p className="mt-4 text-center text-xs text-slate-400">Don't know it? Ask the shop owner — it is the address you open in the browser.</p>
      </form>
    </div>
  );
}
