import bcrypt from 'bcryptjs';
import { query, one } from '../config/db.js';
import { signToken } from '../middleware/auth.js';
import { asyncHandler, requireFields, badRequest, notFound, HttpError } from '../utils/http.js';

const HttpErr403 = (m) => new HttpError(403, m);
import { logActivity } from '../utils/activity.js';
import * as perms from '../services/perms.service.js';

export const login = asyncHandler(async (req, res) => {
  requireFields(req.body, ['username', 'password']);
  const user = await one('SELECT * FROM users WHERE username = ?', [String(req.body.username).trim()]);
  if (!user || !(await bcrypt.compare(req.body.password, user.password_hash))) {
    throw new HttpError(401, 'Wrong username or password');
  }
  if (!user.is_active) throw new HttpError(403, 'This account is disabled');
  await query('UPDATE users SET last_login_at = bp_now() WHERE id = ?', [user.id]);
  req.user = user;
  await logActivity(req, 'auth', 'login', user.id);
  res.json({
    token: await signToken(user),
    user: { id: user.id, name: user.name, username: user.username, role: user.role, branch_id: user.branch_id, perms: await perms.forUser(user.id) },
  });
});

export const me = asyncHandler(async (req, res) => {
  const { perms: list, own_perms: own, ...u } = req.user;
  res.json({ user: { ...u, perms: list, own_perms: own } });
});

export const changePassword = asyncHandler(async (req, res) => {
  requireFields(req.body, ['current_password', 'new_password']);
  if (String(req.body.new_password).length < 6) throw badRequest('New password must be at least 6 characters');
  const user = await one('SELECT password_hash FROM users WHERE id = ?', [req.user.id]);
  if (!(await bcrypt.compare(req.body.current_password, user.password_hash))) throw badRequest('Current password is wrong');
  await query('UPDATE users SET password_hash = ? WHERE id = ?', [await bcrypt.hash(req.body.new_password, 10), req.user.id]);
  await logActivity(req, 'auth', 'change_password', req.user.id);
  res.json({ message: 'Password changed' });
});

// ---------- Users & permissions ----------
/** GET /permissions — the list of permissions (grouped) and what each role gets. */
export const permissions = asyncHandler(async (req, res) => {
  res.json({ groups: perms.PERM_GROUPS.map((g) => ({ id: g.id, title: g.title, items: g.items.map(([key, label, hint]) => ({ key, label, hint: hint || '' })) })),
    roles: await perms.rolePerms(), defaults: perms.ROLE_DEFAULTS });
});

/** PUT /permissions/roles { manager: [...], cashier: [...] } — admin only */
export const saveRolePerms = asyncHandler(async (req, res) => {
  const out = await perms.saveRolePerms(req.body);
  await logActivity(req, 'users', 'role_permissions', null, Object.fromEntries(Object.entries(out).map(([k, v]) => [k, v.length])));
  res.json(out);
});

const ROLES = ['admin', 'manager', 'cashier'];
/** A list of permissions for one person, or null = the same as their role. Only an admin may set it. */
function permsFrom(req, role, given) {
  if (role === 'admin' || given === null || given === undefined) return null;
  if (!Array.isArray(given)) throw badRequest('Permissions must be a list');
  return JSON.stringify(given.filter((k) => perms.ALL_PERMS.includes(k)));
}

export const listUsers = asyncHandler(async (req, res) => {
  const roles = await perms.rolePerms();
  const rows = await query(`SELECT u.id, u.name, u.username, u.phone, u.role, u.is_active, u.last_login_at, u.created_at, u.branch_id, u.perms,
      b.name AS branch_name FROM users u LEFT JOIN branches b ON b.id = u.branch_id ORDER BY u.id`);
  res.json(rows.map((u) => ({ ...u, own_perms: Array.isArray(u.perms), perms: perms.effective(u, roles) })));
});

export const createUser = asyncHandler(async (req, res) => {
  requireFields(req.body, ['name', 'username', 'password', 'role']);
  const { name, username, phone = null, password, role, branch_id: branchId = null } = req.body;
  if (!ROLES.includes(role)) throw badRequest('Invalid role');
  const admin = req.user.role === 'admin';
  if (!admin && role === 'admin') throw HttpErr403('Only an admin can make another admin');
  if (String(password).length < 6) throw badRequest('Password must be at least 6 characters');
  if (await one('SELECT 1 FROM users WHERE lower(username) = lower(?)', [String(username).trim()])) throw badRequest('This username is taken');
  const r = await query('INSERT INTO users (name, username, phone, password_hash, role, branch_id, perms) VALUES (?,?,?,?,?,?,?::jsonb)',
    [String(name).trim(), String(username).trim(), phone || null, await bcrypt.hash(password, 10), role, branchId || null, admin ? permsFrom(req, role, req.body.perms) : null]);
  await logActivity(req, 'users', 'create', r.insertId, { username, role });
  res.status(201).json({ id: r.insertId });
});

export const updateUser = asyncHandler(async (req, res) => {
  const id = Number(req.params.id);
  const u = await one('SELECT * FROM users WHERE id = ?', [id]);
  if (!u) throw notFound('User not found');
  const admin = req.user.role === 'admin';
  if (!admin && (u.role === 'admin' || req.body.role === 'admin')) throw HttpErr403('Only an admin can change an admin account');
  const { name = u.name, phone = u.phone, role = u.role, is_active = u.is_active, password, branch_id: branchId = u.branch_id } = req.body;
  if (!ROLES.includes(role)) throw badRequest('Invalid role');
  if (password && String(password).length < 6) throw badRequest('Password must be at least 6 characters');
  if (id === req.user.id && admin && (role !== 'admin' || !Number(is_active))) throw badRequest('You cannot demote or disable yourself');
  if (id === req.user.id && !admin && role !== u.role) throw badRequest('You cannot change your own role');
  // Only an admin decides what someone may do; others keep the person's permissions as they are
  const own = admin && Object.hasOwn(req.body, 'perms') ? permsFrom(req, role, req.body.perms) : (role === 'admin' ? null : u.perms === null ? null : JSON.stringify(u.perms));
  await query('UPDATE users SET name=?, phone=?, role=?, is_active=?, branch_id=?, perms=?::jsonb WHERE id=?',
    [name, phone || null, role, is_active ? 1 : 0, branchId || null, own, id]);
  if (password) {
    await query('UPDATE users SET password_hash=? WHERE id=?', [await bcrypt.hash(password, 10), id]);
  }
  await logActivity(req, 'users', 'update', id, { role, is_active, own_perms: own !== null });
  res.json({ message: 'User updated' });
});
