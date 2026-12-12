/**
 * What each user may see and do.
 * - admin: everything, always.
 * - manager / cashier: the role's list (Users → Role permissions; defaults below), unless the admin gave this
 *   person their own list (users.perms).
 * A permission added in a later version goes to the roles that have it by default, even for a shop that saved its
 * own role lists before (settings.role_perms keeps which permissions existed when it was saved).
 */
import { one } from '../config/db.js';
import * as settings from './settings.service.js';

export const PERM_GROUPS = [
  { id: 'sales', title: 'Sales', items: [
    ['pos', 'Point of Sale', 'Sell, hold bills, quotations, print receipts'],
    ['sales.view', 'Sales list & invoices', 'The Sales page with every invoice'],
    ['sales.return', 'Sales return & exchange'],
    ['sales.cancel', 'Cancel an invoice', 'Today’s invoices only — always asks the security PIN'],
    ['discount', 'Any discount, sell below cost', 'Without asking the PIN (above the cashier limit in Shop Setup)'],
    ['customers', 'Customers', 'List, add, edit, ledger'],
    ['collect', 'Collect due payments', 'Due Collection page'],
    ['online', 'Online orders', 'Facebook / phone orders, courier'],
    ['offers', 'Offers & discounts', 'Create and change offers'],
  ] },
  { id: 'stock', title: 'Products & stock', items: [
    ['products', 'Products', 'Add / edit products, Product Setup, Price Manager, import'],
    ['stock', 'Stock control', 'Stock count, damage / lost'],
    ['branches', 'Branch stock transfers'],
    ['barcode', 'Barcode labels'],
    ['cost', 'See cost price & profit', 'Buying prices, profit and stock value everywhere'],
  ] },
  { id: 'purchase', title: 'Purchase & suppliers', items: [
    ['purchase', 'Purchases, returns & orders'],
    ['suppliers', 'Suppliers & supplier payments'],
  ] },
  { id: 'money', title: 'Money & reports', items: [
    ['dashboard', 'Dashboard'],
    ['dayclose', 'Day closing (own shift)'],
    ['shifts.all', 'Everyone’s shifts & held bills', 'See and close other staff’s shifts, remove their held bills'],
    ['accounts', 'Cash, bank & MFS, accounting', 'Balances, transfers, day book, profit & loss, COD settlement'],
    ['expenses', 'Expenses'],
    ['reports', 'Reports', 'Profit, Report Hub, Smart Reports, dashboard money charts'],
    ['owner', 'Owner dashboard'],
  ] },
  { id: 'admin', title: 'Administration', items: [
    ['staff', 'Staff & salary', 'Employees, attendance, advances, salary'],
    ['activity', 'Activity log'],
    ['users', 'Users', 'Add staff logins (only an admin sets permissions)'],
    ['settings', 'Shop Setup', 'Shop info, loyalty, SMS (backup, reset and PIN stay with the admin)'],
  ] },
];
export const ALL_PERMS = PERM_GROUPS.flatMap((g) => g.items.map((i) => i[0]));
export const ROLES = ['manager', 'cashier'];

// The same as before permissions existed: managers ran everything but owner / users / settings; cashiers the till.
export const ROLE_DEFAULTS = {
  manager: ALL_PERMS.filter((k) => !['owner', 'users', 'settings'].includes(k)),
  cashier: ['pos', 'sales.view', 'sales.cancel', 'customers', 'collect', 'online', 'barcode', 'dashboard', 'dayclose'],
};

const clean = (list) => [...new Set((Array.isArray(list) ? list : []).filter((k) => ALL_PERMS.includes(k)))];

/** { manager: [...], cashier: [...] } as the shop set them. */
export async function rolePerms() {
  let saved = null;
  try { saved = JSON.parse((await settings.get('role_perms')) || 'null'); } catch { saved = null; }
  if (!saved) return { ...ROLE_DEFAULTS };
  const known = Array.isArray(saved.known) ? saved.known : ALL_PERMS;
  return Object.fromEntries(ROLES.map((r) => {
    const list = clean(saved[r] ?? ROLE_DEFAULTS[r]);
    return [r, [...list, ...ROLE_DEFAULTS[r].filter((k) => !known.includes(k) && !list.includes(k))]];
  }));
}

export async function saveRolePerms(body) {
  const out = Object.fromEntries(ROLES.map((r) => [r, clean(body?.[r])]));
  await settings.setMany({ role_perms: JSON.stringify({ ...out, known: ALL_PERMS }) });
  return out;
}

/** The permissions a user really has. */
export function effective(user, roles) {
  if (user.role === 'admin') return [...ALL_PERMS];
  if (Array.isArray(user.perms)) return clean(user.perms);
  return roles[user.role] || [];
}

export async function forUser(userId) {
  const u = await one('SELECT id, role, perms FROM users WHERE id = ?', [userId]);
  return u ? effective(u, await rolePerms()) : [];
}

export const labels = () => Object.fromEntries(PERM_GROUPS.flatMap((g) => g.items.map(([k, l]) => [k, l])));
