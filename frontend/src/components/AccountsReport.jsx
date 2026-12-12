/**
 * Full money report behind the cards on Cash, Bank & MFS (All accounts / Cash / MFS / Bank / Card):
 * opening → money in → money out → closing, each account, money by kind, day by day and every entry
 * with a running balance. Print, save as PDF (from the print window) or download for Excel (CSV).
 */
import { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { X, Printer, FileDown, Download, Landmark, Banknote, Smartphone, Building2, CreditCard, ArrowDownLeft, ArrowUpRight, Search, Wallet } from 'lucide-react';
import useApi from '../hooks/useApi';
import { useSelector } from 'react-redux';
import { PageLoader, Empty } from './ui';
import { DateInput } from './ui/DateInput';
import Select from './ui/Select';
import { tk, num, fmtDate, fmtDateTime, cls, todayStr, monthStart, downloadCsv } from '../utils/format';

const TITLE = { '': 'All accounts', cash: 'Cash', mfs: 'MFS (bKash, Nagad…)', bank: 'Bank', card: 'Card (POS machine)' };
const ICON = { '': Landmark, cash: Banknote, mfs: Smartphone, bank: Building2, card: CreditCard };
const TONE = { '': 'from-ocean-600 to-ocean-700', cash: 'from-emerald-600 to-emerald-700', mfs: 'from-rose-500 to-rose-600', bank: 'from-sky-600 to-sky-700', card: 'from-violet-600 to-violet-700' };
const addDays = (d) => { const x = new Date(); x.setDate(x.getDate() + d); return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dhaka' }).format(x); };
const yearStart = () => `${todayStr().slice(0, 4)}-01-01`;
const lastMonth = () => { const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - 1); const s = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dhaka' }).format(d); const e = new Date(d.getFullYear(), d.getMonth() + 1, 0); return [s, new Intl.DateTimeFormat('en-CA').format(e)]; };
const RANGES = [['Today', () => [todayStr(), todayStr()]], ['Yesterday', () => [addDays(-1), addDays(-1)]], ['7 days', () => [addDays(-6), todayStr()]], ['This month', () => [monthStart(), todayStr()]],
  ['Last month', lastMonth], ['This year', () => [yearStart(), todayStr()]], ['All time', () => ['', '']]];
const esc = (v) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const pdfTk = (n) => `Tk ${num(n)}`;

export default function AccountsReport({ type, onClose }) {
  const open = type !== null && type !== undefined;
  const [from, setFrom] = useState(monthStart());
  const [to, setTo] = useState(todayStr());
  const [acc, setAcc] = useState('');
  const [kind, setKind] = useState('');
  const [dir, setDir] = useState('');
  const [q, setQ] = useState('');
  const [tab, setTab] = useState('entries');
  const shop = useSelector((s) => s.settings?.data?.shop_name || '');
  const { data, loading } = useApi(open ? '/accounts/report' : null, { type: type || undefined, from: from || undefined, to: to || undefined, account_id: acc || undefined });

  const entries = useMemo(() => {
    const s = q.trim().toLowerCase();
    return (data?.entries || []).filter((e) => (!kind || e.ref_type === kind) && (!dir || e.direction === dir)
      && (!s || `${e.doc_no || ''} ${e.party || ''} ${e.note || ''} ${e.account_name} ${e.user_name || ''} ${e.kind_label}`.toLowerCase().includes(s)));
  }, [data, kind, dir, q]);
  if (!open) return null;
  const Icon = ICON[type || ''];
  const t = data?.totals || {};
  const period = from || to ? `${from ? fmtDate(from) : 'Start'} – ${to ? fmtDate(to) : 'Today'}` : 'All time';
  const title = `${TITLE[type || '']} — money report`;
  const filtered = kind || dir || q.trim();

  const csv = () => downloadCsv(`${(type || 'all')}-accounts-${from || 'start'}-${to || 'today'}.csv`, entries.map((e) => ({
    Date: e.txn_date, Account: e.account_name, Kind: e.kind_label, Document: e.doc_no || '', With: e.party || '', Note: e.note || '', By: e.user_name || '',
    In: e.direction === 'in' ? e.amount : '', Out: e.direction === 'out' ? e.amount : '', Balance: filtered ? '' : e.balance,
  })));

  const print = (asPdf) => {
    if (!data) return;
    const row = (cells, cl = '') => `<tr class="${cl}">${cells.map(([v, c]) => `<td class="${c || ''}">${v}</td>`).join('')}</tr>`;
    const html = `<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)} ${esc(period)}</title><style>
      @page { size: A4; margin: 12mm; } * { box-sizing: border-box; } body { font: 11px/1.45 system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif; color: #0f172a; margin: 0; }
      h1 { font-size: 18px; margin: 0; } .muted { color: #64748b; } .head { display: flex; justify-content: space-between; align-items: flex-end; border-bottom: 2px solid #0f172a; padding-bottom: 8px; margin-bottom: 12px; }
      .kpis { display: grid; grid-template-columns: repeat(5, 1fr); gap: 6px; margin-bottom: 14px; } .kpi { border: 1px solid #cbd5e1; border-radius: 6px; padding: 6px 8px; } .kpi b { display: block; font-size: 13px; }
      h2 { font-size: 12.5px; margin: 14px 0 5px; text-transform: uppercase; letter-spacing: .04em; } table { width: 100%; border-collapse: collapse; } th, td { padding: 4px 6px; border-bottom: 1px solid #e2e8f0; text-align: left; vertical-align: top; }
      th { background: #f1f5f9; font-size: 10px; text-transform: uppercase; } .r { text-align: right; white-space: nowrap; } .in { color: #047857; } .out { color: #be123c; } tr.tot td { font-weight: 700; border-top: 1.5px solid #0f172a; } thead { display: table-header-group; } tr { page-break-inside: avoid; }
      .foot { margin-top: 14px; font-size: 9.5px; color: #94a3b8; text-align: center; }</style></head><body>
      <div class="head"><div><h1>${esc(shop)}</h1><div class="muted">${esc(title)}</div></div><div style="text-align:right"><b>${esc(period)}</b><div class="muted">Printed ${esc(fmtDateTime(new Date().toISOString()))}</div></div></div>
      <div class="kpis">${[['Opening', t.opening], ['Money in', t.in], ['Money out', t.out], ['Closing', t.closing]].map(([l, v]) => `<div class="kpi"><span class="muted">${l}</span><b>${pdfTk(v)}</b></div>`).join('')}<div class="kpi"><span class="muted">Entries</span><b>${num(t.count)}</b></div></div>
      <h2>Accounts</h2><table><thead><tr><th>Account</th><th>Type</th><th class="r">Opening</th><th class="r">In</th><th class="r">Out</th><th class="r">Closing</th></tr></thead><tbody>
      ${data.accounts.map((a) => row([[esc(a.name) + (a.account_no ? ` <span class="muted">· ${esc(a.account_no)}</span>` : '')], [esc(a.type.toUpperCase() + (a.provider ? ` · ${a.provider}` : ''))], [pdfTk(a.opening), 'r'], [pdfTk(a.in), 'r in'], [pdfTk(a.out), 'r out'], [pdfTk(a.closing), 'r']])).join('')}
      ${row([['Total'], [''], [pdfTk(t.opening), 'r'], [pdfTk(t.in), 'r in'], [pdfTk(t.out), 'r out'], [pdfTk(t.closing), 'r']], 'tot')}</tbody></table>
      <h2>Money in &amp; out by kind</h2><table><thead><tr><th>Kind</th><th class="r">Entries</th><th class="r">In</th><th class="r">Out</th></tr></thead><tbody>
      ${data.kinds.map((k) => row([[esc(k.label)], [num(k.count), 'r'], [k.in ? pdfTk(k.in) : '', 'r in'], [k.out ? pdfTk(k.out) : '', 'r out']])).join('')}</tbody></table>
      <h2>Day by day</h2><table><thead><tr><th>Date</th><th class="r">Entries</th><th class="r">In</th><th class="r">Out</th><th class="r">Net</th></tr></thead><tbody>
      ${data.days.map((d) => row([[fmtDate(d.date)], [num(d.count), 'r'], [pdfTk(d.in), 'r in'], [pdfTk(d.out), 'r out'], [pdfTk(d.in - d.out), 'r']])).join('')}</tbody></table>
      <h2>All entries${filtered ? ' (filtered)' : ''}</h2><table><thead><tr><th>Date</th><th>Account</th><th>Kind</th><th>Document / with</th><th>Note</th><th class="r">In</th><th class="r">Out</th><th class="r">Balance</th></tr></thead><tbody>
      ${row([['Opening balance'], [''], [''], [''], [''], [''], [''], [pdfTk(t.opening), 'r']], 'tot')}
      ${entries.map((e) => row([[fmtDate(e.txn_date)], [esc(e.account_name)], [esc(e.kind_label)], [esc([e.doc_no, e.party].filter(Boolean).join(' · '))], [esc(e.note && e.note !== e.doc_no ? e.note : '')], [e.direction === 'in' ? pdfTk(e.amount) : '', 'r in'], [e.direction === 'out' ? pdfTk(e.amount) : '', 'r out'], [filtered ? '' : pdfTk(e.balance), 'r']])).join('')}
      ${row([['Closing balance'], [''], [''], [''], [''], [pdfTk(t.in), 'r in'], [pdfTk(t.out), 'r out'], [pdfTk(t.closing), 'r']], 'tot')}</tbody></table>
      <div class="foot">BikriPro · ${esc(shop)}${asPdf ? ' · Choose “Save as PDF” as the printer' : ''}</div></body></html>`;
    const f = document.createElement('iframe');
    f.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;';
    document.body.appendChild(f);
    const d = f.contentDocument; d.open(); d.write(html); d.close();
    setTimeout(() => { f.contentWindow.focus(); f.contentWindow.print(); setTimeout(() => f.remove(), 1500); }, 250);
  };

  const kpi = (label, value, tone, IconK) => (
    <div className="rounded-2xl border border-slate-200 bg-white p-3.5 dark:border-slate-700 dark:bg-slate-900">
      <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-500">{IconK && <IconK className="h-3.5 w-3.5" />}{label}</p>
      <p className={cls('mt-1 text-xl font-extrabold tabular-nums', tone)}>{value}</p>
    </div>
  );
  const tabBtn = (k, l, n) => (
    <button type="button" key={k} onClick={() => setTab(k)} className={cls('rounded-lg px-3 py-1.5 text-sm font-semibold transition', tab === k ? 'bg-white text-ocean-700 shadow-sm dark:bg-slate-800 dark:text-ocean-300' : 'text-slate-500 hover:text-slate-700')}>
      {l}{n !== undefined && <span className="ml-1.5 rounded-full bg-slate-200 px-1.5 text-[11px] text-slate-600 dark:bg-slate-700 dark:text-slate-300">{n}</span>}
    </button>
  );

  return createPortal(
    <div className="bp-modal fixed inset-0 z-50 flex items-stretch justify-center bg-slate-900/50 backdrop-blur-sm sm:p-4" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" aria-label={title} className="flex w-full max-w-7xl flex-col overflow-hidden bg-slate-50 shadow-2xl dark:bg-slate-950 sm:rounded-2xl">
        {/* head */}
        <div className={cls('flex flex-wrap items-center gap-3 bg-gradient-to-br px-5 py-4 text-white', TONE[type || ''])}>
          <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-white/15"><Icon className="h-6 w-6" /></span>
          <div className="min-w-0 flex-1">
            <h2 className="text-lg font-bold">{title}</h2>
            <p className="text-sm opacity-85">{period} · {data ? `${data.accounts.length} account${data.accounts.length === 1 ? '' : 's'}` : '…'}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="button" className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-white/15 px-3 text-sm font-semibold hover:bg-white/25 disabled:opacity-50" disabled={!data} onClick={() => print(false)}><Printer className="h-4 w-4" /> Print</button>
            <button type="button" className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-white/15 px-3 text-sm font-semibold hover:bg-white/25 disabled:opacity-50" disabled={!data} onClick={() => print(true)} title="Opens the print window — choose “Save as PDF”"><FileDown className="h-4 w-4" /> PDF</button>
            <button type="button" className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-white/15 px-3 text-sm font-semibold hover:bg-white/25 disabled:opacity-50" disabled={!data} onClick={csv}><Download className="h-4 w-4" /> Excel</button>
            <button type="button" className="rounded-xl p-2 hover:bg-white/15" onClick={onClose} aria-label="Close"><X className="h-5 w-5" /></button>
          </div>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-4 sm:p-5">
          {/* period + account */}
          <div className="card flex flex-wrap items-center gap-2 p-3">
            {RANGES.map(([l, f]) => { const [a, b] = f(); return <button type="button" key={l} className={cls('chip', from === a && to === b && 'chip-active')} onClick={() => { setFrom(a); setTo(b); }}>{l}</button>; })}
            <div className="flex items-center gap-1.5">
              <div className="w-40"><DateInput value={from} onChange={(e) => setFrom(e.target.value)} max={to || undefined} aria-label="From" clearable /></div>
              <span className="text-slate-400">→</span>
              <div className="w-40"><DateInput value={to} onChange={(e) => setTo(e.target.value)} min={from || undefined} aria-label="To" clearable /></div>
            </div>
            {data?.accounts.length > 1 || acc ? (
              <div className="ml-auto w-56">
                <Select className="input" value={String(acc)} onChange={(e) => setAcc(e.target.value)}>
                  <option value="">Every {type ? TITLE[type].split(' ')[0] : ''} account</option>
                  {(data?.accounts || []).map((a) => <option key={a.id} value={String(a.id)}>{a.name}</option>)}
                </Select>
              </div>
            ) : null}
          </div>

          {loading && !data ? <PageLoader /> : data && (
            <>
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
                {kpi('Opening', tk(t.opening), '', Wallet)}
                {kpi('Money in', tk(t.in), 'text-emerald-600 dark:text-emerald-400', ArrowDownLeft)}
                {kpi('Money out', tk(t.out), 'text-rose-600 dark:text-rose-400', ArrowUpRight)}
                {kpi('Closing', tk(t.closing), t.closing < 0 ? 'text-rose-600' : 'text-ocean-700 dark:text-ocean-300', Landmark)}
                {kpi('Entries', num(t.count), '')}
              </div>

              <div className="grid gap-4 lg:grid-cols-2">
                <div className="card overflow-hidden">
                  <h3 className="border-b border-slate-100 px-4 py-2.5 text-sm font-bold dark:border-slate-800">Accounts</h3>
                  <div className="table-wrap"><table className="table">
                    <thead><tr><th>Account</th><th className="text-right">Opening</th><th className="text-right">In</th><th className="text-right">Out</th><th className="text-right">Closing</th></tr></thead>
                    <tbody>
                      {data.accounts.map((a) => (
                        <tr key={a.id} className="cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/50" onClick={() => setAcc(String(a.id) === String(acc) ? '' : String(a.id))} title="Show only this account">
                          <td><b>{a.name}</b>{!a.is_active && <span className="ml-1 text-xs text-slate-400">(inactive)</span>}<div className="text-xs uppercase text-slate-500">{a.type}{a.provider ? ` · ${a.provider}` : ''}{a.account_no ? ` · ${a.account_no}` : ''}</div></td>
                          <td className="text-right tabular-nums">{tk(a.opening)}</td>
                          <td className="text-right tabular-nums text-emerald-600">{tk(a.in)}</td>
                          <td className="text-right tabular-nums text-rose-600">{tk(a.out)}</td>
                          <td className="text-right font-bold tabular-nums">{tk(a.closing)}</td>
                        </tr>
                      ))}
                      <tr className="bg-slate-50 font-bold dark:bg-slate-800/50"><td>Total</td><td className="text-right">{tk(t.opening)}</td><td className="text-right text-emerald-600">{tk(t.in)}</td><td className="text-right text-rose-600">{tk(t.out)}</td><td className="text-right">{tk(t.closing)}</td></tr>
                    </tbody>
                  </table></div>
                </div>
                <div className="card overflow-hidden">
                  <h3 className="border-b border-slate-100 px-4 py-2.5 text-sm font-bold dark:border-slate-800">Where the money came from and went</h3>
                  {data.kinds.length ? (
                    <div className="space-y-2.5 p-4">
                      {data.kinds.map((k) => {
                        const max = Math.max(...data.kinds.map((x) => Math.max(x.in, x.out)), 1);
                        return (
                          <button type="button" key={k.kind} onClick={() => { setKind(kind === k.kind ? '' : k.kind); setTab('entries'); }} className={cls('block w-full rounded-xl p-2 text-left transition hover:bg-slate-50 dark:hover:bg-slate-800/50', kind === k.kind && 'bg-ocean-50 ring-1 ring-ocean-200 dark:bg-ocean-900/20 dark:ring-ocean-800')}>
                            <div className="mb-1 flex items-baseline justify-between gap-2 text-sm"><b>{k.label}</b><span className="text-xs text-slate-500">{num(k.count)} entries</span></div>
                            {k.in > 0 && <div className="flex items-center gap-2 text-xs"><div className="h-2 rounded-full bg-emerald-500" style={{ width: `${Math.max((k.in / max) * 70, 2)}%` }} /><span className="font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">+{tk(k.in)}</span></div>}
                            {k.out > 0 && <div className="mt-0.5 flex items-center gap-2 text-xs"><div className="h-2 rounded-full bg-rose-500" style={{ width: `${Math.max((k.out / max) * 70, 2)}%` }} /><span className="font-semibold tabular-nums text-rose-700 dark:text-rose-400">−{tk(k.out)}</span></div>}
                          </button>
                        );
                      })}
                    </div>
                  ) : <Empty title="No money moved in this period" />}
                </div>
              </div>

              <div className="card overflow-hidden">
                <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 px-3 py-2 dark:border-slate-800">
                  <div className="flex gap-1 rounded-xl bg-slate-100 p-1 dark:bg-slate-900">{tabBtn('entries', 'All entries', entries.length)}{tabBtn('days', 'Day by day', data.days.length)}</div>
                  {tab === 'entries' && (
                    <>
                      <div className="flex gap-1">{[['', 'In & out'], ['in', 'Money in'], ['out', 'Money out']].map(([v, l]) => <button type="button" key={v} className={cls('chip', dir === v && 'chip-active')} onClick={() => setDir(v)}>{l}</button>)}</div>
                      {kind && <button type="button" className="chip chip-active" onClick={() => setKind('')}>{data.kinds.find((k) => k.kind === kind)?.label} <X className="ml-1 inline h-3 w-3" /></button>}
                      <label className="relative ml-auto w-full sm:w-72"><Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" /><input className="input h-9 pl-9" placeholder="Invoice, customer, supplier, note…" value={q} onChange={(e) => setQ(e.target.value)} /></label>
                    </>
                  )}
                </div>
                {tab === 'entries' ? (
                  <div className="table-wrap max-h-[60vh] overflow-y-auto">
                    <table className="table">
                      <thead className="sticky top-0 z-10"><tr><th>Date</th><th>Account</th><th>Kind</th><th>Document · with</th><th>Note</th><th>By</th><th className="text-right">In</th><th className="text-right">Out</th>{!filtered && <th className="text-right">Balance</th>}</tr></thead>
                      <tbody>
                        {!filtered && <tr className="bg-slate-50 dark:bg-slate-800/40"><td colSpan={8} className="font-semibold">Opening balance</td><td className="text-right font-bold">{tk(t.opening)}</td></tr>}
                        {entries.map((e) => (
                          <tr key={e.id}>
                            <td className="whitespace-nowrap">{fmtDate(e.txn_date)}</td>
                            <td className="whitespace-nowrap">{e.account_name}</td>
                            <td><span className={cls('rounded-full px-2 py-0.5 text-[11px] font-semibold', e.direction === 'in' ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300' : 'bg-rose-50 text-rose-700 dark:bg-rose-900/30 dark:text-rose-300')}>{e.kind_label}</span></td>
                            <td>{e.doc_no && <b className="font-mono text-xs">{e.doc_no}</b>}{e.party && <div className="text-xs text-slate-500">{e.party}</div>}</td>
                            <td className="max-w-[16rem] truncate text-slate-500" title={e.note || ''}>{e.note !== e.doc_no ? e.note : ''}</td>
                            <td className="whitespace-nowrap text-xs text-slate-500">{e.user_name}</td>
                            <td className="text-right font-semibold tabular-nums text-emerald-600">{e.direction === 'in' ? tk(e.amount) : ''}</td>
                            <td className="text-right font-semibold tabular-nums text-rose-600">{e.direction === 'out' ? tk(e.amount) : ''}</td>
                            {!filtered && <td className="text-right font-bold tabular-nums">{tk(e.balance)}</td>}
                          </tr>
                        ))}
                        {!entries.length && <tr><td colSpan={9}><Empty title="No entries" /></td></tr>}
                        {!filtered && entries.length > 0 && <tr className="bg-slate-50 font-bold dark:bg-slate-800/40"><td colSpan={6}>Closing balance</td><td className="text-right text-emerald-600">{tk(t.in)}</td><td className="text-right text-rose-600">{tk(t.out)}</td><td className="text-right">{tk(t.closing)}</td></tr>}
                      </tbody>
                    </table>
                    {data.truncated && <p className="p-3 text-center text-xs text-amber-600">Showing the first 20,000 entries — choose a shorter period.</p>}
                  </div>
                ) : (
                  <div className="table-wrap max-h-[60vh] overflow-y-auto">
                    <table className="table">
                      <thead className="sticky top-0 z-10"><tr><th>Date</th><th className="text-right">Entries</th><th className="text-right">Money in</th><th className="text-right">Money out</th><th className="text-right">Net</th></tr></thead>
                      <tbody>
                        {[...data.days].reverse().map((d) => (
                          <tr key={d.date}><td>{fmtDate(d.date)}</td><td className="text-right">{num(d.count)}</td><td className="text-right text-emerald-600">{tk(d.in)}</td><td className="text-right text-rose-600">{tk(d.out)}</td>
                            <td className={cls('text-right font-bold', d.in - d.out < 0 && 'text-rose-600')}>{tk(d.in - d.out)}</td></tr>
                        ))}
                        {!data.days.length && <tr><td colSpan={5}><Empty title="No money moved in this period" /></td></tr>}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
