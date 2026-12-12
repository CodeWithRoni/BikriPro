import { useEffect, useState } from 'react';
import { AlertTriangle, Lock, X } from 'lucide-react';
import api from '../api/client';

/**
 * Subscription notices on a multi-shop BikriPro server (GET /api/subscription).
 * On a single-shop install that address does not exist, so nothing is shown.
 */
let cached = null;
const load = () => (cached ||= api.get('/subscription').then((r) => r.data).catch(() => null));

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const day = (iso) => { const [y, m, d] = String(iso).split('-').map(Number); return `${d} ${MONTHS[m - 1]} ${y}`; };

/** "Renew soon" strip for the shop's Administrator, a few days before the paid-until date. */
export function SubscriptionBanner({ role }) {
  const [sub, setSub] = useState(null);
  const [hidden, setHidden] = useState(() => sessionStorage.getItem('bp_sub_hide') === '1');
  useEffect(() => { if (role === 'admin') load().then(setSub); }, [role]);
  if (role !== 'admin' || hidden || !sub?.warn || !sub.paid_until) return null;
  const left = sub.days_left;
  const text = left > 0
    ? `Your BikriPro subscription ends on ${day(sub.paid_until)} (${left} day${left === 1 ? '' : 's'} left). Please renew to keep using BikriPro without a break.`
    : left === 0
      ? 'Your BikriPro subscription ends today. Please renew to keep using BikriPro without a break.'
      : `Your BikriPro subscription ended on ${day(sub.paid_until)}. The shop will pause in ${Math.max(0, sub.grace_days + left)} day(s) unless it is renewed.`;
  return (
    <div className="flex items-start gap-2.5 border-b border-amber-200 bg-amber-50 px-4 py-2.5 text-sm text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/40 dark:text-amber-200 sm:px-6">
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
      <p className="min-w-0 flex-1">{text}</p>
      <button type="button" aria-label="Hide" onClick={() => { sessionStorage.setItem('bp_sub_hide', '1'); setHidden(true); }} className="rounded-md p-0.5 hover:bg-amber-100 dark:hover:bg-amber-900/40">
        <X className="h-4 w-4" />
      </button>
    </div>
  );
}

/** Full-screen notice while the shop is paused (unpaid or paused by BikriPro). */
export function PausedScreen() {
  const [msg, setMsg] = useState(null);
  useEffect(() => {
    load().then((s) => {
      if (s && s.status && s.status !== 'active') {
        setMsg(s.pause_reason === 'expired'
          ? 'Your BikriPro subscription has ended. Renew it to continue — your data is safe.'
          : 'This shop is paused. Please contact BikriPro support.');
      }
    });
    const on = (e) => setMsg(e.detail || 'This shop is paused.');
    window.addEventListener('bp:paused', on);
    return () => window.removeEventListener('bp:paused', on);
  }, []);
  if (!msg) return null;
  return (
    <div className="bp-modal fixed inset-0 z-[100] grid place-items-center bg-slate-950/70 p-4 backdrop-blur-sm">
      <div className="w-full max-w-md rounded-2xl bg-white p-6 text-center shadow-2xl dark:bg-slate-900">
        <span className="mx-auto mb-3 grid h-12 w-12 place-items-center rounded-full bg-rose-100 text-rose-600 dark:bg-rose-900/40"><Lock className="h-6 w-6" /></span>
        <h2 className="text-lg font-bold">Shop paused</h2>
        <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">{msg}</p>
        <p className="mt-1 text-sm text-slate-500">দোকানটি সাময়িকভাবে বন্ধ আছে — আপনার সব ডেটা নিরাপদ আছে।</p>
        <button type="button" className="btn-primary mt-5" onClick={() => window.location.reload()}>Try again</button>
      </div>
    </div>
  );
}
