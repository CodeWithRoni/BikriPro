/**
 * What selling, returning or buying one line does to stock, by kind of product:
 *   standard  stock of the variant (+ its serial numbers and batches when used)
 *   service   no stock at all (tailoring, alteration, delivery charge…)
 *   bundle    the stock of each part (a gift set of 3 products takes 1 of each)
 * Batches: a sale takes from the batch that expires first (FEFO); the variant's expiry_date / batch_no always
 * show its earliest batch still in stock, so expiry alerts and filters keep working.
 */
import { badRequest } from '../utils/http.js';
import { adjustStock } from './stock.service.js';

/** kind, serial tracking, warranty and (for bundles) the parts of one variant. */
export async function itemInfo(conn, variantId) {
  const v = await conn.one(
    `SELECT v.id, v.product_id, v.purchase_price, p.name, p.kind, p.track_serial, p.warranty_months
     FROM product_variants v JOIN products p ON p.id = v.product_id WHERE v.id = ?`, [variantId]);
  if (!v) throw badRequest(`Product variant #${variantId} not found`);
  v.parts = v.kind === 'bundle'
    ? await conn.q(`SELECT bi.variant_id, bi.qty, v2.purchase_price, p2.name, p2.track_serial FROM bundle_items bi
        JOIN product_variants v2 ON v2.id = bi.variant_id JOIN products p2 ON p2.id = v2.product_id WHERE bi.product_id = ? ORDER BY bi.id`, [v.product_id])
    : [];
  if (v.kind === 'bundle' && !v.parts.length) throw badRequest(`${v.name} has no products in it yet`);
  if (v.kind === 'bundle' && v.parts.some((x) => x.track_serial)) throw badRequest(`${v.name} contains a product with serial numbers — sell that one on its own`);
  return v;
}

/** Cost of one unit (a bundle costs what its parts cost). */
export const unitCost = (info) => (info.kind === 'bundle'
  ? Math.round(info.parts.reduce((t, x) => t + Number(x.purchase_price || 0) * Number(x.qty), 0) * 100) / 100
  : Number(info.purchase_price || 0));

// ---------- batches ----------
/** Keep the variant's expiry_date / batch_no = its earliest batch still in stock. */
export async function refreshExpiry(conn, variantId) {
  const any = await conn.one('SELECT COUNT(*)::int AS n FROM stock_batches WHERE variant_id = ?', [variantId]);
  if (!any?.n) return;
  const b = await conn.one(`SELECT batch_no, expiry_date FROM stock_batches WHERE variant_id = ? AND qty > 0 AND transfer_id IS NULL
    ORDER BY expiry_date NULLS LAST, id LIMIT 1`, [variantId]);
  await conn.query('UPDATE product_variants SET expiry_date = ?, batch_no = ? WHERE id = ?', [b?.expiry_date || null, b?.batch_no || null, variantId]);
}

/** A new lot came in (opening stock or a purchase). Only when it has an expiry date or batch number. */
export async function addBatch(conn, variantId, { batchNo, expiryDate, qty, purchaseId = null }) {
  const exp = /^\d{4}-\d{2}-\d{2}$/.test(String(expiryDate || '').slice(0, 10)) ? String(expiryDate).slice(0, 10) : null;
  const no = batchNo ? String(batchNo).trim().slice(0, 60) : null;
  if ((!exp && !no) || !(Number(qty) > 0)) return null;
  const r = await conn.q('INSERT INTO stock_batches (variant_id, batch_no, expiry_date, qty, purchase_id) VALUES (?,?,?,?,?)',
    [variantId, no, exp, Number(qty), purchaseId]);
  await refreshExpiry(conn, variantId);
  return r.insertId;
}

