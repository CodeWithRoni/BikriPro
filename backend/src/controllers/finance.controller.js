/**
 * Cash, Bank & MFS accounts · Supplier Payments · Customer Collections · Expenses
 */
import * as loyalty from '../services/loyalty.service.js';
import { query, one, transaction } from '../config/db.js';
import { addRange, orderBy, scopeFilter } from '../utils/filters.js';
import { asyncHandler, requireFields, badRequest, notFound, paging, money, today } from '../utils/http.js';
import { logActivity } from '../utils/activity.js';
import { nextNumber } from '../utils/numbering.js';
import { recordTxn } from '../services/accounts.service.js';
import { allocateFifo } from './parties.controller.js';

const BALANCE_SQL = `a.opening_balance
  + COALESCE((SELECT SUM(CASE WHEN t.direction='in' THEN t.amount ELSE -t.amount END) FROM account_transactions t WHERE t.account_id = a.id), 0)`;

// ---------- Accounts ----------
export const listAccounts = asyncHandler(async (req, res) => {
  const rows = await query(`SELECT a.*, ROUND(${BALANCE_SQL}, 2) AS balance FROM accounts a WHERE (@SCOPE IS NULL OR a.branch_id IS NULL OR a.branch_id = @SCOPE) ORDER BY a.is_active DESC, array_position(ARRAY['cash','mfs','bank','card'], a.type), lower(a.name), a.id`);
  const totals = rows.filter((r) => r.is_active).reduce((t, r) => { t[r.type] = money((t[r.type] || 0) + r.balance); t.all = money((t.all || 0) + r.balance); return t; }, {});
  res.json({ data: rows, totals });
});

export const createAccount = asyncHandler(async (req, res) => {
  requireFields(req.body, ['name', 'type']);
  const b = req.body;
  if (!['cash', 'bank', 'mfs', 'card'].includes(b.type)) throw badRequest('Invalid account type');
  const id = await transaction(async (conn) => {
    if (b.is_default) await conn.query('UPDATE accounts SET is_default = false WHERE type = ?', [b.type]);
    const r = await conn.q('INSERT INTO accounts (name, type, provider, account_no, branch, opening_balance, is_default, branch_id) VALUES (?,?,?,?,?,?,?,?)',
      [b.name, b.type, b.provider || null, b.account_no || null, b.branch || null, money(b.opening_balance), b.is_default ? 1 : 0, b.branch_id || null]);
    return r.insertId;
  });
  await logActivity(req, 'accounts', 'create', id, { name: b.name, type: b.type });
  res.status(201).json({ id });
});

export const updateAccount = asyncHandler(async (req, res) => {
  const a = await one('SELECT * FROM accounts WHERE id = ?', [req.params.id]);
  if (!a) throw notFound();
  const b = { ...a, ...req.body };
  await transaction(async (conn) => {
    if (req.body.is_default) await conn.query('UPDATE accounts SET is_default = false WHERE type = ?', [b.type]);
    await conn.query('UPDATE accounts SET name=?, provider=?, account_no=?, branch=?, opening_balance=?, is_default=?, is_active=?, branch_id=? WHERE id=?',
      [b.name, b.provider, b.account_no, b.branch, money(b.opening_balance), b.is_default ? 1 : 0, b.is_active ? 1 : 0, b.branch_id === undefined ? a.branch_id : (b.branch_id || null), a.id]);
  });
  await logActivity(req, 'accounts', 'update', a.id, req.body);
  res.json({ message: 'Saved' });
});

