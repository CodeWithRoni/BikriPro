import { query, one, transaction } from '../config/db.js';
import { asyncHandler, requireFields, badRequest, notFound, paging } from '../utils/http.js';
import { logActivity } from '../utils/activity.js';
import { saveProductImage, deleteUpload, normaliseProductImage } from '../services/image.service.js';
import { addBatch, addSerials, cleanSerials } from '../services/items.service.js';
import * as settings from '../services/settings.service.js';

// ---------- Categories (with sub-categories) & brands ----------
const clean = (v) => (v === undefined || v === null ? null : String(v).trim() || null);
const dupe = (e, what) => {
  if (e?.code === '23505') throw badRequest(`${what} already exists`);
  throw e;
};

export const categories = {
  /** Flat list; parent_id = null for main categories. ?parent=main|sub|<id> */
  list: asyncHandler(async (req, res) => {
    const where = [];
    const params = [];
    if (req.query.parent === 'main') where.push('t.parent_id IS NULL');
    else if (req.query.parent === 'sub') where.push('t.parent_id IS NOT NULL');
    else if (req.query.parent) { where.push('t.parent_id = ?'); params.push(req.query.parent); }
    res.json(await query(
      `SELECT t.*, pc.name AS parent_name,
        (SELECT COUNT(*) FROM products p WHERE p.category_id = t.id AND p.is_active) AS product_count,
        (SELECT COUNT(*) FROM categories s WHERE s.parent_id = t.id) AS sub_count
       FROM categories t LEFT JOIN categories pc ON pc.id = t.parent_id
       ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
       ORDER BY COALESCE(pc.name, t.name), t.parent_id NULLS FIRST, t.name`, params));
  }),
  create: asyncHandler(async (req, res) => {
    requireFields(req.body, ['name']);
    const name = req.body.name.trim();
    const parentId = req.body.parent_id || null;
    if (parentId && (await one('SELECT parent_id FROM categories WHERE id = ?', [parentId]))?.parent_id) throw badRequest('A sub-category cannot have its own sub-category');
    const r = await query('INSERT INTO categories (name, parent_id) VALUES (?, ?)', [name, parentId]).catch((e) => dupe(e, 'This category'));
    await logActivity(req, 'categories', 'create', r.insertId, name);
    res.status(201).json({ id: r.insertId, name, parent_id: parentId });
  }),
  update: asyncHandler(async (req, res) => {
    requireFields(req.body, ['name']);
    const parentId = req.body.parent_id || null;
    if (parentId && Number(parentId) === Number(req.params.id)) throw badRequest('A category cannot be its own parent');
    if (parentId && (await one('SELECT COUNT(*) AS n FROM categories WHERE parent_id = ?', [req.params.id])).n > 0) throw badRequest('This category has sub-categories, so it must stay a main category');
    await query('UPDATE categories SET name = ?, parent_id = ? WHERE id = ?', [req.body.name.trim(), parentId, req.params.id]).catch((e) => dupe(e, 'This category'));
    await logActivity(req, 'categories', 'update', req.params.id, req.body.name);
    res.json({ message: 'Updated' });
  }),
  remove: asyncHandler(async (req, res) => {
    await query('DELETE FROM categories WHERE id = ?', [req.params.id]); // products & sub-categories → set null (FK)
    await logActivity(req, 'categories', 'delete', req.params.id);
    res.json({ message: 'Deleted' });
  }),
};

export const brands = {
  list: asyncHandler(async (req, res) => {
    res.json(await query('SELECT t.*, (SELECT COUNT(*) FROM products p WHERE p.brand_id = t.id AND p.is_active) AS product_count FROM brands t ORDER BY t.name'));
  }),
  create: asyncHandler(async (req, res) => {
    requireFields(req.body, ['name']);
    const r = await query('INSERT INTO brands (name) VALUES (?)', [req.body.name.trim()]).catch((e) => dupe(e, 'This brand'));
    await logActivity(req, 'brands', 'create', r.insertId, req.body.name);
    res.status(201).json({ id: r.insertId, name: req.body.name.trim() });
  }),
  update: asyncHandler(async (req, res) => {
    requireFields(req.body, ['name']);
    await query('UPDATE brands SET name = ? WHERE id = ?', [req.body.name.trim(), req.params.id]).catch((e) => dupe(e, 'This brand'));
    await logActivity(req, 'brands', 'update', req.params.id, req.body.name);
    res.json({ message: 'Updated' });
  }),
  remove: asyncHandler(async (req, res) => {
    await query('DELETE FROM brands WHERE id = ?', [req.params.id]);
    await logActivity(req, 'brands', 'delete', req.params.id);
    res.json({ message: 'Deleted' });
  }),
};

// ---------- Product Setup: unit types, colours, sizes, variation sets ----------
const KINDS = ['unit', 'color', 'size', 'variation'];
const kindOf = (k) => {
  if (!KINDS.includes(k)) throw badRequest('Unknown setup type');
  return k;
};
const normValue = (kind, v) => {
  const s = clean(v);
  if (!s) return null;
  if (kind === 'color') return /^#[0-9a-f]{6}$/i.test(s) ? s.toLowerCase() : null;
  if (kind === 'variation') return s.split(',').map((x) => x.trim()).filter(Boolean).join(', ') || null;
  return s.slice(0, 20);
};

