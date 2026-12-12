import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useDispatch, useSelector } from 'react-redux';
import {
  Settings2, FolderTree, FolderOpen, BadgeCheck, Ruler, Layers, Palette, Shirt, ArrowLeft, Plus, Pencil, Trash2,
  Check, X, Search, Package, Lightbulb, Store, Sparkles, CalendarClock,
} from 'lucide-react';
import { can } from '../components/layout/nav';
import toast from 'react-hot-toast';
import api from '../api/client';
import useCatalog from '../hooks/useCatalog';
import { PageHeader, Spinner } from '../components/ui';
import { cls } from '../utils/format';
import Select from '../components/ui/Select';
import { confirmDialog } from '../components/ui/Dialogs';
import ColorPicker from '../components/ui/ColorPicker';
import useProductSettings from '../hooks/useProductSettings';
import { SHOP_TYPES, shopType } from '../utils/shopPresets';
import { settingsLoaded } from '../store';

const TONES = {
  ocean: 'bg-ocean-50 text-ocean-600 dark:bg-ocean-900/30 dark:text-ocean-300',
  violet: 'bg-violet-50 text-violet-600 dark:bg-violet-900/30 dark:text-violet-300',
  amber: 'bg-amber-50 text-amber-600 dark:bg-amber-900/30 dark:text-amber-300',
  green: 'bg-emerald-50 text-emerald-600 dark:bg-emerald-900/30 dark:text-emerald-300',
  rose: 'bg-rose-50 text-rose-600 dark:bg-rose-900/30 dark:text-rose-300',
  sky: 'bg-sky-50 text-sky-600 dark:bg-sky-900/30 dark:text-sky-300',
  slate: 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300',
};

/**
 * Product Setup — the lists the product form picks from.
 * One card per list, four cards per row on wide screens.
 */
