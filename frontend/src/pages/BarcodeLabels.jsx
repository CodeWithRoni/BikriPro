import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useSelector } from 'react-redux';
import JsBarcode from 'jsbarcode';
import { Barcode as BarcodeIcon, Printer, Trash2, FileText, Ruler } from 'lucide-react';
import toast from 'react-hot-toast';
import api, { fileUrl } from '../api/client';
import useApi from '../hooks/useApi';
import { ProductPicker } from '../components/Pickers';
import { PageHeader, Field, Empty } from '../components/ui';
import { printNode } from '../components/receipt/Receipt';
import { fmtDate, num, variantLabel, cls } from '../utils/format';
import Select from '../components/ui/Select';
import useJump from '../hooks/useJump';

const A4_LAYOUTS = [
  { id: '3x8', cols: 3, rows: 8, label: '3 × 8 (24 per sheet, 70×37mm)' },
  { id: '4x10', cols: 4, rows: 10, label: '4 × 10 (40 per sheet, 52×29mm)' },
  { id: '5x13', cols: 5, rows: 13, label: '5 × 13 (65 per sheet, 38×21mm)' },
];
const THERMAL_PRESETS = [
  { w: 38, h: 25, label: '38 × 25 mm' }, { w: 40, h: 30, label: '40 × 30 mm' },
  { w: 50, h: 25, label: '50 × 25 mm' }, { w: 50, h: 30, label: '50 × 30 mm' }, { w: 58, h: 40, label: '58 × 40 mm' },
];
const FIELDS = [
  ['logo', 'Shop Logo'], ['shop', 'Shop Name'], ['address', 'Business Address'], ['name', 'Product Name'],
  ['brand', 'Brand'], ['category', 'Category Name'], ['attribute', 'Attribute Category'], ['size', 'Size'],
  ['color', 'Color'], ['sku', 'SKU'], ['barcodeCaption', 'Barcode Label'], ['barcodeNumber', 'Barcode Number'],
  ['price', 'Selling Price'], ['discount', 'Discount Selling Price'], ['discountAsPrice', 'Discounted Price as Price'],
  ['includeVat', 'Include VAT'], ['vatLabel', '+ VAT'],
  ['manufactured', 'Manufacture Date'], ['expiry', 'Expire Date'],
];
const EXTRA_FIELDS = [
  ['attribute', 'attribute_category', 'Attribute category', 'text'],
  ['manufactured', 'manufactured_on', 'Manufacture date', 'date'],
  ['discount', 'discount_price', 'Discount selling price', 'number'],
];
const initialFields = { shop: true, name: true, size: true, color: true, price: true, barcodeNumber: true };
const pricePresent = (value) => value !== '' && value !== null && value !== undefined && Number.isFinite(Number(value)) && Number(value) >= 0;

function BarcodeSvg({ value, height, displayValue }) {
  const ref = useRef(null);
  useEffect(() => {
    if (!ref.current || !value) return;
    try {
      JsBarcode(ref.current, value, { format: 'CODE128', displayValue, fontSize: 10, height, margin: 0, width: 1.3, textMargin: 2 });
    } catch { /* invalid characters */ }
  }, [value, height, displayValue]);
  return <svg ref={ref} style={{ maxWidth: '100%', height: 'auto', flexShrink: 0 }} />;
}

