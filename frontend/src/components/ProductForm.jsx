import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Plus, Star, Wand2, Settings2, ScanBarcode, Camera, Package, Wrench, Gift, AlertTriangle, CheckCircle2, Printer, Copy,
  Info, Layers, Tags, Sparkles, Boxes, Hash, Truck, Building2, CalendarClock, Keyboard, X, Pencil,
} from 'lucide-react';
import toast from 'react-hot-toast';
import api, { fileUrl } from '../api/client';
import useCatalog from '../hooks/useCatalog';
import { Modal, Spinner, useDebounced } from './ui';
import { blobName } from '../utils/image';
import { cls, tk, num, variantLabel, fmtDate } from '../utils/format';
import Select from './ui/Select';
import { promptDialog, confirmDialog } from './ui/Dialogs';
import SuggestInput from './ui/SuggestInput';
import { DateInput } from './ui/DateInput';
import CameraScanner, { cameraScanSupported } from './ui/CameraScanner';
import { ProductPicker, PartyPicker } from './Pickers';
import SheetGrid from './product/SheetGrid';
import Gallery, { galleryItem } from './product/Gallery';
import useProductSettings from '../hooks/useProductSettings';

let vk = 0;
const newVariant = (x = {}) => ({ _k: ++vk, size: '', color: '', sku: '', barcode: '', purchase_price: '', retail_price: '', wholesale_price: '', opening_stock: '', low_stock_alert: 3, reorder_qty: '', expiry_date: '', batch_no: '', serials: '', ...x });
const blankProduct = () => ({
  name: '', kind: 'standard', main_id: '', sub_id: '', brand_id: '', description: '', unit: 'pcs', is_favorite: false,
  track_serial: false, warranty_months: '', pack_on: false, pack_name: 'Box', pack_qty: '', pack_barcode: '', pack_price: '', custom: {}, supplier: null,
});
const split = (s) => String(s || '').split(',').map((x) => x.trim()).filter(Boolean);
const serialList = (s) => [...new Set(String(s || '').split(/[\n,]+/).map((x) => x.trim()).filter(Boolean))];
const KINDS = [
  { id: 'standard', icon: Package, title: 'Product', hint: 'Goods with stock' },
  { id: 'service', icon: Wrench, title: 'Service', hint: 'No stock · tailoring, repair, delivery' },
  { id: 'bundle', icon: Gift, title: 'Bundle / combo', hint: 'Sells several products together' },
];

/** Profit of one price row: amount and % of the selling price; red when the price is below cost. */
export function Profit({ cost, price, compact = false }) {
  const c = Number(cost) || 0;
  const p = price === '' || price === null || price === undefined ? null : Number(price);
  if (p === null || (!c && !p)) return <span className="text-[11px] text-slate-400">—</span>;
  const profit = p - c;
  const pct = p > 0 ? Math.round((profit / p) * 100) : 0;
  const loss = profit < 0;
  return (
    <span className={cls('inline-flex items-center gap-1 whitespace-nowrap rounded-lg px-2 py-1 text-xs font-bold', loss ? 'bg-rose-100 text-rose-700 dark:bg-rose-900/40 dark:text-rose-300' : 'bg-emerald-50 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300')}
      title={loss ? 'Selling price is below cost' : 'Profit on each piece'}>
      {loss && <AlertTriangle className="h-3 w-3" />}{loss ? 'Loss' : compact ? '' : 'Profit'} {tk(Math.abs(profit))} · {Math.abs(pct)}%
    </span>
  );
}

/**
 * Create / edit a product in four parts (left: steps; right: how it will look on the POS):
 *  1 Basic info — scan a barcode to start, name (warns about similar names), kind (product / service / bundle), category, brand, unit
 *  2 Variants — single item or Size × Colour (names from Product Setup); generator; SKU / barcode; bundle contents
 *  3 Price & stock — a small spreadsheet with "apply to all", Excel paste and live profit; serials / batches
 *  4 More — photos, pack (Box = 12 pcs), serial + warranty, custom fields, supplier, branch stock & history
 * Enter moves to the next box, Ctrl+S saves. With `doneStep`, saving shows "Print labels / add another / copy".
 */
