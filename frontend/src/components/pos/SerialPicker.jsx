import { useEffect, useRef, useState } from 'react';
import { Hash, Camera, Check } from 'lucide-react';
import toast from 'react-hot-toast';
import api from '../../api/client';
import { Modal, Spinner } from '../ui';
import CameraScanner, { cameraScanSupported } from '../ui/CameraScanner';
import { cls, variantLabel } from '../../utils/format';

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