function Label({ item, show, shop, priceField, priceCaption, barcodeCaption, widthMm, heightMm }) {
  const base = item[priceField] ?? item.retail_price;
  const discount = item.discount_price;
  const selling = show.discountAsPrice && pricePresent(discount) ? discount : show.price ? base : null;
  const vat = Math.max(0, Number(shop.vat_percent) || 0);
  const displayPrice = (value) => num(Math.round(Number(value) * (show.includeVat ? 1 + vat / 100 : 1) * 100) / 100);
  const vatSuffix = show.vatLabel && !show.includeVat && vat > 0 ? ' + VAT' : '';
  const small = heightMm < 28;
  const meta = [
    show.brand && item.brand, show.category && item.category, show.attribute && item.attribute_category,
    show.size && item.size, show.color && item.color,
  ].filter(Boolean);
  const dates = [
    show.manufactured && item.manufactured_on && ('Mfg ' + fmtDate(item.manufactured_on)),
    show.expiry && item.expiry_date && ('Exp ' + fmtDate(item.expiry_date)),
  ].filter(Boolean);
  const prices = [
    (show.price || show.discountAsPrice) && pricePresent(selling) && ([priceCaption, '৳' + displayPrice(selling)].filter(Boolean).join(' ') + vatSuffix),
    show.discount && !show.discountAsPrice && pricePresent(discount) && ('Offer ৳' + displayPrice(discount) + vatSuffix),
  ].filter(Boolean);
  const text = { maxWidth: '100%', overflowWrap: 'anywhere', fontSize: small ? 6.5 : 7.5 };
  return (
    <div data-barcode-label style={{ width: widthMm + 'mm', height: heightMm + 'mm', padding: '1.2mm', boxSizing: 'border-box', overflow: 'hidden', display: 'flex', flexDirection: 'column', alignItems: 'center', textAlign: 'center', fontFamily: 'Arial, sans-serif', color: '#000', background: '#fff', lineHeight: 1.1 }}>
      <div data-label-content style={{ display: 'flex', width: '100%', flexDirection: 'column', alignItems: 'center', margin: 'auto 0', flexShrink: 0 }}>
        {(show.logo || show.shop) && (
          <div style={{ ...text, display: 'flex', alignItems: 'center', gap: '1mm', fontWeight: 700 }}>
            {show.logo && shop.shop_logo && <img src={fileUrl(shop.shop_logo)} alt="" style={{ height: small ? '3mm' : '4mm' }} />}
            {show.shop && <span>{shop.shop_name}</span>}
          </div>
        )}
        {show.address && shop.shop_address && <div style={text}>{shop.shop_address}</div>}
        {show.name && <div style={{ ...text, fontWeight: 700 }}>{item.name}</div>}
        {meta.length > 0 && <div style={text}>{meta.join(' · ')}</div>}
        {dates.length > 0 && <div style={text}>{dates.join(' · ')}</div>}
        {show.barcodeCaption && barcodeCaption && <div style={text}>{barcodeCaption}</div>}
        <BarcodeSvg value={item.barcode || item.sku} height={small ? 18 : 26} displayValue={Boolean(show.barcodeNumber)} />
        {show.sku && item.sku && <div style={text}>{item.sku}</div>}
        {prices.length > 0 && <b style={{ ...text, fontSize: small ? 8 : 9, marginTop: '1.2mm', lineHeight: 1.25 }}>{prices.join(' · ')}</b>}
      </div>
    </div>
  );
}

const PREVIEW_COLUMNS = 3;
const PREVIEW_GAP = 12;
const PX_PER_MM = 96 / 25.4;

