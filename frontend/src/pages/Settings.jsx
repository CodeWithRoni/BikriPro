import { useEffect, useRef, useState } from 'react';
import { useDispatch } from 'react-redux';
import { useSearchParams } from 'react-router-dom';
import { Settings as SettingsIcon, Save, Upload, Download, ShieldAlert, UserPlus, Pencil, Gift, MessageSquare, Store, Users, Database, KeyRound, Send, Cake, Crown, Printer } from 'lucide-react';
import toast from 'react-hot-toast';
import api, { fileUrl } from '../api/client';
import useApi from '../hooks/useApi';
import { settingsLoaded } from '../store';
import { PageHeader, Tabs, Field, Modal, Badge, Spinner } from '../components/ui';
import { fmtDateTime, tk, cls } from '../utils/format';
import { processLogo, blobName } from '../utils/image';
import Select from '../components/ui/Select';
import { chooseDrawerPort, kickDrawer, serialSupported } from '../utils/drawer';
import { confirmDialog } from '../components/ui/Dialogs';

const TABS = [['shop', 'Shop info'], ['loyalty', 'Loyalty'], ['sms', 'SMS'], ['owner', 'Owner alerts'], ['users', 'Users'], ['security', 'Security PIN'], ['data', 'Backup & Reset']];

export default function Settings() {
  const dispatch = useDispatch();
  const [params] = useSearchParams();
  const [tab, setTab] = useState(params.get('tab') || 'shop');
  useEffect(() => { const t = params.get('tab'); if (t) setTab(t); }, [params]);
  const { data, reload } = useApi('/settings');
  const [s, setS] = useState({});
  useEffect(() => { if (data) setS(data); }, [data]);

  const save = async (keys) => {
    try {
      const body = Object.fromEntries(keys.map((k) => [k, s[k]]));
      const { data: d } = await api.put('/settings', body);
      dispatch(settingsLoaded(d));
      toast.success('Settings saved');
    } catch (e) { toast.error(e.message); }
  };
  const bind = (k) => ({ value: s[k] ?? '', onChange: (e) => setS({ ...s, [k]: e.target.value }) });
  const toggle = (k) => ({ checked: s[k] === '1', onChange: (e) => setS({ ...s, [k]: e.target.checked ? '1' : '0' }) });

  return (
    <div>
      <PageHeader icon={SettingsIcon} title="Shop Setup" />
      <Tabs tabs={TABS} value={tab} onChange={setTab} />
      {tab === 'shop' && <ShopInfo s={s} bind={bind} toggle={toggle} save={save} onLogo={reload} />}
      {tab === 'shop' && <div className="mt-4"><ReceiptTill bind={bind} save={save} s={s} /></div>}
      {tab === 'loyalty' && (
        <Section icon={Gift} title="Customer loyalty points" onSave={() => save(['loyalty_enabled', 'loyalty_spend_per_point', 'loyalty_point_value', 'loyalty_min_redeem_points'])}>
          <label className="flex items-center gap-2 text-sm sm:col-span-2"><input type="checkbox" className="accent-ocean-600" {...toggle('loyalty_enabled')} /> Loyalty program enabled</label>
          <Field label="Spend (Tk) to earn 1 point" hint="e.g. 100 → 1 point per 100 Tk; 10 → 1 point per 10 Tk"><input type="number" className="input" {...bind('loyalty_spend_per_point')} /></Field>
          <Field label="Value of 1 point when redeemed (Tk)"><input type="number" step="0.01" className="input" {...bind('loyalty_point_value')} /></Field>
          <Field label="Minimum points to redeem"><input type="number" className="input" {...bind('loyalty_min_redeem_points')} /></Field>
          <div className="rounded-xl bg-violet-50 p-3 text-sm text-violet-800 dark:bg-violet-900/20 dark:text-violet-200">
            Example: a {tk(2500)} bill earns <b>{Math.floor(2500 / (Number(s.loyalty_spend_per_point) || 100))}</b> points worth <b>{tk(Math.floor(2500 / (Number(s.loyalty_spend_per_point) || 100)) * (Number(s.loyalty_point_value) || 0))}</b>.
          </div>
        </Section>
      )}
      {tab === 'sms' && <Sms s={s} setS={setS} bind={bind} toggle={toggle} save={save} reload={reload} />}
      {tab === 'owner' && (
        <Section icon={Crown} title="Owner alerts on your mobile" onSave={() => save(['owner_phone', 'owner_daily_sms', 'big_sale_amount', 'big_sale_sms', 'online_default_delivery'])}>
          <Field label="Owner mobile number" hint="Summary and alert SMS go here"><input className="input" inputMode="tel" placeholder="01XXXXXXXXX" {...bind('owner_phone')} /></Field>
          <label className="flex items-center gap-2 self-end pb-3 text-sm"><input type="checkbox" className="accent-ocean-600" {...toggle('owner_daily_sms')} /> SMS me yesterday's summary every morning</label>
          <Field label="Big sale amount (Tk)" hint="Bills at or above this are highlighted — 0 turns it off"><input type="number" min="0" className="input" {...bind('big_sale_amount')} /></Field>
          <label className="flex items-center gap-2 self-end pb-3 text-sm"><input type="checkbox" className="accent-ocean-600" {...toggle('big_sale_sms')} /> SMS me right away on a big sale</label>
          <Field label="Default delivery charge for online orders (Tk)"><input type="number" min="0" className="input" {...bind('online_default_delivery')} /></Field>
          <div className="rounded-xl bg-slate-50 p-3 text-xs text-slate-600 dark:bg-slate-800 dark:text-slate-300 sm:col-span-2">
            The morning summary says: sales, bills, profit, expenses, dues collected, returns, new dues and any cash short at day closing. Low stock, overdue dues, short cash, late purchase orders and new online orders also show in the bell at the top and on the Owner Dashboard.
          </div>
        </Section>
      )}
      {tab === 'users' && <UsersTab />}
      {tab === 'security' && <PinTab pinSet={data?.security_pin_set} onDone={reload} />}
      {tab === 'data' && <DataTab />}
    </div>
  );
}