/** GET /accounts/:id/transactions?from=&to= — account statement with running balance */
export const accountStatement = asyncHandler(async (req, res) => {
  const a = await one('SELECT * FROM accounts WHERE id = ?', [req.params.id]);
  if (!a) throw notFound();
  const { from, to } = req.query;
  let opening = Number(a.opening_balance);
  if (from) {
    const [{ s }] = await query("SELECT COALESCE(SUM(CASE WHEN direction='in' THEN amount ELSE -amount END),0) AS s FROM account_transactions WHERE account_id = ? AND txn_date < ?", [a.id, from]);
    opening += Number(s);
  }
  const params = [a.id];
  let where = 'account_id = ?';
  if (from) { where += ' AND txn_date >= ?'; params.push(from); }
  if (to) { where += ' AND txn_date <= ?'; params.push(to); }
  const rows = await query(`SELECT t.*, u.name AS user_name FROM account_transactions t LEFT JOIN users u ON u.id = t.user_id WHERE ${where} ORDER BY txn_date, id`, params);
  let run = money(opening);
  const entries = rows.map((r) => { run = money(run + (r.direction === 'in' ? r.amount : -r.amount)); return { ...r, balance: run }; });
  res.json({ account: a, opening_balance: money(opening), entries, closing_balance: run });
});

/**
 * GET /accounts/report?type=cash|mfs|bank|card&account_id=&from=&to=  (no type = every account)
 * The full money report behind the cards on Cash, Bank & MFS: each account's opening, money in, money out and
 * closing for the period; totals; money in / out by kind (sales, due collections, supplier payments, expenses…);
 * day by day; and every entry with its document number, who it was with and a running balance.
 */
