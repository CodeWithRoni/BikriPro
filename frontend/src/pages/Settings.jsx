import { useEffect, useRef, useState } from 'react';
import { useDispatch } from 'react-redux';
import { useSearchParams } from 'react-router-dom';
import { Settings as SettingsIcon, Save, Upload, UserPlus, Pencil, Gift, Store, KeyRound, Crown, Printer } from 'lucide-react';
import toast from 'react-hot-toast';
import api, { fileUrl } from '../api/client';
import useApi from '../hooks/useApi';
import { settingsLoaded } from '../store';
import { PageHeader, Tabs, Field, Modal, Badge, Spinner } from '../components/ui';
import { fmtDateTime, tk } from '../utils/format';
import { processLogo, blobName } from '../utils/image';
import Select from '../components/ui/Select';
import { chooseDrawerPort, kickDrawer, serialSupported } from '../utils/drawer';
import { SmsGatewayTab, SmsSettingsTab } from '../components/settings/SmsTabs';
import { DatabaseTab, DriveTab } from '../components/settings/DatabaseTabs';

const TABS = [['shop', 'Shop info'], ['loyalty', 'Loyalty'], ['sms', 'SMS gateway'], ['smsfeatures', 'SMS settings'], ['owner', 'Owner alerts'], ['users', 'Users'], ['security', 'Security PIN'], ['database', 'Database'], ['drive', 'Google Drive']];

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
      {tab === 'sms' && <SmsGatewayTab s={s} setS={setS} reload={reload} />}
      {tab === 'smsfeatures' && <SmsSettingsTab s={s} setS={setS} save={save} />}
      {tab === 'owner' && (
        <Section icon={Crown} title="Owner alerts on your mobile" onSave={() => save(['owner_phone', 'owner_daily_sms', 'big_sale_amount', 'big_sale_sms', 'online_default_delivery'])}>
          <Field label="Owner mobile numbers" hint="Separate numbers with commas. Summary and alert SMS go to each number."><input className="input" inputMode="tel" placeholder="017XXXXXXXX, 018XXXXXXXX" {...bind('owner_phone')} /></Field>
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
      {(tab === 'database' || tab === 'data') && <DatabaseTab onOpenDrive={() => setTab('drive')} />}
      {tab === 'drive' && <DriveTab />}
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
        <div className="min-w-0 space-y-1.5">
          <button type="button" className="btn-secondary" onClick={() => ref.current?.click()}><Upload className="h-4 w-4" /> Upload logo</button>
          <p className="text-xs leading-relaxed text-slate-500">
            <b className="text-slate-600 dark:text-slate-300">Square, 512 × 512 px</b> (at least 400 × 400) · PNG with a transparent background (JPG / WebP also work) · up to 15 MB.
            <span className="block">Keep it simple with dark, clear lines — it is printed in black &amp; white on receipts and shown small in the menu and on labels. Bigger pictures are made 400 px automatically.</span>
          </p>
        </div>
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
