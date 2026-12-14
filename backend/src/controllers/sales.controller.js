import { allocateReturnValues } from '../utils/accounting.js';
import crypto from 'node:crypto';
import { query, one, transaction } from '../config/db.js';
import { addRange, orderBy, scopeFilter } from '../utils/filters.js';
import { asyncHandler, requireFields, badRequest, notFound, forbidden, paging, money, today } from '../utils/http.js';
import { logActivity } from '../utils/activity.js';
import { nextNumber } from '../utils/numbering.js';
import { itemInfo, unitCost, saleOut, saleBack } from '../services/items.service.js';
import { recordTxn, methodFor } from '../services/accounts.service.js';
import * as loyalty from '../services/loyalty.service.js';
import * as settings from '../services/settings.service.js';
import { sendSaleSms, sendSms, sendOwnerSms, render, receiptLink } from '../services/sms.service.js';
import { activeOffers, computeOffers } from '../utils/offers.js';
import { HttpError } from '../utils/http.js';
import { collectionTx } from './finance.controller.js';

/**
 * POST /sales — complete a POS invoice.
 * body: {
 *   customer_id?, items: [{ variant_id, qty, unit_price?, discount? }],
 *   invoice_discount?, round_off?, points_redeem?,
 *   payments: [{ account_id, amount, trx_ref? }],
 *   next_payment_date?  (required when paid < grand total),
 *   note?, send_sms? (default true), hold_id? (removes the held cart)
 * }
 */
const newToken = () => crypto.randomBytes(12).toString('base64url');

/**
 * Write one sale inside an open transaction. `exchange` = { credit, returnId } when the sale
 * is the "new items" half of an exchange: the returned goods' value pays for it first.
 */