export default function ProductForm({ open, onClose, onSaved, editId = null, doneStep = false }) {
  const c = useCatalog(open);
  const ps = useProductSettings();
  const navigate = useNavigate();
  const [id, setId] = useState(editId);
  const [multi, setMulti] = useState(true);
  const [multiTouched, setMultiTouched] = useState(false);
  const [f, setF] = useState(blankProduct);
  const [variants, setVariants] = useState([newVariant()]);
  const [bundle, setBundle] = useState([]);
  const [photos, setPhotos] = useState([]);
  const [legacyGone, setLegacyGone] = useState(false);
  const [insights, setInsights] = useState(null);
  const [busy, setBusy] = useState(false);
  const [gen, setGen] = useState({ sizes: '', colors: '', set: '' });
  const [scan, setScan] = useState({ code: '', found: null, camera: null });
  const [similar, setSimilar] = useState([]);
  const [saved, setSaved] = useState(null);
  const [step, setStep] = useState('basic');
  const [loading, setLoading] = useState(false);
  const bodyRef = useRef(null);
  const sec = { basic: useRef(null), variants: useRef(null), price: useRef(null), more: useRef(null) };

  // ---------- load ----------
  const load = async (pid) => {
    setLoading(true);
    try {
      const { data } = await api.get(`/products/${pid}`);
      setF({
        name: data.name, kind: data.kind || 'standard', main_id: data.category_id || '', sub_id: '', brand_id: data.brand_id || '', description: data.description || '',
        unit: data.unit || 'pcs', is_favorite: !!data.is_favorite, _category_id: data.category_id,
        track_serial: !!data.track_serial, warranty_months: data.warranty_months || '', pack_on: !!data.pack_qty, pack_name: data.pack_name || 'Box',
        pack_qty: data.pack_qty ?? '', pack_barcode: data.pack_barcode || '', pack_price: data.pack_price ?? '', custom: data.custom || {},
        supplier: data.supplier_id ? { id: data.supplier_id, name: data.supplier_name } : null, _image: data.image_path,
      });
      setVariants(data.variants.map((v) => newVariant({ ...v, retail_price: v.retail_price ?? '', wholesale_price: v.wholesale_price ?? '', reorder_qty: v.reorder_qty ?? '', expiry_date: v.expiry_date ? String(v.expiry_date).slice(0, 10) : '', batch_no: v.batch_no || '' })));
      setBundle((data.bundle || []).map((b) => ({ ...b, label: variantLabel(b) })));
      setPhotos(data.images?.length ? data.images.map((im) => galleryItem({ id: im.id, path: im.path, url: fileUrl(im.path), color: im.color || '' }))
        : data.image_path ? [galleryItem({ legacy: true, path: data.image_path, url: fileUrl(data.image_path), color: '' })] : []);
      setMulti(data.variants.length > 1 || data.variants.some((v) => v.size || v.color));
      setMultiTouched(true);
      api.get(`/products/${pid}/insights`).then((r) => setInsights(r.data)).catch(() => setInsights(null));
    } catch (e) { toast.error(e.message); } finally { setLoading(false); }
  };
  const reset = () => {
    setF(blankProduct()); setVariants([newVariant()]); setBundle([]); setPhotos([]); setInsights(null);
    setMultiTouched(false); setScan({ code: '', found: null, camera: null }); setSimilar([]);
  };
  useEffect(() => {
    if (!open) return;
    setId(editId); setSaved(null); setLegacyGone(false); setStep('basic');
    setGen({ sizes: '', colors: '', set: '' });
    if (editId) load(editId); else reset();
  }, [open, editId]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!open || id || multiTouched || c.loading) return;
    setMulti(c.sizes.length > 0 || c.colors.length > 0 || c.variations.length > 0);
  }, [open, id, multiTouched, c.loading, c.sizes.length, c.colors.length, c.variations.length]);

  useEffect(() => {
    if (!f._category_id || !c.categories.length) return;
    const cat = c.categoryById[f._category_id];
    setF((x) => ({ ...x, _category_id: undefined, main_id: cat?.parent_id || x.main_id, sub_id: cat?.parent_id ? cat.id : '' }));
  }, [f._category_id, c.categories, c.categoryById]);

  // Similar names already in the shop (typo-duplicates like "Cotton Shirt" / "cotton  shirt")
  const dName = useDebounced(f.name, 400);
  useEffect(() => {
    if (!open || String(dName).trim().length < 3) { setSimilar([]); return; }
    api.get('/products/similar', { params: { name: dName, except: id || undefined } }).then((r) => setSimilar(r.data)).catch(() => {});
  }, [dName, open, id]);

  // ---------- steps: highlight the part on screen ----------
  useEffect(() => {
    if (!open || saved) return undefined;
    const io = new IntersectionObserver((es) => {
      const vis = es.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0];
      if (vis) setStep(vis.target.dataset.step);
    }, { rootMargin: '-15% 0px -60% 0px' });
    Object.values(sec).forEach((r) => r.current && io.observe(r.current));
    return () => io.disconnect();
  }, [open, saved, loading, f.kind]); // eslint-disable-line react-hooks/exhaustive-deps
  const goto = (k) => sec[k].current?.scrollIntoView({ behavior: 'smooth', block: 'start' });

  // ---------- keyboard: Enter → next box, Ctrl+S → save ----------
  const saveRef = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); if (!saved) saveRef.current?.(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, saved]);
  const onFormKey = (e) => {
    if (e.key !== 'Enter' || e.defaultPrevented || e.shiftKey || e.ctrlKey || e.metaKey) return;
    const t = e.target;
    if (t.tagName !== 'INPUT' || ['checkbox', 'radio', 'file', 'button'].includes(t.type) || t.dataset.enter === 'own') return;
    e.preventDefault();
    const all = [...bodyRef.current.querySelectorAll('input:not([type=hidden]):not([type=file]):not([type=checkbox]):not([disabled]):not([readonly]), textarea:not([disabled])')]
      .filter((x) => x.offsetParent !== null);
    const next = all[all.indexOf(t) + 1];
    if (next) { next.focus(); next.select?.(); }
  };

  // ---------- barcode to start ----------
  const startScan = async (code) => {
    const v = String(code || '').trim();
    if (!v) return;
    try {
      const { data } = await api.get(`/products/lookup/${encodeURIComponent(v)}`);
      setScan({ code: v, found: data, camera: null });
    } catch {
      setScan({ code: v, found: null, camera: null });
      setVariants((vs) => vs.map((x, i) => (i === 0 ? { ...x, barcode: v } : x)));
      toast.success('New barcode — fill in the details');
      setTimeout(() => document.getElementById('pf-name')?.focus(), 50);
    }
  };

  // ---------- variants ----------
  const setV = (i, k, v) => setVariants((vs) => vs.map((x, j) => (j === i ? { ...x, [k]: v } : x)));
  const NUM_KEYS = ['purchase_price', 'retail_price', 'wholesale_price', 'opening_stock', 'low_stock_alert', 'reorder_qty'];
  /** Cells pasted from Excel: fill right and down; in the variant list extra lines become new variants. */
  const pasteInto = (i, keys, matrix, grow = true) => {
    let added = 0;
    setVariants((vs) => {
      const next = [...vs];
      matrix.forEach((row, r) => {
        const at = i + r;
        if (!next[at]) { if (!grow || !multi) return; next[at] = newVariant(); added += 1; }
        const upd = { ...next[at] };
        row.forEach((cell, ci) => { const k = keys[ci]; if (k) upd[k] = NUM_KEYS.includes(k) ? cell.replace(/[৳,\s]/g, '') : cell; });
        next[at] = upd;
      });
      return next;
    });
    toast.success(`Pasted ${matrix.length} row${matrix.length === 1 ? '' : 's'}${added ? ` (${added} new)` : ''}`);
  };
  const switchMulti = (on) => {
    setMultiTouched(true);
    setMulti(on);
    if (!on) setVariants((vs) => [{ ...(vs[0] || newVariant()), size: '', color: '' }, ...vs.slice(1).filter((v) => v.id)].slice(0, Math.max(1, vs.filter((v) => v.id).length)));
  };
  const toggleGen = (key, v) => {
    const list = split(gen[key]);
    const has = list.some((x) => x.toLowerCase() === v.toLowerCase());
    setGen({ ...gen, [key]: (has ? list.filter((x) => x.toLowerCase() !== v.toLowerCase()) : [...list, v]).join(', ') });
  };
  const generate = () => {
    const sizes = split(gen.sizes);
    const colors = split(gen.colors);
    if (!sizes.length && !colors.length) return toast.error(`Choose ${ps.l1s.toLowerCase()} and/or ${ps.l2s.toLowerCase()} first`);
    const base = variants[0] || newVariant();
    const existing = new Set(variants.map((v) => `${(v.size || '').toLowerCase()}|${(v.color || '').toLowerCase()}`));
    const combos = [];
    for (const s of sizes.length ? sizes : ['']) {
      for (const col of colors.length ? colors : ['']) {
        if (!existing.has(`${s.toLowerCase()}|${col.toLowerCase()}`)) {
          combos.push(newVariant({ purchase_price: base.purchase_price, retail_price: base.retail_price, wholesale_price: base.wholesale_price, low_stock_alert: base.low_stock_alert, reorder_qty: base.reorder_qty, size: s, color: col }));
        }
      }
    }
    if (!combos.length) return toast('These variants are already in the list');
    setVariants([...variants.filter((v) => v.id || v.size || v.color || v.sku || v.purchase_price), ...combos]);
    toast.success(`${combos.length} variant${combos.length === 1 ? '' : 's'} added`);
  };

  const quickCreate = async (kind) => {
    const label = { main: 'category', sub: 'sub category', brand: 'brand' }[kind];
    if (kind === 'sub' && !f.main_id) return toast.error('Choose a category first');
    const name = await promptDialog({ title: `New ${label}`, label: `${label[0].toUpperCase()}${label.slice(1)} name`, confirmText: 'Add' });
    if (!name) return;
    try {
      if (kind === 'brand') {
        const { data } = await api.post('/brands', { name });
        c.reloadBrands();
        setF((x) => ({ ...x, brand_id: data.id }));
      } else {
        const { data } = await api.post('/categories', { name, parent_id: kind === 'sub' ? f.main_id : null });
        c.reloadCategories();
        setF((x) => (kind === 'sub' ? { ...x, sub_id: data.id } : { ...x, main_id: data.id, sub_id: '' }));
      }
    } catch (e) { toast.error(e.message); }
  };

  const removePhoto = async (i) => {
    const p = photos[i];
    if (p.id) {
      if (!(await confirmDialog({ title: 'Remove this photo?', confirmText: 'Remove', danger: true }))) return;
      try { await api.delete(`/products/${id}/images/${p.id}`); } catch (e) { return toast.error(e.message); }
    }
    if (p.legacy) setLegacyGone(true);
    setPhotos((ps2) => ps2.filter((_, j) => j !== i));
  };

  // ---------- save ----------
  const kind = f.kind;
  const save = async () => {
    if (!f.name.trim()) { goto('basic'); return toast.error('Product name is required'); }
    if (kind === 'bundle' && !bundle.length) { goto('variants'); return toast.error('Add the products this bundle contains'); }
    if (f.pack_on && !(Number(f.pack_qty) > 1)) { goto('more'); return toast.error(`How many ${f.unit} are in one ${f.pack_name || 'pack'}?`); }
    setBusy(true);
    try {
      const fd = new FormData();
      const { main_id: mainId, sub_id: subId, _category_id: _u, _image: _i, supplier, pack_on: packOn, ...rest } = f;
      const vs = (kind === 'bundle' ? variants.slice(0, 1) : variants).map((v) => ({ ...v, serials: f.track_serial && !v.id ? serialList(v.serials) : undefined }));
      fd.append('data', JSON.stringify({
        ...rest, category_id: subId || mainId || null, brand_id: f.brand_id || null, supplier_id: supplier?.id || null,
        pack_qty: packOn ? f.pack_qty : null, warranty_months: Number(f.warranty_months) || 0,
        variants: vs, bundle: kind === 'bundle' ? bundle.map((b) => ({ variant_id: b.variant_id, qty: b.qty })) : undefined,
        remove_image: legacyGone && !photos.length,
      }));
      const { data } = id ? await api.put(`/products/${id}`, fd) : await api.post('/products', fd);
      const pid = id || data.id;
      // photos: upload the new ones, then save the order and colour tags
      const fresh = photos.filter((p) => p.blob);
      const ids = {};
      for (const p of fresh) {
        const up = new FormData();
        up.append('image', p.blob, blobName(p.blob, 'product'));
        if (p.color) up.append('color', p.color);
        const r = await api.post(`/products/${pid}/images`, up);
        ids[p.key] = r.data.id;
      }
      if (photos.length && (fresh.length || photos.some((p) => p.id))) {
        const server = (await api.get(`/products/${pid}`)).data.images || [];
        const order = photos.map((p) => p.id || ids[p.key] || (p.legacy && server.find((s) => s.path === p.path)?.id)).filter(Boolean);
        const colors = Object.fromEntries(photos.map((p) => [p.id || ids[p.key] || (p.legacy && server.find((s) => s.path === p.path)?.id), p.color || null]).filter(([k]) => k));
        if (order.length) await api.put(`/products/${pid}/images`, { order, colors });
      }
      toast.success(id ? 'Product updated' : 'Product created');
      onSaved?.({ ...data, id: pid });
      if (doneStep) setSaved({ id: pid, name: f.name, isNew: !id });
      else onClose();
    } catch (e) { toast.error(e.message); } finally { setBusy(false); }
  };
  saveRef.current = save;

  const duplicate = async (pid) => {
    try {
      const { data } = await api.post(`/products/${pid}/duplicate`, {});
      toast.success(`Copied as "${data.name}"`);
      onSaved?.(data);
      setSaved(null); setId(data.id); setLegacyGone(false);
      load(data.id);
      setTimeout(() => { document.getElementById('pf-name')?.select(); }, 300);
    } catch (e) { toast.error(e.message); }
  };

  // ---------- derived ----------
  const subs = c.subsOf(f.main_id);
  const units = c.units.some((u) => (u.value || u.name) === f.unit) || !f.unit ? c.units : [...c.units, { id: 'cur', name: f.unit, value: f.unit }];
  const isNew = !id;
  const bundleCost = bundle.reduce((t, b) => t + Number(b.purchase_price || 0) * Number(b.qty || 0), 0);
  const bundleRetail = bundle.reduce((t, b) => t + Number(b.retail_price || 0) * Number(b.qty || 0), 0);
  const costOf = (v) => (kind === 'bundle' ? bundleCost : v.purchase_price);
  const usedColors = [...new Set(variants.map((v) => v.color).filter(Boolean))];
  const genSizes = split(gen.sizes).map((x) => x.toLowerCase());
  const genColors = split(gen.colors).map((x) => x.toLowerCase());
  const customKeys = [...new Set([...ps.customFields, ...Object.keys(f.custom || {})])];
  const steps = [
    { k: 'basic', icon: Info, t: 'Basic info' },
    { k: 'variants', icon: kind === 'bundle' ? Gift : Layers, t: kind === 'bundle' ? 'Bundle contents' : multi ? 'Variants' : 'SKU & barcode' },
    { k: 'price', icon: Tags, t: kind === 'standard' ? 'Price & stock' : 'Price' },
    { k: 'more', icon: Sparkles, t: 'Photos & more' },
  ];

  // Variant identity columns (step 2)
  const idCols = [
    ...(multi && kind === 'standard' ? [
      { key: 'size', label: ps.l1, width: '1fr', kind: 'custom', render: (v, i) => <SuggestInput className="input-sm" options={c.sizes.map((x) => x.name)} value={v.size || ''} onChange={(e) => setV(i, 'size', e.target.value)} onPaste={(e) => onCellPaste(e, i, ['size', 'color', 'sku', 'barcode'])} /> },
      { key: 'color', label: ps.l2, width: '1.2fr', kind: 'custom', render: (v, i) => (
        <div className="relative">
          {c.colorHex(v.color) && <span className="pointer-events-none absolute left-2 top-1/2 z-[1] h-3 w-3 -translate-y-1/2 rounded-full border border-black/10" style={{ background: c.colorHex(v.color) }} />}
          <SuggestInput className={cls('input-sm w-full', c.colorHex(v.color) && 'pl-7')} options={c.colors.map((x) => ({ value: x.name, color: c.colorHex(x.name) }))} value={v.color || ''} onChange={(e) => setV(i, 'color', e.target.value)} onPaste={(e) => onCellPaste(e, i, ['color', 'sku', 'barcode'])} />
        </div>) },
    ] : []),
    { key: 'sku', label: 'SKU', width: '1.2fr', kind: 'text', placeholder: 'auto', apply: false },
    { key: 'barcode', label: 'Barcode', width: '1.4fr', kind: 'custom', render: (v, i) => (
      <div className="relative">
        <input className="input-sm pr-8" placeholder="= SKU" value={v.barcode || ''} onChange={(e) => setV(i, 'barcode', e.target.value)} onPaste={(e) => onCellPaste(e, i, ['barcode'])} aria-label="Barcode" />
        <button type="button" className="absolute right-1 top-1/2 -translate-y-1/2 rounded-md p-1 text-slate-400 hover:text-ocean-600" title="Scan with camera" onClick={() => setScan((s) => ({ ...s, camera: { row: i } }))}><Camera className="h-3.5 w-3.5" /></button>
      </div>) },
  ];
  // Price & stock columns (step 3)
  const priceCols = [
    ...(kind === 'bundle' ? [] : [{ key: 'purchase_price', label: 'Cost', width: '.9fr', kind: 'num' }]),
    { key: 'retail_price', label: 'Selling price', width: '.95fr', kind: 'num' },
    { key: 'wholesale_price', label: 'Wholesale', width: '.9fr', kind: 'num' },
    ...(kind === 'standard' && isNew && !f.track_serial ? [{ key: 'opening_stock', label: 'Stock now', width: '.8fr', kind: 'num' }] : []),
    ...(kind === 'standard' ? [{ key: 'low_stock_alert', label: 'Alert ≤', width: '.65fr', kind: 'num' }, { key: 'reorder_qty', label: 'Re-order', width: '.75fr', kind: 'num', placeholder: 'auto' }] : []),
    ...(kind === 'standard' && ps.trackExpiry ? [
      { key: 'expiry_date', label: 'Expiry', width: '1.25fr', kind: 'custom', render: (v, i) => <DateInput className="input-sm w-full" placeholder="No expiry" value={v.expiry_date || ''} onChange={(e) => setV(i, 'expiry_date', e.target.value)} aria-label="Expiry date" /> },
      { key: 'batch_no', label: 'Batch', width: '.8fr', kind: 'text', placeholder: '—', apply: false },
    ] : []),
  ];
  function onCellPaste(e, i, keys) {
    const t = e.clipboardData?.getData('text') || '';
    if (!/[\t\n]/.test(t.replace(/\n+$/, ''))) return;
    e.preventDefault();
    pasteInto(i, keys, t.replace(/\r/g, '').replace(/\n+$/, '').split('\n').map((r) => r.split('\t').map((x) => x.trim())));
  }
  const vName = (v) => variantLabel(v) || (kind === 'bundle' ? 'Bundle' : f.name || 'This product');
  const preview = variants[0] || {};
  const prices = variants.map((v) => Number(v.retail_price)).filter((x) => x > 0);
  const priceText = !prices.length ? 'No price' : Math.min(...prices) === Math.max(...prices) ? tk(prices[0]) : `${tk(Math.min(...prices))} – ${tk(Math.max(...prices))}`;
  const stockPreview = kind === 'service' ? null : kind === 'bundle'
    ? (bundle.length ? Math.min(...bundle.map((b) => Math.floor(Number(b.stock_qty || 0) / Number(b.qty || 1)))) : 0)
    : isNew ? (f.track_serial ? variants.reduce((t, v) => t + serialList(v.serials).length, 0) : variants.reduce((t, v) => t + (Number(v.opening_stock) || 0), 0))
      : variants.reduce((t, v) => t + (Number(v.stock_here ?? v.stock_qty) || 0), 0);
  const branchName = (bid) => insights?.branches?.find((b) => Number(b.id) === Number(bid))?.name || `Branch ${bid}`;

  // ---------- saved: next actions ----------
  if (open && saved) {
    return (
      <Modal open={open} onClose={onClose} title={saved.isNew ? 'Product created' : 'Product updated'} size="md">
        <div className="py-2 text-center">
          <span className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-full bg-emerald-100 text-emerald-600 dark:bg-emerald-900/40"><CheckCircle2 className="h-8 w-8" /></span>
          <p className="text-lg font-bold">{saved.name}</p>
          <p className="text-sm text-slate-500">Saved. What next?</p>
        </div>
        <div className="mt-4 grid gap-2 sm:grid-cols-2">
          {kind !== 'service' && <button type="button" className="btn-primary justify-center" onClick={() => { onClose(); navigate(`/barcode?product=${saved.id}&qty=${saved.isNew ? 'stock' : 'each'}`); }}><Printer className="h-4 w-4" /> Print labels</button>}
          <button type="button" className="btn-secondary justify-center" onClick={() => { setSaved(null); setId(null); setLegacyGone(false); reset(); setTimeout(() => document.getElementById('pf-scan')?.focus(), 100); }}><Plus className="h-4 w-4" /> Add another</button>
          <button type="button" className="btn-secondary justify-center" onClick={() => duplicate(saved.id)}><Copy className="h-4 w-4" /> Copy as new product</button>
          <button type="button" className="btn-secondary justify-center" onClick={() => { setSaved(null); setId(saved.id); load(saved.id); }}><Pencil className="h-4 w-4" /> Keep editing</button>
        </div>
        <button type="button" className="btn-ghost mt-3 w-full justify-center" onClick={onClose}>Done</button>
      </Modal>
    );
  }

  return (
    <Modal open={open} onClose={onClose} title={id ? `Edit product${f.name ? ` · ${f.name}` : ''}` : 'New product'} size="2xl"
      footer={<>
        <Link to="/product-setup" onClick={onClose} className="mr-auto hidden items-center gap-1.5 self-center text-xs font-semibold text-slate-500 hover:text-ocean-600 sm:inline-flex"><Settings2 className="h-3.5 w-3.5" /> Product Setup</Link>
        <span className="mr-2 hidden items-center gap-1 self-center text-[11px] text-slate-400 lg:inline-flex"><Keyboard className="h-3.5 w-3.5" /> Enter = next box · Ctrl+S = save</span>
        {id && <button type="button" className="btn-secondary" onClick={() => duplicate(id)}><Copy className="h-4 w-4" /> Copy</button>}
        <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
        <button type="button" className="btn-primary" disabled={busy || loading} onClick={save}>{busy && <Spinner className="h-4 w-4 text-white" />} Save product</button>
      </>}>
      {loading ? <div className="flex justify-center py-20"><Spinner /></div> : (
        <div ref={bodyRef} onKeyDown={onFormKey} className="grid gap-5 lg:grid-cols-[170px_minmax(0,1fr)] xl:grid-cols-[170px_minmax(0,1fr)_250px]">
          {/* Steps */}
          <nav className="hidden lg:block">
            <div className="sticky top-0 space-y-1">
              {steps.map((s, i) => (
                <button type="button" key={s.k} onClick={() => goto(s.k)}
                  className={cls('flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-left text-sm font-semibold transition', step === s.k ? 'bg-ocean-50 text-ocean-700 dark:bg-ocean-900/40 dark:text-ocean-300' : 'text-slate-500 hover:bg-slate-50 dark:hover:bg-slate-800')}>
                  <span className={cls('flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11px]', step === s.k ? 'bg-ocean-600 text-white' : 'bg-slate-100 text-slate-500 dark:bg-slate-800')}>{i + 1}</span>
                  <span className="min-w-0 truncate">{s.t}</span>
                </button>
              ))}
            </div>
          </nav>

          <div className="min-w-0 space-y-7">
            {/* 1 · Basic info */}
            <section ref={sec.basic} data-step="basic" className="scroll-mt-2 space-y-4">
              <StepTitle n={1} icon={Info} title="Basic info" />
              {isNew && (
                <div className="rounded-xl border border-dashed border-slate-300 p-3 dark:border-slate-700">
                  <div className="flex gap-2">
                    <label className="flex h-10 min-w-0 flex-1 items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 focus-within:border-ocean-500 dark:border-slate-700 dark:bg-slate-900">
                      <ScanBarcode className="h-4 w-4 shrink-0 text-slate-400" />
                      <input id="pf-scan" data-enter="own" className="min-w-0 flex-1 bg-transparent text-sm outline-none" placeholder="Scan the product's barcode to start (optional)" value={scan.code}
                        onChange={(e) => setScan({ ...scan, code: e.target.value, found: null })} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); startScan(scan.code); } }} />
                    </label>
                    {cameraScanSupported() && <button type="button" className="btn-secondary shrink-0 px-3" onClick={() => setScan((s) => ({ ...s, camera: { start: true } }))} title="Scan with camera"><Camera className="h-4 w-4" /></button>}
                  </div>
                  {scan.found && (
                    <div className="mt-2 flex flex-wrap items-center gap-2 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:bg-amber-900/30 dark:text-amber-200">
                      <AlertTriangle className="h-4 w-4 shrink-0" />
                      <span className="min-w-0 flex-1">Already in the shop: <b>{scan.found.name}</b>{variantLabel(scan.found) && ` · ${variantLabel(scan.found)}`} · stock {num(scan.found.stock_qty)}</span>
                      <button type="button" className="btn-secondary btn-sm" onClick={() => { setId(scan.found.product_id); load(scan.found.product_id); }}><Pencil className="h-3.5 w-3.5" /> Open it</button>
                    </div>
                  )}
                </div>
              )}

              <div>
                <span className="label">Product name *</span>
                <input id="pf-name" className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="e.g. Cotton Casual Shirt" autoFocus={!isNew} />
                {similar.length > 0 && (
                  <div className="mt-1.5 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:bg-amber-900/30 dark:text-amber-200">
                    <p className="mb-1 flex items-center gap-1 font-semibold"><AlertTriangle className="h-3.5 w-3.5" /> Similar product{similar.length > 1 ? 's' : ''} already exist — is this a duplicate?</p>
                    <div className="flex flex-wrap gap-1.5">
                      {similar.map((s) => <button type="button" key={s.id} className="rounded-md bg-white px-2 py-0.5 font-medium hover:underline dark:bg-slate-900" onClick={() => { setId(s.id); load(s.id); }}>{s.name}{s.category ? ` · ${s.category}` : ''} ({s.variants})</button>)}
                    </div>
                  </div>
                )}
              </div>

              <div>
                <span className="label">Type</span>
                <div className="grid gap-2 sm:grid-cols-3">
                  {KINDS.map((k) => (
                    <button type="button" key={k.id} disabled={!isNew && f.kind !== k.id && insights?.purchases?.length > 0}
                      onClick={() => { setF({ ...f, kind: k.id, track_serial: k.id === 'standard' && f.track_serial, pack_on: k.id === 'standard' && f.pack_on }); if (k.id !== 'standard') setMulti(false); }}
                      className={cls('flex items-start gap-2.5 rounded-xl border p-3 text-left transition disabled:opacity-40', f.kind === k.id ? 'border-ocean-500 bg-ocean-50 ring-2 ring-ocean-100 dark:bg-ocean-950/40 dark:ring-ocean-900' : 'border-slate-200 hover:border-slate-300 dark:border-slate-700')}>
                      <k.icon className={cls('mt-0.5 h-5 w-5 shrink-0', f.kind === k.id ? 'text-ocean-600' : 'text-slate-400')} />
                      <span><span className="block text-sm font-semibold">{k.title}</span><span className="text-[11px] leading-tight text-slate-500">{k.hint}</span></span>
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-2 2xl:grid-cols-4">
                <PickWithAdd label="Category" value={f.main_id} onChange={(v) => setF({ ...f, main_id: v, sub_id: '' })} options={c.main} onAdd={() => quickCreate('main')} placeholder="Select category" none="No category" />
                <PickWithAdd label="Sub category" value={f.sub_id} onChange={(v) => setF({ ...f, sub_id: v })} options={subs} onAdd={() => quickCreate('sub')} disabled={!f.main_id} placeholder={f.main_id ? 'Select sub category' : 'Pick a category first'} none="No sub category" />
                <PickWithAdd label="Brand" value={f.brand_id} onChange={(v) => setF({ ...f, brand_id: v })} options={c.brands} onAdd={() => quickCreate('brand')} placeholder="No brand" none="No brand" />
                <div>
                  <span className="label">Unit</span>
                  <Select className="input" value={f.unit} onChange={(e) => setF({ ...f, unit: e.target.value })}>
                    {units.map((u) => <option key={u.id} value={u.value || u.name}>{u.name}{u.value && u.value !== u.name ? ` (${u.value})` : ''}</option>)}
                    {!units.length && <option value="pcs">Piece (pcs)</option>}
                  </Select>
                </div>
              </div>
              {['kg', 'g', 'gm', 'ltr', 'l', 'ml', 'm', 'meter', 'ft', 'yard', 'gaj'].includes(String(f.unit).toLowerCase()) && (
                <p className="-mt-2 text-[11px] text-slate-500">Sold by {f.unit}: the POS takes decimals (1.25 {f.unit}){ps.scale ? ' and reads weighing-scale labels' : ''}.</p>
              )}
              <label className="inline-flex cursor-pointer items-center gap-2 text-sm"><input type="checkbox" className="accent-ocean-600" checked={f.is_favorite} onChange={(e) => setF({ ...f, is_favorite: e.target.checked })} /><Star className="h-4 w-4 text-amber-400" /> Show in POS Favorites</label>
            </section>

            {/* 2 · Variants / bundle contents */}
            <section ref={sec.variants} data-step="variants" className="scroll-mt-2 space-y-3">
              <StepTitle n={2} icon={kind === 'bundle' ? Gift : Layers} title={steps[1].t}
                right={multi && kind === 'standard' && <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-600 dark:bg-slate-800 dark:text-slate-300">{variants.length}</span>} />
              {kind === 'standard' && (
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <span className="text-slate-500">This product</span>
                  <div className="inline-flex rounded-xl bg-slate-100 p-1 dark:bg-slate-800">
                    <button type="button" className={cls('rounded-lg px-3 py-1.5 text-xs font-semibold', !multi ? 'bg-white text-ocean-700 shadow-sm dark:bg-slate-900 dark:text-ocean-300' : 'text-slate-500')} onClick={() => switchMulti(false)}>is a single item</button>
                    <button type="button" className={cls('rounded-lg px-3 py-1.5 text-xs font-semibold', multi ? 'bg-white text-ocean-700 shadow-sm dark:bg-slate-900 dark:text-ocean-300' : 'text-slate-500')} onClick={() => switchMulti(true)}>comes in different {ps.l1s.toLowerCase()} / {ps.l2s.toLowerCase()}</button>
                  </div>
                </div>
              )}
              {multi && kind === 'standard' && (
                <div className="space-y-2.5 rounded-xl border border-dashed border-ocean-300 bg-ocean-50/50 p-3.5 dark:border-ocean-800 dark:bg-ocean-950/30">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="flex items-center gap-1.5 text-xs font-semibold text-ocean-700 dark:text-ocean-300"><Wand2 className="h-3.5 w-3.5" /> Generate variants ({ps.l1.toLowerCase()} × {ps.l2.toLowerCase()})</p>
                    {c.variations.length > 0 && (
                      <Select className="input-sm w-auto py-1 text-xs" value={gen.set} onChange={(e) => { const set = c.variations.find((v) => String(v.id) === String(e.target.value)); setGen({ ...gen, set: e.target.value, sizes: set ? set.value : gen.sizes }); }} aria-label="Variation set">
                        <option value="">Use a variation set…</option>
                        {c.variations.map((v) => <option key={v.id} value={v.id}>{v.name} ({v.value})</option>)}
                      </Select>
                    )}
                  </div>
                  {c.sizes.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="w-16 truncate text-[11px] font-semibold uppercase text-slate-500">{ps.l1}</span>
                      {c.sizes.map((s) => <button type="button" key={s.id} className={cls('chip py-0.5', genSizes.includes(s.name.toLowerCase()) && 'chip-active')} onClick={() => toggleGen('sizes', s.name)}>{s.name}</button>)}
                    </div>
                  )}
                  {c.colors.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="w-16 truncate text-[11px] font-semibold uppercase text-slate-500">{ps.l2}</span>
                      {c.colors.map((s) => (
                        <button type="button" key={s.id} className={cls('chip inline-flex items-center gap-1.5 py-0.5', genColors.includes(s.name.toLowerCase()) && 'chip-active')} onClick={() => toggleGen('colors', s.name)}>
                          {s.value && <span className="h-2.5 w-2.5 rounded-full border border-black/10" style={{ background: s.value }} />}{s.name}
                        </button>
                      ))}
                    </div>
                  )}
                  <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]">
                    <input className="input-sm" data-enter="own" placeholder={`${ps.l1s}: comma separated`} value={gen.sizes} onChange={(e) => setGen({ ...gen, sizes: e.target.value, set: '' })} />
                    <input className="input-sm" data-enter="own" placeholder={`${ps.l2s}: comma separated`} value={gen.colors} onChange={(e) => setGen({ ...gen, colors: e.target.value })} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); generate(); } }} />
                    <button type="button" className="btn-primary btn-sm px-4" onClick={generate}><Wand2 className="h-3.5 w-3.5" /> Generate</button>
                  </div>
                </div>
              )}
              {kind === 'bundle' && (
                <BundleEditor items={bundle} onChange={setBundle} cost={bundleCost} retail={bundleRetail} price={variants[0]?.retail_price} />
              )}
              <SheetGrid rows={kind === 'bundle' ? variants.slice(0, 1) : variants} cols={idCols} onChange={setV} onPaste={pasteInto} applyAll={false}
                canRemove={() => multi && kind === 'standard' && variants.length > 1} onRemove={(i) => setVariants(variants.filter((_, j) => j !== i))} />
              {multi && kind === 'standard' && <button type="button" className="btn-ghost btn-sm text-ocean-600" onClick={() => setVariants([...variants, newVariant({ purchase_price: variants.at(-1)?.purchase_price, retail_price: variants.at(-1)?.retail_price })])}><Plus className="h-3.5 w-3.5" /> Add variant</button>}
            </section>

            {/* 3 · Price & stock */}
            <section ref={sec.price} data-step="price" className="scroll-mt-2 space-y-3">
              <StepTitle n={3} icon={Tags} title={steps[2].t} />
              <SheetGrid rows={kind === 'bundle' ? variants.slice(0, 1) : variants} cols={priceCols} onChange={setV} onPaste={(i, k, m) => pasteInto(i, k, m, false)}
                rowHead={(multi || kind === 'bundle') ? (v) => <span className="flex items-center gap-1.5 truncate text-sm font-semibold">{c.colorHex(v.color) && <span className="h-3 w-3 shrink-0 rounded-full border border-black/10" style={{ background: c.colorHex(v.color) }} />}{vName(v)}</span> : null}
                rowTail={(v) => <div className="lg:text-right"><Profit cost={costOf(v)} price={v.retail_price} compact={multi} /></div>}
                rowBelow={kind === 'standard' && f.track_serial && isNew ? (v, i) => (
                  <div className="bg-slate-50 px-3 pb-3 dark:bg-slate-800/40">
                    <span className="mb-1 flex items-center justify-between text-[11px] font-semibold uppercase text-slate-500"><span>Serial / IMEI numbers in stock now{multi && ` · ${vName(v)}`}</span><span>{serialList(v.serials).length} pcs</span></span>
                    <textarea rows={2} className="input-sm font-mono text-xs" placeholder="One per line (scan them one after another)" value={v.serials} onChange={(e) => setV(i, 'serials', e.target.value)} />
                  </div>
                ) : null} />
              {kind === 'bundle' && bundleRetail > 0 && Number(variants[0]?.retail_price) > 0 && (
                <p className="text-xs text-slate-500">Bought separately: {tk(bundleRetail)} · customer saves <b className="text-emerald-600">{tk(Math.max(0, bundleRetail - Number(variants[0].retail_price)))}</b></p>
              )}
              {kind === 'standard' && ps.trackExpiry && <p className="text-[11px] text-slate-400"><CalendarClock className="mr-1 inline h-3.5 w-3.5" />Later lots with another expiry date come in through Purchase — each keeps its own batch, and the POS sells the earliest expiry first.</p>}
              {kind === 'standard' && !isNew && <p className="text-[11px] text-slate-400">Stock changes through Purchase, Stock Control or a sale — not here.</p>}
            </section>

            {/* 4 · More */}
            <section ref={sec.more} data-step="more" className="scroll-mt-2 space-y-5">
              <StepTitle n={4} icon={Sparkles} title="Photos & more" />
              <Gallery items={photos} onChange={setPhotos} colors={usedColors} onRemove={removePhoto} />

              {kind === 'standard' && (
                <div className="grid gap-3 md:grid-cols-2">
                  <Toggle icon={Boxes} title={`Sold in packs too (1 ${f.pack_name || 'Box'} = many ${f.unit})`} on={f.pack_on} onChange={(on) => setF({ ...f, pack_on: on })} disabled={multi && variants.length > 1} disabledHint="Packs work for single-item products">
                    <div className="grid grid-cols-2 gap-2">
                      <label><span className="label">Pack name</span><SuggestInput className="input-sm" options={['Box', 'Carton', 'Dozen', 'Packet', 'Tray', 'Case', 'Bundle']} value={f.pack_name} onChange={(e) => setF({ ...f, pack_name: e.target.value })} /></label>
                      <label><span className="label">{f.unit} in 1 {f.pack_name || 'pack'}</span><input type="number" min="2" className="input-sm no-spin" value={f.pack_qty} onChange={(e) => setF({ ...f, pack_qty: e.target.value })} placeholder="12" /></label>
                      <label><span className="label">Pack barcode</span><input className="input-sm" value={f.pack_barcode} onChange={(e) => setF({ ...f, pack_barcode: e.target.value })} placeholder="Scan the carton" /></label>
                      <label><span className="label">Pack price</span><input type="number" min="0" className="input-sm no-spin" value={f.pack_price} onChange={(e) => setF({ ...f, pack_price: e.target.value })} placeholder={Number(f.pack_qty) > 1 && preview.retail_price ? `${num(Number(f.pack_qty) * Number(preview.retail_price))}` : ''} /></label>
                    </div>
                    <p className="mt-1 text-[11px] text-slate-500">Scanning the pack barcode at the POS adds {Number(f.pack_qty) > 1 ? f.pack_qty : 'the'} {f.unit}{f.pack_price !== '' ? ` for ${tk(f.pack_price)}` : ''}. Stock is always counted in {f.unit}.</p>
                  </Toggle>
                  <Toggle icon={Hash} title="Serial / IMEI number for every piece" on={f.track_serial} onChange={(on) => setF({ ...f, track_serial: on })}>
                    <label><span className="label">Warranty (months)</span><input type="number" min="0" max="240" className="input-sm no-spin w-32" value={f.warranty_months} onChange={(e) => setF({ ...f, warranty_months: e.target.value })} placeholder="0 = none" /></label>
                    <p className="mt-1 text-[11px] text-slate-500">The POS asks for the serial when selling, the receipt prints it, and the warranty is checked by scanning it later.</p>
                  </Toggle>
                </div>
              )}
              {kind !== 'standard' && (
                <label className="block max-w-xs"><span className="label">Warranty (months)</span><input type="number" min="0" className="input no-spin" value={f.warranty_months} onChange={(e) => setF({ ...f, warranty_months: e.target.value })} placeholder="0 = none" disabled={kind === 'service'} /></label>
              )}

              {customKeys.length > 0 && (
                <div>
                  <span className="label">More details</span>
                  <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
                    {customKeys.map((k) => (
                      <label key={k} className="block"><span className="mb-1 block text-[11px] font-semibold text-slate-500">{k}</span>
                        <input className="input-sm" value={f.custom?.[k] || ''} onChange={(e) => setF({ ...f, custom: { ...f.custom, [k]: e.target.value } })} />
                      </label>
                    ))}
                  </div>
                </div>
              )}
              <p className="-mt-3 text-[11px] text-slate-400">{customKeys.length ? 'Fields' : 'Extra fields like Fabric, Origin or Model no'} are set in <Link to="/product-setup" onClick={onClose} className="text-ocean-600 hover:underline">Product Setup</Link>.</p>

              {kind === 'standard' && (
                <div className="grid gap-3 md:grid-cols-2">
                  <div>
                    <span className="label flex items-center gap-1"><Truck className="h-3.5 w-3.5" /> Usual supplier</span>
                    <PartyPicker type="supplier" value={f.supplier} onChange={(s) => setF({ ...f, supplier: s })} placeholder="Who supplies it (for re-order)" />
                    <p className="mt-1 text-[11px] text-slate-400">Low stock → a draft purchase order for this supplier (Purchase → Re-order suggestions → Make draft orders).</p>
                  </div>
                  <label><span className="label">Description</span><textarea rows={2} className="input" value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></label>
                </div>
              )}
              {kind !== 'standard' && <label className="block"><span className="label">Description</span><textarea rows={2} className="input" value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></label>}

              {insights && kind === 'standard' && <Insights data={insights} variants={variants} name={vName} branchName={branchName} />}
            </section>
          </div>

          {/* Live preview */}
          <aside className="hidden xl:block">
            <div className="sticky top-0 space-y-3">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">On the POS</p>
              <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm dark:border-slate-700 dark:bg-slate-900">
                <div className="relative aspect-square bg-slate-50 dark:bg-slate-800">
                  {photos[0] ? <img src={photos[0].url} alt="" className="h-full w-full object-contain" /> : <span className="flex h-full items-center justify-center text-3xl font-bold text-slate-300">{(f.name || '?').slice(0, 2).toUpperCase()}</span>}
                  {kind !== 'standard' && <span className="absolute left-2 top-2 rounded-md bg-violet-600 px-1.5 py-0.5 text-[10px] font-bold uppercase text-white">{kind}</span>}
                  {f.is_favorite && <Star className="absolute right-2 top-2 h-4 w-4 fill-amber-400 text-amber-400" />}
                </div>
                <div className="space-y-1 p-3">
                  <p className="line-clamp-2 text-sm font-semibold">{f.name || 'Product name'}</p>
                  <p className="text-[11px] text-slate-500">{[c.categoryById[f.sub_id || f.main_id]?.name, c.brands.find((b) => String(b.id) === String(f.brand_id))?.name].filter(Boolean).join(' · ') || '—'}</p>
                  <div className="flex items-end justify-between gap-2">
                    <span className="text-base font-bold text-ocean-700 dark:text-ocean-300">{priceText}</span>
                    {stockPreview !== null && <span className={cls('text-[11px] font-semibold', stockPreview > 0 ? 'text-emerald-600' : 'text-rose-500')}>{num(stockPreview)} {f.unit}</span>}
                  </div>
                  {multi && variants.length > 1 && <p className="text-[11px] text-slate-500">{variants.length} variants</p>}
                </div>
              </div>
              {(kind === 'bundle' ? Number(variants[0]?.retail_price) > 0 : prices.length > 0) && (
                <div className="rounded-xl border border-slate-200 p-3 dark:border-slate-700">
                  <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-400">Profit per piece</p>
                  <Profit cost={costOf(preview)} price={preview.retail_price} />
                  {variants.some((v) => v.retail_price !== '' && Number(v.retail_price) < Number(costOf(v))) && <p className="mt-1.5 text-[11px] font-semibold text-rose-600">Some prices are below cost.</p>}
                </div>
              )}
              {f.track_serial && <p className="flex items-center gap-1.5 text-[11px] text-slate-500"><Hash className="h-3.5 w-3.5" /> Serial per piece{Number(f.warranty_months) > 0 && ` · ${f.warranty_months} months warranty`}</p>}
              {f.pack_on && Number(f.pack_qty) > 1 && <p className="flex items-center gap-1.5 text-[11px] text-slate-500"><Boxes className="h-3.5 w-3.5" /> 1 {f.pack_name} = {f.pack_qty} {f.unit}</p>}
            </div>
          </aside>
        </div>
      )}
      <CameraScanner open={!!scan.camera} onClose={() => setScan((s) => ({ ...s, camera: null }))}
        onCode={(code) => { if (scan.camera?.start) { setScan((s) => ({ ...s, code })); startScan(code); } else setV(scan.camera.row, 'barcode', code); }} />
    </Modal>
  );
}

