/**
 * Shop Setup → Shop profile: what kind of shop this is, and so which parts of the product form it uses.
 * Picking a kind of shop sets the recommended switches, the two variation names and the extra product fields
 * (all still changeable here). The product form then shows only what is switched on — a product that already
 * uses something switched off keeps showing it, so nothing is lost.
 */
import { useEffect, useState } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import {
  Shirt, Sparkles, Footprints, ShoppingBasket, Smartphone, Pill, Store, Check, X, Layers, Hash, CalendarClock, Boxes, Scale,
  Tags, Plus, Wand2, Stethoscope, RotateCcw,
} from 'lucide-react';
import toast from 'react-hot-toast';
import api from '../../api/client';
import useCatalog from '../../hooks/useCatalog';
import { Spinner } from '../ui';
import Select from '../ui/Select';
import { confirmDialog } from '../ui/Dialogs';
import { can } from '../layout/nav';
import { cls } from '../../utils/format';
import { SHOP_TYPES, FEATURES, MEDICINE_FIELDS, shopType } from '../../utils/shopPresets';
import { settingsLoaded } from '../../store';

const ICONS = { shirt: Shirt, sparkles: Sparkles, footprints: Footprints, 'shopping-basket': ShoppingBasket, smartphone: Smartphone, pill: Pill, store: Store };
const FEAT_ICON = { variants: Layers, serial: Hash, expiry: CalendarClock, packs: Boxes, weight: Scale };
const KEYS = ['business_type', 'variant_label_1', 'variant_label_2', 'track_expiry', 'expiry_alert_days', 'feat_variants', 'feat_serial', 'feat_packs', 'feat_weight', 'product_fields', 'scale_barcode', 'scale_prefix', 'scale_mode', 'scale_price_decimals'];
const list = (s) => String(s || '').split(',').map((x) => x.trim()).filter(Boolean);

/** The switch value that is in force: the saved one, else the kind of shop's default, else on */
const featOn = (f, key) => {
  const meta = FEATURES.find((x) => x.key === key);
  const v = f[meta.setting];
  if (v === '1') return true;
  if (v === '0') return false;
  const t = shopType(f.business_type);
  return t ? !!t.feat?.[key] : true;
};

