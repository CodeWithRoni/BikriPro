import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { CalendarDays, ChevronDown, ChevronLeft, ChevronRight, Clock, X } from 'lucide-react';
import { cls } from '../../utils/format';

/*
 * BikriPro's own date / month / time pickers — used instead of the browser's <input type="date|month|time">.
 * Same props as the input they replace: value ("2026-12-06", "2026-12" or "14:30"), onChange(e) with
 * e.target.value, min, max, className, aria-label, disabled. An empty value means "no date".
 */
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAYS = ['Sa', 'Su', 'Mo', 'Tu', 'We', 'Th', 'Fr']; // Bangladesh week starts on Saturday
const pad = (n) => String(n).padStart(2, '0');
const ymd = (y, m, d) => `${String(y).padStart(4, '0')}-${pad(m + 1)}-${pad(d)}`;
const today = () => { const t = new Date(); return ymd(t.getFullYear(), t.getMonth(), t.getDate()); };
const parse = (v) => { const m = /^(\d{4})-(\d{2})(?:-(\d{2}))?$/.exec(v || ''); return m ? { y: +m[1], m: +m[2] - 1, d: m[3] ? +m[3] : 1 } : null; };

function usePopover(open, setOpen, btnRef, popRef, height) {
  const [pos, setPos] = useState(null);
  const place = () => {
    const r = btnRef.current?.getBoundingClientRect();
    if (!r) return;
    const vh = window.innerHeight, vw = window.innerWidth;
    const width = Math.min(288, vw - 16);
    const up = vh - r.bottom < height + 12 && r.top > vh - r.bottom;
    setPos({ left: Math.min(Math.max(8, r.left), vw - width - 8), width, top: up ? undefined : r.bottom + 6, bottom: up ? vh - r.top + 6 : undefined, up });
  };
  useLayoutEffect(() => { if (open) place(); }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!open) return undefined;
    const down = (e) => { if (!btnRef.current?.contains(e.target) && !popRef.current?.contains(e.target)) setOpen(false); };
    const key = (e) => { if (e.key === 'Escape') { e.stopPropagation(); setOpen(false); btnRef.current?.focus(); } };
    const move = (e) => { if (!popRef.current?.contains(e.target)) place(); };
    document.addEventListener('mousedown', down);
    document.addEventListener('touchstart', down, { passive: true });
    window.addEventListener('keydown', key, true);
    window.addEventListener('resize', place);
    window.addEventListener('scroll', move, true);
    return () => {
      document.removeEventListener('mousedown', down); document.removeEventListener('touchstart', down);
      window.removeEventListener('keydown', key, true); window.removeEventListener('resize', place); window.removeEventListener('scroll', move, true);
    };
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  return pos;
}

const popClass = 'fixed z-[80] rounded-2xl border border-slate-200 bg-white p-3 shadow-pop dark:border-slate-700 dark:bg-slate-900';