async function createSaleTx(conn, req, b, { exchange = null, online = false } = {}) {
  if (!Array.isArray(b.items) || !b.items.length) throw badRequest('Cart is empty');
  const cfg = await loyalty.getConfig();
  const s = await settings.getAll();
  const vatPercent = Number(s.vat_percent) || 0;
  // "Open a shift before selling" (Shop Setup) — checked here too, not only on the screen
  if (!online && s.shift_required === '1') {
    const open = await conn.one("SELECT id FROM cash_sessions WHERE user_id = ? AND branch_id = @BRANCH AND status = 'open' LIMIT 1 FOR UPDATE", [req.user.id]);
    if (!open) throw badRequest('Open your shift first (Day Closing)');
  }
  {
    // ---- customer ----
    let customer = null;
    if (b.customer_id) {
      customer = await conn.one('SELECT * FROM customers WHERE id = ? AND is_active = true FOR UPDATE', [b.customer_id]);
      if (!customer) throw badRequest('Customer not found');
    }

    // ---- items ----
    const lines = [];
    for (const it of b.items) {
      const qty = Number(it.qty);
      if (!(qty > 0)) throw badRequest('Quantity must be greater than 0');
      const v = await conn.one(
        `SELECT v.*, p.name AS product_name FROM product_variants v JOIN products p ON p.id = v.product_id WHERE v.id = ?`,
        [it.variant_id]);
      if (!v) throw badRequest(`Product variant #${it.variant_id} not found`);
      const hasCustomPrice = it.unit_price !== undefined && it.unit_price !== null && it.unit_price !== '';
      if (!hasCustomPrice && v.retail_price === null) {
        throw badRequest(`${v.product_name} has no selling price. Set it in Price Manager.`);
      }
      const unitPrice = money(hasCustomPrice ? it.unit_price : v.retail_price);
      if (unitPrice < 0) throw badRequest('Price cannot be negative');
      const discount = money(it.discount || 0);
      const lineTotal = money(qty * unitPrice - discount);
      if (lineTotal < 0) throw badRequest(`Discount on ${v.product_name} is larger than its price`);
      const offerDiscount = it.offer_id ? Math.min(money(it.offer_discount || 0), discount) : 0;
      const info = await itemInfo(conn, v.id);
      v.purchase_price = unitCost(info); // a bundle costs what its parts cost
      lines.push({ v, info, qty, unitPrice, discount, lineTotal, offerId: offerDiscount > 0 ? it.offer_id : null, offerDiscount, label: [v.size, v.color].filter(Boolean).join(' / ') || null, serials: it.serials });
    }
    // ---- offers: the POS works them out; the server checks it claims no more than the running offers give ----
    let billOfferDiscount = b.bill_offer_id ? Math.min(money(b.bill_offer_discount || 0), money(b.invoice_discount || 0)) : 0;
    if (!online && (lines.some((l) => l.offerDiscount > 0) || billOfferDiscount > 0)) {
      const running = await activeOffers(conn);
      const meta = await conn.q('SELECT v.id, p.id AS product_id, p.category_id, p.brand_id FROM product_variants v JOIN products p ON p.id = v.product_id WHERE v.id IN (?)', [lines.map((l) => l.v.id)]);
      const byId = Object.fromEntries(meta.map((m) => [Number(m.id), m]));
      const cartItems = lines.map((l) => ({ ...byId[Number(l.v.id)], variant_id: Number(l.v.id), qty: l.qty, unit_price: l.unitPrice, discount: money(l.discount - l.offerDiscount) }));
      const expected = computeOffers(cartItems, running, { manualInvoiceDiscount: money(money(b.invoice_discount || 0) - billOfferDiscount) });
      for (const l of lines) {
        if (!l.offerDiscount) continue;
        const ok = expected.lines[Number(l.v.id)];
        if (!ok || Number(ok.offer_id) !== Number(l.offerId) || l.offerDiscount > ok.amount + 0.01) {
          throw badRequest(`The offer on ${l.v.product_name} has changed or ended. Refresh the POS and try again.`);
        }
      }
      if (billOfferDiscount > 0 && (!expected.bill || Number(expected.bill.offer_id) !== Number(b.bill_offer_id) || billOfferDiscount > expected.bill.amount + 0.01)) {
        throw badRequest('The bill offer has changed or ended. Refresh the POS and try again.');
      }
    }
    const subtotal = money(lines.reduce((t, l) => t + l.qty * l.unitPrice, 0));
    const itemDiscount = money(lines.reduce((t, l) => t + l.discount, 0));
    const invoiceDiscount = money(b.invoice_discount || 0);
    const taxable = money(subtotal - itemDiscount - invoiceDiscount);
    if (taxable < 0) throw badRequest('Discount is larger than the bill');
    const vat = money(taxable * vatPercent / 100);
    const roundOff = money(b.round_off || 0);

    // ---- loyalty redemption ----
    let pointsRedeemed = 0;
    let pointsValue = 0;
    if (Number(b.points_redeem) > 0) {
      if (!customer) throw badRequest('Select a customer to redeem points');
      if (!cfg.enabled) throw badRequest('Loyalty program is disabled');
      pointsRedeemed = Math.floor(Number(b.points_redeem));
      if (pointsRedeemed > Number(customer.loyalty_points)) throw badRequest(`Customer only has ${customer.loyalty_points} points`);
      if (pointsRedeemed < cfg.minRedeem) throw badRequest(`Minimum ${cfg.minRedeem} points needed to redeem`);
      pointsValue = loyalty.valueOf(pointsRedeemed, cfg);
    }

    // ---- cashier limits: discount above the shop's limit, or selling below cost, needs the security PIN ----
    if (!online && !req.can('discount')) {
      const needs = [];
      const limit = s.cashier_max_discount === '' || s.cashier_max_discount === null || s.cashier_max_discount === undefined ? null : Number(s.cashier_max_discount);
      const wholesale = b.price_mode === 'wholesale';
      const base = (l) => {
        const listPrice = wholesale && l.v.wholesale_price !== null ? Number(l.v.wholesale_price) : l.v.retail_price !== null ? Number(l.v.retail_price) : l.unitPrice;
        return Math.max(listPrice, 0);
      };
      const baseTotal = lines.reduce((t, l) => t + base(l) * l.qty, 0);
      const manual = lines.reduce((t, l) => t + Math.max(base(l) - l.unitPrice, 0) * l.qty + (l.discount - l.offerDiscount), 0)
        + (invoiceDiscount - billOfferDiscount) + Math.max(roundOff, 0);
      if (limit !== null && !Number.isNaN(limit) && baseTotal > 0 && (manual / baseTotal) * 100 > limit + 0.01) {
        needs.push(`discount ${money((manual / baseTotal) * 100)}% is above the cashier limit of ${limit}%`);
      }
      const shareBase = lines.reduce((t, l) => t + l.lineTotal, 0) || 1;
      for (const l of lines) {
        const net = (l.lineTotal - (invoiceDiscount * l.lineTotal) / shareBase) / l.qty;
        if (Number(l.v.purchase_price) > 0 && net < Number(l.v.purchase_price) - 0.005) needs.push(`${l.v.product_name} would sell below its cost`);
      }
      if (needs.length) {
        if (!b.approval_pin) throw new HttpError(403, `Manager approval needed: ${needs.join('; ')}.`, { approval_required: true, reasons: needs });
        await settings.verifyPin(b.approval_pin);
        b.approved = needs;
      }
    }

    const delivery = money(b.delivery_charge || 0); // online orders: delivery charged to the customer
    if (delivery < 0) throw badRequest('Delivery charge cannot be negative');
    const grandTotal = money(taxable + vat - roundOff - pointsValue + delivery);
    if (grandTotal < 0) throw badRequest('Grand total cannot be negative');

    // ---- payments ----
    const payments = (b.payments || []).filter((p) => Number(p.amount) > 0);
    const accounts = {};
    for (const p of payments) {
      const acc = await conn.one('SELECT id, type, name FROM accounts WHERE id = ? AND is_active = true', [p.account_id]);
      if (!acc) throw badRequest('Invalid payment account');
      accounts[p.account_id] = acc;
    }
    const tendered = money(payments.reduce((t, p) => t + Number(p.amount), 0));
    const credit = exchange ? Math.min(money(exchange.credit), grandTotal) : 0; // returned goods pay first
    const payable = money(grandTotal - credit);
    const cashPaid = Math.min(tendered, payable);
    const paid = money(credit + cashPaid);
    const change = money(tendered - cashPaid);
    const due = money(grandTotal - paid);
    if (change > 0) {
      const cashPay = [...payments].reverse().find((p) => accounts[p.account_id].type === 'cash');
      if (!cashPay || Number(cashPay.amount) < change) throw badRequest('Change can only be returned from a cash payment');
    }
    if (due > 0) {
      if (!customer || customer.is_walk_in) throw badRequest('Credit (due) sale needs a registered customer');
      if (!b.next_payment_date) throw badRequest('Select the next payment date for the due amount');
      // credit limit set by the owner: only the admin may go past it
      if (!online && customer.credit_limit !== null && customer.credit_limit !== undefined && req.user?.role !== 'admin') {
        const limit = money(customer.credit_limit);
        const bal = await conn.one('SELECT COALESCE(balance, 0) AS balance FROM v_customer_balance WHERE customer_id = ?', [customer.id]);
        const owes = money(Math.max(Number(bal?.balance || 0), 0));
        if (money(owes + due) > limit + 0.001) {
          const room = money(Math.max(limit - owes, 0));
          throw badRequest(room > 0
            ? `Credit limit ${limit} Tk: ${customer.name} already owes ${owes} Tk, so this bill can leave at most ${room} Tk due (now ${due} Tk). Take more payment, or ask the owner.`
            : `Credit limit ${limit} Tk reached: ${customer.name} already owes ${owes} Tk. Take full payment, or ask the owner.`);
        }
      }
    }

    // ---- write invoice ----
    const invoiceNo = await nextNumber(conn, 'sale');
    const costTotal = money(lines.reduce((t, l) => t + l.qty * Number(l.v.purchase_price), 0));
    const offerDiscount = money(lines.reduce((t, l) => t + l.offerDiscount, 0) + billOfferDiscount);
    const r = await conn.q(
      `INSERT INTO sales (invoice_no, customer_id, user_id, subtotal, item_discount, invoice_discount, vat_amount, round_off,
        points_redeemed, points_value, grand_total, paid_amount, change_amount, due_amount, next_payment_date, cost_total, note,
        bill_offer_id, offer_discount, exchange_credit, exchange_return_id, public_token, salesperson_id, delivery_charge, client_ref)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [invoiceNo, customer?.id || null, req.user.id, subtotal, itemDiscount, invoiceDiscount, vat, roundOff,
        pointsRedeemed, pointsValue, grandTotal, paid, change, due, due > 0 ? b.next_payment_date : null, costTotal, b.note || null,
        billOfferDiscount > 0 ? b.bill_offer_id : null, offerDiscount, credit, exchange?.returnId || null, newToken(), b.salesperson_id || null, delivery,
        b.client_ref ? String(b.client_ref).slice(0, 64) : null]
    );
    const saleId = r.insertId;

    for (const l of lines) {
      const si = await conn.q(
        `INSERT INTO sale_items (sale_id, variant_id, product_name, variant_label, qty, unit_price, cost_price, discount, line_total, offer_id, offer_discount)
         VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
        [saleId, l.v.id, l.v.product_name, l.label, l.qty, l.unitPrice, l.v.purchase_price, l.discount, l.lineTotal, l.offerId, l.offerDiscount]);
      await saleOut(conn, { info: l.info, qty: l.qty, serials: l.serials, saleId, saleItemId: si.insertId });
    }

    // Money in: subtract change from the last cash payment
    let changeLeft = change;
    for (const p of [...payments].reverse()) {
      let amt = money(p.amount);
      if (changeLeft > 0 && accounts[p.account_id].type === 'cash') {
        const take = Math.min(changeLeft, amt);
        amt = money(amt - take);
        changeLeft = money(changeLeft - take);
      }
      if (amt <= 0) continue;
      await conn.query('INSERT INTO sale_payments (sale_id, account_id, method, amount, trx_ref) VALUES (?,?,?,?,?)',
        [saleId, p.account_id, methodFor(accounts[p.account_id].type), amt, p.trx_ref || null]);
      await recordTxn(conn, { accountId: p.account_id, direction: 'in', amount: amt, refType: 'sale', refId: saleId, note: invoiceNo, date: today(), userId: req.user.id });
    }

    // ---- loyalty & customer totals ----
    let pointsEarned = 0;
    if (customer && !customer.is_walk_in) {
      if (pointsRedeemed) await loyalty.applyPoints(conn, { customerId: customer.id, saleId, type: 'redeem', points: -pointsRedeemed, note: `Redeemed on ${invoiceNo}` });
      // Points only for what is paid now (cash, card, MFS, exchange credit); a due earns its points when it is collected
      pointsEarned = loyalty.pointsFor(Math.min(paid, grandTotal), cfg);
      if (pointsEarned) await loyalty.applyPoints(conn, { customerId: customer.id, saleId, type: 'earn', points: pointsEarned, note: `Earned on ${invoiceNo}` });
      await conn.query('UPDATE sales SET points_earned = ? WHERE id = ?', [pointsEarned, saleId]);
      await conn.query('UPDATE customers SET total_purchase = total_purchase + ? WHERE id = ?', [grandTotal, customer.id]);
    }

    if (b.hold_id) await conn.query("DELETE FROM held_invoices WHERE id = ? AND kind = 'hold'", [b.hold_id]);
    if (b.quote_id) await conn.query("UPDATE held_invoices SET converted_sale_id = ? WHERE id = ? AND kind = 'quotation'", [saleId, b.quote_id]);
    return { saleId, invoiceNo, grandTotal, due, credit };
  }
}