export default function ProductSetup() {
  const c = useCatalog();
  const ps = useProductSettings();

  const attrCrud = (kind) => ({
    save: async (v, id) => {
      if (id) await api.put(`/product-attributes/${kind}/${id}`, v); else await api.post(`/product-attributes/${kind}`, v);
      c.reloadAttrs();
    },
    remove: async (item) => { await api.delete(`/product-attributes/${kind}/${item.id}`); c.reloadAttrs(); },
  });
  const catCrud = {
    save: async (v, id) => {
      const body = { name: v.name, parent_id: v.parent_id || null };
      if (id) await api.put(`/categories/${id}`, body); else await api.post('/categories', body);
      c.reloadCategories();
    },
    remove: async (item) => { await api.delete(`/categories/${item.id}`); c.reloadCategories(); },
  };
  const brandCrud = {
    save: async (v, id) => { if (id) await api.put(`/brands/${id}`, v); else await api.post('/brands', v); c.reloadBrands(); },
    remove: async (item) => { await api.delete(`/brands/${item.id}`); c.reloadBrands(); },
  };
  const mainOptions = c.main.map((m) => ({ value: m.id, label: m.name }));

  return (
    <div>
      <PageHeader icon={Settings2} title="Product Setup" subtitle="Categories, brands, units, sizes, colours and variations used when adding products"
        actions={<Link to="/products" className="btn-secondary"><ArrowLeft className="h-4 w-4" /> Back to Products</Link>} />

      <ProductProfile c={c} />
      <ProductExtras />

      {c.loading && !c.categories.length ? <div className="flex justify-center py-16"><Spinner /></div> : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <SetupCard title="Category" icon={FolderTree} tone="ocean" placeholder="e.g. Shirt"
            items={c.main.map((m) => ({ ...m, meta: `${m.sub_count || 0} sub · ${m.product_count || 0} products` }))}
            confirmText={(i) => `Delete category "${i.name}"? Its sub-categories become main categories and its products become uncategorised.`}
            {...catCrud} />

          <SetupCard title="Sub Category" icon={FolderOpen} tone="violet" placeholder="e.g. Formal"
            hint={mainOptions.length ? null : 'Add a category first.'}
            extra={{ key: 'parent_id', type: 'select', placeholder: 'Parent category', options: mainOptions, required: true }}
            items={c.subs.map((s) => ({ ...s, meta: `${s.parent_name} · ${s.product_count || 0} products` }))}
            groupBy={(i) => i.parent_name}
            confirmText={(i) => `Delete sub-category "${i.name}"? Its products become uncategorised.`}
            {...catCrud} />

          <SetupCard title="Brand" icon={BadgeCheck} tone="amber" placeholder="e.g. Easy, Yellow"
            items={c.brands.map((b) => ({ ...b, meta: `${b.product_count || 0} products` }))}
            confirmText={(i) => `Delete brand "${i.name}"? Its products will have no brand.`}
            {...brandCrud} />

          <SetupCard title="Unit Type" icon={Ruler} tone="green" placeholder="e.g. Piece"
            extra={{ key: 'value', placeholder: 'Short (pcs)', width: 'w-24' }}
            items={c.units.map((u) => ({ ...u, meta: u.value }))}
            {...attrCrud('unit')} />

          <SetupCard title={ps.l1} icon={Shirt} tone="sky" placeholder={ps.l1 === 'Size' ? 'e.g. XL, 32, 50 ml' : `Add a ${ps.l1.toLowerCase()}`}
            items={c.sizes} chips
            {...attrCrud('size')} />

          <SetupCard title={ps.l2} icon={Palette} tone="rose" placeholder={ps.l2 === 'Colour' ? 'e.g. Navy' : `Add a ${ps.l2.toLowerCase()}`}
            extra={{ key: 'value', type: 'color', default: '#1e3a8a' }}
            items={c.colors.map((x) => ({ ...x, swatch: x.value }))} chips
            {...attrCrud('color')} />

          <SetupCard title="Variation" icon={Layers} tone="slate" placeholder="Set name, e.g. Pant waist"
            extra={{ key: 'value', placeholder: 'Values: 28, 30, 32, 34', required: true, block: true }}
            hint={`A ready-made set of ${ps.l1s.toLowerCase()}. Pick it in the product form to create all variants in one click.`}
            items={c.variations.map((v) => ({ ...v, meta: v.value }))}
            {...attrCrud('variation')} />

          <HowItWorks ps={ps} counts={{ categories: c.main.length, subs: c.subs.length, brands: c.brands.length, sizes: c.sizes.length, colors: c.colors.length }} />
        </div>
      )}
    </div>
  );
}

