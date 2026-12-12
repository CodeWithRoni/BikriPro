import { useState } from 'react';
import useApi from '../../hooks/useApi';
import { DateInput } from '../ui/DateInput';
import { cls, fmtDate, monthStart, num, tk, todayStr } from '../../utils/format';

const PERIODS = [['day', 'Daily'], ['month', 'Monthly'], ['year', 'Yearly']];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const COLOURS = ['#1988ef', '#14b8a6', '#eab308', '#8b5cf6', '#38bdf8'];
const dateClass = 'input h-9 w-auto max-w-full text-xs';

function Panel({ title, controls, wide, children }) {
  return (
    <section className={cls('card min-w-0 p-4', wide && 'xl:col-span-2')}>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-bold">{title}</h2>{controls}
      </div>
      {children}
    </section>
  );
}

function Table({ rows, columns }) {
  if (!rows?.length) return <p className="py-4 text-sm text-slate-500">No records for this view.</p>;
  return (
    <div className="max-h-64 overflow-auto">
      <table className="w-full text-sm">
        <thead className="sticky top-0 bg-slate-50 text-xs text-slate-500 dark:bg-slate-800 dark:text-slate-300">
          <tr>{columns.map(([label], i) => <th key={label} scope="col" className={cls('px-2 py-2', i ? 'text-right' : 'text-left')}>{label}</th>)}</tr>
        </thead>
        <tbody>
          {rows.map((row) => <tr key={row.id ?? row.name} className="border-b border-slate-100 last:border-0 dark:border-slate-800">
            {columns.map(([label, field, format], i) => <td key={label} className={cls('px-2 py-2', i && 'whitespace-nowrap text-right font-semibold tabular-nums')}>
              {format ? format(row[field]) : row[field]}
            </td>)}
          </tr>)}
        </tbody>
      </table>
    </div>
  );
}

function Bars({ labels, series }) {
  const values = series.map(({ rows }) => new Map(rows.map(({ bucket, amount }) => [Number(bucket), Number(amount)])));
  const max = Math.max(1, ...values.flatMap((v) => [...v.values()]));
  if (values.every((v) => [...v.values()].every((amount) => amount === 0))) return <p className="py-8 text-sm text-slate-500">No activity in this period.</p>;
  return (
    <>
      <div className="flex h-44 items-end gap-1 border-b border-slate-200 dark:border-slate-700" aria-hidden="true">
        {labels.map(([key, label], i) => (
          <div key={key} className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1"
            title={label + ' · ' + series.map((s, j) => s.name + ' ' + tk(values[j].get(key))).join(' · ')}>
            <div className="flex h-full w-full items-end justify-center gap-px">
              {series.map((s, j) => <div key={s.name} className={cls('w-full max-w-7 rounded-t-sm', s.colour)}
                style={{ height: Math.max(0, (values[j].get(key) || 0) / max) * 100 + '%' }} />)}
            </div>
            <span className="h-4 text-[10px] text-slate-500">{labels.length <= 12 || i % 4 === 0 ? label : ''}</span>
          </div>
        ))}
      </div>
      <div className="mt-2 flex flex-wrap gap-3 text-xs text-slate-500">
        {series.map((s) => <span key={s.name} className="flex items-center gap-1.5"><i className={cls('h-2 w-2 rounded-full', s.colour)} />{s.name}</span>)}
      </div>
      <details className="mt-2 text-xs">
        <summary className="cursor-pointer text-ocean-700 dark:text-ocean-300">View chart values</summary>
        <Table rows={labels.map(([key, name]) => ({ id: key, name, ...Object.fromEntries(series.map((s, i) => [s.name, values[i].get(key)])) }))}
          columns={[[ 'Period', 'name' ], ...series.map((s) => [s.name, s.name, tk])]} />
      </details>
    </>
  );
}

function Categories({ rows }) {
  const total = rows.reduce((sum, row) => sum + Number(row.amount), 0);
  if (!total) return <p className="py-8 text-sm text-slate-500">No category sales in this month.</p>;
  let end = 0;
  const segments = rows.map((r, i) => {
    const start = end;
    end += Number(r.amount) / total * 100;
    return COLOURS[i] + ' ' + start + '% ' + end + '%';
  });
  return (
    <div className="flex flex-wrap items-center gap-4">
      <div aria-hidden="true" className="grid h-28 w-28 shrink-0 place-items-center rounded-full" style={{ background: 'conic-gradient(' + segments.join(',') + ')' }}>
        <div className="h-20 w-20 rounded-full bg-white dark:bg-slate-900" />
      </div>
      <ul className="min-w-0 flex-1 space-y-2 text-xs">
        {rows.map((r, i) => <li key={r.name} className="flex items-center gap-2">
          <i className="h-2 w-2 shrink-0 rounded-full" style={{ background: COLOURS[i] }} />
          <span className="flex-1 break-words">{r.name}</span><b className="whitespace-nowrap tabular-nums">{tk(r.amount)}</b>
        </li>)}
      </ul>
    </div>
  );
}

