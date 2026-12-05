import { useEffect, useState } from 'react';
import { useSelector } from 'react-redux';
import { ShoppingBag } from 'lucide-react';
import { fileUrl } from '../api/client';
import { onDisplay } from '../utils/customerDisplay';
import { tk, num } from '../utils/format';

/**
 * Customer-facing screen: the items being rung up, the total, and "thank you" after payment.
 * Open it from the POS (Display button) and drag the window to the screen that faces the customer.
 */
export default function CustomerDisplay() {
  const shop = useSelector((s) => s.settings.data);
  const [st, setSt] = useState(null);
  useEffect(() => onDisplay(setSt), []);
  useEffect(() => { document.title = 'Customer display'; }, []);
  const items = st?.items || [];
  const thanks = st?.done;

  return (
    <div className="flex h-screen flex-col bg-gradient-to-br from-slate-950 via-[#0b1730] to-[#0b2a55] text-white">
      <header className="flex items-center gap-3 px-8 py-5">
        {shop.shop_logo ? <img src={fileUrl(shop.shop_logo)} alt="" className="h-12 rounded-lg bg-white p-1" /> : <ShoppingBag className="h-10 w-10 text-ocean-300" />}
        <div>
          <p className="text-2xl font-extrabold">{shop.shop_name || 'BikriPro'}</p>
          {shop.shop_phone && <p className="text-sm text-slate-300">{shop.shop_phone}</p>}
        </div>
        {st?.customer && <p className="ml-auto rounded-full bg-white/10 px-4 py-1.5 text-sm">Welcome, <b>{st.customer}</b></p>}
      </header>

      {thanks ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 text-center">
          <p className="text-5xl font-extrabold">Thank you!</p>
          <p className="text-2xl text-slate-300">ধন্যবাদ, আবার আসবেন</p>
          <div className="mt-6 grid grid-cols-2 gap-x-10 gap-y-2 text-2xl">
            <span className="text-slate-300">Total</span><b className="text-right tabular-nums">{tk(thanks.total)}</b>
            {thanks.paid > 0 && <><span className="text-slate-300">Paid</span><b className="text-right tabular-nums">{tk(thanks.paid)}</b></>}
            {thanks.change > 0 && <><span className="text-emerald-300">Change</span><b className="text-right tabular-nums text-emerald-300">{tk(thanks.change)}</b></>}
            {thanks.due > 0 && <><span className="text-rose-300">Due</span><b className="text-right tabular-nums text-rose-300">{tk(thanks.due)}</b></>}
          </div>
        </div>
      ) : items.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 text-center">
          <p className="text-4xl font-extrabold">Welcome</p>
          <p className="text-xl text-slate-300">স্বাগতম</p>
        </div>
      ) : (
        <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_22rem] gap-6 px-8 pb-8">
          <div className="min-h-0 overflow-y-auto rounded-3xl bg-white/5 p-2">
            {items.slice().reverse().map((i, k) => (
              <div key={`${i.name}-${k}`} className={`flex items-center gap-4 rounded-2xl px-5 py-4 ${k === 0 ? 'bg-white/10' : ''}`}>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-xl font-bold">{i.name}</p>
                  <p className="text-sm text-slate-300">{[i.label, `${num(i.qty)} × ${tk(i.price)}`].filter(Boolean).join(' · ')}{i.saved > 0 ? ` · saved ${tk(i.saved)}` : ''}</p>
                </div>
                <p className="text-xl font-bold tabular-nums">{tk(i.total)}</p>
              </div>
            ))}
          </div>
          <div className="flex flex-col justify-end gap-3 rounded-3xl bg-white/5 p-6 text-lg">
            <div className="flex justify-between text-slate-300"><span>Items</span><span>{num(st.qty)}</span></div>
            <div className="flex justify-between text-slate-300"><span>Subtotal</span><span className="tabular-nums">{tk(st.subtotal)}</span></div>
            {st.discount > 0 && <div className="flex justify-between text-emerald-300"><span>You save</span><span className="tabular-nums">− {tk(st.discount)}</span></div>}
            {st.vat > 0 && <div className="flex justify-between text-slate-300"><span>VAT</span><span className="tabular-nums">{tk(st.vat)}</span></div>}
            <div className="mt-2 rounded-2xl bg-gradient-to-br from-[#1a7cee] to-[#0b5cc0] p-5">
              <p className="text-sm font-bold uppercase tracking-widest opacity-85">Total / মোট</p>
              <p className="text-5xl font-extrabold tabular-nums">{tk(st.total)}</p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
