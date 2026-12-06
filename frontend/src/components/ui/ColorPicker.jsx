import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check } from 'lucide-react';
import { cls } from '../../utils/format';

const SWATCHES = [
  '#111827', '#ffffff', '#6b7280', '#9ca3af', '#d1d5db', '#1e3a8a', '#2563eb', '#38bdf8', '#0d9488', '#16a34a',
  '#65a30d', '#84cc16', '#facc15', '#f59e0b', '#ea580c', '#dc2626', '#7f1d1d', '#db2777', '#f9a8d4', '#9333ea',
  '#a78bfa', '#92400e', '#d6c7a1', '#f5f5dc', '#c0c0c0', '#d4af37', '#b76e79', '#f4c2c2', '#e0b0a0', '#3f2a1d',
];

/** BikriPro's own colour picker (instead of the browser's <input type="color">): swatches + a hex box. */
export default function ColorPicker({ value, onChange, className = '' }) {
  const [open, setOpen] = useState(false);
  const [hex, setHex] = useState(value || '');
  const [pos, setPos] = useState(null);
  const btnRef = useRef(null), popRef = useRef(null);
  useEffect(() => { setHex(value || ''); }, [value, open]);
  useLayoutEffect(() => {
    if (!open) return;
    const r = btnRef.current.getBoundingClientRect();
    const w = 232, vh = window.innerHeight;
    const up = vh - r.bottom < 240;
    setPos({ left: Math.min(Math.max(8, r.right - w), window.innerWidth - w - 8), top: up ? undefined : r.bottom + 6, bottom: up ? vh - r.top + 6 : undefined, w });
  }, [open]);
  useEffect(() => {
    if (!open) return undefined;
    const down = (e) => { if (!btnRef.current?.contains(e.target) && !popRef.current?.contains(e.target)) setOpen(false); };
    const key = (e) => { if (e.key === 'Escape') { e.stopPropagation(); setOpen(false); } };
    document.addEventListener('mousedown', down); window.addEventListener('keydown', key, true);
    return () => { document.removeEventListener('mousedown', down); window.removeEventListener('keydown', key, true); };
  }, [open]);
  const set = (v) => onChange?.({ target: { value: v } });
  const okHex = (v) => /^#[0-9a-f]{6}$/i.test(v);
  return (
    <>
      <button ref={btnRef} type="button" title="Pick colour" aria-label="Pick colour" onClick={() => setOpen((o) => !o)}
        className={cls('relative h-[34px] w-11 shrink-0 overflow-hidden rounded-lg border border-slate-200 dark:border-slate-700', className)}>
        <span className="absolute inset-0" style={{ background: value || '#ffffff' }} />
      </button>
      {open && pos && createPortal(
        <div ref={popRef} className="fixed z-[80] rounded-2xl border border-slate-200 bg-white p-3 shadow-pop dark:border-slate-700 dark:bg-slate-900" style={{ left: pos.left, top: pos.top, bottom: pos.bottom, width: pos.w }}>
          <div className="grid grid-cols-6 gap-1.5">
            {SWATCHES.map((c) => (
              <button key={c} type="button" aria-label={c} onClick={() => { set(c); setOpen(false); }}
                className="relative h-7 w-7 rounded-lg ring-1 ring-black/10 transition hover:scale-110" style={{ background: c }}>
                {value?.toLowerCase() === c && <Check className={cls('absolute inset-0 m-auto h-4 w-4', ['#ffffff', '#f5f5dc', '#d1d5db', '#facc15', '#f9a8d4', '#f4c2c2', '#c0c0c0', '#d6c7a1', '#84cc16'].includes(c) ? 'text-slate-800' : 'text-white')} />}
              </button>
            ))}
          </div>
          <div className="mt-3 flex items-center gap-2">
            <span className="h-8 w-8 shrink-0 rounded-lg ring-1 ring-black/10" style={{ background: okHex(hex) ? hex : '#fff' }} />
            <input className="input-sm flex-1 font-mono uppercase" value={hex} maxLength={7} placeholder="#1E3A8A"
              onChange={(e) => { let v = e.target.value.trim(); if (v && v[0] !== '#') v = `#${v}`; setHex(v); if (okHex(v)) set(v.toLowerCase()); }}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); if (okHex(hex)) setOpen(false); } }} />
          </div>
        </div>, document.body)}
    </>
  );
}
