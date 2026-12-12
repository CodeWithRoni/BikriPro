import jwt from 'jsonwebtoken';
import env from '../config/env.js';
import { appSecret } from '../services/settings.service.js';
import { effective, rolePerms } from '../services/perms.service.js';

/**
 * JWT signing key: JWT_SECRET env var, else a random secret kept in the database.
 * On a multi-shop server always the shop's own secret, so a sign-in never works in another shop.
 */
const jwtSecret = async () => (!currentTenant() && env.jwtSecret) || appSecret('jwt_secret');
import { one } from '../config/db.js';
import { HttpError } from '../utils/http.js';
import { runWithContext, currentTenant, tenantKey } from '../utils/context.js';

const mainCache = new Map(); // shop → { id, at }
async function mainBranch() {
  const hit = mainCache.get(tenantKey());
  if (hit?.id && Date.now() - hit.at < 60000) return hit.id;
  const r = await one('SELECT bp_main_branch() AS id');
  mainCache.set(tenantKey(), { id: r?.id || null, at: Date.now() });
  return r?.id || null;
}

/**
 * Cashiers never see buying prices or profit: these keys are removed from every answer they get
 * (products, invoices, dashboard …), whatever the endpoint.
 */
const COST_KEYS = new Set(['purchase_price', 'cost_price', 'cost_total', 'unit_cost', 'cost', 'cogs', 'last_cost', 'avg_cost',
  'old_purchase_price', 'new_purchase_price', 'gross_profit', 'net_profit', 'profit', 'margin', 'margin_percent',
  'stock_value', 'returns_cost', 'ret_cost', 'below_cost']);
function stripCost(v) {
  if (Array.isArray(v)) return v.map(stripCost);
  if (v && typeof v === 'object' && Object.getPrototypeOf(v) === Object.prototype) {
    const out = {};
    for (const [k, x] of Object.entries(v)) if (!COST_KEYS.has(k)) out[k] = stripCost(x);
    return out;
  }
  return v;
}

/** Verify Bearer JWT and attach req.user = { id, name, username, role }. */
async function authenticate(req, res, next) {
  try {
    const header = req.headers.authorization || '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : null;
    if (!token) throw new HttpError(401, 'Authentication required');
    let payload;
    try {
      payload = jwt.verify(token, await jwtSecret());
    } catch {
      throw new HttpError(401, 'Session expired, please log in again');
    }
    const user = await one('SELECT id, name, username, role, is_active, branch_id, perms FROM users WHERE id = ?', [payload.sub]);
    if (!user || !user.is_active) throw new HttpError(401, 'Account disabled');
    user.own_perms = Array.isArray(user.perms);
    user.perms = effective(user, await rolePerms());
    req.user = user;
    req.can = (k) => user.role === 'admin' || user.perms.includes(k);
    if (!req.can('cost')) {
      const send = res.json.bind(res);
      res.json = (body) => send(stripCost(body));
    }
    // Branch: staff work in their own branch; an admin may switch (X-Branch-Id: <id> | all)
    const own = user.branch_id || (await mainBranch());
    let branchId = own;
    let scope = own;
    const wanted = String(req.headers['x-branch-id'] || '');
    if (user.role === 'admin' && wanted) {
      if (wanted === 'all') scope = null;
      else if (await one('SELECT id FROM branches WHERE id = ? AND is_active', [wanted])) { branchId = Number(wanted); scope = branchId; }
    }
    req.branchId = branchId;
    req.branchScope = scope;
    runWithContext({ branchId, scope }, () => next());
  } catch (err) {
    next(err);
  }
}

/** Permission guard: the user needs at least one of these permissions (admins always pass). */
const need = (...keys) => (req, res, next) => {
  if (!req.user) return next(new HttpError(401, 'Authentication required'));
  if (req.user.role === 'admin' || keys.some((k) => req.user.perms?.includes(k))) return next();
  return next(new HttpError(403, 'You do not have permission for this. Ask the admin (Users → permissions).'));
};

/**
 * Role guard. Roles are hierarchical: admin > manager > cashier.
 * authorize('manager') lets managers and admins through.
 */
const RANK = { cashier: 1, manager: 2, admin: 3 };
const authorize = (minRole) => (req, res, next) => {
  if (!req.user || RANK[req.user.role] < RANK[minRole]) {
    return next(new HttpError(403, `This action needs ${minRole} access`));
  }
  next();
};

async function signToken(user) {
  return jwt.sign({ sub: user.id, role: user.role }, await jwtSecret(), { expiresIn: env.jwtExpiresIn });
}

export { authenticate, authorize, need, signToken, RANK };
