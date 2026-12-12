import { useState } from 'react';
import { BarChart3, PieChart, TrendingUp, TrendingDown } from 'lucide-react';
import useApi from '../../hooks/useApi';
import { DateInput } from '../ui/DateInput';
import { cls, fmtDate, monthStart, num, tk, todayStr } from '../../utils/format';

const PERIODS = [['day', 'Daily'], ['month', 'Monthly'], ['year', 'Yearly']];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const COLOURS = ['#1988ef', '#14b8a6', '#f59e0b', '#8b5cf6', '#ec4899'];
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

/** ৳ in short form for axis labels: 950 · 12.5K · 3.2L · 1.1Cr (Bangladeshi lakh / crore) */
const short = (v) => {
  const n = Math.abs(Number(v) || 0);
  const f = (x) => (x >= 100 ? Math.round(x) : Math.round(x * 10) / 10).toString();
  return n >= 1e7 ? `${f(n / 1e7)}Cr` : n >= 1e5 ? `${f(n / 1e5)}L` : n >= 1e3 ? `${f(n / 1e3)}K` : String(Math.round(n));
};
/** 4–5 round steps from 0 to just above max */
function ticks(max) {
  if (!(max > 0)) return [0, 1];
  const raw = max / 4;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((x) => x >= raw);
  return Array.from({ length: Math.ceil(max / step) + 1 }, (_, i) => i * step);
}

/**
 * Bar chart with a ৳ axis, light grid, hover tooltip and the current day/month marked.
 * series: [{ name, rows: [{ bucket, amount, invoices? }], colour: '#hex' }]
 */