/** Receipt language / Mushak-6.3, cashier discount limit, cash drawer. */
function ReceiptTill({ s, bind, save }) {
  const testDrawer = async () => {
    try { toast((await kickDrawer()) ? 'Drawer pulse sent' : 'Choose the port first', { icon: '🗄️' }); } catch (e) { toast.error(e.message); }
  };
  return (
    <Section icon={Printer} title="Receipt & till" onSave={() => save(['receipt_language', 'receipt_format', 'cashier_max_discount', 'cash_drawer'])}>
      <Field label="Receipt language" hint="Bangla prints labels and numbers in Bangla">
        <Select className="input" {...bind('receipt_language')}><option value="en">English</option><option value="bn">বাংলা (Bangla)</option></Select>
      </Field>
      <Field label="Receipt layout" hint="Mushak-6.3: the VAT tax invoice (seller & buyer BIN, VAT on every line) — for VAT-registered shops">
        <Select className="input" {...bind('receipt_format')}><option value="standard">Standard receipt</option><option value="mushak">Mushak-6.3 tax invoice (মূসক-৬.৩)</option></Select>
      </Field>
      <Field label="Cashier discount limit (%)" hint="Price cuts, discounts and round-off a cashier may give on a bill. More — or selling below cost — needs the security PIN. Empty = no limit.">
        <input type="number" min="0" max="100" className="input" placeholder="No limit" {...bind('cashier_max_discount')} />
      </Field>
      <Field label="Cash drawer" hint={s.cash_drawer === 'serial' ? 'Opens after a sale paid in cash. Works in Chrome, Edge and the desktop app.' : s.cash_drawer === 'printer' ? "Turn on “open cash drawer” in the receipt printer's own settings." : 'No drawer, or it is opened by hand.'}>
        <Select className="input" {...bind('cash_drawer')}>
          <option value="off">No drawer / open by hand</option>
          <option value="printer">Opened by the receipt printer (printer setting)</option>
          <option value="serial">BikriPro opens it (serial / USB-serial port)</option>
        </Select>
      </Field>
      {s.cash_drawer === 'serial' && (
        <div className="flex flex-wrap items-center gap-2 sm:col-span-2">
          <button type="button" className="btn-secondary" disabled={!serialSupported()} onClick={() => chooseDrawerPort().then(() => toast.success('Port chosen on this computer')).catch((e) => e.name !== 'NotFoundError' && toast.error(e.message))}>Choose drawer / printer port</button>
          <button type="button" className="btn-secondary" disabled={!serialSupported()} onClick={testDrawer}>Test: open the drawer</button>
          {!serialSupported() && <span className="text-xs text-rose-600">This browser cannot reach serial ports — use Chrome, Edge or the desktop app.</span>}
        </div>
      )}
    </Section>
  );
}

function Section({ icon: Icon, title, children, onSave, extra }) {
  return (
    <div className="card max-w-3xl p-5">
      <p className="mb-4 flex items-center gap-2 font-bold"><Icon className="h-5 w-5 text-ocean-600" />{title}</p>
      <div className="grid gap-3 sm:grid-cols-2">{children}</div>
      {(onSave || extra) && <div className="mt-5 flex flex-wrap justify-end gap-2">{extra}{onSave && <button type="button" className="btn-primary" onClick={onSave}><Save className="h-4 w-4" /> Save</button>}</div>}
    </div>
  );
}