export { createSaleTx, returnTx, loadSale };

/** A checkout the POS already sent (same client_ref): its invoice, or null. */
async function alreadySaved(b) {
  if (!b.client_ref) return null;
  const row = await one('SELECT id FROM sales WHERE client_ref = ?', [String(b.client_ref).slice(0, 64)]);
  return row ? loadSale(row.id) : null;
}
/** Run a checkout once: a retry with the same client_ref (or one racing it) gets the first invoice back. */
async function once(b, fn) {
  const first = await alreadySaved(b);
  if (first) return { duplicate: first };
  try {
    return await fn();
  } catch (e) {
    if (e.code === '23505' && /client_ref/.test(e.constraint || e.detail || '')) {
      const dup = await alreadySaved(b);
      if (dup) return { duplicate: dup };
    }
    throw e;
  }
}

export const create = asyncHandler(async (req, res) => {
  const b = req.body;
  // { old_due: { amount, account_id } } — part of what the customer already owed, taken at the till. Its own due
  // collection (receipt), made before this bill, so it settles only older invoices and stays if this bill is cancelled.
  const old = b.old_due && Number(b.old_due.amount) > 0 ? b.old_due : null;
  const result = await once(b, () => transaction(async (conn) => {
    let oldDue = null;
    if (old) {
      if (!req.can('collect')) throw forbidden('Collecting old dues needs the “Collect due payments” permission');
      const cust = b.customer_id ? await conn.one('SELECT id, is_walk_in FROM customers WHERE id = ?', [b.customer_id]) : null;
      if (!cust || cust.is_walk_in) throw badRequest('Choose the customer to take their previous due');
      const bal = await conn.one('SELECT COALESCE(balance, 0) AS balance FROM v_customer_balance WHERE customer_id = ?', [cust.id]);
      if (money(old.amount) > money(bal?.balance || 0)) throw badRequest(`The previous due is only ${money(bal?.balance || 0)} Tk`);
      oldDue = await collectionTx(conn, req, { customer_id: cust.id, account_id: old.account_id, amount: old.amount, note: 'Previous due — taken at the POS' });
    }
    const r = await createSaleTx(conn, req, b);
    return { ...r, oldDue };
  }));
  if (result.duplicate) return res.status(200).json(result.duplicate);
  await logActivity(req, 'sales', 'create', result.saleId, { invoice: result.invoiceNo, ...(b.approved ? { approved: b.approved } : {}) });
  if (result.oldDue) await logActivity(req, 'collections', 'create', result.oldDue.id, result.oldDue);
  const sale = await loadSale(result.saleId);
  if (result.oldDue) sale.old_due_collection = result.oldDue;

  // SMS after commit — a slow gateway must never block or roll back the sale
  if (b.send_sms !== false && sale.customer) {
    sendSaleSms(sale, sale.customer).catch((e) => console.error('[sms]', e.message));
  }
  bigSaleAlert(sale).catch((e) => console.error('[sms]', e.message));
  res.status(201).json(sale);
});

