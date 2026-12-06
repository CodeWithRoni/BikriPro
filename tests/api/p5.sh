B=${API:-http://localhost:5055/api}
login(){ curl -s -XPOST $B/auth/login -H 'Content-Type: application/json' -d "{\"username\":\"$1\",\"password\":\"$2\"}" | python3 -c 'import sys,json;print(json.load(sys.stdin)["token"])'; }
TOK=$(login admin admin123); H="Authorization: Bearer $TOK"
j(){ curl -s -H "$H" -H 'Content-Type: application/json' "$@"; echo; }
py(){ python3 -c "import sys,json;d=json.load(sys.stdin);$1"; }
echo "== setup"
j -XPUT $B/settings -d '{"cashier_max_discount":"10","shift_required":"0","loyalty_enabled":"1","loyalty_spend_per_point":"100"}' >/dev/null
PID=$(j -XPOST $B/products -d '{"name":"Test Panjabi","variants":[{"size":"L","color":"Navy","purchase_price":600,"retail_price":1000,"opening_stock":30}]}' | py 'print(d["id"])')
VID=$(j "$B/products/$PID" | py 'print(d["variants"][0]["variant_id"] if "variant_id" in d["variants"][0] else d["variants"][0]["id"])')
echo "variant $VID"
j -XPOST $B/users -d '{"name":"Cash One","username":"cash1","password":"cash12345","role":"cashier"}' >/dev/null
j -XPOST $B/users -d '{"name":"Cash Two","username":"cash2","password":"cash12345","role":"cashier"}' >/dev/null
C1=$(login cash1 cash12345); C2=$(login cash2 cash12345)
c1(){ curl -s -H "Authorization: Bearer $C1" -H 'Content-Type: application/json' "$@"; echo; }
c2(){ curl -s -H "Authorization: Bearer $C2" -H 'Content-Type: application/json' "$@"; echo; }
CUST=$(j -XPOST $B/customers -d '{"name":"Rina","phone":"01722222222"}' | py 'print(d["id"])')

echo "== 1 cost hidden from cashier"
c1 "$B/products?q=Test%20Panjabi" | py 'v=d["data"][0]; print("cashier sees purchase_price:", "purchase_price" in v, "retail:", v["retail_price"])'
j "$B/products?q=Test%20Panjabi" | py 'v=d["data"][0]; print("admin sees purchase_price:", v.get("purchase_price"))'
c1 "$B/dashboard" | py 'print("cashier dashboard profit:", "gross_profit" in d["today"], "stock value:", "value" in d["stock"])'

echo "== 2 discount limit"
c1 -XPOST $B/sales -d '{"items":[{"variant_id":'$VID',"qty":1,"discount":150}],"payments":[{"account_id":1,"amount":850}]}' | py 'print(d.get("message"), d.get("details"))'
c1 -XPOST $B/sales -d '{"items":[{"variant_id":'$VID',"qty":1,"discount":150}],"payments":[{"account_id":1,"amount":850}],"approval_pin":"9999"}' | py 'print(d.get("message"))'
c1 -XPOST $B/sales -d '{"items":[{"variant_id":'$VID',"qty":1,"discount":150}],"payments":[{"account_id":1,"amount":850}],"approval_pin":"1234"}' | py 'print("approved", d.get("invoice_no"), d.get("grand_total"))'
c1 -XPOST $B/sales -d '{"items":[{"variant_id":'$VID',"qty":1,"discount":100}],"payments":[{"account_id":1,"amount":900}]}' | py 'print("10% ok", d.get("invoice_no"), d.get("grand_total"))'
c1 -XPOST $B/sales -d '{"items":[{"variant_id":'$VID',"qty":1,"unit_price":800}],"payments":[{"account_id":1,"amount":800}]}' | py 'print("price cut 20%:", d.get("message"))'
j -XPUT $B/settings -d '{"cashier_max_discount":""}' >/dev/null
c1 -XPOST $B/sales -d '{"items":[{"variant_id":'$VID',"qty":1,"unit_price":550}],"payments":[{"account_id":1,"amount":550}]}' | py 'print("below cost (no limit):", d.get("message"))'
j -XPOST $B/sales -d '{"items":[{"variant_id":'$VID',"qty":1,"unit_price":550}],"payments":[{"account_id":1,"amount":550}]}' | py 'print("admin below cost:", d.get("invoice_no"))'
j -XPUT $B/settings -d '{"cashier_max_discount":"10"}' >/dev/null

echo "== 3 offer check"
c1 -XPOST $B/sales -d '{"items":[{"variant_id":'$VID',"qty":1,"discount":500,"offer_id":999,"offer_discount":500}],"payments":[{"account_id":1,"amount":500}]}' | py 'print(d.get("message"))'
OID=$(j -XPOST $B/offers -d '{"name":"Flash 20","type":"percent","value":20,"scope":"product","scope_ids":['$PID']}' | py 'print(d["id"])')
c1 -XPOST $B/sales -d '{"items":[{"variant_id":'$VID',"qty":1,"discount":200,"offer_id":'$OID',"offer_discount":200}],"payments":[{"account_id":1,"amount":800}]}' | py 'print("real offer ok", d.get("invoice_no"), d.get("grand_total"), d.get("offer_discount"))'
c1 -XPOST $B/sales -d '{"items":[{"variant_id":'$VID',"qty":1,"discount":300,"offer_id":'$OID',"offer_discount":300}],"payments":[{"account_id":1,"amount":700}]}' | py 'print("inflated offer:", d.get("message"))'
j -XDELETE $B/offers/$OID >/dev/null

echo "== 4 shift required"
j -XPUT $B/settings -d '{"shift_required":"1"}' >/dev/null
c2 -XPOST $B/sales -d '{"items":[{"variant_id":'$VID',"qty":1}],"payments":[{"account_id":1,"amount":1000}]}' | py 'print(d.get("message"))'
c2 -XPOST $B/cash-sessions/open -d '{"opening_cash":500}' | py 'print("shift", d.get("session_no"))'
c2 -XPOST $B/sales -d '{"items":[{"variant_id":'$VID',"qty":1}],"payments":[{"account_id":1,"amount":1000}]}' | py 'print("with shift", d.get("invoice_no"))'
j -XPUT $B/settings -d '{"shift_required":"0"}' >/dev/null

echo "== 5 same checkout twice"
A=$(c1 -XPOST $B/sales -d '{"client_ref":"abc-123","items":[{"variant_id":'$VID',"qty":1}],"payments":[{"account_id":1,"amount":1000}]}' | py 'print(d["id"])')
Bb=$(c1 -XPOST $B/sales -d '{"client_ref":"abc-123","items":[{"variant_id":'$VID',"qty":1}],"payments":[{"account_id":1,"amount":1000}]}' | py 'print(d["id"])')
echo "first $A second $Bb same=$([ "$A" = "$Bb" ] && echo yes || echo NO)"
$PSQL -tAc "select count(*) from sales where client_ref='abc-123'"

echo "== 6 held bills"
HID=$(c1 -XPOST $B/sales/hold -d '{"cart":{"items":[{"variant_id":'$VID',"qty":1,"unit_price":1000}]}}' | py 'print(d["id"])')
c2 -XDELETE $B/sales/held/$HID | py 'print("other cashier delete:", d.get("message"))'
H2=$(c2 -XPOST $B/sales/hold -d '{"cart":{"items":[{"variant_id":'$VID',"qty":2,"unit_price":1000}]},"replace_id":'$HID'}' | py 'print(d["id"])')
$PSQL -tAc "select count(*) from held_invoices where id=$HID"
c2 -XDELETE $B/sales/held/$H2 | py 'print("own delete:", d.get("message"))'

echo "== 7 cancel"
S=$(c1 -XPOST $B/sales -d '{"customer_id":'$CUST',"items":[{"variant_id":'$VID',"qty":2}],"payments":[{"account_id":1,"amount":2000}]}' | py 'print(d["id"])')
STOCK1=$($PSQL -tAc "select stock_qty from product_variants where id=$VID")
c1 -XPOST $B/sales/$S/cancel -d '{"reason":"","pin":"1234"}' | py 'print(d.get("message"))'
c1 -XPOST $B/sales/$S/cancel -d '{"reason":"wrong items","pin":"1111"}' | py 'print(d.get("message"))'
c1 -XPOST $B/sales/$S/cancel -d '{"reason":"wrong items","pin":"1234"}' | py 'print("cancelled", d.get("status"), d.get("refunded"), d.get("cancel_reason"), d.get("cancelled_by_name"))'
STOCK2=$($PSQL -tAc "select stock_qty from product_variants where id=$VID")
echo "stock $STOCK1 -> $STOCK2"
$PSQL -tAc "select ref_type, direction, amount from account_transactions where ref_id=$S and ref_type in ('sale','sale_cancel') order by id"
$PSQL -tAc "select loyalty_points, total_purchase from customers where id=$CUST"
c1 -XPOST $B/sales/$S/cancel -d '{"reason":"again","pin":"1234"}' | py 'print(d.get("message"))'
j -XPOST $B/sales/returns -d '{"sale_id":'$S',"items":[]}' | py 'print(d.get("message"))'

echo "== 8 points on paid part"
S2=$(j -XPOST $B/sales -d '{"customer_id":'$CUST',"items":[{"variant_id":'$VID',"qty":2}],"payments":[{"account_id":1,"amount":500}],"next_payment_date":"2026-12-20"}' | py 'print(d["id"], d["points_earned"])')
echo "sale+points $S2"
SID=${S2%% *}
j -XPOST $B/collections -d '{"customer_id":'$CUST',"account_id":1,"amount":1500,"sale_id":'$SID'}' | py 'print("collection", d.get("receipt_no"))'
$PSQL -tAc "select points_earned from sales where id=$SID; select loyalty_points from customers where id=$CUST"

echo "== 9 quotation converted"
Q=$(j -XPOST $B/sales/hold -d '{"kind":"quotation","cart":{"items":[{"variant_id":'$VID',"qty":1,"unit_price":1000}]},"total":1000}' | py 'print(d["id"])')
j "$B/sales/held?kind=quotation" | py 'print("quotes before", len(d))'
j -XPOST $B/sales -d '{"quote_id":'$Q',"items":[{"variant_id":'$VID',"qty":1}],"payments":[{"account_id":1,"amount":1000}]}' >/dev/null
j "$B/sales/held?kind=quotation" | py 'print("quotes after", len(d))'

echo "== 10 public receipt"
TKN=$(j -XPOST $B/sales/$SID/share | py 'print(d["token"])')
curl -s $B/public/receipt/$TKN | py 's=d["sale"]; print("keys with cost:", [k for k in s if "cost" in k], [k for i in s["items"] for k in i if "cost" in k], "shop fmt:", d["shop"].get("receipt_format"))'
