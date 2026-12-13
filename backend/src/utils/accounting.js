// A return reverses the VAT allocated to its share of the original invoice.
export const returnRevenue = `r.total_amount - ROUND(COALESCE(s.vat_amount * LEAST(1,
  r.total_amount / NULLIF(s.grand_total - CASE WHEN EXISTS (
    SELECT 1 FROM online_orders o WHERE o.return_id=r.id
  ) THEN 0 ELSE s.delivery_charge END, 0)),0),2)`;

// Allocate the invoice once using cumulative rounding so all lines add to its exact total.
export function allocateReturnValues(lines, billTotal) {
  const total = lines.reduce((sum, line) => sum + Number(line.line_total), 0);
  const values = new Map();
  let running = 0;
  let previous = 0;
  for (const line of lines) {
    running += Number(line.line_total);
    const next = total ? Math.round(100 * billTotal * running / total) : 0;
    values.set(line.id, (next - previous) / 100);
    previous = next;
  }
  return values;
}