/** One list card: add / inline edit / delete, with search when the list grows. */
function SetupCard({ title, icon: Icon, tone, placeholder, extra, items, save, remove, hint, chips = false, groupBy, confirmText }) {
  const blank = () => ({ name: '', [extra?.key || '_']: extra?.default || '' });
  const [form, setForm] = useState(blank);
  const [editId, setEditId] = useState(null);
  const [busy, setBusy] = useState(false);
  const [q, setQ] = useState('');

  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    return s ? items.filter((i) => `${i.name} ${i.meta || ''}`.toLowerCase().includes(s)) : items;
  }, [items, q]);

  const reset = () => { setForm(blank()); setEditId(null); };
  const submit = async (e) => {
    e?.preventDefault();
    if (!form.name.trim()) return toast.error(`Enter a ${title.toLowerCase()} name`);
    if (extra?.required && !String(form[extra.key] || '').trim()) return toast.error(extra.type === 'select' ? `Choose the ${extra.placeholder.toLowerCase()}` : `Enter ${extra.placeholder.toLowerCase()}`);
    setBusy(true);
    try {
      await save(form, editId);
      toast.success(editId ? `${title} updated` : `${title} added`);
      reset();
    } catch (err) { toast.error(err.message); } finally { setBusy(false); }
  };
  const startEdit = (i) => {
    setEditId(i.id);
    setForm({ name: i.name, ...(extra ? { [extra.key]: i[extra.key] ?? extra.default ?? '' } : {}) });
  };
  const del = async (i) => {
    if (!(await confirmDialog({ title: confirmText ? confirmText(i) : `Delete "${i.name}"?`, danger: true }))) return;
    try { await remove(i); toast.success('Deleted'); if (editId === i.id) reset(); } catch (err) { toast.error(err.message); }
  };

  const extraInput = extra && (
    extra.type === 'select' ? (
      <Select className={cls('input-sm', extra.block ? 'w-full' : 'w-full')} value={form[extra.key] || ''} onChange={(e) => setForm({ ...form, [extra.key]: e.target.value })}>
        <option value="">{extra.placeholder}…</option>
        {extra.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </Select>
    ) : extra.type === 'color' ? (
      <ColorPicker value={form[extra.key] || extra.default} onChange={(e) => setForm({ ...form, [extra.key]: e.target.value })} />
    ) : (
      <input className={cls('input-sm', extra.block ? 'w-full' : extra.width || 'w-28 shrink-0')} placeholder={extra.placeholder} value={form[extra.key] || ''} onChange={(e) => setForm({ ...form, [extra.key]: e.target.value })} />
    )
  );

  let lastGroup = null;
  return (
    <div className="card flex h-[25rem] flex-col overflow-hidden">
      <div className="flex items-center gap-3 border-b border-slate-100 px-4 py-3 dark:border-slate-800">
        <div className={cls('rounded-xl p-2', TONES[tone])}><Icon className="h-4 w-4" /></div>
        <p className="flex-1 font-bold">{title}</p>
        <span className="badge bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300">{items.length}</span>
      </div>

      <form onSubmit={submit} className={cls('space-y-2 px-4 py-3', editId && 'bg-ocean-50/60 dark:bg-ocean-950/30')}>
        {editId && <p className="text-[11px] font-semibold uppercase tracking-wide text-ocean-600 dark:text-ocean-300">Editing</p>}
        {extra?.type === 'select' && extraInput}
        <div className="flex gap-2">
          <input className="input-sm min-w-0 flex-1" placeholder={placeholder} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          {extra && extra.type !== 'select' && !extra.block && extraInput}
          {!extra?.block && <SubmitButtons busy={busy} editId={editId} onCancel={reset} />}
        </div>
        {extra?.block && <div className="flex gap-2">{extraInput}<SubmitButtons busy={busy} editId={editId} onCancel={reset} /></div>}
        {hint && <p className="text-[11px] leading-snug text-slate-400">{hint}</p>}
      </form>

      {items.length > 8 && (
        <div className="px-4 pb-2">
          <div className="relative"><Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" /><input className="input-sm pl-8 text-xs" placeholder={`Search ${title.toLowerCase()}…`} value={q} onChange={(e) => setQ(e.target.value)} /></div>
        </div>
      )}

      <div className="flex-1 overflow-y-auto px-2 pb-2">
        {shown.length === 0 && <p className="px-2 py-6 text-center text-xs text-slate-400">{items.length ? 'No match' : `No ${title.toLowerCase()} yet`}</p>}
        {chips ? (
          <div className="flex flex-wrap gap-1.5 px-2 pt-1">
            {shown.map((i) => (
              <span key={i.id} className={cls('group inline-flex items-center gap-1.5 rounded-full border py-1 pl-2.5 pr-1 text-xs font-medium', editId === i.id ? 'border-ocean-400 bg-ocean-50 dark:bg-ocean-900/40' : 'border-slate-200 dark:border-slate-700')}>
                {i.swatch && <span className="h-3 w-3 rounded-full border border-black/10" style={{ background: i.swatch }} />}
                <button type="button" onClick={() => startEdit(i)} className="hover:text-ocean-600">{i.name}</button>
                <button type="button" onClick={() => del(i)} className="rounded-full p-0.5 text-slate-300 hover:bg-rose-50 hover:text-rose-500 dark:hover:bg-rose-900/30" aria-label={`Delete ${i.name}`}><X className="h-3 w-3" /></button>
              </span>
            ))}
          </div>
        ) : shown.map((i) => {
          const g = groupBy?.(i);
          const head = groupBy && g !== lastGroup ? <p key={`g-${g}`} className="px-2 pb-1 pt-2 text-[10px] font-bold uppercase tracking-wider text-slate-400">{g}</p> : null;
          lastGroup = g;
          return (
            <div key={i.id}>
              {head}
              <div className={cls('group flex items-center gap-2 rounded-lg px-2 py-1.5 text-sm hover:bg-slate-50 dark:hover:bg-slate-800/60', editId === i.id && 'bg-ocean-50 dark:bg-ocean-900/30')}>
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium">{i.name}</p>
                  {i.meta && !groupBy && <p className="truncate text-[11px] text-slate-400">{i.meta}</p>}
                  {i.meta && groupBy && <p className="truncate text-[11px] text-slate-400">{i.product_count || 0} products</p>}
                </div>
                <button type="button" className="rounded-md p-1 text-slate-400 opacity-60 hover:bg-white hover:text-ocean-600 group-hover:opacity-100 dark:hover:bg-slate-700" onClick={() => startEdit(i)} aria-label={`Edit ${i.name}`}><Pencil className="h-3.5 w-3.5" /></button>
                <button type="button" className="rounded-md p-1 text-slate-400 opacity-60 hover:bg-white hover:text-rose-500 group-hover:opacity-100 dark:hover:bg-slate-700" onClick={() => del(i)} aria-label={`Delete ${i.name}`}><Trash2 className="h-3.5 w-3.5" /></button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function SubmitButtons({ busy, editId, onCancel }) {
  return (
    <>
      <button type="submit" className="btn-primary btn-sm shrink-0 px-2.5" disabled={busy} aria-label={editId ? 'Save' : 'Add'}>
        {busy ? <Spinner className="h-3.5 w-3.5 text-white" /> : editId ? <Check className="h-4 w-4" /> : <Plus className="h-4 w-4" />}
      </button>
      {editId && <button type="button" className="btn-secondary btn-sm shrink-0 px-2.5" onClick={onCancel} aria-label="Cancel edit"><X className="h-4 w-4" /></button>}
    </>
  );
}

function HowItWorks({ counts, ps }) {
  return (
    <div className="card flex h-[25rem] flex-col justify-between bg-gradient-to-br from-ocean-600 to-ocean-800 p-5 text-white dark:from-ocean-700 dark:to-slate-900">
      <div>
        <div className="mb-3 inline-flex rounded-xl bg-white/15 p-2"><Lightbulb className="h-5 w-5" /></div>
        <p className="text-lg font-bold">How it is used</p>
        <ul className="mt-3 space-y-2 text-sm text-white/85">
          <li>• Category, Sub Category, Brand and Unit appear as drop-downs in <b>New product</b>.</li>
          <li>• {ps.l1s} and {ps.l2s} appear as one-tap chips to generate variants.</li>
          <li>• A Variation set fills all its {ps.l1s.toLowerCase()} at once.</li>
          <li>• Everything here also powers the Products filter.</li>
        </ul>
      </div>
      <div>
        <div className="mb-4 grid grid-cols-3 gap-2 text-center">
          {[['Categories', counts.categories + counts.subs], ['Brands', counts.brands], [ps.l1s, counts.sizes]].map(([l, n]) => (
            <div key={l} className="rounded-xl bg-white/10 py-2"><p className="text-xl font-extrabold">{n}</p><p className="text-[11px] text-white/70">{l}</p></div>
          ))}
        </div>
        <Link to="/products" className="btn w-full bg-white text-ocean-700 hover:bg-ocean-50"><Package className="h-4 w-4" /> Go to Products</Link>
      </div>
    </div>
  );
}

/**
 * How this shop's products vary: kind of shop, names of the two variation columns, expiry tracking —
 * plus an optional one-tap starter list for the kind of shop (a new shop starts empty).
 */
function ProductProfile({ c }) {
  const dispatch = useDispatch();
  const settings = useSelector((st) => st.settings.data) || {};
  const admin = can(useSelector((st) => st.auth.user), 'settings'); // the shop's product profile is saved in Shop Setup
  const ps = useProductSettings();
  const [f, setF] = useState(null);
  const [busy, setBusy] = useState(false);
  const [adding, setAdding] = useState(false);
  useEffect(() => {
    setF({ business_type: ps.businessType, variant_label_1: ps.l1, variant_label_2: ps.l2, track_expiry: ps.trackExpiry ? '1' : '0', expiry_alert_days: String(ps.expiryDays) });
  }, [ps.businessType, ps.l1, ps.l2, ps.trackExpiry, ps.expiryDays]);
  if (!f) return null;
  const type = shopType(f.business_type);
  const changed = f.business_type !== ps.businessType || f.variant_label_1 !== ps.l1 || f.variant_label_2 !== ps.l2 || (f.track_expiry === '1') !== ps.trackExpiry || Number(f.expiry_alert_days) !== ps.expiryDays;

  const pickType = (id) => {
    const t = shopType(id);
    setF((x) => ({ ...x, business_type: id, ...(t ? { variant_label_1: t.labels[0], variant_label_2: t.labels[1], track_expiry: t.expiry ? '1' : x.track_expiry } : {}) }));
  };
  const save = async () => {
    const body = { ...f, variant_label_1: f.variant_label_1.trim() || 'Size', variant_label_2: f.variant_label_2.trim() || 'Colour', expiry_alert_days: String(Math.max(1, Number(f.expiry_alert_days) || 30)) };
    setBusy(true);
    try { await api.put('/settings', body); dispatch(settingsLoaded({ ...settings, ...body })); toast.success('Saved'); } catch (e) { toast.error(e.message); } finally { setBusy(false); }
  };

  // What the starter list would add (only what is not there yet)
  const have = (list, name) => list.some((x) => x.name.toLowerCase() === String(name).toLowerCase());
  const plan = type ? {
    units: type.units.filter(([n]) => !have(c.units, n)),
    sizes: type.sizes.filter((n) => !have(c.sizes, n)),
    colors: type.colors.filter(([n]) => !have(c.colors, n)),
    sets: type.sets.filter(([n]) => !have(c.variations, n)),
    categories: type.categories.filter((n) => !have(c.main, n)),
  } : null;
  const planCount = plan ? Object.values(plan).reduce((a, l) => a + l.length, 0) : 0;
  const addStarter = async () => {
    const lines = [
      plan.categories.length && `${plan.categories.length} categories: ${plan.categories.slice(0, 5).join(', ')}${plan.categories.length > 5 ? '…' : ''}`,
      plan.units.length && `${plan.units.length} units: ${plan.units.map((u) => u[0]).join(', ')}`,
      plan.sizes.length && `${plan.sizes.length} ${ps.l1s.toLowerCase()}: ${plan.sizes.slice(0, 6).join(', ')}${plan.sizes.length > 6 ? '…' : ''}`,
      plan.colors.length && `${plan.colors.length} ${ps.l2s.toLowerCase()}: ${plan.colors.slice(0, 6).map((x) => x[0]).join(', ')}${plan.colors.length > 6 ? '…' : ''}`,
      plan.sets.length && `${plan.sets.length} variation sets`,
    ].filter(Boolean);
    if (!(await confirmDialog({ title: `Add the ${type.label.toLowerCase()} starter lists?`, message: `${lines.join('\n')}\n\nYou can edit or delete any of them afterwards.`, confirmText: 'Add them' }))) return;
    setAdding(true);
    try {
      let i = 0;
      for (const [name, value] of plan.units) await api.post('/product-attributes/unit', { name, value, sort_order: ++i });
      i = 0; for (const name of plan.sizes) await api.post('/product-attributes/size', { name, sort_order: c.sizes.length + ++i });
      i = 0; for (const [name, value] of plan.colors) await api.post('/product-attributes/color', { name, value, sort_order: c.colors.length + ++i });
      i = 0; for (const [name, value] of plan.sets) await api.post('/product-attributes/variation', { name, value, sort_order: c.variations.length + ++i });
      for (const name of plan.categories) await api.post('/categories', { name });
      c.reload();
      toast.success(`${planCount} items added`);
    } catch (e) { toast.error(e.message); c.reload(); } finally { setAdding(false); }
  };

  return (
    <div className="card mb-4 p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <p className="flex items-center gap-2 font-bold"><span className={cls('rounded-xl p-2', TONES.ocean)}><Store className="h-4 w-4" /></span> How your products vary</p>
        {!admin && <p className="text-xs text-slate-500">Only the owner (admin) can change these.</p>}
      </div>
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.3fr)_auto] xl:items-end">
        <label className="block">
          <span className="label">Kind of shop</span>
          <Select className="input" value={f.business_type} disabled={!admin} placeholder="Choose your kind of shop" onChange={(e) => pickType(e.target.value)}>
            <option value="">Not set</option>
            {SHOP_TYPES.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
          </Select>
        </label>
        <label className="block">
          <span className="label">First variation name</span>
          <input className="input" disabled={!admin} value={f.variant_label_1} maxLength={20} placeholder="Size" onChange={(e) => setF({ ...f, variant_label_1: e.target.value })} />
        </label>
        <label className="block">
          <span className="label">Second variation name</span>
          <input className="input" disabled={!admin} value={f.variant_label_2} maxLength={20} placeholder="Colour" onChange={(e) => setF({ ...f, variant_label_2: e.target.value })} />
        </label>
        <div>
          <span className="label">Expiry dates</span>
          <div className="flex h-[42px] items-center gap-3">
            <label className="inline-flex cursor-pointer items-center gap-2 text-sm">
              <input type="checkbox" className="accent-ocean-600" disabled={!admin} checked={f.track_expiry === '1'} onChange={(e) => setF({ ...f, track_expiry: e.target.checked ? '1' : '0' })} />
              <CalendarClock className="h-4 w-4 text-slate-400" /> Track expiry &amp; batch
            </label>
            {f.track_expiry === '1' && (
              <label className="inline-flex items-center gap-1.5 text-xs text-slate-500">warn
                <input className="input-sm w-14 text-center" disabled={!admin} inputMode="numeric" value={f.expiry_alert_days} onChange={(e) => setF({ ...f, expiry_alert_days: e.target.value.replace(/\D/g, '') })} /> days before
              </label>
            )}
          </div>
        </div>
        {admin && <button type="button" className="btn-primary" disabled={busy || !changed} onClick={save}>{busy ? <Spinner className="h-4 w-4 text-white" /> : <Check className="h-4 w-4" />} Save</button>}
      </div>
      <p className="mt-2 text-xs text-slate-500">
        The two variation names are the columns of every product with variations — e.g. Size × Colour for clothes, Size × Shade for cosmetics, Model × Colour for phone accessories. The second one can carry a colour swatch.
        Products without variations (a single item with one price) need neither.
      </p>
      {admin && type && planCount > 0 && !changed && (
        <div className="mt-3 flex flex-wrap items-center gap-3 rounded-xl bg-ocean-50 px-3 py-2.5 text-sm dark:bg-ocean-950/40">
          <Sparkles className="h-4 w-4 text-ocean-600" />
          <span className="min-w-0 flex-1 text-ocean-900 dark:text-ocean-200">Quick start: add common categories, units, {ps.l1s.toLowerCase()} and {ps.l2s.toLowerCase()} for a {type.label.toLowerCase()} shop ({planCount} items). Optional — nothing is added unless you press the button.</span>
          <button type="button" className="btn-secondary btn-sm" disabled={adding} onClick={addStarter}>{adding ? <Spinner className="h-4 w-4" /> : <Plus className="h-4 w-4" />} Add starter lists</button>
        </div>
      )}
    </div>
  );
}

/** Extra fields on every product (Fabric, Origin, Model no…) and weighing-scale labels. */
function ProductExtras() {
  const dispatch = useDispatch();
  const settings = useSelector((st) => st.settings.data) || {};
  const admin = can(useSelector((st) => st.auth.user), 'settings');
  const init = () => ({ product_fields: settings.product_fields || '', scale_barcode: settings.scale_barcode || '0', scale_prefix: settings.scale_prefix || '2', scale_mode: settings.scale_mode || 'weight', scale_price_decimals: settings.scale_price_decimals || '0' });
  const [f, setF] = useState(init);
  const [busy, setBusy] = useState(false);
  useEffect(() => { setF(init()); }, [settings.product_fields, settings.scale_barcode, settings.scale_prefix, settings.scale_mode, settings.scale_price_decimals]); // eslint-disable-line react-hooks/exhaustive-deps
  const changed = Object.entries(init()).some(([k, v]) => String(f[k]) !== String(v));
  const fields = f.product_fields.split(',').map((x) => x.trim()).filter(Boolean);
  const save = async () => {
    const body = { ...f, product_fields: [...new Set(fields)].join(', '), scale_prefix: (f.scale_prefix.replace(/\D/g, '') || '2').slice(0, 2) };
    setBusy(true);
    try { await api.put('/settings', body); dispatch(settingsLoaded({ ...settings, ...body })); toast.success('Saved'); } catch (e) { toast.error(e.message); } finally { setBusy(false); }
  };
  const ex = `${f.scale_prefix || '2'}00123${f.scale_mode === 'price' ? '01500' : '01250'}7`;
  return (
    <div className="card mb-4 grid gap-5 p-4 lg:grid-cols-2">
      <div>
        <p className="mb-1 font-bold">Extra product details</p>
        <p className="mb-2 text-xs text-slate-500">Fields every product form shows under "More details" — searchable in Products. Comma separated.</p>
        <input className="input" disabled={!admin} value={f.product_fields} placeholder="e.g. Fabric, Origin, Model no, Material" onChange={(e) => setF({ ...f, product_fields: e.target.value })} />
        {fields.length > 0 && <div className="mt-2 flex flex-wrap gap-1.5">{fields.map((x) => <span key={x} className="chip py-0.5">{x}</span>)}</div>}
      </div>
      <div>
        <label className="mb-1 flex cursor-pointer items-center gap-2 font-bold"><input type="checkbox" className="accent-ocean-600" disabled={!admin} checked={f.scale_barcode === '1'} onChange={(e) => setF({ ...f, scale_barcode: e.target.checked ? '1' : '0' })} /> Weighing-scale labels</label>
        <p className="mb-2 text-xs text-slate-500">For shops that weigh rice, sweets, fish or meat on a label-printing scale: the POS reads the product and its weight (or price) from the label.</p>
        {f.scale_barcode === '1' && (
          <div className="grid grid-cols-3 gap-2">
            <label><span className="label">Starts with</span><input className="input-sm" disabled={!admin} inputMode="numeric" maxLength={2} value={f.scale_prefix} onChange={(e) => setF({ ...f, scale_prefix: e.target.value })} /></label>
            <label><span className="label">Label holds</span>
              <Select className="input-sm" disabled={!admin} value={f.scale_mode} onChange={(e) => setF({ ...f, scale_mode: e.target.value })}><option value="weight">Weight (grams)</option><option value="price">Price</option></Select>
            </label>
            {f.scale_mode === 'price' ? <label><span className="label">Price decimals</span><Select className="input-sm" disabled={!admin} value={f.scale_price_decimals} onChange={(e) => setF({ ...f, scale_price_decimals: e.target.value })}><option value="0">৳ 150 → 00150</option><option value="2">৳ 1.50 → 00150</option></Select></label> : <span />}
            <p className="col-span-3 text-[11px] text-slate-500">Label <code className="rounded bg-slate-100 px-1 dark:bg-slate-800">{ex}</code> = prefix {f.scale_prefix || '2'} · item code 00123 (the product's barcode) · {f.scale_mode === 'price' ? 'price 01500' : 'weight 01250 g = 1.25 kg'} · check digit.</p>
          </div>
        )}
      </div>
      {admin && changed && <div className="lg:col-span-2"><button type="button" className="btn-primary" disabled={busy} onClick={save}>{busy ? <Spinner className="h-4 w-4 text-white" /> : <Check className="h-4 w-4" />} Save</button></div>}
    </div>
  );
}
