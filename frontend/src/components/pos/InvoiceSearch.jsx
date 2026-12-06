import { useEffect, useRef, useState } from 'react';
import { FileText, Loader2 } from 'lucide-react';
import api from '../../api/client';
import { tk, fmtDateTime, cls } from '../../utils/format';

const SHOW = 10;

/**
 * POS: invoice search box left of the product search. Clicking it lists the 10 newest invoices; typing an
 * invoice number, customer name or phone searches every invoice. ↑ ↓ Enter, Esc. Picking one opens it.
 */
export default function InvoiceSearch({ onPick }) {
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
      api.get('/sales', { params: { q: q.trim() || undefined, limit: SHOW, sort: 'newest' } })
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

  const rows = state?.query === q ? state.rows || [] : state?.rows || [];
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
    <div className="relative min-w-0" ref={ref}>
      <label className="flex h-11 items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 transition focus-within:border-ocean-500 focus-within:ring-4 focus-within:ring-ocean-100 dark:border-slate-700 dark:bg-slate-900 dark:focus-within:ring-ocean-900/40">
        <FileText className="h-[17px] w-[17px] shrink-0 text-slate-500 dark:text-slate-400" />
        <input ref={inputRef} className="min-w-0 flex-1 bg-transparent text-[13.5px] text-slate-900 outline-none placeholder:text-slate-500 dark:text-white dark:placeholder:text-slate-400"
          placeholder="Invoice…" aria-label="Search invoices" value={q} autoComplete="off"
          onChange={(e) => { setQ(e.target.value); setOpen(true); }} onFocus={() => setOpen(true)} onClick={() => setOpen(true)} onKeyDown={onKey} />
        {state?.loading && open && <Loader2 className="h-4 w-4 shrink-0 animate-spin text-ocean-500" />}
      </label>
      {open && (
        <div ref={listRef} className="absolute left-0 z-30 mt-1 max-h-[26rem] w-[min(26rem,90vw)] overflow-y-auto rounded-xl border border-slate-200 bg-white py-1 shadow-xl dark:border-slate-700 dark:bg-slate-900">
          <p className="px-3 pb-1 pt-1.5 text-[11px] font-bold uppercase tracking-wide text-slate-400">{q.trim() ? 'Matching invoices' : `Latest ${SHOW} invoices`}</p>
          {!rows.length && !state?.loading && <p className="px-3 py-5 text-center text-sm text-slate-500">{state?.error || (q.trim() ? 'No invoice found' : 'No invoices yet')}</p>}
          {rows.map((r, i) => (
            <button type="button" key={r.id} data-hi={i === hi ? '1' : '0'} onMouseEnter={() => setHi(i)} onClick={() => pick(r)}
              className={cls('flex w-full items-center gap-3 px-3 py-2 text-left text-sm', i === hi ? 'bg-ocean-50 dark:bg-slate-800' : '')}>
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
