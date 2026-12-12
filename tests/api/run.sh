#!/usr/bin/env bash
# BikriPro API tests: seven scripted shop days (sales, offers, returns, exchanges, purchases, branches,
# online orders, cancels, cashier limits, …) against a running API on a FRESH database, compared line by
# line with the expected answers in expected/. Dates and times are masked, everything else must match.
#   API=http://localhost:5055/api  PSQL="psql postgresql://…/bikripro"  bash tests/api/run.sh
# Update the expected answers after an intended change: bash tests/api/run.sh --update
set -uo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
export API="${API:-http://localhost:5055/api}"
export PSQL="${PSQL:-psql -d bikripro}"
norm() { sed -E 's/[0-9]{4}-[0-9]{2}-[0-9]{2}[ T][0-9:.Z+]+//g; s/[0-9]{4}-[0-9]{2}-[0-9]{2}//g; s/token [A-Za-z0-9_-]+//; s/.hour.: [0-9]+//g'; }
# Refuse to run (or record) against a dead API or database
curl -sf -XPOST "$API/auth/login" -H 'Content-Type: application/json' -d '{"username":"admin","password":"admin123"}' | grep -q '"token"' \
  || { echo "✘ The API at $API is not answering, or admin/admin123 cannot sign in (fresh database needed)."; exit 1; }
$PSQL -tAc 'select 1' > /dev/null || { echo "✘ PSQL cannot reach the database: $PSQL"; exit 1; }
fail=0
for i in 1 2 3 4 5 6 7; do
  out="$(bash "$HERE/p$i.sh" 2>&1 | norm)"
  if [ "${1:-}" = "--update" ]; then
    printf '%s\n' "$out" > "$HERE/expected/p$i.txt"; echo "p$i: expected answers updated"
  elif diff -u "$HERE/expected/p$i.txt" <(printf '%s\n' "$out") > "/tmp/bikripro-api-p$i.diff"; then
    echo "✔ p$i"
  else
    echo "✘ p$i — differences:"; head -60 "/tmp/bikripro-api-p$i.diff"; fail=1
  fi
done
exit $fail