const KIND = {
  sale: 'Sales', sale_cancel: 'Cancelled sales', sale_return: 'Sales returns', collection: 'Due collections',
  purchase: 'Purchases', purchase_return: 'Purchase returns', supplier_payment: 'Supplier payments', expense: 'Expenses',
  transfer: 'Transfers', deposit: 'Deposits', withdraw: 'Withdrawals', opening: 'Opening', staff_advance: 'Staff advances',
};
export const accountsReport = asyncHandler(async (req, res) => {
  const { type, account_id: accId, from, to } = req.query;
  if (type && !['cash', 'mfs', 'bank', 'card'].includes(type)) throw badRequest('Unknown account type');
  const accs = await query(`SELECT a.id, a.name, a.type, a.provider, a.account_no, a.opening_balance, a.is_active FROM accounts a
    WHERE (@SCOPE IS NULL OR a.branch_id IS NULL OR a.branch_id = @SCOPE) AND (?::text IS NULL OR a.type = ?) AND (?::bigint IS NULL OR a.id = ?)
      AND (a.is_active OR EXISTS (SELECT 1 FROM account_transactions t WHERE t.account_id = a.id))
    ORDER BY array_position(ARRAY['cash','mfs','bank','card'], a.type), lower(a.name), a.id`, [type || null, type || null, accId || null, accId || null]);
  const ids = accs.map((a) => a.id);
  const empty = { from: from || null, to: to || null, type: type || null, accounts: [], totals: { opening: 0, in: 0, out: 0, closing: 0, count: 0 }, kinds: [], days: [], entries: [] };
  if (!ids.length) return res.json(empty);
  const idList = ids.join(',');
  const before = from ? await query(`SELECT account_id, SUM(CASE WHEN direction='in' THEN amount ELSE -amount END) AS s
    FROM account_transactions WHERE account_id IN (${idList}) AND txn_date < ? GROUP BY account_id`, [from]) : [];
  const params = [];
  let where = `t.account_id IN (${idList})`;
  if (from) { where += ' AND t.txn_date >= ?'; params.push(from); }
  if (to) { where += ' AND t.txn_date <= ?'; params.push(to); }
  const rows = await query(`SELECT t.id, t.account_id, t.direction, t.amount, t.ref_type, t.ref_id, t.note, to_char(t.txn_date, 'YYYY-MM-DD') AS txn_date, t.created_at,
      u.name AS user_name,
      CASE t.ref_type WHEN 'sale' THEN s.invoice_no WHEN 'sale_cancel' THEN s.invoice_no WHEN 'sale_return' THEN sr.return_no WHEN 'purchase' THEN p.invoice_no
        WHEN 'purchase_return' THEN pr.return_no WHEN 'collection' THEN cc.receipt_no WHEN 'supplier_payment' THEN sp.voucher_no END AS doc_no,
      COALESCE(c1.name, c2.name, c3.name, s1.name, s2.name, s3.name) AS party
    FROM account_transactions t
    LEFT JOIN users u ON u.id = t.user_id
    LEFT JOIN sales s ON t.ref_type IN ('sale', 'sale_cancel') AND s.id = t.ref_id LEFT JOIN customers c1 ON c1.id = s.customer_id
    LEFT JOIN sale_returns sr ON t.ref_type = 'sale_return' AND sr.id = t.ref_id LEFT JOIN customers c2 ON c2.id = sr.customer_id
    LEFT JOIN customer_collections cc ON t.ref_type = 'collection' AND cc.id = t.ref_id LEFT JOIN customers c3 ON c3.id = cc.customer_id
    LEFT JOIN purchases p ON t.ref_type = 'purchase' AND p.id = t.ref_id LEFT JOIN suppliers s1 ON s1.id = p.supplier_id
    LEFT JOIN purchase_returns pr ON t.ref_type = 'purchase_return' AND pr.id = t.ref_id LEFT JOIN suppliers s2 ON s2.id = pr.supplier_id
    LEFT JOIN supplier_payments sp ON t.ref_type = 'supplier_payment' AND sp.id = t.ref_id LEFT JOIN suppliers s3 ON s3.id = sp.supplier_id
    WHERE ${where} ORDER BY t.txn_date, t.id LIMIT 20001`, params);
  const byAcc = new Map(accs.map((a) => {
    const pre = Number(before.find((b) => Number(b.account_id) === Number(a.id))?.s || 0);
    const opening = money(Number(a.opening_balance) + pre);
    return [Number(a.id), { id: a.id, name: a.name, type: a.type, provider: a.provider, account_no: a.account_no, is_active: a.is_active, opening, in: 0, out: 0, count: 0 }];
  }));
  const kinds = {}; const days = {};
  const list = rows.slice(0, 20000);
  let run = money([...byAcc.values()].reduce((s, a) => s + a.opening, 0));
  const opening = run;
  const entries = list.map((r) => {
    const a = byAcc.get(Number(r.account_id)); const amt = Number(r.amount); const inn = r.direction === 'in';
    a[inn ? 'in' : 'out'] = money(a[inn ? 'in' : 'out'] + amt); a.count += 1;
    const k = (kinds[r.ref_type] ||= { kind: r.ref_type, label: KIND[r.ref_type] || r.ref_type, in: 0, out: 0, count: 0 });
    k[inn ? 'in' : 'out'] = money(k[inn ? 'in' : 'out'] + amt); k.count += 1;
    const d = (days[r.txn_date] ||= { date: r.txn_date, in: 0, out: 0, count: 0 });
    d[inn ? 'in' : 'out'] = money(d[inn ? 'in' : 'out'] + amt); d.count += 1;
    run = money(run + (inn ? amt : -amt));
    return { ...r, amount: amt, account_name: a.name, account_type: a.type, kind_label: KIND[r.ref_type] || r.ref_type, balance: run };
  });
  const accounts = [...byAcc.values()].map((a) => ({ ...a, closing: money(a.opening + a.in - a.out) }));
  const sum = (k) => money(accounts.reduce((s, a) => s + a[k], 0));
  res.json({
    from: from || null, to: to || null, type: type || null,
    accounts, totals: { opening, in: sum('in'), out: sum('out'), closing: sum('closing'), count: entries.length },
    kinds: Object.values(kinds).sort((x, y) => (y.in + y.out) - (x.in + x.out)),
    days: Object.values(days), entries, truncated: rows.length > 20000,
  });
});

/** POST /accounts/transfer { from_account_id, to_account_id, amount, note, date } e.g. cash → bKash */
export const transfer = asyncHandler(async (req, res) => {
  requireFields(req.body, ['from_account_id', 'to_account_id', 'amount']);
  const { from_account_id: fromId, to_account_id: toId, note = null } = req.body;
  const amount = money(req.body.amount);
  if (fromId === toId) throw badRequest('Choose two different accounts');
  if (amount <= 0) throw badRequest('Amount must be positive');
  const date = req.body.date || today();
  await transaction(async (conn) => {
    await recordTxn(conn, { accountId: fromId, direction: 'out', amount, refType: 'transfer', note: note || 'Transfer out', date, userId: req.user.id });
    await recordTxn(conn, { accountId: toId, direction: 'in', amount, refType: 'transfer', note: note || 'Transfer in', date, userId: req.user.id });
  });
  await logActivity(req, 'accounts', 'transfer', null, { fromId, toId, amount });
  res.status(201).json({ message: 'Transferred' });
});

