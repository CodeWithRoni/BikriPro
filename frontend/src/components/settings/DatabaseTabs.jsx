import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Database, ArrowUpFromLine, ArrowDownToLine, ShieldAlert, Cloud, KeyRound, Copy, Check, Clock, HardDrive, ExternalLink, RefreshCw } from 'lucide-react';
import toast from 'react-hot-toast';
import api from '../../api/client';
import useApi from '../../hooks/useApi';
import { Field, Modal, Badge, Spinner } from '../ui';
import Select from '../ui/Select';
import { TimeInput } from '../ui/DateInput';
import { confirmDialog } from '../ui/Dialogs';
import { encryptBackup, decryptBackup, MIN_BACKUP_PASSWORD } from '../../utils/backupFile';
import { fmtDateTime, cls } from '../../utils/format';

/*
 * Shop Setup → Database and Shop Setup → Google Drive (owner only), laid out like Karvio:
 *   Database:     overview (records per table, last download / restore, scheduled backup) · Export · Import · Reset
 *   Google Drive: Step 1 how to get your Google keys · Step 2 save them · Step 3 connect · daily time, keep, back up now
 */

const MAIN = ['products', 'product_variants', 'customers', 'suppliers', 'sales', 'sale_items', 'purchases', 'expenses', 'account_transactions', 'users'];
const label = (t) => ({ product_variants: 'Product variants', sale_items: 'Sale lines', account_transactions: 'Money entries', purchase_items: 'Purchase lines', activity_logs: 'Activity log', sms_logs: 'SMS log' }[t]
  || t.replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase()));