/** Owner SMS when a bill crosses the big-sale amount. */
async function bigSaleAlert(sale) {
  const st = await settings.getAll();
  const limit = Number(st.big_sale_amount) || 0;
  if (!limit || st.big_sale_sms !== '1' || !st.owner_phone || Number(sale.grand_total) < limit) return;
  const who = sale.customer?.name ? ` to ${sale.customer.name}` : '';
  await sendOwnerSms({ numbers: st.owner_phone,
    message: `${st.shop_name}: big sale ${sale.invoice_no}${who} — ${Math.round(Number(sale.grand_total))} Tk (paid ${Math.round(Number(sale.paid_amount))}).` });
}

async function loadSale(id) {
  const sale = await one(
    `SELECT s.*, u.name AS cashier, e.name AS salesperson, cu.name AS cancelled_by_name FROM sales s LEFT JOIN users u ON u.id = s.user_id
     LEFT JOIN employees e ON e.id = s.salesperson_id LEFT JOIN users cu ON cu.id = s.cancelled_by WHERE s.id = ?`, [id]);
  if (!sale) return null;
  sale.items = await query(`SELECT si.*, (SELECT COALESCE(SUM(line_total),0) FROM sale_return_items WHERE sale_item_id=si.id) AS returned_value, (SELECT MAX(vs.warranty_until) FROM variant_serials vs WHERE vs.sale_item_id = si.id) AS warranty_until,
      (SELECT array_agg(vs.serial ORDER BY vs.id) FROM variant_serials vs WHERE vs.sale_item_id = si.id AND vs.status = 'sold') AS serials_left
    FROM sale_items si WHERE si.sale_id = ? ORDER BY si.id`, [id]);
  const allocations = allocateReturnValues(sale.items, Number(sale.grand_total) - Number(sale.delivery_charge || 0));
  for (const item of sale.items) item.return_allocation = allocations.get(item.id);
  sale.payments = await query(
    'SELECT sp.*, a.name AS account_name FROM sale_payments sp JOIN accounts a ON a.id = sp.account_id WHERE sp.sale_id = ?', [id]);
  sale.customer = sale.customer_id
    ? await one('SELECT c.id, c.name, c.phone, c.address, c.loyalty_points, c.is_walk_in, ROUND(b.balance,2) AS balance FROM customers c JOIN v_customer_balance b ON b.customer_id = c.id WHERE c.id = ?', [sale.customer_id])
    : null;
  sale.returns = await query('SELECT id, return_no, return_date, total_amount, refund_amount, exchange_credit FROM sale_returns WHERE sale_id = ?', [id]);
  if (sale.exchange_return_id) {
    const r = await one('SELECT r.id, r.return_no, r.total_amount, r.refund_amount, r.exchange_credit, s.invoice_no FROM sale_returns r JOIN sales s ON s.id = r.sale_id WHERE r.id = ?', [sale.exchange_return_id]);
    if (r) {
      r.items = await query(`SELECT ri.qty, ri.unit_price, ri.line_total, ri.serials, si.product_name, si.variant_label FROM sale_return_items ri
        JOIN sale_items si ON si.id = ri.sale_item_id WHERE ri.sale_return_id = ?`, [r.id]);
      r.cash_refund = money(Number(r.total_amount) - Number(sale.exchange_credit));
      sale.exchange = r;
    }
  }
  return sale;
}

export const get = asyncHandler(async (req, res) => {
  const sale = await loadSale(req.params.id);
  if (!sale) throw notFound('Invoice not found');
  res.json(sale);
});

/** GET /sales?from=&to=&q=&customer_id=&due_only=1 */
export const list = asyncHandler(async (req, res) => {
  const { limit, offset, page } = paging(req.query);
  const where = ['1=1'];
  const params = [];
  if (req.query.from) { where.push('DATE(s.sale_date) >= ?'); params.push(req.query.from); }
  if (req.query.to) { where.push('DATE(s.sale_date) <= ?'); params.push(req.query.to); }
  if (req.query.customer_id) { where.push('s.customer_id = ?'); params.push(req.query.customer_id); }
  const qs = req.query;
  scopeFilter(where, params, 's.branch_id');
  if (qs.due_only === '1') where.push('s.due_amount > 0');
  if (qs.status) { where.push('s.status = ?'); params.push(qs.status); }
  if (qs.pay === 'paid') where.push('s.due_amount <= 0');
  else if (qs.pay === 'due') where.push('s.due_amount > 0');
  else if (qs.pay === 'overdue') where.push('s.due_amount > 0 AND s.next_payment_date IS NOT NULL AND s.next_payment_date <= bp_today()');
  if (qs.walk_in === '1') where.push('(s.customer_id IS NULL OR c.is_walk_in)');
  if (qs.method) { where.push('EXISTS (SELECT 1 FROM sale_payments sp WHERE sp.sale_id = s.id AND sp.method = ?)'); params.push(qs.method); }
  if (qs.account_id) { where.push('EXISTS (SELECT 1 FROM sale_payments sp WHERE sp.sale_id = s.id AND sp.account_id = ?)'); params.push(qs.account_id); }
  if (qs.user_id) { where.push('s.user_id = ?'); params.push(qs.user_id); }
  addRange(where, params, qs, 'amount', 's.grand_total');
  if (qs.q) { where.push('(s.invoice_no ILIKE ? OR c.name ILIKE ? OR c.phone ILIKE ?)'); const l = `%${qs.q}%`; params.push(l, l, l); }
  const base = `FROM sales s LEFT JOIN customers c ON c.id = s.customer_id LEFT JOIN users u ON u.id = s.user_id WHERE ${where.join(' AND ')}`;
  const order = orderBy(qs.sort, { oldest: 's.id ASC', amount_desc: 's.grand_total DESC, s.id DESC', amount_asc: 's.grand_total ASC, s.id DESC', due_desc: 's.due_amount DESC, s.id DESC' }, 's.id DESC');
  // totals leave cancelled invoices out (they stay in the list, marked)
  const [sum] = await query(`SELECT COUNT(*) AS total, COALESCE(SUM(s.grand_total) FILTER (WHERE s.status <> 'cancelled'),0) AS amount,
    COALESCE(SUM(s.paid_amount) FILTER (WHERE s.status <> 'cancelled'),0) AS paid, COALESCE(SUM(s.due_amount),0) AS due,
    COUNT(*) FILTER (WHERE s.status <> 'cancelled') AS bills ${base}`, params);
  const rows = await query(
    `SELECT s.id, s.invoice_no, s.sale_date, s.grand_total, s.paid_amount, s.due_amount, s.next_payment_date, s.status, s.exchange_return_id, s.offer_discount,
            c.name AS customer_name, c.phone AS customer_phone, u.name AS cashier,
            (SELECT COUNT(*) FROM sale_items si WHERE si.sale_id = s.id) AS item_count,
            (SELECT string_agg(DISTINCT a.name, ' + ') FROM sale_payments sp JOIN accounts a ON a.id = sp.account_id WHERE sp.sale_id = s.id) AS pay_methods
     ${base} ORDER BY ${order} LIMIT ? OFFSET ?`, [...params, limit, offset]);
  res.json({ data: rows, summary: sum, total: sum.total, page, limit });
});

