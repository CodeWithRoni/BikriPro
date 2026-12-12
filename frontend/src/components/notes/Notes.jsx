/**
 * Notes & reminders (like Karvio): a Notes button for the POS top bar and the Dashboard, the notes list,
 * a small formatted editor, and reminder pop-ups that show on every page.
 * Notes are private — each person sees only what they wrote.
 */
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import {
  StickyNote, Plus, Bell, BellOff, Check, Pencil, Trash2, X, Bold, Italic, Underline, Strikethrough, Heading3,
  List, ListOrdered, Quote, Link2, RemoveFormatting, Undo2, Redo2, AlarmClock, RotateCcw, CalendarClock,
} from 'lucide-react';
import toast from 'react-hot-toast';
import api from '../../api/client';
import { Modal, Spinner } from '../ui';
import { DateInput, TimeInput } from '../ui/DateInput';
import { confirmDialog } from '../ui/Dialogs';
import { cls, fmtDate, todayStr } from '../../utils/format';

// ---------- time helpers (local wall-clock "YYYY-MM-DDTHH:mm") ----------
const pad = (n) => String(n).padStart(2, '0');
const local = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
const plus = (mins) => local(new Date(Date.now() + mins * 60000));
const at = (h, dayShift = 0) => { const d = new Date(); d.setDate(d.getDate() + dayShift); d.setHours(h, 0, 0, 0); return local(d); };
export const niceWhen = (s) => (s ? new Date(s).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true }) : '');
const QUICK = [['In 1 hour', () => plus(60)], ['Tonight 8 PM', () => at(20)], ['Tomorrow 10 AM', () => at(10, 1)], ['Next week', () => at(10, 7)]];
const PRIORITY = [['normal', 'Normal', 'bg-slate-400'], ['important', 'Important', 'bg-amber-500'], ['urgent', 'Urgent', 'bg-rose-500']];

// ---------- safe formatting ----------
const KEEP = new Set(['B', 'STRONG', 'I', 'EM', 'U', 'S', 'STRIKE', 'H3', 'UL', 'OL', 'LI', 'BLOCKQUOTE', 'A', 'BR', 'P', 'DIV']);
export function cleanHtml(html) {
  const doc = new DOMParser().parseFromString(`<div>${html || ''}</div>`, 'text/html');
  const walk = (node) => {
    [...node.childNodes].forEach((c) => {
      if (c.nodeType === 3) return;
      if (c.nodeType !== 1) { c.remove(); return; }
      walk(c);
      if (!KEEP.has(c.tagName)) {
        if (['SCRIPT', 'STYLE', 'IFRAME', 'OBJECT', 'EMBED', 'SVG', 'TEMPLATE'].includes(c.tagName)) c.remove();
        else c.replaceWith(...c.childNodes);
        return;
      }
      const href = c.tagName === 'A' ? (c.getAttribute('href') || '').trim() : '';
      [...c.attributes].forEach((a) => c.removeAttribute(a.name));
      if (c.tagName === 'A' && /^(https?:|mailto:|tel:)/i.test(href)) { c.setAttribute('href', href); c.setAttribute('target', '_blank'); c.setAttribute('rel', 'noopener noreferrer'); }
    });
  };
  const root = doc.body.firstChild; walk(root);
  return root.innerHTML;
}
const textOf = (html) => new DOMParser().parseFromString(`<div>${html || ''}</div>`, 'text/html').body.textContent.trim();
const esc = (t) => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const BODY = 'text-[13.5px] leading-relaxed text-slate-700 dark:text-slate-200 [&_a]:text-ocean-600 [&_a]:underline [&_blockquote]:border-l-[3px] [&_blockquote]:border-slate-300 [&_blockquote]:pl-3 [&_blockquote]:text-slate-500 [&_h3]:text-[15px] [&_h3]:font-bold [&_ol]:list-decimal [&_ol]:pl-5 [&_ul]:list-disc [&_ul]:pl-5';

