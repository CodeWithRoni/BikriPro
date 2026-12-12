import { useEffect, useRef, useState } from 'react';
import { Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useDispatch, useSelector } from 'react-redux';
import { Menu, Sun, Moon, Bell, Search, LogOut, KeyRound, ChevronDown, Cake, Store, AlertTriangle, AlertOctagon, Info, Sparkles } from 'lucide-react';
import toast from 'react-hot-toast';
import Sidebar from './Sidebar';
import CommandPalette, { openSearch, SEARCH_KEY } from './CommandPalette';
import { NAV, isActivePath } from './nav';
import { SubscriptionBanner } from '../Subscription';
import api, { getBranch, setBranch } from '../../api/client';
import Select from '../ui/Select';
import { toggleTheme, toggleSidebar, setMobileNav, loggedOut, settingsLoaded, userRefreshed } from '../../store';
import { cls, tk } from '../../utils/format';
import { Modal, Field } from '../ui';
import { NoteReminders } from '../notes/Notes';

/** POS top bar: pill and square-button styles (shared with the POS page toolbar). */
export const POS_PILL = 'inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[10px] border border-slate-200 bg-slate-50 px-3 text-[12.5px] font-semibold text-slate-700 dark:border-slate-700 dark:bg-slate-800/70 dark:text-slate-200';
export const POS_BTN = 'inline-flex h-9 min-w-9 shrink-0 items-center justify-center gap-[7px] whitespace-nowrap rounded-[10px] border border-slate-200 bg-white px-[11px] text-[12.5px] font-semibold text-slate-700 transition hover:border-ocean-300 hover:text-ocean-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200';

