import { useMemo, useState } from 'react';
import { useSelector } from 'react-redux';
import {
  KeyRound, UserPlus, Search, RotateCcw, ShieldCheck, Crown, Briefcase, ShoppingCart, Check, Pencil,
  ShoppingBag, Boxes, PackagePlus, Wallet, Settings2, Lock,
} from 'lucide-react';
import toast from 'react-hot-toast';
import api from '../api/client';
import useApi from '../hooks/useApi';
import { PageHeader, Tabs, Modal, Field, Spinner, Badge } from '../components/ui';
import Select from '../components/ui/Select';
import { cls, fmtDateTime } from '../utils/format';

const ROLE = { admin: 'Admin', manager: 'Manager', cashier: 'Cashier' };
const ROLE_INFO = {
  admin: { icon: Crown, hint: 'Everything', tone: 'rose' },
  manager: { icon: Briefcase, hint: 'Runs the shop', tone: 'ocean' },
  cashier: { icon: ShoppingCart, hint: 'Counter & POS', tone: 'slate' },
};
const GROUP_ICON = { sales: ShoppingBag, stock: Boxes, purchase: PackagePlus, money: Wallet, admin: Settings2 };
const SENSITIVE = ['cost', 'discount', 'sales.cancel', 'settings', 'users', 'owner'];
const same = (a, b) => a.length === b.length && a.every((x) => b.includes(x));

/** Users & Permissions page (also the Users tab of Shop Setup). */
export default function Users() {
  return (
    <div>
      <PageHeader icon={KeyRound} title="Users & Permissions" subtitle="Who can sign in, and exactly what each person can see and do" />
      <UsersPanel />
    </div>
  );
}

export function UsersPanel() {
  const me = useSelector((s) => s.auth.user);
  const isAdmin = me?.role === 'admin';
  const [tab, setTab] = useState('users');
  const meta = useApi('/permissions');
  return (
    <div>
      {isAdmin && <Tabs tabs={[['users', 'Users'], ['roles', 'Role permissions']]} value={tab} onChange={setTab} />}
      {!meta.data ? <div className="flex justify-center py-16"><Spinner /></div>
        : tab === 'roles' && isAdmin ? <RolePerms meta={meta.data} onSaved={meta.reload} />
          : <UserList meta={meta.data} me={me} />}
    </div>
  );
}

function UserList({ meta, me }) {
  const { data, reload } = useApi('/users');
  const branches = useApi('/branches');
  const brList = (branches.data?.data || []).filter((b) => b.is_active);
  const [edit, setEdit] = useState(null);
  const total = meta.groups.reduce((t, g) => t + g.items.length, 0);
  return (
    <>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-slate-500">Admins can do everything. Managers and cashiers get their role’s permissions — or their own, set here.</p>
        <button type="button" className="btn-primary" onClick={() => setEdit({ name: '', username: '', phone: '', password: '', role: 'cashier', is_active: 1, branch_id: null })}><UserPlus className="h-4 w-4" /> Add user</button>
      </div>
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {data?.map((u) => {
          const info = ROLE_INFO[u.role];
          return (
            <button type="button" key={u.id} onClick={() => setEdit({ ...u, password: '' })}
              className={cls('card group flex flex-col gap-3 p-4 text-left transition hover:-translate-y-0.5 hover:shadow-pop', !u.is_active && 'opacity-60')}>
              <div className="flex items-start gap-3">
                <span className={cls('flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-base font-bold text-white',
                  u.role === 'admin' ? 'bg-gradient-to-br from-rose-500 to-rose-600' : u.role === 'manager' ? 'bg-gradient-to-br from-ocean-500 to-ocean-700' : 'bg-gradient-to-br from-slate-500 to-slate-700')}>
                  {(u.name || '?').trim()[0]?.toUpperCase()}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate font-semibold">{u.name}{u.id === me?.id && <span className="ml-1.5 text-xs font-normal text-slate-400">(you)</span>}</p>
                  <p className="truncate text-xs text-slate-500">@{u.username}{u.phone ? ` · ${u.phone}` : ''}</p>
                </div>
                <Pencil className="h-4 w-4 text-slate-300 group-hover:text-ocean-500" />
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <Badge tone={info.tone}>{ROLE[u.role]}</Badge>
                {u.role === 'admin' ? <span className="text-xs text-slate-500">Everything</span>
                  : u.own_perms ? <Badge tone="amber">Own permissions · {u.perms.length}</Badge>
                    : <span className="text-xs text-slate-500">{ROLE[u.role]} role · {u.perms.length} of {total}</span>}
                {!u.is_active && <Badge>Disabled</Badge>}
              </div>
              {u.role !== 'admin' && (
                <span className="h-1.5 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                  <span className={cls('block h-full rounded-full', u.own_perms ? 'bg-amber-400' : 'bg-ocean-500')} style={{ width: `${Math.round((u.perms.length / Math.max(total, 1)) * 100)}%` }} />
                </span>
              )}
              <p className="text-[11px] text-slate-400">
                {brList.length > 1 && <>{u.branch_name || (u.role === 'admin' ? 'All branches' : 'Main branch')} · </>}
                {u.last_login_at ? `Last sign-in ${fmtDateTime(u.last_login_at)}` : 'Never signed in'}
              </p>
            </button>
          );
        })}
      </div>
      {edit && <UserForm initial={edit} meta={meta} users={data || []} branches={brList} me={me} onClose={() => setEdit(null)} onDone={reload} />}
    </>
  );
}

