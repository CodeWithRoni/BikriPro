import * as settings from './settings.service.js';
import { money } from '../utils/http.js';

async function getConfig() {
  const s = await settings.getAll();
  return {
    enabled: s.loyalty_enabled === '1',
    spendPerPoint: Number(s.loyalty_spend_per_point) || 100,
    pointValue: Number(s.loyalty_point_value) || 1,
    minRedeem: Number(s.loyalty_min_redeem_points) || 0,
  };
}

/** Whole points earned for an amount actually spent. */
function pointsFor(amount, cfg) {
  if (!cfg.enabled || amount <= 0) return 0;
  return Math.floor(amount / cfg.spendPerPoint);
}

/** Apply a signed points change and record it. */
async function applyPoints(conn, { customerId, saleId = null, type, points, note = null }) {
  if (!points) return;
  await conn.query('UPDATE customers SET loyalty_points = GREATEST(loyalty_points + ?, 0) WHERE id = ?', [points, customerId]);
  await conn.query(
    'INSERT INTO loyalty_transactions (customer_id, sale_id, type, points, note) VALUES (?,?,?,?,?)',
    [customerId, saleId, type, points, note]
  );
}

const valueOf = (points, cfg) => money(points * cfg.pointValue);

/**
 * Points for money collected later against a due (credit sales earn only on what is paid at the till).
 * Added to the invoice's points_earned when the collection names one, so a later return reverses them too.
 */
async function earnOnCollection(conn, { customerId, saleId = null, amount, note }) {
  const cfg = await getConfig();
  const c = await conn.one('SELECT is_walk_in FROM customers WHERE id = ?', [customerId]);
  if (!c || c.is_walk_in) return 0;
  const points = pointsFor(Number(amount), cfg);
  if (!points) return 0;
  await applyPoints(conn, { customerId, saleId, type: 'earn', points, note });
  if (saleId) await conn.query('UPDATE sales SET points_earned = points_earned + ? WHERE id = ?', [points, saleId]);
  return points;
}

export { getConfig, pointsFor, applyPoints, valueOf, earnOnCollection };
