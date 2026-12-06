import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { cls } from '../../utils/format';

/**
 * A text box with BikriPro's own suggestion list (instead of the browser's <datalist>).
 * `options`: [{ value, color? }] or strings. Typing filters; ↑ ↓ Enter pick; free text is still allowed.
 */
export default function SuggestInput({ value, onChange, options = [], className = 'input', placeholder, inputClassName, 'aria-label': ariaLabel, prefix, onPaste }) {
  const [open, setOpen] = useState(false);
  const [hi, setHi] = useState(-1);
  const [pos, setPos] = useState(null);
  const ref = useRef(null), popRef = useRef(null);
  const opts = options.map((o) => (typeof o === 'string' ? { value: o } : o));
  const q = String(value || '').trim().toLowerCase();
  const list = (q ? opts.filter((o) => o.value.toLowerCase().includes(q) && o.value.toLowerCase() !== q) : opts).slice(0, 50);
  const place = () => {
    const r = ref.current?.getBoundingClientRect();
    if (!r) return;
    const vh = window.innerHeight;
    const up = vh - r.bottom < 220 && r.top > vh - r.bottom;
    setPos({ left: r.left, width: Math.max(r.width, 160), top: up ? undefined : r.bottom + 4, bottom: up ? vh - r.top + 4 : undefined });
  };
  useLayoutEffect(() => { if (open) place(); }, [open, value]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!open) return undefined;
    const down = (e) => { if (!ref.current?.contains(e.target) && !popRef.current?.contains(e.target)) setOpen(false); };
    const move = (e) => { if (!popRef.current?.contains(e.target)) place(); };
    document.addEventListener('mousedown', down);
    window.addEventListener('scroll', move, true);
    window.addEventListener('resize', place);
    return () => { document.removeEventListener('mousedown', down); window.removeEventListener('scroll', move, true); window.removeEventListener('resize', place); };
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setHi(-1); }, [value]);
  const pick = (o) => { onChange?.({ target: { value: o.value } }); setOpen(false); };
  const onKey = (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setOpen(true); setHi((h) => Math.min(list.length - 1, h + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setHi((h) => Math.max(0, h - 1)); }
    else if (e.key === 'Enter' && open && hi >= 0 && list[hi]) { e.preventDefault(); pick(list[hi]); }
    else if (e.key === 'Escape' && open) { e.stopPropagation(); setOpen(false); }
    else if (e.key === 'Tab') setOpen(false);
  };
  return (
    <div ref={ref} className="relative">
      {prefix}
      <input className={cls(inputClassName || className)} value={value || ''} placeholder={placeholder} aria-label={ariaLabel} autoComplete="off"
        onFocus={() => setOpen(true)} onClick={() => setOpen(true)} onKeyDown={onKey} onPaste={onPaste}
        onChange={(e) => { onChange?.(e); setOpen(true); }} />
      {open && pos && list.length > 0 && createPortal(
        <ul ref={popRef} role="listbox" className="fixed z-[80] max-h-56 overflow-y-auto rounded-xl border border-slate-200 bg-white p-1 shadow-pop dark:border-slate-700 dark:bg-slate-900"
          style={{ left: pos.left, width: pos.width, top: pos.top, bottom: pos.bottom }}>
          {list.map((o, i) => (
            <li key={o.value} role="option" aria-selected={i === hi}>
              <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => pick(o)}
                className={cls('flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-sm', i === hi ? 'bg-ocean-50 text-ocean-700 dark:bg-slate-800 dark:text-ocean-300' : 'hover:bg-slate-50 dark:hover:bg-slate-800')}>
                {o.color && <span className="h-3 w-3 shrink-0 rounded-full ring-1 ring-black/10" style={{ background: o.color }} />}
                <span className="truncate">{o.value}</span>
              </button>
            </li>
          ))}
        </ul>, document.body)}
    </div>
  );
}