function ShopInfo({ s, bind, toggle, save, onLogo }) {
  const ref = useRef(null);
  const upload = async (e) => {
    const f = e.target.files?.[0];
    if (!f) return;
    e.target.value = '';
    try {
      const { blob } = await processLogo(f);
      const fd = new FormData(); fd.append('logo', blob, blobName(blob, 'logo'));
      await api.post('/settings/logo', fd); toast.success('Logo updated'); onLogo();
    } catch (err) { toast.error(err.message); }
  };
  return (
    <Section icon={Store} title="Shop information (receipts & labels)"
      onSave={() => save(['shop_name', 'shop_address', 'shop_phone', 'shop_email', 'shop_bin', 'invoice_footer', 'vat_percent', 'receipt_width_mm', 'allow_negative_stock', 'currency_symbol', 'shift_required', 'public_app_url'])}>
      <div className="flex items-center gap-4 sm:col-span-2">
        <div className="flex h-20 w-20 items-center justify-center overflow-hidden rounded-2xl border border-slate-200 bg-white dark:border-slate-700">{s.shop_logo ? <img src={fileUrl(s.shop_logo)} alt="" className="max-h-full max-w-full object-contain" /> : <Store className="h-8 w-8 text-slate-300" />}</div>
        <button type="button" className="btn-secondary" onClick={() => ref.current?.click()}><Upload className="h-4 w-4" /> Upload logo</button>
        <input ref={ref} type="file" accept="image/*" className="hidden" onChange={upload} />
      </div>
      <Field label="Shop name"><input className="input" {...bind('shop_name')} /></Field>
      <Field label="Phone"><input className="input" {...bind('shop_phone')} /></Field>
      <Field label="Address" className="sm:col-span-2"><input className="input" {...bind('shop_address')} /></Field>
      <Field label="Email"><input className="input" {...bind('shop_email')} /></Field>
      <Field label="VAT BIN"><input className="input" {...bind('shop_bin')} /></Field>
      <Field label="VAT %" hint="0 to disable"><input type="number" className="input" {...bind('vat_percent')} /></Field>
      <Field label="Receipt paper width"><Select className="input" {...bind('receipt_width_mm')}><option value="80">80 mm</option><option value="58">58 mm</option></Select></Field>
      <Field label="Receipt footer" className="sm:col-span-2"><input className="input" {...bind('invoice_footer')} /></Field>
      <label className="flex items-center gap-2 text-sm sm:col-span-2"><input type="checkbox" className="accent-ocean-600" {...toggle('allow_negative_stock')} /> Allow selling when stock is 0 (negative stock)</label>
      <label className="flex items-center gap-2 text-sm sm:col-span-2"><input type="checkbox" className="accent-ocean-600" {...toggle('shift_required')} /> Cashiers must open a shift (Day Closing) before selling</label>
      <Field label="Public receipt link address" className="sm:col-span-2" hint="Where receipt links sent by SMS / WhatsApp open. Default: the BikriPro web app on GitHub Pages."><input className="input" placeholder="https://codewithroni.github.io/BikriPro/app/" {...bind('public_app_url')} /></Field>
    </Section>
  );
}