/** Take qty from the batches, earliest expiry first. Returns [{batch_id, qty}]. Stock without a batch is not tracked here. */
export async function takeBatches(conn, variantId, qty, { saleItemId = null, purchaseId = null, branchId = null, transferId = null, untrackedFirst = false } = {}) {
  let need = Number(qty);
  if (!(need > 0)) return [];
  const rows = await conn.q(`SELECT id, qty, batch_no, expiry_date, purchase_id, branch_id FROM stock_batches WHERE variant_id = ? AND qty > 0 AND transfer_id IS NULL AND branch_id = COALESCE(?::bigint, @BRANCH)
    ORDER BY ${purchaseId ? 'CASE WHEN purchase_id = ? THEN 0 ELSE 1 END, ' : ''}expiry_date NULLS LAST, id FOR UPDATE`,
  purchaseId ? [variantId, branchId, purchaseId] : [variantId, branchId]);
  if (untrackedFirst) {
    const { qty: remaining } = await conn.one('SELECT bp_stock(?, ?) AS qty', [variantId, branchId]);
    const tracked = rows.reduce((total, batch) => total + Number(batch.qty), 0);
    need = Math.min(need, Math.max(tracked - Number(remaining), 0));
  }
  const taken = [];
  for (const b of rows) {
    if (need <= 0) break;
    const t = Math.min(need, Number(b.qty));
    await conn.query('UPDATE stock_batches SET qty = qty - ? WHERE id = ?', [t, b.id]);
    if (transferId) {
      await conn.query('INSERT INTO stock_batches (variant_id, batch_no, expiry_date, qty, purchase_id, branch_id, transfer_id) VALUES (?,?,?,?,?,?,?)',
        [variantId, b.batch_no, b.expiry_date, t, b.purchase_id, b.branch_id, transferId]);
    }
    if (saleItemId) await conn.query('INSERT INTO sale_item_batches (sale_item_id, batch_id, qty) VALUES (?,?,?)', [saleItemId, b.id, t]);
    taken.push({ batch_id: b.id, qty: t });
    need -= t;
  }
  if (rows.length) await refreshExpiry(conn, variantId);
  return taken;
}

/** Put back what a sale line took from the batches (return / cancel), up to qty of that variant. */
async function giveBackBatches(conn, saleItemId, variantId, qty) {
  let left = Number(qty);
  const rows = await conn.q(`SELECT sib.id, sib.batch_id, sib.qty FROM sale_item_batches sib JOIN stock_batches b ON b.id = sib.batch_id
    WHERE sib.sale_item_id = ? AND b.variant_id = ? AND sib.qty > 0 ORDER BY sib.id DESC`, [saleItemId, variantId]);
  for (const r of rows) {
    if (left <= 0) break;
    const t = Math.min(left, Number(r.qty));
    await conn.query('UPDATE stock_batches SET qty = qty + ? WHERE id = ?', [t, r.batch_id]);
    await conn.query('UPDATE sale_item_batches SET qty = qty - ? WHERE id = ?', [t, r.id]);
    left -= t;
  }
  if (rows.length) await refreshExpiry(conn, variantId);
}

// ---------- serials ----------
const cleanSerials = (list) => [...new Set((Array.isArray(list) ? list : String(list || '').split(/[\n,]+/)).map((s) => String(s).trim()).filter(Boolean))];
export { cleanSerials };

/** Register new pieces (opening stock, purchase, "add serial numbers"). */
export async function addSerials(conn, variantId, serials, { purchaseId = null } = {}) {
  for (const s of serials) {
    if (s.length > 60) throw badRequest(`Serial number too long: ${s.slice(0, 20)}…`);
    const old = await conn.one('SELECT id, variant_id, status FROM variant_serials WHERE serial = ?', [s]);
    if (old && old.status === 'in_stock') throw badRequest(`Serial ${s} is already in stock`);
    if (old) { // sold before and bought back / returned to the shop
      await conn.query("UPDATE variant_serials SET variant_id = ?, branch_id = @BRANCH, transfer_id = NULL, status = 'in_stock', purchase_id = COALESCE(?, purchase_id), sale_id = NULL, sale_item_id = NULL, sold_at = NULL, warranty_until = NULL WHERE id = ?", [variantId, purchaseId, old.id]);
    } else {
      await conn.query('INSERT INTO variant_serials (variant_id, serial, purchase_id) VALUES (?,?,?)', [variantId, s, purchaseId]);
    }
  }
}

// ---------- the three movements ----------
/**
 * A sale line leaves the shop. line = { info, qty, serials, saleId, saleItemId }.
 * Returns the serials sold (with warranty) for the receipt.
 */
