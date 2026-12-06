B=${API:-http://localhost:5055/api}
TOK=$(curl -s -XPOST $B/auth/login -H 'Content-Type: application/json' -d '{"username":"admin","password":"admin123"}' | python3 -c 'import sys,json;print(json.load(sys.stdin)["token"])')
H="Authorization: Bearer $TOK"
j(){ curl -s -H "$H" -H 'Content-Type: application/json' "$@"; echo; }
py(){ python3 -c "import sys,json;d=json.load(sys.stdin);$1"; }
j $B/branches | py 'print("branches", [(b["id"],b["name"]) for b in d["data"]], "current", d["current"], d["scope"])'
BR2=2
j -XPOST $B/branches -d '{"name":"Mirpur Branch"}'
echo "stock main of v1:"; j "$B/products?q=SHIR-00002" | py 'print([(r["sku"], r["stock_qty"]) for r in d["data"]])'
T=$(j -XPOST $B/transfers -d '{"to_branch_id":'$BR2',"items":[{"variant_id":2,"qty":4}],"note":"for Eid"}' | py 'print(d["id"], d["transfer_no"], d["status"])'); echo "transfer $T"; TID=$(echo $T | cut -d' ' -f1)
j -XPOST $B/transfers -d '{"to_branch_id":'$BR2',"items":[{"variant_id":2,"qty":9999}]}'
j "$B/products?q=SHIR-00002" | py 'print("main after send", [(r["sku"], r["stock_qty"]) for r in d["data"]])'
j "$B/branches/stock?variant_ids=2" | py 'print("by branch", [(r["branch_name"], r["qty"]) for r in d])'
HB="X-Branch-Id: $BR2"
curl -s -H "$H" -H "$HB" "$B/products?q=SHIR-00002" | py 'print("branch2 before receive", [(r["sku"], r["stock_qty"]) for r in d["data"]])'
curl -s -XPOST -H "$H" -H "$HB" $B/transfers/$TID/receive | py 'print("recv", d["status"])'
curl -s -H "$H" -H "$HB" "$B/products?q=SHIR-00002" | py 'print("branch2 after", [(r["sku"], r["stock_qty"]) for r in d["data"]])'
curl -s -H "$H" -H "$HB" $B/accounts | py 'print("branch2 accounts", [(a["name"], a["branch_id"]) for a in d["data"]])'
CASH2=$(curl -s -H "$H" -H "$HB" $B/accounts | py 'print([a["id"] for a in d["data"] if a["branch_id"]][0])')
curl -s -XPOST -H "$H" -H "$HB" -H 'Content-Type: application/json' $B/sales -d '{"items":[{"variant_id":2,"qty":3}],"payments":[{"account_id":'$CASH2',"amount":3000}]}' | py 'print("sale in branch2", d["invoice_no"], d["branch_id"])'
curl -s -XPOST -H "$H" -H "$HB" -H 'Content-Type: application/json' $B/sales -d '{"items":[{"variant_id":2,"qty":5}],"payments":[{"account_id":'$CASH2',"amount":5000}]}'; echo
curl -s -H "$H" -H "$HB" "$B/sales?from=2026-11-01" | py 'print("branch2 sales list", d["total"])'
j "$B/sales?from=2026-11-01" | py 'print("main sales list", d["total"])'
curl -s -H "$H" -H "X-Branch-Id: all" "$B/sales?from=2026-11-01" | py 'print("all sales", d["total"])'
j "$B/branches/overview" | py 'print("overview", [(r["name"], r["today_sales"], r["stock_qty"]) for r in d["data"]], d["totals"]["today_sales"])'
j "$B/products?q=SHIR-00002" | py 'print("main final", [(r["sku"], r["stock_qty"]) for r in d["data"]])'
curl -s -H "$H" -H "X-Branch-Id: all" "$B/products?q=SHIR-00002" | py 'print("ALL view stock (working=main)", [(r["sku"], r["stock_qty"]) for r in d["data"]])'
j "$B/reports/profit" | py 'print("profit main", d["summary"]["net_sales"])'
curl -s -H "$H" -H "X-Branch-Id: all" "$B/reports/profit" | py 'print("profit all", d["summary"]["net_sales"])'
j -XPOST $B/products -d '{"name":"Branch Test","variants":[{"size":"S","purchase_price":10,"retail_price":20,"opening_stock":7}]}' | py 'print("new prod", d["id"])'
j "$B/products?q=Branch%20Test" | py 'print("new prod stock main", [r["stock_qty"] for r in d["data"]])'
curl -s -H "$H" -H "$HB" "$B/products?q=Branch%20Test" | py 'print("new prod stock branch2", [r["stock_qty"] for r in d["data"]])'