function Sms({ s, setS, bind, toggle, save, reload }) {
  const birthdays = async () => { try { const { data } = await api.post('/settings/sms/birthdays'); toast.success(`Birthday wishes sent: ${data.sent ?? 0}`); } catch (e) { toast.error(e.message); } };
  return (
    <div className="space-y-4">
    <SmsGateway s={s} setS={setS} reload={reload} />
    <Section icon={MessageSquare} title="SMS notifications"
      onSave={() => save(['sms_on_sale', 'sms_birthday', 'sms_sale_template', 'sms_birthday_template', 'sms_due_reminder', 'sms_due_repeat_days', 'sms_due_template', 'sms_receipt_template'])}
      extra={<button type="button" className="btn-secondary" onClick={birthdays}><Cake className="h-4 w-4" /> Send today's birthday wishes now</button>}>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="accent-ocean-600" {...toggle('sms_on_sale')} /> SMS customer after every purchase</label>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="accent-ocean-600" {...toggle('sms_birthday')} /> Automatic birthday wishes (daily)</label>
      <Field label="Purchase SMS template" className="sm:col-span-2" hint="Placeholders: {name} {shop} {invoice} {total} {paid} {due} {points} {link} — {link} is the customer's receipt page on your shop's address"><textarea rows={3} className="input" {...bind('sms_sale_template')} /></Field>
      <Field label="Birthday SMS template" className="sm:col-span-2" hint="Placeholders: {name} {shop}"><textarea rows={2} className="input" {...bind('sms_birthday_template')} /></Field>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="accent-ocean-600" {...toggle('sms_due_reminder')} /> Automatic due reminder on the next payment date</label>
      <Field label="Repeat for overdue dues every" hint="0 = remind only on the date">
        <Select className="input" {...bind('sms_due_repeat_days')}><option value="0">Don't repeat</option><option value="1">1 day</option><option value="2">2 days</option><option value="3">3 days</option><option value="7">7 days</option></Select>
      </Field>
      <Field label="Due reminder template" className="sm:col-span-2" hint="Placeholders: {name} {shop} {due} {date} {link} — {link} opens the due invoice"><textarea rows={2} className="input" {...bind('sms_due_template')} /></Field>
      <Field label="Receipt link SMS template" className="sm:col-span-2" hint="Placeholders: {name} {shop} {invoice} {total} {link}"><textarea rows={2} className="input" {...bind('sms_receipt_template')} /></Field>
    </Section>
    </div>
  );
}

const GATEWAYS = [
  ['', 'No gateway — SMS are not sent'],
  ['mram', 'MRAM (sms.mram.com.bd)'],
  ['onecodesoft', 'OneCodeSoft (Bulk SMS API v3)'],
  ['custom', 'Other gateway — set it up yourself'],
];

/** Shop Setup → SMS: this shop's own SMS gateway account (MRAM, OneCodeSoft or any other). */
function SmsGateway({ s, setS, reload }) {
  const [key, setKey] = useState('');
  const [phone, setPhone] = useState('');
  const [busy, setBusy] = useState('');
  const [bal, setBal] = useState(null);
  const [reply, setReply] = useState(null);
  const g = s.sms_gateway || '';
  const bind = (k) => ({ value: s[k] ?? '', onChange: (e) => setS({ ...s, [k]: e.target.value }) });
  const KEYS = ['sms_gateway', 'sms_sender_id', 'sms_ocs_base', 'sms_method', 'sms_url', 'sms_body', 'sms_body_type', 'sms_headers', 'sms_number_format'];
  const saveGateway = async () => {
    setBusy('save');
    try {
      const body = Object.fromEntries(KEYS.map((k) => [k, s[k] ?? '']));
      if (key.trim()) body.sms_api_key = key.trim();
      await api.put('/settings', body);
      setKey('');
      reload();
      toast.success('SMS gateway saved');
    } catch (e) { toast.error(e.message); } finally { setBusy(''); }
  };
  const test = async () => {
    setBusy('test'); setReply(null);
    try {
      const { data } = await api.post('/settings/sms/test', { phone });
      setReply(data);
      toast[data.status === 'sent' ? 'success' : 'error'](data.status === 'sent' ? 'Test SMS sent' : `Not sent: ${data.error || data.status}`);
    } catch (e) { toast.error(e.message); } finally { setBusy(''); }
  };
  const checkBalance = async () => { setBusy('bal'); try { setBal((await api.get('/settings/sms/balance')).data); } catch (e) { toast.error(e.message); } finally { setBusy(''); } };
  const keyHint = s.sms_api_key_hint;

  return (
    <Section icon={Send} title="SMS gateway" onSave={saveGateway}>
      <p className="text-sm text-slate-500 sm:col-span-2">SMS go out through <b>your own</b> SMS account — the cost is on that account. Buy SMS from a Bangladeshi SMS company (e.g. MRAM, OneCodeSoft), then put its API key and your approved Sender ID here.</p>
      <Field label="Gateway">
        <Select className="input" value={g} onChange={(e) => setS({ ...s, sms_gateway: e.target.value })}>
          {GATEWAYS.map(([v, l]) => <option key={v || 'none'} value={v}>{l}</option>)}
        </Select>
      </Field>
      {g && (
        <Field label="API key" hint={keyHint ? `Saved: ${keyHint} — type a new one only to change it` : 'From your SMS panel (API / developer page)'}>
          <input className="input font-mono" type="password" autoComplete="new-password" placeholder={keyHint || 'Paste the API key'} value={key} onChange={(e) => setKey(e.target.value)} />
        </Field>
      )}
      {g && <Field label="Sender ID" hint="The name or number customers see (approved by the gateway). Empty = the gateway's default."><input className="input" maxLength={20} placeholder="e.g. MyShop" {...bind('sms_sender_id')} /></Field>}
      {g === 'onecodesoft' && <Field label="Base URL" hint="Shown in the OneCodeSoft dashboard › API, e.g. https://…/api"><input className="input font-mono text-xs" placeholder="https://" {...bind('sms_ocs_base')} /></Field>}
      {g === 'custom' && (
        <>
          <Field label="Method">
            <Select className="input" value={(s.sms_method || 'GET').toUpperCase()} onChange={(e) => setS({ ...s, sms_method: e.target.value })}>
              <option value="GET">GET — everything in the address</option>
              <option value="POST">POST — address + body</option>
            </Select>
          </Field>
          <Field label="Number format">
            <Select className="input" {...bind('sms_number_format')}>
              <option value="intl">8801XXXXXXXXX</option>
              <option value="local">01XXXXXXXXX</option>
            </Select>
          </Field>
          <Field label="API address (link)" className="sm:col-span-2" hint="Use {api_key} {sender_id} {number} {message} {sms_type} — they are filled in for every SMS. HTTPS only.">
            <input className="input font-mono text-xs" spellCheck={false} placeholder="https://gateway.example/api/send?api_key={api_key}&senderid={sender_id}&number={number}&message={message}" {...bind('sms_url')} />
          </Field>
          {(s.sms_method || 'GET').toUpperCase() === 'POST' && (
            <>
              <Field label="Body type">
                <Select className="input" {...bind('sms_body_type')}>
                  <option value="form">Form (key=value&amp;…)</option>
                  <option value="json">JSON</option>
                </Select>
              </Field>
              <div className="hidden sm:block" />
              <Field label="Body" className="sm:col-span-2" hint="Same placeholders">
                <textarea rows={3} className="input font-mono text-xs" spellCheck={false} placeholder={s.sms_body_type === 'json' ? '{"api_key":"{api_key}","senderid":"{sender_id}","number":"{number}","message":"{message}"}' : 'api_key={api_key}&senderid={sender_id}&number={number}&message={message}'} {...bind('sms_body')} />
              </Field>
            </>
          )}
          <Field label="Extra headers (optional)" className="sm:col-span-2" hint="One per line, e.g. Authorization: Bearer {api_key}">
            <textarea rows={2} className="input font-mono text-xs" spellCheck={false} {...bind('sms_headers')} />
          </Field>
        </>
      )}
      {g && (
        <div className="space-y-2 rounded-xl bg-slate-50 p-3 dark:bg-slate-800/60 sm:col-span-2">
          <p className="text-xs font-semibold text-slate-500">Save first, then check it works</p>
          <div className="flex flex-wrap gap-2">
            <input className="input max-w-[14rem]" inputMode="tel" placeholder="01XXXXXXXXX" value={phone} onChange={(e) => setPhone(e.target.value)} aria-label="Test number" />
            <button type="button" className="btn-secondary" disabled={!phone || !!busy} onClick={test}>{busy === 'test' ? <Spinner className="h-4 w-4" /> : <Send className="h-4 w-4" />} Send test SMS</button>
            {g === 'onecodesoft' && <button type="button" className="btn-secondary" disabled={!!busy} onClick={checkBalance}>{busy === 'bal' && <Spinner className="h-4 w-4" />} Check balance</button>}
          </div>
          {bal && <p className="text-sm">{bal.error ? <span className="text-rose-600">{bal.error}</span> : <>Balance: <b>{tk(bal.balance)}</b>{bal.estimate_sms !== null && <span className="text-slate-500"> · about {bal.estimate_sms} SMS</span>}</>}</p>}
          {reply && <p className="break-all text-xs text-slate-500">Gateway answered: <code>{reply.response || reply.error || reply.status}</code></p>}
        </div>
      )}
    </Section>
  );
}

function UsersTab() {
  const { data, reload } = useApi('/users');
  const branches = useApi('/branches');
  const brList = (branches.data?.data || []).filter((b) => b.is_active);
  const [u, setU] = useState(null);
  const save = async () => {
    try { if (u.id) await api.put(`/users/${u.id}`, u); else await api.post('/users', u); toast.success('Saved'); setU(null); reload(); } catch (e) { toast.error(e.message); }
  };
  return (
    <div className="max-w-4xl">
      <div className="mb-3 flex justify-end"><button type="button" className="btn-primary" onClick={() => setU({ name: '', username: '', phone: '', password: '', role: 'cashier', is_active: 1 })}><UserPlus className="h-4 w-4" /> Add user</button></div>
      <div className="table-wrap"><table className="table">
        <thead><tr><th>Name</th><th>Username</th><th>Role</th>{brList.length > 1 && <th>Branch</th>}<th>Status</th><th>Last login</th><th /></tr></thead>
        <tbody>{data?.map((x) => (
          <tr key={x.id}><td className="font-semibold">{x.name}<div className="text-xs font-normal text-slate-500">{x.phone}</div></td><td>{x.username}</td>
            <td><Badge tone={{ admin: 'rose', manager: 'ocean', cashier: 'slate' }[x.role]}>{x.role}</Badge></td>
            {brList.length > 1 && <td>{x.branch_name || <span className="text-slate-400">{x.role === 'admin' ? 'All' : 'Main'}</span>}</td>}
            <td>{x.is_active ? <Badge tone="green">active</Badge> : <Badge>disabled</Badge>}</td><td className="text-slate-500">{fmtDateTime(x.last_login_at)}</td>
            <td><button type="button" className="btn-ghost btn-sm" onClick={() => setU({ ...x, password: '' })}><Pencil className="h-4 w-4" /></button></td></tr>
        ))}</tbody>
      </table></div>
      <p className="mt-3 text-xs text-slate-500"><b>Cashier</b>: POS, sales, customers, collections, labels · <b>Manager</b>: + purchases, returns, suppliers, payments, prices, reports · <b>Admin</b>: everything incl. settings, users, backup &amp; reset.</p>
      <Modal open={!!u} onClose={() => setU(null)} title={u?.id ? 'Edit user' : 'Add user'} size="sm" footer={<><button type="button" className="btn-secondary" onClick={() => setU(null)}>Cancel</button><button type="button" className="btn-primary" onClick={save}>Save</button></>}>
        {u && <div className="space-y-3">
          <Field label="Full name"><input className="input" value={u.name} onChange={(e) => setU({ ...u, name: e.target.value })} /></Field>
          {!u.id && <Field label="Username"><input className="input" value={u.username} onChange={(e) => setU({ ...u, username: e.target.value })} /></Field>}
          <Field label="Phone"><input className="input" value={u.phone || ''} onChange={(e) => setU({ ...u, phone: e.target.value })} /></Field>
          <Field label="Role"><Select className="input" value={u.role} onChange={(e) => setU({ ...u, role: e.target.value })}><option value="cashier">Cashier</option><option value="manager">Manager</option><option value="admin">Admin</option></Select></Field>
          {brList.length > 1 && (
            <Field label="Works in branch" hint={u.role === 'admin' ? 'Admins can switch branch from the top bar' : 'This user sells and sees stock of this branch only'}>
              <Select className="input" value={String(u.branch_id || '')} onChange={(e) => setU({ ...u, branch_id: e.target.value ? Number(e.target.value) : null })}>
                <option value="">Main branch</option>
                {brList.filter((b) => !b.is_main).map((b) => <option key={b.id} value={String(b.id)}>{b.name}</option>)}
              </Select>
            </Field>
          )}
          <Field label={u.id ? 'New password (leave blank to keep)' : 'Password'}><input type="password" className="input" value={u.password} onChange={(e) => setU({ ...u, password: e.target.value })} /></Field>
          {u.id && <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="accent-ocean-600" checked={!!u.is_active} onChange={(e) => setU({ ...u, is_active: e.target.checked ? 1 : 0 })} /> Active</label>}
        </div>}
      </Modal>
    </div>
  );
}

function PinTab({ pinSet, onDone }) {
  const [f, setF] = useState({ new_pin: '', password: '' });
  const save = async () => { try { await api.post('/settings/pin', f); toast.success('Security PIN updated'); setF({ new_pin: '', password: '' }); onDone(); } catch (e) { toast.error(e.message); } };
  return (
    <Section icon={KeyRound} title="Security PIN" onSave={save}>
      <p className="text-sm text-slate-500 sm:col-span-2">The PIN protects database restore and reset. {pinSet ? 'A PIN is set (default after install is 1234 — change it!).' : 'No PIN set yet.'}</p>
      <Field label="New PIN (4–8 digits)"><input type="password" inputMode="numeric" className="input" value={f.new_pin} onChange={(e) => setF({ ...f, new_pin: e.target.value.replace(/\D/g, '') })} /></Field>
      <Field label="Your login password"><input type="password" className="input" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} /></Field>
    </Section>
  );
}

