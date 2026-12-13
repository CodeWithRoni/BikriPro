import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link, useNavigate } from 'react-router-dom';
import {
  Plus, Minus, Star, Settings2, ScanBarcode, Camera, Package, Wrench, Gift, AlertTriangle, CheckCircle2, Printer, Copy,
  Info, Layers, Tag, Boxes, Hash, Truck, Building2, CalendarClock, Keyboard, X, Pencil, ChevronDown, ChevronRight, Eye,
  Lightbulb, FileText, ShieldCheck, Check, Pill,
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
import { MEDICINE_FIELDS, DOSAGE_FORMS } from '../utils/shopPresets';

let vk = 0;
const newVariant = (x = {}) => ({ _k: ++vk, size: '', color: '', sku: '', barcode: '', purchase_price: '', retail_price: '', wholesale_price: '', opening_stock: '', low_stock_alert: 3, reorder_qty: '', expiry_date: '', batch_no: '', serials: '', ...x });
const blankProduct = () => ({
  name: '', kind: 'standard', main_id: '', sub_id: '', brand_id: '', description: '', unit: 'pcs', is_favorite: false,
  track_serial: false, warranty_months: '', pack_on: false, pack_name: 'Box', pack_qty: '', pack_barcode: '', pack_price: '', custom: {}, supplier: null,
});
const split = (s) => String(s || '').split(',').map((x) => x.trim()).filter(Boolean);
const serialList = (s) => [...new Set(String(s || '').split(/[\n,]+/).map((x) => x.trim()).filter(Boolean))];
const KINDS = [
  { id: 'standard', icon: Package, title: 'Item', hint: 'Goods with stock' },
  { id: 'service', icon: Wrench, title: 'Service', hint: 'No stock · tailoring, repair, delivery' },
  { id: 'bundle', icon: Gift, title: 'Combo', hint: 'Sells several products together at one price' },
];
/** Fields that every size / colour shares unless one is changed on its own row */
const SHARED = ['purchase_price', 'retail_price', 'wholesale_price', 'low_stock_alert', 'reorder_qty'];
const blankBase = () => ({ purchase_price: '', retail_price: '', wholesale_price: '', low_stock_alert: 3, reorder_qty: '' });
const same = (a, b) => String(a ?? '') === String(b ?? '');
const keyOf = (v) => `${String(v.size || '').toLowerCase()}|${String(v.color || '').toLowerCase()}`;
/** The value most rows have (to show as the shared value when an existing product is opened) */
const mostCommon = (list) => {
  const n = {}; list.forEach((x) => { n[x] = (n[x] || 0) + 1; });
  return Object.entries(n).sort((a, b) => b[1] - a[1])[0]?.[0] ?? '';
};
const MODE_KEY = 'bp.productForm.mode';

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
 * Create / edit a product on one easy screen (left: the form in cards; right: how it looks on the POS and what is
 * still needed). Only the name and the selling price are required.
 *  1 What — photos, name (warns about similar names), barcode (scan to start: opens it if it already exists), item /
 *    service / combo, category chips; in Full details also sub category, brand and unit
 *  2 Price & stock — buying price, selling price, live profit, stock now, low-stock alert, wholesale, re-order, expiry
 *  3 Sizes & colours — a switch; tap sizes and colours and every combination is made. Prices come from step 2 unless
 *    one row is changed (that row is marked). Excel paste works in the table. A combo shows its contents here instead.
 *  4 More options — supplier, description & extra fields, packs, serial / IMEI + warranty, POS favourite
 * Quick add hides what most products do not need. Enter moves to the next box, Ctrl+S saves.
 * With `doneStep`, saving shows "Print labels / add another / copy".
 */
export default function ProductForm({ open, onClose, onSaved, editId = null, doneStep = false }) {
  const c = useCatalog(open);
  const ps = useProductSettings();
  const navigate = useNavigate();
  const [id, setId] = useState(editId);
  const [multi, setMulti] = useState(false);
  const [f, setF] = useState(blankProduct);
  const [variants, setVariants] = useState([newVariant()]);
  const [base, setBaseState] = useState(blankBase);
  const [bundle, setBundle] = useState([]);
  const [photos, setPhotos] = useState([]);
  const [legacyGone, setLegacyGone] = useState(false);
  const [insights, setInsights] = useState(null);
  const [busy, setBusy] = useState(false);
  const [gen, setGen] = useState({ sizes: [], colors: [], set: '' });
  const [scan, setScan] = useState({ found: null, camera: null });
  const [similar, setSimilar] = useState([]);
  const [saved, setSaved] = useState(null);
  const [loading, setLoading] = useState(false);
  const [mode, setModeState] = useState(() => { try { return localStorage.getItem(MODE_KEY) || 'full'; } catch { return 'full'; } });
  const [allCats, setAllCats] = useState(false);
  const [openRow, setOpenRow] = useState({});
  const [showWholesale, setShowWholesale] = useState(false);
  const [renaming, setRenaming] = useState(null);
  const bodyRef = useRef(null);
  const nameRef = useRef(null);
  const full = mode === 'full' || !!id;
  const setMode = (m) => { setModeState(m); try { localStorage.setItem(MODE_KEY, m); } catch { /* private mode */ } };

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
      const vs = data.variants.map((v) => newVariant({ ...v, retail_price: v.retail_price ?? '', wholesale_price: v.wholesale_price ?? '', reorder_qty: v.reorder_qty ?? '', expiry_date: v.expiry_date ? String(v.expiry_date).slice(0, 10) : '', batch_no: v.batch_no || '' }));
      setVariants(vs);
      setBaseState(Object.fromEntries(SHARED.map((k) => [k, mostCommon(vs.map((v) => String(v[k] ?? '')))])));
      setShowWholesale(vs.some((v) => v.wholesale_price !== '' && v.wholesale_price !== null));
      setBundle((data.bundle || []).map((b) => ({ ...b, label: variantLabel(b) })));
      setPhotos(data.images?.length ? data.images.map((im) => galleryItem({ id: im.id, path: im.path, url: fileUrl(im.path), color: im.color || '' }))
        : data.image_path ? [galleryItem({ legacy: true, path: data.image_path, url: fileUrl(data.image_path), color: '' })] : []);
      const isMulti = data.variants.length > 1 || data.variants.some((v) => v.size || v.color);
      setMulti(isMulti);
      setGen({ sizes: [...new Set(vs.map((v) => v.size).filter(Boolean))], colors: [...new Set(vs.map((v) => v.color).filter(Boolean))], set: '' });
      setOpenRow({ supplier: !!data.supplier_id, details: !!data.description || Object.values(data.custom || {}).some(Boolean) });
      api.get(`/products/${pid}/insights`).then((r) => setInsights(r.data)).catch(() => setInsights(null));
    } catch (e) { toast.error(e.message); } finally { setLoading(false); }
  };
  const reset = () => {
    setF(blankProduct()); setVariants([newVariant()]); setBaseState(blankBase()); setBundle([]); setPhotos([]); setInsights(null);
    setMulti(false); setGen({ sizes: [], colors: [], set: '' }); setScan({ found: null, camera: null }); setSimilar([]);
    setOpenRow({}); setShowWholesale(false); setAllCats(false); setRenaming(null);
  };
  useEffect(() => {
    if (!open) return;
    setId(editId); setSaved(null); setLegacyGone(false);
    if (editId) load(editId); else reset();
  }, [open, editId]); // eslint-disable-line react-hooks/exhaustive-deps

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

  // ---------- keyboard: Enter → next box, Ctrl+S → save, Esc → close ----------
  const saveRef = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); if (!saved) saveRef.current?.(); }
      else if (e.key === 'Escape' && !saved && document.querySelectorAll('.bp-modal').length <= 1) onClose(); // not while a dialog sits on top
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, saved, onClose]);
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

  // ---------- barcode: scanning one that is already in the shop offers to open it ----------
  const lookupBarcode = async (code) => {
    const v = String(code || '').trim();
    if (!v) return;
    try {
      const { data } = await api.get(`/products/lookup/${encodeURIComponent(v)}`);
      if (Number(data.product_id) === Number(id)) return;
      setScan((s) => ({ ...s, found: data }));
    } catch {
      setScan((s) => ({ ...s, found: null }));
      if (!f.name.trim()) { toast.success('New barcode — now type the name'); setTimeout(() => nameRef.current?.focus(), 50); }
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
        if (!next[at]) { if (!grow || !multi) return; next[at] = newVariant({ ...base }); added += 1; }
        const upd = { ...next[at] };
        row.forEach((cell, ci) => { const k = keys[ci]; if (k) upd[k] = NUM_KEYS.includes(k) ? cell.replace(/[৳,\s]/g, '') : cell; });
        next[at] = upd;
      });
      return next;
    });
    toast.success(`Pasted ${matrix.length} row${matrix.length === 1 ? '' : 's'}${added ? ` (${added} new)` : ''}`);
  };
  /** A shared value (price, alert…): single item → its one row; sizes & colours → every row still using the old shared value */
  const baseVal = (k) => (multi ? base[k] : variants[0]?.[k] ?? '');
  const setBase = (k, val) => {
    if (!multi) { setV(0, k, val); return; }
    const old = base[k];
    setBaseState((b) => ({ ...b, [k]: val }));
    setVariants((vs) => vs.map((v) => (v[k] === '' || v[k] === null || same(v[k], old) ? { ...v, [k]: val } : v)));
  };
  /** Rebuild the rows from the chosen sizes × colours: keep rows already there (and saved ones), add the new ones */
  const syncCombos = (sizes, colors, from = variants) => {
    const want = [];
    for (const s of sizes.length ? sizes : ['']) for (const col of colors.length ? colors : ['']) if (s || col) want.push({ size: s, color: col });
    const wantKeys = new Set(want.map(keyOf));
    const have = new Map(from.map((v) => [keyOf(v), v]));
    const shared = Object.fromEntries(SHARED.map((k) => [k, base[k]]));
    const rows = want.map((w) => have.get(keyOf(w)) || newVariant({ ...shared, ...w }));
    const keep = from.filter((v) => !wantKeys.has(keyOf(v)) && (v.id || (!v.size && !v.color && v.id)));
    const next = [...rows, ...keep];
    setVariants(next.length ? next : [newVariant({ ...shared })]);
  };
  const toggleGen = (key, v) => {
    const list = gen[key];
    const has = list.some((x) => x.toLowerCase() === v.toLowerCase());
    const removing = has && variants.some((x) => x.id && String(x[key === 'sizes' ? 'size' : 'color']).toLowerCase() === v.toLowerCase());
    if (removing) return toast.error(`${v} is already saved — remove its row with the bin instead`);
    const nextList = has ? list.filter((x) => x.toLowerCase() !== v.toLowerCase()) : [...list, v];
    const g = { ...gen, [key]: nextList, set: key === 'sizes' ? '' : gen.set };
    setGen(g);
    syncCombos(g.sizes, g.colors);
  };
  const addCustom = async (key) => {
    const word = key === 'sizes' ? ps.l1 : ps.l2;
    const v = await promptDialog({ title: `Add ${word.toLowerCase()}`, label: `${word} (or several, with commas)`, confirmText: 'Add' });
    if (!v) return;
    const add = split(v).filter((x) => !gen[key].some((y) => y.toLowerCase() === x.toLowerCase()));
    if (!add.length) return;
    const g = { ...gen, [key]: [...gen[key], ...add] };
    setGen(g); syncCombos(g.sizes, g.colors);
  };
  const pickSet = (setId) => {
    const set = c.variations.find((v) => String(v.id) === String(setId));
    if (!set) return;
    const g = { ...gen, set: setId, sizes: split(set.value) };
    setGen(g); syncCombos(g.sizes, g.colors);
  };
  const switchMulti = (on) => {
    if (on === multi) return;
    if (on) {
      const v0 = variants[0] || newVariant();
      setBaseState(Object.fromEntries(SHARED.map((k) => [k, v0[k] ?? ''])));
      setMulti(true);
      if (v0.size || v0.color) setGen({ sizes: v0.size ? [v0.size] : [], colors: v0.color ? [v0.color] : [], set: '' });
    } else {
      if (variants.filter((v) => v.id).length > 1) return toast.error('This product has saved sizes / colours — remove them with the bin first');
      const keep = variants.find((v) => v.id) || variants[0] || newVariant();
      setVariants([{ ...keep, size: '', color: '', ...Object.fromEntries(SHARED.map((k) => [k, keep[k] === '' ? base[k] : keep[k]])) }]);
      setGen({ sizes: [], colors: [], set: '' });
      setMulti(false);
    }
  };
  const removeRow = (i) => {
    const v = variants[i];
    const nv = variants.filter((_, j) => j !== i);
    setVariants(nv.length ? nv : [newVariant({ ...base })]);
    // a size / colour no row uses any more is un-ticked
    setGen((g) => ({
      ...g,
      sizes: g.sizes.filter((s) => s.toLowerCase() !== String(v.size).toLowerCase() || nv.some((x) => same(String(x.size).toLowerCase(), s.toLowerCase()))),
      colors: g.colors.filter((s) => s.toLowerCase() !== String(v.color).toLowerCase() || nv.some((x) => same(String(x.color).toLowerCase(), s.toLowerCase()))),
    }));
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
  const rows = kind === 'bundle' ? variants.slice(0, 1) : variants;
  const priceMissing = kind !== 'service' && rows.some((v) => v.retail_price === '' || v.retail_price === null);
  const focusPrice = () => setTimeout(() => document.getElementById('pf-sell')?.focus(), 30);
  const save = async (again = false) => {
    if (!f.name.trim()) { nameRef.current?.focus(); return toast.error('Type the product name'); }
    if (kind === 'bundle' && !bundle.length) return toast.error('Add the products this combo contains');
    if (priceMissing) { focusPrice(); return toast.error(multi ? 'Every size / colour needs a selling price' : 'Type the selling price'); }
    if (multi && kind === 'standard' && variants.every((v) => !v.size && !v.color)) return toast.error(`Tap at least one ${ps.l1.toLowerCase()} or ${ps.l2.toLowerCase()}, or turn ${ps.l1s} & ${ps.l2s} off`);
    if (ps.medicine && kind === 'standard' && isNew && ps.trackExpiry && rows.some((v) => Number(v.opening_stock) > 0 && !v.expiry_date)) {
      setTimeout(() => document.querySelector('[aria-label="Expiry date"]')?.scrollIntoView({ block: 'center', behavior: 'smooth' }), 30);
      return toast.error('Medicine in stock needs its expiry date');
    }
    if (f.pack_on && !(Number(f.pack_qty) > 1)) { setMode('full'); setOpenRow((o) => ({ ...o, pack: true })); return toast.error(`How many ${f.unit} are in one ${f.pack_name || 'pack'}?`); }
    setBusy(true);
    try {
      const fd = new FormData();
      const { main_id: mainId, sub_id: subId, _category_id: _u, _image: _i, supplier, pack_on: packOn, ...rest } = f;
      const vs = rows.map((v) => ({ ...v, serials: f.track_serial && !v.id ? serialList(v.serials) : undefined }));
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
      toast.success(id ? 'Product updated' : `${f.name.trim()} added`);
      onSaved?.({ ...data, id: pid });
      if (again) {
        // keep the category, brand, unit and kind — the next product is usually from the same group
        const keepF = { kind: f.kind, main_id: f.main_id, sub_id: f.sub_id, brand_id: f.brand_id, unit: f.unit };
        setId(null); setLegacyGone(false); reset(); setF({ ...blankProduct(), ...keepF });
        setTimeout(() => nameRef.current?.focus(), 80);
      } else if (doneStep) setSaved({ id: pid, name: f.name, isNew: !id });
      else onClose();
    } catch (e) { toast.error(e.message); } finally { setBusy(false); }
  };
  saveRef.current = () => save(false);

  const duplicate = async (pid) => {
    try {
      const { data } = await api.post(`/products/${pid}/duplicate`, {});
      toast.success(`Copied as "${data.name}"`);
      onSaved?.(data);
      setSaved(null); setId(data.id); setLegacyGone(false);
      load(data.id);
      setTimeout(() => { nameRef.current?.select(); }, 300);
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
  const medicine = kind === 'standard' && (ps.medicine || MEDICINE_FIELDS.some((k) => f.custom?.[k]));
  const customKeys = [...new Set([...ps.customFields, ...Object.keys(f.custom || {})])].filter((k) => !(medicine && MEDICINE_FIELDS.includes(k)));
  const setCustom = (k, v) => setF((x) => ({ ...x, custom: { ...x.custom, [k]: v } }));
  const needExpiry = ps.medicine && kind === 'standard' && isNew && ps.trackExpiry && rows.some((v) => Number(v.opening_stock) > 0 && !v.expiry_date);
  const vName = (v) => variantLabel(v) || (kind === 'bundle' ? 'Combo' : f.name || 'This product');
  const preview = variants[0] || {};
  const prices = rows.map((v) => Number(v.retail_price)).filter((x) => x > 0);
  const priceText = !prices.length ? 'No price' : Math.min(...prices) === Math.max(...prices) ? tk(prices[0]) : `${tk(Math.min(...prices))} – ${tk(Math.max(...prices))}`;
  const stockPreview = kind === 'service' ? null : kind === 'bundle'
    ? (bundle.length ? Math.min(...bundle.map((b) => Math.floor(Number(b.stock_qty || 0) / Number(b.qty || 1)))) : 0)
    : isNew ? (f.track_serial ? variants.reduce((t, v) => t + serialList(v.serials).length, 0) : variants.reduce((t, v) => t + (Number(v.opening_stock) || 0), 0))
      : variants.reduce((t, v) => t + (Number(v.stock_here ?? v.stock_qty) || 0), 0);
  const branchName = (bid) => insights?.branches?.find((b) => Number(b.id) === Number(bid))?.name || `Branch ${bid}`;
  const sizeOptions = useMemo(() => [...new Set([...c.sizes.map((s) => s.name), ...gen.sizes])], [c.sizes, gen.sizes]);
  const colorOptions = useMemo(() => [...c.colors.map((s) => ({ name: s.name, hex: s.value })), ...gen.colors.filter((g) => !c.colors.some((s) => s.name.toLowerCase() === g.toLowerCase())).map((g) => ({ name: g, hex: c.colorHex(g) }))], [c.colors, gen.colors]); // eslint-disable-line react-hooks/exhaustive-deps
  const catChips = allCats ? c.main : c.main.slice(0, 8);
  const selectedHidden = !allCats && f.main_id && !catChips.some((x) => String(x.id) === String(f.main_id)) ? c.categoryById[f.main_id] : null;
  const showStock = kind === 'standard' && isNew && !f.track_serial;
  const singleBarcode = !(multi && kind === 'standard');
  const loss = rows.some((v) => v.retail_price !== '' && Number(v.retail_price) < Number(costOf(v)));
  const base0 = { cost: kind === 'bundle' ? bundleCost : baseVal('purchase_price'), sell: baseVal('retail_price') };
  const checks = [
    { k: 'name', t: 'Name', ok: !!f.name.trim(), need: true },
    ...(kind === 'service' ? [] : [{ k: 'price', t: multi ? 'Selling price (every row)' : 'Selling price', ok: !priceMissing, need: true }]),
    ...(kind === 'bundle' ? [{ k: 'bundle', t: 'Combo contents', ok: bundle.length > 0, need: true }] : []),
    { k: 'cat', t: 'Category', ok: !!f.main_id },
    { k: 'photo', t: 'Photo', ok: photos.length > 0 },
    ...(kind === 'standard' && isNew ? [{ k: 'stock', t: 'Stock', ok: stockPreview > 0 }] : []),
    ...(needExpiry || (ps.medicine && kind === 'standard' && isNew && ps.trackExpiry && stockPreview > 0) ? [{ k: 'expiry', t: 'Expiry date', ok: !needExpiry, need: true }] : []),
  ];
  const ready = checks.every((x) => !x.need || x.ok);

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
          <button type="button" className="btn-secondary justify-center" onClick={() => { setSaved(null); setId(null); setLegacyGone(false); reset(); setTimeout(() => nameRef.current?.focus(), 100); }}><Plus className="h-4 w-4" /> Add another</button>
          <button type="button" className="btn-secondary justify-center" onClick={() => duplicate(saved.id)}><Copy className="h-4 w-4" /> Copy as new product</button>
          <button type="button" className="btn-secondary justify-center" onClick={() => { setSaved(null); setId(saved.id); load(saved.id); }}><Pencil className="h-4 w-4" /> Keep editing</button>
        </div>
        <button type="button" className="btn-ghost mt-3 w-full justify-center" onClick={onClose}>Done</button>
      </Modal>
    );
  }
  if (!open) return null;

  // ---------- table columns for sizes & colours ----------
  const sharedCell = (k, label, i, v, { prefix = '৳' } = {}) => {
    const changed = !same(v[k], base[k]) && v[k] !== '';
    return (
      <label className={cls('flex h-9 items-center rounded-lg border px-2.5 text-[13.5px] transition focus-within:border-ocean-500 focus-within:ring-2 focus-within:ring-ocean-100 dark:focus-within:ring-ocean-900/40',
        changed ? 'border-amber-300 bg-white dark:border-amber-700 dark:bg-slate-900' : 'border-slate-200 dark:border-slate-700')}>
        {prefix && <span className={cls('mr-1 text-xs', changed ? 'text-slate-500' : 'text-slate-400')}>{prefix}</span>}
        <input type="number" min="0" step="any" inputMode="decimal" aria-label={label}
          className={cls('no-spin w-full min-w-0 bg-transparent outline-none placeholder:text-slate-400', changed && 'font-bold')}
          value={changed ? v[k] : ''} placeholder={base[k] === '' ? '—' : num(base[k])}
          onChange={(e) => setV(i, k, e.target.value === '' ? base[k] : e.target.value)} onPaste={(e) => onCellPaste(e, i, [k])} />
        {changed && <button type="button" tabIndex={-1} title="Use the shared value again" className="ml-1 text-[10.5px] font-semibold text-amber-600 hover:underline" onClick={() => setV(i, k, base[k])}>changed</button>}
      </label>
    );
  };
  const varCols = [
    { key: 'retail_price', label: 'Selling price', width: '1.15fr', kind: 'custom', render: (v, i) => sharedCell('retail_price', 'Selling price', i, v) },
    { key: 'purchase_price', label: 'Buying price', width: '1.05fr', kind: 'custom', render: (v, i) => sharedCell('purchase_price', 'Buying price', i, v) },
    ...(showWholesale && full ? [{ key: 'wholesale_price', label: 'Wholesale', width: '1fr', kind: 'custom', render: (v, i) => sharedCell('wholesale_price', 'Wholesale', i, v) }] : []),
    ...(showStock ? [{ key: 'opening_stock', label: 'Stock', width: '.75fr', kind: 'num', placeholder: '0' }] : []),
    ...(ps.trackExpiry ? [
      { key: 'expiry_date', label: 'Expiry', width: '1.2fr', kind: 'custom', render: (v, i) => <DateInput className="input-sm w-full" placeholder="No expiry" value={v.expiry_date || ''} onChange={(e) => setV(i, 'expiry_date', e.target.value)} aria-label="Expiry date" /> },
    ] : []),
    { key: 'barcode', label: 'Barcode', width: '1.35fr', kind: 'custom', render: (v, i) => (
      <div className="relative">
        <input className="input-sm pr-8 font-mono text-[12.5px]" placeholder={v.sku || 'auto'} value={v.barcode || ''} onChange={(e) => setV(i, 'barcode', e.target.value)} onPaste={(e) => onCellPaste(e, i, ['barcode'])} aria-label="Barcode" />
        <button type="button" className="absolute right-1 top-1/2 -translate-y-1/2 rounded-md p-1 text-slate-400 hover:text-ocean-600" title="Scan with camera" onClick={() => setScan((s) => ({ ...s, camera: { row: i } }))}><Camera className="h-3.5 w-3.5" /></button>
      </div>) },
    ...(full ? [{ key: 'sku', label: 'SKU', width: '1fr', kind: 'text', placeholder: 'auto', apply: false }] : []),
  ];
  function onCellPaste(e, i, keys) {
    const t = e.clipboardData?.getData('text') || '';
    if (!/[\t\n]/.test(t.replace(/\n+$/, ''))) return;
    e.preventDefault();
    pasteInto(i, keys, t.replace(/\r/g, '').replace(/\n+$/, '').split('\n').map((r) => r.split('\t').map((x) => x.trim())));
  }
  const rowName = (v, i) => (renaming === i ? (
    <div className="grid grid-cols-2 gap-1.5" onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setRenaming(null); }}>
      <SuggestInput className="input-sm" autoFocus placeholder={ps.l1} options={sizeOptions} value={v.size || ''} onChange={(e) => setV(i, 'size', e.target.value)} />
      <SuggestInput className="input-sm" placeholder={ps.l2} options={colorOptions.map((x) => ({ value: x.name, color: x.hex }))} value={v.color || ''} onChange={(e) => setV(i, 'color', e.target.value)} />
    </div>
  ) : (
    <button type="button" className="group flex min-w-0 items-center gap-2 text-left text-[13.5px] font-semibold" title="Change the name of this row" onClick={() => setRenaming(i)}>
      <span className="h-3 w-3 shrink-0 rounded-full border border-black/10" style={{ background: c.colorHex(v.color) || 'transparent' }} />
      <span className="truncate">{variantLabel(v) || 'No name'}</span>
      <Pencil className="h-3 w-3 shrink-0 text-slate-300 opacity-0 group-hover:opacity-100" />
    </button>
  ));

  const field = 'mb-1.5 block text-[12.5px] font-semibold text-slate-600 dark:text-slate-300';
  const bigBox = 'flex h-[52px] items-center rounded-xl border px-4 transition focus-within:ring-4';
  const card = 'rounded-2xl border border-slate-200/80 bg-white p-5 shadow-card dark:border-slate-800 dark:bg-slate-900';
  const sectionHead = (Icon, tone, title, note, right) => (
    <div className="mb-4 flex flex-wrap items-center gap-2">
      <span className={cls('flex h-7 w-7 items-center justify-center rounded-lg', tone)}><Icon className="h-4 w-4" /></span>
      <h3 className="text-[15px] font-bold">{title}</h3>
      {note && <span className="text-[12.5px] text-slate-500">· {note}</span>}
      {right && <span className="ml-auto">{right}</span>}
    </div>
  );
  return createPortal(
    <div className="bp-modal fixed inset-0 z-50 flex items-end justify-center bg-slate-900/50 backdrop-blur-sm sm:items-center sm:p-4" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" aria-label={id ? 'Edit product' : 'New product'} className="flex h-[96vh] w-full max-w-[1320px] flex-col overflow-hidden rounded-t-3xl bg-white shadow-2xl dark:bg-slate-900 sm:h-[calc(100vh-2rem)] sm:rounded-[22px]">
        {/* header */}
        <div className="flex items-center gap-3 border-b border-slate-100 px-4 py-3.5 dark:border-slate-800 sm:gap-4 sm:px-7 sm:py-4">
          <span className="hidden h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-ocean-50 text-ocean-600 dark:bg-ocean-900/30 sm:flex"><Package className="h-[22px] w-[22px]" /></span>
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-[17px] font-bold tracking-tight sm:text-[19px]">{id ? `Edit product${f.name ? ` · ${f.name}` : ''}` : 'New product'}</h2>
            <p className="hidden truncate text-[13px] text-slate-500 sm:block">Only the name and the selling price are needed — everything else is optional</p>
          </div>
          {isNew && (
            <div className="flex rounded-xl bg-slate-100 p-1 text-[12.5px] font-semibold dark:bg-slate-800 sm:text-[13px]" role="radiogroup" aria-label="How much to show">
              {[['quick', 'Quick add'], ['full', 'Full details']].map(([m, l]) => (
                <button key={m} type="button" role="radio" aria-checked={mode === m} onClick={() => setMode(m)}
                  className={cls('rounded-lg px-2.5 py-1.5 transition sm:px-3.5', mode === m ? 'bg-white text-ocean-700 shadow-sm dark:bg-slate-900 dark:text-ocean-300' : 'text-slate-500 hover:text-slate-700')}>{l}</button>
              ))}
            </div>
          )}
          <button type="button" onClick={onClose} className="rounded-xl p-2 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800" aria-label="Close"><X className="h-5 w-5" /></button>
        </div>

        {loading ? <div className="flex flex-1 items-center justify-center"><Spinner /></div> : (
          <div className="flex min-h-0 flex-1">
            {/* form */}
            <div ref={bodyRef} onKeyDown={onFormKey} className="min-w-0 flex-1 overflow-y-auto overscroll-contain bg-slate-50/60 px-3 py-4 dark:bg-slate-950/40 sm:px-7 sm:py-6">
              <div className="mx-auto max-w-[880px] space-y-5">

                {/* 1 · What */}
                <section className={card}>
                  <div className="flex flex-col gap-5 sm:flex-row">
                    <div className="w-32 shrink-0 sm:w-[148px]">
                      <Gallery compact items={photos} onChange={setPhotos} colors={usedColors} onRemove={removePhoto} />
                    </div>
                    <div className="min-w-0 flex-1 space-y-4">
                      <div>
                        <label htmlFor="pf-name" className={cls(field, 'flex items-center justify-between')}>Product name <span className="font-normal text-slate-400">How it shows on the receipt</span></label>
                        <input id="pf-name" ref={nameRef} autoFocus className="h-[52px] w-full rounded-xl border border-slate-200 bg-white px-4 text-[17px] font-semibold outline-none placeholder:font-normal placeholder:text-slate-400 focus:border-ocean-500 focus:ring-4 focus:ring-ocean-100 dark:border-slate-700 dark:bg-slate-900 dark:focus:ring-ocean-900/40"
                          value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="e.g. Cotton Casual Shirt" />
                        {similar.length > 0 && (
                          <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[12px] text-amber-700 dark:text-amber-300">
                            <AlertTriangle className="h-3.5 w-3.5" /> Looks like {similar.length > 1 ? 'these are' : 'this is'} already in the shop:
                            {similar.map((s) => <button type="button" key={s.id} className="rounded-md bg-amber-50 px-1.5 py-0.5 font-semibold hover:underline dark:bg-amber-900/30" onClick={() => { setId(s.id); load(s.id); }}>{s.name}{s.category ? ` · ${s.category}` : ''}</button>)}
                          </div>
                        )}
                      </div>

                      <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_auto]">
                        {singleBarcode ? (
                          <div className="min-w-0">
                            <label htmlFor="pf-barcode" className={field}>Barcode</label>
                            <div className="flex h-11 items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 focus-within:border-ocean-500 focus-within:ring-4 focus-within:ring-ocean-100 dark:border-slate-700 dark:bg-slate-900 dark:focus-within:ring-ocean-900/40">
                              <ScanBarcode className="h-[18px] w-[18px] shrink-0 text-slate-400" />
                              <input id="pf-barcode" data-enter="own" className="min-w-0 flex-1 bg-transparent font-mono text-[14px] outline-none placeholder:font-sans placeholder:text-slate-400"
                                placeholder={isNew ? 'Scan it, or leave empty for auto' : 'Empty = use the SKU'} value={variants[0]?.barcode || ''}
                                onChange={(e) => { setV(0, 'barcode', e.target.value); setScan((s) => ({ ...s, found: null })); }}
                                onBlur={(e) => lookupBarcode(e.target.value)}
                                onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); lookupBarcode(e.currentTarget.value); if (!f.name.trim()) nameRef.current?.focus(); } }} />
                              {cameraScanSupported() && <button type="button" className="rounded-md p-1 text-slate-400 hover:text-ocean-600" onClick={() => setScan((s) => ({ ...s, camera: { row: 0, lookup: true } }))} title="Scan with camera" aria-label="Scan with camera"><Camera className="h-4 w-4" /></button>}
                              {!variants[0]?.barcode && <span className="rounded-md bg-slate-100 px-1.5 py-0.5 text-[11px] font-semibold text-slate-500 dark:bg-slate-800">Auto</span>}
                            </div>
                            {scan.found && (
                              <div className="mt-1.5 flex flex-wrap items-center gap-2 rounded-lg bg-amber-50 px-3 py-2 text-[12.5px] text-amber-800 dark:bg-amber-900/30 dark:text-amber-200">
                                <AlertTriangle className="h-4 w-4 shrink-0" />
                                <span className="min-w-0 flex-1">This barcode is <b>{scan.found.name}</b>{variantLabel(scan.found) && ` · ${variantLabel(scan.found)}`} (stock {num(scan.found.stock_qty)})</span>
                                <button type="button" className="btn-secondary btn-sm" onClick={() => { setId(scan.found.product_id); load(scan.found.product_id); setScan({ found: null, camera: null }); }}><Pencil className="h-3.5 w-3.5" /> Open it</button>
                              </div>
                            )}
                          </div>
                        ) : (
                          <div className="min-w-0">
                            <span className={field}>Barcode</span>
                            <p className="flex h-11 items-center gap-2 rounded-xl bg-slate-50 px-3 text-[13px] text-slate-500 dark:bg-slate-800/60"><ScanBarcode className="h-4 w-4" /> Every {ps.l1.toLowerCase()} / {ps.l2.toLowerCase()} gets its own — in the table below</p>
                          </div>
                        )}
                        <div>
                          <span className={field}>Sold as</span>
                          <div className="flex h-11 rounded-xl bg-slate-100 p-1 text-[13px] font-semibold dark:bg-slate-800" role="radiogroup" aria-label="Sold as">
                            {KINDS.map((k) => {
                              const locked = !isNew && f.kind !== k.id && insights?.purchases?.length > 0;
                              return (
                                <button type="button" key={k.id} role="radio" aria-checked={kind === k.id} disabled={locked} title={locked ? 'Already bought through Purchase — cannot change' : k.hint}
                                  onClick={() => { setF({ ...f, kind: k.id, track_serial: k.id === 'standard' && f.track_serial, pack_on: k.id === 'standard' && f.pack_on }); if (k.id !== 'standard' && multi) switchMulti(false); }}
                                  className={cls('flex flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg px-3 transition disabled:opacity-40', kind === k.id ? 'bg-white text-ocean-700 shadow-sm dark:bg-slate-900 dark:text-ocean-300' : 'text-slate-500 hover:text-slate-700')}>
                                  <k.icon className="h-4 w-4" />{k.title}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      </div>

                      <div>
                        <span className={field}>Category</span>
                        <div className="flex flex-wrap items-center gap-1.5">
                          {[...catChips, ...(selectedHidden ? [selectedHidden] : [])].map((x) => {
                            const on = String(f.main_id) === String(x.id);
                            return (
                              <button type="button" key={x.id} aria-pressed={on} onClick={() => setF({ ...f, main_id: on ? '' : x.id, sub_id: '' })}
                                className={cls('rounded-full border px-3 py-1.5 text-[13px] font-medium transition', on ? 'border-ocean-500 bg-ocean-600 font-semibold text-white shadow-sm' : 'border-slate-200 bg-white text-slate-600 hover:border-ocean-300 hover:text-ocean-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300')}>{x.name}</button>
                            );
                          })}
                          <button type="button" onClick={() => quickCreate('main')} className="flex items-center gap-1 rounded-full border border-dashed border-slate-300 px-3 py-1.5 text-[13px] font-medium text-slate-500 hover:border-ocean-400 hover:text-ocean-700 dark:border-slate-600"><Plus className="h-3.5 w-3.5" /> New</button>
                          {c.main.length > 8 && <button type="button" className="ml-1 flex items-center gap-1 text-[12.5px] font-semibold text-ocean-700 dark:text-ocean-300" onClick={() => setAllCats(!allCats)}>{allCats ? 'Less' : `More (${c.main.length - 8})`} <ChevronDown className={cls('h-3.5 w-3.5 transition', allCats && 'rotate-180')} /></button>}
                          {!c.main.length && <span className="text-[12px] text-slate-400">No categories yet — tap New</span>}
                        </div>
                        {full && (
                          <div className="mt-3 grid gap-3 sm:grid-cols-3">
                            <PickWithAdd label="Sub category" value={f.sub_id} onChange={(v) => setF({ ...f, sub_id: v })} options={subs} onAdd={() => quickCreate('sub')} disabled={!f.main_id} placeholder={f.main_id ? 'Optional' : 'Pick a category first'} none="No sub category" />
                            <PickWithAdd label="Brand" value={f.brand_id} onChange={(v) => setF({ ...f, brand_id: v })} options={c.brands} onAdd={() => quickCreate('brand')} placeholder="No brand" none="No brand" />
                            <div>
                              <span className="mb-1 block text-[11.5px] font-semibold text-slate-500">Unit</span>
                              <Select className="input" value={f.unit} onChange={(e) => setF({ ...f, unit: e.target.value })}>
                                {units.map((u) => <option key={u.id} value={u.value || u.name}>{u.name}{u.value && u.value !== u.name ? ` (${u.value})` : ''}</option>)}
                                {!units.length && <option value="pcs">Piece (pcs)</option>}
                              </Select>
                            </div>
                          </div>
                        )}
                        {['kg', 'g', 'gm', 'ltr', 'l', 'ml', 'm', 'meter', 'ft', 'yard', 'gaj'].includes(String(f.unit).toLowerCase()) && (
                          <p className="mt-1.5 text-[11.5px] text-slate-500">Sold by {f.unit}: the POS takes decimals (1.25 {f.unit}){ps.scale ? ' and reads weighing-scale labels' : ''}.</p>
                        )}
                      </div>

                      {medicine && (
                        <div className="rounded-2xl border border-emerald-200 bg-emerald-50/50 p-4 dark:border-emerald-900/60 dark:bg-emerald-950/20">
                          <p className="mb-3 flex items-center gap-2 text-[13.5px] font-bold text-emerald-800 dark:text-emerald-200"><Pill className="h-4 w-4" /> Medicine details</p>
                          <div className="grid gap-3 sm:grid-cols-2">
                            <label className="block"><span className={field}>Generic name</span><input className="input" placeholder="e.g. Paracetamol" value={f.custom?.['Generic name'] || ''} onChange={(e) => setCustom('Generic name', e.target.value)} /></label>
                            <label className="block"><span className={field}>Strength</span><input className="input" placeholder="e.g. 500 mg" value={f.custom?.Strength || ''} onChange={(e) => setCustom('Strength', e.target.value)} /></label>
                          </div>
                          <span className={cls(field, 'mt-3')}>Dosage form</span>
                          <div className="flex flex-wrap gap-1.5">
                            {DOSAGE_FORMS.map((d) => {
                              const on = f.custom?.['Dosage form'] === d;
                              return <button type="button" key={d} aria-pressed={on} onClick={() => setCustom('Dosage form', on ? '' : d)} className={cls('rounded-full border px-3 py-1 text-[12.5px] font-medium transition', on ? 'border-emerald-600 bg-emerald-600 text-white' : 'border-slate-200 bg-white text-slate-600 hover:border-emerald-400 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300')}>{d}</button>;
                            })}
                          </div>
                          <div className="mt-3 grid gap-3 sm:grid-cols-[minmax(0,1fr)_9rem_auto] sm:items-end">
                            <label className="block"><span className={field}>Company</span><input className="input" placeholder="e.g. Square, Beximco" value={f.custom?.Company || ''} onChange={(e) => setCustom('Company', e.target.value)} /></label>
                            <label className="block"><span className={field}>Rack no</span><input className="input" placeholder="e.g. A-3" value={f.custom?.['Rack no'] || ''} onChange={(e) => setCustom('Rack no', e.target.value)} /></label>
                            <div className="flex h-[42px] items-center gap-2.5 rounded-xl border border-slate-200 bg-white px-3 dark:border-slate-700 dark:bg-slate-900">
                              <span className="text-[13px] font-semibold">Prescription needed</span>
                              <Switch on={f.custom?.Prescription === 'Yes'} onClick={() => setCustom('Prescription', f.custom?.Prescription === 'Yes' ? '' : 'Yes')} label="Prescription needed" tone="bg-rose-500" />
                            </div>
                          </div>
                        </div>
                      )}
                      {full && customKeys.length > 0 && (
                        <div>
                          <span className={field}>Product details <span className="font-normal text-slate-400">(optional)</span></span>
                          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                            {customKeys.map((k) => (
                              <label key={k} className="block"><span className="mb-1 block text-[11.5px] font-semibold text-slate-500">{k}</span>
                                <input className="input" value={f.custom?.[k] || ''} onChange={(e) => setCustom(k, e.target.value)} />
                              </label>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                </section>

                {/* 2 · Price & stock */}
                <section className={card}>
                  {sectionHead(Tag, 'bg-emerald-50 text-emerald-600 dark:bg-emerald-900/30', kind === 'standard' ? 'Price & stock' : 'Price',
                    multi && kind === 'standard' ? `the same for every ${ps.l1.toLowerCase()} and ${ps.l2.toLowerCase()} — change one row below if it differs` : null)}
                  <div className="grid gap-4 sm:grid-cols-3">
                    <div>
                      <label htmlFor="pf-cost" className={field}>Buying price <span className="font-normal text-slate-400">({kind === 'bundle' ? 'its parts' : 'cost'})</span></label>
                      <div className={cls(bigBox, 'border-slate-200 bg-white focus-within:border-ocean-500 focus-within:ring-ocean-100 dark:border-slate-700 dark:bg-slate-900 dark:focus-within:ring-ocean-900/40')}>
                        <span className="mr-2 text-[17px] text-slate-400">৳</span>
                        {kind === 'bundle' ? <span className="text-[19px] font-bold text-slate-500">{num(bundleCost)}</span> : (
                          <input id="pf-cost" type="number" min="0" step="any" inputMode="decimal" className="no-spin w-full bg-transparent text-[19px] font-bold outline-none placeholder:font-normal placeholder:text-slate-300"
                            placeholder="0" value={baseVal('purchase_price')} onChange={(e) => setBase('purchase_price', e.target.value)} onPaste={(e) => !multi && onCellPaste(e, 0, ['purchase_price', 'retail_price', 'wholesale_price'])} />
                        )}
                      </div>
                    </div>
                    <div>
                      <label htmlFor="pf-sell" className={field}>Selling price {kind !== 'service' && <span className="text-rose-500">*</span>}</label>
                      <div className={cls(bigBox, 'border-2 border-ocean-500 bg-white ring-ocean-100 focus-within:ring-ocean-100 dark:bg-slate-900 dark:ring-ocean-900/40', !base0.sell && base0.sell !== 0 && 'ring-4')}>
                        <span className="mr-2 text-[17px] text-ocean-600">৳</span>
                        <input id="pf-sell" type="number" min="0" step="any" inputMode="decimal" className="no-spin w-full bg-transparent text-[19px] font-bold text-ocean-700 outline-none placeholder:font-normal placeholder:text-slate-300 dark:text-ocean-300"
                          placeholder={kind === 'bundle' && bundleRetail ? num(bundleRetail) : '0'} value={baseVal('retail_price')} onChange={(e) => setBase('retail_price', e.target.value)} />
                      </div>
                    </div>
                    <div>
                      <span className={field}>Your profit</span>
                      {base0.sell === '' || base0.sell === null ? (
                        <div className="flex h-[52px] items-center rounded-xl bg-slate-50 px-4 text-[13.5px] text-slate-400 dark:bg-slate-800/60">Fills in by itself</div>
                      ) : (() => {
                        const p = Number(base0.sell) - (Number(base0.cost) || 0);
                        const pct = Number(base0.sell) > 0 ? Math.round((p / Number(base0.sell)) * 100) : 0;
                        return (
                          <div className={cls('flex h-[52px] items-center justify-between gap-2 rounded-xl px-4', p < 0 ? 'bg-rose-50 dark:bg-rose-900/20' : 'bg-emerald-50 dark:bg-emerald-900/20')}>
                            <span className={cls('text-[19px] font-bold tabular-nums', p < 0 ? 'text-rose-600' : 'text-emerald-700 dark:text-emerald-300')}>{p < 0 ? '−' : ''}{tk(Math.abs(p))}</span>
                            <span className={cls('whitespace-nowrap rounded-full px-2.5 py-1 text-[12px] font-bold text-white', p < 0 ? 'bg-rose-600' : 'bg-emerald-600')}>{p < 0 ? 'Loss' : `${pct}% margin`}</span>
                          </div>
                        );
                      })()}
                    </div>
                  </div>
                  {kind === 'bundle' && bundleRetail > 0 && Number(baseVal('retail_price')) > 0 && (
                    <p className="mt-2 text-[12px] text-slate-500">Bought separately: {tk(bundleRetail)} · customer saves <b className="text-emerald-600">{tk(Math.max(0, bundleRetail - Number(baseVal('retail_price'))))}</b></p>
                  )}

                  {kind !== 'service' && (
                    <div className="mt-4 grid gap-4 sm:grid-cols-3">
                      {kind === 'standard' && (showStock && !multi ? (
                        <div>
                          <label htmlFor="pf-stock" className={field}>Stock now</label>
                          <div className="flex h-11 items-center rounded-xl border border-slate-200 bg-white focus-within:border-ocean-500 dark:border-slate-700 dark:bg-slate-900">
                            <button type="button" tabIndex={-1} className="flex h-full w-11 items-center justify-center text-slate-500 hover:text-ocean-600" aria-label="One less" onClick={() => setV(0, 'opening_stock', String(Math.max(0, (Number(variants[0].opening_stock) || 0) - 1)))}><Minus className="h-4 w-4" /></button>
                            <input id="pf-stock" type="number" min="0" step="any" inputMode="decimal" className="no-spin w-full min-w-0 bg-transparent text-center text-[16px] font-bold outline-none placeholder:font-normal placeholder:text-slate-300" placeholder="0" value={variants[0].opening_stock} onChange={(e) => setV(0, 'opening_stock', e.target.value)} />
                            <span className="pr-1 text-[12px] text-slate-400">{f.unit}</span>
                            <button type="button" tabIndex={-1} className="flex h-full w-11 items-center justify-center text-slate-500 hover:text-ocean-600" aria-label="One more" onClick={() => setV(0, 'opening_stock', String((Number(variants[0].opening_stock) || 0) + 1))}><Plus className="h-4 w-4" /></button>
                          </div>
                        </div>
                      ) : (
                        <div>
                          <span className={field}>Stock now</span>
                          <p className="flex h-11 items-center rounded-xl bg-slate-50 px-3.5 text-[13px] text-slate-500 dark:bg-slate-800/60">
                            {!isNew ? <><b className="mr-1 text-slate-800 dark:text-slate-100">{num(stockPreview)} {f.unit}</b> · changes through Purchase</> : f.track_serial ? 'Counted from the serial numbers' : <><b className="mr-1 text-slate-800 dark:text-slate-100">{num(stockPreview)} {f.unit}</b> · set on each row below</>}
                          </p>
                        </div>
                      ))}
                      {kind === 'standard' && (
                        <div>
                          <label htmlFor="pf-alert" className={field}>Warn me when it falls to</label>
                          <div className="flex h-11 items-center rounded-xl border border-slate-200 bg-white px-3.5 focus-within:border-ocean-500 dark:border-slate-700 dark:bg-slate-900">
                            <input id="pf-alert" type="number" min="0" step="any" className="no-spin w-full bg-transparent text-[15px] font-semibold outline-none" value={baseVal('low_stock_alert')} onChange={(e) => setBase('low_stock_alert', e.target.value)} />
                            <span className="text-[12px] text-slate-400">{f.unit}</span>
                          </div>
                        </div>
                      )}
                      {full ? (showWholesale ? (
                        <div>
                          <label htmlFor="pf-whole" className={cls(field, 'flex items-center justify-between')}>Wholesale price <button type="button" className="text-[11.5px] font-normal text-slate-400 hover:text-rose-500" onClick={() => { setBase('wholesale_price', ''); setShowWholesale(false); }}>remove</button></label>
                          <div className="flex h-11 items-center rounded-xl border border-slate-200 bg-white px-3.5 focus-within:border-ocean-500 dark:border-slate-700 dark:bg-slate-900">
                            <span className="mr-1.5 text-slate-400">৳</span>
                            <input id="pf-whole" type="number" min="0" step="any" className="no-spin w-full bg-transparent text-[15px] font-semibold outline-none" autoFocus={baseVal('wholesale_price') === ''} value={baseVal('wholesale_price')} onChange={(e) => setBase('wholesale_price', e.target.value)} />
                          </div>
                        </div>
                      ) : (
                        <div className="flex items-end">
                          <button type="button" className="flex h-11 w-full items-center gap-2 rounded-xl border border-dashed border-slate-300 px-3.5 text-[13px] font-semibold text-slate-600 hover:border-ocean-400 hover:text-ocean-700 dark:border-slate-600 dark:text-slate-300" onClick={() => setShowWholesale(true)}>
                            <Plus className="h-4 w-4 text-ocean-600" /> Wholesale price <span className="ml-auto text-[11.5px] font-normal text-slate-400">optional</span>
                          </button>
                        </div>
                      )) : null}
                    </div>
                  )}
                  {kind === 'service' && full && !showWholesale && (
                    <button type="button" className="mt-4 flex h-10 items-center gap-2 rounded-xl border border-dashed border-slate-300 px-3.5 text-[13px] font-semibold text-slate-600 dark:border-slate-600" onClick={() => setShowWholesale(true)}><Plus className="h-4 w-4 text-ocean-600" /> Wholesale price</button>
                  )}
                  {kind === 'service' && full && showWholesale && (
                    <div className="mt-4 max-w-xs"><label htmlFor="pf-whole" className={field}>Wholesale price</label><input id="pf-whole" type="number" min="0" className="input no-spin" value={baseVal('wholesale_price')} onChange={(e) => setBase('wholesale_price', e.target.value)} /></div>
                  )}

                  {kind === 'standard' && (full || (ps.trackExpiry && !multi)) && (
                    <div className="mt-4 grid gap-4 sm:grid-cols-3">
                      {full && <div>
                        <label htmlFor="pf-reorder" className={field}>Re-order quantity <span className="font-normal text-slate-400">(optional)</span></label>
                        <input id="pf-reorder" type="number" min="0" className="input no-spin" placeholder="auto" value={baseVal('reorder_qty')} onChange={(e) => setBase('reorder_qty', e.target.value)} />
                      </div>}
                      {!multi && ps.trackExpiry && <>
                        <div><span className={field}>Expiry date{ps.medicine && Number(variants[0].opening_stock) > 0 && <span className="text-rose-500"> *</span>}</span><DateInput className="w-full" placeholder="No expiry" value={variants[0].expiry_date || ''} onChange={(e) => setV(0, 'expiry_date', e.target.value)} aria-label="Expiry date" /></div>
                        <div><label htmlFor="pf-batch" className={field}>Batch no</label><input id="pf-batch" className="input" placeholder="—" value={variants[0].batch_no || ''} onChange={(e) => setV(0, 'batch_no', e.target.value)} /></div>
                      </>}
                      {!multi && full && <div><label htmlFor="pf-sku" className={field}>SKU <span className="font-normal text-slate-400">(your own code)</span></label><input id="pf-sku" className="input" placeholder="auto" value={variants[0].sku || ''} onChange={(e) => setV(0, 'sku', e.target.value)} /></div>}
                    </div>
                  )}
                  {kind === 'standard' && !multi && f.track_serial && isNew && (
                    <div className="mt-4">
                      <span className={cls(field, 'flex items-center justify-between')}>Serial / IMEI numbers in stock now <span className="font-normal text-slate-400">{serialList(variants[0].serials).length} {f.unit}</span></span>
                      <textarea rows={3} className="input font-mono text-xs" placeholder="One per line — scan them one after another" value={variants[0].serials} onChange={(e) => setV(0, 'serials', e.target.value)} />
                    </div>
                  )}
                  {kind === 'standard' && ps.trackExpiry && full && <p className="mt-3 text-[11.5px] text-slate-400"><CalendarClock className="mr-1 inline h-3.5 w-3.5" />Later lots with another expiry date come in through Purchase — the POS sells the earliest expiry first.</p>}
                </section>

                {/* 3 · Sizes & colours / combo contents */}
                {kind === 'standard' && (ps.feat.variants || multi) && (
                  <section className={card}>
                    <div className="flex items-center gap-3">
                      <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-violet-50 text-violet-600 dark:bg-violet-900/30"><Layers className="h-4 w-4" /></span>
                      <div className="min-w-0 flex-1">
                        <h3 className="text-[15px] font-bold">{ps.l1s} & {ps.l2s.toLowerCase()}</h3>
                        <p className="text-[12.5px] text-slate-500">{multi ? `Tap the ${ps.l1s.toLowerCase()} and ${ps.l2s.toLowerCase()} you have — BikriPro makes every combination` : `Turn on if this comes in different ${ps.l1s.toLowerCase()} or ${ps.l2s.toLowerCase()}`}</p>
                      </div>
                      {multi && <span className="hidden rounded-full bg-violet-100 px-2.5 py-1 text-[12px] font-bold text-violet-700 dark:bg-violet-900/40 dark:text-violet-300 sm:inline">{variants.length} variant{variants.length === 1 ? '' : 's'}</span>}
                      <Switch on={multi} onClick={() => switchMulti(!multi)} label={`${ps.l1s} and ${ps.l2s}`} tone="bg-violet-600" />
                    </div>

                    {multi && (
                      <>
                        <div className="mt-4 space-y-3 rounded-2xl bg-slate-50 p-4 dark:bg-slate-800/50">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="w-16 shrink-0 truncate text-[11.5px] font-bold uppercase tracking-wide text-slate-400">{ps.l1}</span>
                            {sizeOptions.map((s) => {
                              const on = gen.sizes.some((x) => x.toLowerCase() === s.toLowerCase());
                              return <button type="button" key={s} aria-pressed={on} onClick={() => toggleGen('sizes', s)} className={cls('rounded-lg border px-3 py-1.5 text-[13px] font-semibold transition', on ? 'border-ocean-500 bg-ocean-600 text-white shadow-sm' : 'border-slate-200 bg-white hover:border-ocean-300 dark:border-slate-700 dark:bg-slate-900')}>{s}</button>;
                            })}
                            <button type="button" onClick={() => addCustom('sizes')} className="flex items-center gap-1 rounded-lg border border-dashed border-slate-300 px-2.5 py-1.5 text-[13px] text-slate-500 hover:border-ocean-400 hover:text-ocean-700 dark:border-slate-600"><Plus className="h-3.5 w-3.5" /> {ps.l1}</button>
                            {c.variations.length > 0 && (
                              <div className="ml-auto w-48">
                                <Select className="input-sm py-1 text-xs" value={gen.set} onChange={(e) => pickSet(e.target.value)} aria-label="Use a set">
                                  <option value="">Use a {ps.l1.toLowerCase()} set…</option>
                                  {c.variations.map((v) => <option key={v.id} value={v.id}>{v.name} ({v.value})</option>)}
                                </Select>
                              </div>
                            )}
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="w-16 shrink-0 truncate text-[11.5px] font-bold uppercase tracking-wide text-slate-400">{ps.l2}</span>
                            {colorOptions.map((s) => {
                              const on = gen.colors.some((x) => x.toLowerCase() === s.name.toLowerCase());
                              return (
                                <button type="button" key={s.name} aria-pressed={on} onClick={() => toggleGen('colors', s.name)} className={cls('flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-[13px] font-semibold transition', on ? 'border-ocean-500 bg-ocean-600 text-white shadow-sm' : 'border-slate-200 bg-white hover:border-ocean-300 dark:border-slate-700 dark:bg-slate-900')}>
                                  {s.hex && <span className={cls('h-3 w-3 rounded-full', on ? 'ring-2 ring-white/70' : 'ring-1 ring-black/10')} style={{ background: s.hex }} />}{s.name}
                                </button>
                              );
                            })}
                            <button type="button" onClick={() => addCustom('colors')} className="flex items-center gap-1 rounded-lg border border-dashed border-slate-300 px-2.5 py-1.5 text-[13px] text-slate-500 hover:border-ocean-400 hover:text-ocean-700 dark:border-slate-600"><Plus className="h-3.5 w-3.5" /> {ps.l2}</button>
                          </div>
                          {!c.sizes.length && !c.colors.length && <p className="text-[11.5px] text-slate-400">Your usual {ps.l1s.toLowerCase()} and {ps.l2s.toLowerCase()} can be saved in <Link to="/product-setup" onClick={onClose} className="text-ocean-600 hover:underline">Product Setup</Link> so they show here as buttons.</p>}
                        </div>

                        {variants.some((v) => v.size || v.color) ? (
                          <div className="mt-4">
                            <SheetGrid rows={variants} cols={varCols} onChange={setV} onPaste={pasteInto} applyAll={false}
                              rowHead={rowName} canRemove={() => variants.length > 1} onRemove={removeRow}
                              rowBelow={f.track_serial && isNew ? (v, i) => (
                                <div className="bg-slate-50 px-3 pb-3 dark:bg-slate-800/40">
                                  <span className="mb-1 flex items-center justify-between text-[11px] font-semibold uppercase text-slate-500"><span>Serial / IMEI in stock · {vName(v)}</span><span>{serialList(v.serials).length} pcs</span></span>
                                  <textarea rows={2} className="input-sm font-mono text-xs" placeholder="One per line (scan them one after another)" value={v.serials} onChange={(e) => setV(i, 'serials', e.target.value)} />
                                </div>
                              ) : null} />
                            <p className="mt-2 flex flex-wrap items-center gap-1.5 text-[12px] text-slate-500"><Info className="h-3.5 w-3.5" /> Grey = the price above. Type in a box only when that one is different.{showStock && <> Total stock <b className="text-slate-700 dark:text-slate-200">{num(stockPreview)} {f.unit}</b></>}</p>
                          </div>
                        ) : (
                          <p className="mt-4 rounded-xl border border-dashed border-slate-200 px-4 py-5 text-center text-[13px] text-slate-500 dark:border-slate-700">Tap a {ps.l1.toLowerCase()} or a {ps.l2.toLowerCase()} above to make the rows</p>
                        )}
                      </>
                    )}
                  </section>
                )}
                {kind === 'bundle' && (
                  <section className={card}>
                    {sectionHead(Gift, 'bg-violet-50 text-violet-600 dark:bg-violet-900/30', 'What is in this combo', 'it takes stock from each product')}
                    <BundleEditor items={bundle} onChange={setBundle} cost={bundleCost} retail={bundleRetail} />
                  </section>
                )}

                {/* 4 · More options */}
                {full ? (
                  <section className="overflow-hidden rounded-2xl border border-slate-200/80 bg-white shadow-card dark:border-slate-800 dark:bg-slate-900">
                    <div className="flex items-center gap-2 px-5 pb-2 pt-4"><h3 className="text-[15px] font-bold">More options</h3><span className="text-[12.5px] text-slate-500">· all optional, open only what you need</span></div>
                    <div className="divide-y divide-slate-100 dark:divide-slate-800">
                      {kind === 'standard' && (
                        <OptionRow open={openRow} onToggle={(k) => setOpenRow((o) => ({ ...o, [k]: !o[k] }))} k="supplier" icon={Truck} title="Usual supplier" sub={f.supplier ? f.supplier.name : 'For re-order suggestions'}>
                          <PartyPicker type="supplier" value={f.supplier} onChange={(s) => setF({ ...f, supplier: s })} placeholder="Who supplies it (for re-order)" allowClear />
                          <p className="mt-1 text-[11.5px] text-slate-400">Low stock → a draft purchase order for this supplier (Purchase → Re-order suggestions).</p>
                        </OptionRow>
                      )}
                      <OptionRow open={openRow} onToggle={(k) => setOpenRow((o) => ({ ...o, [k]: !o[k] }))} k="details" icon={FileText} title="Description" sub={f.description ? f.description.slice(0, 80) : 'A few words about the product (optional)'}>
                        <textarea rows={2} className="input" placeholder="Description" value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} />
                      </OptionRow>
                      {kind === 'standard' && (ps.feat.packs || f.pack_on) && (
                        <OptionRow open={openRow} onToggle={(k) => setOpenRow((o) => ({ ...o, [k]: !o[k] }))} k="pack" icon={Boxes} title="Sold in packs too" sub={f.pack_on && Number(f.pack_qty) > 1 ? `1 ${f.pack_name} = ${f.pack_qty} ${f.unit}` : `1 Box = 12 ${f.unit}`}
                          toggle={{ on: f.pack_on, set: (on) => setF({ ...f, pack_on: on }) }} disabled={multi && variants.length > 1} disabledHint="Packs work for products without sizes / colours">
                          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                            <label><span className="mb-1 block text-[11.5px] font-semibold text-slate-500">Pack name</span><SuggestInput className="input-sm" options={['Box', 'Carton', 'Dozen', 'Packet', 'Tray', 'Case', 'Bundle']} value={f.pack_name} onChange={(e) => setF({ ...f, pack_name: e.target.value })} /></label>
                            <label><span className="mb-1 block text-[11.5px] font-semibold text-slate-500">{f.unit} in 1 {f.pack_name || 'pack'}</span><input type="number" min="2" className="input-sm no-spin" value={f.pack_qty} onChange={(e) => setF({ ...f, pack_qty: e.target.value })} placeholder="12" /></label>
                            <label><span className="mb-1 block text-[11.5px] font-semibold text-slate-500">Pack barcode</span><input className="input-sm" value={f.pack_barcode} onChange={(e) => setF({ ...f, pack_barcode: e.target.value })} placeholder="Scan the carton" /></label>
                            <label><span className="mb-1 block text-[11.5px] font-semibold text-slate-500">Pack price</span><input type="number" min="0" className="input-sm no-spin" value={f.pack_price} onChange={(e) => setF({ ...f, pack_price: e.target.value })} placeholder={Number(f.pack_qty) > 1 && preview.retail_price ? `${num(Number(f.pack_qty) * Number(preview.retail_price))}` : ''} /></label>
                          </div>
                          <p className="mt-1.5 text-[11.5px] text-slate-500">Scanning the pack barcode at the POS adds {Number(f.pack_qty) > 1 ? f.pack_qty : 'the'} {f.unit}{f.pack_price !== '' ? ` for ${tk(f.pack_price)}` : ''}. Stock is always counted in {f.unit}.</p>
                        </OptionRow>
                      )}
                      {kind === 'standard' && (ps.feat.serial || f.track_serial) && (
                        <OptionRow open={openRow} onToggle={(k) => setOpenRow((o) => ({ ...o, [k]: !o[k] }))} k="serial" icon={Hash} title="Serial / IMEI for every piece" sub={f.track_serial ? `On${Number(f.warranty_months) > 0 ? ` · ${f.warranty_months} months warranty` : ''}` : 'Phones, electronics, warranty items'}
                          toggle={{ on: f.track_serial, set: (on) => setF({ ...f, track_serial: on }) }}>
                          <label className="block"><span className="mb-1 block text-[11.5px] font-semibold text-slate-500">Warranty (months)</span><input type="number" min="0" max="240" className="input-sm no-spin w-32" value={f.warranty_months} onChange={(e) => setF({ ...f, warranty_months: e.target.value })} placeholder="0 = none" /></label>
                          <p className="mt-1.5 text-[11.5px] text-slate-500">The POS asks for the serial when selling, the receipt prints it, and the warranty is checked by scanning it later.{isNew && ' Type the serials in stock now above.'}</p>
                        </OptionRow>
                      )}
                      {kind === 'bundle' && (
                        <OptionRow open={openRow} onToggle={(k) => setOpenRow((o) => ({ ...o, [k]: !o[k] }))} k="warranty" icon={ShieldCheck} title="Warranty" sub={Number(f.warranty_months) > 0 ? `${f.warranty_months} months` : 'None'}>
                          <input type="number" min="0" className="input-sm no-spin w-32" value={f.warranty_months} onChange={(e) => setF({ ...f, warranty_months: e.target.value })} placeholder="0 = none" aria-label="Warranty months" />
                        </OptionRow>
                      )}
                      <OptionRow open={openRow} onToggle={(k) => setOpenRow((o) => ({ ...o, [k]: !o[k] }))} k="fav" icon={Star} tone="bg-amber-50 text-amber-500 dark:bg-amber-900/30" title="Show in POS Favourites" sub="One tap to sell" toggle={{ on: f.is_favorite, set: (on) => setF({ ...f, is_favorite: on }) }} />
                    </div>
                  </section>
                ) : (
                  <button type="button" onClick={() => setMode('full')} className="flex w-full items-center gap-2 rounded-2xl border border-dashed border-slate-300 bg-white px-5 py-3.5 text-left text-[13px] text-slate-500 hover:border-ocean-400 dark:border-slate-700 dark:bg-slate-900">
                    <Plus className="h-4 w-4 text-ocean-600" /> <b className="text-slate-700 dark:text-slate-200">More options</b> — brand, supplier, wholesale, packs, serial / IMEI, favourites…
                  </button>
                )}

                {insights && kind === 'standard' && <Insights data={insights} variants={variants} name={vName} branchName={branchName} />}
                <div className="h-1" />
              </div>
            </div>

            {/* right: live preview + what is still needed */}
            <aside className="hidden w-[300px] shrink-0 overflow-y-auto border-l border-slate-100 bg-white px-5 py-6 dark:border-slate-800 dark:bg-slate-900 xl:block 2xl:w-[330px] 2xl:px-6">
              <p className="mb-2.5 flex items-center gap-1.5 text-[11.5px] font-bold uppercase tracking-wide text-slate-400"><Eye className="h-3.5 w-3.5" /> How it looks on the POS</p>
              <div className="overflow-hidden rounded-2xl border border-slate-200 shadow-card dark:border-slate-700">
                <div className="relative aspect-[4/3] bg-slate-50 dark:bg-slate-800">
                  {photos[0] ? <img src={photos[0].url} alt="" className="h-full w-full object-contain" /> : <span className="flex h-full items-center justify-center text-[40px] font-bold text-slate-200 dark:text-slate-700">{f.name.trim() ? f.name.trim().slice(0, 2).toUpperCase() : '?'}</span>}
                  {kind !== 'standard' && <span className="absolute left-2 top-2 rounded-md bg-violet-600 px-1.5 py-0.5 text-[10px] font-bold uppercase text-white">{kind === 'bundle' ? 'combo' : kind}</span>}
                  {multi && variants.length > 1 && <span className="absolute right-2 top-2 rounded-full bg-white/90 px-2 py-0.5 text-[11px] font-bold text-violet-700">{variants.length} variants</span>}
                  {f.is_favorite && <Star className="absolute bottom-2 right-2 h-4 w-4 fill-amber-400 text-amber-400" />}
                </div>
                <div className="p-3.5">
                  <p className={cls('line-clamp-2 text-[14.5px] font-semibold leading-snug', !f.name.trim() && 'text-slate-400')}>{f.name.trim() || 'Product name'}</p>
                  <p className="mt-0.5 text-[12px] text-slate-500">{[c.categoryById[f.sub_id || f.main_id]?.name, c.brands.find((b) => String(b.id) === String(f.brand_id))?.name].filter(Boolean).join(' · ') || '—'}</p>
                  <div className="mt-2 flex items-end justify-between gap-2">
                    <span className={cls('text-[19px] font-extrabold tabular-nums', prices.length ? 'text-ocean-600 dark:text-ocean-300' : 'text-slate-300')}>{priceText}</span>
                    {stockPreview !== null && <span className={cls('text-[12px] font-semibold', stockPreview > 0 ? 'text-emerald-600' : 'text-rose-500')}>{num(stockPreview)} {f.unit}</span>}
                  </div>
                </div>
              </div>

              <p className="mb-2.5 mt-6 text-[11.5px] font-bold uppercase tracking-wide text-slate-400">Ready to save?</p>
              <ul className="space-y-2 text-[13.5px]">
                {checks.map((x) => (
                  <li key={x.k} className="flex items-center gap-2.5">
                    {x.ok ? <span className="flex h-5 w-5 items-center justify-center rounded-full bg-emerald-500 text-white"><Check className="h-3.5 w-3.5" strokeWidth={3} /></span> : <span className={cls('h-5 w-5 rounded-full border-2', x.need ? 'border-rose-300' : 'border-slate-300 dark:border-slate-600')} />}
                    <span className={cls(!x.need && !x.ok && 'text-slate-500')}>{x.t}</span>
                    <span className={cls('ml-auto text-[11.5px]', x.ok ? (x.need ? 'font-semibold text-emerald-600' : 'text-slate-400') : x.need ? 'font-semibold text-rose-500' : 'text-slate-400')}>{x.ok ? (x.need ? 'done' : 'added') : x.need ? 'needed' : 'optional'}</span>
                  </li>
                ))}
              </ul>
              {loss && <p className="mt-3 flex items-center gap-1.5 rounded-xl bg-rose-50 px-3 py-2 text-[12px] font-semibold text-rose-700 dark:bg-rose-900/30 dark:text-rose-300"><AlertTriangle className="h-4 w-4" /> A selling price is below the buying price</p>}

              <div className="mt-6 rounded-2xl bg-ocean-50 p-3.5 text-[12.5px] leading-relaxed text-ocean-900 dark:bg-ocean-900/20 dark:text-ocean-200">
                <p className="mb-1 flex items-center gap-1.5 font-bold"><Lightbulb className="h-4 w-4" /> Tip</p>
                {isNew ? 'Scan the barcode first — if this product is already in BikriPro, it offers to open it instead of making a copy.' : 'Stock changes through Purchase, Stock Control or a sale — not here.'}
              </div>
              {f.pack_on && Number(f.pack_qty) > 1 && <p className="mt-3 flex items-center gap-1.5 text-[12px] text-slate-500"><Boxes className="h-3.5 w-3.5" /> 1 {f.pack_name} = {f.pack_qty} {f.unit}</p>}
            </aside>
          </div>
        )}

        {/* footer */}
        <div className="flex flex-wrap items-center gap-2 border-t border-slate-100 px-4 py-3 dark:border-slate-800 sm:gap-3 sm:px-7 sm:py-3.5">
          <Link to="/product-setup" onClick={onClose} className="hidden items-center gap-1.5 text-[13px] font-semibold text-slate-500 hover:text-ocean-600 sm:inline-flex"><Settings2 className="h-4 w-4" /> Product Setup</Link>
          <span className="ml-3 hidden items-center gap-1.5 text-[12px] text-slate-400 lg:inline-flex"><Keyboard className="h-3.5 w-3.5" /> <kbd className="rounded border border-slate-200 px-1 dark:border-slate-700">Enter</kbd> next box · <kbd className="rounded border border-slate-200 px-1 dark:border-slate-700">Ctrl</kbd>+<kbd className="rounded border border-slate-200 px-1 dark:border-slate-700">S</kbd> save</span>
          <span className="flex-1" />
          {id && <button type="button" className="btn-secondary h-11" onClick={() => duplicate(id)}><Copy className="h-4 w-4" /> Copy</button>}
          <button type="button" className="btn-secondary hidden h-11 px-5 sm:inline-flex" onClick={onClose}>Cancel</button>
          {isNew && <button type="button" className="h-11 rounded-xl border border-ocean-200 bg-ocean-50 px-4 text-[14px] font-semibold text-ocean-700 transition hover:bg-ocean-100 disabled:opacity-50 dark:border-ocean-800 dark:bg-ocean-900/30 dark:text-ocean-300 sm:px-5" disabled={busy || loading} onClick={() => save(true)}><span className="sm:hidden">Save + new</span><span className="hidden sm:inline">Save & add another</span></button>}
          <button type="button" className={cls('btn-primary h-11 px-6 shadow-pop', !ready && 'opacity-60')} disabled={busy || loading} onClick={() => save(false)}>{busy && <Spinner className="h-4 w-4 text-white" />} Save product</button>
        </div>
      </div>
      <CameraScanner open={!!scan.camera} onClose={() => setScan((s) => ({ ...s, camera: null }))}
        onCode={(code) => { const cam = scan.camera; setV(cam.row, 'barcode', code); if (cam.lookup) lookupBarcode(code); }} />
    </div>,
    document.body,
  );
}

function Switch({ on, onClick, label, tone = 'bg-ocean-600', disabled }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} disabled={disabled} onClick={onClick}
      className={cls('relative h-6 w-11 shrink-0 rounded-full transition disabled:opacity-40', on ? tone : 'bg-slate-300 dark:bg-slate-600')}>
      <span className={cls('absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all', on ? 'left-[22px]' : 'left-0.5')} />
    </button>
  );
}

/** One line of "More options": opens to show its fields, or is an on/off switch (fields show when on) */
function OptionRow({ k, open, onToggle, icon: Icon, tone, title, sub, toggle, children, disabled, disabledHint }) {
  const isOn = toggle ? toggle.on : !!open?.[k];
  return (
    <div className={cls(disabled && 'opacity-60')}>
      <div className={cls('flex items-center gap-3 px-5 py-3', !toggle && 'cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/40')} onClick={!toggle ? () => onToggle(k) : undefined}>
        <span className={cls('flex h-8 w-8 shrink-0 items-center justify-center rounded-lg', tone || 'bg-slate-100 text-slate-500 dark:bg-slate-800')}><Icon className="h-4 w-4" /></span>
        <div className="min-w-0 flex-1"><p className="text-[14px] font-semibold">{title}</p><p className="truncate text-[12px] text-slate-500">{disabled ? disabledHint : sub}</p></div>
        {toggle ? <Switch on={toggle.on && !disabled} disabled={disabled} label={title} onClick={() => toggle.set(!toggle.on)} />
          : <ChevronRight className={cls('h-4 w-4 text-slate-400 transition', isOn && 'rotate-90')} />}
      </div>
      {isOn && !disabled && children && <div className="px-5 pb-4 pl-16">{children}</div>}
    </div>
  );
}

/** What a combo contains: pick products, set how many of each. */
function BundleEditor({ items, onChange, cost, retail }) {
  const add = (p) => {
    if (p.kind && p.kind !== 'standard') return toast.error('Only normal products can go in a combo');
    if (p.track_serial) return toast.error('Products with serial numbers are sold on their own');
    onChange(items.some((x) => x.variant_id === p.variant_id) ? items.map((x) => (x.variant_id === p.variant_id ? { ...x, qty: Number(x.qty) + 1 } : x))
      : [...items, { variant_id: p.variant_id, name: p.name, label: variantLabel(p), qty: 1, purchase_price: p.purchase_price, retail_price: p.retail_price, stock_qty: p.stock_qty }]);
  };
  return (
    <div className="space-y-2">
      <ProductPicker onPick={add} placeholder="Add a product to this combo…" />
      {items.length === 0 ? <p className="rounded-xl border border-dashed border-slate-200 py-5 text-center text-[13px] text-slate-500 dark:border-slate-700">No products yet. A combo sells several products at one price and takes each one's stock.</p> : (
        <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 dark:divide-slate-800 dark:border-slate-700">
          {items.map((b, i) => (
            <div key={b.variant_id} className="flex items-center gap-3 px-3 py-2 text-sm">
              <span className="min-w-0 flex-1 truncate"><b>{b.name}</b>{b.label && <span className="text-slate-500"> · {b.label}</span>}<span className="block text-[11px] text-slate-400">{tk(b.retail_price)} · stock {num(b.stock_qty)}</span></span>
              <input type="number" min="1" step="any" className="input-sm no-spin w-20 text-right" value={b.qty} onChange={(e) => onChange(items.map((x, j) => (j === i ? { ...x, qty: e.target.value } : x)))} aria-label="How many" />
              <button type="button" className="rounded-md p-1 text-slate-400 hover:text-rose-500" onClick={() => onChange(items.filter((_, j) => j !== i))} aria-label="Remove"><X className="h-4 w-4" /></button>
            </div>
          ))}
        </div>
      )}
      {items.length > 0 && <p className="text-[11.5px] text-slate-500">Cost of the parts: <b>{tk(cost)}</b> · their prices add up to {tk(retail)}</p>}
    </div>
  );
}

/** Edit mode: stock in each branch, batches by expiry, serials, and who supplied it last at what price. */
function Insights({ data, variants, name, branchName }) {
  const multiBranch = data.branches.length > 1;
  const stockOf = (vid, bid) => Number(data.stock.find((s) => Number(s.variant_id) === Number(vid) && Number(s.branch_id) === Number(bid))?.qty || 0);
  const vById = Object.fromEntries(variants.filter((v) => v.id).map((v) => [v.id, v]));
  const box = 'rounded-2xl border border-slate-200/80 bg-white p-4 shadow-card dark:border-slate-800 dark:bg-slate-900';
  return (
    <div className="grid gap-3 lg:grid-cols-2">
      {multiBranch && (
        <div className={box}>
          <p className="mb-2 flex items-center gap-1.5 text-xs font-bold"><Building2 className="h-3.5 w-3.5 text-slate-400" /> Stock in each branch</p>
          <div className="overflow-x-auto"><table className="w-full text-xs">
            <thead><tr className="text-left text-slate-500"><th className="py-1 pr-2 font-semibold">Variant</th>{data.branches.map((b) => <th key={b.id} className="py-1 pl-2 text-right font-semibold">{b.name}</th>)}</tr></thead>
            <tbody>{variants.filter((v) => v.id).map((v) => <tr key={v.id} className="border-t border-slate-100 dark:border-slate-800"><td className="py-1 pr-2">{name(v)}</td>{data.branches.map((b) => <td key={b.id} className={cls('py-1 pl-2 text-right', stockOf(v.id, b.id) <= 0 && 'text-rose-500')}>{num(stockOf(v.id, b.id))}</td>)}</tr>)}</tbody>
          </table></div>
        </div>
      )}
      <div className={box}>
        <p className="mb-2 flex items-center gap-1.5 text-xs font-bold"><Truck className="h-3.5 w-3.5 text-slate-400" /> Last purchases</p>
        {!data.purchases.length ? <p className="text-xs text-slate-400">Not bought through Purchase yet.</p> : (
          <div className="space-y-1">{data.purchases.map((p, i) => (
            // eslint-disable-next-line react/no-array-index-key
            <div key={i} className="flex items-center justify-between gap-2 text-xs"><span className="min-w-0 truncate"><b>{p.supplier_name || '—'}</b> · {fmtDate(p.purchase_date)}{variants.length > 1 && vById[p.variant_id] ? ` · ${name(vById[p.variant_id])}` : ''}</span><span className="shrink-0 text-slate-500">{num(p.qty)} × {tk(p.unit_cost)}</span></div>
          ))}</div>
        )}
      </div>
      {data.batches.length > 0 && (
        <div className={box}>
          <p className="mb-2 flex items-center gap-1.5 text-xs font-bold"><CalendarClock className="h-3.5 w-3.5 text-slate-400" /> Batches in stock (sold earliest expiry first)</p>
          <div className="space-y-1">{data.batches.map((b) => <div key={b.id} className="flex justify-between text-xs"><span>{b.batch_no || 'No batch no.'}{variants.length > 1 && vById[b.variant_id] ? ` · ${name(vById[b.variant_id])}` : ''}</span><span className="text-slate-500">{b.expiry_date ? fmtDate(b.expiry_date) : 'No expiry'} · {num(b.qty)}</span></div>)}</div>
        </div>
      )}
      {data.serials.length > 0 && (
        <div className={box}>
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
      <span className="mb-1 block text-[11.5px] font-semibold text-slate-500">{label}</span>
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
