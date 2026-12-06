import { useRef, useState } from 'react';
import { ImagePlus, Camera, X, GripVertical, Star } from 'lucide-react';
import toast from 'react-hot-toast';
import { processProductImage } from '../../utils/image';
import { Spinner } from '../ui';
import { cls } from '../../utils/format';
import Select from '../ui/Select';

let seq = 0;
export const galleryItem = (x) => ({ key: x.id ? `s${x.id}` : `n${++seq}`, ...x });

/**
 * Product photos: the first one is the main photo (POS, lists, receipts). Drag to reorder, tag a photo with a
 * colour so that colour's variants show it, take a photo with the phone camera. Up to 12.
 * items: [{ key, id?, path?, url, blob?, color }]
 */
export default function Gallery({ items, onChange, colors = [], onRemove }) {
  const pickRef = useRef(null);
  const camRef = useRef(null);
  const [busy, setBusy] = useState(false);
  const [drag, setDrag] = useState(null);

  const add = async (e) => {
    const files = [...(e.target.files || [])];
    e.target.value = '';
    if (!files.length) return;
    const room = 12 - items.length;
    if (room <= 0) return toast.error('Up to 12 photos per product');
    setBusy(true);
    const out = [];
    for (const f of files.slice(0, room)) {
      try {
        const p = await processProductImage(f);
        out.push(galleryItem({ url: p.url, blob: p.blob, color: '' }));
      } catch (err) { toast.error(err.message); }
    }
    setBusy(false);
    onChange([...items, ...out]);
  };
  const move = (from, to) => {
    if (from === to || from === null) return;
    const next = [...items];
    const [x] = next.splice(from, 1);
    next.splice(to, 0, x);
    onChange(next);
  };

  return (
    <div>
      <div className="grid grid-cols-3 gap-2 sm:grid-cols-4 lg:grid-cols-6">
        {items.map((it, i) => (
          <div key={it.key} draggable onDragStart={() => setDrag(i)} onDragOver={(e) => e.preventDefault()} onDrop={() => { move(drag, i); setDrag(null); }}
            className={cls('group relative overflow-hidden rounded-xl border bg-slate-50 dark:bg-slate-800', i === 0 ? 'border-ocean-400 ring-2 ring-ocean-100 dark:ring-ocean-900' : 'border-slate-200 dark:border-slate-700', drag === i && 'opacity-40')}>
            <img src={it.url} alt="" className="aspect-square w-full object-contain" />
            <span className="absolute left-1 top-1 flex cursor-grab items-center rounded-md bg-white/90 p-0.5 text-slate-500 shadow-sm dark:bg-slate-900/90"><GripVertical className="h-3.5 w-3.5" /></span>
            {i === 0 && <span className="absolute bottom-7 left-1 inline-flex items-center gap-0.5 rounded-md bg-ocean-600 px-1.5 py-0.5 text-[10px] font-bold text-white"><Star className="h-2.5 w-2.5 fill-white" /> Main</span>}
            <button type="button" className="absolute right-1 top-1 rounded-md bg-white/90 p-0.5 text-rose-500 shadow-sm hover:bg-rose-50 dark:bg-slate-900/90" onClick={() => onRemove(i)} aria-label="Remove photo"><X className="h-3.5 w-3.5" /></button>
            {i > 0 && <button type="button" className="absolute bottom-7 left-1 hidden rounded-md bg-white/90 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600 shadow-sm group-hover:block dark:bg-slate-900/90 dark:text-slate-300" onClick={() => move(i, 0)}>Make main</button>}
            <Select className="w-full rounded-none border-0 border-t border-slate-200 bg-white px-1.5 py-1 text-[11px] dark:border-slate-700 dark:bg-slate-900" value={it.color || ''} onChange={(e) => onChange(items.map((x, j) => (j === i ? { ...x, color: e.target.value } : x)))} aria-label="Photo colour">
              <option value="">All colours</option>
              {[...new Set([...colors, it.color].filter(Boolean))].map((c) => <option key={c} value={c}>{c}</option>)}
            </Select>
          </div>
        ))}
        {items.length < 12 && (
          <div className="flex aspect-square flex-col overflow-hidden rounded-xl border-2 border-dashed border-slate-300 dark:border-slate-700">
            <button type="button" className="flex flex-1 flex-col items-center justify-center gap-1 text-xs font-semibold text-slate-500 hover:bg-ocean-50 hover:text-ocean-700 dark:hover:bg-slate-800" onClick={() => pickRef.current?.click()}>
              {busy ? <Spinner /> : <ImagePlus className="h-6 w-6" />} Add photos
            </button>
            <button type="button" className="flex items-center justify-center gap-1 border-t border-dashed border-slate-300 py-1.5 text-[11px] font-semibold text-slate-500 hover:bg-ocean-50 hover:text-ocean-700 dark:border-slate-700 dark:hover:bg-slate-800" onClick={() => camRef.current?.click()}>
              <Camera className="h-3.5 w-3.5" /> Camera
            </button>
          </div>
        )}
      </div>
      <input ref={pickRef} type="file" accept="image/*" multiple className="hidden" onChange={add} />
      <input ref={camRef} type="file" accept="image/*" capture="environment" className="hidden" onChange={add} />
      <p className="mt-1.5 text-[11px] text-slate-400">First photo is the main one · drag to reorder · tag a colour so that colour shows its own photo · any size → 500×500 on this device.</p>
    </div>
  );
}
