import { useEffect, useState } from 'react';
import { useSelector } from 'react-redux';
import { Building2, Mail, MapPin, Maximize, Phone, ShoppingBag } from 'lucide-react';
import { fileUrl } from '../api/client';
import { onDisplay } from '../utils/customerDisplay';
import { tk, num } from '../utils/format';

/**
 * Customer-facing screen: the items being rung up, the total, and "thank you" after payment.
 * Open it from the POS (Display button) and drag the window to the screen that faces the customer.
 */
export default function CustomerDisplay() {
  const settings = useSelector((s) => s.settings.data);
  const [st, setSt] = useState(null);
  const [fullScreen, setFullScreen] = useState(false);
  const [fullScreenError, setFullScreenError] = useState(false);
  useEffect(() => onDisplay(setSt), []);
  useEffect(() => {
    const sync = () => setFullScreen(Boolean(document.fullscreenElement));
    sync();
    document.addEventListener('fullscreenchange', sync);
    return () => document.removeEventListener('fullscreenchange', sync);
  }, []);
  const enterFullScreen = async () => {
    setFullScreenError(false);
    try {
      await document.documentElement.requestFullscreen();
    } catch {
      setFullScreenError(true);
    }
  };
  useEffect(() => { document.title = 'Customer display'; }, []);
  const shop = { ...settings, ...st?.shop };
  const contact = [
    [MapPin, shop.shop_address],
    [Phone, shop.shop_phone],
    [Mail, shop.shop_email],
    [Building2, shop.shop_bin && `BIN ${shop.shop_bin}`],
  ];
  const items = st?.items || [];
  const thanks = st?.done;

  return (
    <div className="flex h-screen flex-col bg-gradient-to-br from-slate-950 via-[#0b1730] to-[#0b2a55] text-white">
      <header className="grid shrink-0 gap-3 px-4 py-4 sm:px-6 lg:grid-cols-[minmax(0,1fr)_22rem] lg:gap-6 lg:px-8">
        <div className="relative flex min-w-0 items-start gap-4 rounded-2xl border border-white/10 bg-white/5 p-4">
          {!fullScreen && (
            <button type="button" aria-label="Full screen" title="Full screen" onClick={enterFullScreen}
              className="absolute right-3 top-3 inline-flex h-9 w-9 items-center justify-center rounded-lg border border-white/15 bg-slate-900 text-slate-200 hover:bg-slate-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-ocean-300">
              <Maximize aria-hidden="true" className="h-4 w-4" />
            </button>
          )}
          <div className="flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-ocean-400/15 text-ocean-200">
            {shop.shop_logo ? <img src={fileUrl(shop.shop_logo)} alt="" className="h-full w-full bg-white object-contain p-1" /> : <ShoppingBag className="h-7 w-7" />}
          </div>
          <div className={fullScreen ? "min-w-0" : "min-w-0 pr-9"}>
            <h1 className="break-words text-2xl font-extrabold tracking-tight sm:text-3xl">{shop.shop_name || 'BikriPro'}</h1>
            {fullScreenError && !fullScreen && <p role="status" className="mt-2 text-xs text-amber-200">Press F11 to enter full screen.</p>}
            <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1.5 text-sm text-slate-300">
              {contact.map(([Icon, detail], i) => detail && (
                <p key={i} className={`flex max-w-full items-start gap-1.5 ${i === 0 ? 'basis-full' : ''}`}>
                  <Icon aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-ocean-300" />
                  <span className="min-w-0 [overflow-wrap:anywhere]">{detail}</span>
                </p>
              ))}
            </div>
          </div>
        </div>
        {st?.customer && (
          <div className="min-w-0 rounded-2xl border border-ocean-300/20 bg-ocean-500/10 px-4 py-3">
            <p className="text-sm font-medium text-ocean-200">Welcome</p>
            <p className="mt-1 break-words text-xl font-bold leading-tight sm:text-2xl">{st.customer}</p>
            {st.customerAddress && <p className="mt-2 flex items-start gap-2 text-sm text-slate-300">
              <MapPin aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-ocean-300" />
              <span className="min-w-0 break-words">{st.customerAddress}</span>
            </p>}
          </div>
        )}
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
        <div className="grid min-h-0 flex-1 grid-rows-[minmax(0,1fr)_auto] gap-3 px-4 pb-4 sm:px-6 lg:grid-cols-[minmax(0,1fr)_22rem] lg:grid-rows-1 lg:gap-6 lg:px-8 lg:pb-8">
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
