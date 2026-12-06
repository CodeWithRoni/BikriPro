B=${API:-http://localhost:5055/api}
TOK=$(curl -s -XPOST $B/auth/login -H 'Content-Type: application/json' -d '{"username":"admin","password":"admin123"}' | python3 -c 'import sys,json;print(json.load(sys.stdin)["token"])')
H="Authorization: Bearer $TOK"
j(){ curl -s -H "$H" -H 'Content-Type: application/json' "$@"; echo; }
py(){ python3 -c "import sys,json;d=json.load(sys.stdin);$1"; }
BK=$(j $B/accounts | py 'print([a["id"] for a in d["data"] if a["type"]=="mfs"][0])'); CASH=$(j $B/accounts | py 'print([a["id"] for a in d["data"] if a["type"]=="cash" and not a["branch_id"]][0])')
echo "bkash $BK cash $CASH"
O=$(j -XPOST $B/online-orders -d '{"source":"facebook","customer_name":"Rima Online","phone":"01712345001","address":"Dhanmondi 27","items":[{"variant_id":3,"qty":2,"unit_price":800}],"delivery_charge":60,"advance_paid":200,"advance_account_id":'$BK',"advance_ref":"TX123","courier":"pathao"}' | py 'print(d["id"], d["order_no"], d["total"], d["status"])'); echo "order $O"; OID=$(echo $O|cut -d' ' -f1)
j -XPOST $B/online-orders/$OID/status -d '{"status":"confirmed"}' | py 'print(d["status"])'
j -XPOST $B/online-orders/$OID/status -d '{"status":"shipped","tracking_no":"PT9988","courier_charge":70}' | py 'print(d["status"], d["invoice_no"], "cod", d["cod_amount"], d["cod_status"])'
j "$B/online-orders/customer?phone=01712345001" | py 'print("history", d)'
j -XPOST $B/online-orders/$OID/status -d '{"status":"delivered"}' | py 'print(d["status"])'
j "$B/online-orders?cod=pending" | py 'print("cod pending", d["total"], d["summary"]["cod_pending"])'
j -XPOST $B/online-orders/settle -d '{"account_id":'$BK',"orders":[{"id":'$OID'}]}'
j "$B/online-orders/$OID" | py 'print(d["status"], d["cod_status"], d["settled_amount"])'
# second order that gets returned
O2=$(j -XPOST $B/online-orders -d '{"source":"website","customer_name":"Fake Buyer","phone":"01712345002","items":[{"variant_id":3,"qty":1,"unit_price":800}],"delivery_charge":100}' | py 'print(d["id"])')
j "$B/products?q=" | py 'pass'
j -XPOST $B/online-orders/$O2/status -d '{"status":"shipped","courier":"steadfast"}' | py 'print("o2", d["status"], d["cod_amount"])'
j -XPOST $B/online-orders/$O2/status -d '{"status":"returned","return_charge":50,"charge_account_id":'$CASH'}' | py 'print("o2", d["status"], d.get("return_no"))'
j -XPOST $B/online-orders/$O2/status -d '{"status":"returned"}'
j "$B/customers?q=Fake" | py 'print("fake balance", [(c["name"], c.get("balance")) for c in d["data"]])'
O3=$(j -XPOST $B/online-orders -d '{"customer_name":"X","phone":"01712345003","items":[{"variant_id":3,"qty":1,"unit_price":800}]}' | py 'print(d["id"])')
j -XPOST $B/online-orders/$O3/status -d '{"status":"cancelled"}' | py 'print("o3", d["status"])'
j "$B/online-orders" | py 'print("list", d["total"], d["counts"], d["summary"])'
echo ---- accounting
j "$B/accounting/daybook" | py 'print("daybook", d["opening"], d["in"], d["out"], d["closing"], [(r["label"], r["direction"], r["amount"], r["balance"]) for day in d["days"] for r in day["rows"]][-6:])'
j "$B/accounting/pnl" | py 'print("pnl", d["income"], d["cogs"], d["gross_profit"], d["total_expenses"], d["net_profit"], [e["category"] for e in d["expenses"]])'
j "$B/accounting/balance-sheet" | py 'print("bs", d["total_assets"], d["total_liabilities"], d["net_worth"]); [print("  ",a) for a in d["assets"]+d["liabilities"]]'
j "$B/notifications" | py 'print("notif", d["count"]); [print("  ",n["level"], n["title"]) for n in d["data"]]'
j "$B/owner/summary" | py 'print("owner", d["today"], d["month"], d["cash"], d["top"][:2])'
j -XPUT $B/settings -d '{"owner_phone":"01711111111","big_sale_amount":"1000","big_sale_sms":"1"}' | py 'print("settings ok")'
j -XPOST $B/owner/summary-sms
j -XPOST $B/sales -d '{"items":[{"variant_id":3,"qty":2}],"payments":[{"account_id":'$CASH',"amount":5000}]}' | py 'print("bigsale", d["invoice_no"], d["grand_total"])'
sleep 3; $PSQL -tAc "select purpose, status, message from sms_logs where purpose='owner' order by id"