export const attributes = {
  /** GET /product-attributes → { unit: [...], color: [...], size: [...], variation: [...] } */
  all: asyncHandler(async (req, res) => {
    const rows = await query('SELECT id, kind, name, value, sort_order FROM product_attributes ORDER BY kind, sort_order, id');
    const out = Object.fromEntries(KINDS.map((k) => [k, []]));
    for (const r of rows) out[r.kind].push(r);
    res.json(out);
  }),
  create: asyncHandler(async (req, res) => {
    const kind = kindOf(req.params.kind);
    requireFields(req.body, ['name']);
    if (kind === 'variation' && !normValue(kind, req.body.value)) throw badRequest('Enter the values, e.g. S, M, L, XL');
    const [{ next }] = await query('SELECT COALESCE(MAX(sort_order), 0) + 1 AS next FROM product_attributes WHERE kind = ?', [kind]);
    const r = await query('INSERT INTO product_attributes (kind, name, value, sort_order) VALUES (?, ?, ?, ?)',
      [kind, req.body.name.trim(), normValue(kind, req.body.value), next]).catch((e) => dupe(e, `"${req.body.name.trim()}"`));
    await logActivity(req, 'product_setup', 'create', r.insertId, `${kind}: ${req.body.name}`);
    res.status(201).json({ id: r.insertId });
  }),
  update: asyncHandler(async (req, res) => {
    const kind = kindOf(req.params.kind);
    requireFields(req.body, ['name']);
    if (kind === 'variation' && !normValue(kind, req.body.value)) throw badRequest('Enter the values, e.g. S, M, L, XL');
    await query('UPDATE product_attributes SET name = ?, value = ? WHERE id = ? AND kind = ?',
      [req.body.name.trim(), normValue(kind, req.body.value), req.params.id, kind]).catch((e) => dupe(e, `"${req.body.name.trim()}"`));
    await logActivity(req, 'product_setup', 'update', req.params.id, `${kind}: ${req.body.name}`);
    res.json({ message: 'Updated' });
  }),
  remove: asyncHandler(async (req, res) => {
    const kind = kindOf(req.params.kind);
    await query('DELETE FROM product_attributes WHERE id = ? AND kind = ?', [req.params.id, kind]);
    await logActivity(req, 'product_setup', 'delete', req.params.id, kind);
    res.json({ message: 'Deleted' });
  }),
};

// ---------- Products ----------
const VARIANT_COLS = `v.id AS variant_id, v.sku, v.barcode, v.size, v.color, v.expiry_date, v.batch_no, v.purchase_price, v.retail_price, v.wholesale_price,
  bp_item_stock(v.id, @BRANCH) AS stock_qty, v.low_stock_alert, v.reorder_qty,
  (SELECT pi.path FROM product_images pi WHERE pi.product_id = p.id AND pi.color IS NOT NULL AND pi.color = v.color ORDER BY pi.sort_order, pi.id LIMIT 1) AS variant_image`;
const PRODUCT_COLS = `p.id AS product_id, p.name, p.image_path, p.is_favorite, p.unit, c.name AS category, b.name AS brand, p.category_id, p.brand_id,
  p.kind, p.track_serial, p.warranty_months, p.pack_name, p.pack_qty, p.pack_price, p.pack_barcode, p.custom`;

/**
 * GET /products — variant-level list (one row per sellable SKU).
 * Filters: q (name/sku/barcode), category_id, brand_id, low_stock=1, active
 */
export const list = asyncHandler(async (req, res) => {
  const { limit, offset, page } = paging(req.query, 50);
  const qs = req.query;
  const where = ['p.is_active = true', 'v.is_active = true'];
  const params = [];
  const many = (v) => String(v).split(',').map((x) => x.trim()).filter(Boolean);
  if (qs.q) {
    where.push(`(p.name ILIKE ? OR v.sku ILIKE ? OR v.barcode = ? OR b.name ILIKE ? OR p.pack_barcode = ? OR p.custom::text ILIKE ?
      OR EXISTS (SELECT 1 FROM variant_serials vs WHERE vs.variant_id = v.id AND vs.serial = ?))`);
    const like = `%${qs.q}%`;
    params.push(like, like, qs.q, like, qs.q, like, qs.q);
  }
  if (['standard', 'service', 'bundle'].includes(qs.kind)) { where.push('p.kind = ?'); params.push(qs.kind); }
  if (qs.supplier_id) { where.push('p.supplier_id = ?'); params.push(qs.supplier_id); }
  // A main category also matches products filed under its sub-categories
  if (qs.subcategory_id) { where.push('p.category_id = ?'); params.push(qs.subcategory_id); }
  else if (qs.category_id) { where.push('p.category_id IN (SELECT id FROM categories WHERE id = ? OR parent_id = ?)'); params.push(qs.category_id, qs.category_id); }
  if (qs.brand_id) { where.push('p.brand_id = ?'); params.push(qs.brand_id); }
  if (qs.size) { where.push('v.size IN (?)'); params.push(many(qs.size)); }
  if (qs.color) { where.push('v.color IN (?)'); params.push(many(qs.color)); }
  if (qs.unit) { where.push('p.unit = ?'); params.push(qs.unit); }
  if (qs.expiry === 'expired') where.push('v.expiry_date IS NOT NULL AND v.expiry_date < bp_today()');
  else if (qs.expiry === 'soon') { where.push('v.expiry_date IS NOT NULL AND v.expiry_date >= bp_today() AND v.expiry_date <= bp_today() + ?::int'); params.push(Math.max(1, Number(qs.expiry_days) || 30)); }
  const stock = qs.stock || (qs.low_stock === '1' ? 'alert' : '');
  if (stock) where.push("p.kind = 'standard'"); // services / bundles have no stock of their own
  if (stock === 'alert') where.push('bp_stock(v.id, @BRANCH) <= v.low_stock_alert'); // legacy low_stock=1: low or out
  else if (stock === 'in') where.push('bp_stock(v.id, @BRANCH) > v.low_stock_alert');
  else if (stock === 'low') where.push('bp_stock(v.id, @BRANCH) > 0 AND bp_stock(v.id, @BRANCH) <= v.low_stock_alert');
  else if (stock === 'out') where.push('bp_stock(v.id, @BRANCH) <= 0');
  if (qs.price === 'unset') where.push('v.retail_price IS NULL');
  if (qs.min_price !== undefined && qs.min_price !== '') { where.push('v.retail_price >= ?'); params.push(Number(qs.min_price)); }
  if (qs.max_price !== undefined && qs.max_price !== '') { where.push('v.retail_price <= ?'); params.push(Number(qs.max_price)); }
  if (qs.favorite === '1') where.push('p.is_favorite = true');
  const SORTS = {
    name: 'p.name, v.size, v.color', newest: 'v.id DESC', price_asc: 'v.retail_price ASC NULLS LAST, p.name',
    price_desc: 'v.retail_price DESC NULLS LAST, p.name', stock_asc: 'bp_stock(v.id, @BRANCH) ASC, p.name', stock_desc: 'bp_stock(v.id, @BRANCH) DESC, p.name',
  };
  const order = SORTS[qs.sort] || SORTS.name;
  const base = `FROM product_variants v JOIN products p ON p.id = v.product_id
    LEFT JOIN categories c ON c.id = p.category_id LEFT JOIN brands b ON b.id = p.brand_id
    WHERE ${where.join(' AND ')}`;
  const [summary] = await query(`SELECT COUNT(*) AS total, COUNT(DISTINCT p.id) AS products,
      COALESCE(SUM(GREATEST(bp_stock(v.id, @BRANCH), 0)), 0) AS stock_qty,
      COALESCE(SUM(GREATEST(bp_stock(v.id, @BRANCH), 0) * v.purchase_price), 0) AS stock_value ${base}`, params);
  const rows = await query(`SELECT ${PRODUCT_COLS}, pc.name AS parent_category, ${VARIANT_COLS} ${base.replace('LEFT JOIN brands b', 'LEFT JOIN categories pc ON pc.id = c.parent_id LEFT JOIN brands b')} ORDER BY ${order} LIMIT ? OFFSET ?`, [...params, limit, offset]);
  res.json({ data: rows, total: summary.total, page, limit, summary });
});