function Switch({ on, onChange, label, disabled }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} disabled={disabled} onClick={() => onChange(!on)}
      className={cls('relative h-6 w-11 shrink-0 rounded-full transition disabled:cursor-not-allowed disabled:opacity-50', on ? 'bg-ocean-600' : 'bg-slate-300 dark:bg-slate-600')}>
      <span className={cls('absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all', on ? 'left-[22px]' : 'left-0.5')} />
    </button>
  );
}

/** The switches, grouped like the menu. */
function PermBuilder({ groups, perms, setPerms, roleDefault, q, readOnly }) {
  const has = (k) => perms.includes(k);
  const words = q.trim().toLowerCase();
  return (
    <div className="grid gap-3 lg:grid-cols-2">
      {groups.map((g) => {
        const items = g.items.filter((i) => !words || `${i.label} ${i.hint} ${i.key}`.toLowerCase().includes(words));
        if (!items.length) return null;
        const Icon = GROUP_ICON[g.id] || ShieldCheck;
        const n = g.items.filter((i) => has(i.key)).length;
        return (
          <section key={g.id} className="rounded-2xl border border-slate-200 dark:border-slate-700">
            <header className="flex items-center gap-2 border-b border-slate-100 px-3.5 py-2.5 dark:border-slate-800">
              <span className="rounded-lg bg-ocean-50 p-1.5 text-ocean-600 dark:bg-ocean-900/40 dark:text-ocean-300"><Icon className="h-4 w-4" /></span>
              <b className="text-sm">{g.title}</b>
              <span className="text-[11px] text-slate-400">{n} of {g.items.length} on</span>
              {!readOnly && <span className="ml-auto flex gap-1">
                <button type="button" className="rounded-md px-2 py-0.5 text-[11px] font-semibold text-ocean-600 hover:bg-ocean-50 dark:hover:bg-ocean-900/40" onClick={() => setPerms([...new Set([...perms, ...g.items.map((i) => i.key)])])}>All</button>
                <button type="button" className="rounded-md px-2 py-0.5 text-[11px] font-semibold text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800" onClick={() => setPerms(perms.filter((x) => !g.items.some((i) => i.key === x)))}>None</button>
              </span>}
            </header>
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {items.map((i) => {
                const on = has(i.key);
                const changed = roleDefault && on !== roleDefault.includes(i.key);
                return (
                  <div key={i.key} className={cls('flex items-center gap-3 px-3.5 py-2.5', !on && 'bg-slate-50/60 dark:bg-slate-900/40')}>
                    <div className="min-w-0 flex-1">
                      <p className={cls('flex flex-wrap items-center gap-1.5 text-sm font-medium', !on && 'text-slate-500')}>
                        {i.label}
                        {SENSITIVE.includes(i.key) && <span className="rounded bg-amber-100 px-1.5 py-px text-[10px] font-bold uppercase text-amber-700 dark:bg-amber-900/40 dark:text-amber-300">sensitive</span>}
                        {changed && <span className="rounded bg-violet-100 px-1.5 py-px text-[10px] font-bold uppercase text-violet-700 dark:bg-violet-900/40 dark:text-violet-300">changed</span>}
                      </p>
                      {i.hint && <p className="text-[11px] leading-snug text-slate-500">{i.hint}</p>}
                    </div>
                    <Switch on={on} label={i.label} disabled={readOnly} onChange={(v) => setPerms(v ? [...new Set([...perms, i.key])] : perms.filter((x) => x !== i.key))} />
                  </div>
                );
              })}
            </div>
          </section>
        );
      })}
    </div>
  );
}

