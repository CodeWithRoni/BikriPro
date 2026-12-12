import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, HelpCircle, Trash2, X } from 'lucide-react';
import { cls } from '../../utils/format';

/*
 * BikriPro's own confirm / input pop-ups — used instead of the browser's confirm() and prompt().
 *
 *   if (!(await confirmDialog({ title: 'Delete "XS"?', danger: true }))) return;
 *   const name = await promptDialog({ title: 'New brand', label: 'Brand name' });   // null when cancelled
 *
 * <DialogHost /> is mounted once in main.jsx.
 */
let push = null;
const queue = [];
const open = (d) => new Promise((resolve) => {
  const item = { ...d, resolve };
  if (push) push(item); else queue.push(item);
});

/** Yes / no question. Resolves true or false. */
export function confirmDialog(opts) {
  const o = typeof opts === 'string' ? { title: opts } : { ...(opts || {}) };
  // "Delete X? It will …" → short title, the rest as the message
  const m = !o.message && /^(.+?\?)\s+(\S[\s\S]*)$/.exec(o.title || '');
  if (m) { o.title = m[1]; o.message = m[2]; }
  return open({ kind: 'confirm', ...o });
}

/** One text box. Resolves the trimmed text, or null when cancelled. */
export function promptDialog(opts) {
  const o = typeof opts === 'string' ? { title: opts } : opts || {};
  return open({ kind: 'prompt', ...o });
}

/** Just a message with an OK button (e.g. a link to copy). Resolves when closed. */
export function infoDialog(opts) {
  const o = typeof opts === 'string' ? { title: opts } : opts || {};
  return open({ kind: 'info', ...o });
}

export function DialogHost() {
  const [items, setItems] = useState([]);
  useEffect(() => {
    push = (item) => setItems((l) => [...l, item]);
    while (queue.length) push(queue.shift());
    return () => { push = null; };
  }, []);
  const top = items[items.length - 1];
  if (!top) return null;
  const done = (value) => { top.resolve(value); setItems((l) => l.slice(0, -1)); };
  return createPortal(<DialogBox key={items.length} d={top} done={done} />, document.body);
}

function DialogBox({ d, done }) {
  const [text, setText] = useState(d.defaultValue ?? '');
  const okRef = useRef(null);
  const inputRef = useRef(null);
  const cancelValue = d.kind === 'prompt' ? null : d.kind === 'info' ? undefined : false;
  const ok = () => {
    if (d.kind === 'prompt') {
      const v = String(text).trim();
      if (!v && !d.allowEmpty) { inputRef.current?.focus(); return; }
      done(v);
    } else done(d.kind === 'info' ? undefined : true);
  };

  useEffect(() => {
    const t = setTimeout(() => {
      if (d.kind === 'prompt') { inputRef.current?.focus(); inputRef.current?.select(); } else okRef.current?.focus();
    }, 0);
    const onKey = (e) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); done(cancelValue); }
    };
    window.addEventListener('keydown', onKey, true);
    return () => { clearTimeout(t); window.removeEventListener('keydown', onKey, true); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const danger = !!d.danger;
  const Icon = d.icon || (danger ? (d.kind === 'confirm' ? Trash2 : AlertTriangle) : d.kind === 'confirm' ? HelpCircle : null);
  return (
    <div className="bp-modal fixed inset-0 z-[90] flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-sm"
      onMouseDown={(e) => e.target === e.currentTarget && done(cancelValue)} role="presentation">
      <form role="alertdialog" aria-modal="true" aria-labelledby="bp-dlg-title"
        className="w-full max-w-sm animate-[bpPop_.14s_ease-out] rounded-2xl bg-white shadow-2xl dark:bg-slate-900"
        onSubmit={(e) => { e.preventDefault(); ok(); }}>
        <div className="flex items-start gap-3 px-5 pb-2 pt-5">
          {Icon && (
            <div className={cls('shrink-0 rounded-xl p-2.5', danger ? 'bg-rose-50 text-rose-600 dark:bg-rose-900/30 dark:text-rose-300' : 'bg-ocean-50 text-ocean-600 dark:bg-ocean-900/30 dark:text-ocean-300')}>
              <Icon className="h-5 w-5" />
            </div>
          )}
          <div className="min-w-0 flex-1">
            <h3 id="bp-dlg-title" className="break-words text-base font-bold text-slate-800 dark:text-white">{d.title}</h3>
            {d.message && <p className="mt-1 whitespace-pre-line break-words text-sm text-slate-500 dark:text-slate-400">{d.message}</p>}
          </div>
          <button type="button" onClick={() => done(cancelValue)} className="-mr-1 -mt-1 rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-slate-800" aria-label="Close"><X className="h-4 w-4" /></button>
        </div>
        {d.kind === 'prompt' && (
          <div className="px-5 pt-2">
            {d.label && <span className="label">{d.label}</span>}
            <input ref={inputRef} className="input" value={text} placeholder={d.placeholder || ''} inputMode={d.inputMode} maxLength={d.maxLength || 200}
              onChange={(e) => setText(d.digits ? e.target.value.replace(/[^\d+]/g, '') : e.target.value)} />
            {d.hint && <span className="mt-1 block text-xs text-slate-400">{d.hint}</span>}
          </div>
        )}
        {d.kind === 'info' && d.copyText && (
          <div className="px-5 pt-2"><input className="input font-mono text-xs" readOnly value={d.copyText} onFocus={(e) => e.target.select()} /></div>
        )}
        <div className="mt-4 flex justify-end gap-2 border-t border-slate-100 px-5 py-3.5 dark:border-slate-800">
          {d.kind !== 'info' && <button type="button" className="btn-secondary" onClick={() => done(cancelValue)}>{d.cancelText || 'Cancel'}</button>}
          <button ref={okRef} type="submit" className={danger ? 'btn-danger' : 'btn-primary'}>
            {d.confirmText || (d.kind === 'info' ? 'OK' : danger ? 'Delete' : d.kind === 'prompt' ? 'Save' : 'Yes')}
          </button>
        </div>
      </form>
    </div>
  );
}