/** GET /products/facets — values in use, for the filter bar */
export const facets = asyncHandler(async (req, res) => {
  const [sizes, colors, price] = await Promise.all([
    query(`SELECT v.size AS name, COUNT(*) AS n, COUNT(DISTINCT p.id) AS product_count FROM product_variants v JOIN products p ON p.id = v.product_id
      WHERE p.is_active AND v.is_active AND COALESCE(v.size, '') <> '' GROUP BY v.size ORDER BY v.size`),
    query(`SELECT v.color AS name, COUNT(*) AS n FROM product_variants v JOIN products p ON p.id = v.product_id
      WHERE p.is_active AND v.is_active AND COALESCE(v.color, '') <> '' GROUP BY v.color ORDER BY v.color`),
    one(`SELECT COALESCE(MIN(v.retail_price), 0) AS min, COALESCE(MAX(v.retail_price), 0) AS max FROM product_variants v
      JOIN products p ON p.id = v.product_id WHERE p.is_active AND v.is_active`),
  ]);
  res.json({ sizes, colors, price });
});

const ROW_SQL = `SELECT ${PRODUCT_COLS}, ${VARIANT_COLS} FROM product_variants v JOIN products p ON p.id = v.product_id
  LEFT JOIN categories c ON c.id = p.category_id LEFT JOIN brands b ON b.id = p.brand_id`;

/**
 * GET /products/lookup/:code — what a scan means:
 *   a variant's barcode / SKU · a pack barcode (Box of 12 → qty 12, pack price) · a serial / IMEI number
 *   (that piece) · a weighing-scale label (Shop Setup: prefix + item code + weight or price) → qty.
 */
export const lookup = asyncHandler(async (req, res) => {
  const code = String(req.params.code || '').trim();
  const active = 'v.is_active = true AND p.is_active = true';
  let row = await one(`${ROW_SQL} WHERE (v.barcode = ? OR v.sku = ?) AND ${active} LIMIT 1`, [code, code]);
  if (row) return res.json(row);
  row = await one(`${ROW_SQL} WHERE p.pack_barcode = ? AND ${active} ORDER BY v.id LIMIT 1`, [code]);
  if (row) return res.json({ ...row, scan: { kind: 'pack', qty: Number(row.pack_qty), price: row.pack_price === null ? null : Number(row.pack_price) } });
  const sn = await one(`SELECT vs.serial, vs.status, vs.warranty_until, vs.variant_id FROM variant_serials vs WHERE vs.serial = ?`, [code]);
  if (sn) {
    row = await one(`${ROW_SQL} WHERE v.id = ?`, [sn.variant_id]);
    if (row) return res.json({ ...row, scan: { kind: 'serial', serial: sn.serial, status: sn.status, warranty_until: sn.warranty_until } });
  }
  // Weighing-scale label: <prefix><item code 5><value 5><check digit> (EAN-13)
  const s = await settings.getAll();
  const prefix = String(s.scale_prefix || '2');
  if (s.scale_barcode === '1' && /^\d{13}$/.test(code) && code.startsWith(prefix)) {
    const item = code.slice(prefix.length, prefix.length + 5);
    const value = Number(code.slice(prefix.length + 5, prefix.length + 10));
    row = await one(`${ROW_SQL} WHERE (v.barcode = ? OR v.sku = ? OR ltrim(v.barcode, '0') = ltrim(?, '0')) AND ${active} LIMIT 1`, [item, item, item]);
    if (row) {
      if (s.scale_mode === 'price') {
        const price = value / 10 ** (Number(s.scale_price_decimals) || 0);
        const unit = Number(row.retail_price) || 0;
        if (!unit) throw badRequest(`${row.name} has no price per ${row.unit}`);
        return res.json({ ...row, scan: { kind: 'scale', qty: Math.round((price / unit) * 1000) / 1000, price } });
      }
      return res.json({ ...row, scan: { kind: 'scale', qty: value / 1000 } });
    }
  }
  throw notFound('No product with this barcode/SKU');
});

/** GET /products/similar?name= — products whose name has all these words (warn before a duplicate). */
export const similar = asyncHandler(async (req, res) => {
  const words = String(req.query.name || '').toLowerCase().split(/\s+/).filter((w) => w.length > 1).slice(0, 6);
  if (!words.length) return res.json([]);
  const rows = await query(`SELECT p.id, p.name, c.name AS category, (SELECT COUNT(*) FROM product_variants v WHERE v.product_id = p.id AND v.is_active) AS variants
    FROM products p LEFT JOIN categories c ON c.id = p.category_id
    WHERE p.is_active AND ${words.map(() => 'p.name ILIKE ?').join(' AND ')} ${req.query.except ? 'AND p.id <> ?' : ''} ORDER BY p.name LIMIT 5`,
  [...words.map((w) => `%${w}%`), ...(req.query.except ? [req.query.except] : [])]);
  res.json(rows);
});