// ---------- one shared list for the whole app (POS button, Dashboard button, pop-ups) ----------
let state = { list: [], loaded: false };
const subs = new Set();
const emit = (list) => { state = { list, loaded: true }; subs.forEach((f) => f()); };
let loading = null;
const loadNotes = () => {
  loading ||= api.get('/notes').then(({ data }) => emit(data)).catch(() => {}).finally(() => { loading = null; });
  return loading;
};
const saveNote = async (n, msg) => { const { data } = await api.post('/notes', n); emit(data); if (msg) toast.success(msg); return data; };
const deleteNote = async (n) => { const { data } = await api.delete(`/notes/${n.id}`); emit(data); toast.success('Note deleted'); };

export function useNotes() {
  const s = useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => state);
  useEffect(() => { if (!state.loaded) loadNotes(); }, []);
  return s.list;
}
const isDue = (n, now) => n.status !== 'done' && n.remind_at && n.remind_at <= now;

// ---------- the button ----------
export function NotesButton({ className, compact = false }) {
  const list = useNotes();
  const [open, setOpen] = useState(false);
  const now = local(new Date());
  const count = list.filter((n) => n.status !== 'done').length;
  const due = list.some((n) => isDue(n, now));
  return (
    <>
      <button type="button" className={cls(className, 'relative')} onClick={() => setOpen(true)} title="Notes and reminders" aria-label="Notes and reminders">
        <StickyNote className="h-[15px] w-[15px]" /><span className={cls(compact && 'hidden md:inline')}>Notes</span>
        {count > 0 && (
          <span className={cls('absolute -right-1.5 -top-1.5 flex h-[18px] min-w-[18px] items-center justify-center rounded-full border-2 border-white px-1 text-[10.5px] font-bold text-white dark:border-slate-900', due ? 'bg-rose-600' : 'bg-amber-500')}>{count}</span>
        )}
      </button>
      {open && <NotesPanel onClose={() => setOpen(false)} />}
    </>
  );
}

// ---------- reminder date + time ----------
function WhenInput({ value, onChange }) {
  const v = value || plus(60);
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_8.5rem] gap-2">
      <DateInput value={v.slice(0, 10)} aria-label="Reminder date" onChange={(e) => e.target.value && onChange(`${e.target.value}T${v.slice(11, 16)}`)} />
      <TimeInput value={v.slice(11, 16)} aria-label="Reminder time" onChange={(e) => e.target.value && onChange(`${v.slice(0, 10)}T${e.target.value}`)} />
    </div>
  );
}

// ---------- editor ----------
const TOOLS = [
  ['bold', 'Bold', Bold], ['italic', 'Italic', Italic], ['underline', 'Underline', Underline], ['strikeThrough', 'Strikethrough', Strikethrough], null,
  ['h3', 'Heading', Heading3], ['insertUnorderedList', 'Bullet list', List], ['insertOrderedList', 'Numbered list', ListOrdered], ['quote', 'Quote', Quote], ['link', 'Link', Link2], null,
  ['removeFormat', 'Clear formatting', RemoveFormatting], ['undo', 'Undo', Undo2], ['redo', 'Redo', Redo2],
];

