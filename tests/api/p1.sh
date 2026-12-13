B=${API:-http://localhost:5055/api}
TOK=$(curl -s -XPOST $B/auth/login -H 'Content-Type: application/json' -d '{"username":"admin","password":"admin123"}' | python3 -c 'import sys,json;print(json.load(sys.stdin)["token"])')
H="Authorization: Bearer $TOK"
j(){ curl -s -H "$H" -H 'Content-Type: application/json' "$@"; echo; }
py(){ python3 -c "import sys,json;d=json.load(sys.stdin);$1"; }
echo "== setup"
# a new shop starts empty: add the categories and payment accounts the shop days use
C1=$(j -XPOST $B/categories -d '{"name":"Shirt"}' | py 'print(d["id"])')
C6=$(j -XPOST $B/categories -d '{"name":"Jeans"}' | py 'print(d["id"])')
for a in '{"name":"bKash","type":"mfs","provider":"bKash"}' '{"name":"Nagad","type":"mfs","provider":"Nagad"}' '{"name":"Card (POS Machine)","type":"card"}' '{"name":"Bank Account","type":"bank"}'; do j -XPOST $B/accounts -d "$a" >/dev/null; done
j $B/accounts | py 'print("accounts", [a["name"] for a in d["data"]])'
j $B/customers | py 'print("customers", [c["name"] for c in d["data"]])'
BID=$(j -XPOST $B/brands -d '{"name":"Easy"}' | py 'print(d["id"])')
j -XPOST $B/products -d '{"name":"Shirt A","category_id":'$C1',"brand_id":'$BID',"variants":[{"size":"M","color":"Navy","purchase_price":500,"retail_price":1000,"opening_stock":20},{"size":"L","color":"Navy","purchase_price":500,"retail_price":1000,"opening_stock":20}]}' >/dev/null
j -XPOST $B/products -d '{"name":"Jeans B","category_id":'$C6',"variants":[{"size":"32","purchase_price":800,"retail_price":1500,"opening_stock":10}]}' >/dev/null
CID=$(j -XPOST $B/customers -d '{"name":"Karim","phone":"01711111111"}' | py 'print(d["id"])')
echo "== shift"
j -XPOST $B/cash-sessions/open -d '{"opening_cash":2000}' | py 'print(d["session_no"], d["opening_cash"])'
j -XPOST $B/cash-sessions/open -d '{"opening_cash":1}'
j -XPOST $B/sales -d '{"items":[{"variant_id":1,"qty":1,"discount":200,"offer_id":null}],"payments":[{"account_id":1,"amount":1000}]}' | py 'print("sale1", d["invoice_no"], d["grand_total"], d["change_amount"])'
j -XPOST $B/expenses -d '{"account_id":1,"amount":150,"note":"tea"}' >/dev/null
j $B/cash-sessions/current | py 's=d["session"];print("live expected", s["expected_cash"], "in", s["cash_in"], "out", s["cash_out"], s["sales"])'
SID=$(j $B/cash-sessions/current | py 'print(d["session"]["id"])')
j -XPOST $B/cash-sessions/$SID/close -d '{"counted_cash":2600,"note":"Cash drawer recounted and confirmed short","denominations":{"1000":2,"500":1,"100":1}}' | py 'print("closed: expected",d["expected_cash"],"counted",d["counted_cash"],"variance",d["variance"], d["status"])'
j "$B/cash-sessions?result=short" | py 'print("list short", d["total"], d["summary"])'
echo "== offers"
OID=$(j -XPOST $B/offers -d '{"name":"Eid 20%","type":"percent","value":20,"scope":"category","scope_ids":['$C1']}' | py 'print(d["id"])')
j -XPOST $B/offers -d '{"name":"Buy 2 get 1","type":"bogo","buy_qty":2,"get_qty":1,"scope":"brand","scope_ids":['$BID']}' | head -c 50; echo
j -XPOST $B/offers -d '{"name":"Bill 5000 10%","type":"bill_percent","value":10,"min_amount":5000,"starts_on":"'$(date -d '-30 day' +%F)'","ends_on":"'$(date -d '+30 day' +%F)'"}' | head -c 50; echo
j -XPOST $B/offers -d '{"name":"Old","type":"amount","value":50,"ends_on":"2026-01-01"}' | head -c 50; echo
j -XPOST $B/offers -d '{"name":"Bad","type":"percent","value":150}'
j $B/offers/active | py 'print("active", [(o["name"],o["scope_ids"]) for o in d])'
j $B/offers | py 'print("all", [(o["name"],o["status"]) for o in d])'
j -XPOST $B/sales -d '{"items":[{"variant_id":2,"qty":1,"discount":200,"offer_id":'$OID',"offer_discount":200}],"payments":[{"account_id":1,"amount":800}]}' | py 'print("sale w offer", d["invoice_no"], d["offer_discount"], d["items"][0]["offer_id"])'
j $B/offers | py 'print("usage", [(o["name"],o["used_invoices"],o["total_discount"]) for o in d][:1])'
echo "== exchange"
SALE=$(j -XPOST $B/sales -d '{"customer_id":'$CID',"items":[{"variant_id":1,"qty":2}],"payments":[{"account_id":1,"amount":2000}]}')
SALEID=$(echo $SALE | py 'print(d["id"])'); ITEM=$(echo $SALE | py 'print(d["items"][0]["id"])')
j $B/customers/$CID | py 'print("bal before", d["balance"])'
j -XPOST $B/sales/exchange -d '{"sale_id":'$SALEID',"return_items":[{"sale_item_id":'$ITEM',"qty":1}],"items":[{"variant_id":3,"qty":1}],"payments":[{"account_id":1,"amount":500}]}' | py 'print("exch pay diff:", d["invoice_no"], "grand", d["grand_total"], "credit", d["exchange_credit"], "paid", d["paid_amount"], "due", d["due_amount"], d["exchange"]["return_no"], "leftover", d["exchange_leftover"])'
j $B/customers/$CID | py 'print("bal after", d["balance"])'
j -XPOST $B/sales/exchange -d '{"sale_id":'$SALEID',"return_items":[{"sale_item_id":'$ITEM',"qty":1}],"items":[{"variant_id":2,"qty":1,"discount":400}],"payments":[]}' | py 'print("exch refund:", d["grand_total"], "credit", d["exchange_credit"], "leftover", d["exchange_leftover"], "cash_refund", d["exchange"]["cash_refund"])'
j $B/customers/$CID | py 'print("bal after2", d["balance"])'
j $B/sales/$SALEID | py 'print("orig status", d["status"])'
echo "== stock"
j -XPOST $B/stock-adjustments -d '{"reason":"damage","items":[{"variant_id":1,"qty":2}],"note":"torn"}'
j -XPOST $B/stock-adjustments -d '{"reason":"found","items":[{"variant_id":3,"qty":1}]}'
j "$B/stock-adjustments" | py 'print("adj", d["total"], d["summary"]["loss"], d["summary"]["gain"], [(r["reason"],r["value"]) for r in d["summary"]["by_reason"]])'
CNT=$(j -XPOST $B/stock-counts -d '{"title":"Shirts","category_id":'$C1'}' | py 'print(d["id"])')
j $B/stock-counts/$CNT | py 'print("count items", [(i["name"],i["size"],i["expected_qty"],i["counted_qty"]) for i in d["items"]])'
SKU=$(j $B/stock-counts/$CNT | py 'print(d["items"][0]["sku"])')
for k in 1 2 3; do j -XPOST $B/stock-counts/$CNT/scan -d '{"code":"'$SKU'"}' >/dev/null; done
j -XPOST $B/stock-counts/$CNT/scan -d '{"code":"NOPE"}'
j $B/stock-counts/$CNT | py 'print("after scan", [(i["sku"],i["expected_qty"],i["counted_qty"],i["difference"]) for i in d["items"]])'
j -XPOST $B/stock-counts/$CNT/apply -d '{"missing_as_zero":false}'
j $B/stock-counts/$CNT | py 'print("applied", d["status"], [(i["sku"],i["system_qty"],i["counted_qty"],i["stock_qty"]) for i in d["items"]])'
j $B/reports/profit | py 'print("profit", d["summary"])'
echo "== receipt link + sms"
TOKEN=$(j -XPOST $B/sales/$SALEID/share | py 'print(d["token"])'); echo token $TOKEN
curl -s $B/public/receipt/$TOKEN | py 'print("public", d["sale"]["invoice_no"], d["shop"]["shop_name"], d["sale"]["customer"], "token" in d["sale"])'
curl -s -o /dev/null -w "bad token %{http_code}\n" $B/public/receipt/xxxxxxxxxxxxxxxx
j -XPOST $B/sales/$SALEID/sms-receipt -d '{"link":"https://x/r/abc"}'
j -XPOST $B/sales -d '{"customer_id":'$CID',"items":[{"variant_id":3,"qty":1}],"payments":[{"account_id":1,"amount":100}],"next_payment_date":"2026-11-18"}' | py 'print("due sale", d["due_amount"])'
j -XPOST $B/settings/sms/due-reminders -d '{}'
j -XPOST $B/settings/sms/due-reminders -d '{}'
curl -s -XPOST $B/cron/daily -H "x-cron-secret: wrong"; echo