/** GET /products/pos-grid — Recent, Best Selling and Favourite products for the POS */
export const posGrid = asyncHandler(async (req, res) => {
  const join = `FROM product_variants v JOIN products p ON p.id = v.product_id
    LEFT JOIN categories c ON c.id = p.category_id LEFT JOIN brands b ON b.id = p.brand_id`;
  const active = 'p.is_active = true AND v.is_active = true';
  const [recent, best, favorite] = await Promise.all([
    query(`SELECT ${PRODUCT_COLS}, ${VARIANT_COLS} ${join}
      JOIN (SELECT si.variant_id, MAX(s.sale_date) AS last_sold FROM sale_items si JOIN sales s ON s.id = si.sale_id AND s.status <> 'cancelled'
            GROUP BY si.variant_id ORDER BY last_sold DESC LIMIT 24) r ON r.variant_id = v.id
      WHERE ${active} ORDER BY r.last_sold DESC`),
    query(`SELECT ${PRODUCT_COLS}, ${VARIANT_COLS}, bs.sold ${join}
      JOIN (SELECT si.variant_id, SUM(si.qty - si.returned_qty) AS sold FROM sale_items si JOIN sales s ON s.id = si.sale_id AND s.status <> 'cancelled'
            WHERE s.sale_date >= (bp_today() - 90) GROUP BY si.variant_id ORDER BY sold DESC LIMIT 24) bs ON bs.variant_id = v.id
      WHERE ${active} ORDER BY bs.sold DESC`),
    query(`SELECT ${PRODUCT_COLS}, ${VARIANT_COLS} ${join} WHERE ${active} AND p.is_favorite = true ORDER BY p.name LIMIT 48`),
  ]);
  // New shop with no sales yet: show newest products as "recent"
  const recentOut = recent.length ? recent
    : await query(`SELECT ${PRODUCT_COLS}, ${VARIANT_COLS} ${join} WHERE ${active} ORDER BY v.id DESC LIMIT 24`);
  res.json({ recent: recentOut, best_selling: best, favorite });
});

export const get = asyncHandler(async (req, res) => {
  const p = await one(`SELECT p.*, c.name AS category, b.name AS brand FROM products p
    LEFT JOIN categories c ON c.id = p.category_id LEFT JOIN brands b ON b.id = p.brand_id WHERE p.id = ?`, [req.params.id]);
  if (!p) throw notFound('Product not found');
  p.variants = await query('SELECT *, bp_item_stock(id, @BRANCH) AS stock_here FROM product_variants WHERE product_id = ? AND is_active = true ORDER BY id', [p.id]);
  p.images = await query('SELECT id, path, color, sort_order FROM product_images WHERE product_id = ? ORDER BY sort_order, id', [p.id]);
  p.bundle = await query(`SELECT bi.variant_id, bi.qty, p2.name, v2.size, v2.color, v2.sku, v2.purchase_price, v2.retail_price, bp_stock(v2.id, @BRANCH) AS stock_qty
    FROM bundle_items bi JOIN product_variants v2 ON v2.id = bi.variant_id JOIN products p2 ON p2.id = v2.product_id WHERE bi.product_id = ? ORDER BY bi.id`, [p.id]);
  p.supplier_name = p.supplier_id ? (await one('SELECT name FROM suppliers WHERE id = ?', [p.supplier_id]))?.name : null;
  res.json(p);
});

/** Accepts JSON or multipart (field "data" = JSON string, file field "image"). */
function parseBody(req) {
  if (req.body && typeof req.body.data === 'string') {
    try { return JSON.parse(req.body.data); } catch { throw badRequest('Invalid product data'); }
  }
  return req.body || {};
}

async function genSku(conn, name) {
  const base = String(name).replace(/[^A-Za-z0-9]/g, '').slice(0, 4).toUpperCase() || 'ITEM';
  const [{ n }] = await conn.q('SELECT COUNT(*) + 1 AS n FROM product_variants');
  let sku = `${base}-${String(n).padStart(5, '0')}`;
  while (await conn.one('SELECT id FROM product_variants WHERE sku = ?', [sku])) sku = `${base}-${Math.floor(Math.random() * 1e6)}`;
  return sku;
}

/** The product-level fields (kind, pack, serials, warranty, custom fields, supplier), checked. */
function productExtras(body, old = {}) {
  const pick = (k) => (body[k] === undefined ? old[k] : body[k]);
  const kind = ['standard', 'service', 'bundle'].includes(pick('kind')) ? pick('kind') : 'standard';
  const packQty = Number(pick('pack_qty')) || null;
  const pack = kind === 'standard' && packQty > 1;
  let custom = pick('custom') || {};
  if (typeof custom === 'string') { try { custom = JSON.parse(custom); } catch { custom = {}; } }
  custom = Object.fromEntries(Object.entries(custom).map(([k, v]) => [String(k).slice(0, 40), String(v ?? '').trim().slice(0, 200)]).filter(([k, v]) => k && v));
  return {
    kind,
    pack_name: pack ? String(pick('pack_name') || 'Box').trim().slice(0, 30) : null,
    pack_qty: pack ? packQty : null,
    pack_barcode: pack && pick('pack_barcode') ? String(pick('pack_barcode')).trim().slice(0, 60) : null,
    pack_price: pack && pick('pack_price') !== '' && pick('pack_price') != null ? Number(pick('pack_price')) : null,
    track_serial: kind === 'standard' && !!pick('track_serial'),
    warranty_months: kind === 'service' ? 0 : Math.max(0, Math.min(240, Number(pick('warranty_months')) || 0)),
    custom: JSON.stringify(custom),
    supplier_id: pick('supplier_id') || null,
  };
}
const EXTRA_COLS = ['kind', 'pack_name', 'pack_qty', 'pack_barcode', 'pack_price', 'track_serial', 'warranty_months', 'custom', 'supplier_id'];