export async function saleOut(conn, { info, qty, serials, saleId, saleItemId, branchId = null }) {
  if (info.kind === 'service') return [];
  if (info.kind === 'bundle') {
    for (const p of info.parts) {
      await adjustStock(conn, p.variant_id, -Number(qty) * Number(p.qty), { branchId });
      await takeBatches(conn, p.variant_id, Number(qty) * Number(p.qty), { saleItemId, branchId });
    }
    return [];
  }
  await adjustStock(conn, info.id, -Number(qty), { branchId });
  await takeBatches(conn, info.id, qty, { saleItemId, branchId });
  if (!info.track_serial) return [];
  const list = cleanSerials(serials);
  if (list.length !== Number(qty)) throw badRequest(`${info.name}: scan ${qty} serial number${Number(qty) > 1 ? 's' : ''} (got ${list.length})`);
  for (const s of list) {
    const row = await conn.one('SELECT id, variant_id, status FROM variant_serials WHERE serial = ? AND branch_id = COALESCE(?::bigint, @BRANCH) AND transfer_id IS NULL FOR UPDATE', [s, branchId]);
    if (!row || Number(row.variant_id) !== Number(info.id)) throw badRequest(`Serial ${s} is not in stock for ${info.name}`);
    if (row.status !== 'in_stock') throw badRequest(`Serial ${s} was already sold`);
    await conn.query(`UPDATE variant_serials SET status = 'sold', sale_id = ?, sale_item_id = ?, sold_at = bp_now(),
      warranty_until = CASE WHEN ? > 0 THEN (bp_today() + make_interval(months => ?))::date ELSE NULL END WHERE id = ?`,
    [saleId, saleItemId, Number(info.warranty_months) || 0, Number(info.warranty_months) || 0, row.id]);
  }
  await conn.query("UPDATE sale_items SET serials = string_to_array(?, E'\\n') WHERE id = ?", [list.join('\n'), saleItemId]);
  return list;
}

/** Part of a sale line comes back (return with restock, or the invoice is cancelled). */
export async function saleBack(conn, { item, qty, restock = true, serials = null, branchId = null }) {
  if (!item.variant_id) return [];
  const info = await itemInfo(conn, item.variant_id).catch(() => null);
  if (!info || info.kind === 'service') return [];
  if (info.kind === 'bundle') {
    for (const p of info.parts) {
      if (restock) {
        await adjustStock(conn, p.variant_id, Number(qty) * Number(p.qty), { allowNegative: true, branchId });
        await giveBackBatches(conn, item.id, p.variant_id, Number(qty) * Number(p.qty));
      }
    }
    return [];
  }
  if (restock) {
    await adjustStock(conn, item.variant_id, Number(qty), { allowNegative: true, branchId });
    await giveBackBatches(conn, item.id, item.variant_id, qty);
  }
  if (info.track_serial) {
    let back = cleanSerials(serials);
    const sold = (await conn.q("SELECT serial FROM variant_serials WHERE sale_item_id = ? AND status = 'sold' ORDER BY id DESC", [item.id])).map((r) => r.serial);
    if (back.length) {
      const bad = back.find((s) => !sold.includes(s));
      if (bad) throw badRequest(`Serial ${bad} was not sold on this invoice line`);
    } else back = sold.slice(0, Number(qty));
    if (back.length !== Number(qty)) throw badRequest(`${info.name}: choose ${qty} serial number${Number(qty) > 1 ? 's' : ''} to take back`);
    // Restocked → sellable again. Not restocked (damaged) → no longer on the customer's invoice, but not in stock either.
    for (const s of back) {
      await conn.query(`UPDATE variant_serials SET status = ?, sale_id = NULL, sale_item_id = NULL, sold_at = ${restock ? 'NULL' : 'sold_at'}, warranty_until = NULL WHERE serial = ?`,
        [restock ? 'in_stock' : 'sold', s]);
    }
    return back;
  }
  return [];
}

/** Goods bought: stock + optional batch + serials. */
export async function purchaseIn(conn, { info, qty, purchaseId, serials, batchNo, expiryDate }) {
  if (info.kind !== 'standard') throw badRequest(`${info.name} is a ${info.kind} — buy the products it is made of instead`);
  await adjustStock(conn, info.id, Number(qty), { allowNegative: true });
  await addBatch(conn, info.id, { batchNo, expiryDate, qty, purchaseId });
  if (info.track_serial) {
    const list = cleanSerials(serials);
    if (list.length !== Number(qty)) throw badRequest(`${info.name}: enter ${qty} serial number${Number(qty) > 1 ? 's' : ''} (got ${list.length})`);
    await addSerials(conn, info.id, list, { purchaseId });
    return list;
  }
  return [];
}