export default function Analytics({ lowStock, lowStockCount }) {
  const today = todayStr();
  const [period, setPeriod] = useState('month');
  const [date, setDate] = useState(today);
  const [categoryMonth, setCategoryMonth] = useState(today.slice(0, 7));
  const [year, setYear] = useState(today.slice(0, 4));
  const [from, setFrom] = useState(monthStart);
  const [to, setTo] = useState(today);
  const [paymentDate, setPaymentDate] = useState(today);
  const invalid = to < from || new Date(to) - new Date(from) > 366 * 86400000;
  const { data, loading, error, reload } = useApi(invalid ? null : '/dashboard/analytics', {
    period, date, category_date: categoryMonth + '-01', year, from, to, payment_date: paymentDate,
  });
  const months = MONTHS.map((m, i) => [i + 1, m]);
  const days = new Date(Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)), 0)).getUTCDate();
  const labels = period === 'year' ? months : Array.from({ length: period === 'day' ? 24 : days }, (_, i) =>
    period === 'day' ? [i, String(i).padStart(2, '0') + ':00'] : [i + 1, String(i + 1)]);
  const f = data?.finance;
  const ready = Boolean(data && !loading && !invalid && !error);
  const dueCols = [['Name', 'name'], ['Invoice due', 'amount', tk]];
  const dateField = (label, value, set, mode) => <DateInput aria-label={label} className={dateClass} value={value} mode={mode}
    onChange={(e) => { if (e.target.value) set(e.target.value); }} clearable={false} />;
  return (
    <div className="mt-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-extrabold">Dashboard analytics</h2>
        <div className="flex flex-wrap items-center gap-2" aria-label="Ranking dates">
          <span className="text-xs font-semibold text-slate-500">Ranking range</span>
          {dateField('Ranking start date', from, setFrom)}{dateField('Ranking end date', to, setTo)}
        </div>
      </div>
      {invalid ? <p role="alert" className="card p-4 text-sm">Select a valid ranking date range within 366 days.</p>
        : error ? <div role="alert" className="card flex items-center gap-3 p-4 text-sm">Could not load dashboard analytics.<button type="button" className="btn-sm btn" onClick={reload}>Retry</button></div>
        : loading || !data ? <p role="status" className="card p-4 text-sm text-slate-500">Loading dashboard analytics…</p>
        : null}
      <div className="grid gap-4 xl:grid-cols-3">
        <Panel title="Sales Overview" wide controls={<div className="flex flex-wrap gap-2">
          <div className="flex rounded-lg bg-slate-100 p-1 dark:bg-slate-800">
            {PERIODS.map(([value, name]) => <button type="button" key={value} aria-pressed={period === value}
              className={cls('rounded-md px-2 py-1 text-xs font-semibold', period === value && 'bg-ocean-600 text-white')} onClick={() => setPeriod(value)}>{name}</button>)}
          </div>
          {dateField('Sales overview date', period === 'month' ? date.slice(0, 7) : date,
            (value) => setDate(value.length === 7 ? value + '-01' : value), period === 'month' ? 'month' : 'date')}
        </div>}>
          {data && !loading && !invalid && !error && <>
            <p className="mb-2 text-sm font-semibold">{tk(data.trend.reduce((sum, r) => sum + Number(r.amount), 0))}</p>
            <Bars labels={labels} series={[{ name: 'Invoice sales', rows: data.trend, colour: 'bg-ocean-500' }]} />
          </>}
        </Panel>
        <Panel title="Top 5 Categories" controls={dateField('Category month', categoryMonth, setCategoryMonth, 'month')}>
          {data && !loading && !invalid && !error && <Categories rows={data.topCategories} />}
        </Panel>
      </div>
      {data && <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        <Panel title="Low Stock Alert" controls={<span className="badge bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200">{num(lowStockCount)} low</span>}>
          <Table rows={lowStock.map((row) => ({ ...row, id: row.sku, name: [row.name, row.size, row.color].filter(Boolean).join(' · ') }))}
            columns={[[ 'Product', 'name' ], ['Stock', 'stock_qty', num], ['Alert at', 'low_stock_alert', num]]} />
        </Panel>
        {f && <Panel title="Sales vs Purchases" wide controls={<label className="flex items-center gap-2 text-xs">
          Year <select className="input h-9 w-auto" value={year} onChange={(e) => setYear(e.target.value)}>
            {Array.from({ length: 15 }, (_, i) => String(Number(today.slice(0, 4)) - i)).map((y) => <option key={y}>{y}</option>)}
          </select>
        </label>}>
          {ready && <Bars labels={months} series={[
            { name: 'Sales', rows: f.annualSales, colour: 'bg-ocean-500' },
            { name: 'Purchases', rows: f.annualPurchases, colour: 'bg-teal-500' },
          ]} />}
        </Panel>}
        <Panel title="Top Products"><Table rows={ready ? data.topProducts : []} columns={[[ 'Product', 'name' ], ['Qty', 'qty', num], ['Sales', 'amount', tk]]} /></Panel>
        <Panel title="Top Customers"><Table rows={ready ? data.topCustomers : []} columns={[[ 'Customer', 'name' ], ['Invoices', 'invoices', num], ['Sales', 'amount', tk]]} /></Panel>
        <Panel title="Upcoming Expiry (30 days)"><Table rows={ready ? data.upcomingExpiry : []} columns={[['Product', 'name'], ['SKU', 'sku'], ['Expiry', 'expiry_date', fmtDate], ['Stock', 'qty', num]]} /></Panel>
        {f && <>
          <Panel title="Account Activity Today"><Table rows={ready ? f.accounts : []} columns={[[ 'Account', 'name' ], ['Inflow', 'inflow', tk], ['Outflow', 'outflow', tk]]} /></Panel>
          <Panel title="Customer Due"><Table rows={ready ? f.customerDue : []} columns={dueCols} /></Panel>
          <Panel title="Supplier Due"><Table rows={ready ? f.supplierDue : []} columns={dueCols} /></Panel>
          <Panel title="Supplier Due Payments" controls={dateField('Supplier payment date', paymentDate, setPaymentDate)}>
            <Table rows={ready ? f.supplierPayments : []} columns={[[ 'Supplier', 'name' ], ['Payments', 'payments', num], ['Paid', 'amount', tk]]} />
          </Panel>
        </>}
      </div>}
    </div>
  );
}