/** A bundle's parts: [{ variant_id, qty }] — normal products only, not itself. */
async function saveBundle(conn, productId, items) {
  await conn.query('DELETE FROM bundle_items WHERE product_id = ?', [productId]);
  const list = (Array.isArray(items) ? items : []).filter((x) => x.variant_id && Number(x.qty) > 0);
  if (!list.length) throw badRequest('Add the products this bundle is made of');
  for (const x of list) {
    const v = await conn.one('SELECT v.id, p.kind, p.id AS pid, p.track_serial FROM product_variants v JOIN products p ON p.id = v.product_id WHERE v.id = ?', [x.variant_id]);
    if (!v) throw badRequest('A product in the bundle was not found');
    if (Number(v.pid) === Number(productId) || v.kind !== 'standard') throw badRequest('A bundle can only contain normal products');
    if (v.track_serial) throw badRequest('Products with serial numbers cannot go in a bundle');
    await conn.query('INSERT INTO bundle_items (product_id, variant_id, qty) VALUES (?,?,?) ON CONFLICT (product_id, variant_id) DO UPDATE SET qty = EXCLUDED.qty', [productId, x.variant_id, Number(x.qty)]);
  }
}

async function upsertVariants(conn, productId, productName, variants, userId, extras = {}) {
  const keepIds = [];
  const stockless = extras.kind && extras.kind !== 'standard';
  for (const v of variants) {
    const vals = {
      size: v.size || null, color: v.color || null,
      purchase_price: Number(v.purchase_price) || 0,
      retail_price: v.retail_price === '' || v.retail_price === null || v.retail_price === undefined ? null : Number(v.retail_price),
      wholesale_price: v.wholesale_price === '' || v.wholesale_price === null || v.wholesale_price === undefined ? null : Number(v.wholesale_price),
      low_stock_alert: v.low_stock_alert === undefined ? 3 : Number(v.low_stock_alert),
      barcode: v.barcode ? String(v.barcode).trim() : null,
      expiry_date: /^\d{4}-\d{2}-\d{2}$/.test(String(v.expiry_date || '').slice(0, 10)) ? String(v.expiry_date).slice(0, 10) : null,
      batch_no: v.batch_no ? String(v.batch_no).trim().slice(0, 60) : null,
      reorder_qty: Number(v.reorder_qty) > 0 ? Number(v.reorder_qty) : null,
    };
    if (v.id) {
      const old = await conn.one('SELECT * FROM product_variants WHERE id = ? AND product_id = ?', [v.id, productId]);
      if (!old) throw badRequest(`Variant ${v.id} does not belong to this product`);
      await conn.query(
        `UPDATE product_variants SET sku=?, barcode=?, size=?, color=?, purchase_price=?, retail_price=?, wholesale_price=?, low_stock_alert=?, expiry_date=?, batch_no=?, reorder_qty=? WHERE id=?`,
        [v.sku || old.sku, vals.barcode, vals.size, vals.color, vals.purchase_price, vals.retail_price, vals.wholesale_price, vals.low_stock_alert, vals.expiry_date, vals.batch_no, vals.reorder_qty, v.id]
      );
      if (old.purchase_price !== vals.purchase_price || old.retail_price !== vals.retail_price || old.wholesale_price !== vals.wholesale_price) {
        await conn.query(
          `INSERT INTO price_history (variant_id, old_purchase_price, new_purchase_price, old_retail_price, new_retail_price, old_wholesale_price, new_wholesale_price, user_id)
           VALUES (?,?,?,?,?,?,?,?)`,
          [v.id, old.purchase_price, vals.purchase_price, old.retail_price, vals.retail_price, old.wholesale_price, vals.wholesale_price, userId]
        );
      }
      keepIds.push(Number(v.id));
    } else {
      const sku = v.sku ? String(v.sku).trim() : await genSku(conn, productName);
      const serials = extras.track_serial ? cleanSerials(v.serials) : [];
      const opening = stockless ? 0 : (extras.track_serial ? serials.length : Number(v.opening_stock) || 0);
      if (opening < 0) throw badRequest('Opening stock cannot be negative');
      const r = await conn.q(
        `INSERT INTO product_variants (product_id, sku, barcode, size, color, purchase_price, retail_price, wholesale_price, stock_qty, low_stock_alert, expiry_date, batch_no, reorder_qty)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        [productId, sku, vals.barcode || sku, vals.size, vals.color, vals.purchase_price, vals.retail_price, vals.wholesale_price,
          opening, vals.low_stock_alert, vals.expiry_date, vals.batch_no, vals.reorder_qty]
      );
      if (opening > 0) await addBatch(conn, r.insertId, { batchNo: vals.batch_no, expiryDate: vals.expiry_date, qty: opening });
      if (serials.length) await addSerials(conn, r.insertId, serials);
      keepIds.push(r.insertId);
    }
  }
  return keepIds;
}

export const create = asyncHandler(async (req, res) => {
  const body = parseBody(req);
  requireFields(body, ['name']);
  const variants = Array.isArray(body.variants) && body.variants.length ? body.variants : [{}];
  const imagePath = req.file ? await saveProductImage(req.file.buffer) : null;
  const id = await transaction(async (conn) => {
    const ex = productExtras(body);
    const r = await conn.q(
      `INSERT INTO products (name, category_id, brand_id, description, unit, image_path, is_favorite, ${EXTRA_COLS.join(', ')}) VALUES (?,?,?,?,?,?,?,${EXTRA_COLS.map(() => '?').join(',')})`,
      [body.name.trim(), body.category_id || null, body.brand_id || null, body.description || null, body.unit || 'pcs', imagePath, body.is_favorite ? 1 : 0,
        ...EXTRA_COLS.map((k) => ex[k])]
    );
    await upsertVariants(conn, r.insertId, body.name, ex.kind === 'bundle' ? variants.slice(0, 1) : variants, req.user.id, ex);
    if (ex.kind === 'bundle') await saveBundle(conn, r.insertId, body.bundle);
    return r.insertId;
  }).catch(async (e) => { await deleteUpload(imagePath); throw e; });
  await logActivity(req, 'products', 'create', id, { name: body.name, variants: variants.length });
  res.status(201).json({ id, image_path: imagePath });
});

export const update = asyncHandler(async (req, res) => {
  const id = Number(req.params.id);
  const body = parseBody(req);
  const existing = await one('SELECT * FROM products WHERE id = ?', [id]);
  if (!existing) throw notFound('Product not found');
  let imagePath = existing.image_path;
  if (req.file) imagePath = await saveProductImage(req.file.buffer);
  else if (body.remove_image) imagePath = null;

  await transaction(async (conn) => {
    const ex = productExtras(body, existing);
    if (ex.kind !== existing.kind) {
      const moved = await conn.one(`SELECT (SELECT COUNT(*) FROM sale_items si JOIN product_variants v ON v.id = si.variant_id WHERE v.product_id = ?)
        + (SELECT COUNT(*) FROM purchase_items pi JOIN product_variants v ON v.id = pi.variant_id WHERE v.product_id = ?) AS n`, [id, id]);
      if (Number(moved.n) > 0) throw badRequest('This product has sales or purchases — its type cannot change. Make a new product instead.');
    }
    if (existing.track_serial && !ex.track_serial && await conn.one("SELECT 1 FROM variant_serials vs JOIN product_variants v ON v.id = vs.variant_id WHERE v.product_id = ? AND vs.status = 'in_stock' LIMIT 1", [id])) {
      throw badRequest('Serial numbers are in stock for this product — sell or remove them before turning serials off');
    }
    await conn.query(
      `UPDATE products SET name=?, category_id=?, brand_id=?, description=?, unit=?, image_path=?, is_favorite=?, ${EXTRA_COLS.map((k) => `${k}=?`).join(', ')} WHERE id=?`,
      [body.name ?? existing.name, body.category_id ?? existing.category_id, body.brand_id ?? existing.brand_id,
        body.description ?? existing.description, body.unit ?? existing.unit, imagePath,
        body.is_favorite === undefined ? existing.is_favorite : (body.is_favorite ? 1 : 0), ...EXTRA_COLS.map((k) => ex[k]), id]
    );
    if (ex.kind === 'bundle' && body.bundle !== undefined) await saveBundle(conn, id, body.bundle);
    if (Array.isArray(body.variants)) {
      const keep = await upsertVariants(conn, id, body.name ?? existing.name, ex.kind === 'bundle' ? body.variants.slice(0, 1) : body.variants, req.user.id, ex);
      // Variants removed in the form are deactivated (history keeps referencing them)
      await conn.query(`UPDATE product_variants SET is_active = false WHERE product_id = ? ${keep.length ? 'AND id NOT IN (?)' : ''}`, keep.length ? [id, keep] : [id]);
    }
  });
  if (imagePath !== existing.image_path) await deleteIfUnused(existing.image_path);
  await logActivity(req, 'products', 'update', id, { name: body.name ?? existing.name });
  res.json({ message: 'Product updated', image_path: imagePath });
});

export const toggleFavorite = asyncHandler(async (req, res) => {
  await query('UPDATE products SET is_favorite = NOT is_favorite WHERE id = ?', [req.params.id]);
  const p = await one('SELECT is_favorite FROM products WHERE id = ?', [req.params.id]);
  res.json({ is_favorite: p?.is_favorite });
});

export const remove = asyncHandler(async (req, res) => {
  await query('UPDATE products SET is_active = false WHERE id = ?', [req.params.id]);
  await logActivity(req, 'products', 'delete', req.params.id);
  res.json({ message: 'Product archived' });
});

/** POST /products/image-preview — returns the processed 500x500 image (for testing the engine). */
export const imagePreview = asyncHandler(async (req, res) => {
  if (!req.file) throw badRequest('No image uploaded');
  const out = await normaliseProductImage(req.file.buffer);
  if (!out) throw badRequest('Image preview runs in the app on this server');
  res.set('Content-Type', 'image/webp').send(out);
});

// ---------- More photos ----------
/** A copied product shares its photos: delete the file only when nothing uses it any more. */
async function deleteIfUnused(path) {
  if (!path) return;
  const used = await one('SELECT (SELECT COUNT(*) FROM products WHERE image_path = ?) + (SELECT COUNT(*) FROM product_images WHERE path = ?) AS n', [path, path]);
  if (!Number(used.n)) await deleteUpload(path);
}

/** POST /products/:id/images (multipart "image", optional "color") */
export const addImage = asyncHandler(async (req, res) => {
  if (!req.file) throw badRequest('No image uploaded');
  const p = await one('SELECT id, image_path FROM products WHERE id = ?', [req.params.id]);
  if (!p) throw notFound('Product not found');
  let n = await one('SELECT COUNT(*)::int AS n FROM product_images WHERE product_id = ?', [p.id]);
  if (!n.n && p.image_path) { // photo from before the gallery: it becomes photo 1
    await query('INSERT INTO product_images (product_id, path, sort_order) VALUES (?,?,0)', [p.id, p.image_path]);
    n = { n: 1 };
  }
  if (n.n >= 12) throw badRequest('Up to 12 photos per product');
  const path = await saveProductImage(req.file.buffer);
  const color = req.body?.color ? String(req.body.color).trim().slice(0, 60) : null;
  const r = await one('INSERT INTO product_images (product_id, path, color, sort_order) VALUES (?,?,?,?) RETURNING id', [p.id, path, color, n.n]);
  if (!p.image_path) await query('UPDATE products SET image_path = ? WHERE id = ?', [path, p.id]);
  res.status(201).json({ id: r.id, path, color, sort_order: n.n });
});

/** PUT /products/:id/images { order: [imageId…], colors?: { imageId: colour } } — first photo becomes the main one */
export const arrangeImages = asyncHandler(async (req, res) => {
  const id = Number(req.params.id);
  const order = (req.body?.order || []).map(Number);
  const colors = req.body?.colors || {};
  await transaction(async (conn) => {
    for (const [i, imgId] of order.entries()) await conn.query('UPDATE product_images SET sort_order = ? WHERE id = ? AND product_id = ?', [i, imgId, id]);
    for (const [imgId, c] of Object.entries(colors)) await conn.query('UPDATE product_images SET color = ? WHERE id = ? AND product_id = ?', [c ? String(c).slice(0, 60) : null, imgId, id]);
    const first = await conn.one('SELECT path FROM product_images WHERE product_id = ? ORDER BY sort_order, id LIMIT 1', [id]);
    if (first) await conn.query('UPDATE products SET image_path = ? WHERE id = ?', [first.path, id]);
  });
  res.json(await query('SELECT id, path, color, sort_order FROM product_images WHERE product_id = ? ORDER BY sort_order, id', [id]));
});

/** DELETE /products/:id/images/:imageId */
export const removeImage = asyncHandler(async (req, res) => {
  const img = await one('SELECT * FROM product_images WHERE id = ? AND product_id = ?', [req.params.imageId, req.params.id]);
  if (!img) throw notFound('Photo not found');
  await query('DELETE FROM product_images WHERE id = ?', [img.id]);
  const p = await one('SELECT image_path FROM products WHERE id = ?', [img.product_id]);
  if (p?.image_path === img.path) {
    const next = await one('SELECT path FROM product_images WHERE product_id = ? ORDER BY sort_order, id LIMIT 1', [img.product_id]);
    await query('UPDATE products SET image_path = ? WHERE id = ?', [next?.path || null, img.product_id]);
  }
  await deleteIfUnused(img.path);
  res.json({ message: 'Photo removed' });
});

// ---------- Copy a product ----------
/** POST /products/:id/duplicate — same details and prices, new SKUs, no stock, no barcodes */
export const duplicate = asyncHandler(async (req, res) => {
  const src = await one('SELECT * FROM products WHERE id = ?', [req.params.id]);
  if (!src) throw notFound('Product not found');
  const name = String(req.body?.name || `${src.name} (copy)`).trim();
  const id = await transaction(async (conn) => {
    const r = await conn.q(
      `INSERT INTO products (name, category_id, brand_id, description, unit, image_path, is_favorite, kind, pack_name, pack_qty, pack_price, track_serial, warranty_months, custom, supplier_id)
       VALUES (?,?,?,?,?,?,false,?,?,?,?,?,?,?,?)`,
      [name, src.category_id, src.brand_id, src.description, src.unit, src.image_path, src.kind, src.pack_name, src.pack_qty, src.pack_price,
        src.track_serial, src.warranty_months, JSON.stringify(src.custom || {}), src.supplier_id]);
    const vars = await conn.q('SELECT * FROM product_variants WHERE product_id = ? AND is_active ORDER BY id', [src.id]);
    for (const v of vars) {
      const sku = await genSku(conn, name);
      await conn.query(`INSERT INTO product_variants (product_id, sku, barcode, size, color, purchase_price, retail_price, wholesale_price, stock_qty, low_stock_alert, reorder_qty)
        VALUES (?,?,?,?,?,?,?,?,0,?,?)`, [r.insertId, sku, sku, v.size, v.color, v.purchase_price, v.retail_price, v.wholesale_price, v.low_stock_alert, v.reorder_qty]);
    }
    await conn.query('INSERT INTO bundle_items (product_id, variant_id, qty) SELECT ?, variant_id, qty FROM bundle_items WHERE product_id = ?', [r.insertId, src.id]);
    await conn.query('INSERT INTO product_images (product_id, path, color, sort_order) SELECT ?, path, color, sort_order FROM product_images WHERE product_id = ?', [r.insertId, src.id]);
    return r.insertId;
  });
  await logActivity(req, 'products', 'duplicate', id, { from: src.id, name });
  res.status(201).json({ id, name });
});

// ---------- Where it is, who sells it to us, what is in stock ----------
/** GET /products/:id/insights — stock per branch, batches, serials in stock, last purchases */
export const insights = asyncHandler(async (req, res) => {
  const id = Number(req.params.id);
  const vids = (await query('SELECT id FROM product_variants WHERE product_id = ? AND is_active ORDER BY id', [id])).map((r) => r.id);
  if (!vids.length) return res.json({ branches: [], stock: [], batches: [], serials: [], purchases: [] });
  const [branches, stock, batches, serials, purchases] = await Promise.all([
    query('SELECT id, name, is_main FROM branches WHERE is_active ORDER BY is_main DESC, name'),
    query('SELECT branch_id, variant_id, qty FROM branch_stock WHERE variant_id IN (?)', [vids]),
    query('SELECT id, variant_id, batch_no, expiry_date, qty FROM stock_batches WHERE variant_id IN (?) AND qty > 0 ORDER BY expiry_date NULLS LAST, id', [vids]),
    query(`SELECT variant_id, COUNT(*) FILTER (WHERE status = 'in_stock')::int AS in_stock, COUNT(*) FILTER (WHERE status = 'sold')::int AS sold
      FROM variant_serials WHERE variant_id IN (?) GROUP BY variant_id`, [vids]),
    query(`SELECT pu.id AS purchase_id, pu.invoice_no, pu.purchase_date, s.id AS supplier_id, s.name AS supplier_name, pi.variant_id, pi.qty, pi.unit_cost
      FROM purchase_items pi JOIN purchases pu ON pu.id = pi.purchase_id LEFT JOIN suppliers s ON s.id = pu.supplier_id
      WHERE pi.variant_id IN (?) ORDER BY pu.purchase_date DESC, pu.id DESC LIMIT 8`, [vids]),
  ]);
  res.json({ branches, stock, batches, serials, purchases });
});

/** GET /products/variants/:vid/serials?status=in_stock|sold&q= */
export const serials = asyncHandler(async (req, res) => {
  const where = ['vs.variant_id = ?', 'vs.transfer_id IS NULL', 'vs.branch_id = @BRANCH'];
  const params = [req.params.vid];
  if (['in_stock', 'sold'].includes(req.query.status)) { where.push('vs.status = ?'); params.push(req.query.status); }
  if (req.query.q) { where.push('vs.serial ILIKE ?'); params.push(`%${req.query.q}%`); }
  res.json(await query(`SELECT vs.id, vs.serial, vs.status, vs.warranty_until, vs.sold_at, s.invoice_no, s.id AS sale_id, pu.invoice_no AS purchase_no
    FROM variant_serials vs LEFT JOIN sales s ON s.id = vs.sale_id LEFT JOIN purchases pu ON pu.id = vs.purchase_id
    WHERE ${where.join(' AND ')} ORDER BY vs.status, vs.id DESC LIMIT 500`, params));
});

/** GET /products/serial/:serial — warranty check: which product, sold when, to whom, warranty until */
export const serialInfo = asyncHandler(async (req, res) => {
  const r = await one(`SELECT vs.serial, vs.status, vs.warranty_until, vs.sold_at, p.name, v.size, v.color, v.sku, s.invoice_no, s.id AS sale_id,
      c.name AS customer_name, c.phone AS customer_phone, (vs.warranty_until >= bp_today()) AS in_warranty
    FROM variant_serials vs JOIN product_variants v ON v.id = vs.variant_id JOIN products p ON p.id = v.product_id
    LEFT JOIN sales s ON s.id = vs.sale_id LEFT JOIN customers c ON c.id = s.customer_id WHERE vs.serial = ?`, [String(req.params.serial).trim()]);
  if (!r) throw notFound('No product with this serial number');
  res.json(r);
});

// ---------- Import from Excel / CSV ----------
const IMPORT_COLS = ['name', 'category', 'brand', 'unit', 'size', 'color', 'sku', 'barcode', 'purchase_price', 'retail_price', 'wholesale_price', 'opening_stock', 'low_stock_alert', 'expiry_date', 'batch_no'];
/**
 * POST /products/import { rows: [{ name, category?, brand?, unit?, size?, color?, sku?, barcode?, purchase_price?, retail_price?,
 *   wholesale_price?, opening_stock?, low_stock_alert?, expiry_date?, batch_no? }], dry_run? }
 * Rows with the same name become variants of one product. Missing categories / brands are created.
 * All or nothing: any bad row → nothing is saved and the errors come back with their row numbers.
 */
export const importRows = asyncHandler(async (req, res) => {
  const rows = Array.isArray(req.body?.rows) ? req.body.rows : [];
  if (!rows.length) throw badRequest('The file has no rows');
  if (rows.length > 5000) throw badRequest('Up to 5000 rows at a time');
  const errors = [];
  const groups = new Map();
  const seen = new Map();
  const num = (x) => (x === '' || x == null ? null : Number(String(x).replace(/[,৳\s]/g, '')));
  rows.forEach((raw, i) => {
    const row = i + 2; // row 1 is the header in the sheet
    const r = Object.fromEntries(IMPORT_COLS.map((k) => [k, raw[k] == null ? '' : String(raw[k]).trim()]));
    if (!r.name) { if (Object.values(r).some(Boolean)) errors.push({ row, message: 'Name is empty' }); return; }
    for (const k of ['purchase_price', 'retail_price', 'wholesale_price', 'opening_stock', 'low_stock_alert']) {
      if (r[k] !== '' && !Number.isFinite(num(r[k]))) errors.push({ row, message: `${k.replace('_', ' ')} "${r[k]}" is not a number` });
      else if (num(r[k]) < 0) errors.push({ row, message: `${k.replace('_', ' ')} cannot be negative` });
    }
    if (r.expiry_date && !/^\d{4}-\d{2}-\d{2}$/.test(r.expiry_date)) errors.push({ row, message: `Expiry "${r.expiry_date}" — write it as YYYY-MM-DD` });
    for (const k of ['sku', 'barcode']) {
      if (!r[k]) continue;
      const key = `${k}:${r[k]}`;
      if (seen.has(key)) errors.push({ row, message: `${k.toUpperCase()} ${r[k]} is also on row ${seen.get(key)}` });
      seen.set(key, row);
    }
    const g = r.name.toLowerCase();
    if (!groups.has(g)) groups.set(g, { ...r, rows: [] });
    groups.get(g).rows.push({ ...r, row });
  });
  // Clashes with what is already in the shop
  const codes = [...seen.keys()].map((k) => k.split(':').slice(1).join(':'));
  if (codes.length) {
    const taken = await query('SELECT sku, barcode FROM product_variants WHERE sku IN (?) OR barcode IN (?)', [codes, codes]);
    for (const t of taken) {
      for (const [key, row] of seen) {
        const [k, ...rest] = key.split(':'); const v = rest.join(':');
        if ((k === 'sku' && v === t.sku) || (k === 'barcode' && v === t.barcode)) errors.push({ row, message: `${k.toUpperCase()} ${v} is already used by another product` });
      }
    }
  }
  const existing = await query('SELECT lower(name) AS n FROM products WHERE is_active AND lower(name) IN (?)', [[...groups.keys()]]);
  const warnings = existing.map((e) => ({ row: groups.get(e.n).rows[0].row, message: `"${groups.get(e.n).name}" already exists — a second product with this name will be made` }));
  errors.sort((a, b) => a.row - b.row);
  const summary = { products: groups.size, variants: [...groups.values()].reduce((t, g) => t + g.rows.length, 0) };
  if (errors.length || req.body.dry_run) return res.status(errors.length ? 422 : 200).json({ ok: !errors.length, ...summary, errors, warnings });

  const out = await transaction(async (conn) => {
    const catId = new Map(); const brandId = new Map();
    const ensure = async (table, cache, name) => {
      if (!name) return null;
      const k = name.toLowerCase();
      if (!cache.has(k)) {
        let row = await conn.one(`SELECT id FROM ${table} WHERE lower(name) = ?`, [k]);
        if (!row) row = { id: (await conn.q(`INSERT INTO ${table} (name) VALUES (?)`, [name])).insertId };
        cache.set(k, row.id);
      }
      return cache.get(k);
    };
    let n = 0;
    for (const g of groups.values()) {
      const p = await conn.q('INSERT INTO products (name, category_id, brand_id, unit) VALUES (?,?,?,?)',
        [g.name, await ensure('categories', catId, g.category), await ensure('brands', brandId, g.brand), g.unit || 'pcs']);
      await upsertVariants(conn, p.insertId, g.name, g.rows.map((r) => ({
        size: r.size, color: r.color, sku: r.sku || null, barcode: r.barcode || null,
        purchase_price: num(r.purchase_price) ?? 0, retail_price: num(r.retail_price), wholesale_price: num(r.wholesale_price),
        opening_stock: num(r.opening_stock) ?? 0, low_stock_alert: num(r.low_stock_alert) ?? 3, expiry_date: r.expiry_date, batch_no: r.batch_no,
      })), req.user.id, { kind: 'standard' });
      n += 1;
    }
    return n;
  });
  await logActivity(req, 'products', 'import', null, summary);
  res.status(201).json({ ok: true, ...summary, created: out, errors: [], warnings });
});