export default function ShopProfile() {
  const dispatch = useDispatch();
  const settings = useSelector((st) => st.settings.data) || {};
  const admin = can(useSelector((st) => st.auth.user), 'settings');
  const c = useCatalog(true);
  const init = () => Object.fromEntries(KEYS.map((k) => [k, settings[k] ?? '']));
  const [f, setF] = useState(init);
  const [busy, setBusy] = useState(false);
  const [adding, setAdding] = useState(false);
  const [field, setField] = useState('');
  useEffect(() => { setF(init()); }, [settings]); // eslint-disable-line react-hooks/exhaustive-deps
  const changed = KEYS.some((k) => String(f[k] ?? '') !== String(settings[k] ?? ''));
  const type = shopType(f.business_type);
  const fields = list(f.product_fields);

  const pick = (id) => {
    if (!admin) return;
    const t = shopType(id);
    const old = shopType(f.business_type);
    // extra fields: the old kind's suggestions go, the shop's own ones stay, the new kind's are added
    const own = fields.filter((x) => !(old?.fields || []).includes(x));
    setF((x) => ({
      ...x, business_type: id, variant_label_1: t.labels[0], variant_label_2: t.labels[1],
      track_expiry: t.feat.expiry ? '1' : '0', feat_variants: t.feat.variants ? '1' : '0', feat_serial: t.feat.serial ? '1' : '0',
      feat_packs: t.feat.packs ? '1' : '0', feat_weight: t.feat.weight ? '1' : '0',
      scale_barcode: t.feat.weight ? x.scale_barcode : '0',
      product_fields: [...new Set([...own, ...t.fields])].join(', '),
    }));
  };
  const setFeat = (key, on) => {
    const meta = FEATURES.find((x) => x.key === key);
    setF((x) => ({ ...x, [meta.setting]: on ? '1' : '0', ...(key === 'weight' && !on ? { scale_barcode: '0' } : {}) }));
  };
  const addField = () => {
    const add = list(field).filter((x) => !fields.some((y) => y.toLowerCase() === x.toLowerCase()) && !MEDICINE_FIELDS.includes(x));
    if (add.length) setF((x) => ({ ...x, product_fields: [...fields, ...add].join(', ') }));
    setField('');
  };
  const save = async () => {
    const body = Object.fromEntries(KEYS.map((k) => [k, f[k] ?? '']));
    body.variant_label_1 = String(body.variant_label_1).trim() || 'Size';
    body.variant_label_2 = String(body.variant_label_2).trim() || 'Colour';
    body.expiry_alert_days = String(Math.max(1, Number(body.expiry_alert_days) || 30));
    body.scale_prefix = (String(body.scale_prefix).replace(/\D/g, '') || '2').slice(0, 2);
    // the switches are saved as they are now, so they no longer change with the kind of shop by themselves
    for (const m of FEATURES) if (m.setting !== 'track_expiry') body[m.setting] = featOn(f, m.key) ? '1' : '0';
    setBusy(true);
    try { await api.put('/settings', body); dispatch(settingsLoaded({ ...settings, ...body })); toast.success('Shop profile saved'); } catch (e) { toast.error(e.message); } finally { setBusy(false); }
  };

  // ---------- starter lists (optional) ----------
  const have = (arr, name) => arr.some((x) => x.name.toLowerCase() === String(name).toLowerCase());
  const plan = type && !c.loading ? {
    units: type.units.filter(([n]) => !have(c.units, n)),
    sizes: featOn(f, 'variants') ? type.sizes.filter((n) => !have(c.sizes, n)) : [],
    colors: featOn(f, 'variants') ? type.colors.filter(([n]) => !have(c.colors, n)) : [],
    sets: featOn(f, 'variants') ? type.sets.filter(([n]) => !have(c.variations, n)) : [],
    categories: type.categories.filter((n) => !have(c.main, n)),
  } : null;
  const planCount = plan ? Object.values(plan).reduce((a, l) => a + l.length, 0) : 0;
  const addStarter = async () => {
    const lines = [
      plan.categories.length && `${plan.categories.length} categories: ${plan.categories.slice(0, 5).join(', ')}${plan.categories.length > 5 ? '…' : ''}`,
      plan.units.length && `${plan.units.length} units: ${plan.units.map((u) => u[0]).join(', ')}`,
      plan.sizes.length && `${plan.sizes.length} ${f.variant_label_1.toLowerCase()}s: ${plan.sizes.slice(0, 6).join(', ')}${plan.sizes.length > 6 ? '…' : ''}`,
      plan.colors.length && `${plan.colors.length} ${f.variant_label_2.toLowerCase()}s: ${plan.colors.slice(0, 6).map((x) => x[0]).join(', ')}${plan.colors.length > 6 ? '…' : ''}`,
      plan.sets.length && `${plan.sets.length} ${f.variant_label_1.toLowerCase()} sets`,
    ].filter(Boolean);
    if (!(await confirmDialog({ title: `Add the ${type.label.toLowerCase()} starter lists?`, message: `${lines.join('\n')}\n\nYou can edit or delete any of them afterwards in Product Setup.`, confirmText: 'Add them' }))) return;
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

  const shows = FEATURES.filter((m) => featOn(f, m.key));
  const hides = FEATURES.filter((m) => !featOn(f, m.key));
  const ex = `${f.scale_prefix || '2'}00123${f.scale_mode === 'price' ? '01500' : '01250'}7`;

  return (
    <div className="space-y-4">
      {/* 1 · kind of shop */}
      <div className="card p-5">
        <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="text-[16px] font-bold">What kind of shop is this?</h3>
            <p className="text-sm text-slate-500">BikriPro shows only what your kind of shop needs — in the product form, the POS and the starter lists. You can fine-tune everything below.</p>
          </div>
          {!admin && <p className="rounded-lg bg-slate-100 px-2.5 py-1 text-xs text-slate-500 dark:bg-slate-800">Only the owner can change the shop profile</p>}
        </div>
        <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
          {SHOP_TYPES.map((t) => {
            const Icon = ICONS[t.icon] || Store;
            const on = f.business_type === t.id;
            return (
              <button type="button" key={t.id} disabled={!admin} onClick={() => pick(t.id)} aria-pressed={on}
                className={cls('relative flex items-start gap-3 rounded-2xl border p-3.5 text-left transition disabled:cursor-default',
                  on ? 'border-ocean-500 bg-ocean-50 ring-4 ring-ocean-100 dark:bg-ocean-950/40 dark:ring-ocean-900/50' : 'border-slate-200 hover:border-ocean-300 hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800/50')}>
                <span className={cls('flex h-10 w-10 shrink-0 items-center justify-center rounded-xl', on ? 'bg-ocean-600 text-white' : 'bg-slate-100 text-slate-500 dark:bg-slate-800')}><Icon className="h-5 w-5" /></span>
                <span className="min-w-0">
                  <span className="block text-[14px] font-bold">{t.label}</span>
                  <span className="block text-[12px] leading-snug text-slate-500">{t.blurb}</span>
                </span>
                {on && <span className="absolute right-2.5 top-2.5 flex h-5 w-5 items-center justify-center rounded-full bg-ocean-600 text-white"><Check className="h-3 w-3" strokeWidth={3} /></span>}
              </button>
            );
          })}
        </div>
      </div>

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_340px]">
        <div className="space-y-4">
          {/* 2 · switches */}
          <div className="card overflow-hidden">
            <div className="border-b border-slate-100 px-5 py-3.5 dark:border-slate-800">
              <h3 className="font-bold">What the product form asks for</h3>
              <p className="text-xs text-slate-500">{type ? `Recommended for ${type.label.toLowerCase()} is already set — change any switch you like.` : 'Choose your kind of shop above, or set the switches yourself.'}</p>
            </div>
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {FEATURES.map((m) => {
                const Icon = FEAT_ICON[m.key];
                const on = featOn(f, m.key);
                const rec = type ? !!type.feat[m.key] : null;
                return (
                  <div key={m.key} className="px-5 py-3.5">
                    <div className="flex items-center gap-3">
                      <span className={cls('flex h-9 w-9 shrink-0 items-center justify-center rounded-xl', on ? 'bg-ocean-50 text-ocean-600 dark:bg-ocean-900/30' : 'bg-slate-100 text-slate-400 dark:bg-slate-800')}><Icon className="h-[18px] w-[18px]" /></span>
                      <div className="min-w-0 flex-1">
                        <p className="flex flex-wrap items-center gap-2 text-[14px] font-semibold">{m.title}
                          {rec !== null && rec !== on && <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10.5px] font-bold text-amber-700 dark:bg-amber-900/40 dark:text-amber-300">changed from the {type.label.split(' ')[0].toLowerCase()} default</span>}
                        </p>
                        <p className="text-[12px] text-slate-500">{m.hint}</p>
                      </div>
                      <button type="button" role="switch" aria-checked={on} aria-label={m.title} disabled={!admin}
                        onClick={() => (m.key === 'expiry' ? setF((x) => ({ ...x, track_expiry: on ? '0' : '1' })) : setFeat(m.key, !on))}
                        className={cls('relative h-6 w-11 shrink-0 rounded-full transition disabled:opacity-50', on ? 'bg-ocean-600' : 'bg-slate-300 dark:bg-slate-600')}>
                        <span className={cls('absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all', on ? 'left-[22px]' : 'left-0.5')} />
                      </button>
                    </div>
                    {on && m.key === 'variants' && (
                      <div className="ml-12 mt-3 grid max-w-md grid-cols-2 gap-2">
                        <label><span className="mb-1 block text-[11.5px] font-semibold text-slate-500">First name</span><input className="input-sm" disabled={!admin} maxLength={20} value={f.variant_label_1} placeholder="Size" onChange={(e) => setF({ ...f, variant_label_1: e.target.value })} /></label>
                        <label><span className="mb-1 block text-[11.5px] font-semibold text-slate-500">Second name</span><input className="input-sm" disabled={!admin} maxLength={20} value={f.variant_label_2} placeholder="Colour" onChange={(e) => setF({ ...f, variant_label_2: e.target.value })} /></label>
                        <p className="col-span-2 text-[11px] text-slate-400">Size × Colour for clothes, Size × Shade for cosmetics, Model × Colour for phones.</p>
                      </div>
                    )}
                    {on && m.key === 'expiry' && (
                      <label className="ml-12 mt-2 inline-flex items-center gap-1.5 text-xs text-slate-500">Warn me
                        <input className="input-sm w-14 text-center" disabled={!admin} inputMode="numeric" value={f.expiry_alert_days || '30'} onChange={(e) => setF({ ...f, expiry_alert_days: e.target.value.replace(/\D/g, '') })} /> days before a batch expires
                      </label>
                    )}
                    {on && m.key === 'weight' && (
                      <div className="ml-12 mt-3 space-y-2">
                        <label className="inline-flex cursor-pointer items-center gap-2 text-[13px] font-semibold"><input type="checkbox" className="accent-ocean-600" disabled={!admin} checked={f.scale_barcode === '1'} onChange={(e) => setF({ ...f, scale_barcode: e.target.checked ? '1' : '0' })} /> Read weighing-scale labels at the POS</label>
                        {f.scale_barcode === '1' && (
                          <div className="grid max-w-lg grid-cols-3 gap-2">
                            <label><span className="mb-1 block text-[11.5px] font-semibold text-slate-500">Starts with</span><input className="input-sm" disabled={!admin} inputMode="numeric" maxLength={2} value={f.scale_prefix || '2'} onChange={(e) => setF({ ...f, scale_prefix: e.target.value })} /></label>
                            <label><span className="mb-1 block text-[11.5px] font-semibold text-slate-500">Label holds</span>
                              <Select className="input-sm" disabled={!admin} value={f.scale_mode || 'weight'} onChange={(e) => setF({ ...f, scale_mode: e.target.value })}><option value="weight">Weight (grams)</option><option value="price">Price</option></Select>
                            </label>
                            {f.scale_mode === 'price' ? <label><span className="mb-1 block text-[11.5px] font-semibold text-slate-500">Price decimals</span><Select className="input-sm" disabled={!admin} value={f.scale_price_decimals || '0'} onChange={(e) => setF({ ...f, scale_price_decimals: e.target.value })}><option value="0">৳ 150 → 00150</option><option value="2">৳ 1.50 → 00150</option></Select></label> : <span />}
                            <p className="col-span-3 text-[11px] text-slate-500">Label <code className="rounded bg-slate-100 px-1 dark:bg-slate-800">{ex}</code> = prefix {f.scale_prefix || '2'} · item code 00123 (the product's barcode) · {f.scale_mode === 'price' ? 'price 01500' : 'weight 01250 g = 1.25 kg'} · check digit.</p>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* 3 · extra fields */}
          <div className="card p-5">
            <h3 className="flex items-center gap-2 font-bold"><Tags className="h-4 w-4 text-slate-400" /> Extra product details</h3>
            <p className="mb-3 text-xs text-slate-500">Boxes every product form shows (and Products can search) — e.g. Fabric for clothes, Specs for phones.</p>
            {type?.medicine && (
              <div className="mb-3 flex items-start gap-2.5 rounded-xl bg-emerald-50 px-3 py-2.5 text-[12.5px] text-emerald-800 dark:bg-emerald-900/20 dark:text-emerald-200">
                <Stethoscope className="mt-0.5 h-4 w-4 shrink-0" />
                <span>Medicine details are built in for a pharmacy: <b>{MEDICINE_FIELDS.join(', ')}</b>. The POS finds medicine by generic name too, and warns when a prescription is needed.</span>
              </div>
            )}
            <div className="flex flex-wrap items-center gap-1.5">
              {fields.map((x) => (
                <span key={x} className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-white py-1 pl-3 pr-1.5 text-[13px] font-medium dark:border-slate-700 dark:bg-slate-900">
                  {x}{admin && <button type="button" className="rounded-full p-0.5 text-slate-400 hover:bg-rose-50 hover:text-rose-500" onClick={() => setF({ ...f, product_fields: fields.filter((y) => y !== x).join(', ') })} aria-label={`Remove ${x}`}><X className="h-3.5 w-3.5" /></button>}
                </span>
              ))}
              {!fields.length && <span className="text-[12.5px] text-slate-400">No extra details yet.</span>}
            </div>
            {admin && (
              <div className="mt-3 flex max-w-md gap-2">
                <input className="input-sm" value={field} placeholder="Add a detail, e.g. Origin, Model no" onChange={(e) => setField(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addField(); } }} />
                <button type="button" className="btn-secondary btn-sm shrink-0" onClick={addField}><Plus className="h-4 w-4" /> Add</button>
              </div>
            )}
          </div>
        </div>

        {/* summary + save */}
        <div className="space-y-4">
          <div className="card sticky top-4 p-5">
            <p className="text-[11.5px] font-bold uppercase tracking-wide text-slate-400">Your product form</p>
            <p className="mt-1 text-[15px] font-bold">{type ? type.label : 'Every option on'}</p>
            <ul className="mt-3 space-y-1.5 text-[13px]">
              {shows.map((m) => <li key={m.key} className="flex items-center gap-2"><span className="flex h-4 w-4 items-center justify-center rounded-full bg-emerald-500 text-white"><Check className="h-2.5 w-2.5" strokeWidth={3} /></span>{m.key === 'variants' ? `${f.variant_label_1 || 'Size'} × ${f.variant_label_2 || 'Colour'}` : m.title}</li>)}
              {type?.medicine && <li className="flex items-center gap-2"><span className="flex h-4 w-4 items-center justify-center rounded-full bg-emerald-500 text-white"><Check className="h-2.5 w-2.5" strokeWidth={3} /></span>Medicine details</li>}
              {fields.length > 0 && <li className="flex items-center gap-2"><span className="flex h-4 w-4 items-center justify-center rounded-full bg-emerald-500 text-white"><Check className="h-2.5 w-2.5" strokeWidth={3} /></span>{fields.join(', ')}</li>}
              {hides.map((m) => <li key={m.key} className="flex items-center gap-2 text-slate-400"><span className="flex h-4 w-4 items-center justify-center rounded-full bg-slate-200 text-slate-400 dark:bg-slate-700"><X className="h-2.5 w-2.5" strokeWidth={3} /></span><span className="line-through decoration-slate-300">{m.title}</span></li>)}
            </ul>
            <p className="mt-3 text-[11.5px] text-slate-400">Hidden options stay on any product that already uses them.</p>
            {admin && (
              <div className="mt-4 flex gap-2">
                <button type="button" className="btn-primary flex-1 justify-center" disabled={busy || !changed} onClick={save}>{busy ? <Spinner className="h-4 w-4 text-white" /> : <Check className="h-4 w-4" />} Save shop profile</button>
                {changed && <button type="button" className="btn-secondary px-3" title="Undo changes" aria-label="Undo changes" onClick={() => setF(init())}><RotateCcw className="h-4 w-4" /></button>}
              </div>
            )}
          </div>
          {admin && type && planCount > 0 && (
            <div className="card p-5">
              <p className="flex items-center gap-2 font-bold"><Wand2 className="h-4 w-4 text-ocean-600" /> Quick start</p>
              <p className="mt-1 text-[12.5px] text-slate-500">Add common categories, units{featOn(f, 'variants') ? ` and ${f.variant_label_1.toLowerCase()}s` : ''} for a {type.label.toLowerCase()} ({planCount} items). Optional — nothing is added unless you press the button.</p>
              <button type="button" className="btn-secondary btn-sm mt-3" disabled={adding || changed} title={changed ? 'Save the profile first' : undefined} onClick={addStarter}>{adding ? <Spinner className="h-4 w-4" /> : <Plus className="h-4 w-4" />} Add starter lists</button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
