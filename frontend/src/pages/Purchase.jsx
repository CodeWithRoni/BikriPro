import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { PackagePlus, Plus, Trash2, Search, Package, Eye, Phone, History, Wallet } from 'lucide-react';
import toast from 'react-hot-toast';
import api from '../api/client';
import useApi from '../hooks/useApi';
import { PartyPicker, ProductPicker, AccountSelect } from '../components/Pickers';
import ProductForm from '../components/ProductForm';
import { PurchaseOrders, ReorderSuggestions } from '../components/PurchaseOrders';
import PartyForm from '../components/PartyForm';
import { PageHeader, Tabs, Field, Empty, Pagination, Modal, Spinner, Badge, useDebounced } from '../components/ui';
import FilterBar, { useFilters, toParams, Sum } from '../components/FilterBar';
import { tk, num, todayStr, monthStart, fmtDate, variantLabel, cls } from '../utils/format';
import { DateInput } from '../components/ui/DateInput';
import useProductSettings from '../hooks/useProductSettings';

export default function Purchase() {
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') || 'new';
  const setTab = (t) => setParams({ tab: t });
  return (
    <div>
      <PageHeader icon={PackagePlus} title="Purchase" subtitle="Receive stock from suppliers"
        actions={<Link to="/products" className="btn-secondary"><Package className="h-4 w-4" /> Products</Link>} />
      <Tabs tabs={[['new', 'New purchase'], ['list', 'Purchase list'], ['orders', 'Purchase orders'], ['reorder', 'Re-order suggestions']]} value={tab} onChange={setTab} />
      {tab === 'new' && <NewPurchase onDone={() => setTab('list')} />}
      {tab === 'list' && <PurchaseList />}
      {tab === 'orders' && <PurchaseOrders />}
      {tab === 'reorder' && <ReorderSuggestions />}
    </div>
  );
}

