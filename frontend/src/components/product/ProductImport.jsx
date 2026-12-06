import { useRef, useState } from 'react';
import { FileSpreadsheet, Download, Upload, CheckCircle2, AlertTriangle, ClipboardPaste } from 'lucide-react';
import toast from 'react-hot-toast';
import api from '../../api/client';
import { Modal, Spinner } from '../ui';
import { downloadCsv, cls } from '../../utils/format';
import useProductSettings from '../../hooks/useProductSettings';
import Select from '../ui/Select';

const FIELDS = [
  ['name', 'Name', ['name', 'product', 'product name', 'item', 'নাম']],
  ['category', 'Category', ['category', 'cat', 'ক্যাটাগরি']],
  ['brand', 'Brand', ['brand', 'company', 'ব্র্যান্ড']],
  ['unit', 'Unit', ['unit', 'uom']],
  ['size', 'Size', ['size', 'variant 1', 'shade', 'model', 'সাইজ']],
  ['color', 'Colour', ['color', 'colour', 'variant 2', 'রং', 'কালার']],
  ['sku', 'SKU', ['sku', 'code', 'item code']],
  ['barcode', 'Barcode', ['barcode', 'bar code', 'ean']],
  ['purchase_price', 'Cost', ['cost', 'purchase price', 'buy price', 'cost price', 'ক্রয় মূল্য']],
  ['retail_price', 'Selling price', ['price', 'retail', 'retail price', 'selling price', 'sale price', 'mrp', 'বিক্রয় মূল্য']],
  ['wholesale_price', 'Wholesale', ['wholesale', 'wholesale price']],
  ['opening_stock', 'Opening stock', ['stock', 'qty', 'quantity', 'opening stock', 'স্টক']],
  ['low_stock_alert', 'Alert ≤', ['alert', 'low stock', 'low stock alert', 'reorder level']],
  ['expiry_date', 'Expiry', ['expiry', 'expiry date', 'exp', 'exp date']],
  ['batch_no', 'Batch', ['batch', 'batch no', 'lot']],
];

