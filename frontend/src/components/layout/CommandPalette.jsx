import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { useSelector } from 'react-redux';
import { Search, Package, Users, Truck, Receipt, CornerDownLeft, Loader2 } from 'lucide-react';
import api from '../../api/client';
import { NAV, canSee, can } from './nav';
import { cls, tk, fmtDate } from '../../utils/format';

const norm = (v) => String(v || '').toLowerCase();
const LIMIT = 5;
const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || '');
export const SEARCH_KEY = isMac ? '⌘K' : 'Ctrl+K';

/** Open the search from anywhere (e.g. a button): window.dispatchEvent(new Event('bp:search')) */
export const openSearch = () => window.dispatchEvent(new Event('bp:search'));

/**
 * Ctrl+K (⌘K on a Mac) from any page: find a page, product, customer, supplier or invoice and jump there.
 * ↑ ↓ to move, Enter to open, Esc to close. Only shows what the signed-in role may open.
 */
export default function CommandPalette() {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [hi, setHi] = useState(0);
  const [found, setFound] = useState({ q: '', products: [], customers: [], suppliers: [], sales: [] });
  const [busy, setBusy] = useState(false);
  const nav = useNavigate();
  const user = useSelector((s) => s.auth.user);
  const role = user?.role;
  const inputRef = useRef(null), listRef = useRef(null);
  const manager = can(user, 'products'); // product rows open the product (else they go to the cart)
  const seeSuppliers = can(user, 'suppliers') || can(user, 'purchase');

  useEffect(() => {
    const onKey = (e) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k') { e.preventDefault(); setOpen((o) => !o); }
    };
    const onOpen = () => setOpen(true);
    window.addEventListener('keydown', onKey); window.addEventListener('bp:search', onOpen);
    return () => { window.removeEventListener('keydown', onKey); window.removeEventListener('bp:search', onOpen); };
  }, []);
  useEffect(() => { if (open) { setQ(''); setHi(0); setTimeout(() => inputRef.current?.focus(), 0); } }, [open]);

  // Server search (debounced): products, customers, suppliers, invoices
  useEffect(() => {
    const s = q.trim();
    if (!open || s.length < 2) { setFound({ q: '', products: [], customers: [], suppliers: [], sales: [] }); setBusy(false); return undefined; }
    let live = true;
    setBusy(true);
    const t = setTimeout(async () => {
      const get = (url, params) => api.get(url, { params }).then((r) => r.data?.data || r.data || []).catch(() => []);
      const [products, customers, suppliers, sales] = await Promise.all([
        get('/products', { q: s, limit: 20 }),
        get('/customers', { q: s, limit: LIMIT }),
        seeSuppliers ? get('/suppliers', { q: s, limit: LIMIT }) : [],
        get('/sales', { q: s, limit: LIMIT, sort: 'newest' }),
      ]);
      if (!live) return;
      // one row per product (the list comes per variant)
      // managers: one row per product (opens it); cashiers: one row per variant (adds it to the cart)
      const seen = new Map();
      for (const v of products) {
        const k = manager ? v.product_id : v.variant_id;
        if (!seen.has(k)) seen.set(k, { ...v, variants: 1 }); else seen.get(k).variants += 1;
      }
      setFound({ q: s, products: [...seen.values()].slice(0, LIMIT), customers: customers.filter((c) => !c.is_walk_in), suppliers, sales });
      setBusy(false);
    }, 220);
    return () => { live = false; clearTimeout(t); };
  }, [q, open, manager, seeSuppliers]);

  const items = useMemo(() => {
    const words = norm(q).trim().split(/\s+/).filter(Boolean);
    const hit = (text) => words.every((w) => norm(text).includes(w));
    const out = [];
    const pages = NAV.filter((n) => canSee(user, n) && (!words.length || hit(`${n.label} ${n.short || ''} ${n.group || ''}`)));
    pages.slice(0, words.length ? LIMIT : 9).forEach((n) => out.push({ section: 'Pages', key: `p${n.to}`, icon: n.icon, title: n.label, go: () => nav(n.to) }));
    if (found.q && found.q === q.trim()) {
      found.products.forEach((p) => out.push({
        section: 'Products', key: `pr${manager ? p.product_id : p.variant_id}`, icon: Package, title: manager ? p.name : [p.name, p.size, p.color].filter(Boolean).join(' · '),
        sub: [p.sku, p.brand, manager && p.variants > 1 ? `${p.variants} variants` : null, !manager ? `Stock ${Number(p.stock_qty) || 0}` : null].filter(Boolean).join(' · '),
        right: p.retail_price != null ? tk(p.retail_price) : '',
        go: () => (manager ? nav(`/products?q=${encodeURIComponent(p.name)}&edit=${p.product_id}`) : nav('/pos', { state: { addProduct: p } })),
      }));
      found.customers.forEach((c) => out.push({ section: 'Customers', key: `c${c.id}`, icon: Users, title: c.name, sub: c.phone || '', right: Number(c.balance || 0) > 0 ? `Due ${tk(c.balance)}` : '', go: () => nav(`/customers?q=${encodeURIComponent(c.phone || c.name)}&ledger=${c.id}`) }));
      found.suppliers.forEach((c) => out.push({ section: 'Suppliers', key: `s${c.id}`, icon: Truck, title: c.name, sub: c.phone || c.company || '', go: () => nav(`/suppliers?q=${encodeURIComponent(c.phone || c.name)}&ledger=${c.id}`) }));
      found.sales.forEach((s) => out.push({ section: 'Invoices', key: `i${s.id}`, icon: Receipt, title: s.invoice_no, sub: `${s.customer_name || 'Cash'} · ${fmtDate(s.sale_date)}`, right: tk(s.grand_total), go: () => nav(`/sales?q=${encodeURIComponent(s.invoice_no)}&open=${s.id}`) }));
    }
    return out;
  }, [q, found, role, manager, nav]);

  useEffect(() => { setHi(0); }, [q, found]);
  useEffect(() => { listRef.current?.querySelector('[data-hi="1"]')?.scrollIntoView({ block: 'nearest' }); }, [hi]);
  if (!open) return null;

  const pick = (it) => { setOpen(false); it.go(); };
  const onKey = (e) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setOpen(false); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); setHi((h) => Math.min(items.length - 1, h + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setHi((h) => Math.max(0, h - 1)); }
    else if (e.key === 'Enter' && items[hi]) { e.preventDefault(); pick(items[hi]); }
  };
  let last = null;
  return createPortal(
    <div className="bp-modal fixed inset-0 z-[85] flex items-start justify-center bg-slate-900/50 p-3 pt-[12vh] backdrop-blur-sm" onMouseDown={(e) => e.target === e.currentTarget && setOpen(false)}>
      <div role="dialog" aria-modal="true" aria-label="Search" className="w-full max-w-xl overflow-hidden rounded-2xl bg-white shadow-2xl dark:bg-slate-900" style={{ animation: 'bpPop .14s ease-out' }} onKeyDown={onKey}>
        <div className="flex items-center gap-3 border-b border-slate-100 px-4 dark:border-slate-800">
          {busy ? <Loader2 className="h-5 w-5 shrink-0 animate-spin text-ocean-500" /> : <Search className="h-5 w-5 shrink-0 text-slate-400" />}
          <input ref={inputRef} value={q} onChange={(e) => setQ(e.target.value)} className="h-14 min-w-0 flex-1 bg-transparent text-[15px] outline-none placeholder:text-slate-400"
            placeholder="Search pages, products, customers, invoices…" aria-label="Search" autoComplete="off" />
          <kbd className="rounded-md border border-slate-200 px-1.5 py-0.5 text-[11px] font-semibold text-slate-400 dark:border-slate-700">Esc</kbd>
        </div>
        <div ref={listRef} className="max-h-[60vh] overflow-y-auto p-2">
          {!items.length && <p className="px-3 py-8 text-center text-sm text-slate-500">{busy ? 'Searching…' : q.trim().length < 2 ? 'Type to search' : `Nothing found for “${q.trim()}”`}</p>}
          {items.map((it, i) => {
            const head = it.section !== last; last = it.section;
            const Icon = it.icon;
            return (
              <div key={it.key}>
                {head && <p className="px-3 pb-1 pt-2.5 text-[11px] font-bold uppercase tracking-wide text-slate-400">{it.section}</p>}
                <button type="button" data-hi={i === hi ? '1' : '0'} onMouseMove={() => setHi(i)} onClick={() => pick(it)}
                  className={cls('flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left', i === hi ? 'bg-ocean-50 dark:bg-slate-800' : '')}>
                  <span className={cls('flex h-8 w-8 shrink-0 items-center justify-center rounded-lg', i === hi ? 'bg-ocean-600 text-white' : 'bg-slate-100 text-slate-500 dark:bg-slate-800')}>{Icon && <Icon className="h-4 w-4" />}</span>
                  <span className="min-w-0 flex-1"><span className="block truncate text-sm font-semibold text-slate-800 dark:text-slate-100">{it.title}</span>{it.sub && <span className="block truncate text-xs text-slate-500">{it.sub}</span>}</span>
                  {it.right && <span className="shrink-0 text-sm font-semibold text-slate-600 dark:text-slate-300">{it.right}</span>}
                  {i === hi && <CornerDownLeft className="h-4 w-4 shrink-0 text-ocean-500" />}
                </button>
              </div>
            );
          })}
        </div>
        <div className="flex items-center gap-4 border-t border-slate-100 px-4 py-2 text-[11px] text-slate-400 dark:border-slate-800">
          <span>↑ ↓ move</span><span>Enter open</span><span>Esc close</span><span className="ml-auto">{SEARCH_KEY} from any page</span>
        </div>
      </div>
    </div>, document.body);
}
