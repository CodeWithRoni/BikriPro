import { useEffect, useRef, useState } from 'react';
import { FileText, Loader2, X } from 'lucide-react';
import api from '../../api/client';
import { tk, fmtDateTime, cls } from '../../utils/format';

const SHOW = 10;

/**
 * Invoice search box. Clicking it lists the newest invoices; typing an invoice number, customer name or phone
 * searches every invoice. ↑ ↓ Enter, Esc. Picking one opens it.
 * variant 'pos' = the small box on the POS; 'page' = the wide box on a page (Sales Return), whose list shows
 * about 6–7 invoices (by screen height) and scrolls for the rest. `filter` hides rows (e.g. cancelled).
 */
export default function InvoiceSearch({ onPick, variant = 'pos', limit = SHOW, placeholder = 'Invoice…', filter, autoFocus = false }) {
  const page = variant === 'page';
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [hi, setHi] = useState(0);
  const [state, setState] = useState(null);
  const ref = useRef(null), listRef = useRef(null), inputRef = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    let live = true;
    setState((s) => ({ ...(s || {}), loading: true }));
    const t = setTimeout(() => {
      api.get('/sales', { params: { q: q.trim() || undefined, limit, sort: 'newest' } })
        .then((r) => live && setState({ query: q, rows: r.data?.data || [] }))
        .catch((e) => live && setState({ query: q, rows: [], error: e.message }));
    }, q ? 220 : 0);
    return () => { live = false; clearTimeout(t); };
  }, [open, q]);
  useEffect(() => { setHi(0); }, [q]);
  useEffect(() => { listRef.current?.querySelector('[data-hi="1"]')?.scrollIntoView({ block: 'nearest' }); }, [hi]);
  useEffect(() => {
    if (!open) return undefined;
    const down = (e) => { if (!ref.current?.contains(e.target)) setOpen(false); };
    document.addEventListener('mousedown', down);
    return () => document.removeEventListener('mousedown', down);
  }, [open]);

  const all = state?.query === q ? state.rows || [] : state?.rows || [];
  const rows = filter ? all.filter(filter) : all;
  const pick = (r) => { setOpen(false); setQ(''); inputRef.current?.blur(); onPick(r); };
  const onKey = (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setOpen(true); setHi((h) => Math.min(rows.length - 1, h + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setHi((h) => Math.max(0, h - 1)); }
    else if (e.key === 'Enter' && open && rows[hi]) { e.preventDefault(); pick(rows[hi]); }
    else if (e.key === 'Escape') { e.stopPropagation(); setOpen(false); inputRef.current?.blur(); }
  };
  const statusText = (r) => (r.status === 'cancelled' ? 'Cancelled' : r.status === 'returned' ? 'Returned' : r.status === 'partial_return' ? 'Part returned' : Number(r.due_amount) > 0 ? `Due ${tk(r.due_amount)}` : 'Paid');
  const statusTone = (r) => (r.status === 'cancelled' || r.status === 'returned' ? 'text-slate-400' : Number(r.due_amount) > 0 ? 'text-rose-600' : 'text-emerald-600');

  return (
    <div className="relative min-w-0 flex-1" ref={ref}>
      <label className={cls('flex items-center gap-2 rounded-xl border border-slate-200 bg-white transition focus-within:border-ocean-500 focus-within:ring-4 focus-within:ring-ocean-100 dark:border-slate-700 dark:bg-slate-900 dark:focus-within:ring-ocean-900/40', page ? 'h-12 px-3.5' : 'h-11 px-3')}>
        <FileText className={cls('shrink-0 text-slate-500 dark:text-slate-400', page ? 'h-[18px] w-[18px]' : 'h-[17px] w-[17px]')} />
        <input ref={inputRef} autoFocus={autoFocus} className={cls('min-w-0 flex-1 bg-transparent text-slate-900 outline-none placeholder:text-slate-500 dark:text-white dark:placeholder:text-slate-400', page ? 'text-[14.5px]' : 'text-[13.5px]')}
          placeholder={placeholder} aria-label="Search invoices" value={q} autoComplete="off"
          onChange={(e) => { setQ(e.target.value); setOpen(true); }} onFocus={() => setOpen(true)} onClick={() => setOpen(true)} onKeyDown={onKey} />
        {state?.loading && open && <Loader2 className="h-4 w-4 shrink-0 animate-spin text-ocean-500" />}
        {page && q && <button type="button" aria-label="Clear search" className="rounded-md p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-slate-800" onClick={() => { setQ(''); inputRef.current?.focus(); }}><X className="h-4 w-4" /></button>}
      </label>
      {open && (
        <div ref={listRef} className={cls('absolute left-0 z-30 mt-1 overflow-y-auto rounded-xl border border-slate-200 bg-white py-1 shadow-xl dark:border-slate-700 dark:bg-slate-900',
          page ? 'right-0 max-h-[min(25rem,52vh)]' : 'max-h-[26rem] w-[min(26rem,90vw)]')}>
          <p className="px-3 pb-1 pt-1.5 text-[11px] font-bold uppercase tracking-wide text-slate-400">{q.trim() ? 'Matching invoices' : `Latest invoices`}{rows.length ? ` · ${rows.length}` : ''}</p>
          {!rows.length && !state?.loading && <p className="px-3 py-5 text-center text-sm text-slate-500">{state?.error || (q.trim() ? 'No invoice found' : 'No invoices yet')}</p>}
          {rows.map((r, i) => (
            <button type="button" key={r.id} data-hi={i === hi ? '1' : '0'} onMouseEnter={() => setHi(i)} onClick={() => pick(r)}
              className={cls('flex w-full items-center gap-3 px-3 text-left text-sm', page ? 'py-2.5' : 'py-2', i === hi ? 'bg-ocean-50 dark:bg-slate-800' : '')}>
              <span className="min-w-0 flex-1">
                <span className="block truncate font-semibold text-slate-800 dark:text-slate-100">{r.invoice_no}</span>
                <span className="block truncate text-xs text-slate-500">{r.customer_name || 'Cash'}{r.customer_phone ? ` · ${r.customer_phone}` : ''} · {fmtDateTime(r.sale_date)}</span>
              </span>
              <span className="shrink-0 text-right">
                <span className="block font-semibold">{tk(r.grand_total)}</span>
                <span className={cls('text-xs font-medium', statusTone(r))}>{statusText(r)}</span>
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
