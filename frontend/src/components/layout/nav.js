import {
  ShoppingCart, LayoutDashboard, Receipt, Undo2, PackagePlus, PackageMinus, Users, Truck,
  HandCoins, Wallet, Landmark, ReceiptText, Coins, BadgePercent, ClipboardCheck, UsersRound, Lightbulb, Package, TrendingUp,
  FileBarChart, Settings, History, Barcode, Tags, Globe, BookOpen, Store, Crown, ShoppingBag, Boxes, Calculator, ChartColumn, ShieldCheck, KeyRound,
} from 'lucide-react';

/**
 * Side menu, grouped by kind of work.
 * - PINNED items always sit at the top (one tap away at the till).
 * - GROUPS fold open / shut; the group holding the current page opens by itself.
 * perm: the permission that shows the item (Users & Permissions); admins see everything.
 * A group the user can see no item of is hidden.
 */
export const PINNED = [
  { to: '/pos', label: 'Point of Sale (POS)', short: 'POS', icon: ShoppingCart, perm: 'pos' },
  { to: '/dashboard', label: 'Dashboard', icon: LayoutDashboard, perm: 'dashboard' },
  { to: '/owner', label: 'Owner Dashboard', short: 'Owner', icon: Crown, perm: 'owner' },
];

export const GROUPS = [
  {
    id: 'sales', label: 'Sales', icon: ShoppingBag,
    items: [
      { to: '/sales', label: 'Sales', icon: Receipt, perm: 'sales.view' },
      { to: '/online-orders', label: 'Online Orders', icon: Globe, perm: 'online' },
      { to: '/sales-return', label: 'Sales Return', icon: Undo2, perm: 'sales.return' },
      { to: '/customers', label: 'Customers', icon: Users, perm: 'customers' },
      { to: '/collection', label: 'Due Collection', icon: HandCoins, perm: 'collect' },
      { to: '/offers', label: 'Offers & Discounts', icon: BadgePercent, perm: 'offers' },
    ],
  },
  {
    id: 'purchase', label: 'Purchase', icon: PackagePlus,
    items: [
      { to: '/purchase', label: 'Purchase & Orders', icon: PackagePlus, perm: 'purchase' },
      { to: '/purchase-return', label: 'Purchase Return', icon: PackageMinus, perm: 'purchase' },
      { to: '/suppliers', label: 'Suppliers', icon: Truck, perm: 'suppliers' },
      { to: '/payment', label: 'Supplier Payment', icon: Wallet, perm: 'suppliers' },
    ],
  },
  {
    id: 'inventory', label: 'Inventory', icon: Boxes,
    items: [
      { to: '/products', label: 'Products', icon: Package, perm: 'products' },
      { to: '/stock-control', label: 'Stock Control', icon: ClipboardCheck, perm: 'stock' },
      { to: '/branches', label: 'Branches & Transfers', icon: Store, perm: 'branches' },
      { to: '/price-manager', label: 'Price Manager', icon: Tags, perm: 'products' },
      { to: '/barcode', label: 'Barcode Labels', icon: Barcode, perm: 'barcode' },
    ],
  },
  {
    id: 'finance', label: 'Finance', icon: Calculator,
    items: [
      { to: '/day-closing', label: 'Day Closing', icon: Coins, perm: 'dayclose' },
      { to: '/accounts', label: 'Cash, Bank & MFS', icon: Landmark, perm: 'accounts' },
      { to: '/expenses', label: 'Expenses', icon: ReceiptText, perm: 'expenses' },
      { to: '/accounting', label: 'Accounting', icon: BookOpen, perm: 'accounts' },
    ],
  },
  {
    id: 'reports', label: 'Reports', icon: ChartColumn,
    items: [
      { to: '/profit', label: 'Profit', icon: TrendingUp, perm: 'reports' },
      { to: '/reports', label: 'Report Hub', icon: FileBarChart, perm: 'reports' },
      { to: '/insights', label: 'Smart Reports', icon: Lightbulb, perm: 'reports' },
    ],
  },
  {
    id: 'admin', label: 'Administration', icon: ShieldCheck,
    items: [
      { to: '/staff', label: 'Staff', icon: UsersRound, perm: 'staff' },
      { to: '/users', label: 'Users & Permissions', icon: KeyRound, perm: 'users' },
      { to: '/activity', label: 'Activity Log', icon: History, perm: 'activity' },
      { to: '/settings', label: 'Shop Setup', icon: Settings, perm: 'settings' },
    ],
  },
];

/** Flat list of every page (routes, page titles). */
export const NAV = [...PINNED, ...GROUPS.flatMap((g) => g.items.map((i) => ({ ...i, group: g.id })))];

export const RANK = { cashier: 1, manager: 2, admin: 3 };
// Until the server sends this person's permissions (an older sign-in), the built-in role lists
const FALLBACK = {
  cashier: ['pos', 'sales.view', 'sales.cancel', 'customers', 'collect', 'online', 'barcode', 'dashboard', 'dayclose'],
  manager: ['pos', 'sales.view', 'sales.return', 'sales.cancel', 'discount', 'customers', 'collect', 'online', 'offers', 'products', 'stock', 'branches', 'barcode', 'cost',
    'purchase', 'suppliers', 'dashboard', 'dayclose', 'shifts.all', 'accounts', 'expenses', 'reports', 'staff', 'activity'],
};
/** can(user, 'purchase') — admins can do everything. */
export const can = (user, perm) => !!user && (user.role === 'admin' || (Array.isArray(user.perms) ? user.perms : FALLBACK[user.role] || []).includes(perm));
export const canSee = (user, item) => !item.perm || can(user, item.perm);

/** True when the path is this page or one of its sub-pages ("/sales" does not match "/sales-return"). */
export const isActivePath = (pathname, to) => pathname === to || pathname.startsWith(`${to}/`);