/** Tiny CSV reader (quotes, commas and new lines inside quotes). Tabs when the text came from a paste. */
function parseText(text) {
  const t = text.replace(/^﻿/, '').replace(/\r\n?/g, '\n');
  const sep = t.split('\n')[0].includes('\t') ? '\t' : ',';
  const rows = []; let row = []; let cell = ''; let q = false;
  for (let i = 0; i < t.length; i += 1) {
    const ch = t[i];
    if (q) {
      if (ch === '"' && t[i + 1] === '"') { cell += '"'; i += 1; } else if (ch === '"') q = false; else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === sep) { row.push(cell); cell = ''; } else if (ch === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; } else cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((c) => String(c).trim()));
}
const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** Import products from Excel (.xlsx), CSV, or cells pasted from a sheet. Checks every row first; saves all or nothing. */
export default function ProductImport({ open, onClose, onDone }) {
  const ps = useProductSettings();
  const fileRef = useRef(null);
  const [sheet, setSheet] = useState(null); // { head: [], rows: [[]], name }
  const [map, setMap] = useState({});
  const [check, setCheck] = useState(null);
  const [busy, setBusy] = useState(false);
  const [paste, setPaste] = useState('');
  const label = (k, l) => (k === 'size' ? ps.l1 : k === 'color' ? ps.l2 : l);

  const reset = () => { setSheet(null); setMap({}); setCheck(null); setPaste(''); };
  const close = () => { reset(); onClose(); };

  const load = (rows, name) => {
    if (rows.length < 2) return toast.error('The sheet needs a header row and at least one product');
    const head = rows[0].map((h) => String(h ?? '').trim());
    const auto = {};
    FIELDS.forEach(([k, , aliases]) => {
      const i = head.findIndex((h) => aliases.includes(h.toLowerCase()) || h.toLowerCase() === k);
      if (i >= 0) auto[k] = i;
    });
    setSheet({ head, rows: rows.slice(1), name });
    setMap(auto);
    setCheck(null);
  };
  const pickFile = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      if (/\.xlsx$/i.test(file.name)) {
        const { readSheet } = await import('read-excel-file/browser');
        const rows = await readSheet(file);
        load(rows.map((r) => r.map((c) => (c instanceof Date ? ymd(c) : c ?? ''))), file.name);
      } else if (/\.(csv|txt|tsv)$/i.test(file.name)) {
        load(parseText(await file.text()), file.name);
      } else toast.error('Choose an Excel (.xlsx) or CSV file');
    } catch (err) { toast.error(`Could not read the file: ${err.message}`); }
  };

  const objects = () => (sheet?.rows || []).map((r) => Object.fromEntries(Object.entries(map).filter(([, i]) => i !== '' && i !== undefined).map(([k, i]) => [k, r[i] ?? ''])));
  const send = async (dry) => {
    if (map.name === undefined) return toast.error('Choose which column is the product name');
    setBusy(true);
    try {
      const { data } = await api.post('/products/import', { rows: objects(), dry_run: dry });
      setCheck(data);
      if (!dry) { toast.success(`${data.created} product${data.created === 1 ? '' : 's'} imported`); onDone?.(); close(); }
    } catch (e) {
      if (e.response?.data?.errors) setCheck(e.response.data); else toast.error(e.message);
    } finally { setBusy(false); }
  };
  const template = () => downloadCsv('bikripro-products.csv', [
    { name: 'Cotton Shirt', category: 'Shirts', brand: 'Easy', unit: 'pcs', size: 'M', color: 'White', sku: '', barcode: '', cost: 450, price: 750, wholesale: 650, stock: 10, alert: 3, expiry: '', batch: '' },
    { name: 'Cotton Shirt', category: 'Shirts', brand: 'Easy', unit: 'pcs', size: 'L', color: 'White', sku: '', barcode: '', cost: 450, price: 750, wholesale: 650, stock: 8, alert: 3, expiry: '', batch: '' },
    { name: 'Face Cream 50ml', category: 'Skin care', brand: 'Glow', unit: 'pcs', size: '', color: '', sku: '', barcode: '8901234567890', cost: 220, price: 350, wholesale: '', stock: 24, alert: 5, expiry: '2027-06-30', batch: 'B12' },
  ]);

  return (
    <Modal open={open} onClose={close} title="Import products from Excel" size="xl"
      footer={sheet ? <>
        <button type="button" className="btn-secondary mr-auto" onClick={reset}>Choose another file</button>
        <button type="button" className="btn-secondary" disabled={busy} onClick={() => send(true)}>{busy && <Spinner className="h-4 w-4" />} Check rows</button>
        <button type="button" className="btn-primary" disabled={busy || !check?.ok} onClick={() => send(false)} title={check?.ok ? '' : 'Check the rows first'}>Import {check?.ok ? `${check.products} products` : ''}</button>
      </> : null}>
      {!sheet ? (
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <button type="button" onClick={() => fileRef.current?.click()} className="flex flex-col items-center gap-2 rounded-2xl border-2 border-dashed border-slate-300 p-6 text-sm font-semibold text-slate-600 hover:border-ocean-400 hover:bg-ocean-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800">
              <Upload className="h-8 w-8 text-ocean-500" /> Choose Excel (.xlsx) or CSV file
              <span className="text-xs font-normal text-slate-400">Row 1 = column names</span>
            </button>
            <div className="flex flex-col gap-2 rounded-2xl border border-slate-200 p-4 dark:border-slate-700">
              <p className="flex items-center gap-1.5 text-sm font-semibold"><ClipboardPaste className="h-4 w-4 text-ocean-500" /> …or paste cells from Excel</p>
              <textarea rows={4} className="input font-mono text-xs" placeholder={'Name\tPrice\tStock\nCotton Shirt\t750\t10'} value={paste} onChange={(e) => setPaste(e.target.value)} />
              <button type="button" className="btn-secondary btn-sm self-end" disabled={!paste.trim()} onClick={() => load(parseText(paste), 'Pasted cells')}>Use these cells</button>
            </div>
          </div>
          <input ref={fileRef} type="file" accept=".xlsx,.csv,.txt,.tsv" className="hidden" onChange={pickFile} />
          <div className="rounded-xl bg-slate-50 p-4 text-sm dark:bg-slate-800/50">
            <p className="mb-1 font-semibold">How it works</p>
            <ul className="list-disc space-y-0.5 pl-5 text-xs text-slate-600 dark:text-slate-300">
              <li>Rows with the same name become variants of one product ({ps.l1} / {ps.l2}).</li>
              <li>New categories and brands are created by name. SKU and barcode are made automatically when empty.</li>
              <li>Every row is checked first. If any row has a problem, nothing is saved — fix it in Excel and try again.</li>
              <li>Expiry dates as YYYY-MM-DD (2027-06-30).</li>
            </ul>
            <button type="button" className="btn-secondary btn-sm mt-3" onClick={template}><Download className="h-3.5 w-3.5" /> Download template</button>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          <p className="flex items-center gap-2 text-sm"><FileSpreadsheet className="h-4 w-4 text-emerald-600" /> <b>{sheet.name}</b> · {sheet.rows.length} rows</p>
          <div>
            <p className="label">Which column is which?</p>
            <div className="grid gap-2 sm:grid-cols-3 lg:grid-cols-5">
              {FIELDS.map(([k, l]) => (
                <label key={k} className="block">
                  <span className={cls('mb-0.5 block text-[11px] font-semibold', k === 'name' ? 'text-ocean-700' : 'text-slate-500')}>{label(k, l)}{k === 'name' && ' *'}</span>
                  <Select className="input-sm w-full" value={map[k] ?? ''} onChange={(e) => { setMap({ ...map, [k]: e.target.value === '' ? undefined : Number(e.target.value) }); setCheck(null); }}>
                    <option value="">— not in file —</option>
                    {sheet.head.map((h, i) => <option key={i} value={i}>{h || `Column ${i + 1}`}</option>)}
                  </Select>
                </label>
              ))}
            </div>
          </div>
          <div className="table-wrap max-h-60 overflow-auto">
            <table className="table text-xs">
              <thead><tr><th>Row</th>{FIELDS.filter(([k]) => map[k] !== undefined).map(([k, l]) => <th key={k}>{label(k, l)}</th>)}</tr></thead>
              <tbody>{sheet.rows.slice(0, 8).map((r, i) => (
                // eslint-disable-next-line react/no-array-index-key
                <tr key={i} className={check?.errors?.some((e) => e.row === i + 2) ? 'bg-rose-50 dark:bg-rose-950/30' : ''}><td className="text-slate-400">{i + 2}</td>{FIELDS.filter(([k]) => map[k] !== undefined).map(([k]) => <td key={k}>{String(r[map[k]] ?? '')}</td>)}</tr>
              ))}</tbody>
            </table>
            {sheet.rows.length > 8 && <p className="px-3 py-1.5 text-[11px] text-slate-400">…and {sheet.rows.length - 8} more rows</p>}
          </div>
          {check && (check.ok ? (
            <div className="rounded-xl bg-emerald-50 p-3 text-sm text-emerald-800 dark:bg-emerald-900/30 dark:text-emerald-200">
              <p className="flex items-center gap-1.5 font-semibold"><CheckCircle2 className="h-4 w-4" /> All rows are fine: {check.products} products, {check.variants} variants.</p>
              {check.warnings?.map((w) => <p key={w.row} className="mt-1 text-xs text-amber-700 dark:text-amber-300">Row {w.row}: {w.message}</p>)}
            </div>
          ) : (
            <div className="rounded-xl bg-rose-50 p-3 text-sm text-rose-800 dark:bg-rose-900/30 dark:text-rose-200">
              <p className="mb-1 flex items-center gap-1.5 font-semibold"><AlertTriangle className="h-4 w-4" /> {check.errors.length} problem{check.errors.length === 1 ? '' : 's'} — nothing was saved</p>
              <div className="max-h-40 space-y-0.5 overflow-y-auto text-xs">{check.errors.map((e, i) => <p key={i}>Row {e.row}: {e.message}</p>)}</div>
            </div>
          ))}
        </div>
      )}
    </Modal>
  );
}