function StepTitle({ n, icon: Icon, title, right }) {
  return (
    <div className="flex items-center gap-2 border-b border-slate-100 pb-2 dark:border-slate-800">
      <span className="flex h-6 w-6 items-center justify-center rounded-full bg-ocean-600 text-[11px] font-bold text-white lg:hidden">{n}</span>
      <Icon className="hidden h-4 w-4 text-ocean-600 lg:block" />
      <h4 className="text-sm font-bold">{title}</h4>
      {right}
    </div>
  );
}

function Toggle({ icon: Icon, title, on, onChange, children, disabled, disabledHint }) {
  return (
    <div className={cls('rounded-xl border p-3', on ? 'border-ocean-300 bg-ocean-50/40 dark:border-ocean-800 dark:bg-ocean-950/20' : 'border-slate-200 dark:border-slate-700')}>
      <label className={cls('flex items-center gap-2 text-sm font-semibold', disabled ? 'cursor-not-allowed opacity-50' : 'cursor-pointer')} title={disabled ? disabledHint : undefined}>
        <input type="checkbox" className="accent-ocean-600" checked={on && !disabled} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
        <Icon className="h-4 w-4 text-slate-500" /> {title}
      </label>
      {disabled && <p className="ml-6 text-[11px] text-slate-400">{disabledHint}</p>}
      {on && !disabled && <div className="mt-3">{children}</div>}
    </div>
  );
}

