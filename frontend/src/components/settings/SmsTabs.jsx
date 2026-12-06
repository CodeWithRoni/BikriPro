import { useEffect, useState } from 'react';
import { Send, MessageSquare, Cake, Wallet, Eye, EyeOff, Link2, Receipt as ReceiptIcon, HandCoins } from 'lucide-react';
import toast from 'react-hot-toast';
import api from '../../api/client';
import useApi from '../../hooks/useApi';
import { Field, Badge, Spinner } from '../ui';
import Select from '../ui/Select';
import { fmtDateTime, tk, cls } from '../../utils/format';

/*
 * Shop Setup → SMS gateway and SMS settings, like Karvio. Every shop sends through its OWN SMS account
 * (never the super admin's): a provider template fills in the request, the owner adds the API key and Sender ID.
 */

const MRAM = 'MRAM (GET)';
const OCS = 'OneCodeSoft (Bulk SMS API v3)';
export const PRESETS = {
  [MRAM]: { sms_method: 'GET', sms_headers: '', sms_body: '', sms_body_type: 'form', sms_url: 'https://sms.mram.com.bd/smsapi?api_key={api_key}&type={sms_type}&contacts={number}&senderid={sender_id}&msg={message}&label=transactional', sms_number_format: 'intl' },
  [OCS]: { sms_method: 'POST', sms_body_type: 'json', sms_url: 'https://PASTE-BASE-URL-FROM-DASHBOARD/v3/send-sms', sms_body: '{"number":"{number}","message":"{message}","senderid":"{sender_id}"}', sms_headers: 'Authorization: Bearer {api_key}\nAccept: application/json', sms_number_format: 'intl' },
  'BulkSMSBD (GET)': { sms_method: 'GET', sms_headers: '', sms_body: '', sms_body_type: 'form', sms_url: 'https://bulksmsbd.net/api/smsapi?api_key={api_key}&type=text&number={number}&senderid={sender_id}&message={message}', sms_number_format: 'intl' },
  'Generic JSON POST': { sms_method: 'POST', sms_headers: '', sms_body_type: 'json', sms_url: 'https://api.example.com/sms/send', sms_body: '{"api_key":"{api_key}","senderid":"{sender_id}","contacts":"{number}","msg":"{message}"}', sms_number_format: 'intl' },
  'Generic form POST': { sms_method: 'POST', sms_headers: '', sms_body_type: 'form', sms_url: 'https://api.example.com/sms/send', sms_body: 'api_key={api_key}&senderid={sender_id}&number={number}&message={message}', sms_number_format: 'local' },
};
const FIELDS = ['sms_method', 'sms_url', 'sms_body', 'sms_body_type', 'sms_headers', 'sms_number_format'];
const norm = (v) => String(v ?? '').trim();
const base = (u) => { try { const x = new URL(u); return (x.origin + x.pathname).replace(/\/+$/, '').toLowerCase(); } catch { return null; } };
/** Which template the saved request matches ('' = nothing set, 'custom' = the owner's own). */
export function matchPreset(f) {
  const url = norm(f.sms_url);
  if (!url) return '';
  for (const [name, p] of Object.entries(PRESETS)) {
    if (!FIELDS.filter((k) => k !== 'sms_url').every((k) => norm(f[k]) === norm(p[k]))) continue;
    if (/api\.example\.com/.test(p.sms_url)) return name;
    if (/PASTE-BASE-URL/.test(p.sms_url)) { if (/\/v3\/(sandbox\/)?send-sms\/?$/i.test(url.split('?')[0])) return name; continue; }
    if (base(url) === base(p.sms_url)) return name;
  }
  return 'custom';
}
/** A problem in the gateway form that would stop SMS going out. */
function gatewayError(f, preset) {
  const url = norm(f.sms_url);
  if (f.sms_enabled !== '1') return '';
  if (!url) return 'Choose your gateway and enter its API URL.';
  if (/PASTE-BASE-URL|api\.example\.com/.test(url)) return preset === OCS ? 'Paste the API address from your OneCodeSoft dashboard into API URL.' : 'Enter your provider’s real API URL.';
  if (!/^https:\/\//i.test(url)) return 'The API URL must start with https://';
  if (!/\{number\}/.test(url + f.sms_body) || !/\{message\}/.test(url + f.sms_body)) return 'The request must contain {number} and {message}.';
  if (f.sms_method === 'POST' && f.sms_body_type === 'json') { try { JSON.parse(String(f.sms_body).replace(/\{\w+\}/g, 'x')); } catch { return 'The JSON body is not valid JSON.'; } }
  return '';
}
/** Characters → SMS parts (GSM 160/153, Bangla/Unicode 70/67). */
export function smsParts(text) {
  const t = String(text || '');
  const unicode = /[^\x00-\x7f]/.test(t);
  const len = [...t].length;
  const one = unicode ? 70 : 160, many = unicode ? 67 : 153;
  return { len, unicode, count: len <= one ? 1 : Math.ceil(len / many) };
}

export function SmsGatewayTab({ s, setS, reload }) {
  const [key, setKey] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [phone, setPhone] = useState('');
  const [busy, setBusy] = useState('');
  const [bal, setBal] = useState(null);
  const [result, setResult] = useState(null);
  const [saved, setSaved] = useState(null); // snapshot after load/save, for "unsaved changes"
  const log = useApi('/settings/sms/log');
  const KEYS = ['sms_enabled', 'sms_sender_id', ...FIELDS];
  const snap = saved || Object.fromEntries(KEYS.map((k) => [k, s[k] ?? '']));
  useEffect(() => { if (!saved && s.sms_method !== undefined) setSaved(Object.fromEntries(KEYS.map((k) => [k, s[k] ?? '']))); }, [s.sms_method, saved]); // eslint-disable-line react-hooks/exhaustive-deps
  const dirty = Boolean(key.trim()) || KEYS.some((k) => norm(s[k]) !== norm(snap[k]));
  const preset = matchPreset(s);
  const isMram = preset === MRAM;
  const error = gatewayError(s, preset);
  const bind = (k) => ({ value: s[k] ?? '', onChange: (e) => setS({ ...s, [k]: e.target.value }) });

  const pick = (name) => {
    const p = PRESETS[name];
    if (!p) return;
    setS({ ...s, ...p, sms_sender_id: name === MRAM || preset === MRAM ? '' : s.sms_sender_id });
    setResult(null);
  };
  const save = async () => {
    setBusy('save');
    try {
      const body = Object.fromEntries(KEYS.map((k) => [k, s[k] ?? '']));
      if (key.trim()) body.sms_api_key = key.trim();
      await api.put('/settings', body);
      setKey(''); setSaved(body); reload();
      toast.success('SMS gateway saved');
    } catch (e) { toast.error(e.message); } finally { setBusy(''); }
  };
  const test = async () => {
    setBusy('test'); setResult(null);
    try { const { data } = await api.post('/settings/sms/test', { phone: phone.replace(/[\s-]/g, '') }); setResult(data); log.reload(); } catch (e) { setResult({ status: 'failed', response: e.message }); } finally { setBusy(''); }
  };
  const balance = async () => { setBusy('bal'); try { setBal((await api.get('/settings/sms/balance')).data); } catch (e) { toast.error(e.message); } finally { setBusy(''); } };
  const note = isMram ? 'MRAM is ready. Enter your MRAM API key and approved Sender ID below.'
    : preset === OCS ? 'Paste the API address from your OneCodeSoft dashboard into API URL (it ends with /v3/send-sms). The authorization header and JSON fields are prepared for you.'
      : preset.startsWith('BulkSMSBD') ? 'BulkSMSBD uses a GET request. Enter your API key and approved Sender ID below.'
        : preset ? 'Custom gateway: enter your provider’s URL and match its request fields in Advanced request settings.' : 'Pick your SMS company. Switching a template changes the draft only; save when ready.';

  return (
    <div className="grid max-w-6xl items-start gap-4 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
      <div className="card space-y-3 p-5">
        <p className="flex items-center gap-2 font-bold"><Send className="h-5 w-5 text-ocean-600" /> SMS gateway</p>
        <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-0.5 accent-ocean-600" checked={s.sms_enabled === '1'} onChange={(e) => setS({ ...s, sms_enabled: e.target.checked ? '1' : '0' })} />
          <span><b>SMS gateway on</b> — the main switch: when it is off, no SMS is sent at all</span></label>
        <p className="text-sm text-slate-500">SMS go out through <b>this shop’s own SMS account</b> — the cost is on that account. Which SMS go out and their messages are in the <b>SMS settings</b> tab. The API key is kept on the server and never shown again.</p>
        <Field label="1. Choose your gateway">
          <Select className="input" value={PRESETS[preset] ? preset : ''} placeholder={preset === 'custom' ? 'Custom settings (my own)' : 'Choose a provider template…'} onChange={(e) => pick(e.target.value)}>
            {Object.keys(PRESETS).map((k) => <option key={k} value={k}>{k}</option>)}
          </Select>
        </Field>
        <p className="rounded-xl bg-slate-50 px-3 py-2 text-xs text-slate-600 dark:bg-slate-800/60 dark:text-slate-300">{note}</p>
        <Field label="API URL" hint={isMram ? 'BikriPro provides this address and fills in the request fields.' : 'The full HTTPS address from your SMS provider. {api_key} {sender_id} {number} {message} {sms_type} are filled in for every SMS.'}>
          <input className={cls('input font-mono text-xs', isMram && 'bg-slate-50 text-slate-500 dark:bg-slate-800')} readOnly={isMram} spellCheck={false} placeholder="https://your-provider.com/api/send" {...bind('sms_url')} />
        </Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="2. API key" hint={s.sms_api_key_hint ? `Saved: ${s.sms_api_key_hint} — type a new one only to change it` : 'From your SMS panel (API page)'}>
            <div className="flex gap-2"><input className="input font-mono" type={showKey ? 'text' : 'password'} autoComplete="new-password" placeholder={s.sms_api_key_hint || 'Paste the API key'} value={key} onChange={(e) => setKey(e.target.value)} />
              <button type="button" className="btn-secondary px-2.5" onClick={() => setShowKey((v) => !v)} aria-label={showKey ? 'Hide API key' : 'Show API key'}>{showKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}</button></div>
          </Field>
          <Field label="Sender ID" hint="The sender name or number approved by your provider."><input className="input" maxLength={20} {...bind('sms_sender_id')} /></Field>
          <Field label="Phone number format">
            <Select className="input" value={s.sms_number_format || 'intl'} disabled={isMram} onChange={(e) => setS({ ...s, sms_number_format: e.target.value })}>
              <option value="intl">8801XXXXXXXXX — international</option>
              <option value="local">01XXXXXXXXX — local</option>
            </Select>
          </Field>
        </div>
        {!isMram && (
          <details className="rounded-xl border border-slate-200 p-3 dark:border-slate-700" open={preset === 'custom' || preset.startsWith('Generic')}>
            <summary className="cursor-pointer text-sm font-semibold">Advanced request settings</summary>
            <p className="mt-1 text-xs text-slate-500">For custom authentication, GET requests or a provider-specific request format. Values: {'{api_key} {sender_id} {number} {message} {sms_type}'}</p>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <Field label="Method"><Select className="input" value={(s.sms_method || 'GET').toUpperCase()} onChange={(e) => setS({ ...s, sms_method: e.target.value })}><option value="GET">GET</option><option value="POST">POST</option></Select></Field>
              {(s.sms_method || '').toUpperCase() === 'POST' && <Field label="Body type"><Select className="input" value={s.sms_body_type || 'form'} onChange={(e) => setS({ ...s, sms_body_type: e.target.value })}><option value="form">Form</option><option value="json">JSON</option></Select></Field>}
              {(s.sms_method || '').toUpperCase() === 'POST' && <Field label="Request body" className="sm:col-span-2"><textarea rows={4} className="input font-mono text-xs" spellCheck={false} {...bind('sms_body')} /></Field>}
              <Field label="Request headers (optional)" className="sm:col-span-2" hint="One header per line. Example: Authorization: Bearer {api_key}"><textarea rows={2} className="input font-mono text-xs" spellCheck={false} {...bind('sms_headers')} /></Field>
            </div>
          </details>
        )}
        {error && <p className="rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:bg-amber-900/20 dark:text-amber-300" role="status">{error}</p>}
        <div className="flex items-center justify-end gap-3 pt-1">
          <span className="text-xs text-slate-500">{dirty ? 'Unsaved changes' : 'Settings saved'}</span>
          <button type="button" className="btn-primary" disabled={!!error || !dirty || busy === 'save'} onClick={save}>{busy === 'save' && <Spinner className="h-4 w-4 text-white" />} Save SMS settings</button>
        </div>
      </div>

      <div className="space-y-4">
        <div className="card p-5">
          <p className="mb-1 font-bold">Send a test SMS</p>
          <p className="mb-3 text-sm text-slate-500">{dirty ? 'Save your changes before testing.' : 'Sends one real SMS using your saved settings. Provider charges may apply.'}</p>
          <div className="flex gap-2">
            <input className="input" inputMode="tel" placeholder="01XXXXXXXXX" value={phone} onChange={(e) => setPhone(e.target.value)} aria-label="Test SMS phone number" />
            <button type="button" className="btn-secondary shrink-0" disabled={dirty || !!error || busy === 'test' || !/^\+?\d{10,15}$/.test(phone.replace(/[\s-]/g, ''))} onClick={test}>{busy === 'test' ? <Spinner className="h-4 w-4" /> : <Send className="h-4 w-4" />} Send test</button>
          </div>
          {result && <div className="mt-3 rounded-xl bg-slate-50 p-3 text-sm dark:bg-slate-800/60" role="status"><Badge tone={result.status === 'sent' ? 'green' : result.status === 'failed' ? 'rose' : 'slate'}>{result.status}</Badge> <span className="break-all text-slate-600 dark:text-slate-300">{result.response || result.error || ''}</span></div>}
          {preset === OCS && (
            <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3 text-sm dark:border-slate-800">
              <button type="button" className="btn-secondary btn-sm" disabled={dirty || busy === 'bal'} onClick={balance}>{busy === 'bal' ? <Spinner className="h-3.5 w-3.5" /> : <Wallet className="h-3.5 w-3.5" />} Check balance</button>
              {bal && (bal.error ? <span className="text-rose-600">{bal.error}</span> : <span>Balance <b>{tk(bal.balance)}</b>{bal.estimate_sms !== null && <span className="text-slate-500"> · about {bal.estimate_sms} SMS</span>}</span>)}
            </div>
          )}
        </div>
        <div className="card p-5">
          <div className="mb-2 flex items-center justify-between"><p className="font-bold">SMS log</p><button type="button" className="text-xs font-semibold text-ocean-600 hover:underline" onClick={() => log.reload()}>Refresh</button></div>
          {!log.data ? <div className="flex justify-center py-6"><Spinner /></div> : !log.data.length ? <p className="py-4 text-center text-sm text-slate-500">No SMS yet</p> : (
            <div className="max-h-96 divide-y divide-slate-100 overflow-y-auto text-sm dark:divide-slate-800">
              {log.data.map((r) => (
                <div key={r.id} className="py-2">
                  <div className="flex items-center gap-2"><Badge tone={r.status === 'sent' ? 'green' : r.status === 'failed' ? 'rose' : 'slate'}>{r.status}</Badge><span className="font-medium">{r.phone}</span><span className="ml-auto text-xs text-slate-400">{fmtDateTime(r.created_at)}</span></div>
                  <p className="mt-0.5 truncate text-xs text-slate-500" title={r.message}>{r.message}</p>
                  {r.response && <p className="truncate text-[11px] text-slate-400" title={r.response}>Gateway: {r.response}</p>}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

const SAMPLE = { name: 'Rahim', shop: 'Your Shop', invoice: 'INV-000123', total: '2,500', paid: '2,000', due: '500', points: '25', date: '19 Dec 2026', link: 'https://yourshop.bikripro.bd/#/r/Ab12Cd34Ef56Gh78' };
const CARDS = [
  { on: 'sms_on_sale', tpl: 'sms_sale_template', icon: ReceiptIcon, title: 'Sale invoice SMS', who: 'To the customer after every sale with a named customer (Cash sales never get one).', vars: '{name} {shop} {invoice} {total} {paid} {due} {points} {link}', link: true },
  { on: 'sms_due_reminder', tpl: 'sms_due_template', icon: HandCoins, title: 'Due reminder SMS', who: 'Automatically on the next payment date — and from Due Collection → Remind.', vars: '{name} {shop} {due} {date} {link}', link: true, repeat: true },
  { tpl: 'sms_receipt_template', icon: Link2, title: 'Receipt link SMS', who: 'When you press SMS on an invoice (Send receipt).', vars: '{name} {shop} {invoice} {total} {link}', link: true },
  { on: 'sms_birthday', tpl: 'sms_birthday_template', icon: Cake, title: 'Birthday wishes', who: 'Once a day to customers whose birthday is today.', vars: '{name} {shop}', birthday: true },
];

function SmsCard({ c, s, setS, save, gateway }) {
  const on = c.on ? s[c.on] === '1' : true;
  const [busy, setBusy] = useState(false);
  const keys = [c.on, c.tpl, c.repeat && 'sms_due_repeat_days'].filter(Boolean);
  const sample = String(s[c.tpl] || '').replace(/\{(\w+)\}/g, (m, k) => SAMPLE[k] ?? m);
  const parts = smsParts(sample);
  const birthdays = async () => { try { const { data } = await api.post('/settings/sms/birthdays'); toast.success(`Birthday wishes sent: ${data.sent ?? 0}`); } catch (e) { toast.error(e.message); } };
  const Icon = c.icon;
  return (
    <section className={cls('card flex flex-col p-4', !on && 'opacity-80')}>
      <div className="mb-2 flex items-start gap-3">
        <span className="rounded-xl bg-ocean-50 p-2 text-ocean-600 dark:bg-ocean-900/30 dark:text-ocean-300"><Icon className="h-4 w-4" /></span>
        <div className="min-w-0 flex-1"><h3 className="font-bold">{c.title}</h3><p className="text-xs text-slate-500">{c.who}{c.link && ' {link} adds the customer’s receipt page on your shop’s own address.'}</p></div>
        {c.on && <label className="relative inline-flex cursor-pointer items-center" title={on ? 'On' : 'Off'}><input type="checkbox" className="peer sr-only" checked={on} onChange={(e) => setS({ ...s, [c.on]: e.target.checked ? '1' : '0' })} aria-label={`${c.title} on`} /><span className="h-5 w-9 rounded-full bg-slate-300 transition after:absolute after:left-0.5 after:top-0.5 after:h-4 after:w-4 after:rounded-full after:bg-white after:transition peer-checked:bg-ocean-600 peer-checked:after:translate-x-4 dark:bg-slate-600" /></label>}
      </div>
      <Field label="Message" hint={`Placeholders: ${c.vars}`}><textarea rows={3} className="input" disabled={!on} value={s[c.tpl] || ''} onChange={(e) => setS({ ...s, [c.tpl]: e.target.value })} /></Field>
      {c.repeat && (
        <Field label="Repeat for overdue dues every" className="mt-2">
          <Select className="input" disabled={!on} value={String(s.sms_due_repeat_days || '0')} onChange={(e) => setS({ ...s, sms_due_repeat_days: e.target.value })}><option value="0">Don't repeat</option><option value="1">1 day</option><option value="2">2 days</option><option value="3">3 days</option><option value="7">7 days</option></Select>
        </Field>
      )}
      {sample && <p className="mt-2 rounded-xl bg-slate-50 px-3 py-2 text-xs text-slate-600 dark:bg-slate-800/60 dark:text-slate-300">Preview ({parts.len} characters · {parts.count} SMS{parts.unicode ? ' · Bangla' : ''}): {sample}</p>}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Badge tone={on && gateway ? 'green' : on ? 'amber' : 'slate'}>{on ? (gateway ? 'Sending' : 'On — gateway off') : 'Off'}</Badge>
        {c.birthday && <button type="button" className="btn-ghost btn-sm" disabled={!on || !gateway} onClick={birthdays}><Cake className="h-3.5 w-3.5" /> Send today's wishes now</button>}
        <button type="button" className="btn-primary btn-sm ml-auto" disabled={busy} onClick={async () => { setBusy(true); try { await save(keys); } finally { setBusy(false); } }}>{busy && <Spinner className="h-3.5 w-3.5 text-white" />} Save</button>
      </div>
    </section>
  );
}

export function SmsSettingsTab({ s, setS, save }) {
  const gateway = s.sms_enabled === '1';
  return (
    <div className="max-w-6xl space-y-4">
      {!gateway && <p className="rounded-xl bg-amber-50 px-3 py-2.5 text-sm text-amber-800 dark:bg-amber-900/20 dark:text-amber-300" role="status">The SMS gateway is off, so nothing is sent. Turn it on in the <b>SMS gateway</b> tab.</p>}
      <div className="grid gap-4 lg:grid-cols-2">
        {CARDS.map((c) => <SmsCard key={c.tpl} c={c} s={s} setS={setS} save={save} gateway={gateway} />)}
      </div>
      <p className="flex items-center gap-1.5 text-xs text-slate-500"><MessageSquare className="h-3.5 w-3.5" /> The owner's daily summary and big-sale SMS are in the <b>Owner alerts</b> tab.</p>
    </div>
  );
}