/** POST /accounts/:id/entry { direction: in|out, amount, note } — owner deposit / withdrawal */
export const manualEntry = asyncHandler(async (req, res) => {
  requireFields(req.body, ['direction', 'amount']);
  const amount = money(req.body.amount);
  if (amount <= 0) throw badRequest('Amount must be positive');
  await transaction((conn) => recordTxn(conn, {
    accountId: req.params.id, direction: req.body.direction === 'out' ? 'out' : 'in', amount,
    refType: req.body.direction === 'out' ? 'withdraw' : 'deposit', note: req.body.note || null, date: req.body.date || today(), userId: req.user.id,
  }));
  await logActivity(req, 'accounts', req.body.direction === 'out' ? 'withdraw' : 'deposit', req.params.id, { amount });
  res.status(201).json({ message: 'Saved' });
});

// ---------- Supplier Payments (Payment menu) ----------
/** POST /payments { supplier_id, account_id, amount, payment_date?, purchase_id?, trx_ref?, note? } */
/** One payment to a supplier (its own voucher), paid off their oldest dues first. */
export async function supplierPaymentTx(conn, req, b) {
  const amount = money(b.amount);
  if (amount <= 0) throw badRequest('Amount must be positive');
  if (!b.account_id) throw badRequest('Choose the account the payment is made from');
  const date = b.payment_date || today();
  {
    const sup = await conn.one('SELECT id, name FROM suppliers WHERE id = ?', [b.supplier_id]);
    if (!sup) throw notFound('Supplier not found');
    const no = await nextNumber(conn, 'supplier_payment');
    const r = await conn.q('INSERT INTO supplier_payments (voucher_no, supplier_id, purchase_id, account_id, amount, payment_date, trx_ref, note, user_id) VALUES (?,?,?,?,?,?,?,?,?)',
      [no, sup.id, b.purchase_id || null, b.account_id, amount, date, b.trx_ref || null, b.note || null, req.user.id]);
    await recordTxn(conn, { accountId: b.account_id, direction: 'out', amount, refType: 'supplier_payment', refId: r.insertId, note: `${no} — ${sup.name}`, date, userId: req.user.id });
    const advance = await allocateFifo(conn, 'supplier', sup.id, amount, { invoiceId: b.purchase_id });
    return { id: r.insertId, voucher_no: no, advance, amount };
  }
}

export const createPayment = asyncHandler(async (req, res) => {
  requireFields(req.body, ['supplier_id', 'account_id', 'amount']);
  const result = await transaction((conn) => supplierPaymentTx(conn, req, req.body));
  await logActivity(req, 'payments', 'create', result.id, result);
  res.status(201).json(result);
});

/** Common filters for money lists (payments, collections, expenses): account, account type, amount range, text search. */
function moneyFilters(where, params, qs, searchCols) {
  scopeFilter(where, params, 'x.branch_id');
  if (qs.account_id) { where.push('x.account_id = ?'); params.push(qs.account_id); }
  if (qs.method) { where.push('a.type = ?'); params.push(qs.method); }
  addRange(where, params, qs, 'amount', 'x.amount');
  if (qs.q && searchCols?.length) {
    where.push(`(${searchCols.map((c) => `${c} ILIKE ?`).join(' OR ')})`);
    for (let i = 0; i < searchCols.length; i += 1) params.push(`%${qs.q}%`);
  }
}
const moneyOrder = (sort, dateCol) => orderBy(sort, {
  oldest: `${dateCol} ASC, x.id ASC`, amount_desc: 'x.amount DESC, x.id DESC', amount_asc: 'x.amount ASC, x.id DESC',
}, `${dateCol} DESC, x.id DESC`);