/** What a bundle contains: pick products, set how many of each. */
function BundleEditor({ items, onChange, cost, retail }) {
  const add = (p) => {
    if (p.kind && p.kind !== 'standard') return toast.error('Only normal products can go in a bundle');
    if (p.track_serial) return toast.error('Products with serial numbers are sold on their own');
    onChange(items.some((x) => x.variant_id === p.variant_id) ? items.map((x) => (x.variant_id === p.variant_id ? { ...x, qty: Number(x.qty) + 1 } : x))
      : [...items, { variant_id: p.variant_id, name: p.name, label: variantLabel(p), qty: 1, purchase_price: p.purchase_price, retail_price: p.retail_price, stock_qty: p.stock_qty }]);
  };
  return (
    <div className="space-y-2 rounded-xl border border-violet-200 bg-violet-50/40 p-3 dark:border-violet-900 dark:bg-violet-950/20">
      <ProductPicker onPick={add} placeholder="Add a product to this bundle…" />
      {items.length === 0 ? <p className="py-2 text-center text-xs text-slate-500">No products yet. A bundle sells several products at one price and takes each one's stock.</p> : (
        <div className="divide-y divide-violet-100 rounded-lg bg-white dark:divide-slate-800 dark:bg-slate-900">
          {items.map((b, i) => (
            <div key={b.variant_id} className="flex items-center gap-3 px-3 py-2 text-sm">
              <span className="min-w-0 flex-1 truncate"><b>{b.name}</b>{b.label && <span className="text-slate-500"> · {b.label}</span>}<span className="block text-[11px] text-slate-400">{tk(b.retail_price)} · stock {num(b.stock_qty)}</span></span>
              <input type="number" min="1" step="any" className="input-sm no-spin w-20 text-right" value={b.qty} onChange={(e) => onChange(items.map((x, j) => (j === i ? { ...x, qty: e.target.value } : x)))} aria-label="How many" />
              <button type="button" className="rounded-md p-1 text-slate-400 hover:text-rose-500" onClick={() => onChange(items.filter((_, j) => j !== i))} aria-label="Remove"><X className="h-4 w-4" /></button>
            </div>
          ))}
        </div>
      )}
      {items.length > 0 && <p className="text-[11px] text-slate-500">Cost of the parts: <b>{tk(cost)}</b> · their prices add up to {tk(retail)}</p>}
    </div>
  );
}

