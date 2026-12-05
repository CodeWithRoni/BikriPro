/**
 * Per-request context (AsyncLocalStorage).
 *   tenant   — the shop being served on a multi-shop VPS: { key, pool, baseUrl, uploadDir }
 *              (none in single-shop mode: the default database is used)
 *   branchId — the working branch: new sales, purchases, stock moves … go here
 *   scope    — the branch that lists and reports show; null = all branches (admin view)
 * The db layer reads it to pick the shop's database and to fill the
 * @BRANCH / @SCOPE SQL tokens and the bikripro.branch_id transaction setting.
 */
import { AsyncLocalStorage } from 'node:async_hooks';

const als = new AsyncLocalStorage();
/** Run fn with ctx added to (not replacing) the current context. */
export const runWithContext = (ctx, fn) => als.run({ ...(als.getStore() || {}), ...ctx }, fn);
export const currentBranch = () => als.getStore()?.branchId ?? null;
export const currentScope = () => {
  const s = als.getStore();
  return s ? s.scope ?? null : null;
};
export const currentTenant = () => als.getStore()?.tenant ?? null;
/** Cache key for per-shop in-memory caches ('' in single-shop mode). */
export const tenantKey = () => als.getStore()?.tenant?.key ?? '';