export const listPayments = asyncHandler(async (req, res) => {
  const { limit, offset, page } = paging(req.query);
  const where = ['1=1'];
  const params = [];
  if (req.query.from) { where.push('x.payment_date >= ?'); params.push(req.query.from); }
  if (req.query.to) { where.push('x.payment_date <= ?'); params.push(req.query.to); }
  if (req.query.supplier_id) { where.push('x.supplier_id = ?'); params.push(req.query.supplier_id); }
  moneyFilters(where, params, req.query, ['x.voucher_no', 's.name', 'x.trx_ref', 'x.note']);
  const base = `FROM supplier_payments x JOIN suppliers s ON s.id = x.supplier_id JOIN accounts a ON a.id = x.account_id
    LEFT JOIN purchases p ON p.id = x.purchase_id LEFT JOIN users u ON u.id = x.user_id WHERE ${where.join(' AND ')}`;
  const [sum] = await query(`SELECT COUNT(*) AS total, COALESCE(SUM(x.amount),0) AS amount ${base}`, params);
  sum.by_type = await query(`SELECT a.type, COALESCE(SUM(x.amount),0) AS amount ${base} GROUP BY a.type ORDER BY amount DESC`, params);
  const rows = await query(`SELECT x.*, s.name AS supplier_name, a.name AS account_name, a.type AS account_type, p.invoice_no, u.name AS user_name ${base} ORDER BY ${moneyOrder(req.query.sort, 'x.payment_date')} LIMIT ? OFFSET ?`, [...params, limit, offset]);
  res.json({ data: rows, summary: sum, total: sum.total, page, limit });
});

/** GET /payments/payables — suppliers we owe, biggest first */
export const payables = asyncHandler(async (req, res) => {
  res.json(await query(
    `SELECT s.id, s.name, s.company, s.phone, ROUND(b.balance,2) AS balance,
       (SELECT MAX(payment_date) FROM supplier_payments x WHERE x.supplier_id = s.id) AS last_payment
     FROM suppliers s JOIN v_supplier_balance b ON b.supplier_id = s.id WHERE s.is_active = true AND b.balance > 0 ORDER BY b.balance DESC`));
});

// ---------- Customer Collections (Collection menu) ----------
/**
 * POST /collections { customer_id, account_id, amount, collection_date?, sale_id?,
 *                     waive_amount?, next_payment_date?, trx_ref?, note? }
 * waive_amount books a "round_off" deduction on the customer ledger (e.g. forgive the last 20 Tk).
 */
/** One due collection from a customer (its own receipt), settling their oldest invoices first. */
export async function collectionTx(conn, req, b) {
  const amount = money(b.amount);
  const waive = money(b.waive_amount || 0);
  if (amount <= 0) throw badRequest('Amount must be positive');
  if (!b.account_id) throw badRequest('Choose the account the money goes to');
  const date = b.collection_date || today();
  {
    const cust = await conn.one('SELECT id, name FROM customers WHERE id = ?', [b.customer_id]);
    if (!cust) throw notFound('Customer not found');
    const no = await nextNumber(conn, 'collection');
    const r = await conn.q(
      'INSERT INTO customer_collections (receipt_no, customer_id, sale_id, account_id, amount, collection_date, next_payment_date, trx_ref, note, user_id) VALUES (?,?,?,?,?,?,?,?,?,?)',
      [no, cust.id, b.sale_id || null, b.account_id, amount, date, b.next_payment_date || null, b.trx_ref || null, b.note || null, req.user.id]);
    await recordTxn(conn, { accountId: b.account_id, direction: 'in', amount, refType: 'collection', refId: r.insertId, note: `${no} — ${cust.name}`, date, userId: req.user.id });
    await loyalty.earnOnCollection(conn, { customerId: cust.id, saleId: b.sale_id || null, amount, note: `Earned on ${no}` });
    if (waive > 0) {
      await conn.query(
        "INSERT INTO ledger_adjustments (party_type, party_id, effect, reason, amount, ref_type, ref_id, note, adj_date, user_id) VALUES ('customer', ?, 'deduction', 'round_off', ?, 'collection', ?, ?, ?, ?)",
        [cust.id, waive, r.insertId, `Waived on ${no}`, date, req.user.id]);
    }
    const advance = await allocateFifo(conn, 'customer', cust.id, money(amount + waive), {
      invoiceId: b.sale_id, nextPaymentDate: b.next_payment_date === undefined ? undefined : b.next_payment_date,
    });
    return { id: r.insertId, receipt_no: no, advance, amount, waive };
  }
}