function LabelPreview({ labels, widthMm, heightMm, ...labelProps }) {
  const grid = useRef(null);
  const [gridWidth, setGridWidth] = useState(0);
  useEffect(() => {
    const element = grid.current;
    const observer = new ResizeObserver(([entry]) => setGridWidth(entry.contentRect.width));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const width = widthMm * PX_PER_MM;
  const height = heightMm * PX_PER_MM;
  const columnWidth = Math.max(0, (gridWidth - PREVIEW_GAP * (PREVIEW_COLUMNS - 1)) / PREVIEW_COLUMNS);
  const scale = Math.min(2.5, columnWidth / width);

  return (
    <div role="region" aria-label="Label previews" tabIndex={0}
      className="max-h-[68vh] overflow-y-auto rounded-xl bg-slate-200 p-4 dark:bg-slate-800">
      <div ref={grid} className="grid grid-cols-3 justify-items-center" style={{ gap: PREVIEW_GAP }}>
        {labels.map((item, index) => (
          <div key={index} className="overflow-hidden shadow-md" style={{ width: width * scale, height: height * scale }}>
            <div style={{ width, height, transform: `scale(${scale})`, transformOrigin: 'top left' }}>
              <Label {...labelProps} item={item} widthMm={widthMm} heightMm={heightMm} />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export default function BarcodeLabels() {
  const shop = useSelector((s) => s.settings.data);
  const recent = useApi('/purchases/recent');
  const [purchaseId, setPurchaseId] = useState('');
  const [queue, setQueue] = useState([]);
  const [show, setShow] = useState(initialFields);
  const [priceCaption, setPriceCaption] = useState('MRP');
  const [customCaption, setCustomCaption] = useState('');
  const printedCaption = priceCaption === 'custom' ? customCaption.trim() : priceCaption;
  const [barcodeCaption, setBarcodeCaption] = useState('');
  const printable = useRef(null);
  const [mode, setMode] = useState('thermal');
  const [a4, setA4] = useState('3x8');
  const [size, setSize] = useState({ w: 38, h: 25 });
  const [priceField, setPriceField] = useState('retail_price');

  const loadPurchase = async (id) => {
    setPurchaseId(id);
    if (!id) return;
    try {
      const { data } = await api.get(`/barcode/purchase/${id}`);
      setQueue(data.filter((r) => r.qty > 0));
      toast.success(`${data.length} item(s) loaded into the print queue`);
    } catch (e) { toast.error(e.message); }
  };
  // "Print labels" right after saving a product: /barcode?product=<id>&qty=<each|stock>
  useJump(['product', 'qty'], async ({ product, qty }) => {
    if (!product) return;
    try {
      const { data } = await api.get(`/products/${product}`);
      const items = data.variants.map((v) => ({ variant_id: v.id, name: data.name, brand: data.brand, size: v.size, color: v.color, sku: v.sku, barcode: v.barcode,
        retail_price: v.retail_price, wholesale_price: v.wholesale_price, qty: qty === 'stock' ? Math.max(1, Math.ceil(Number(v.stock_qty) || 0)) : 1 }));
      setQueue(items);
      toast.success(`${data.name}: ${items.length} label${items.length === 1 ? '' : 's'} ready`);
    } catch (e) { toast.error(e.message); }
  });
  const addProduct = (p) => setQueue((q) => (q.some((x) => x.variant_id === p.variant_id) ? q.map((x) => (x.variant_id === p.variant_id ? { ...x, qty: x.qty + 1 } : x)) : [...q, { ...p, qty: 1 }]));

  const labels = useMemo(() => queue.flatMap((it) => Array.from({ length: Math.max(0, Math.min(Number(it.qty) || 0, 500)) }, () => it)), [queue]);
  const layout = A4_LAYOUTS.find((l) => l.id === a4);
  const dims = mode === 'a4'
    ? { w: Math.floor((200 / layout.cols) * 10) / 10, h: Math.floor((287 / layout.rows) * 10) / 10 }
    : { w: Number(size.w) || 38, h: Number(size.h) || 25 };

  const print = () => {
    if (!labels.length) return toast.error('Print queue is empty');
    const sheet = printable.current;
    sheet.style.setProperty('display', 'block', 'important');
    const oversized = Array.from(sheet.querySelectorAll('[data-barcode-label]')).some((label) => {
      const padding = parseFloat(getComputedStyle(label).paddingTop) + parseFloat(getComputedStyle(label).paddingBottom);
      return label.firstElementChild.getBoundingClientRect().height + padding > label.clientHeight + 1;
    });
    sheet.style.removeProperty('display');
    if (oversized) return toast.error('Some content does not fit. Use a taller label or untick fields.');
    const page = mode === 'a4'
      ? '@page { size: A4; margin: 5mm; }'
      : `@page { size: ${dims.w}mm ${dims.h}mm; margin: 0; }`;
    printNode(null, `
      ${page}
      @media print {
        html, body { margin: 0; padding: 0; height: auto; }
        body > :not(.barcode-print-sheet) { display: none !important; }
        body > .barcode-print-sheet { position: static; width: auto; }
      }
    `);
  };

  const extraFields = EXTRA_FIELDS.filter(([key]) => show[key] || (key === 'discount' && show.discountAsPrice));

  const sheet = (
    mode === 'a4' ? (
      <div style={{ display: 'grid', gridTemplateColumns: `repeat(${layout.cols}, ${dims.w}mm)`, gridAutoRows: `${dims.h}mm`, width: '200mm', background: '#fff' }}>
        {labels.map((it, i) => (
          // eslint-disable-next-line react/no-array-index-key
          <div key={i} style={{ outline: '0.1mm dashed #ddd', pageBreakInside: 'avoid' }}><Label item={it} show={show} shop={shop} priceField={priceField} priceCaption={printedCaption} barcodeCaption={barcodeCaption} widthMm={dims.w} heightMm={dims.h} /></div>
        ))}
      </div>
    ) : (
      <div>
        {labels.map((it, i) => (
          // eslint-disable-next-line react/no-array-index-key
          <div key={i} style={{ breakBefore: i > 0 ? 'page' : 'auto', breakInside: 'avoid' }}><Label item={it} show={show} shop={shop} priceField={priceField} priceCaption={printedCaption} barcodeCaption={barcodeCaption} widthMm={dims.w} heightMm={dims.h} /></div>
        ))}
      </div>
    )
  );

  return (
    <div>
      <PageHeader icon={BarcodeIcon} title="Barcode Labels" subtitle="Load a purchase, pick label content, preview and print"
        actions={<button type="button" className="btn-primary" onClick={print}><Printer className="h-4 w-4" /> Print {labels.length} label(s)</button>} />
      <div className="grid gap-4 xl:grid-cols-[420px_1fr]">
        <div className="space-y-4">
          <div className="card space-y-3 p-4">
            <Field label="Load from recent purchase (last 10)">
              <Select className="input" value={purchaseId} onChange={(e) => loadPurchase(e.target.value)}>
                <option value="">Select purchase invoice</option>
                {recent.data?.map((p) => <option key={p.id} value={p.id}>{p.invoice_no} · {p.supplier_name || '—'} · {fmtDate(p.purchase_date)} · {num(p.total_qty)} pcs</option>)}
              </Select>
            </Field>
            <Field label="…or add products"><ProductPicker onPick={addProduct} placeholder="Search / scan product" /></Field>
          </div>

          <div className="card p-4">
            <div className="mb-2 flex items-center justify-between"><p className="font-bold">Print queue</p>{queue.length > 0 && <button type="button" className="text-xs text-rose-500" onClick={() => setQueue([])}>Clear all</button>}</div>
            {!queue.length ? <Empty title="Queue is empty" /> : (
              <ul className="max-h-72 divide-y divide-slate-100 overflow-y-auto dark:divide-slate-800">
                {queue.map((q, i) => (
                  <li key={q.variant_id} className="py-2 text-sm">
                    <div className="flex items-center gap-2">
                    <span className="min-w-0 flex-1"><span className="block truncate font-medium">{q.name}</span><span className="text-xs text-slate-500">{[variantLabel(q), q.sku].filter(Boolean).join(' · ')}</span></span>
                    <input type="number" min="0" className="input w-20 py-1" value={q.qty} onChange={(e) => setQueue(queue.map((x, j) => (j === i ? { ...x, qty: e.target.value } : x)))} />
                    <button type="button" className="text-rose-500" onClick={() => setQueue(queue.filter((_, j) => j !== i))}><Trash2 className="h-4 w-4" /></button>
                    </div>
                    {extraFields.length > 0 && (
                      <details className="mt-2">
                        <summary className="cursor-pointer text-xs text-ocean-700 dark:text-ocean-300">Extra label details</summary>
                        <div className="mt-2 grid grid-cols-2 gap-2">
                          {extraFields.map(([, key, label, type]) => (
                            <Field key={key} label={label}>
                              <input type={type} min={type === 'number' ? '0' : undefined} step={type === 'number' ? '0.01' : undefined}
                                className="input" value={q[key] ?? ''} onChange={(e) => setQueue((rows) =>
                                  rows.map((row, index) => index === i ? { ...row, [key]: e.target.value } : row))} />
                            </Field>
                          ))}
                        </div>
                      </details>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="card space-y-3 p-4">
            <p className="font-bold">Label content</p>
            <div className="grid grid-cols-2 gap-2">
              {FIELDS.map(([k, l]) => (
                <label key={k} className="flex items-center gap-2 text-sm"><input type="checkbox" className="accent-ocean-600" checked={Boolean(show[k])}
                  onChange={(e) => setShow({ ...show, [k]: e.target.checked,
                    ...(e.target.checked && k === 'includeVat' ? { vatLabel: false } : {}),
                    ...(e.target.checked && k === 'vatLabel' ? { includeVat: false } : {}) })} />{l}</label>
              ))}
            </div>
            {show.barcodeCaption && <Field label="Barcode label text"><input className="input" value={barcodeCaption} onChange={(e) => setBarcodeCaption(e.target.value)} /></Field>}
            {(show.price || show.discountAsPrice) && <div className="grid grid-cols-2 gap-2">
              <Field label="Price source"><Select className="input" value={priceField} onChange={(e) => setPriceField(e.target.value)}><option value="retail_price">Retail</option><option value="wholesale_price">Wholesale</option></Select></Field>
              <Field label="Price caption"><Select className="input" value={priceCaption} onChange={(e) => setPriceCaption(e.target.value)}><option>Price</option><option>MRP</option><option>Tk</option><option value="custom">Custom</option></Select></Field>
            </div>}
            {(show.price || show.discountAsPrice) && priceCaption === 'custom' && (
              <Field label="Custom price caption">
                <input className="input" value={customCaption} onChange={(e) => setCustomCaption(e.target.value)} />
              </Field>
            )}
            {extraFields.length > 0 && <p className="text-xs text-slate-500">Enter extra details per item in the print queue.</p>}
          </div>

          <div className="card space-y-3 p-4">
            <p className="font-bold">Printer</p>
            <div className="grid grid-cols-2 gap-2">
              {[['thermal', 'Thermal label printer', Ruler], ['a4', 'A4 sheet', FileText]].map(([k, l, I]) => (
                <button type="button" key={k} onClick={() => setMode(k)} className={cls('flex items-center gap-2 rounded-xl border-2 p-3 text-sm font-semibold', mode === k ? 'border-ocean-500 text-ocean-700 dark:text-ocean-300' : 'border-slate-200 dark:border-slate-700')}><I className="h-4 w-4" />{l}</button>
              ))}
            </div>
            {mode === 'a4' ? (
              <Field label="Sheet layout"><Select className="input" value={a4} onChange={(e) => setA4(e.target.value)}>{A4_LAYOUTS.map((l) => <option key={l.id} value={l.id}>{l.label}</option>)}</Select></Field>
            ) : (
              <>
                <div className="flex flex-wrap gap-1.5">{THERMAL_PRESETS.map((p) => <button type="button" key={p.label} className={cls('chip', Number(size.w) === p.w && Number(size.h) === p.h && 'chip-active')} onClick={() => setSize({ w: p.w, h: p.h })}>{p.label}</button>)}</div>
                <div className="grid grid-cols-2 gap-2">
                  <Field label="Custom width (mm)"><input type="number" min="20" max="120" className="input" value={size.w} onChange={(e) => setSize({ ...size, w: e.target.value })} /></Field>
                  <Field label="Custom height (mm)"><input type="number" min="10" max="120" className="input" value={size.h} onChange={(e) => setSize({ ...size, h: e.target.value })} /></Field>
                </div>
              </>
            )}
          </div>
        </div>

        {/* Live preview */}
        <div className="card min-w-0 p-4">
          <p className="mb-3 font-bold">Live preview <span className="text-sm font-normal text-slate-500">· {labels.length} label(s) · {dims.w} × {dims.h} mm</span></p>
          {!labels.length ? <Empty icon={BarcodeIcon} title="Nothing to preview" hint="Load a purchase or add products." /> : (
            <LabelPreview labels={labels} show={show} shop={shop} priceField={priceField}
              priceCaption={printedCaption} barcodeCaption={barcodeCaption} widthMm={dims.w} heightMm={dims.h} />
          )}
        </div>
      </div>
      {createPortal(
        <div ref={printable} className="barcode-print-sheet print-area hidden print:block">{sheet}</div>,
        document.body,
      )}
    </div>
  );
}