const clock12 = (t) => { const [h, m] = String(t || '00:00').split(':').map(Number); return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`; };


function CardHead({ icon: Icon, tone = 'ocean', title, right }) {
  const tones = { ocean: 'bg-ocean-50 text-ocean-600 dark:bg-ocean-900/30 dark:text-ocean-300', green: 'bg-emerald-50 text-emerald-600 dark:bg-emerald-900/30 dark:text-emerald-300', rose: 'bg-rose-50 text-rose-600 dark:bg-rose-900/30 dark:text-rose-300', sky: 'bg-sky-50 text-sky-600 dark:bg-sky-900/30 dark:text-sky-300' };
  return (
    <div className="mb-3 flex items-center gap-2.5">
      <span className={cls('rounded-xl p-2', tones[tone])}><Icon className="h-5 w-5" /></span>
      <h2 className="text-base font-bold">{title}</h2>
      {right && <span className="ml-auto">{right}</span>}
    </div>
  );
}
function Stamp({ title, value, sub, tone }) {
  return (
    <div className={cls('rounded-xl border px-3 py-2.5', tone === 'ok' ? 'border-emerald-200 bg-emerald-50/50 dark:border-emerald-900 dark:bg-emerald-900/10' : tone === 'warn' ? 'border-amber-200 bg-amber-50/60 dark:border-amber-900 dark:bg-amber-900/10' : 'border-slate-200 dark:border-slate-700')}>
      <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">{title}</p>
      <p className="truncate font-bold">{value}</p>
      {sub && <p className="truncate text-xs text-slate-500">{sub}</p>}
    </div>
  );
}

// ---------------------------------------------------------------- Database tab
export function DatabaseTab({ onOpenDrive }) {
  const info = useApi('/settings/database/info');
  const drive = useApi('/settings/drive');
  const fileRef = useRef(null);
  const [restore, setRestore] = useState(null);
  const [backupForm, setBackupForm] = useState(null);
  const [reset, setReset] = useState(null);
  const [busy, setBusy] = useState('');
  const d = info.data;
  const dr = drive.data;

  const exportDb = async () => {
    setBusy('export');
    try {
      const res = await api.get('/settings/backup/export', { responseType: 'blob', timeout: 300000 });
      const a = document.createElement('a');
      const encrypted = await encryptBackup(res.data, backupForm.password);
      a.href = URL.createObjectURL(encrypted);
      a.download = `bikripro-backup-${new Date().toISOString().slice(0, 10)}.bikripro`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 30000);
      setBackupForm(null);
      toast.success('Encrypted backup downloaded');
      info.reload();
    } catch (e) { toast.error(e.message); } finally { setBusy(''); }
  };
  const doRestore = async () => {
    setBusy('restore');
    try {
      const fd = new FormData();
      if (restore.encrypted) fd.append('file', await decryptBackup(restore.file, restore.password), 'restored-backup.json');
      else fd.append('file', restore.file);
      fd.append('pin', restore.pin);
      const { data } = await api.post('/settings/backup/import', fd, { timeout: 300000 });
      toast.success(`Restored backup from ${fmtDateTime(data.exported_at)}`);
      setRestore(null);
      setTimeout(() => window.location.reload(), 800);
    } catch (e) { toast.error(e.message); } finally { setBusy(''); }
  };
  const doReset = async () => {
    setBusy('reset');
    try { const { data } = await api.post('/settings/reset', { ...reset, all: true }); toast.success(data.message); setReset(null); info.reload(); } catch (e) { toast.error(e.message); } finally { setBusy(''); }
  };

  const shown = d ? [...MAIN.map((n) => d.tables.find((t) => t.name === n)).filter(Boolean), ...d.tables.filter((t) => !MAIN.includes(t.name) && t.rows > 0)] : [];
  const driveOn = dr?.connected && dr?.on;
  return (
    <div className="max-w-5xl space-y-4">
      <div className="card p-5">
        <CardHead icon={Database} title="Database" right={d && <span className="text-xs text-slate-500">{d.total.toLocaleString('en-IN')} records in {d.tables.length} tables</span>} />
        {!d ? <div className="flex justify-center py-8"><Spinner /></div> : (
          <>
            <div className="mb-3 grid gap-2.5 sm:grid-cols-3">
              <Stamp title="Last download" value={d.last_export ? fmtDateTime(d.last_export) : '—'} sub={d.last_export ? 'Backup file saved from this tab' : 'Not downloaded yet'} />
              {driveOn
                ? <Stamp tone={dr.last_error ? 'warn' : 'ok'} title="Scheduled backups" value={`Google Drive · ${clock12(dr.time)} daily`} sub={dr.last_ok ? `Last saved ${fmtDateTime(dr.last_ok)}` : dr.next_at ? `First backup ${fmtDateTime(dr.next_at)}` : ''} />
                : <Stamp title="Scheduled backups" value="Off" sub={<button type="button" className="font-semibold text-ocean-600 hover:underline" onClick={onOpenDrive}>Set up Google Drive →</button>} />}
              <Stamp title="Last restore" value={d.last_restore ? fmtDateTime(d.last_restore) : '—'} sub={d.last_restore ? 'Data was loaded from a backup file' : 'Not restored yet'} />
            </div>
            <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3 lg:grid-cols-5">
              {shown.map((t) => (
                <div key={t.name} className={cls('flex items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-sm', MAIN.includes(t.name) ? 'bg-slate-100 dark:bg-slate-800' : 'bg-slate-50 text-slate-500 dark:bg-slate-800/50')}>
                  <span className="truncate">{label(t.name)}</span><b className="tabular-nums">{t.rows.toLocaleString('en-IN')}</b>
                </div>
              ))}
            </div>
          </>
        )}
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <div className="card flex flex-col p-5">
          <CardHead icon={ArrowUpFromLine} tone="green" title="Export Backup" />
          <p className="flex-1 text-sm text-slate-500">Save an encrypted .bikripro file with your shop data. You will need its backup passphrase to restore it.</p>
          <div className="mt-4 flex justify-end"><button type="button" className="btn-primary" disabled={busy === 'export'} onClick={() => setBackupForm({ password: '', confirm: '' })}>{busy === 'export' ? <Spinner className="h-4 w-4 text-white" /> : <ArrowUpFromLine className="h-4 w-4" />} Download Backup</button></div>
        </div>
        <div className="card flex flex-col p-5">
          <CardHead icon={ArrowDownToLine} tone="sky" title="Import Backup" />
          <p className="flex-1 text-sm text-slate-500">Restore a .bikripro backup or an existing .json / .json.gz backup. It <b>replaces all</b> current data and needs the security PIN.</p>
          <div className="mt-4 flex justify-end">
            <button type="button" className="btn-secondary" onClick={() => fileRef.current?.click()}><ArrowDownToLine className="h-4 w-4" /> Choose backup file</button>
            <input ref={fileRef} type="file" accept=".bikripro,.json,.gz,application/json,application/gzip" className="hidden" onChange={(e) => { if (e.target.files?.[0]) setRestore({ file: e.target.files[0], encrypted: /\.bikripro$/i.test(e.target.files[0].name), pin: '', password: '' }); e.target.value = ''; }} />
          </div>
        </div>
      </div>

      <div className="card border-rose-200 p-5 dark:border-rose-900/60">
        <CardHead icon={ShieldAlert} tone="rose" title="Reset Database" />
        <p className="text-sm text-slate-500">Empties the whole shop so it can be set up again from the start — products, stock, sales, purchases, customers, suppliers, accounts, staff, reports, everything. Only <b>users, branches, settings and expense categories</b> stay. <b>Download a backup first.</b></p>
        <div className="mt-4 flex justify-end"><button type="button" className="btn-danger" onClick={() => setReset({ pin: '', confirm_text: '' })}>Reset the shop…</button></div>
      </div>

      <Modal open={!!backupForm} onClose={() => { if (!busy) setBackupForm(null); }} title="Export encrypted backup" size="sm"
        footer={<><button type="button" className="btn-secondary" disabled={Boolean(busy)} onClick={() => setBackupForm(null)}>Cancel</button>
          <button type="button" className="btn-primary" disabled={Boolean(busy) || (backupForm?.password.trim().length ?? 0) < MIN_BACKUP_PASSWORD || backupForm?.password !== backupForm?.confirm}
            onClick={exportDb}>{busy === 'export' && <Spinner className="h-4 w-4 text-white" />} Download .bikripro</button></>}>
        {backupForm && <div className="space-y-3">
          <p className="text-sm text-slate-500">Choose a passphrase of at least {MIN_BACKUP_PASSWORD} characters. Keep it separately from the backup file.</p>
          <Field label="Backup passphrase"><input type="password" autoComplete="new-password" autoFocus className="input" value={backupForm.password}
            onChange={(e) => setBackupForm({ ...backupForm, password: e.target.value })} /></Field>
          <Field label="Confirm passphrase"><input type="password" autoComplete="new-password" className="input" value={backupForm.confirm}
            onChange={(e) => setBackupForm({ ...backupForm, confirm: e.target.value })} /></Field>
        </div>}
      </Modal>

      <Modal open={!!restore} onClose={() => { if (!busy) setRestore(null); }} title="Restore database" size="sm"
        footer={<><button type="button" className="btn-secondary" disabled={Boolean(busy)} onClick={() => setRestore(null)}>Cancel</button><button type="button" className="btn-danger" disabled={Boolean(busy) || !restore?.pin || (restore?.encrypted && !restore.password)} onClick={doRestore}>{busy === 'restore' && <Spinner className="h-4 w-4 text-white" />} Replace all data</button></>}>
        {restore && <div className="space-y-3">
          <p className="rounded-xl bg-rose-50 p-3 text-sm text-rose-700 dark:bg-rose-900/20 dark:text-rose-300">All current data will be replaced by <b>{restore.file.name}</b>. This cannot be undone.</p>
          {restore.encrypted && <Field label="Backup passphrase"><input type="password" autoComplete="off" className="input" autoFocus value={restore.password}
            onChange={(e) => setRestore({ ...restore, password: e.target.value })} /></Field>}
          <Field label="Security PIN"><input type="password" inputMode="numeric" className="input" autoFocus={!restore.encrypted} value={restore.pin} onChange={(e) => setRestore({ ...restore, pin: e.target.value })} /></Field>
        </div>}
      </Modal>

      <Modal open={!!reset} onClose={() => { if (!busy) setReset(null); }} title="Reset the whole shop" size="md"
        footer={<><button type="button" className="btn-secondary" disabled={busy === 'reset'} onClick={() => setReset(null)}>Cancel</button><button type="button" className="btn-danger" disabled={busy === 'reset' || !reset?.pin || reset?.confirm_text !== 'RESET'} onClick={doReset}>{busy === 'reset' && <Spinner className="h-4 w-4 text-white" />} Erase everything</button></>}>
        {reset && <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="rounded-xl bg-rose-50 p-3 dark:bg-rose-900/20">
              <p className="mb-1.5 text-xs font-bold uppercase tracking-wide text-rose-700 dark:text-rose-300">Erased</p>
              <ul className="space-y-0.5 text-xs text-rose-800 dark:text-rose-200">
                {['Products, categories, brands, sizes, colours, units', 'Stock in every branch, batches, serials', 'Sales, returns, held bills, quotations', 'Purchases, purchase orders, returns', 'Customers, suppliers, dues, loyalty', 'Accounts, money entries, expenses', 'Staff, salary, attendance', 'Offers, online orders, SMS & activity log', 'Product photos · numbering starts at 1'].map((x) => <li key={x}>• {x}</li>)}
              </ul>
            </div>
            <div className="rounded-xl bg-emerald-50 p-3 dark:bg-emerald-900/20">
              <p className="mb-1.5 text-xs font-bold uppercase tracking-wide text-emerald-700 dark:text-emerald-300">Kept</p>
              <ul className="space-y-0.5 text-xs text-emerald-800 dark:text-emerald-200">
                {['Users and their passwords', 'Branches', 'Settings (shop info, receipt, SMS, PIN, backup…)', 'Expense categories'].map((x) => <li key={x}>• {x}</li>)}
              </ul>
              <p className="mt-2 text-[11px] text-emerald-700 dark:text-emerald-300">Like a new shop, it gets a "Cash Drawer" account and the "Cash" customer again.</p>
            </div>
          </div>
          <p className="rounded-xl bg-amber-50 p-3 text-xs text-amber-800 dark:bg-amber-900/20 dark:text-amber-200">This cannot be undone. Download a backup first if you may need any of this data.</p>
          <Field label="Security PIN"><input type="password" inputMode="numeric" className="input" autoFocus value={reset.pin} onChange={(e) => setReset({ ...reset, pin: e.target.value })} /></Field>
          <Field label='Type "RESET" to confirm'><input className="input" value={reset.confirm_text} onChange={(e) => setReset({ ...reset, confirm_text: e.target.value })} /></Field>
        </div>}
      </Modal>
    </div>
  );
}

// ---------------------------------------------------------------- Google Drive tab
function GoogleKeysGuide({ redirect }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => { try { await navigator.clipboard.writeText(redirect); setCopied(true); setTimeout(() => setCopied(false), 1500); } catch { toast.error('Select the address and copy it'); } };
  return (
    <div className="rounded-xl border border-slate-200 p-4 dark:border-slate-700">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2"><h3 className="font-bold">Step 1 — How to get your Google keys</h3><span className="text-xs text-slate-500">About 10 minutes · free</span></div>
      <ol className="list-decimal space-y-2 pl-5 text-sm text-slate-600 dark:text-slate-300">
        <li>Open <a className="font-semibold text-ocean-600 hover:underline" href="https://console.cloud.google.com" target="_blank" rel="noreferrer">console.cloud.google.com <ExternalLink className="inline h-3 w-3" /></a> and sign in with the <b>Google account where the backups should go</b>. At the top choose <b>Select a project → New project</b>, name it <i>BikriPro Backup</i> and press <b>Create</b>.</li>
        <li>Menu <b>APIs &amp; Services → Library</b>, search <b>Google Drive API</b>, open it and press <b>Enable</b>.</li>
        <li>Menu <b>APIs &amp; Services → OAuth consent screen</b>: choose <b>External</b>, give the app a name (e.g. your shop name) and your email. Under <b>Scopes</b> add <code className="rounded bg-slate-100 px-1 dark:bg-slate-800">…/auth/drive.file</code>. Then press <b>Publish app</b> so it shows <b>In production</b>.
          <p className="mt-1 rounded-lg bg-amber-50 px-2.5 py-1.5 text-xs text-amber-800 dark:bg-amber-900/20 dark:text-amber-300">If it stays in “Testing”, Google stops the backups after 7 days.</p></li>
        <li>Menu <b>APIs &amp; Services → Credentials → Create credentials → OAuth client ID</b>. Application type: <b>Web application</b>. Under <b>Authorised redirect URIs</b> press <b>Add URI</b> and paste this:
          <div className="mt-1.5 flex items-center gap-2"><code className="min-w-0 flex-1 truncate rounded-lg bg-slate-100 px-2.5 py-1.5 text-xs dark:bg-slate-800">{redirect}</code><button type="button" className="btn-secondary btn-sm" onClick={copy}>{copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />} Copy</button></div></li>
        <li>Press <b>Create</b>. Google shows a <b>Client ID</b> and a <b>Client secret</b>. Copy both into Step 2 below.</li>
      </ol>
    </div>
  );
}

export function DriveTab() {
  const [params, setParams] = useSearchParams();
  const st = useApi('/settings/drive');
  const d = st.data;
  const [keys, setKeys] = useState({ client_id: '', client_secret: '' });
  const [showSecret, setShowSecret] = useState(false);
  const [editKeys, setEditKeys] = useState(false);
  const [time, setTime] = useState('');
  const [busy, setBusy] = useState('');
  useEffect(() => { if (d?.time) setTime(d.time); }, [d?.time]);
  // Back from the Google sign-in
  useEffect(() => {
    const r = params.get('drive');
    if (!r) return;
    if (r === 'connected') toast.success('Google Drive connected');
    else if (r === 'cancelled') toast('Google sign-in cancelled');
    else toast.error(params.get('msg') || 'Could not connect Google Drive');
    const next = new URLSearchParams(params); next.delete('drive'); next.delete('msg'); setParams(next, { replace: true });
    st.reload();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const run = (key, fn) => async () => { setBusy(key); try { await fn(); } catch (e) { toast.error(e.message); } finally { setBusy(''); } };
  const saveKeys = run('keys', async () => {
    if (d?.connected && d.google.client_id && d.google.client_id !== keys.client_id.trim()
      && !(await confirmDialog({ title: 'Use another Google project?', message: 'Google Drive will be disconnected. Connect it again after saving. Backups already in Drive stay there.', confirmText: 'Save and disconnect' }))) return;
    await api.put('/settings/drive/keys', keys);
    setKeys({ client_id: '', client_secret: '' }); setEditKeys(false); st.reload(); toast.success('Google keys saved');
  });
  const connect = run('connect', async () => { const { data } = await api.post('/settings/drive/connect'); window.location.href = data.url; });
  const now = run('now', async () => { const { data } = await api.post('/settings/drive/backup', {}, { timeout: 300000 }); toast.success(`Backup saved to Google Drive: ${data.file}`); st.reload(); });
  const update = (body, msg) => run('save', async () => { await api.put('/settings/drive', body); st.reload(); if (msg) toast.success(msg); })();
  const disconnect = run('off', async () => {
    if (!(await confirmDialog({ title: 'Disconnect Google Drive?', message: 'Daily backups stop. Backups already in your Google Drive stay there.', danger: true, confirmText: 'Disconnect' }))) return;
    await api.delete('/settings/drive'); st.reload(); toast.success('Google Drive disconnected');
  });

  if (!d) return <div className="card flex max-w-4xl justify-center p-10"><Spinner /></div>;
  const connected = d.connected;
  const savedKeys = d.google.saved;
  const short = (id) => (id.length > 22 ? `${id.slice(0, 12)}…${id.slice(-26)}` : id);
  const keysForm = (
    <div className="space-y-3 rounded-xl border border-slate-200 p-4 dark:border-slate-700">
      <h3 className="font-bold">Step 2 — Save your Google keys</h3>
      <Field label="Google Client ID"><input className="input font-mono text-xs" value={keys.client_id} onChange={(e) => setKeys({ ...keys, client_id: e.target.value })} placeholder="1234567890-abc123.apps.googleusercontent.com" autoComplete="off" spellCheck={false} /></Field>
      <Field label="Google Client secret" hint="Kept locked on the server. It is never shown again, never sent to other users and never put in a backup.">
        <div className="flex gap-2"><input className="input font-mono text-xs" type={showSecret ? 'text' : 'password'} value={keys.client_secret} onChange={(e) => setKeys({ ...keys, client_secret: e.target.value })} placeholder="GOCSPX-…" autoComplete="off" spellCheck={false} /><button type="button" className="btn-secondary" onClick={() => setShowSecret(!showSecret)}>{showSecret ? 'Hide' : 'Show'}</button></div>
      </Field>
      <div className="flex justify-end gap-2">
        {savedKeys && <button type="button" className="btn-secondary" onClick={() => { setEditKeys(false); setKeys({ client_id: '', client_secret: '' }); }}>Cancel</button>}
        <button type="button" className="btn-primary" disabled={busy === 'keys' || !keys.client_id.trim() || !keys.client_secret.trim()} onClick={saveKeys}>{busy === 'keys' ? <Spinner className="h-4 w-4 text-white" /> : <KeyRound className="h-4 w-4" />} Save keys</button>
      </div>
    </div>
  );

  return (
    <div className="max-w-4xl space-y-4">
      <div className="card p-5">
        <CardHead icon={Cloud} tone="sky" title="Automatic Backup"
          right={<Badge tone={connected && d.on ? (d.last_error ? 'amber' : 'green') : 'slate'}>{connected ? (d.on ? 'On · Google Drive' : 'Paused') : savedKeys || d.google.server_keys ? 'Off · Connect Google Drive' : 'Off · Not set up'}</Badge>} />
        <p className="mb-4 text-sm text-slate-500">Every day at <b>{clock12(d.time)}</b> a backup of the whole shop is saved to <b>your own</b> Google Drive, in the “BikriPro backups” folder. The newest {d.keep} are kept. Restore any of them in the <b>Database</b> tab → Import Backup.</p>

        {!connected && (
          <div className="space-y-4">
            {!d.google.server_keys && <GoogleKeysGuide redirect={d.redirect_uri} />}
            {(!savedKeys || editKeys) && !d.google.server_keys ? keysForm : (
              <>
                {savedKeys && (
                  <div className="flex flex-wrap items-center gap-3 rounded-xl bg-emerald-50 px-3 py-2.5 text-sm dark:bg-emerald-900/20">
                    <Check className="h-4 w-4 text-emerald-600" /><span className="min-w-0 flex-1"><b>Google keys saved</b> <span className="text-xs text-slate-500">Client ID {short(d.google.client_id)} · secret hidden</span></span>
                    <button type="button" className="btn-secondary btn-sm" onClick={() => setEditKeys(true)}>Change keys</button>
                  </div>
                )}
                <div className="rounded-xl border border-slate-200 p-4 dark:border-slate-700">
                  <h3 className="mb-1 font-bold">Step 3 — Connect Google Drive</h3>
                  <p className="mb-3 text-sm text-slate-500">Sign in with the Google account where the backups should go and press <b>Allow</b>. BikriPro can only see the files it puts there.</p>
                  <button type="button" className="btn-primary" disabled={busy === 'connect'} onClick={connect}>{busy === 'connect' ? <Spinner className="h-4 w-4 text-white" /> : <Cloud className="h-4 w-4" />} Connect Google Drive</button>
                </div>
              </>
            )}
          </div>
        )}

        {connected && (
          <div className="space-y-4">
            <div className="grid gap-2.5 sm:grid-cols-3">
              <Stamp tone="ok" title="Google account" value={d.email || 'Connected'} sub={`Folder: ${d.folder || 'BikriPro backups'}`} />
              <Stamp tone={d.last_error ? 'warn' : d.last_ok ? 'ok' : ''} title="Last backup" value={d.last_ok ? fmtDateTime(d.last_ok) : 'Not yet'} sub={d.last_error ? `Last try failed: ${d.last_error}` : d.last_file || ''} />
              <Stamp title="Next backup" value={d.on && d.next_at ? fmtDateTime(d.next_at) : 'Paused'} sub={d.on ? `Every day at ${clock12(d.time)}` : 'Turn daily backups on below'} />
            </div>
            <div className="flex flex-wrap items-end gap-3">
              <label className="inline-flex cursor-pointer items-center gap-2 pb-2.5 text-sm"><input type="checkbox" className="accent-ocean-600" checked={d.on} onChange={(e) => update({ on: e.target.checked }, e.target.checked ? 'Daily backups on' : 'Daily backups paused')} /> Back up every day</label>
              <Field label="Daily backup time (Bangladesh time)" hint="Starts within 5 minutes of this time.">
                <div className="flex gap-2"><TimeInput className="input w-36" value={time} onChange={(e) => setTime(e.target.value)} aria-label="Daily backup time" />
                  <button type="button" className="btn-secondary" disabled={!time || time === d.time || busy === 'save'} onClick={() => update({ time }, 'Backup time saved')}><Clock className="h-4 w-4" /> Save time</button></div>
              </Field>
              <Field label="Keep the newest">
                <Select className="input w-28" value={String(d.keep)} onChange={(e) => update({ keep: Number(e.target.value) })}>
                  {[7, 14, 30, 60, 90, 180, 365].map((k) => <option key={k} value={String(k)}>{k} backups</option>)}
                </Select>
              </Field>
            </div>
            <div className="flex flex-wrap gap-2 border-t border-slate-100 pt-4 dark:border-slate-800">
              <button type="button" className="btn-primary" disabled={!!busy} onClick={now}>{busy === 'now' ? <Spinner className="h-4 w-4 text-white" /> : <HardDrive className="h-4 w-4" />} Back up now</button>
              <button type="button" className="btn-secondary" disabled={!!busy} onClick={() => st.reload()}><RefreshCw className="h-4 w-4" /> Refresh</button>
              {savedKeys && <button type="button" className="btn-secondary" disabled={!!busy} onClick={() => setEditKeys(true)}><KeyRound className="h-4 w-4" /> Change keys</button>}
              <button type="button" className="btn-secondary ml-auto !text-rose-600" disabled={!!busy} onClick={disconnect}>Disconnect</button>
            </div>
            {editKeys && keysForm}
          </div>
        )}
      </div>
    </div>
  );
}