// ---------- Hold / Held ----------
/**
 * POST /sales/hold { cart, customer_id?, note?, kind?: 'hold'|'quotation', valid_until?, total? }
 * A quotation gets its own number (QTN-…) and can be printed and turned into a sale later.
 */
export const hold = asyncHandler(async (req, res) => {
  const { cart, customer_id = null, note = null } = req.body;
  const kind = req.body.kind === 'quotation' ? 'quotation' : 'hold';
  if (!cart || !Array.isArray(cart.items) || !cart.items.length) throw badRequest(kind === 'quotation' ? 'Add products to the quotation' : 'Nothing to hold');
  const lines = money(cart.items.reduce((t, i) => t + Number(i.qty) * Number(i.unit_price) - Number(i.discount || 0), 0));
  const total = req.body.total !== undefined && req.body.total !== null && req.body.total !== '' ? money(req.body.total) : lines;
  const out = await transaction(async (conn) => {
    // Holding a cart that came from an earlier hold replaces it (any cashier of the branch may, they had it open)
    if (kind === 'hold' && req.body.replace_id) await removeHeld(conn, req, req.body.replace_id, { loaded: true });
    const ref = await nextNumber(conn, kind === 'quotation' ? 'quotation' : 'hold');
    const r = await conn.q('INSERT INTO held_invoices (hold_ref, user_id, customer_id, cart_json, item_count, total, note, kind, valid_until) VALUES (?,?,?,?,?,?,?,?,?)',
      [ref, req.user.id, customer_id, JSON.stringify(cart), cart.items.length, total, note, kind, kind === 'quotation' ? (req.body.valid_until || null) : null]);
    return { id: r.insertId, ref };
  });
  await logActivity(req, 'sales', kind, out.id);
  res.status(201).json({ id: out.id, hold_ref: out.ref, kind });
});

/** GET /sales/held?kind=hold|quotation — parked carts / quotations of this branch */
export const listHeld = asyncHandler(async (req, res) => {
  const where = ['h.kind = ?', 'h.converted_sale_id IS NULL'];
  const params = [req.query.kind === 'quotation' ? 'quotation' : 'hold'];
  scopeFilter(where, params, 'h.branch_id');
  if (req.query.q) { where.push('(h.hold_ref ILIKE ? OR c.name ILIKE ? OR c.phone ILIKE ?)'); const l = `%${req.query.q}%`; params.push(l, l, l); }
  res.json(await query(
    `SELECT h.id, h.hold_ref, h.kind, h.valid_until, h.item_count, h.total, h.note, h.created_at, h.customer_id, c.name AS customer_name, c.phone AS customer_phone, u.name AS cashier
     FROM held_invoices h LEFT JOIN customers c ON c.id = h.customer_id LEFT JOIN users u ON u.id = h.user_id
     WHERE ${where.join(' AND ')} ORDER BY h.id DESC LIMIT 100`, params));
});

export const getHeld = asyncHandler(async (req, res) => {
  const h = await one(`SELECT h.*, c.name AS customer_name, c.phone AS customer_phone, c.address AS customer_address, u.name AS cashier
    FROM held_invoices h LEFT JOIN customers c ON c.id = h.customer_id LEFT JOIN users u ON u.id = h.user_id WHERE h.id = ?`, [req.params.id]);
  if (!h) throw notFound('Held invoice not found');
  h.cart = JSON.parse(h.cart_json);
  delete h.cart_json;
  res.json(h);
});

/**
 * Remove a held bill / quotation. A cashier may remove only their own; managers any in the branch they
 * work in (admins in every branch). `loaded`: the cart was retrieved into this POS, so it is being replaced.
 */
async function removeHeld(conn, req, id, { loaded = false } = {}) {
  const h = await conn.one('SELECT id, user_id, branch_id, kind FROM held_invoices WHERE id = ?', [id]);
  if (!h) return;
  const role = req.user.role;
  const sameBranch = role === 'admin' || !req.branchId || Number(h.branch_id) === Number(req.branchId);
  const mine = Number(h.user_id) === Number(req.user.id);
  if (!sameBranch || (!req.can('shifts.all') && !mine && !loaded)) throw forbidden('You can remove only your own held bills');
  await conn.query('DELETE FROM held_invoices WHERE id = ?', [id]);
}

export const deleteHeld = asyncHandler(async (req, res) => {
  await transaction((conn) => removeHeld(conn, req, req.params.id));
  await logActivity(req, 'sales', 'delete_held', Number(req.params.id));
  res.json({ message: 'Held invoice removed' });
});

// ---------- Sales Return ----------
/**
 * POST /sales/returns { sale_id, items: [{ sale_item_id, qty, restock? }], refund_amount?, account_id?, reason? }
 * The part not refunded in cash reduces the customer's due/balance.
 */
/**
 * Write one sales return inside an open transaction.
 * `exchange` = true: nothing is paid out here; the whole value becomes exchange credit
 * (recorded in refund_amount + exchange_credit so the customer's balance is unchanged)
 * and the caller uses it on the new sale.
 */