function BarChart({ labels, series, current, height = 'h-56', tipLabel = (_k, l) => l }) {
  const [hover, setHover] = useState(null);
  const values = series.map(({ rows }) => new Map(rows.map((r) => [Number(r.bucket), r])));
  const amount = (j, key) => Number(values[j].get(key)?.amount || 0);
  const max = Math.max(0, ...labels.flatMap(([key]) => series.map((_, j) => amount(j, key))));
  if (!(max > 0)) {
    return (
      <div className={cls('flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-slate-200 text-sm text-slate-400 dark:border-slate-700', height)}>
        <BarChart3 className="h-8 w-8 text-slate-300 dark:text-slate-600" /> No sales in this period yet
      </div>
    );
  }
  const tk_ = ticks(max);
  const top = tk_[tk_.length - 1];
  const every = labels.length > 24 ? 5 : labels.length > 12 ? 3 : 1;
  const showLabel = (i, key) => i === 0 || key === current || (labels.length > 24 ? (i + 1) % every === 0 : i % every === 0);
  const h = hover === null ? null : labels[hover];
  return (
    <div className="select-none">
      <div className={cls('relative mt-3 flex', height)}>
        {/* ৳ axis */}
        <div className="relative w-11 shrink-0">
          {tk_.map((t) => <span key={t} className="absolute right-2 translate-y-1/2 text-[10px] tabular-nums text-slate-400" style={{ bottom: `${(t / top) * 100}%` }}>{short(t)}</span>)}
        </div>
        <div className="relative min-w-0 flex-1" onMouseLeave={() => setHover(null)}>
          {tk_.map((t) => <div key={t} className={cls('absolute inset-x-0 border-t', t === 0 ? 'border-slate-300 dark:border-slate-600' : 'border-dashed border-slate-100 dark:border-slate-800')} style={{ bottom: `${(t / top) * 100}%` }} />)}
          <div className="absolute inset-0 flex items-end">
            {labels.map(([key], i) => (
              <div key={key} className="relative flex h-full min-w-0 flex-1 items-end justify-center" onMouseEnter={() => setHover(i)} data-bar={key}>
                {hover === i && <div className="absolute inset-y-0 inset-x-[8%] rounded-md bg-slate-100 dark:bg-slate-800/70" />}
                <div className="relative flex h-full w-[64%] items-end justify-center gap-[2px]">
                  {series.map((s, j) => {
                    const v = amount(j, key);
                    return (
                      <div key={s.name} className="w-full max-w-[28px] rounded-t-[4px] transition-all duration-300"
                        style={{ height: v ? `max(3px, ${(v / top) * 100}%)` : 0, background: s.colour, opacity: hover === null || hover === i ? 1 : 0.45 }} />
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
          {h && (
            <div className="pointer-events-none absolute z-10 -translate-x-1/2 rounded-xl bg-slate-900 px-3 py-2 text-xs text-white shadow-lg dark:bg-slate-700"
              style={{ left: `${Math.min(88, Math.max(12, ((hover + 0.5) / labels.length) * 100))}%`, top: 4 }}>
              <p className="mb-1 font-semibold text-slate-300">{tipLabel(h[0], h[1])}</p>
              {series.map((s, j) => {
                const r = values[j].get(h[0]);
                return (
                  <p key={s.name} className="flex items-center gap-2 whitespace-nowrap">
                    <i className="h-2 w-2 rounded-full" style={{ background: s.colour }} />
                    {series.length > 1 && <span className="text-slate-300">{s.name}</span>}
                    <b className="tabular-nums">{tk(r?.amount || 0)}</b>
                    {r?.invoices !== undefined && <span className="text-slate-400">· {num(r.invoices)} bill{Number(r.invoices) === 1 ? '' : 's'}</span>}
                  </p>
                );
              })}
            </div>
          )}
        </div>
      </div>
      {/* period labels */}
      <div className="ml-11 flex">
        {labels.map(([key, label], i) => (
          <span key={key} className={cls('min-w-0 flex-1 pt-1.5 text-center text-[10px] tabular-nums',
            key === current ? 'font-bold text-ocean-600 dark:text-ocean-300' : hover === i ? 'font-semibold text-slate-700 dark:text-slate-200' : 'text-slate-400')}>
            {showLabel(i, key) || hover === i ? label : ''}
          </span>
        ))}
      </div>
      {series.length > 1 && (
        <div className="mt-3 flex flex-wrap gap-4 text-xs text-slate-600 dark:text-slate-300">
          {series.map((s, j) => (
            <span key={s.name} className="flex items-center gap-1.5"><i className="h-2.5 w-2.5 rounded-sm" style={{ background: s.colour }} />{s.name}
              <b className="tabular-nums">{tk(labels.reduce((t, [k]) => t + amount(j, k), 0))}</b></span>
          ))}
        </div>
      )}
      <details className="mt-3 text-xs">
        <summary className="cursor-pointer text-slate-500 hover:text-ocean-700 dark:hover:text-ocean-300">Show as table</summary>
        <Table rows={labels.filter(([k]) => series.some((_, j) => amount(j, k))).map(([key, name]) => ({ id: key, name, ...Object.fromEntries(series.map((s, j) => [s.name, amount(j, key)])) }))}
          columns={[['Period', 'name'], ...series.map((s) => [s.name, s.name, tk])]} />
      </details>
    </div>
  );
}

function Stat({ label, value, sub, tone }) {
  return (
    <div className="min-w-0 rounded-xl bg-slate-50 px-3 py-2.5 dark:bg-slate-800/60">
      <p className="truncate text-[11px] font-medium text-slate-500">{label}</p>
      <p className="truncate text-base font-bold tabular-nums">{value}</p>
      {sub && <p className={cls('truncate text-[11px] font-semibold', tone)}>{sub}</p>}
    </div>
  );
}

/** Sales Overview: headline figures + the bar chart */
function SalesOverview({ trend, previous, labels, period, current, labelOf }) {
  const total = trend.reduce((t, r) => t + Number(r.amount), 0);
  const bills = trend.reduce((t, r) => t + Number(r.invoices || 0), 0);
  const prev = Number(previous?.amount || 0);
  const change = prev > 0 ? Math.round(((total - prev) / prev) * 100) : null;
  const best = trend.reduce((b, r) => (Number(r.amount) > Number(b?.amount || 0) ? r : b), null);
  const unit = { day: 'hour', month: 'day', year: 'month' }[period];
  const was = { day: 'yesterday', month: 'last month', year: 'last year' }[period];
  const Trend = change === null ? null : change >= 0 ? TrendingUp : TrendingDown;
  return (
    <>
      <div className="mb-5 grid grid-cols-2 gap-2 lg:grid-cols-4">
        <div className="col-span-2 flex min-w-0 flex-col justify-center rounded-xl bg-gradient-to-br from-ocean-600 to-ocean-500 px-4 py-3 text-white lg:col-span-1">
          <p className="text-[11px] font-medium text-ocean-100">Total sales</p>
          <p className="truncate text-2xl font-extrabold tabular-nums">{tk(total)}</p>
          {Trend && <p className="mt-0.5 flex items-center gap-1 text-[11px] font-semibold text-ocean-50"><Trend className="h-3.5 w-3.5" />{change >= 0 ? '+' : ''}{change}% vs {was}</p>}
          {change === null && <p className="mt-0.5 text-[11px] text-ocean-100">No sales {was} to compare</p>}
        </div>
        <Stat label="Invoices" value={num(bills)} sub={bills ? `${tk(total / bills)} average bill` : 'No bills yet'} tone="text-slate-500" />
        <Stat label={`Best ${unit}`} value={best ? labelOf(Number(best.bucket)) : '—'} sub={best ? tk(best.amount) : ''} tone="text-emerald-600" />
        <Stat label={`${was[0].toUpperCase()}${was.slice(1)}`} value={tk(prev)} sub={`${num(previous?.invoices || 0)} invoices`} tone="text-slate-500" />
      </div>
      <BarChart labels={labels} current={current} series={[{ name: 'Sales', rows: trend, colour: '#1988ef' }]} tipLabel={(k) => labelOf(Number(k))} />
    </>
  );
}

/** Top 5 categories: donut with the month's total in the middle, then each category's share */
function Categories({ rows, total: monthTotal }) {
  const [hover, setHover] = useState(null);
  const top = rows.reduce((sum, row) => sum + Number(row.amount), 0);
  const total = Math.max(Number(monthTotal) || 0, top);
  if (!total) {
    return (
      <div className="flex h-56 flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-slate-200 text-sm text-slate-400 dark:border-slate-700">
        <PieChart className="h-8 w-8 text-slate-300 dark:text-slate-600" /> No category sales this month
      </div>
    );
  }
  const other = Math.max(0, total - top);
  const parts = [...rows.map((r, i) => ({ name: r.name, amount: Number(r.amount), qty: r.qty, colour: COLOURS[i] })),
    ...(other > 0.5 ? [{ name: 'Other categories', amount: other, colour: '#cbd5e1' }] : [])];
  const R = 42; const C = 2 * Math.PI * R; const gap = parts.length > 1 ? 1.2 : 0;
  let off = 0;
  const arcs = parts.map((p) => {
    const len = (p.amount / total) * C;
    const a = { ...p, dash: Math.max(0, len - gap), off };
    off += len;
    return a;
  });
  const active = hover === null ? null : parts[hover];
  return (
    <div className="flex flex-col items-center gap-5 sm:flex-row xl:flex-col">
      <div className="relative h-44 w-44 shrink-0" onMouseLeave={() => setHover(null)}>
        <svg viewBox="0 0 100 100" className="h-full w-full -rotate-90">
          <circle cx="50" cy="50" r={R} fill="none" strokeWidth="11" className="stroke-slate-100 dark:stroke-slate-800" />
          {arcs.map((a, i) => (
            <circle key={a.name} cx="50" cy="50" r={R} fill="none" stroke={a.colour} strokeWidth={hover === i ? 14 : 11}
              strokeDasharray={`${a.dash} ${C - a.dash}`} strokeDashoffset={-a.off} strokeLinecap="butt"
              className="cursor-pointer transition-all duration-200" style={{ opacity: hover === null || hover === i ? 1 : 0.35 }}
              onMouseEnter={() => setHover(i)} />
          ))}
        </svg>
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center px-6 text-center">
          <p className="max-w-full truncate text-[11px] font-medium text-slate-500">{active ? active.name : 'This month'}</p>
          <p className="text-lg font-extrabold tabular-nums">{short(active ? active.amount : total)}</p>
          <p className="text-[11px] font-semibold text-slate-400">{active ? `${Math.round((active.amount / total) * 100)}%` : `${rows.length} categor${rows.length === 1 ? 'y' : 'ies'}`}</p>
        </div>
      </div>
      <ul className="w-full min-w-0 flex-1 space-y-3">
        {parts.map((p, i) => {
          const pct = (p.amount / total) * 100;
          return (
            <li key={p.name} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}
              className={cls('cursor-default rounded-lg px-2 py-1 transition', hover === i && 'bg-slate-50 dark:bg-slate-800/60')}>
              <div className="flex items-center gap-2 text-xs">
                <i className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: p.colour }} />
                <span className="min-w-0 flex-1 truncate font-medium text-slate-700 dark:text-slate-200">{p.name}</span>
                <b className="whitespace-nowrap tabular-nums">{tk(p.amount)}</b>
                <span className="w-9 text-right text-[11px] font-semibold tabular-nums text-slate-400">{Math.round(pct)}%</span>
              </div>
              <div className="ml-[18px] mt-1.5 h-1.5 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                <div className="h-full rounded-full transition-all duration-500" style={{ width: `${Math.max(pct, 1.5)}%`, background: p.colour }} />
              </div>
            </li>
          );
        })}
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
  // the bar for "now" (this hour / today / this month) is marked when the chosen period is the current one
  const current = period === 'day' ? (date === today ? new Date().getHours() : null)
    : period === 'month' ? (date.slice(0, 7) === today.slice(0, 7) ? Number(today.slice(8, 10)) : null)
      : (date.slice(0, 4) === today.slice(0, 4) ? Number(today.slice(5, 7)) : null);
  const labelOf = (b) => (period === 'day' ? `${String(b).padStart(2, '0')}:00 – ${String(b + 1).padStart(2, '0')}:00`
    : period === 'month' ? fmtDate(`${date.slice(0, 8)}${String(b).padStart(2, '0')}`) : `${MONTHS[b - 1]} ${date.slice(0, 4)}`);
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
          {ready && <SalesOverview trend={data.trend} previous={data.trendPrevious} labels={labels} period={period} current={current} labelOf={labelOf} />}
        </Panel>
        <Panel title="Top 5 Categories" controls={dateField('Category month', categoryMonth, setCategoryMonth, 'month')}>
          {ready && <Categories rows={data.topCategories} total={data.categoriesTotal} />}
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
          {ready && <BarChart labels={months} current={year === today.slice(0, 4) ? Number(today.slice(5, 7)) : null} series={[
            { name: 'Sales', rows: f.annualSales, colour: '#1988ef' },
            { name: 'Purchases', rows: f.annualPurchases, colour: '#14b8a6' },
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