export function DateInput({ value, onChange, min, max, className = 'input', disabled, mode = 'date', placeholder, name, required, 'aria-label': ariaLabel, clearable }) {
  const isMonth = mode === 'month';
  const [open, setOpen] = useState(false);
  const [level, setLevel] = useState(isMonth ? 'months' : 'days');
  const headingRef = useRef(null);
  const cur = parse(value);
  const base = cur || parse(today());
  const [view, setView] = useState({ y: base.y, m: base.m });
  const btnRef = useRef(null), popRef = useRef(null);
  const pos = usePopover(open, setOpen, btnRef, popRef, isMonth ? 220 : 340);
  useEffect(() => { if (open) { const b = parse(value) || parse(today()); setView({ y: b.y, m: b.m }); setLevel(isMonth ? 'months' : 'days'); } }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const minV = isMonth ? (min || '').slice(0, 7) : min;
  const maxV = isMonth ? (max || '').slice(0, 7) : max;
  const off = (v) => (minV && v < minV) || (maxV && v > maxV);
  const set = (v) => { onChange?.({ target: { value: v, name }, currentTarget: { value: v, name } }); setOpen(false); btnRef.current?.focus(); };
  const shown = cur ? (isMonth ? `${MONTHS[cur.m]} ${cur.y}` : `${pad(cur.d)} ${MONTHS[cur.m]} ${cur.y}`) : '';
  const canClear = clearable ?? !required;

  // calendar cells
  const first = new Date(view.y, view.m, 1).getDay(); // 0 = Sunday
  const lead = (first + 1) % 7; // weeks start on Saturday
  const count = new Date(view.y, view.m + 1, 0).getDate();
  const cells = [...Array(lead).fill(null), ...Array.from({ length: count }, (_, i) => i + 1)];
  const step = (n) => setView((v) => { const d = new Date(v.y, v.m + n, 1); return { y: d.getFullYear(), m: d.getMonth() }; });
  const minYear = parse(minV)?.y ?? 100;
  const maxYear = parse(maxV)?.y ?? 9999;
  const yearStart = Math.floor(view.y / 10) * 10;
  const years = Array.from({ length: 10 }, (_, i) => yearStart + i);
  const heading = level === 'years' ? `${yearStart}–${yearStart + 9}` : level === 'months' ? view.y : `${MONTHS[view.m]} ${view.y}`;
  const switchLevel = (next) => {
    setLevel(next);
    headingRef.current?.focus();
  };
  const navigate = (direction) => {
    if (level === 'days') {
      step(direction);
    } else {
      const amount = level === 'years' ? 10 : 1;
      setView((v) => ({ ...v, y: Math.min(9999, Math.max(100, v.y + direction * amount)) }));
    }
  };
  const t = today();

  return (
    <>
      <button ref={btnRef} type="button" disabled={disabled} aria-label={ariaLabel} aria-haspopup="dialog" aria-expanded={open}
        className={cls(className, 'flex items-center gap-2 text-left', !shown && 'text-slate-400')}
        onClick={() => setOpen((o) => !o)}
        onKeyDown={(e) => { if (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setOpen(true); } if ((e.key === 'Delete' || e.key === 'Backspace') && canClear && value) set(''); }}>
        <CalendarDays className="h-4 w-4 shrink-0 text-slate-400" />
        <span className="min-w-0 flex-1 truncate">{shown || placeholder || (isMonth ? 'Pick a month' : 'Pick a date')}</span>
        {canClear && value && !disabled && (
          <span role="button" tabIndex={-1} aria-label="Clear date" className="-mr-1 rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-slate-800"
            onClick={(e) => { e.stopPropagation(); set(''); }}><X className="h-3.5 w-3.5" /></span>
        )}
      </button>
      {open && pos && createPortal(
        <div ref={popRef} role="dialog" aria-label={ariaLabel || 'Choose a date'} className={popClass}
          style={{ left: pos.left, width: pos.width, top: pos.top, bottom: pos.bottom, animation: `${pos.up ? 'bpPopUp' : 'bpPop'} .12s ease-out` }}>
          <div className="mb-2 flex items-center justify-between">
            <button type="button" className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800" onClick={() => navigate(-1)} aria-label={`Previous ${level === 'years' ? 'decade' : level === 'months' ? 'year' : 'month'}`}><ChevronLeft className="h-4 w-4" /></button>
            <button ref={headingRef} type="button"
              className="flex items-center gap-1 rounded-lg px-2 py-1 text-sm font-bold text-slate-700 hover:bg-slate-100 dark:text-slate-100 dark:hover:bg-slate-800"
              aria-label={`${heading}, choose ${level === 'months' ? 'year' : 'month'}`}
              onClick={() => switchLevel(level === 'months' ? 'years' : 'months')}>
              {heading}<ChevronDown className="h-3.5 w-3.5 text-slate-400" />
            </button>
            <button type="button" className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800" onClick={() => navigate(1)} aria-label={`Next ${level === 'years' ? 'decade' : level === 'months' ? 'year' : 'month'}`}><ChevronRight className="h-4 w-4" /></button>
          </div>
          {level === 'years' ? (
            <div className="grid grid-cols-3 gap-1.5">
              {years.map((y) => (
                <button key={y} type="button"
                  disabled={y < minYear || y > maxYear}
                  onClick={() => { setView((v) => ({ ...v, y })); switchLevel('months'); }}
                  className={cls('rounded-xl py-2.5 text-sm font-medium transition disabled:cursor-not-allowed disabled:opacity-30', y === view.y ? 'bg-ocean-600 text-white' : 'hover:bg-ocean-50 dark:hover:bg-slate-800')}>{y}</button>
              ))}
            </div>
          ) : level === 'months' ? (
            <div className="grid grid-cols-3 gap-1.5">
              {MONTHS.map((l, i) => {
                const start = ymd(view.y, i, 1);
                const v = start.slice(0, 7);
                const end = ymd(view.y, i, new Date(view.y, i + 1, 0).getDate());
                const unavailable = isMonth ? off(v) : (minV && end < minV) || (maxV && start > maxV);
                return <button key={l} type="button" disabled={unavailable}
                  onClick={() => {
                    if (isMonth) {
                      set(v);
                    } else {
                      setView((current) => ({ ...current, m: i }));
                      switchLevel('days');
                    }
                  }}
                  className={cls('rounded-xl py-2.5 text-sm font-medium transition disabled:cursor-not-allowed disabled:opacity-30', v === value?.slice(0, 7) ? 'bg-ocean-600 text-white' : 'hover:bg-ocean-50 dark:hover:bg-slate-800', v === t.slice(0, 7) && v !== value?.slice(0, 7) && 'text-ocean-600 ring-1 ring-ocean-200')}>{l}</button>;
              })}
            </div>
          ) : (
            <>
              <div className="grid grid-cols-7 text-center text-[11px] font-semibold uppercase text-slate-400">{DAYS.map((d) => <span key={d} className="py-1">{d}</span>)}</div>
              <div className="grid grid-cols-7 gap-0.5">
                {cells.map((d, i) => {
                  if (!d) return <span key={`e${i}`} />;
                  const v = ymd(view.y, view.m, d);
                  return <button key={v} type="button" disabled={off(v)} onClick={() => set(v)}
                    className={cls('h-9 rounded-lg text-sm transition disabled:cursor-not-allowed disabled:opacity-30', v === value ? 'bg-ocean-600 font-semibold text-white' : 'hover:bg-ocean-50 dark:hover:bg-slate-800', v === t && v !== value && 'font-bold text-ocean-600 ring-1 ring-ocean-200')}>{d}</button>;
                })}
              </div>
            </>
          )}
          <div className="mt-2 flex items-center justify-between border-t border-slate-100 pt-2 dark:border-slate-800">
            {canClear ? <button type="button" className="text-xs font-semibold text-slate-500 hover:text-rose-600" onClick={() => set('')}>Clear</button> : <span />}
            <button type="button" disabled={off(isMonth ? t.slice(0, 7) : t)} className="text-xs font-semibold text-ocean-600 hover:underline disabled:opacity-40" onClick={() => set(isMonth ? t.slice(0, 7) : t)}>{isMonth ? 'This month' : 'Today'}</button>
          </div>
        </div>, document.body)}
    </>
  );
}

const HOURS = Array.from({ length: 24 }, (_, i) => i);
const MINS = Array.from({ length: 12 }, (_, i) => i * 5);
const label12 = (v) => { const m = /^(\d{2}):(\d{2})/.exec(v || ''); if (!m) return ''; const h = +m[1]; return `${((h + 11) % 12) + 1}:${m[2]} ${h < 12 ? 'AM' : 'PM'}`; };

export function TimeInput({ value, onChange, className = 'input', disabled, name, placeholder = 'Time', 'aria-label': ariaLabel }) {
  const [open, setOpen] = useState(false);
  const btnRef = useRef(null), popRef = useRef(null), hRef = useRef(null), mRef = useRef(null);
  const pos = usePopover(open, setOpen, btnRef, popRef, 260);
  const [h, m] = /^\d{2}:\d{2}/.test(value || '') ? value.split(':').map(Number) : [null, null];
  const set = (v) => onChange?.({ target: { value: v, name }, currentTarget: { value: v, name } });
  useEffect(() => {
    if (!open) return;
    setTimeout(() => {
      hRef.current?.querySelector('[data-on="1"]')?.scrollIntoView({ block: 'center' });
      mRef.current?.querySelector('[data-on="1"]')?.scrollIntoView({ block: 'center' });
    }, 0);
  }, [open]);
  const col = 'max-h-52 flex-1 overflow-y-auto rounded-xl bg-slate-50 p-1 dark:bg-slate-800/60';
  const cell = (on) => cls('block w-full rounded-lg py-1.5 text-center text-sm', on ? 'bg-ocean-600 font-semibold text-white' : 'hover:bg-white dark:hover:bg-slate-700');
  return (
    <>
      <button ref={btnRef} type="button" disabled={disabled} aria-label={ariaLabel} className={cls(className, 'flex items-center gap-1.5 text-left', !value && 'text-slate-400')} onClick={() => setOpen((o) => !o)}>
        <Clock className="h-3.5 w-3.5 shrink-0 text-slate-400" /><span className="truncate">{label12(value) || placeholder}</span>
      </button>
      {open && pos && createPortal(
        <div ref={popRef} role="dialog" aria-label={ariaLabel || 'Choose a time'} className={popClass} style={{ left: pos.left, width: Math.min(220, pos.width), top: pos.top, bottom: pos.bottom }}>
          <div className="flex gap-2">
            <div ref={hRef} className={col}>
              {HOURS.map((x) => <button key={x} type="button" data-on={x === h ? '1' : '0'} className={cell(x === h)} onClick={() => set(`${pad(x)}:${pad(m ?? 0)}`)}>{((x + 11) % 12) + 1} {x < 12 ? 'AM' : 'PM'}</button>)}
            </div>
            <div ref={mRef} className={col}>
              {MINS.map((x) => <button key={x} type="button" data-on={x === m ? '1' : '0'} className={cell(x === m)} onClick={() => { set(`${pad(h ?? 10)}:${pad(x)}`); setOpen(false); }}>:{pad(x)}</button>)}
            </div>
          </div>
          <div className="mt-2 flex justify-between border-t border-slate-100 pt-2 dark:border-slate-800">
            <button type="button" className="text-xs font-semibold text-slate-500 hover:text-rose-600" onClick={() => { set(''); setOpen(false); }}>Clear</button>
            <button type="button" className="text-xs font-semibold text-ocean-600 hover:underline" onClick={() => { const d = new Date(); set(`${pad(d.getHours())}:${pad(d.getMinutes())}`); setOpen(false); }}>Now</button>
          </div>
        </div>, document.body)}
    </>
  );
}

export default DateInput;