async function returnTx(conn, req, b, { exchange = false, withDelivery = false } = {}) {
  {
    const sale = await conn.one('SELECT * FROM sales WHERE id = ? AND branch_id = @BRANCH FOR UPDATE', [b.sale_id]);
    if (!sale) throw notFound('Invoice not found');
    if (sale.status === 'cancelled') throw badRequest('This invoice was cancelled');
    const items = await conn.q('SELECT * FROM sale_items WHERE sale_id = ? ORDER BY id', [sale.id]);
    // spreads invoice discount / VAT / round-off over the items; the delivery charge is a service, not refunded with goods
    // (except when an online order comes back undelivered: then nothing was delivered and it all goes back)
    const allocations = allocateReturnValues(items, Number(sale.grand_total) - (withDelivery ? 0 : Number(sale.delivery_charge || 0)));

    let total = 0;
    let cost = 0;
    const lines = [];
    const seen = new Set();
    for (const r of b.items) {
      const qty = Number(r.qty);
      if (!(qty > 0)) continue;
      const it = items.find((i) => i.id === Number(r.sale_item_id));
      if (!it) throw badRequest('Item does not belong to this invoice');
      if (seen.has(it.id)) throw badRequest('Combine quantities for the same invoice line');
      seen.add(it.id);
      if (qty > Number(it.qty) - Number(it.returned_qty)) throw badRequest(`Cannot return more than sold for ${it.product_name}`);
      // Round once on the whole line (rounding the unit first can drift by a paisa: 666.67 × 3 = 2000.01)
      const prior = Number((await conn.one('SELECT COALESCE(SUM(line_total),0) AS amount FROM sale_return_items WHERE sale_item_id = ?', [it.id])).amount);
      const allocation = allocations.get(it.id);
      const lineTotal = Math.max(0, money(money(allocation * (Number(it.returned_qty) + qty) / Number(it.qty)) - prior));
      const unit = money(lineTotal / qty);
      total += lineTotal;
      if (r.restock !== false) cost += qty * Number(it.cost_price);
      lines.push({ it, qty, unit, lineTotal, restock: r.restock !== false, serials: r.serials });
    }
    if (!lines.length) throw badRequest('Select at least one item to return');
    total = money(total);
    const refund = exchange ? 0 : money(b.refund_amount ?? (sale.customer_id ? Math.max(total - Number(sale.due_amount), 0) : total));
    if (refund < 0 || refund > total) throw badRequest('Refund cannot exceed return value');
    if (!exchange && !sale.customer_id && refund !== total) throw badRequest('Cash (no-name) returns must be fully refunded');
    let accountId = b.account_id;
    if (refund > 0 && !accountId) {
      accountId = (await conn.one("SELECT id FROM accounts WHERE type='cash' AND is_active=true AND (branch_id IS NULL OR branch_id = @BRANCH) ORDER BY (branch_id IS NOT DISTINCT FROM bp_branch()) DESC, is_default DESC, id LIMIT 1"))?.id;
      if (!accountId) throw badRequest('Choose the account the refund is paid from');
    }

    const no = await nextNumber(conn, 'sale_return');
    const ins = await conn.q(
      'INSERT INTO sale_returns (return_no, sale_id, customer_id, total_amount, cost_total, refund_amount, exchange_credit, account_id, reason, user_id) VALUES (?,?,?,?,?,?,?,?,?,?)',
      [no, sale.id, sale.customer_id, total, money(cost), exchange ? total : refund, exchange ? total : 0, refund > 0 ? accountId : null, b.reason || (exchange ? 'Exchange' : null), req.user.id]);
    for (const l of lines) {
      const ri = await conn.q('INSERT INTO sale_return_items (sale_return_id, sale_item_id, variant_id, qty, unit_price, line_total, restock) VALUES (?,?,?,?,?,?,?)',
        [ins.insertId, l.it.id, l.it.variant_id, l.qty, l.unit, l.lineTotal, l.restock ? 1 : 0]);
      await conn.query('UPDATE sale_items SET returned_qty = returned_qty + ? WHERE id = ?', [l.qty, l.it.id]);
      const back = await saleBack(conn, { item: l.it, qty: l.qty, restock: l.restock, serials: l.serials });
      if (back.length) await conn.query("UPDATE sale_return_items SET serials = string_to_array(?, E'\\n') WHERE id = ?", [back.join('\n'), ri.insertId]);
    }
    // Non-refunded value settles this invoice's due first
    const settle = exchange ? 0 : Math.min(money(total - refund), Number(sale.due_amount));
    const allReturned = (await conn.one('SELECT SUM(qty - returned_qty) AS left_qty FROM sale_items WHERE sale_id = ?', [sale.id])).left_qty <= 0;
    await conn.query('UPDATE sales SET due_amount = due_amount - ?, status = ? WHERE id = ?', [settle, allReturned ? 'returned' : 'partial_return', sale.id]);
    if (refund > 0) await recordTxn(conn, { accountId, direction: 'out', amount: refund, refType: 'sale_return', refId: ins.insertId, note: `${no} for ${sale.invoice_no}`, date: today(), userId: req.user.id });

    // Reverse loyalty points proportionally
    if (sale.customer_id && Number(sale.points_earned) > 0) {
      const cfg = await loyalty.getConfig();
      const rev = Math.min(loyalty.pointsFor(total, cfg), Number(sale.points_earned));
      if (rev > 0) await loyalty.applyPoints(conn, { customerId: sale.customer_id, saleId: sale.id, type: 'reverse', points: -rev, note: `Reversed by ${no}` });
      await conn.query('UPDATE customers SET total_purchase = GREATEST(total_purchase - ?, 0) WHERE id = ?', [total, sale.customer_id]);
    }
    return { id: ins.insertId, return_no: no, total, refund, sale };
  }
}

export const createReturn = asyncHandler(async (req, res) => {
  requireFields(req.body, ['sale_id', 'items']);
  const b = req.body;
  const { sale: _s, ...result } = await transaction((conn) => returnTx(conn, req, b));
  await logActivity(req, 'sales_return', 'create', result.id, result);
  res.status(201).json(result);
});