export const createCollection = asyncHandler(async (req, res) => {
  requireFields(req.body, ['customer_id', 'account_id', 'amount']);
  const result = await transaction((conn) => collectionTx(conn, req, req.body));
  await logActivity(req, 'collections', 'create', result.id, result);
  res.status(201).json(result);
});

export const listCollections = asyncHandler(async (req, res) => {
  const { limit, offset, page } = paging(req.query);
  const where = ['1=1'];
  const params = [];
  if (req.query.from) { where.push('x.collection_date >= ?'); params.push(req.query.from); }
  if (req.query.to) { where.push('x.collection_date <= ?'); params.push(req.query.to); }
  if (req.query.customer_id) { where.push('x.customer_id = ?'); params.push(req.query.customer_id); }
  moneyFilters(where, params, req.query, ['x.receipt_no', 'c.name', 'c.phone', 'x.trx_ref', 'x.note']);
  const base = `FROM customer_collections x JOIN customers c ON c.id = x.customer_id JOIN accounts a ON a.id = x.account_id
    LEFT JOIN sales s ON s.id = x.sale_id LEFT JOIN users u ON u.id = x.user_id WHERE ${where.join(' AND ')}`;
  const [sum] = await query(`SELECT COUNT(*) AS total, COALESCE(SUM(x.amount),0) AS amount ${base}`, params);
  sum.by_type = await query(`SELECT a.type, COALESCE(SUM(x.amount),0) AS amount ${base} GROUP BY a.type ORDER BY amount DESC`, params);
  const rows = await query(`SELECT x.*, c.name AS customer_name, c.phone AS customer_phone, a.name AS account_name, a.type AS account_type, s.invoice_no, u.name AS user_name ${base} ORDER BY ${moneyOrder(req.query.sort, 'x.collection_date')} LIMIT ? OFFSET ?`, [...params, limit, offset]);
  res.json({ data: rows, summary: sum, total: sum.total, page, limit });
});

/** GET /collections/receivables?area=&overdue=1 — customers who owe us */
export const receivables = asyncHandler(async (req, res) => {
  const params = [];
  let extra = '';
  if (req.query.area) { extra += ' AND (c.area ILIKE ? OR c.address ILIKE ?)'; params.push(`%${req.query.area}%`, `%${req.query.area}%`); }
  const rows = await query(
    `SELECT c.id, c.name, c.phone, c.address, c.area, ROUND(b.balance,2) AS balance,
       (SELECT MIN(s.next_payment_date) FROM sales s WHERE s.customer_id = c.id AND s.due_amount > 0) AS next_payment_date,
       (SELECT MAX(x.collection_date) FROM customer_collections x WHERE x.customer_id = c.id) AS last_collection
     FROM customers c JOIN v_customer_balance b ON b.customer_id = c.id
     WHERE c.is_active = true AND b.balance > 0 ${extra} ORDER BY next_payment_date ASC NULLS LAST, balance DESC`, params);
  const t = today();
  const out = rows.map((r) => ({ ...r, overdue: !!r.next_payment_date && r.next_payment_date <= t }));
  res.json(req.query.overdue === '1' ? out.filter((r) => r.overdue) : out);
});

// ---------- Expenses ----------
export const listExpenseCategories = asyncHandler(async (req, res) => res.json(await query(
  `SELECT ec.*, (SELECT COUNT(*) FROM expenses e WHERE e.category_id = ec.id) AS expense_count,
     (SELECT COALESCE(SUM(e.amount),0) FROM expenses e WHERE e.category_id = ec.id) AS total_amount
   FROM expense_categories ec ORDER BY ec.name`)));
