// Keep return previews aligned with the server's invoice and partial-return rounding.
export function returnValue(line, qty) {
  if (!(Number(qty) > 0)) return 0;
  const cumulative = Number(line.return_allocation ?? line.line_total)
    * (Number(line.returned_qty) + Number(qty)) / Number(line.qty);
  return Math.max(0, (Math.round(cumulative * 100) - Math.round(Number(line.returned_value || 0) * 100)) / 100);
}