export const listReturns = asyncHandler(async (req, res) => {
  const { limit, offset, page } = paging(req.query);
  const qs = req.query;
  const where = ['1=1'];
  const params = [];
  scopeFilter(where, params, 'r.branch_id');
  if (qs.from) { where.push('DATE(r.return_date) >= ?'); params.push(qs.from); }
  if (qs.to) { where.push('DATE(r.return_date) <= ?'); params.push(qs.to); }
  if (qs.customer_id) { where.push('r.customer_id = ?'); params.push(qs.customer_id); }
  if (qs.refund === 'cash') where.push('r.refund_amount > 0');
  else if (qs.refund === 'credit') where.push('r.refund_amount < r.total_amount');
  if (qs.walk_in === '1') where.push('(r.customer_id IS NULL OR c.is_walk_in)');
  addRange(where, params, qs, 'amount', 'r.total_amount');
  if (qs.q) { where.push('(r.return_no ILIKE ? OR s.invoice_no ILIKE ? OR c.name ILIKE ? OR r.reason ILIKE ?)'); const l = `%${qs.q}%`; params.push(l, l, l, l); }
  const base = `FROM sale_returns r JOIN sales s ON s.id = r.sale_id LEFT JOIN customers c ON c.id = r.customer_id LEFT JOIN users u ON u.id = r.user_id
     WHERE ${where.join(' AND ')}`;
  const [sum] = await query(`SELECT COUNT(*) AS total, COALESCE(SUM(r.total_amount),0) AS amount, COALESCE(SUM(r.refund_amount),0) AS refunded ${base}`, params);
  const order = orderBy(qs.sort, { oldest: 'r.id ASC', amount_desc: 'r.total_amount DESC, r.id DESC', amount_asc: 'r.total_amount ASC, r.id DESC' }, 'r.id DESC');
  const rows = await query(`SELECT r.*, s.invoice_no, c.name AS customer_name, u.name AS user_name ${base} ORDER BY ${order} LIMIT ? OFFSET ?`, [...params, limit, offset]);
  res.json({ data: rows, summary: sum, total: sum.total, page, limit });
});

export const getReturn = asyncHandler(async (req, res) => {
  const r = await one('SELECT r.*, s.invoice_no FROM sale_returns r JOIN sales s ON s.id = r.sale_id WHERE r.id = ?', [req.params.id]);
  if (!r) throw notFound();
  r.items = await query('SELECT ri.*, si.product_name, si.variant_label FROM sale_return_items ri JOIN sale_items si ON si.id = ri.sale_item_id WHERE ri.sale_return_id = ?', [r.id]);
  res.json(r);
});



// ---------- Exchange ----------
/**
 * POST /sales/exchange
 * { sale_id, return_items: [{ sale_item_id, qty, restock?, serials? }], items: [...new items like POST /sales],
 *   payments?, invoice_discount?, round_off?, customer_id?, next_payment_date?, reason?,
 *   leftover?: 'cash' | 'credit', refund_account_id? }
 * One receipt: the returned goods' value pays for the new items. The customer pays the
 * difference, or gets the leftover back in cash (or kept as credit on their account).
 */
export const exchange = asyncHandler(async (req, res) => {
  requireFields(req.body, ['sale_id', 'return_items', 'items']);
  const b = req.body;
  const result = await once(b, () => transaction(async (conn) => {
    const ret = await returnTx(conn, req, { sale_id: b.sale_id, items: b.return_items, reason: b.reason || 'Exchange' }, { exchange: true });
    const customerId = b.customer_id || ret.sale.customer_id || null;
    const sale = await createSaleTx(conn, req, { ...b, customer_id: customerId }, { exchange: { credit: ret.total, returnId: ret.id } });
    const leftover = money(ret.total - sale.credit);
    let refundAmount = ret.total; // fully settled: credit used + cash back
    let accountId = null;
    if (leftover > 0) {
      const keepCredit = b.leftover === 'credit';
      if (keepCredit) {
        const c = customerId ? await conn.one('SELECT is_walk_in FROM customers WHERE id = ?', [customerId]) : null;
        if (!c || c.is_walk_in) throw badRequest('Keeping the balance as credit needs a registered customer');
        refundAmount = sale.credit; // the rest stays on the customer's account as advance
      } else {
        accountId = b.refund_account_id || (await conn.one("SELECT id FROM accounts WHERE type='cash' AND is_active AND (branch_id IS NULL OR branch_id = @BRANCH) ORDER BY (branch_id IS NOT DISTINCT FROM bp_branch()) DESC, is_default DESC, id LIMIT 1"))?.id;
        if (!accountId) throw badRequest('Choose the account the difference is paid back from');
        await recordTxn(conn, { accountId, direction: 'out', amount: leftover, refType: 'sale_return', refId: ret.id, note: `${ret.return_no} exchange balance`, date: today(), userId: req.user.id });
      }
    }
    await conn.query('UPDATE sale_returns SET exchange_sale_id = ?, exchange_credit = ?, refund_amount = ?, account_id = ? WHERE id = ?',
      [sale.saleId, sale.credit, refundAmount, accountId, ret.id]);
    return { saleId: sale.saleId, invoiceNo: sale.invoiceNo, returnNo: ret.return_no, leftover };
  }));
  if (result.duplicate) return res.status(200).json(result.duplicate);
  await logActivity(req, 'sales', 'exchange', result.saleId, { invoice: result.invoiceNo, return: result.returnNo });
  const sale = await loadSale(result.saleId);
  if (b.send_sms !== false && sale.customer) sendSaleSms(sale, sale.customer).catch((e) => console.error('[sms]', e.message));
  res.status(201).json({ ...sale, exchange_leftover: result.leftover });
});

// ---------- Cancel ----------
/**
 * POST /sales/:id/cancel { reason, pin } — undo a wrong invoice on the day it was made.
 * Needs the shop's security PIN and a reason. Goods go back to stock, the money taken is booked out of
 * the same accounts (for the same cashier's drawer), loyalty points and the customer's totals are undone.
 * Invoices with returns, exchanges, collections or an online order are corrected with a return instead.
 */