export function NoteEditor({ initial, onClose }) {
  const editing = !!initial?.id;
  const [title, setTitle] = useState(initial?.title || '');
  const [date, setDate] = useState(initial?.date || todayStr());
  const [status, setStatus] = useState(initial?.status === 'done' ? 'done' : 'open');
  const [priority, setPriority] = useState(initial?.priority || 'normal');
  const [remind, setRemind] = useState(!!initial?.remind_at);
  const [when, setWhen] = useState(initial?.remind_at || plus(60));
  const [linking, setLinking] = useState(null);
  const [empty, setEmpty] = useState(!textOf(initial?.body));
  const [busy, setBusy] = useState(false);
  const ed = useRef(null);
  const saveRef = useRef(null);
  useEffect(() => { if (ed.current) ed.current.innerHTML = cleanHtml(initial?.body || ''); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    // Esc closes only the editor (not the list behind it); Ctrl + Enter saves
    const h = (e) => {
      if (e.key === 'Escape') { e.stopImmediatePropagation(); e.preventDefault(); onClose(); }
      else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); saveRef.current?.(); }
    };
    window.addEventListener('keydown', h, true);
    return () => window.removeEventListener('keydown', h, true);
  }, [onClose]);

  const cmd = (c) => {
    ed.current?.focus();
    const block = (tag) => document.execCommand('formatBlock', false, document.queryCommandValue('formatBlock').toLowerCase() === tag ? 'div' : tag);
    if (c === 'h3') block('h3');
    else if (c === 'quote') block('blockquote');
    else if (c === 'link') { const sel = window.getSelection(); setLinking({ range: sel.rangeCount ? sel.getRangeAt(0).cloneRange() : null, url: 'https://' }); return; }
    else document.execCommand(c, false, null);
    setEmpty(!ed.current.innerText.trim());
  };
  const addLink = () => {
    const url = linking.url.trim();
    if (/^(https?:\/\/.+|mailto:.+|tel:.+)$/i.test(url)) {
      ed.current.focus();
      const sel = window.getSelection();
      if (linking.range) { sel.removeAllRanges(); sel.addRange(linking.range); }
      if (sel.isCollapsed) document.execCommand('insertHTML', false, `<a href="${esc(url)}">${esc(url)}</a>`);
      else document.execCommand('createLink', false, url);
      setEmpty(false);
    } else toast.error('Links start with https://, mailto: or tel:');
    setLinking(null);
  };
  const can = title.trim() || !empty;
  const save = async () => {
    if (!can || busy) return;
    setBusy(true);
    try {
      await saveNote({ id: initial?.id, title, body: cleanHtml(ed.current?.innerHTML || ''), date, status, priority, remind_at: remind ? when : '' }, editing ? 'Note saved' : 'Note added');
      onClose();
    } catch (e) { toast.error(e.message); } finally { setBusy(false); }
  };
  saveRef.current = save;

  const pill = (on, tone) => cls('inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-xs font-semibold transition', on ? tone : 'border-slate-200 text-slate-500 hover:border-slate-300 dark:border-slate-700 dark:text-slate-400');
  return (
    <div className="bp-modal fixed inset-0 z-[60] flex items-end justify-center bg-slate-900/50 backdrop-blur-sm sm:items-center sm:p-4" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" aria-label={editing ? 'Edit note' : 'New note'} className="flex max-h-[94vh] w-full max-w-2xl flex-col overflow-hidden rounded-t-3xl bg-white shadow-2xl dark:bg-slate-900 sm:rounded-2xl">
        <div className="flex items-center gap-3 border-b border-slate-100 px-5 py-4 dark:border-slate-800">
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-100 text-amber-600 dark:bg-amber-900/30 dark:text-amber-300"><StickyNote className="h-5 w-5" /></span>
          <div className="min-w-0 flex-1">
            <h3 className="text-base font-bold">{editing ? 'Edit note' : 'New note'}</h3>
            <p className="text-xs text-slate-500">Write it down and set a reminder if needed</p>
          </div>
          <button type="button" onClick={onClose} className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800" aria-label="Close"><X className="h-5 w-5" /></button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
          <input className="w-full border-0 border-b border-slate-200 bg-transparent pb-2 text-lg font-bold outline-none placeholder:font-semibold placeholder:text-slate-400 focus:border-ocean-500 dark:border-slate-700" autoFocus
            value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} placeholder="Title — e.g. Call supplier about delivery" aria-label="Note title" />

          <div className="overflow-hidden rounded-xl border border-slate-200 focus-within:border-ocean-400 focus-within:ring-4 focus-within:ring-ocean-100 dark:border-slate-700 dark:focus-within:ring-ocean-900/40">
            <div role="toolbar" aria-label="Formatting" className="flex flex-wrap items-center gap-0.5 border-b border-slate-100 bg-slate-50 px-1.5 py-1 dark:border-slate-800 dark:bg-slate-800/50">
              {TOOLS.map((t, i) => (t ? (() => { const Icon = t[2]; return (
                <button key={t[0]} type="button" title={t[1]} aria-label={t[1]} onMouseDown={(e) => { e.preventDefault(); cmd(t[0]); }}
                  className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-600 hover:bg-white hover:text-ocean-700 hover:shadow-sm dark:text-slate-300 dark:hover:bg-slate-700">
                  <Icon className="h-4 w-4" />
                </button>
              ); })() : <span key={`s${i}`} className="mx-1 h-5 w-px bg-slate-200 dark:bg-slate-700" />))}
            </div>
            {linking && (
              <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 bg-ocean-50/60 px-3 py-2 dark:border-slate-800 dark:bg-ocean-900/20">
                <input className="input h-9 min-w-0 flex-1" autoFocus aria-label="Link address" value={linking.url} onChange={(e) => setLinking({ ...linking, url: e.target.value })}
                  onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addLink(); } }} />
                <button type="button" className="btn-primary h-9 px-3 text-xs" onClick={addLink}>Add link</button>
                <button type="button" className="btn-secondary h-9 px-3 text-xs" onClick={() => setLinking(null)}>Cancel</button>
              </div>
            )}
            <div className="relative">
              {empty && <span className="pointer-events-none absolute left-3.5 top-3 text-[13.5px] text-slate-400">Write your note…</span>}
              <div ref={ed} contentEditable suppressContentEditableWarning role="textbox" aria-multiline="true" aria-label="Note"
                className={cls('min-h-[9rem] max-h-[40vh] overflow-y-auto px-3.5 py-3 outline-none', BODY)}
                onInput={() => setEmpty(!ed.current.innerText.trim())}
                onPaste={(e) => { e.preventDefault(); document.execCommand('insertText', false, e.clipboardData.getData('text/plain')); }} />
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-[11rem_auto_minmax(0,1fr)]">
            <div>
              <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-500">Date</p>
              <DateInput value={date} onChange={(e) => e.target.value && setDate(e.target.value)} aria-label="Note date" />
            </div>
            <div>
              <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-500">Status</p>
              <div className="flex gap-1.5" role="radiogroup" aria-label="Status">
                {[['open', 'Open', 'border-ocean-300 bg-ocean-50 text-ocean-700 dark:border-ocean-700 dark:bg-ocean-900/30 dark:text-ocean-300'], ['done', 'Closed', 'border-emerald-300 bg-emerald-50 text-emerald-700 dark:border-emerald-800 dark:bg-emerald-900/30 dark:text-emerald-300']].map(([v, l, tone]) => (
                  <button key={v} type="button" role="radio" aria-checked={status === v} className={pill(status === v, tone)} onClick={() => setStatus(v)}>{v === 'done' && <Check className="h-3.5 w-3.5" />}{l}</button>
                ))}
              </div>
            </div>
            <div>
              <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-500">Priority</p>
              <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Priority">
                {PRIORITY.map(([v, l, dot]) => (
                  <button key={v} type="button" role="radio" aria-checked={priority === v} onClick={() => setPriority(v)}
                    className={pill(priority === v, v === 'urgent' ? 'border-rose-300 bg-rose-50 text-rose-700 dark:border-rose-800 dark:bg-rose-900/30 dark:text-rose-300' : v === 'important' ? 'border-amber-300 bg-amber-50 text-amber-700 dark:border-amber-800 dark:bg-amber-900/30 dark:text-amber-300' : 'border-slate-300 bg-slate-100 text-slate-700 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-200')}>
                    <span className={cls('h-2 w-2 rounded-full', dot)} />{l}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className={cls('rounded-2xl border p-3.5 transition', remind ? 'border-ocean-200 bg-ocean-50/60 dark:border-ocean-800 dark:bg-ocean-900/20' : 'border-slate-200 dark:border-slate-700')}>
            <div className="flex items-center gap-3">
              <span className={cls('flex h-9 w-9 items-center justify-center rounded-xl', remind ? 'bg-ocean-600 text-white' : 'bg-slate-100 text-slate-500 dark:bg-slate-800')}><Bell className="h-[18px] w-[18px]" /></span>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-bold">Reminder</p>
                <p className="text-xs text-slate-500">{remind ? `On — a pop-up at ${niceWhen(when)}, on whichever page you are` : 'Off — turn on to get a pop-up at the time you choose'}</p>
              </div>
              <button type="button" role="switch" aria-checked={remind} aria-label="Reminder on" onClick={() => setRemind(!remind)}
                className={cls('relative h-6 w-11 shrink-0 rounded-full transition', remind ? 'bg-ocean-600' : 'bg-slate-300 dark:bg-slate-600')}>
                <span className={cls('absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all', remind ? 'left-[22px]' : 'left-0.5')} />
              </button>
            </div>
            {remind && (
              <div className="mt-3 space-y-2.5">
                <WhenInput value={when} onChange={setWhen} />
                <div className="flex flex-wrap gap-1.5">
                  {QUICK.map(([l, f]) => <button key={l} type="button" className="chip" onClick={() => setWhen(f())}>{l}</button>)}
                </div>
              </div>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 border-t border-slate-100 px-5 py-3.5 dark:border-slate-800">
          <span className="hidden text-xs text-slate-400 sm:inline"><kbd className="rounded border px-1">Ctrl</kbd> + <kbd className="rounded border px-1">Enter</kbd> to save · <kbd className="rounded border px-1">Esc</kbd> to close</span>
          <span className="flex-1" />
          <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
          <button type="button" className="btn-primary" disabled={!can || busy} onClick={save}>{busy ? <Spinner className="h-4 w-4 text-white" /> : <Check className="h-4 w-4" />} Save note</button>
        </div>
      </div>
    </div>
  );
}

// ---------- list ----------
const PR_BAR = { urgent: 'before:bg-rose-500', important: 'before:bg-amber-500', normal: 'before:bg-slate-300 dark:before:bg-slate-600' };

function NoteCard({ n, onEdit }) {
  const [busy, setBusy] = useState(false);
  const run = async (fn) => { setBusy(true); try { await fn(); } catch (e) { toast.error(e.message); } finally { setBusy(false); } };
  const due = isDue(n, local(new Date()));
  const pr = n.priority || 'normal';
  const done = n.status === 'done';
  const remove = async () => {
    if (await confirmDialog({ title: 'Delete note?', message: `Delete "${n.title || textOf(n.body).slice(0, 60) || 'this note'}"? This cannot be undone.`, confirmText: 'Delete', danger: true })) run(() => deleteNote(n));
  };
  const small = 'inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-semibold transition disabled:opacity-50';
  return (
    <div className={cls('relative overflow-hidden rounded-2xl border border-slate-200 bg-white p-3.5 pl-5 before:absolute before:inset-y-0 before:left-0 before:w-1 dark:border-slate-700 dark:bg-slate-900', PR_BAR[pr], done && 'opacity-60')}>
      <div className="flex items-start gap-2">
        <b className={cls('min-w-0 flex-1 text-[14.5px]', done && 'line-through')}>{n.title || textOf(n.body).split('\n')[0] || 'Note'}</b>
        {pr !== 'normal' && <span className={cls('rounded-full px-2 py-0.5 text-[10.5px] font-bold uppercase', pr === 'urgent' ? 'bg-rose-100 text-rose-700 dark:bg-rose-900/40 dark:text-rose-300' : 'bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300')}>{pr}</span>}
        <span className="shrink-0 text-xs text-slate-400">{fmtDate(n.date)}</span>
      </div>
      {textOf(n.body) && <div className={cls('mt-1.5', BODY)} dangerouslySetInnerHTML={{ __html: cleanHtml(n.body) }} />}
      <div className="mt-2.5 flex flex-wrap items-center gap-1">
        {n.remind_at
          ? <span className={cls('inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11.5px] font-semibold', due ? 'bg-rose-100 text-rose-700 dark:bg-rose-900/40 dark:text-rose-300' : 'bg-ocean-50 text-ocean-700 dark:bg-ocean-900/30 dark:text-ocean-300')}><AlarmClock className="h-3 w-3" />{niceWhen(n.remind_at)}</span>
          : <span className="text-[11.5px] text-slate-400">No reminder</span>}
        <span className="flex-1" />
        <button type="button" className={cls(small, 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800')} onClick={onEdit}><Pencil className="h-3.5 w-3.5" /> Edit</button>
        <button type="button" disabled={busy} className={cls(small, done ? 'text-ocean-700 hover:bg-ocean-50' : 'text-emerald-700 hover:bg-emerald-50 dark:text-emerald-300 dark:hover:bg-emerald-900/20')}
          onClick={() => run(() => saveNote({ ...n, status: done ? 'open' : 'done' }, done ? 'Opened again' : 'Note closed'))}>
          {done ? <><RotateCcw className="h-3.5 w-3.5" /> Open again</> : <><Check className="h-3.5 w-3.5" /> Close</>}
        </button>
        <button type="button" disabled={busy} aria-label="Delete note" className={cls(small, 'text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-900/20')} onClick={remove}><Trash2 className="h-3.5 w-3.5" /></button>
      </div>
    </div>
  );
}

function NotesPanel({ onClose }) {
  const list = useNotes();
  const [editing, setEditing] = useState(null); // null | 'new' | note
  const open = list.filter((n) => n.status !== 'done');
  const done = list.filter((n) => n.status === 'done');
  return (
    <Modal open size="md" title="Notes & reminders" onClose={() => !editing && onClose()}
      footer={<><span className="mr-auto self-center text-xs text-slate-500">Only you see your notes.</span><button type="button" className="btn-secondary" onClick={onClose}>Close</button></>}>
      <div className="mb-3 flex items-center gap-2">
        <b className="text-sm">{open.length} open</b>{done.length > 0 && <span className="text-sm text-slate-400">· {done.length} closed</span>}
        <span className="flex-1" />
        <button type="button" className="btn-primary" onClick={() => setEditing('new')}><Plus className="h-4 w-4" /> New note</button>
      </div>
      <div className="space-y-2.5">
        {open.length ? open.map((n) => <NoteCard key={n.id} n={n} onEdit={() => setEditing(n)} />) : (
          <div className="rounded-2xl border border-dashed border-slate-200 px-4 py-8 text-center dark:border-slate-700">
            <StickyNote className="mx-auto h-8 w-8 text-amber-400" />
            <p className="mt-2 text-sm font-semibold">No open notes</p>
            <p className="text-xs text-slate-500">Press New note to write one. Notes you write are only seen by you.</p>
          </div>
        )}
        {done.length > 0 && <>
          <h4 className="pt-2 text-xs font-bold uppercase tracking-wide text-slate-400">Closed</h4>
          {done.map((n) => <NoteCard key={n.id} n={n} onEdit={() => setEditing(n)} />)}
        </>}
      </div>
      {editing && <NoteEditor initial={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
    </Modal>
  );
}

// ---------- reminder pop-ups (mounted once in the app layout, so they show on every page) ----------
export function NoteReminders() {
  const list = useNotes();
  const [now, setNow] = useState(() => local(new Date()));
  const [hidden, setHidden] = useState({});
  const [picking, setPicking] = useState(null);
  const [pickAt, setPickAt] = useState('');
  const [editing, setEditing] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const t = setInterval(() => setNow(local(new Date())), 20000);
    const r = setInterval(loadNotes, 5 * 60000); // pick up notes written on another device
    return () => { clearInterval(t); clearInterval(r); };
  }, []);
  const due = useMemo(() => list.filter((n) => isDue(n, now) && hidden[n.id] !== n.remind_at), [list, now, hidden]);
  const act = async (n, patch, msg) => {
    setBusy(true);
    try { await saveNote({ ...n, ...patch }, msg); setPicking(null); } catch (e) { toast.error(e.message); } finally { setBusy(false); }
  };
  if (!due.length && !editing) return null;
  const btn = 'inline-flex h-8 items-center gap-1 rounded-lg px-2.5 text-xs font-semibold transition disabled:opacity-50';
  return (
    <>
      <div role="region" aria-label="Reminders" className="fixed bottom-4 right-4 z-[55] flex w-[min(24rem,calc(100vw-2rem))] flex-col gap-3">
        {due.slice(0, 3).map((n) => {
          const pr = n.priority || 'normal';
          return (
            <div key={n.id} role="alertdialog" aria-label="Reminder"
              className={cls('animate-[bpPop_180ms_ease-out] overflow-hidden rounded-2xl border bg-white shadow-[0_20px_50px_-15px_rgb(0_0_0/.35)] dark:bg-slate-900',
                pr === 'urgent' ? 'border-rose-300 dark:border-rose-800' : pr === 'important' ? 'border-amber-300 dark:border-amber-800' : 'border-ocean-200 dark:border-ocean-800')}>
              <div className={cls('flex items-center gap-2 px-3.5 py-2 text-white', pr === 'urgent' ? 'bg-rose-600' : pr === 'important' ? 'bg-amber-500' : 'bg-ocean-600')}>
                <AlarmClock className="h-4 w-4 animate-pulse" /><b className="text-[13px]">Reminder</b>
                <span className="text-xs opacity-85">{niceWhen(n.remind_at)}</span>
                <span className="flex-1" />
                <button type="button" className="rounded-md p-0.5 hover:bg-white/20" onClick={() => setHidden({ ...hidden, [n.id]: n.remind_at })} aria-label="Hide for now"><X className="h-4 w-4" /></button>
              </div>
              <div className="px-3.5 py-3">
                {n.title && <b className="block text-[14.5px]">{n.title}</b>}
                {textOf(n.body) && <div className={cls('mt-1 max-h-32 overflow-y-auto', BODY)} dangerouslySetInnerHTML={{ __html: cleanHtml(n.body) }} />}
                {picking === n.id && (
                  <div className="mt-2.5 space-y-2 rounded-xl bg-slate-50 p-2.5 dark:bg-slate-800/60">
                    <WhenInput value={pickAt} onChange={setPickAt} />
                    <button type="button" className="btn-primary h-8 w-full text-xs" disabled={busy} onClick={() => act(n, { remind_at: pickAt }, 'Reminder moved')}>Set new time</button>
                  </div>
                )}
                <div className="mt-3 flex flex-wrap gap-1">
                  <button type="button" disabled={busy} className={cls(btn, 'bg-emerald-600 text-white hover:bg-emerald-700')} onClick={() => act(n, { status: 'done' }, 'Done')}><Check className="h-3.5 w-3.5" /> Done</button>
                  <button type="button" disabled={busy} className={cls(btn, 'border border-slate-200 hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800')} onClick={() => act(n, { remind_at: plus(60) }, 'Reminder in 1 hour')}>1 hour later</button>
                  <button type="button" disabled={busy} className={cls(btn, 'border border-slate-200 hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800')} onClick={() => act(n, { remind_at: at(10, 1) }, 'Reminder tomorrow')}>Tomorrow</button>
                  <button type="button" className={cls(btn, 'border border-slate-200 hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800', picking === n.id && 'border-ocean-400 text-ocean-700')} onClick={() => { setPickAt(plus(60)); setPicking(picking === n.id ? null : n.id); }}><CalendarClock className="h-3.5 w-3.5" /> New date</button>
                  <button type="button" className={cls(btn, 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800')} onClick={() => setEditing(n)}><Pencil className="h-3.5 w-3.5" /> Edit</button>
                  <button type="button" disabled={busy} title="Stop the reminder — the note stays" className={cls(btn, 'text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800')} onClick={() => act(n, { remind_at: '' }, 'Reminder dismissed — the note stays')}><BellOff className="h-3.5 w-3.5" /> Dismiss</button>
                </div>
              </div>
            </div>
          );
        })}
        {due.length > 3 && <div className="rounded-xl bg-slate-900/85 px-3 py-2 text-center text-xs font-semibold text-white">+{due.length - 3} more — open Notes</div>}
      </div>
      {editing && <NoteEditor initial={editing} onClose={() => setEditing(null)} />}
    </>
  );
}