/** Edit mode: stock in each branch, batches by expiry, serials, and who supplied it last at what price. */
function Insights({ data, variants, name, branchName }) {
  const multiBranch = data.branches.length > 1;
  const stockOf = (vid, bid) => Number(data.stock.find((s) => Number(s.variant_id) === Number(vid) && Number(s.branch_id) === Number(bid))?.qty || 0);
  const vById = Object.fromEntries(variants.filter((v) => v.id).map((v) => [v.id, v]));
  return (
    <div className="grid gap-3 lg:grid-cols-2">
      {multiBranch && (
        <div className="rounded-xl border border-slate-200 p-3 dark:border-slate-700">
          <p className="mb-2 flex items-center gap-1.5 text-xs font-bold"><Building2 className="h-3.5 w-3.5 text-slate-400" /> Stock in each branch</p>
          <div className="overflow-x-auto"><table className="w-full text-xs">
            <thead><tr className="text-left text-slate-500"><th className="py-1 pr-2 font-semibold">Variant</th>{data.branches.map((b) => <th key={b.id} className="py-1 pl-2 text-right font-semibold">{b.name}</th>)}</tr></thead>
            <tbody>{variants.filter((v) => v.id).map((v) => <tr key={v.id} className="border-t border-slate-100 dark:border-slate-800"><td className="py-1 pr-2">{name(v)}</td>{data.branches.map((b) => <td key={b.id} className={cls('py-1 pl-2 text-right', stockOf(v.id, b.id) <= 0 && 'text-rose-500')}>{num(stockOf(v.id, b.id))}</td>)}</tr>)}</tbody>
          </table></div>
        </div>
      )}
      <div className="rounded-xl border border-slate-200 p-3 dark:border-slate-700">
        <p className="mb-2 flex items-center gap-1.5 text-xs font-bold"><Truck className="h-3.5 w-3.5 text-slate-400" /> Last purchases</p>
        {!data.purchases.length ? <p className="text-xs text-slate-400">Not bought through Purchase yet.</p> : (
          <div className="space-y-1">{data.purchases.map((p, i) => (
            // eslint-disable-next-line react/no-array-index-key
            <div key={i} className="flex items-center justify-between gap-2 text-xs"><span className="min-w-0 truncate"><b>{p.supplier_name || '—'}</b> · {fmtDate(p.purchase_date)}{variants.length > 1 && vById[p.variant_id] ? ` · ${name(vById[p.variant_id])}` : ''}</span><span className="shrink-0 text-slate-500">{num(p.qty)} × {tk(p.unit_cost)}</span></div>
          ))}</div>
        )}
      </div>
      {data.batches.length > 0 && (
        <div className="rounded-xl border border-slate-200 p-3 dark:border-slate-700">
          <p className="mb-2 flex items-center gap-1.5 text-xs font-bold"><CalendarClock className="h-3.5 w-3.5 text-slate-400" /> Batches in stock (sold earliest expiry first)</p>
          <div className="space-y-1">{data.batches.map((b) => <div key={b.id} className="flex justify-between text-xs"><span>{b.batch_no || 'No batch no.'}{variants.length > 1 && vById[b.variant_id] ? ` · ${name(vById[b.variant_id])}` : ''}</span><span className="text-slate-500">{b.expiry_date ? fmtDate(b.expiry_date) : 'No expiry'} · {num(b.qty)}</span></div>)}</div>
        </div>
      )}
      {data.serials.length > 0 && (
        <div className="rounded-xl border border-slate-200 p-3 dark:border-slate-700">
          <p className="mb-2 flex items-center gap-1.5 text-xs font-bold"><Hash className="h-3.5 w-3.5 text-slate-400" /> Serial numbers</p>
          {data.serials.map((s) => <div key={s.variant_id} className="flex justify-between text-xs"><span>{vById[s.variant_id] ? name(vById[s.variant_id]) : '—'}</span><span className="text-slate-500">{s.in_stock} in stock · {s.sold} sold</span></div>)}
        </div>
      )}
    </div>
  );
}

function PickWithAdd({ label, value, onChange, options, onAdd, disabled, placeholder, none }) {
  const word = label.toLowerCase();
  return (
    <div className="min-w-0">
      <span className="label">{label}</span>
      <div className="flex gap-1.5">
        <Select className="input min-w-0" value={value} disabled={disabled} placeholder={placeholder} onChange={(e) => onChange(e.target.value)}>
          <option value="">{none}</option>
          {options.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
          {!options.length && <option value="__none" disabled>{`No ${word === 'sub category' ? 'sub categories' : word === 'category' ? 'categories' : `${word}s`} yet — tap + to add`}</option>}
        </Select>
        <button type="button" className="btn-secondary shrink-0 px-2.5" onClick={onAdd} disabled={disabled} aria-label={`New ${label.toLowerCase()}`}><Plus className="h-4 w-4" /></button>
      </div>
    </div>
  );
}
