/**
 * Admin → shop → Sales History: the shop's invoices for a period, read straight from the shop's own database
 * in a read-only transaction (nothing in the shop changes).
 *  Paid at sale    = what was taken when the bill was made (sales.paid_amount)
 *  Due now         = what is still owed on the bill (sales.due_amount — due collections lower it oldest-first)
 *  Collected later = the rest of the bill that has been paid since: total − paid at sale − due now − what a
 *                    sales return took off the due (returns refunded in cash or moved to an exchange are not counted)
 */
import {createPool} from './db.mjs';

const MAX_ROWS = 50000;
const PAGE = 20;
const dayPattern = /^\d{4}-\d{2}-\d{2}$/;
function validDay(value) {
  if (!dayPattern.test(value)) return false;
  const date = new Date(value + 'T00:00:00Z');
  return Number.isFinite(+date) && date.toISOString().slice(0, 10) === value;
}
const money = (value) => Math.round((Number(value) || 0) * 100) / 100;

export async function shopSalesHistory(shop, options = {}, {connection = {}} = {}) {
  const today = new Intl.DateTimeFormat('sv-SE', {timeZone: 'Asia/Dhaka'}).format(new Date());
  const from = String(options.from || today.slice(0, 8) + '01');
  const to = String(options.to || today);
  if (!validDay(from) || !validDay(to) || from > to) throw new Error('Choose a valid sales date range');
  const q = String(options.query || '').trim().slice(0, 100).toLowerCase();
  const branch = /^\d{1,12}$/.test(String(options.branch || '')) ? Number(options.branch) : null;
  const page = Math.max(1, Math.min(MAX_ROWS, Math.trunc(Number(options.page) || 1)));
  const pool = createPool(shop.db_name, {connection, max: 1});
  try {
    const db = await pool.connect();
    try {
      await db.query('begin isolation level repeatable read read only');
      await db.query("set local statement_timeout = '8s'");
      const read = async (sql, values = []) => (await db.query(sql, values)).rows;
      const branches = await read('select id, name from branches order by id');
      const where = `s.sale_date::date between $1 and $2 and s.status <> 'cancelled'
        and ($3 = '' or strpos(lower(s.invoice_no), $3) > 0 or strpos(lower(coalesce(c.name, '')), $3) > 0 or strpos(coalesce(c.phone, ''), $3) > 0)
        and ($4::bigint is null or s.branch_id = $4)`;
      const args = [from, to, q, branch];
      const from_ = `from sales s left join customers c on c.id = s.customer_id
        left join lateral (select coalesce(sum(greatest(r.total_amount - r.refund_amount - coalesce(r.exchange_credit, 0), 0)), 0) as credit,
          coalesce(sum(r.total_amount), 0) as returned from sale_returns r where r.sale_id = s.id) rt on true`;
      const cols = `s.grand_total as total, s.paid_amount as paid, s.due_amount as due, rt.credit, rt.returned,
        greatest(s.grand_total - s.paid_amount - s.due_amount - rt.credit, 0) as collected`;
      const [sum] = await read(`select count(*)::int as n, coalesce(sum(t.total), 0)::float8 as sales,
          coalesce(sum(t.paid + t.collected), 0)::float8 as received, coalesce(sum(t.due), 0)::float8 as due,
          coalesce(sum(t.returned), 0)::float8 as returned
        from (select ${cols} ${from_} where ${where}) t`, args);
      if (sum.n > MAX_ROWS) throw new Error('Too many sales records. Narrow the period or search for an invoice.');
      const pages = Math.max(1, Math.ceil(sum.n / PAGE));
      const current = Math.min(page, pages);
      const rows = await read(`select s.id, s.invoice_no, to_char(s.sale_date, 'YYYY-MM-DD') as date, to_char(s.sale_date, 'HH24:MI') as time,
          coalesce(c.name, 'Cash') as customer, c.phone, s.status, s.branch_id, u.name as staff, ${cols}
        ${from_} left join users u on u.id = s.user_id
        where ${where} order by s.sale_date desc, s.id desc limit ${PAGE} offset ${(current - 1) * PAGE}`, args);
      const items = rows.length ? await read(`select sale_id, product_name as name, variant_label as variant, qty, returned_qty, unit_price as price, line_total as total
        from sale_items where sale_id = any($1::bigint[]) order by id`, [rows.map((r) => r.id)]) : [];
      await db.query('commit');
      const names = new Map(branches.map((b) => [Number(b.id), b.name]));
      const main = branches[0]?.name || 'Main Branch';
      return {
        from, to, branches: branches.map((b) => ({id: String(b.id), name: b.name})), page: current, pages, count: sum.n,
        totals: {sales: money(sum.sales), received: money(sum.received), due: money(sum.due), returned: money(sum.returned)},
        rows: rows.map((r) => ({
          id: r.id, invoice_no: r.invoice_no, date: r.date, time: r.time, customer: r.customer, phone: r.phone || '', status: r.status, staff: r.staff || '',
          branch: names.get(Number(r.branch_id)) || main, total: money(r.total), paid: money(r.paid), collected: money(r.collected), due: money(r.due),
          returned: money(r.returned),
          items: items.filter((i) => Number(i.sale_id) === Number(r.id)).map(({sale_id: _s, ...i}) => ({...i, qty: Number(i.qty), returned_qty: Number(i.returned_qty || 0), price: money(i.price), total: money(i.total)})),
        })),
      };
    } catch (error) {
      await db.query('rollback').catch(() => {});
      throw error;
    } finally { db.release(); }
  } finally { await pool.end(); }
}
