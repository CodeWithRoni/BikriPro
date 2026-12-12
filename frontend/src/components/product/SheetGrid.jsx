import { Fragment, useState } from 'react';
import { Trash2, CopyCheck, ClipboardPaste } from 'lucide-react';
import { cls } from '../../utils/format';

/** Cells copied from Excel / Google Sheets: rows by newline, cells by tab. */
export const parseClip = (text) => {
  const t = String(text || '').replace(/\r/g, '').replace(/\n+$/, '');
  if (!/[\t\n]/.test(t)) return null;
  return t.split('\n').map((r) => r.split('\t').map((c) => c.trim()));
};

/**
 * A small spreadsheet for variant rows: one column per field, "Apply to all" row on top,
 * and pasting a block copied from Excel fills the cells right and down from where it lands.
 *  cols: [{ key, label, width, kind: 'text'|'num'|'custom', render?(row, i), placeholder?, apply?: false }]
 */
export default function SheetGrid({ rows, cols, onChange, onPaste, onRemove, canRemove, rowHead, rowTail, rowBelow, applyAll = true }) {
  const [all, setAll] = useState({});
  const [flash, setFlash] = useState(false);
  const template = `${rowHead ? 'minmax(0,1fr) ' : ''}${cols.map((c) => `minmax(0,${c.width || '1fr'})`).join(' ')}${rowTail ? ' minmax(0,1.05fr)' : ''} 2rem`;
  const style = { '--cols': template };
  const applyCols = cols.filter((c) => c.kind !== 'custom' && c.apply !== false);

  const apply = (k) => {
    if (all[k] === undefined || all[k] === '') return;
    rows.forEach((_, i) => onChange(i, k, all[k]));
  };
  const filled = applyCols.filter((c) => all[c.key] !== undefined && all[c.key] !== '');
  /** The "Apply to all" button: every box filled on that row goes into every variant row. */
  const applyEvery = () => {
    if (!filled.length) return;
    filled.forEach((c) => apply(c.key));
    setFlash(true); setTimeout(() => setFlash(false), 700);
  };
  const paste = (e, i, ci) => {
    const m = parseClip(e.clipboardData?.getData('text'));
    if (!m) return;
    e.preventDefault();
    const keys = cols.slice(ci).filter((c) => c.kind !== 'custom').map((c) => c.key);
    onPaste(i, keys, m);
  };
  const input = (c, r, i, ci) => (
    <input className={cls('input-sm', c.kind === 'num' && 'no-spin text-right')} type={c.kind === 'num' ? 'number' : 'text'} min={c.kind === 'num' ? 0 : undefined} step="any"
      inputMode={c.kind === 'num' ? 'decimal' : undefined} placeholder={c.placeholder} value={r[c.key] ?? ''} aria-label={c.label}
      onChange={(e) => onChange(i, c.key, e.target.value)} onPaste={(e) => paste(e, i, ci)} />
  );

  return (
    <div className="rounded-xl border border-slate-200 dark:border-slate-800">
      <div style={style} className="hidden gap-2 rounded-t-xl border-b border-slate-200 bg-slate-50 px-3 py-2 text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:border-slate-800 dark:bg-slate-800/50 lg:grid lg:[grid-template-columns:var(--cols)]">
        {rowHead && <span>Variant</span>}
        {cols.map((c) => <span key={c.key} className={cls('truncate', c.kind === 'num' && 'text-right')}>{c.label}</span>)}
        {rowTail && <span className="text-right">Profit</span>}<span />
      </div>
      {applyAll && rows.length > 1 && applyCols.length > 0 && (
        <div style={style} className="hidden items-center gap-2 border-b border-dashed border-ocean-200 bg-ocean-50/60 px-3 py-1.5 dark:border-ocean-900 dark:bg-ocean-950/30 lg:grid lg:[grid-template-columns:var(--cols)]">
          {rowHead && (
            <button type="button" disabled={!filled.length} onClick={applyEvery}
              title={filled.length ? `Put ${filled.map((c) => c.label).join(', ')} on every row` : 'Type a value in the boxes on this row first'}
              className="flex w-fit items-center gap-1 rounded-lg bg-ocean-600 px-2 py-1 text-[11px] font-semibold text-white shadow-sm transition hover:bg-ocean-700 disabled:bg-transparent disabled:text-ocean-700/70 disabled:shadow-none dark:disabled:text-ocean-300/70">
              <CopyCheck className="h-3.5 w-3.5" /> Apply to all
            </button>
          )}
          {cols.map((c) => (c.kind === 'custom' || c.apply === false ? <span key={c.key} /> : (
            <div key={c.key} className="flex min-w-0 items-center gap-1">
              <input className={cls('input-sm min-w-0 bg-white py-1 dark:bg-slate-900', c.kind === 'num' && 'no-spin text-right')} type={c.kind === 'num' ? 'number' : 'text'} step="any" placeholder="all"
                value={all[c.key] ?? ''} onChange={(e) => setAll({ ...all, [c.key]: e.target.value })} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); apply(c.key); } }} aria-label={`${c.label} for all`} />
              <button type="button" className="shrink-0 rounded-md px-1 text-[10px] font-bold text-ocean-700 hover:bg-ocean-100 disabled:opacity-30 dark:text-ocean-300 dark:hover:bg-ocean-900" disabled={all[c.key] === undefined || all[c.key] === ''} onClick={() => apply(c.key)} title={`Set ${c.label} on every row`}>↓</button>
            </div>
          )))}
          {rowTail && <span />}<span />
        </div>
      )}
      <div className={cls('divide-y divide-slate-100 transition-colors duration-500 dark:divide-slate-800', rows.length > 7 && 'max-h-[22rem] overflow-y-auto', flash && 'bg-emerald-50/70 dark:bg-emerald-900/10')}>
        {rows.map((r, i) => (
          // eslint-disable-next-line react/no-array-index-key
          <Fragment key={r.id || r._k || i}>
            <div style={style} className="relative grid grid-cols-2 gap-2 p-3 pr-11 sm:grid-cols-4 lg:items-center lg:py-2 lg:pr-3 lg:[grid-template-columns:var(--cols)]">
              {rowHead && <div className="col-span-2 min-w-0 sm:col-span-4 lg:col-span-1">{rowHead(r, i)}</div>}
              {cols.map((c, ci) => (
                <label key={c.key} className="block min-w-0">
                  <span className="mb-1 block text-[10px] font-semibold uppercase tracking-wide text-slate-500 lg:hidden">{c.label}</span>
                  {c.kind === 'custom' ? c.render(r, i) : input(c, r, i, ci)}
                </label>
              ))}
              {rowTail && <div className="col-span-2 self-center sm:col-span-4 lg:col-span-1">{rowTail(r, i)}</div>}
              <div className="absolute right-2 top-2 lg:static lg:flex lg:justify-center">
                {canRemove?.(r, i) && <button type="button" className="rounded-md p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-500 dark:hover:bg-rose-900/30" onClick={() => onRemove(i)} aria-label="Remove row"><Trash2 className="h-4 w-4" /></button>}
              </div>
            </div>
            {rowBelow?.(r, i)}
          </Fragment>
        ))}
      </div>
      <p className="flex items-center gap-1.5 border-t border-slate-100 px-3 py-1.5 text-[11px] text-slate-400 dark:border-slate-800"><ClipboardPaste className="h-3 w-3" /> Copy cells from Excel and paste into any box — they fill right and down.</p>
    </div>
  );
}