export default function AppLayout() {
  const dispatch = useDispatch();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const collapsed = useSelector((s) => s.ui.sidebarCollapsed);
  const [posSidebarCollapsed, setPosSidebarCollapsed] = useState(true);
  const theme = useSelector((s) => s.ui.theme);
  const user = useSelector((s) => s.auth.user);
  const [alerts, setAlerts] = useState({ due: [], birthdays: [], notes: [], count: 0 });
  const [branches, setBranches] = useState(null);
  const [menu, setMenu] = useState(false);
  const [bell, setBell] = useState(false);
  const [pwOpen, setPwOpen] = useState(false);
  const menuRef = useRef(null);

  const current = pathname.startsWith('/product-setup') ? { label: 'Product Setup' } : NAV.find((n) => isActivePath(pathname, n.to));

  useEffect(() => {
    api.get('/settings').then((r) => dispatch(settingsLoaded(r.data))).catch(() => {});
    api.get('/auth/me').then((r) => dispatch(userRefreshed(r.data.user))).catch(() => {});
  }, [dispatch]);

  // Due collection reminders in the top bar (refresh every 5 min)
  useEffect(() => {
    const load = () => {
      api.get('/dashboard').then((r) => setAlerts((a) => ({ ...a, due: r.data.due_reminders, birthdays: r.data.birthdays }))).catch(() => {});
      api.get('/notifications').then((r) => setAlerts((a) => ({ ...a, notes: r.data.data, count: r.data.count }))).catch(() => {});
    };
    load();
    const t = setInterval(load, 5 * 60 * 1000);
    return () => clearInterval(t);
  }, [pathname === '/dashboard']); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    api.get('/branches').then((r) => setBranches(r.data)).catch(() => {});
  }, []);

  useEffect(() => {
    const close = (e) => { if (menuRef.current && !menuRef.current.contains(e.target)) { setMenu(false); setBell(false); } };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, []);

  const logout = () => { dispatch(loggedOut()); navigate('/login'); };
  const alertCount = alerts.count + alerts.birthdays.length;
  const multiBranch = branches && branches.data.filter((b) => b.is_active).length > 1;
  const branchValue = branches ? (branches.scope ? String(branches.scope) : (user?.role === 'admin' && getBranch() === 'all' ? 'all' : String(branches.current || ''))) : '';
  const switchBranch = (v) => { setBranch(v); window.location.reload(); };
  const branchName = branches?.data.find((b) => Number(b.id) === Number(branches.current))?.name;
  const isPos = pathname.startsWith('/pos');
  const sidebarCollapsed = isPos ? posSidebarCollapsed : collapsed;
  const toggleNav = () => {
    if (isPos) setPosSidebarCollapsed((previous) => !previous);
    else dispatch(toggleSidebar());
  };

  const bellPanel = (
              <div className="absolute right-0 mt-2 w-80 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xl dark:border-slate-700 dark:bg-slate-900">
                <p className="border-b border-slate-100 px-4 py-3 text-sm font-bold dark:border-slate-800">Notifications</p>
                <div className="max-h-[26rem] overflow-y-auto">
                  {alerts.notes.length === 0 && alerts.due.length === 0 && alerts.birthdays.length === 0 && <p className="px-4 py-6 text-center text-sm text-slate-500">All caught up</p>}
                  {alerts.notes.map((n, i) => {
                    const I = { critical: AlertOctagon, warning: AlertTriangle, good: Sparkles, info: Info }[n.level];
                    const tone = { critical: 'text-rose-600', warning: 'text-amber-600', good: 'text-emerald-600', info: 'text-ocean-600' }[n.level];
                    return (
                      <button type="button" key={`${n.type}-${i}`} onClick={() => { setBell(false); if (n.link) navigate(n.link); }} className="flex w-full items-start gap-2.5 px-4 py-2.5 text-left text-sm hover:bg-slate-50 dark:hover:bg-slate-800">
                        <I className={cls('mt-0.5 h-4 w-4 shrink-0', tone)} />
                        <span className="min-w-0"><span className="block font-semibold">{n.title}</span>{n.text && <span className="text-xs text-slate-500">{n.text}</span>}</span>
                      </button>
                    );
                  })}
                  {alerts.due.length > 0 && <p className="border-t border-slate-100 px-4 pb-1 pt-2.5 text-xs font-bold uppercase tracking-wide text-slate-400 dark:border-slate-800">Due collection</p>}
                  {alerts.due.map((d) => (
                    <button type="button" key={d.customer_id} onClick={() => { setBell(false); navigate(`/collection?customer=${d.customer_id}`); }} className="flex w-full items-center justify-between gap-2 px-4 py-2.5 text-left text-sm hover:bg-slate-50 dark:hover:bg-slate-800">
                      <span className="min-w-0"><span className="block truncate font-semibold">{d.name}</span><span className="text-xs text-slate-500">{d.days_overdue > 0 ? `${d.days_overdue} day(s) overdue` : 'Due today'} · {d.phone}</span></span>
                      <span className="shrink-0 font-bold text-rose-600">{tk(d.due_amount)}</span>
                    </button>
                  ))}
                  {alerts.birthdays.map((b) => (
                    <div key={b.id} className="flex items-center gap-2 px-4 py-2.5 text-sm"><Cake className="h-4 w-4 text-pink-500" /> <b>{b.name}</b> has a birthday today</div>
                  ))}
                </div>
              </div>
  );
  const userMenu = (
              <div className="absolute right-0 mt-2 w-48 overflow-hidden rounded-2xl border border-slate-200 bg-white py-1 shadow-xl dark:border-slate-700 dark:bg-slate-900">
                <button type="button" onClick={() => { setMenu(false); setPwOpen(true); }} className="flex w-full items-center gap-2 px-4 py-2.5 text-sm hover:bg-slate-50 dark:hover:bg-slate-800"><KeyRound className="h-4 w-4" /> Change password</button>
                <button type="button" onClick={logout} className="flex w-full items-center gap-2 px-4 py-2.5 text-sm text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-900/20"><LogOut className="h-4 w-4" /> Log out</button>
              </div>
  );

  return (
    <div className="min-h-full">
      <Sidebar collapsed={sidebarCollapsed} onToggle={toggleNav} />
      <CommandPalette />
      <div className={cls('flex min-h-screen flex-col transition-all duration-300 ease-in-out', sidebarCollapsed ? 'lg:pl-[4.75rem]' : 'lg:pl-64')}>
        {/* Top bar */}
        {isPos ? (
          <header className="no-print sticky top-0 z-20 flex h-[60px] items-center gap-2.5 border-b border-slate-200/80 bg-white px-3 dark:border-slate-800 dark:bg-slate-900 sm:px-[18px]">
            <button type="button" className="rounded-lg p-2 text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800 lg:hidden" onClick={() => dispatch(setMobileNav(true))} aria-label="Open menu">
              <Menu className="h-5 w-5" />
            </button>
            <h2 className="hidden whitespace-nowrap text-base font-bold text-slate-900 dark:text-white sm:block">Point of Sale</h2>
            {multiBranch && user?.role === 'admin' ? (
              <div className="hidden w-44 md:block">
                <Select className="h-8 rounded-[10px] border border-slate-200 bg-slate-50 px-3 py-0 text-[12.5px] font-semibold text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200" aria-label="Branch" value={branchValue} onChange={(e) => switchBranch(e.target.value)}>
                  {branches.data.filter((b) => b.is_active).map((b) => <option key={b.id} value={String(b.id)} data-icon={Store}>{b.name}</option>)}
                  <option value="all" data-icon={Store}>All branches</option>
                </Select>
              </div>
            ) : branchName && <span className={cls(POS_PILL, 'hidden md:inline-flex')}><Store className="h-[15px] w-[15px]" /> {branchName}</span>}
            <div id="pos-toolbar" className="flex min-w-0 flex-1 items-center gap-2.5" />
            <div className="flex shrink-0 items-center gap-2.5" ref={menuRef}>
              <button type="button" onClick={openSearch} className={cls(POS_BTN, "hidden min-[1500px]:inline-flex")} aria-label="Search" title={`Search (${SEARCH_KEY})`}><Search className="h-[15px] w-[15px]" /></button>
              <button type="button" onClick={() => dispatch(toggleTheme())} className={cls(POS_BTN, 'hidden sm:inline-flex')} aria-label="Toggle theme" title={theme === 'dark' ? 'Light mode' : 'Dark mode'}>
                {theme === 'dark' ? <Sun className="h-[15px] w-[15px]" /> : <Moon className="h-[15px] w-[15px]" />}
              </button>
              <div className="relative">
                <button type="button" onClick={() => { setBell(!bell); setMenu(false); }} className={cls(POS_BTN, 'relative')} aria-label="Notifications">
                  <Bell className="h-[15px] w-[15px]" />
                  {alertCount > 0 && <span className="absolute -right-1.5 -top-1.5 flex h-[18px] min-w-[18px] items-center justify-center rounded-full border-2 border-white bg-rose-600 px-1 text-[10.5px] font-bold text-white dark:border-slate-900">{alertCount}</span>}
                </button>
                {bell && bellPanel}
              </div>
              <div className="relative">
                <button type="button" onClick={() => { setMenu(!menu); setBell(false); }} title={`${user?.name} (${user?.role})`} aria-label="Account menu"
                  className="flex h-[34px] w-[34px] items-center justify-center rounded-[10px] bg-ocean-600 text-sm font-bold text-white transition hover:brightness-110">
                  {user?.name?.[0]?.toUpperCase()}
                </button>
                {menu && userMenu}
              </div>
            </div>
          </header>
        ) : (
        <header className="no-print sticky top-0 z-20 flex h-16 items-center gap-3 border-b border-slate-200/80 bg-white/85 px-4 backdrop-blur-md dark:border-slate-800 dark:bg-slate-900/85 sm:px-6">
          <button type="button" className="rounded-lg p-2 text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800 lg:hidden" onClick={() => dispatch(setMobileNav(true))} aria-label="Open menu">
            <Menu className="h-5 w-5" />
          </button>
          <h2 className="truncate text-base font-bold text-slate-800 dark:text-white">{current?.label || 'BikriPro'}</h2>
          <button type="button" onClick={openSearch} className="ml-2 hidden h-10 min-w-0 max-w-xs flex-1 items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm text-slate-400 transition hover:border-ocean-300 dark:border-slate-700 dark:bg-slate-800/60 md:flex" aria-label="Search">
            <Search className="h-4 w-4 shrink-0" /><span className="flex-1 truncate text-left">Search…</span><kbd className="rounded-md border border-slate-200 bg-white px-1.5 text-[11px] font-semibold dark:border-slate-600 dark:bg-slate-900">{SEARCH_KEY}</kbd>
          </button>
          <div className="ml-auto flex items-center gap-1.5" ref={menuRef}>
            <button type="button" onClick={openSearch} className="rounded-xl p-2.5 text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800 md:hidden" aria-label="Search"><Search className="h-5 w-5" /></button>
            {multiBranch && (user?.role === 'admin' ? (
              <Select className="input h-10 w-40 py-1.5 text-sm sm:w-48" aria-label="Branch" value={branchValue} onChange={(e) => switchBranch(e.target.value)}>
                {branches.data.filter((b) => b.is_active).map((b) => <option key={b.id} value={String(b.id)} data-icon={Store}>{b.name}</option>)}
                <option value="all" data-icon={Store}>All branches</option>
              </Select>
            ) : branchName && <span className="hidden items-center gap-1.5 rounded-xl bg-slate-100 px-3 py-2 text-sm font-semibold text-slate-600 dark:bg-slate-800 dark:text-slate-300 sm:flex"><Store className="h-4 w-4" /> {branchName}</span>)}
            <div className="relative">
              <button type="button" onClick={() => { setBell(!bell); setMenu(false); }} className="relative rounded-xl p-2.5 text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800" aria-label="Notifications">
                <Bell className="h-5 w-5" />
                {alertCount > 0 && <span className="absolute right-1 top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-rose-500 px-1 text-[10px] font-bold text-white">{alertCount}</span>}
              </button>
              {bell && bellPanel}
            </div>
            <button type="button" onClick={() => dispatch(toggleTheme())} className="rounded-xl p-2.5 text-slate-600 transition hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800" aria-label="Toggle theme" title={theme === 'dark' ? 'Light mode' : 'Dark mode'}>
              {theme === 'dark' ? <Sun className="h-5 w-5" /> : <Moon className="h-5 w-5" />}
            </button>
            <div className="relative">
              <button type="button" onClick={() => { setMenu(!menu); setBell(false); }} className="flex items-center gap-2 rounded-xl py-1.5 pl-1.5 pr-2 hover:bg-slate-100 dark:hover:bg-slate-800">
                <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-ocean-600 text-sm font-bold text-white">{user?.name?.[0]?.toUpperCase()}</span>
                <span className="hidden text-left sm:block"><span className="block text-sm font-semibold leading-tight">{user?.name}</span><span className="block text-[11px] capitalize text-slate-500">{user?.role}</span></span>
                <ChevronDown className="h-4 w-4 text-slate-400" />
              </button>
              {menu && userMenu}
            </div>
          </div>
        </header>
        )}
        {!isPos && <SubscriptionBanner role={user?.role} />}
        <main className={cls('flex-1', isPos ? 'p-0' : 'p-4 sm:p-6')}>
          <Outlet />
        </main>
      </div>
      <ChangePassword open={pwOpen} onClose={() => setPwOpen(false)} />
      <NoteReminders />
    </div>
  );
}

function ChangePassword({ open, onClose }) {
  const [f, setF] = useState({ current_password: '', new_password: '' });
  const save = async () => {
    try { await api.post('/auth/change-password', f); toast.success('Password changed'); onClose(); setF({ current_password: '', new_password: '' }); } catch (e) { toast.error(e.message); }
  };
  return (
    <Modal open={open} onClose={onClose} title="Change password" size="sm" footer={<><button type="button" className="btn-secondary" onClick={onClose}>Cancel</button><button type="button" className="btn-primary" onClick={save}>Save</button></>}>
      <div className="space-y-3">
        <Field label="Current password"><input type="password" className="input" value={f.current_password} onChange={(e) => setF({ ...f, current_password: e.target.value })} /></Field>
        <Field label="New password" hint="At least 6 characters"><input type="password" className="input" value={f.new_password} onChange={(e) => setF({ ...f, new_password: e.target.value })} /></Field>
      </div>
    </Modal>
  );
}