function NewPurchase({ onDone }) {
  const [supplier, setSupplier] = useState(null);
  const [date, setDate] = useState(todayStr());
  const [ref, setRef] = useState('');
  const [rows, setRows] = useState([]);
  const [discount, setDiscount] = useState('');
  const [paid, setPaid] = useState('');
  const [account, setAccount] = useState(null);
  const [oldPay, setOldPay] = useState(''); // part of the previous due, paid now as its own voucher
  const [oldAcc, setOldAcc] = useState(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [newProd, setNewProd] = useState(false);
  const [newSup, setNewSup] = useState(false);
  const [supInfo, setSupInfo] = useState(null); // fresh balance + stats for the chosen supplier

  useEffect(() => {
    setSupInfo(null);
    if (!supplier?.id) return undefined;
    let live = true;
    api.get(`/suppliers/${supplier.id}`).then(({ data }) => live && setSupInfo(data)).catch(() => {});
    return () => { live = false; };
  }, [supplier?.id]);

  const ps = useProductSettings();
  const addRow = (p, n = 1) => {
    if (p.kind && p.kind !== 'standard') return toast.error(`${p.name} is a ${p.kind} — buy the products it is made of`);
    const step = (p.scan?.kind === 'pack' ? Number(p.scan.qty) : 1) * (Number(n) || 1);
    const serial = p.scan?.kind === 'serial' ? p.scan.serial : '';
    setRows((rs) => (rs.some((r) => r.variant_id === p.variant_id)
      ? rs.map((r) => (r.variant_id !== p.variant_id ? r : r.track_serial
        ? { ...r, serials: [r.serials, serial].filter(Boolean).join('\n') }
        : { ...r, qty: Number(r.qty) + step }))
      : [{ // the newest product goes on top
        variant_id: p.variant_id, name: p.name, label: variantLabel(p), sku: p.sku, stock_qty: p.stock_qty, qty: p.track_serial ? 0 : step, unit_cost: p.purchase_price || '', retail_price: p.retail_price ?? '', wholesale_price: p.wholesale_price ?? '',
        track_serial: !!p.track_serial, serials: serial, pack_name: p.pack_name, pack_qty: p.pack_qty, unit: p.unit, batch_no: '', expiry_date: '',
      }, ...rs]));
  };
  const set = (i, k, v) => setRows((rs) => rs.map((r, j) => (j === i ? { ...r, [k]: v } : r)));
  const serialsOf = (r) => [...new Set(String(r.serials || '').split(/[\n,]+/).map((x) => x.trim()).filter(Boolean))];
  const qtyOf = (r) => (r.track_serial ? serialsOf(r).length : Number(r.qty) || 0);

  const subtotal = rows.reduce((s, r) => s + qtyOf(r) * (Number(r.unit_cost) || 0), 0);
  const grand = subtotal - (Number(discount) || 0);
  const prevDue = Number(supInfo?.balance ?? supplier?.balance ?? 0); // > 0: we owe them · < 0: advance paid to them
  const thisDue = grand - (Number(paid) || 0);
  const oldPaid = prevDue > 0 ? Math.min(Number(oldPay) || 0, prevDue) : 0;
  const totalDue = prevDue - oldPaid + thisDue;

  const onProductCreated = async ({ id }) => {
    const { data } = await api.get(`/products/${id}`);
    [...data.variants].reverse().forEach((v) => addRow({ ...v, variant_id: v.id, stock_qty: v.stock_here ?? v.stock_qty, name: data.name, kind: data.kind, track_serial: data.track_serial, pack_name: data.pack_name, pack_qty: data.pack_qty, unit: data.unit }));
  };

  const save = async () => {
    if (!supplier) return toast.error('Select a supplier');
    if (!rows.length) return toast.error('Add products');
    const noSn = rows.find((x) => x.track_serial && !serialsOf(x).length);
    if (noSn) return toast.error(`${noSn.name}: scan the serial numbers that came in`);
    if (Number(oldPay) > prevDue + 0.001) return toast.error(`The previous due is only ${tk(Math.max(prevDue, 0))}`);
    if (Number(oldPay) > 0 && !(oldAcc || account)) return toast.error('Choose the account the previous due is paid from');
    setBusy(true);
    try {
      const { data } = await api.post('/purchases', {
        old_due: Number(oldPay) > 0 ? { amount: Number(oldPay), account_id: oldAcc || account } : undefined,
        supplier_id: supplier.id, supplier_ref: ref, purchase_date: date, discount: Number(discount) || 0, note,
        items: rows.map((r) => ({
          variant_id: r.variant_id, qty: qtyOf(r), unit_cost: Number(r.unit_cost), retail_price: r.retail_price, wholesale_price: r.wholesale_price,
          serials: r.track_serial ? serialsOf(r) : undefined, batch_no: r.batch_no || undefined, expiry_date: r.expiry_date || undefined,
        })),
        payments: Number(paid) > 0 ? [{ account_id: account, amount: Number(paid) }] : [],
      });
      toast.success(`${data.invoice_no} saved — stock updated`);
      if (data.old_due_payment) toast.success(`Previous due ${tk(data.old_due_payment.amount)} paid — voucher ${data.old_due_payment.voucher_no}`);
      onDone();
    } catch (e) { toast.error(e.message); } finally { setBusy(false); }
  };

  return (
    <div className="space-y-4">
      <div className="card grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="lg:col-span-2">
          <Field label="Supplier *"><div className="flex gap-2"><div className="min-w-0 flex-1"><PartyPicker type="supplier" value={supplier} onChange={setSupplier} /></div><button type="button" className="btn-secondary px-3" onClick={() => setNewSup(true)} aria-label="New supplier"><Plus className="h-4 w-4" /></button></div></Field>
          {supplier && <SupplierDueCard supplier={supplier} info={supInfo} due={prevDue} />}
        </div>
        <Field label="Purchase date"><DateInput className="input" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
        <Field label="Supplier bill no."><input className="input" value={ref} onChange={(e) => setRef(e.target.value)} /></Field>
      </div>

      <div className="card p-4">
        <div className="mb-3 flex gap-2"><ProductPicker onPick={addRow} placeholder="Search or scan product to add…" /><button type="button" className="btn-secondary h-12" onClick={() => setNewProd(true)}><Plus className="h-4 w-4" /> New product</button></div>
        {rows.length === 0 ? <Empty icon={Package} title="No items yet" hint="Search existing products or create a new one." /> : (
          <div className="overflow-x-auto">
            <table className="table min-w-[760px] [&_td]:px-2 [&_th]:px-2">
              <thead><tr><th className="w-full">Product</th><th className="whitespace-nowrap text-right">In stock</th><th>Qty</th><th className="whitespace-nowrap">Unit cost</th><th className="whitespace-nowrap">New retail</th><th className="whitespace-nowrap">New wholesale</th><th className="whitespace-nowrap text-right">Line total</th><th /></tr></thead>
              <tbody>{rows.map((r, i) => (
                <tr key={r.variant_id}>
                  <td>
                    {r.name}<div className="text-xs text-slate-500">{[r.label, r.sku].filter(Boolean).join(' · ')}</div>
                    {r.track_serial && (
                      <textarea rows={2} className="input-sm mt-1.5 w-56 font-mono text-xs" placeholder="Scan serial / IMEI numbers, one per line" value={r.serials} onChange={(e) => set(i, 'serials', e.target.value)} aria-label="Serial numbers" />
                    )}
                    {ps.trackExpiry && (
                      <div className="mt-1.5 flex gap-1.5">
                        <input className="input-sm w-24" placeholder="Batch" value={r.batch_no} onChange={(e) => set(i, 'batch_no', e.target.value)} aria-label="Batch" />
                        <DateInput className="input-sm w-36" placeholder="Expiry" value={r.expiry_date} onChange={(e) => set(i, 'expiry_date', e.target.value)} aria-label="Expiry date" />
                      </div>
                    )}
                  </td>
                  <td className={cls('whitespace-nowrap text-right font-semibold tabular-nums', Number(r.stock_qty) <= 0 ? 'text-rose-500' : 'text-slate-600 dark:text-slate-300')}>
                    {r.stock_qty === undefined || r.stock_qty === null ? '—' : <>{num(r.stock_qty)} <span className="text-xs font-normal text-slate-400">{r.unit || 'pcs'}</span></>}
                  </td>
                  <td>
                    {r.track_serial ? <span className="inline-block w-20 py-1.5 text-center font-semibold">{qtyOf(r)}</span>
                      : <input type="number" step="any" className="input w-[4.5rem] py-1.5" value={r.qty} onChange={(e) => set(i, 'qty', e.target.value)} />}
                    {Number(r.pack_qty) > 1 && !r.track_serial && (
                      <label className="mt-1 flex items-center gap-1 text-[11px] text-slate-500">
                        <input type="number" min="0" step="any" className="input-sm w-14 py-0.5" placeholder="0" aria-label={`${r.pack_name} count`}
                          onChange={(e) => set(i, 'qty', String((Number(e.target.value) || 0) * Number(r.pack_qty)))} /> {r.pack_name} × {r.pack_qty}
                      </label>
                    )}
                  </td>
                  <td><input type="number" className="input w-[5.5rem] py-1.5" value={r.unit_cost} onChange={(e) => set(i, 'unit_cost', e.target.value)} /></td>
                  <td><input type="number" className="input w-[5.5rem] py-1.5" value={r.retail_price} onChange={(e) => set(i, 'retail_price', e.target.value)} /></td>
                  <td><input type="number" className="input w-[5.5rem] py-1.5" value={r.wholesale_price} onChange={(e) => set(i, 'wholesale_price', e.target.value)} /></td>
                  <td className="whitespace-nowrap text-right font-semibold">{tk(qtyOf(r) * (Number(r.unit_cost) || 0))}</td>
                  <td><button type="button" className="text-rose-500" onClick={() => setRows(rows.filter((_, j) => j !== i))}><Trash2 className="h-4 w-4" /></button></td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        )}
      </div>

      <div className="card grid items-start gap-5 p-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <div className="grid min-w-0 gap-3 sm:grid-cols-2">
          <Field label="Discount" className="sm:col-span-2"><input type="number" className="input" value={discount} onChange={(e) => setDiscount(e.target.value)} /></Field>
          <Field label="Paid now"><input type="number" className="input" value={paid} placeholder="0" onChange={(e) => setPaid(e.target.value)} /></Field>
          <Field label="Paid from"><AccountSelect value={account} onChange={setAccount} /></Field>
          {prevDue > 0 && (
            <div className="grid gap-3 rounded-xl border border-amber-200 bg-amber-50/70 p-3 sm:col-span-2 sm:grid-cols-2 dark:border-amber-900/50 dark:bg-amber-900/10">
              <p className="text-xs text-amber-800 sm:col-span-2 dark:text-amber-200">
                <b>Previous due {tk(prevDue)}.</b> Pay some of it here — it is saved as a separate supplier payment, so it stays even if this purchase is returned.
              </p>
              <Field label="Pay previous due">
                <div className="flex gap-2">
                  <input type="number" className="input" value={oldPay} placeholder="0" max={prevDue} onChange={(e) => setOldPay(e.target.value)} />
                  <button type="button" className="btn-secondary whitespace-nowrap px-3 text-xs" onClick={() => setOldPay(String(prevDue))}>All</button>
                </div>
              </Field>
              <Field label="Previous due paid from"><AccountSelect value={oldAcc || account} onChange={setOldAcc} /></Field>
            </div>
          )}
          <Field label="Note" className="sm:col-span-2"><input className="input" value={note} onChange={(e) => setNote(e.target.value)} /></Field>
        </div>
        <div className="min-w-0 space-y-2 lg:border-l lg:border-slate-200 lg:pl-4 lg:dark:border-slate-700">
          <section aria-label="Purchase summary" className="space-y-2 rounded-xl border border-ocean-100 bg-ocean-50 p-3 text-sm dark:border-slate-700 dark:bg-ocean-900/25">
            <h2 className="text-xs font-semibold uppercase text-slate-600 dark:text-slate-300">Purchase summary</h2>
            <dl className="space-y-2 tabular-nums">
              <div className="flex flex-wrap items-baseline justify-between gap-x-2"><dt>Subtotal</dt><dd className="font-semibold">{tk(subtotal)}</dd></div>
              <div className="flex flex-wrap items-baseline justify-between gap-x-2 border-t border-slate-200 pt-2 font-bold dark:border-slate-700"><dt>Grand total</dt><dd className="text-xl">{tk(grand)}</dd></div>
              <div className={cls('flex flex-wrap items-baseline justify-between gap-x-2 border-t border-slate-200 pt-2 font-semibold dark:border-slate-700', totalDue > 0 ? 'text-amber-700 dark:text-amber-300' : 'text-emerald-700 dark:text-emerald-300')}>
                <dt>{totalDue < 0 ? 'Supplier advance' : 'Due to supplier'}</dt><dd>{tk(Math.abs(totalDue))}</dd>
              </div>
              {supplier && (
                <div className="space-y-1 text-xs text-slate-600 dark:text-slate-300">
                  <div className="flex justify-between gap-2"><dt>Previous {prevDue < 0 ? 'advance' : 'due'}</dt><dd>{tk(Math.abs(prevDue))}</dd></div>
                  {oldPaid > 0 && <div className="flex justify-between gap-2"><dt>Previous due paid now</dt><dd>−{tk(oldPaid)}</dd></div>}
                  <div className="flex justify-between gap-2"><dt>This purchase {thisDue < 0 ? '(overpaid)' : ''}</dt><dd>{thisDue < 0 ? '−' : '+'}{tk(Math.abs(thisDue))}</dd></div>
                </div>
              )}
            </dl>
          </section>
          <button type="button" className="btn-primary w-full" disabled={busy} onClick={save}>{busy && <Spinner className="h-4 w-4 text-white" />} Save purchase</button>
        </div>
      </div>
      <ProductForm open={newProd} onClose={() => setNewProd(false)} onSaved={onProductCreated} />
      <PartyForm type="supplier" open={newSup} onClose={() => setNewSup(false)} onSaved={setSupplier} />
    </div>
  );
}

/** Shown under the supplier search once a supplier is chosen: who they are and what we already owe them. */
function SupplierDueCard({ supplier, info, due }) {
  const owe = due > 0;
  const adv = due < 0;
  return (
    <div className={cls('mt-2 flex flex-wrap items-center gap-x-5 gap-y-2 rounded-xl border px-3.5 py-2.5',
      owe ? 'border-rose-200 bg-rose-50/70 dark:border-rose-900/60 dark:bg-rose-950/30'
        : adv ? 'border-emerald-200 bg-emerald-50/70 dark:border-emerald-900/60 dark:bg-emerald-950/30'
          : 'border-slate-200 bg-slate-50 dark:border-slate-700 dark:bg-slate-800/50')}>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-semibold">{supplier.name}{supplier.company ? <span className="font-normal text-slate-500"> · {supplier.company}</span> : null}</p>
        <p className="flex flex-wrap items-center gap-x-3 text-xs text-slate-500">
          {supplier.phone && <span className="inline-flex items-center gap-1"><Phone className="h-3 w-3" />{supplier.phone}</span>}
          {info?.stats && <span className="inline-flex items-center gap-1"><History className="h-3 w-3" />{num(info.stats.invoices)} purchases{info.stats.last_purchase ? ` · last ${fmtDate(info.stats.last_purchase)}` : ''}</span>}
        </p>
      </div>
      <div className="text-right">
        <p className="flex items-center justify-end gap-1 text-[11px] font-semibold uppercase tracking-wide text-slate-500"><Wallet className="h-3 w-3" />{adv ? 'Advance with supplier' : 'Previous due'}</p>
        <p className={cls('text-lg font-extrabold leading-tight', owe ? 'text-rose-600' : adv ? 'text-emerald-600' : 'text-slate-700 dark:text-slate-200')}>
          {info === null && supplier.balance === undefined ? '…' : due === 0 ? 'No due' : tk(Math.abs(due))}
        </p>
      </div>
    </div>
  );
}

function PurchaseList() {
  const [from, setFrom] = useState(monthStart());
  const [to, setTo] = useState(todayStr());
  const [q, setQ] = useState('');
  const [sort, setSort] = useState('newest');
  const [page, setPage] = useState(1);
  const [f, set, reset] = useFilters({ supplier_id: null, pay: '', status: '', amount: { min: '', max: '' } }, () => setPage(1));
  const dq = useDebounced(q);
  const df = useDebounced(f, 350);
  const { data } = useApi('/purchases', { from: from || undefined, to: to || undefined, q: dq || undefined, page, sort, ...toParams(df) });
  const [view, setView] = useState(null);
  return (
    <div>
      <FilterBar
        search={{ value: q, onChange: (v) => { setQ(v); setPage(1); }, placeholder: 'Purchase no, supplier bill no or supplier…' }}
        date={{ from, to, onChange: (a, b) => { setFrom(a); setTo(b); setPage(1); } }} defaultDate={[monthStart(), todayStr()]}
        sort={{ value: sort, onChange: (v) => { setSort(v); setPage(1); }, options: [['newest', 'Newest first'], ['oldest', 'Oldest first'], ['amount_desc', 'Amount: high → low'], ['amount_asc', 'Amount: low → high'], ['due_desc', 'Biggest due first']] }}
        values={f} onChange={set} onClear={reset}
        fields={[
          { key: 'supplier_id', label: 'Supplier', type: 'party', party: 'supplier' },
          { key: 'amount', label: 'Purchase total (৳)', type: 'range' },
          { key: 'status', label: 'Status', type: 'select', options: [['received', 'Received'], ['partial_return', 'Partly returned'], ['returned', 'Returned']], placeholder: 'Any status' },
          { key: 'pay', label: 'Payment', type: 'segment', options: [['paid', 'Fully paid'], ['partial', 'Partly paid'], ['unpaid', 'Unpaid']] },
        ]}
        summary={data?.summary && <>
          <Sum label="Purchases" value={num(data.summary.total)} />
          <Sum label="Total" value={tk(data.summary.amount)} />
          <Sum label="Paid" value={tk(data.summary.paid)} tone="green" />
          <Sum label="Due" value={tk(data.summary.due)} tone={data.summary.due > 0 ? "rose" : undefined} />
        </>} />
      <div className="table-wrap">
        <table className="table">
          <thead><tr><th>Invoice</th><th>Date</th><th>Supplier</th><th className="text-right">Qty</th><th className="text-right">Total</th><th className="text-right">Paid</th><th className="text-right">Due</th><th>Status</th><th /></tr></thead>
          <tbody>{data?.data.map((p) => (
            <tr key={p.id} className="cursor-pointer" onClick={async () => setView((await api.get(`/purchases/${p.id}`)).data)}>
              <td className="font-semibold text-ocean-700 dark:text-ocean-300">{p.invoice_no}<div className="text-xs font-normal text-slate-500">{p.supplier_ref}</div></td>
              <td>{fmtDate(p.purchase_date)}</td><td>{p.supplier_name}</td><td className="text-right">{num(p.total_qty)}</td>
              <td className="text-right font-semibold">{tk(p.grand_total)}</td><td className="text-right">{tk(p.paid_amount)}</td>
              <td className={cls('text-right tabular-nums', p.due_amount > 0 && 'text-rose-600')}>{p.due_amount > 0 ? tk(p.due_amount) : '0'}</td>
              <td><Badge tone={p.status === 'received' ? 'green' : 'amber'}>{p.status.replace('_', ' ')}</Badge></td><td><Eye className="h-4 w-4 text-slate-400" /></td>
            </tr>
          ))}</tbody>
        </table>
        {!data?.data.length && <Empty title="No purchases match these filters" />}
        <Pagination page={page} limit={data?.limit} total={data?.total} onPage={setPage} />
      </div>
      <Modal open={!!view} onClose={() => setView(null)} title={`Purchase ${view?.invoice_no || ''}`} size="lg">
        {view && (
          <div className="space-y-3 text-sm">
            <p>{view.supplier_name} · {fmtDate(view.purchase_date)} {view.supplier_ref && `· Bill ${view.supplier_ref}`}</p>
            <table className="table"><thead><tr><th>Item</th><th className="text-right">Qty</th><th className="text-right">Cost</th><th className="text-right">Total</th></tr></thead>
              <tbody>{view.items.map((i) => <tr key={i.id}><td>{i.product_name} <span className="text-slate-500">{i.variant_label}</span></td><td className="text-right">{num(i.qty)}</td><td className="text-right">{tk(i.unit_cost)}</td><td className="text-right">{tk(i.line_total)}</td></tr>)}</tbody></table>
            <div className="flex flex-wrap justify-end gap-4"><span>Total <b>{tk(view.grand_total)}</b></span><span>Paid <b>{tk(view.paid_amount)}</b></span><span>Due <b className={cls(view.due_amount > 0 && 'text-rose-600')}>{tk(view.due_amount)}</b></span></div>
          </div>
        )}
      </Modal>
    </div>
  );
}