export const cancel = asyncHandler(async (req, res) => {
  const reason = String(req.body?.reason || '').trim();
  if (reason.length < 3) throw badRequest('Write why the invoice is cancelled');
  await settings.verifyPin(req.body?.pin);
  const out = await transaction(async (conn) => {
    const sale = await conn.one('SELECT *, (DATE(sale_date) = bp_today()) AS is_today FROM sales WHERE id = ? AND branch_id = @BRANCH FOR UPDATE', [req.params.id]);
    if (!sale) throw notFound('Invoice not found');
    if (sale.status === 'cancelled') throw badRequest('This invoice is already cancelled');
    if (sale.status !== 'completed') throw badRequest('This invoice has returns — use Sales Return instead');
    if (!sale.is_today) throw badRequest("Only today's invoices can be cancelled — use Sales Return for older ones");
    if (sale.exchange_return_id) throw badRequest('This invoice is part of an exchange — use Sales Return instead');
    if (await conn.one('SELECT 1 FROM customer_collections WHERE sale_id = ? LIMIT 1', [sale.id])) throw badRequest('A due collection was taken on this invoice — use Sales Return instead');
    if (await conn.one('SELECT 1 FROM online_orders WHERE sale_id = ? LIMIT 1', [sale.id])) throw badRequest('This invoice belongs to an online order — return the order instead');

    const items = await conn.q('SELECT id, variant_id, qty FROM sale_items WHERE sale_id = ?', [sale.id]);
    for (const it of items) await saleBack(conn, { item: it, qty: Number(it.qty), branchId: sale.branch_id });
    const pays = await conn.q('SELECT account_id, amount FROM sale_payments WHERE sale_id = ?', [sale.id]);
    for (const p of pays) {
      await recordTxn(conn, { accountId: p.account_id, direction: 'out', amount: Number(p.amount), refType: 'sale_cancel', refId: sale.id,
        note: `Cancelled ${sale.invoice_no}`, date: today(), userId: sale.user_id });
    }
    if (sale.customer_id) {
      if (Number(sale.points_earned) > 0) await loyalty.applyPoints(conn, { customerId: sale.customer_id, saleId: sale.id, type: 'reverse', points: -Number(sale.points_earned), note: `Cancelled ${sale.invoice_no}` });
      if (Number(sale.points_redeemed) > 0) await loyalty.applyPoints(conn, { customerId: sale.customer_id, saleId: sale.id, type: 'adjust', points: Number(sale.points_redeemed), note: `Points back — ${sale.invoice_no} cancelled` });
      await conn.query('UPDATE customers SET total_purchase = GREATEST(total_purchase - ?, 0) WHERE id = ?', [sale.grand_total, sale.customer_id]);
    }
    await conn.query(`UPDATE sales SET status = 'cancelled', due_amount = 0, next_payment_date = NULL, cancelled_at = bp_now(), cancelled_by = ?, cancel_reason = ?
      WHERE id = ?`, [req.user.id, reason.slice(0, 300), sale.id]);
    return { id: sale.id, invoice_no: sale.invoice_no, refunded: money(pays.reduce((t, p) => t + Number(p.amount), 0)) };
  });
  await logActivity(req, 'sales', 'cancel', out.id, { invoice: out.invoice_no, reason });
  res.json({ ...(await loadSale(out.id)), refunded: out.refunded });
});

// ---------- Shareable receipt ----------
/** POST /sales/:id/share — make sure the invoice has a public link token */
export const share = asyncHandler(async (req, res) => {
  let row = await one('SELECT id, public_token FROM sales WHERE id = ?', [req.params.id]);
  if (!row) throw notFound('Invoice not found');
  if (!row.public_token) row = await one('UPDATE sales SET public_token = ? WHERE id = ? RETURNING id, public_token', [newToken(), row.id]);
  res.json({ token: row.public_token });
});

/** GET /public/receipt/:token — no login. Only what is printed on the paper receipt. */
export const publicReceipt = asyncHandler(async (req, res) => {
  const token = String(req.params.token || '');
  if (!/^[A-Za-z0-9_-]{12,40}$/.test(token)) throw notFound('Receipt not found');
  const row = await one('SELECT id FROM sales WHERE public_token = ?', [token]);
  if (!row) throw notFound('Receipt not found');
  const full = await loadSale(row.id);
  const st = await settings.getAll();
  // Only what the paper receipt shows — never cost prices, profit, internal ids or notes
  const pick = (o, keys) => Object.fromEntries(keys.filter((k) => o[k] !== undefined).map((k) => [k, o[k]]));
  const sale = pick(full, ['invoice_no', 'sale_date', 'status', 'subtotal', 'item_discount', 'invoice_discount', 'vat_amount', 'round_off',
    'points_redeemed', 'points_value', 'points_earned', 'grand_total', 'paid_amount', 'change_amount', 'due_amount', 'next_payment_date',
    'delivery_charge', 'exchange_credit', 'offer_discount', 'cashier', 'salesperson']);
  sale.items = full.items.map((i) => pick(i, ['id', 'product_name', 'variant_label', 'qty', 'returned_qty', 'unit_price', 'discount', 'line_total']));
  sale.payments = full.payments.map((p) => ({ method: p.method, amount: p.amount, account_name: p.account_name }));
  sale.customer = full.customer ? { name: full.customer.name, is_walk_in: full.customer.is_walk_in, loyalty_points: full.customer.loyalty_points } : null;
  sale.returns = (full.returns || []).map((r) => pick(r, ['return_no', 'return_date', 'total_amount', 'refund_amount']));
  if (full.exchange) sale.exchange = pick(full.exchange, ['return_no', 'invoice_no', 'total_amount', 'cash_refund', 'items']);
  res.json({
    sale,
    shop: {
      shop_name: st.shop_name, shop_address: st.shop_address, shop_phone: st.shop_phone, shop_logo: st.shop_logo,
      shop_bin: st.shop_bin, invoice_footer: st.invoice_footer, currency_symbol: st.currency_symbol, receipt_width_mm: st.receipt_width_mm,
      receipt_language: st.receipt_language, receipt_format: st.receipt_format, vat_percent: st.vat_percent,
    },
  });
});

/** POST /sales/:id/sms-receipt { phone? } — SMS the receipt link (made on the server) to the customer */
export const smsReceipt = asyncHandler(async (req, res) => {
  const sale = await loadSale(req.params.id);
  if (!sale) throw notFound('Invoice not found');
  const phone = req.body?.phone || sale.customer?.phone;
  if (!phone) throw badRequest('This customer has no phone number');
  const st = await settings.getAll();
  const message = render(st.sms_receipt_template, { name: sale.customer?.name || 'Customer', shop: st.shop_name, invoice: sale.invoice_no, total: sale.grand_total, link: await receiptLink(sale.id) }); // the server makes the link from the shop's own address
  const r = await sendSms({ phone, message, purpose: 'receipt', customerId: sale.customer?.id || null });
  if (r.status === 'failed' || r.status === 'skipped') throw badRequest(r.error || r.ref || 'SMS could not be sent');
  res.json(r);
});