function UserForm({ initial, meta, users, branches, me, onClose, onDone }) {
  const isAdmin = me?.role === 'admin';
  const [f, setF] = useState(initial);
  const roleDefault = (r) => meta.roles[r] || [];
  const [perms, setPerms] = useState(() => (initial.role !== 'admin' && Array.isArray(initial.perms) ? initial.perms : roleDefault(initial.role)));
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const total = meta.groups.reduce((t, g) => t + g.items.length, 0);
  const def = roleDefault(f.role);
  const custom = f.role !== 'admin' && !same(perms, def);
  const locked = !isAdmin && initial.role === 'admin';
  const pickRole = (role) => { setF({ ...f, role }); setPerms(roleDefault(role)); };
  const copyFrom = (id) => {
    const u = users.find((x) => String(x.id) === String(id));
    if (u && u.role !== 'admin') { setF({ ...f, role: u.role }); setPerms(u.perms); toast.success(`Copied ${u.name}’s permissions`); }
  };

  const save = async () => {
    if (!f.name.trim() || !f.username.trim()) return toast.error('Name and username are needed');
    if (!f.id && String(f.password || '').length < 6) return toast.error('Password: at least 6 characters');
    setBusy(true);
    try {
      const body = { name: f.name, username: f.username, phone: f.phone || null, role: f.role, branch_id: f.branch_id || null, is_active: f.is_active ? 1 : 0 };
      if (f.password) body.password = f.password;
      if (isAdmin) body.perms = f.role === 'admin' || !custom ? null : perms;
      if (f.id) await api.put(`/users/${f.id}`, body); else await api.post('/users', body);
      toast.success(f.id ? 'User saved — changes apply at their next page load' : 'User added');
      onDone(); onClose();
    } catch (e) { toast.error(e.message); } finally { setBusy(false); }
  };

  if (locked) {
    return (
      <Modal open onClose={onClose} size="sm" title={f.name} footer={<button type="button" className="btn-secondary" onClick={onClose}>Close</button>}>
        <p className="flex items-start gap-2 text-sm text-slate-600 dark:text-slate-300"><Lock className="mt-0.5 h-4 w-4 shrink-0" /> Only an admin can change an admin account.</p>
      </Modal>
    );
  }

  return (
    <Modal open onClose={onClose} size="2xl" title={f.id ? `Edit ${initial.name}` : 'Add user'}
      footer={<>
        <span className="mr-auto self-center text-xs text-slate-500">{f.role === 'admin' ? 'Admins can see and do everything.' : isAdmin ? 'Only switched-on pages show in this person’s menu.' : 'Only an admin can change what this person may do.'}</span>
        <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
        <button type="button" className="btn-primary" disabled={busy} onClick={save}>{busy && <Spinner className="h-4 w-4 text-white" />} Save user</button>
      </>}>
      <div className="grid gap-6 lg:grid-cols-[290px_minmax(0,1fr)]">
        <div className="space-y-3">
          <Field label="Full name"><input className="input" autoFocus value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} autoComplete="off" /></Field>
          <Field label="Username" hint="Used to sign in"><input className="input" value={f.username} onChange={(e) => setF({ ...f, username: e.target.value.replace(/\s/g, '') })} autoComplete="off" name="bp-new-username" /></Field>
          <Field label="Mobile number"><input className="input" inputMode="tel" value={f.phone || ''} onChange={(e) => setF({ ...f, phone: e.target.value })} autoComplete="off" name="bp-staff-phone" /></Field>
          <Field label={f.id ? 'New password' : 'Password'} hint={f.id ? 'Leave blank to keep the current password' : 'At least 6 characters'}>
            <input type="password" className="input" value={f.password || ''} onChange={(e) => setF({ ...f, password: e.target.value })} autoComplete="new-password" name="bp-new-password" />
          </Field>
          <div>
            <span className="label">Role</span>
            <div className="grid grid-cols-3 gap-2">
              {Object.entries(ROLE).filter(([r]) => isAdmin || r !== 'admin').map(([r, l]) => {
                const I = ROLE_INFO[r].icon;
                return (
                  <button type="button" key={r} disabled={f.id === me?.id} onClick={() => pickRole(r)}
                    className={cls('flex flex-col items-center gap-1 rounded-xl border p-2.5 text-center transition disabled:opacity-60', f.role === r ? 'border-ocean-500 bg-ocean-50 ring-2 ring-ocean-100 dark:bg-ocean-950/40 dark:ring-ocean-900' : 'border-slate-200 hover:border-slate-300 dark:border-slate-700')}>
                    <I className={cls('h-5 w-5', f.role === r ? 'text-ocean-600' : 'text-slate-400')} />
                    <b className="text-xs">{l}</b><span className="text-[10px] leading-tight text-slate-500">{ROLE_INFO[r].hint}</span>
                  </button>
                );
              })}
            </div>
            <p className="mt-1.5 text-[11px] text-slate-500">
              {f.role === 'admin' ? 'Admins can see and do everything.' : custom
                ? <>Own permissions for this person. {isAdmin && <button type="button" className="font-semibold text-ocean-600 hover:underline" onClick={() => setPerms(def)}>Reset to {ROLE[f.role]}</button>}</>
                : `Same as every ${ROLE[f.role]} (Role permissions).`}
            </p>
          </div>
          {branches.length > 1 && (
            <Field label="Works in branch" hint={f.role === 'admin' ? 'Admins can switch branch from the top bar' : 'Sells and sees the stock of this branch only'}>
              <Select className="input" value={String(f.branch_id || '')} onChange={(e) => setF({ ...f, branch_id: e.target.value ? Number(e.target.value) : null })}>
                <option value="">Main branch</option>
                {branches.filter((b) => !b.is_main).map((b) => <option key={b.id} value={String(b.id)}>{b.name}</option>)}
              </Select>
            </Field>
          )}
          {f.id && f.id !== me?.id && <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="accent-ocean-600" checked={!!f.is_active} onChange={(e) => setF({ ...f, is_active: e.target.checked ? 1 : 0 })} /> Can sign in</label>}
          {f.role !== 'admin' && (
            <div className="rounded-xl bg-slate-50 p-3 dark:bg-slate-800/60">
              <p className="text-sm"><b className="text-lg">{perms.length}</b> <span className="text-slate-500">of {total} permissions on</span></p>
              <span className="mt-1.5 block h-2 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-700">
                <span className={cls('block h-full rounded-full transition-all', custom ? 'bg-amber-400' : 'bg-ocean-500')} style={{ width: `${Math.round((perms.length / Math.max(total, 1)) * 100)}%` }} />
              </span>
            </div>
          )}
        </div>

        <div className="min-w-0">
          {f.role === 'admin' ? (
            <div className="flex h-full min-h-[16rem] flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-slate-300 p-8 text-center dark:border-slate-700">
              <Crown className="h-10 w-10 text-rose-400" />
              <p className="font-bold">Admins can see and do everything</p>
              <p className="max-w-sm text-sm text-slate-500">Choose Manager or Cashier to pick exactly what this person may see and do.</p>
            </div>
          ) : (
            <>
              <p className="mb-2 text-sm font-bold">What {f.name || 'this person'} can see &amp; do</p>
              {isAdmin && (
                <div className="mb-3 flex flex-wrap gap-2">
                  <label className="flex h-9 min-w-[12rem] flex-1 items-center gap-2 rounded-xl border border-slate-200 px-3 focus-within:border-ocean-500 dark:border-slate-700">
                    <Search className="h-4 w-4 text-slate-400" />
                    <input className="min-w-0 flex-1 bg-transparent text-sm outline-none" placeholder="Search a permission… e.g. cost, return, barcode" value={q} onChange={(e) => setQ(e.target.value)} />
                  </label>
                  <button type="button" className="btn-secondary btn-sm" disabled={!custom} onClick={() => setPerms(def)}><RotateCcw className="h-3.5 w-3.5" /> Reset to {ROLE[f.role]}</button>
                  {users.some((u) => u.role !== 'admin' && u.id !== f.id) && (
                    <Select className="input-sm w-auto" value="" placeholder="Copy from…" onChange={(e) => copyFrom(e.target.value)} aria-label="Copy permissions from another user">
                      <option value="">Copy from…</option>
                      {users.filter((u) => u.role !== 'admin' && u.id !== f.id).map((u) => <option key={u.id} value={String(u.id)}>{u.name} · {ROLE[u.role]}</option>)}
                    </Select>
                  )}
                </div>
              )}
              <PermBuilder groups={meta.groups} perms={perms} setPerms={setPerms} roleDefault={def} q={q} readOnly={!isAdmin} />
              {!isAdmin && <p className="mt-2 text-xs text-slate-500">Only an admin can change these.</p>}
            </>
          )}
        </div>
      </div>
    </Modal>
  );
}