const dupeCat = (e) => { if (e?.code === '23505') throw badRequest('This expense category already exists'); throw e; };
export const createExpenseCategory = asyncHandler(async (req, res) => {
  requireFields(req.body, ['name']);
  const r = await query('INSERT INTO expense_categories (name) VALUES (?)', [req.body.name.trim()]).catch(dupeCat);
  await logActivity(req, 'expenses', 'create_category', r.insertId, req.body.name);
  res.status(201).json({ id: r.insertId, name: req.body.name.trim() });
});
export const updateExpenseCategory = asyncHandler(async (req, res) => {
  requireFields(req.body, ['name']);
  await query('UPDATE expense_categories SET name = ? WHERE id = ?', [req.body.name.trim(), req.params.id]).catch(dupeCat);
  await logActivity(req, 'expenses', 'update_category', req.params.id, req.body.name);
  res.json({ message: 'Updated' });
});
/** Deleting a category keeps its expenses; they show as "Other". */
export const deleteExpenseCategory = asyncHandler(async (req, res) => {
  await query('DELETE FROM expense_categories WHERE id = ?', [req.params.id]);
  await logActivity(req, 'expenses', 'delete_category', req.params.id);
  res.json({ message: 'Deleted' });
});

export const createExpense = asyncHandler(async (req, res) => {
  requireFields(req.body, ['account_id', 'amount']);
  const amount = money(req.body.amount);
  if (amount <= 0) throw badRequest('Amount must be positive');
  const date = req.body.expense_date || today();
  const id = await transaction(async (conn) => {
    const r = await conn.q('INSERT INTO expenses (category_id, account_id, amount, expense_date, note, user_id) VALUES (?,?,?,?,?,?)',
      [req.body.category_id || null, req.body.account_id, amount, date, req.body.note || null, req.user.id]);
    await recordTxn(conn, { accountId: req.body.account_id, direction: 'out', amount, refType: 'expense', refId: r.insertId, note: req.body.note || 'Expense', date, userId: req.user.id });
    return r.insertId;
  });
  await logActivity(req, 'expenses', 'create', id, { amount });
  res.status(201).json({ id });
});

export const listExpenses = asyncHandler(async (req, res) => {
  const { limit, offset, page } = paging(req.query);
  const qs = req.query;
  const where = ['1=1'];
  const params = [];
  if (qs.from) { where.push('x.expense_date >= ?'); params.push(qs.from); }
  if (qs.to) { where.push('x.expense_date <= ?'); params.push(qs.to); }
  if (qs.category_id === 'none') where.push('x.category_id IS NULL');
  else if (qs.category_id) { where.push('x.category_id = ?'); params.push(qs.category_id); }
  moneyFilters(where, params, qs, ['x.note', 'ec.name']);
  const base = `FROM expenses x LEFT JOIN expense_categories ec ON ec.id = x.category_id JOIN accounts a ON a.id = x.account_id LEFT JOIN users u ON u.id = x.user_id WHERE ${where.join(' AND ')}`;
  const [sum] = await query(`SELECT COUNT(*) AS total, COALESCE(SUM(x.amount),0) AS amount, COALESCE(MAX(x.amount),0) AS largest ${base}`, params);
  sum.by_category = await query(`SELECT x.category_id, COALESCE(ec.name, 'Other') AS category, COUNT(*) AS n, SUM(x.amount) AS amount ${base}
    GROUP BY x.category_id, ec.name ORDER BY amount DESC`, params);
  const rows = await query(`SELECT x.*, ec.name AS category, a.name AS account_name, a.type AS account_type, u.name AS user_name ${base}
    ORDER BY ${moneyOrder(qs.sort, 'x.expense_date')} LIMIT ? OFFSET ?`, [...params, limit, offset]);
  res.json({ data: rows, summary: sum, total: sum.total, page, limit });
});