const MODULE_LABELS = {
  customers: 'Customers (profiles, collections, loyalty; sales are kept)', sales: 'Sales, returns, held invoices & collections',
  purchases: 'Purchases, purchase returns & supplier payments', suppliers: 'Suppliers & their ledgers', products: 'Products & variants',
  expenses: 'Expenses', staff: 'Staff, attendance & salary', sms_logs: 'SMS log', activity_logs: 'Activity log',
};

function DataTab() {
  const modules = useApi('/settings/reset/modules');
  const fileRef = useRef(null);
  const [restore, setRestore] = useState(null);
  const [reset, setReset] = useState(null);
  const [busy, setBusy] = useState(false);

  const exportDb = async () => {
    try {
      const res = await api.get('/settings/backup/export', { responseType: 'blob' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(res.data);
      a.download = `bikripro-backup-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      toast.success('Backup downloaded');
    } catch (e) { toast.error(e.message); }
  };
  const doRestore = async () => {
    setBusy(true);
    try {
      const fd = new FormData(); fd.append('file', restore.file); fd.append('pin', restore.pin);
      const { data } = await api.post('/settings/backup/import', fd, { timeout: 300000 });
      toast.success(`Restored backup from ${fmtDateTime(data.exported_at)}`);
      setRestore(null);
      setTimeout(() => window.location.reload(), 800);
    } catch (e) { toast.error(e.message); } finally { setBusy(false); }
  };
  const doReset = async () => {
    setBusy(true);
    try { const { data } = await api.post('/settings/reset', reset); toast.success(`Reset: ${data.modules.join(', ')}`); setReset(null); } catch (e) { toast.error(e.message); } finally { setBusy(false); }
  };

  return (
    <div className="grid max-w-5xl gap-4 lg:grid-cols-2">
      <div className="card p-5">
        <p className="mb-2 flex items-center gap-2 font-bold"><Database className="h-5 w-5 text-ocean-600" /> Backup & restore</p>
        <p className="mb-4 text-sm text-slate-500">Export the whole database to a file. Keep copies on a USB drive / Google Drive. Restore replaces <b>all</b> current data.</p>
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn-primary" onClick={exportDb}><Download className="h-4 w-4" /> Export database</button>
          <button type="button" className="btn-secondary" onClick={() => fileRef.current?.click()}><Upload className="h-4 w-4" /> Import / restore</button>
          <input ref={fileRef} type="file" accept=".json,.gz,application/json,application/gzip" className="hidden" onChange={(e) => { if (e.target.files?.[0]) setRestore({ file: e.target.files[0], pin: '' }); e.target.value = ''; }} />
        </div>
      </div>
      <DriveCard />
      <div className="card border-rose-200 p-5 dark:border-rose-900/60">
        <p className="mb-2 flex items-center gap-2 font-bold text-rose-600"><ShieldAlert className="h-5 w-5" /> Reset / wipe data</p>
        <p className="mb-4 text-sm text-slate-500">Start fresh by wiping selected modules. Users, settings and accounts are kept. <b>Export a backup first.</b></p>
        <button type="button" className="btn-danger" onClick={() => setReset({ modules: [], pin: '', confirm_text: '' })}>Reset modules…</button>
      </div>

      <Modal open={!!restore} onClose={() => setRestore(null)} title="Restore database" size="sm"
        footer={<><button type="button" className="btn-secondary" onClick={() => setRestore(null)}>Cancel</button><button type="button" className="btn-danger" disabled={busy || !restore?.pin} onClick={doRestore}>{busy && <Spinner className="h-4 w-4 text-white" />} Replace all data</button></>}>
        {restore && <div className="space-y-3">
          <p className="rounded-xl bg-rose-50 p-3 text-sm text-rose-700 dark:bg-rose-900/20 dark:text-rose-300">All current data will be replaced by <b>{restore.file.name}</b>. This cannot be undone.</p>
          <Field label="Security PIN"><input type="password" inputMode="numeric" className="input" autoFocus value={restore.pin} onChange={(e) => setRestore({ ...restore, pin: e.target.value })} /></Field>
        </div>}
      </Modal>

      <Modal open={!!reset} onClose={() => setReset(null)} title="Reset selected modules" size="md"
        footer={<><button type="button" className="btn-secondary" onClick={() => setReset(null)}>Cancel</button><button type="button" className="btn-danger" disabled={busy || !reset?.modules.length || !reset?.pin || reset?.confirm_text !== 'RESET'} onClick={doReset}>{busy && <Spinner className="h-4 w-4 text-white" />} Wipe permanently</button></>}>
        {reset && <div className="space-y-3">
          <div className="space-y-1.5">
            {(modules.data || []).map((m) => (
              <label key={m} className={cls('flex items-start gap-2 rounded-xl border p-2.5 text-sm', reset.modules.includes(m) ? 'border-rose-300 bg-rose-50 dark:border-rose-800 dark:bg-rose-900/20' : 'border-slate-200 dark:border-slate-700')}>
                <input type="checkbox" className="mt-0.5 accent-rose-600" checked={reset.modules.includes(m)} onChange={(e) => setReset({ ...reset, modules: e.target.checked ? [...reset.modules, m] : reset.modules.filter((x) => x !== m) })} />
                <span><b className="capitalize">{m.replace('_', ' ')}</b><span className="block text-xs text-slate-500">{MODULE_LABELS[m]}</span></span>
              </label>
            ))}
          </div>
          <Field label="Security PIN"><input type="password" inputMode="numeric" className="input" value={reset.pin} onChange={(e) => setReset({ ...reset, pin: e.target.value })} /></Field>
          <Field label='Type "RESET" to confirm'><input className="input" value={reset.confirm_text} onChange={(e) => setReset({ ...reset, confirm_text: e.target.value })} /></Field>
        </div>}
      </Modal>
    </div>
  );
}

const HOURS = Array.from({ length: 24 }, (_, h) => [h, `${((h + 11) % 12) + 1}:00 ${h < 12 ? 'AM' : 'PM'}`]);
const ago = (iso) => (iso ? fmtDateTime(iso) : 'Never');

/** Shop Setup → Backup: automatic daily backup to the owner's own Google Drive. */
function DriveCard() {
  const [params, setParams] = useSearchParams();
  const st = useApi('/settings/drive');
  const [busy, setBusy] = useState('');
  const d = st.data;
  // Back from the Google sign-in
  useEffect(() => {
    const r = params.get('drive');
    if (!r) return;
    if (r === 'connected') toast.success('Google Drive connected — the first backup runs at the chosen time, or press Back up now');
    else if (r === 'cancelled') toast('Google sign-in cancelled');
    else toast.error(params.get('msg') || 'Could not connect Google Drive');
    const next = new URLSearchParams(params); next.delete('drive'); next.delete('msg'); setParams(next, { replace: true });
    st.reload();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const run = (key, fn) => async () => { setBusy(key); try { await fn(); } catch (e) { toast.error(e.message); } finally { setBusy(''); } };
  const connect = run('connect', async () => { const { data } = await api.post('/settings/drive/connect'); window.location.href = data.url; });
  const now = run('now', async () => { const { data } = await api.post('/settings/drive/backup', {}, { timeout: 300000 }); toast.success(`Backed up to Google Drive: ${data.file}`); st.reload(); });
  const update = (body) => run('save', async () => { await api.put('/settings/drive', body); st.reload(); })();
  const disconnect = run('off', async () => {
    if (!(await confirmDialog({ title: 'Disconnect Google Drive?', message: 'Automatic backups stop. The backups already in your Drive stay there.', danger: true, confirmText: 'Disconnect' }))) return;
    await api.delete('/settings/drive'); st.reload(); toast.success('Disconnected');
  });

  return (
    <div className="card p-5">
      <p className="mb-2 flex items-center gap-2 font-bold">
        <svg viewBox="0 0 24 24" className="h-5 w-5" aria-hidden="true"><path fill="#0f9d58" d="M8.4 3h7.2l6.4 11-3.6 6.2L12 9.6z" /><path fill="#4285f4" d="M2 14l3.6 6.2h12.8L22 14H8.6z" /><path fill="#f4b400" d="M8.4 3 2 14l3.6 6.2L12 9.6z" /></svg>
        Google Drive backup
        {d?.connected && <Badge tone={d.last_error ? 'amber' : 'green'}>{d.on ? 'On' : 'Paused'}</Badge>}
      </p>
      {!d ? <div className="flex justify-center py-6"><Spinner /></div> : !d.configured ? (
        <p className="text-sm text-slate-500">Automatic Google Drive backup is not switched on for this server yet. Ask BikriPro support, or download backups by hand with <b>Export database</b>.</p>
      ) : !d.connected ? (
        <>
          <p className="mb-4 text-sm text-slate-500">Every day BikriPro puts a full backup of the shop into <b>your own</b> Google Drive (a folder “BikriPro backups”). BikriPro can only see the files it puts there. Restore any of them with <b>Import / restore</b>.</p>
          <button type="button" className="btn-primary" disabled={busy === 'connect'} onClick={connect}>{busy === 'connect' ? <Spinner className="h-4 w-4 text-white" /> : <Upload className="h-4 w-4" />} Connect Google Drive</button>
        </>
      ) : (
        <div className="space-y-3 text-sm">
          <p className="text-slate-500">Connected to <b className="text-slate-700 dark:text-slate-200">{d.email || 'your Google account'}</b></p>
          <div className="grid gap-x-4 gap-y-1 sm:grid-cols-2">
            <p><span className="text-slate-500">Last backup:</span> <b className={d.last_ok ? 'text-emerald-600' : ''}>{ago(d.last_ok)}</b></p>
            {d.last_file && <p className="truncate text-xs text-slate-500" title={d.last_file}>{d.last_file}</p>}
          </div>
          {d.last_error && <p className="rounded-xl bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:bg-amber-900/20 dark:text-amber-300">Last try failed: {d.last_error}</p>}
          <div className="flex flex-wrap items-end gap-3">
            <label className="inline-flex cursor-pointer items-center gap-2"><input type="checkbox" className="accent-ocean-600" checked={d.on} onChange={(e) => update({ on: e.target.checked })} /> Back up every day at</label>
            <Select className="input-sm w-32" value={String(d.hour)} disabled={!d.on} onChange={(e) => update({ hour: Number(e.target.value) })}>
              {HOURS.map(([h, l]) => <option key={h} value={String(h)}>{l}</option>)}
            </Select>
            <label className="inline-flex items-center gap-2">keep the last
              <Select className="input-sm w-20" value={String(d.keep)} onChange={(e) => update({ keep: Number(e.target.value) })}>
                {[7, 14, 30, 60, 90, 180, 365].map((k) => <option key={k} value={String(k)}>{k}</option>)}
              </Select>
            </label>
          </div>
          <div className="flex flex-wrap gap-2 pt-1">
            <button type="button" className="btn-primary" disabled={!!busy} onClick={now}>{busy === 'now' ? <Spinner className="h-4 w-4 text-white" /> : <Upload className="h-4 w-4" />} Back up now</button>
            <button type="button" className="btn-secondary !text-rose-600" disabled={!!busy} onClick={disconnect}>Disconnect</button>
          </div>
        </div>
      )}
    </div>
  );
}
