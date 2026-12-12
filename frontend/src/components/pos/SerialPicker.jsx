import { useEffect, useRef, useState } from 'react';
import { Hash, Camera, Check } from 'lucide-react';
import toast from 'react-hot-toast';
import api from '../../api/client';
import { Modal, Spinner } from '../ui';
import CameraScanner, { cameraScanSupported } from '../ui/CameraScanner';
import { cls, variantLabel, num } from '../../utils/format';

/**
 * Which pieces are being sold: scan / type serial (IMEI) numbers or tick them from the ones in stock.
 * ask = { product, count, taken: [serials already in the cart], resolve(list|null) }
 */
export default function SerialPicker({ ask, onDone }) {
  const [list, setList] = useState(null);
  const [picked, setPicked] = useState([]);
  const [code, setCode] = useState('');
  const [cam, setCam] = useState(false);
  const input = useRef(null);
  const p = ask?.product;
  useEffect(() => {
    if (!ask) return;
    setPicked([]); setCode(''); setList(null);
    api.get(`/products/variants/${p.variant_id}/serials`, { params: { status: 'in_stock' } })
      .then((r) => setList(r.data.filter((x) => !ask.taken.includes(x.serial)))).catch((e) => { toast.error(e.message); setList([]); });
    setTimeout(() => input.current?.focus(), 80);
  }, [ask]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!ask) return null;
  const want = ask.count;
  const toggle = (s) => setPicked((x) => (x.includes(s) ? x.filter((y) => y !== s) : x.length >= want ? [...x.slice(1), s] : [...x, s]));
  const typed = (raw) => {
    const s = String(raw || '').trim();
    if (!s) return;
    if (!list?.some((x) => x.serial === s)) { toast.error(ask.taken.includes(s) ? `${s} is already in the cart` : `${s} is not in stock for this product`); return; }
    if (!picked.includes(s)) toggle(s);
    setCode('');
  };
  const done = (v) => { ask.resolve(v); onDone(); };
  return (
    <Modal open onClose={() => done(null)} title={`Serial number${want > 1 ? 's' : ''} · ${p.name}${variantLabel(p) ? ` (${variantLabel(p)})` : ''}`} size="md"
      footer={<>
        <span className="mr-auto self-center text-sm text-slate-500">{picked.length} of {want} chosen</span>
        <button type="button" className="btn-secondary" onClick={() => done(null)}>Cancel</button>
        <button type="button" className="btn-primary" disabled={picked.length !== want} onClick={() => done(picked)}><Check className="h-4 w-4" /> Add to cart</button>
      </>}>
      <div className="flex gap-2">
        <label className="flex h-11 flex-1 items-center gap-2 rounded-xl border border-slate-200 px-3 focus-within:border-ocean-500 dark:border-slate-700">
          <Hash className="h-4 w-4 text-slate-400" />
          <input ref={input} className="min-w-0 flex-1 bg-transparent text-sm outline-none" placeholder="Scan or type the serial / IMEI" value={code}
            onChange={(e) => setCode(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); typed(code); } }} />
        </label>
        {cameraScanSupported() && <button type="button" className="btn-secondary px-3" onClick={() => setCam(true)} aria-label="Scan with camera"><Camera className="h-4 w-4" /></button>}
      </div>
      <div className="mt-3 max-h-72 overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-700">
        {list === null ? <div className="flex justify-center py-6"><Spinner /></div> : !list.length ? <p className="p-4 text-center text-sm text-slate-500">No serial numbers in stock. Add them through Purchase.</p> : list.map((x) => (
          <button type="button" key={x.id} onClick={() => toggle(x.serial)}
            className={cls('flex w-full items-center justify-between border-b border-slate-100 px-3 py-2 text-left font-mono text-sm last:border-0 dark:border-slate-800', picked.includes(x.serial) ? 'bg-ocean-50 text-ocean-700 dark:bg-ocean-900/40 dark:text-ocean-300' : 'hover:bg-slate-50 dark:hover:bg-slate-800')}>
            {x.serial}{picked.includes(x.serial) && <Check className="h-4 w-4" />}
          </button>
        ))}
      </div>
      <CameraScanner open={cam} onClose={() => setCam(false)} onCode={typed} />
    </Modal>
  );
}

/**
 * Which pieces of an invoice line come back (Sales Return / Exchange): tap the serials, or scan one into the box.
 * serials: the serials still sold on that line · value: the chosen ones
 */
export function ReturnSerials({ serials, value, onChange }) {
  const [code, setCode] = useState('');
  const toggle = (s) => onChange(value.includes(s) ? value.filter((x) => x !== s) : [...value, s]);
  const scan = () => {
    const s = code.trim();
    if (!s) return;
    if (!serials.includes(s)) toast.error(`${s} was not sold on this line`);
    else if (!value.includes(s)) toggle(s);
    setCode('');
  };
  return (
    <div className="mt-1.5 space-y-1.5">
      <div className="flex flex-wrap gap-1">
        {serials.map((s) => (
          <button type="button" key={s} onClick={() => toggle(s)}
            className={cls('inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 font-mono text-[11px] transition',
              value.includes(s) ? 'border-ocean-500 bg-ocean-50 text-ocean-700 dark:bg-ocean-900/40 dark:text-ocean-300' : 'border-slate-200 text-slate-600 hover:border-slate-300 dark:border-slate-700 dark:text-slate-300')}>
            {value.includes(s) && <Check className="h-3 w-3" />}{s}
          </button>
        ))}
      </div>
      {serials.length > 3 && (
        <input className="input-sm w-48 font-mono text-xs" placeholder="Scan the serial coming back" value={code}
          onChange={(e) => setCode(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); scan(); } }} />
      )}
    </div>
  );
}

/** Choose `need` serials of a variant from those in stock (e.g. when an online order is handed to the courier). */
export function StockSerials({ variantId, need, value, onChange }) {
  const [list, setList] = useState(null);
  useEffect(() => {
    api.get(`/products/variants/${variantId}/serials`, { params: { status: 'in_stock' } }).then((r) => setList(r.data.map((x) => x.serial))).catch(() => setList([]));
  }, [variantId]);
  if (list === null) return <Spinner className="h-4 w-4" />;
  if (!list.length) return <p className="text-xs text-rose-600">No serial numbers in stock for this product.</p>;
  return (
    <div>
      <p className={cls('text-[11px] font-semibold', value.length === Number(need) ? 'text-emerald-600' : 'text-amber-600')}>{value.length} of {num(need)} chosen</p>
      <ReturnSerials serials={list} value={value} onChange={(v) => onChange(v.length > Number(need) ? v.slice(-Number(need)) : v)} />
    </div>
  );
}
