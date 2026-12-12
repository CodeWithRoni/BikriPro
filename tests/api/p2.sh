B=${API:-http://localhost:5055/api}
TOK=$(curl -s -XPOST $B/auth/login -H 'Content-Type: application/json' -d '{"username":"admin","password":"admin123"}' | python3 -c 'import sys,json;print(json.load(sys.stdin)["token"])')
H="Authorization: Bearer $TOK"
j(){ curl -s -H "$H" -H 'Content-Type: application/json' "$@"; echo; }
py(){ python3 -c "import sys,json;d=json.load(sys.stdin);$1"; }
SUP=$(j -XPOST $B/suppliers -d '{"name":"Rahim Textile","phone":"01700000000"}' | py 'print(d["id"])')
echo "== suggestions"; j "$B/purchase-orders/suggestions?days=30&cover=30" | py 'print(len(d["data"]), [(r["sku"],r["stock_qty"],r["per_day"],r["suggested_qty"],r["days_left"]) for r in d["data"]][:5])'
echo "== PO"
PO=$(j -XPOST $B/purchase-orders -d '{"supplier_id":'$SUP',"items":[{"variant_id":1,"qty":10,"unit_cost":480},{"variant_id":3,"qty":5,"unit_cost":780},{"variant_id":1,"qty":2,"unit_cost":480}],"expected_date":"2026-11-25","status":"sent"}')
POID=$(echo $PO | py 'print(d["id"])'); echo $PO | py 'print(d["po_no"], d["status"], d["total"], [(i["sku"],i["qty"]) for i in d["items"]])'
j -XPOST $B/purchase-orders/$POID/receive -d '{"items":[{"variant_id":1,"qty":8}],"payments":[{"account_id":1,"amount":1000}]}' | py 'print("recv1", d["purchase"]["invoice_no"], d["order"]["status"], [(i["sku"],i["received_qty"]) for i in d["order"]["items"]])'
j -XPOST $B/purchase-orders/$POID/receive -d '{"items":[{"variant_id":1,"qty":4},{"variant_id":3,"qty":5}]}' | py 'print("recv2", d["order"]["status"], len(d["order"]["purchases"]))'
j -XPOST $B/purchase-orders/$POID/receive -d '{"items":[{"variant_id":1,"qty":1}]}'
j "$B/purchase-orders?status=received" | py 'print("list", d["total"], d["summary"])'
j $B/suppliers/$SUP | py 'print("supplier balance", d["balance"])'
echo "== staff"
E1=$(j -XPOST $B/staff -d '{"name":"Sohel","designation":"Salesman","monthly_salary":15000,"commission_percent":2,"monthly_target":100000}' | py 'print(d["id"])')
E2=$(j -XPOST $B/staff -d '{"name":"Admin Owner","user_id":1,"monthly_salary":0,"commission_percent":1}' | py 'print(d["id"])')
j -XPOST $B/staff -d '{"name":"Dup","user_id":1}'
j -XPOST $B/sales -d '{"salesperson_id":'$E1',"items":[{"variant_id":1,"qty":5}],"payments":[{"account_id":1,"amount":5000}]}' | py 'print("sale", d["invoice_no"], d["salesperson"], d["grand_total"])'
j -XPUT $B/staff/attendance -d '{"date":"2026-11-17","entries":[{"employee_id":'$E1',"status":"absent"},{"employee_id":'$E2',"status":"present","in_time":"10:00"}]}'
j -XPUT $B/staff/attendance -d '{"date":"2026-11-18","entries":[{"employee_id":'$E1',"status":"half"}]}'
j -XPUT $B/staff/attendance -d '{"date":"2099-01-01","entries":[]}'
j "$B/staff/attendance?month=2026-11" | py 'print("att records", len(d["records"]), d["days"])'
j -XPOST $B/staff/advances -d '{"employee_id":'$E1',"amount":3000,"account_id":1}'
j -XPOST $B/staff/advances -d '{"employee_id":'$E1',"amount":2000,"account_id":1}'
j "$B/staff?month=2026-11" | py 'print("staff", [(e["name"],e["month_sales"],e["commission"],e["target_percent"],e["advance_due"],e["absent"],e["half"]) for e in d["data"]])'
j "$B/staff/salary?month=2026-11" | py 'print("sheet", [(r["name"], r["suggested"]) for r in d["data"]])'
j -XPOST $B/staff/salary -d '{"employee_id":'$E1',"month":"2026-11","basic":15000,"commission":100,"bonus":500,"deduction":750,"account_id":1}' | py 'print("paid", d)'
j -XPOST $B/staff/salary -d '{"employee_id":'$E1',"month":"2026-11","basic":1,"account_id":1}'
j "$B/staff/advances?employee_id=$E1" | py 'print("advances", [(a["amount"], a["recovered_month"]) for a in d])'
j "$B/expenses?q=Salary" | py 'print("expense", [(e["category"], e["amount"]) for e in d["data"]])'
# Use a six-day period so the prorated target is independent of the day of month.
report_to=$(TZ=Asia/Dhaka date +%F)
report_from=$(TZ=Asia/Dhaka date -d "$report_to - 5 days" +%F)
j "$B/staff/performance?from=$report_from&to=$report_to" | py 'print("perf", [(r["name"], r["net_sales"], r["invoices"], r["target_percent"]) for r in d["data"]])'
echo "== insights"
j "$B/insights/size-colour?from=2026-11-01" | py 'print("sizes", d["sizes"][:3], "colours", d["colours"][:2])'
j "$B/insights/dead-stock?days=7" | py 'print("dead", d["total"])'
# Verify the weekday for the fixture day and aggregate the hour buckets, since the suite may cross an hour boundary.
report_dow=$(TZ=Asia/Dhaka date -d "$report_to" +%w)
j "$B/insights/heatmap?from=$report_to&to=$report_to" | py 'dow = '"$report_dow"'; cells = d["cells"]; days = d["by_day"]; assert cells and all(r["dow"] == dow and 0 <= r["hour"] < 24 for r in cells), cells; assert len(days) == 1 and days[0]["dow"] == dow, days; print("heat", sum(r["invoices"] for r in cells), sum(r["sales"] for r in cells), days[0]["invoices"], days[0]["sales"], days[0]["days"])'
j "$B/insights/compare?a_from=2026-11-01&a_to=2026-11-30&b_from=2026-10-01&b_to=2026-10-31" | py 'print("compare", d["a"]["net_sales"], d["b"]["net_sales"], d["change"], d["a"]["categories"][:2])'
