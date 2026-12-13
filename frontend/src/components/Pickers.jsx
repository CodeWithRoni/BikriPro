import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Search, UserPlus, Package, Banknote, Smartphone, Building2, CreditCard, ScanBarcode } from 'lucide-react';
import api, { fileUrl } from '../api/client';
import { useDebounced } from './ui';
import { tk, variantLabel, cls } from '../utils/format';
import useApi from '../hooks/useApi';
import Select from './ui/Select';

/** Icon per account type, used in account drop-downs */
export const ACCOUNT_ICONS = { cash: Banknote, mfs: Smartphone, bank: Building2, card: CreditCard };

/** Search-as-you-type picker for customers / suppliers. */
export function PartyPicker({ type = 'customer', value, onChange, placeholder, allowClear = true, cashOption = false, renderCustomer, customerActions, onAddCustomer }) {
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [list, setList] = useState([]);
  const [lookup, setLookup] = useState(null);
  const dq = useDebounced(q, 250);
  const ref = useRef(null);
  // Open the list upward when there is no room below (e.g. at the bottom of a popup), and never past the edge
  const [place, setPlace] = useState({ up: false, max: 288 });
  useLayoutEffect(() => {
    if (!open || !ref.current) return;
    const r = ref.current.getBoundingClientRect();
    let top = 0; let bottom = window.innerHeight;
    for (let el = ref.current.parentElement; el && el !== document.body; el = el.parentElement) {
      const o = getComputedStyle(el).overflowY;
      if (o === 'auto' || o === 'scroll' || o === 'hidden') { const b = el.getBoundingClientRect(); top = Math.max(top, b.top); bottom = Math.min(bottom, b.bottom); break; }
    }
    const below = bottom - r.bottom - 8; const above = r.top - top - 8;
    const up = below < 200 && above > below;
    setPlace({ up, max: Math.max(120, Math.min(288, up ? above : below)) });
  }, [open]);
  const trigger = useRef(null);
  const search = useRef(null);
  const path = type === 'customer' ? '/customers' : '/suppliers';

  useEffect(() => {
    if (!open) return;
    let active = true;
    setList([]);
    if (cashOption) setLookup(null);
    api.get(path, { params: { q: dq, limit: 15 } }).then((r) => {
      if (!active) return;
      setList(r.data.data);
      if (cashOption) setLookup({ term: dq, failed: false });
    }).catch(() => { if (active && cashOption) setLookup({ term: dq, failed: true }); });
    return () => { active = false; };
  }, [dq, open, path, cashOption]);

  useEffect(() => {
    const close = (e) => ref.current && !ref.current.contains(e.target) && setOpen(false);
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, []);

  const visibleParties = cashOption ? list.filter((party) => !party.is_walk_in) : list;

  const currentLookup = lookup?.term === q ? lookup : null;
  const searchedPhone = q.trim();
  const canAddPhone = Boolean(open && currentLookup && !currentLookup.failed && visibleParties.length === 0
    && /^\+?\d[\d\s-]{5,}$/.test(searchedPhone));

  const select = (party) => {
    onChange(party);
    setOpen(false);
    search.current?.blur();
  };

  return (
    <div className="relative" ref={ref}
      onBlur={cashOption ? (e) => { if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) setOpen(false); } : undefined}
      onKeyDown={cashOption ? (e) => {
        if (open && e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          setOpen(false);
          setQ('');
          search.current?.blur();
          requestAnimationFrame(() => trigger.current?.focus());
        }
      } : undefined}>
      <div className="relative">
        {(!cashOption || open || !value) && <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />}
        {cashOption && value && !open ? (
          <button ref={trigger} type="button" className="input flex min-w-0 items-center gap-2 border-ocean-300 bg-ocean-50 pl-3 text-left dark:border-ocean-700 dark:bg-ocean-900/25"
            aria-label={`Customer: ${value?.name || 'Cash'}`} aria-expanded={false}
            onClick={() => { setQ(''); setOpen(true); }}>
            {value && renderCustomer ? renderCustomer(value) : <span className="min-w-0 flex-1 truncate font-medium">{value?.name || 'Cash'}</span>}
          </button>
        ) : <input
          ref={cashOption ? search : undefined}
          autoFocus={cashOption && open && Boolean(value)}
          autoComplete={cashOption ? 'off' : undefined}
          aria-label={cashOption ? 'Search customers' : undefined}
          aria-expanded={cashOption ? open : undefined}
          className={cls('input pl-9', cashOption && onAddCustomer && (canAddPhone ? 'pr-36' : 'pr-12'))}
          placeholder={!cashOption && value ? '' : placeholder || `Search ${type} by name / phone`}
          value={open ? q : cashOption ? '' : value ? `${value.name}${value.phone ? ` · ${value.phone}` : ''}` : ''}
          onFocus={() => { setOpen(true); setQ(''); }}
          onClick={cashOption ? () => setOpen(true) : undefined}
          onChange={(e) => { setQ(e.target.value); if (cashOption) setOpen(true); }}
        />}
        {cashOption && onAddCustomer && (open || !value || value.is_walk_in) && (
          <button type="button" aria-label={canAddPhone ? `Add “${searchedPhone}”` : 'Add new customer'} title={canAddPhone ? `Add “${searchedPhone}”` : 'Add new customer'}
            className={cls('absolute right-1.5 top-1/2 flex h-8 -translate-y-1/2 items-center justify-center gap-1 rounded-lg text-xs font-semibold transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-ocean-500',
              canAddPhone ? 'max-w-[8.5rem] bg-ocean-600 px-2 text-white hover:bg-ocean-700' : 'w-8 bg-ocean-50 text-ocean-600 hover:bg-ocean-100 dark:bg-ocean-900/40 dark:text-ocean-300')}
            onClick={() => { onAddCustomer(open ? q.trim() : ''); setOpen(false); setQ(''); }}>
            <UserPlus className="h-4 w-4 shrink-0" />
            {canAddPhone && <span className="truncate">Add “{searchedPhone}”</span>}
          </button>
        )}
        {cashOption && value && !open && customerActions}
        {allowClear && value && !open && (
          <button type="button" className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md px-2 text-xs text-slate-400 hover:text-rose-500" onClick={() => onChange(null)}>clear</button>
        )}
      </div>
      {open && (
        <div style={{ maxHeight: place.max }} className={cls('absolute z-30 w-full overflow-y-auto overscroll-contain rounded-xl border border-slate-200 bg-white py-1 shadow-xl dark:border-slate-700 dark:bg-slate-900', place.up ? 'bottom-full mb-1' : 'mt-1')}>
          {cashOption && (!currentLookup || currentLookup.failed) ? (
            <p role="status" className="px-4 py-3 text-sm text-slate-500">{currentLookup?.failed ? 'Could not search customers' : 'Searching customers…'}</p>
          ) : visibleParties.length === 0 && (
            <p role={cashOption ? 'status' : undefined} className="break-words px-4 py-3 text-sm text-slate-500">
              {q.trim() ? (cashOption ? `No customer matches “${q.trim()}”` : 'No match') : `No ${type}s yet — use + to add one`}
            </p>
          )}
          {(!cashOption || (currentLookup && !currentLookup.failed)) && visibleParties.map((p) => (
            <button type="button" key={p.id} onClick={() => select(p)} className="flex w-full items-center justify-between gap-2 px-4 py-2 text-left text-sm hover:bg-ocean-50 dark:hover:bg-slate-800">
              <span className="min-w-0"><span className="block truncate font-medium">{p.name}</span><span className="text-xs text-slate-500">{p.phone || p.company || p.address || ''}</span></span>
              {Number(p.balance) !== 0
                ? <span className={cls('shrink-0 text-right text-xs font-semibold', p.balance > 0 ? 'text-rose-600' : 'text-emerald-600')}><span className="block text-[10px] font-medium uppercase text-slate-400">{p.balance > 0 ? (type === 'supplier' ? 'Due' : 'Owes') : 'Advance'}</span>{tk(Math.abs(p.balance))}</span>
                : type === 'supplier' && <span className="shrink-0 text-[11px] text-slate-400">No due</span>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * Product variant search (name / SKU / barcode). Enter on an exact barcode
 * adds immediately — works with USB/Bluetooth barcode scanners.
 */
export function ProductPicker({ onPick, placeholder = 'Search product, SKU or scan barcode…', autoFocus = false, inputRef, variant, suffix }) {
  const [q, setQ] = useState('');
  const [list, setList] = useState([]);
  const [open, setOpen] = useState(false);
  const [hi, setHi] = useState(0);
  const dq = useDebounced(q, 200);
  const ref = useRef(null);
  // "3*" before a barcode (or name) adds 3 pieces at once: 3*8901234, 2x shirt
  const split = (text) => {
    const m = /^\s*(\d+(?:\.\d+)?)\s*[*xX×]\s*(.+)$/.exec(text);
    return m && Number(m[1]) > 0 ? { qty: Number(m[1]), term: m[2].trim() } : { qty: 1, term: text.trim() };
  };

  useEffect(() => {
    const { term } = split(dq);
    if (!term) { setList([]); return; }
    api.get('/products', { params: { q: term, limit: 20 } }).then((r) => { setList(r.data.data); setHi(0); }).catch(() => {});
  }, [dq]);

  useEffect(() => {
    const close = (e) => ref.current && !ref.current.contains(e.target) && setOpen(false);
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, []);

  const pick = (p) => { onPick(p, split(q).qty); setQ(''); setList([]); setOpen(false); };

  const onKey = async (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setHi((h) => Math.min(h + 1, list.length - 1)); }
    if (e.key === 'ArrowUp') { e.preventDefault(); setHi((h) => Math.max(h - 1, 0)); }
    if (e.key === 'Enter') {
      e.preventDefault();
      const code = split(q).term;
      if (!code) return;
      try {
        const { data } = await api.get(`/products/lookup/${encodeURIComponent(code)}`);
        pick(data);
      } catch {
        if (list[hi]) pick(list[hi]);
      }
    }
    if (e.key === 'Escape') setOpen(false);
  };

  return (
    <div className="relative flex-1" ref={ref}>
      {variant === 'pos' ? (
        <label className="flex h-11 items-center gap-2.5 rounded-xl border border-slate-200 bg-white px-3 transition focus-within:border-ocean-500 focus-within:ring-4 focus-within:ring-ocean-100 dark:border-slate-700 dark:bg-slate-900 dark:focus-within:ring-ocean-900/40">
          <ScanBarcode className="h-[18px] w-[18px] shrink-0 text-slate-500 dark:text-slate-400" />
          <input ref={inputRef} autoFocus={autoFocus} className="min-w-0 flex-1 bg-transparent text-[13.5px] text-slate-900 outline-none placeholder:text-slate-500 dark:text-white dark:placeholder:text-slate-400" placeholder={placeholder}
            value={q} onChange={(e) => { setQ(e.target.value); setOpen(true); }} onFocus={() => setOpen(true)} onKeyDown={onKey} />
          {suffix}
        </label>
      ) : (
        <>
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-5 w-5 -translate-y-1/2 text-slate-400" />
          <input ref={inputRef} autoFocus={autoFocus} className="input h-12 pl-11 text-base" placeholder={placeholder}
            value={q} onChange={(e) => { setQ(e.target.value); setOpen(true); }} onFocus={() => setOpen(true)} onKeyDown={onKey} />
        </>
      )}
      {open && list.length > 0 && (
        <div className="absolute z-30 mt-1 max-h-96 w-full overflow-y-auto rounded-xl border border-slate-200 bg-white py-1 shadow-xl dark:border-slate-700 dark:bg-slate-900">
          {list.map((p, i) => (
            <button type="button" key={p.variant_id} onMouseEnter={() => setHi(i)} onClick={() => pick(p)}
              className={cls('flex w-full items-center gap-3 px-3 py-2 text-left text-sm', i === hi ? 'bg-ocean-50 dark:bg-slate-800' : '')}>
              {p.image_path ? <img src={fileUrl(p.image_path)} alt="" className="h-10 w-10 rounded-lg object-cover" /> : <span className="flex h-10 w-10 items-center justify-center rounded-lg bg-slate-100 text-slate-400 dark:bg-slate-800"><Package className="h-5 w-5" /></span>}
              <span className="min-w-0 flex-1"><span className="block truncate font-medium">{p.name}</span><span className="text-xs text-slate-500">{[p.custom?.['Generic name'], p.custom?.Strength, variantLabel(p), p.sku, p.brand].filter(Boolean).join(' · ')}</span></span>
              <span className="text-right"><span className="block font-semibold">{p.retail_price === null ? <span className="text-amber-600">No price</span> : tk(p.retail_price)}</span><span className={cls('text-xs', p.stock_qty !== null && p.stock_qty <= 0 ? 'text-rose-500' : 'text-slate-500')}>{p.stock_qty === null ? 'Service' : `Stock ${p.stock_qty}`}</span></span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** Select an active cash / bank / MFS account. */
export function AccountSelect({ value, onChange, className = '', filter }) {
  const { data } = useApi('/accounts');
  const list = (data?.data || []).filter((a) => a.is_active && (!filter || filter(a)));
  useEffect(() => {
    if (!value && list.length) onChange(list.find((a) => a.type === 'cash')?.id || list[0].id);
  }, [list.length]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <Select className={cls('input', className)} value={value || ''} onChange={(e) => onChange(Number(e.target.value))}>
      {list.map((a) => <option key={a.id} value={a.id} data-icon={ACCOUNT_ICONS[a.type]} data-hint={tk(a.balance)}>{a.name} ({a.type.toUpperCase()})</option>)}
    </Select>
  );
}
