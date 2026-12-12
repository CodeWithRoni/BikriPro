B=${API:-http://localhost:5055/api}
TOK=$(curl -s -XPOST $B/auth/login -H 'Content-Type: application/json' -d '{"username":"admin","password":"admin123"}' | python3 -c 'import sys,json;print(json.load(sys.stdin)["token"])')
H="Authorization: Bearer $TOK"
j(){ curl -s -H "$H" -H 'Content-Type: application/json' "$@"; echo; }
py(){ python3 -c "import sys,json;d=json.load(sys.stdin);$1"; }
vid(){ j "$B/products/$1" | py "print(d['variants'][${2:-0}]['id'])"; }
stock(){ $PSQL -tAc "select stock_qty from product_variants where id=$1"; }
sitem(){ $PSQL -tAc "select id from sale_items where sale_id=$1 order by id limit 1 offset ${2:-0}"; }
j -XPUT $B/settings -d '{"cashier_max_discount":"","shift_required":"0"}' >/dev/null
SUP=$(j -XPOST $B/suppliers -d '{"name":"Kinds Supplier","phone":"01700000066"}' | py 'print(d["id"])')

echo "== service: sells without stock"
SV=$(j -XPOST $B/products -d '{"name":"Alteration","kind":"service","unit":"job","variants":[{"retail_price":150,"opening_stock":9}]}' | py 'print(d["id"])')
SVV=$(vid $SV); echo "stock kept at $(stock $SVV)"
j "$B/products?q=Alteration" | py 'r=d["data"][0]; print(r["kind"], "stock shown:", r["stock_qty"])'
j -XPOST $B/sales -d '{"items":[{"variant_id":'$SVV',"qty":3}],"payments":[{"account_id":1,"amount":450}]}' | py 'print("sale", d.get("grand_total"), d.get("message"))'
echo "service stock after sale $(stock $SVV)"
j -XPOST $B/purchases -d '{"supplier_id":'$SUP',"items":[{"variant_id":'$SVV',"qty":1,"unit_cost":10}]}' | py 'print(d.get("message"))'

echo "== bundle: takes the parts' stock"
A=$(j -XPOST $B/products -d '{"name":"Soap Bar","variants":[{"purchase_price":40,"retail_price":60,"opening_stock":10}]}' | py 'print(d["id"])'); AV=$(vid $A)
C=$(j -XPOST $B/products -d '{"name":"Face Wash","variants":[{"purchase_price":150,"retail_price":220,"opening_stock":5}]}' | py 'print(d["id"])'); CV=$(vid $C)
j -XPOST $B/products -d '{"name":"Empty Set","kind":"bundle","variants":[{"retail_price":100}],"bundle":[]}' | py 'print(d.get("message"))'
BN=$(j -XPOST $B/products -d '{"name":"Gift Set","kind":"bundle","variants":[{"retail_price":300}],"bundle":[{"variant_id":'$AV',"qty":2},{"variant_id":'$CV',"qty":1}]}' | py 'print(d["id"])'); BNV=$(vid $BN)
j "$B/products/$BN" | py 'print("parts", [(x["name"], x["qty"]) for x in d["bundle"]])'
j "$B/products?q=Gift%20Set" | py 'print("bundle stock (min of parts):", d["data"][0]["stock_qty"])'
S=$(j -XPOST $B/sales -d '{"items":[{"variant_id":'$BNV',"qty":2}],"payments":[{"account_id":1,"amount":600}]}' | py 'print(d["id"])')
echo "soap $(stock $AV) face wash $(stock $CV) cost $($PSQL -tAc "select cost_price from sale_items where sale_id=$S")"
j -XPOST $B/sales/returns -d '{"sale_id":'$S',"items":[{"sale_item_id":'$(sitem $S)',"qty":1}]}' | py 'print("return", d.get("total"))'
echo "after return soap $(stock $AV) face wash $(stock $CV)"
j -XPOST $B/sales -d '{"items":[{"variant_id":'$BNV',"qty":9}],"payments":[{"account_id":1,"amount":2700}]}' | py 'print("too many:", d.get("message"))'

echo "== serial numbers + warranty"
PH=$(j -XPOST $B/products -d '{"name":"Phone X","track_serial":true,"warranty_months":12,"variants":[{"purchase_price":9000,"retail_price":12000,"serials":["IMEI001","IMEI002","IMEI002"]}]}' | py 'print(d["id"])'); PHV=$(vid $PH)
echo "opening stock from serials $(stock $PHV)"
j -XPOST $B/products -d '{"name":"Phone Y","track_serial":true,"variants":[{"serials":["IMEI001"]}]}' | py 'print(d.get("message"))'
j -XPOST $B/purchases -d '{"supplier_id":'$SUP',"items":[{"variant_id":'$PHV',"qty":2,"unit_cost":9000,"serials":["IMEI003"]}]}' | py 'print(d.get("message"))'
j -XPOST $B/purchases -d '{"supplier_id":'$SUP',"items":[{"variant_id":'$PHV',"qty":2,"unit_cost":9000,"serials":"IMEI003\nIMEI004"}]}' | py 'print("purchase", d.get("invoice_no"))'
echo "stock $(stock $PHV)"
j $B/products/lookup/IMEI003 | py 'print("scan serial", d["name"], d["scan"])'
j -XPOST $B/sales -d '{"items":[{"variant_id":'$PHV',"qty":1}],"payments":[{"account_id":1,"amount":12000}]}' | py 'print(d.get("message"))'
j -XPOST $B/sales -d '{"items":[{"variant_id":'$PHV',"qty":1,"serials":["NOPE"]}],"payments":[{"account_id":1,"amount":12000}]}' | py 'print(d.get("message"))'
S2=$(j -XPOST $B/sales -d '{"items":[{"variant_id":'$PHV',"qty":2,"serials":["IMEI001","IMEI003"]}],"payments":[{"account_id":1,"amount":24000}]}' | py 'print(d["id"])')
$PSQL -tAc "select serials from sale_items where sale_id=$S2"
j -XPOST $B/sales -d '{"items":[{"variant_id":'$PHV',"qty":1,"serials":["IMEI001"]}],"payments":[{"account_id":1,"amount":12000}]}' | py 'print(d.get("message"))'
j $B/products/serial/IMEI001 | py 'print("warranty", d["status"], d["in_warranty"], d["warranty_until"] is not None)'
j "$B/products/variants/$PHV/serials?status=in_stock" | py 'print("in stock", sorted(x["serial"] for x in d))'
j -XPOST $B/sales/returns -d '{"sale_id":'$S2',"items":[{"sale_item_id":'$(sitem $S2)',"qty":1,"serials":["IMEI002"]}]}' | py 'print(d.get("message"))'
j -XPOST $B/sales/returns -d '{"sale_id":'$S2',"items":[{"sale_item_id":'$(sitem $S2)',"qty":1,"serials":["IMEI003"]}]}' | py 'print("return", d.get("total"))'
j "$B/products/variants/$PHV/serials?status=in_stock" | py 'print("in stock", sorted(x["serial"] for x in d))'
j -XPUT $B/products/$PH -d '{"track_serial":false}' | py 'print(d.get("message"))'
j -XPOST $B/products -d '{"name":"Combo Bad","kind":"bundle","variants":[{"retail_price":1}],"bundle":[{"variant_id":'$PHV',"qty":1}]}' | py 'print(d.get("message"))'

echo "== batches: earliest expiry sells first"
CR=$(j -XPOST $B/products -d '{"name":"Night Cream","variants":[{"purchase_price":200,"retail_price":350,"opening_stock":3,"batch_no":"B-LATE","expiry_date":"2027-12-31"}]}' | py 'print(d["id"])'); CRV=$(vid $CR)
j -XPOST $B/purchases -d '{"supplier_id":'$SUP',"items":[{"variant_id":'$CRV',"qty":4,"unit_cost":200,"batch_no":"B-SOON","expiry_date":"2027-03-31"}]}' | py 'print("purchase", d.get("invoice_no"))'
$PSQL -tAc "select batch_no, expiry_date, qty from stock_batches where variant_id=$CRV order by id"
$PSQL -tAc "select batch_no, expiry_date, stock_qty from product_variants where id=$CRV"
S3=$(j -XPOST $B/sales -d '{"items":[{"variant_id":'$CRV',"qty":5}],"payments":[{"account_id":1,"amount":1750}]}' | py 'print(d["id"])')
$PSQL -tAc "select b.batch_no, sib.qty from sale_item_batches sib join stock_batches b on b.id=sib.batch_id where sib.sale_item_id=$(sitem $S3) order by sib.id"
$PSQL -tAc "select batch_no, expiry_date, stock_qty from product_variants where id=$CRV"
j -XPOST $B/sales/$S3/cancel -d '{"reason":"test batches","pin":"1234"}' | py 'print("cancel", d.get("status"))'
$PSQL -tAc "select batch_no, qty from stock_batches where variant_id=$CRV order by id"
$PSQL -tAc "select batch_no, stock_qty from product_variants where id=$CRV"
j -XPOST $B/stock-adjustments -d '{"items":[{"variant_id":'$CRV',"qty":2}],"reason":"expired"}' | py 'print("adjust", d.get("adj_no") is not None or d)'
$PSQL -tAc "select batch_no, qty from stock_batches where variant_id=$CRV order by id"

echo "== pack + scale barcodes"
EG=$(j -XPOST $B/products -d '{"name":"Egg","unit":"pcs","pack_name":"Tray","pack_qty":30,"pack_barcode":"TRAY30","pack_price":390,"variants":[{"barcode":"EGG1","purchase_price":11,"retail_price":14,"opening_stock":90}]}' | py 'print(d["id"])')
j $B/products/lookup/TRAY30 | py 'print("scan pack", d["name"], d["scan"])'
RI=$(j -XPOST $B/products -d '{"name":"Rice Miniket","unit":"kg","variants":[{"barcode":"00123","purchase_price":60,"retail_price":75,"opening_stock":50.5}]}' | py 'print(d["id"])')
j $B/products/lookup/2001230125005 | py 'print(d.get("message"))'
j -XPUT $B/settings -d '{"scale_barcode":"1","scale_prefix":"2","scale_mode":"weight"}' >/dev/null
j $B/products/lookup/2001230125005 | py 'print("scale weight", d["name"], d["scan"])'
j -XPUT $B/settings -d '{"scale_mode":"price","scale_price_decimals":"0"}' >/dev/null
j $B/products/lookup/2001230015006 | py 'print("scale price", d["name"], d["scan"])'
j -XPUT $B/settings -d '{"scale_barcode":"0"}' >/dev/null
RIV=$(vid $RI)
j -XPOST $B/sales -d '{"items":[{"variant_id":'$RIV',"qty":1.25}],"payments":[{"account_id":1,"amount":93.75}]}' | py 'print("weighed sale", d.get("grand_total"))'
echo "rice left $(stock $RIV)"

echo "== similar names + copy"
j "$B/products/similar?name=night%20cream" | py 'print([x["name"] for x in d])'
j "$B/products/similar?name=night%20cream&except=$CR" | py 'print(len(d))'
CP=$(j -XPOST $B/products/$CR/duplicate -d '{}' | py 'print(d["id"], d["name"])'); echo "copy $CP"
j "$B/products/${CP%% *}" | py 'v=d["variants"][0]; print(d["name"], v["retail_price"], v["stock_qty"], v["sku"] != "", v["batch_no"])'

echo "== import"
j -XPOST $B/products/import -d '{"dry_run":true,"rows":[{"name":"Lipstick","size":"Red","retail_price":"450","sku":"LIP-R"},{"name":"Lipstick","size":"Pink","retail_price":"abc","sku":"LIP-R"},{"name":"","retail_price":"1"},{"name":"Kajal","expiry_date":"31/12/2027"},{"name":"Gift Set","barcode":"EGG1"}]}' | py 'print(d["ok"], d["products"], [(e["row"], e["message"]) for e in d["errors"]], [w["row"] for w in d["warnings"]])'
j -XPOST $B/products/import -d '{"rows":[{"name":"Lipstick","category":"Makeup","brand":"Glow","size":"Red","purchase_price":"300","retail_price":"450","opening_stock":"6","sku":"LIP-R"},{"name":"Lipstick","category":"Makeup","brand":"Glow","size":"Pink","purchase_price":"300","retail_price":"৳ 1,450","opening_stock":"4"},{"name":"Kajal","category":"makeup","opening_stock":"2","expiry_date":"2027-06-30","batch_no":"K1"}]}' | py 'print(d["ok"], d["created"], d["variants"])'
j "$B/products?q=Lipstick" | py 'print(sorted((r["size"], r["retail_price"], r["stock_qty"], r["category"], r["brand"]) for r in d["data"]))'
$PSQL -tAc "select count(*) from categories where lower(name)='makeup'"
$PSQL -tAc "select b.batch_no, b.qty from stock_batches b join product_variants v on v.id=b.variant_id join products p on p.id=v.product_id where p.name='Kajal'"

echo "== supplier, reorder, branches"
j -XPUT $B/products/$C -d '{"supplier_id":'$SUP',"variants":[{"id":'$CV',"purchase_price":150,"retail_price":220,"low_stock_alert":5,"reorder_qty":24}]}' | py 'print(d.get("message"))'
j "$B/purchase-orders/suggestions" | py 'r=[x for x in d["data"] if x["name"]=="Face Wash"][0]; print("suggest", r["supplier_name"], r["suggested_qty"], r["low"])'
j "$B/purchase-orders/suggestions" | py 'print("no service/bundle:", [x["name"] for x in d["data"] if x["name"] in ("Alteration","Gift Set")])'
j -XPOST $B/purchase-orders/auto-draft -d '{}' | py 'print("drafts", [(c["supplier_name"], c["items"]) for c in d["created"]], "no supplier:", len(d["no_supplier"]) > 0)'
j "$B/purchase-orders?status=draft" | py 'print("draft orders", d["total"])'
j "$B/products/$C/insights" | py 'print("branches", len(d["branches"]), "stock rows", len(d["stock"]))'
j "$B/products/$CR/insights" | py 'print("batches", [(b["batch_no"], b["qty"]) for b in d["batches"]], "purchases", [(p["supplier_name"], p["qty"]) for p in d["purchases"]])'
j "$B/products/$PH/insights" | py 'print("serials", [(s["in_stock"], s["sold"]) for s in d["serials"]])'
echo "== custom fields"
j -XPUT $B/settings -d '{"product_fields":"Fabric, Origin"}' >/dev/null
CF=$(j -XPOST $B/products -d '{"name":"Silk Saree","custom":{"Fabric":"Silk","Origin":"Rajshahi","":"x"},"variants":[{"retail_price":5000}]}' | py 'print(d["id"])')
j "$B/products/$CF" | py 'print(d["custom"])'
j "$B/products?q=Rajshahi" | py 'print("search custom:", [r["name"] for r in d["data"]])'
echo "== purchase return of serial / batch"
PUR=$($PSQL -tAc "select purchase_id from purchase_items where variant_id=$PHV order by id desc limit 1")
PI=$($PSQL -tAc "select id from purchase_items where variant_id=$PHV order by id desc limit 1")
j -XPOST $B/purchases/returns -d '{"purchase_id":'$PUR',"items":[{"purchase_item_id":'$PI',"qty":1}]}' | py 'print("purchase return", d.get("return_no") is not None, d.get("message"))'
j "$B/products/variants/$PHV/serials?status=in_stock" | py 'print("in stock", sorted(x["serial"] for x in d))'
echo "== choose the serials that come back"
j -XPOST $B/purchases -d '{"supplier_id":'$SUP',"items":[{"variant_id":'$PHV',"qty":4,"unit_cost":9000,"serials":["IMEI005","IMEI006","IMEI007","IMEI008"]}]}' | py 'print("purchase", d.get("invoice_no") is not None)'
S4=$(j -XPOST $B/sales -d '{"items":[{"variant_id":'$PHV',"qty":2,"serials":["IMEI005","IMEI006"]}],"payments":[{"account_id":1,"amount":24000}]}' | py 'print(d["id"])')
j $B/sales/$S4 | py 'print("left on invoice", d["items"][0]["serials_left"])'
j -XPOST $B/sales/returns -d '{"sale_id":'$S4',"items":[{"sale_item_id":'$(sitem $S4)',"qty":1,"restock":false,"serials":["IMEI006"]}]}' | py 'print("damaged return", d.get("total"))'
$PSQL -tAc "select serial, status, sale_id is null from variant_serials where serial='IMEI006'"
$PSQL -tAc "select serials from sale_return_items order by id desc limit 1"
j $B/sales/$S4 | py 'print("left on invoice", d["items"][0]["serials_left"])'
j -XPOST $B/sales/exchange -d '{"sale_id":'$S4',"return_items":[{"sale_item_id":'$(sitem $S4)',"qty":1,"serials":["IMEI005"]}],"items":[{"variant_id":'$PHV',"qty":1,"serials":["IMEI007"]}],"payments":[]}' | py 'print("exchange", d.get("invoice_no") is not None, d.get("message"))'
j "$B/products/variants/$PHV/serials?status=in_stock" | py 'print("in stock", sorted(x["serial"] for x in d))'
OO=$(j -XPOST $B/online-orders -d '{"source":"facebook","customer_name":"Phone Buyer","phone":"01712345066","address":"Mirpur","items":[{"variant_id":'$PHV',"qty":1,"unit_price":12000}],"delivery_charge":0}' | py 'print(d["id"])')
j -XPOST $B/online-orders/$OO/status -d '{"status":"confirmed"}' >/dev/null
j $B/online-orders/$OO | py 'print("order item serial?", d["items"][0]["track_serial"])'
j -XPOST $B/online-orders/$OO/status -d '{"status":"shipped"}' | py 'print(d.get("message"))'
j -XPOST $B/online-orders/$OO/status -d '{"status":"shipped","serials":{"'$($PSQL -tAc "select id from online_order_items where order_id=$OO")'":["IMEI008"]}}' | py 'print("shipped", d["status"])'
$PSQL -tAc "select serial, status from variant_serials where serial='IMEI008'"