/** What every Manager / every Cashier may do (a person with their own list is not changed). */
function RolePerms({ meta, onSaved }) {
  const [cfg, setCfg] = useState(() => ({ manager: [...meta.roles.manager], cashier: [...meta.roles.cashier] }));
  const [busy, setBusy] = useState(false);
  const [q, setQ] = useState('');
  const dirty = !same(cfg.manager, meta.roles.manager) || !same(cfg.cashier, meta.roles.cashier);
  const toggle = (r, k) => setCfg({ ...cfg, [r]: cfg[r].includes(k) ? cfg[r].filter((x) => x !== k) : [...cfg[r], k] });
  const words = q.trim().toLowerCase();
  const groups = useMemo(() => meta.groups.map((g) => ({ ...g, items: g.items.filter((i) => !words || `${i.label} ${i.hint}`.toLowerCase().includes(words)) })).filter((g) => g.items.length), [meta, words]);
  const save = async () => {
    setBusy(true);
    try { await api.put('/permissions/roles', cfg); toast.success('Role permissions saved — they apply at each person’s next page load'); onSaved(); } catch (e) { toast.error(e.message); } finally { setBusy(false); }
  };
  return (
    <div className="card overflow-hidden">
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 p-4 dark:border-slate-800">
        <div className="min-w-0 flex-1">
          <p className="font-bold">Role permissions</p>
          <p className="text-xs text-slate-500">What every Manager and every Cashier can do. People with their own permissions keep them. Admins can always do everything.</p>
        </div>
        <label className="flex h-9 items-center gap-2 rounded-xl border border-slate-200 px-3 focus-within:border-ocean-500 dark:border-slate-700">
          <Search className="h-4 w-4 text-slate-400" /><input className="w-48 bg-transparent text-sm outline-none" placeholder="Search…" value={q} onChange={(e) => setQ(e.target.value)} />
        </label>
        <button type="button" className="btn-secondary btn-sm" onClick={() => setCfg({ manager: [...meta.defaults.manager], cashier: [...meta.defaults.cashier] })}><RotateCcw className="h-3.5 w-3.5" /> Defaults</button>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 text-xs text-slate-500 dark:bg-slate-800/60">
            <tr><th className="px-4 py-2.5 text-left font-semibold">Permission</th>
              {['manager', 'cashier'].map((r) => { const I = ROLE_INFO[r].icon; return <th key={r} className="w-32 px-3 py-2.5 text-center font-semibold"><span className="inline-flex items-center gap-1.5"><I className="h-3.5 w-3.5" />{ROLE[r]}</span><span className="block text-[10px] font-normal text-slate-400">{cfg[r].length} on</span></th>; })}
            </tr>
          </thead>
          <tbody>
            {groups.map((g) => (
              <FragmentRows key={g.id} g={g} cfg={cfg} toggle={toggle} />
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex items-center justify-between gap-2 border-t border-slate-100 p-4 dark:border-slate-800">
        <p className="text-xs text-slate-500">Cancelling an invoice always asks the security PIN, even with the permission. Backup, reset and the PIN stay with the admin.</p>
        <button type="button" className="btn-primary" disabled={!dirty || busy} onClick={save}>{busy ? <Spinner className="h-4 w-4 text-white" /> : <Check className="h-4 w-4" />} Save permissions</button>
      </div>
    </div>
  );
}

function FragmentRows({ g, cfg, toggle }) {
  const Icon = GROUP_ICON[g.id] || ShieldCheck;
  return (
    <>
      <tr className="bg-slate-50/60 dark:bg-slate-900/40"><td colSpan={3} className="px-4 py-2 text-xs font-bold uppercase tracking-wide text-slate-500"><span className="inline-flex items-center gap-1.5"><Icon className="h-3.5 w-3.5" />{g.title}</span></td></tr>
      {g.items.map((i) => (
        <tr key={i.key} className="border-t border-slate-100 dark:border-slate-800">
          <td className="px-4 py-2.5">
            <p className="flex flex-wrap items-center gap-1.5 font-medium">{i.label}{SENSITIVE.includes(i.key) && <span className="rounded bg-amber-100 px-1.5 py-px text-[10px] font-bold uppercase text-amber-700 dark:bg-amber-900/40 dark:text-amber-300">sensitive</span>}</p>
            {i.hint && <p className="text-[11px] text-slate-500">{i.hint}</p>}
          </td>
          {['manager', 'cashier'].map((r) => <td key={r} className="px-3 py-2.5 text-center"><span className="inline-flex"><Switch on={cfg[r].includes(i.key)} label={`${i.label} for ${ROLE[r]}`} onChange={() => toggle(r, i.key)} /></span></td>)}
        </tr>
      ))}
    </>
  );
}

