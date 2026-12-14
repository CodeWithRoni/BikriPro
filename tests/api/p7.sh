B=${API:-http://localhost:5055/api}
login(){ curl -s -XPOST $B/auth/login -H 'Content-Type: application/json' -d '{"username":"'$1'","password":"'$2'"}' | python3 -c 'import sys,json;print(json.load(sys.stdin)["token"])'; }
TOK=$(login admin admin123)
j(){ curl -s -H "Authorization: Bearer $TOK" -H 'Content-Type: application/json' "$@"; echo; }
as(){ local t=$1; shift; curl -s -H "Authorization: Bearer $t" -H 'Content-Type: application/json' "$@"; echo; }
py(){ python3 -c "import sys,json;d=json.load(sys.stdin);$1"; }

echo "== permissions list and role defaults"
j $B/permissions | py 'print(len(d["groups"]), sum(len(g["items"]) for g in d["groups"]), "cashier:", sorted(d["roles"]["cashier"]))'
j $B/permissions | py 'print("manager has cost/users/settings:", "cost" in d["roles"]["manager"], "users" in d["roles"]["manager"], "settings" in d["roles"]["manager"])'

echo "== a cashier with their own permissions"
U=$(j -XPOST $B/users -d '{"name":"Perm Test","username":"perm1","password":"perm12345","role":"cashier","perms":["pos","purchase","cost","nonsense"]}' | py 'print(d["id"])')
j $B/users | py 'u=[x for x in d if x["username"]=="perm1"][0]; print("own:", u["own_perms"], sorted(u["perms"]))'
T=$(login perm1 perm12345)
as $T $B/auth/me | py 'print("me:", d["user"]["role"], sorted(d["user"]["perms"]), d["user"]["own_perms"])'
as $T "$B/purchases?limit=1" | py 'print("purchases allowed:", "data" in d)'
as $T "$B/expenses" | py 'print("expenses:", d.get("message"))'
as $T "$B/products?limit=1" | py 'print("sees cost:", "purchase_price" in d["data"][0])'
as $T -XPOST $B/customers -d '{"name":"From POS","phone":"01799999001"}' | py 'print("add customer from POS:", "id" in d)'
as $T $B/users | py 'print("users page:", d.get("message"))'

echo "== take POS away: no selling"
j -XPUT $B/users/$U -d '{"perms":["purchase"]}' | py 'print(d["message"])'
as $T -XPOST $B/sales -d '{"items":[{"variant_id":1,"qty":1}],"payments":[]}' | py 'print("sell:", d.get("message"))'
as $T "$B/products?limit=1" | py 'print("sees cost:", "purchase_price" in d["data"][0])'

echo "== back to the role list; change the cashier role"
j -XPUT $B/users/$U -d '{"perms":null}' | py 'print(d["message"])'
j -XPUT $B/permissions/roles -d '{"manager":["pos","reports"],"cashier":["pos","expenses","bogus"]}' | py 'print("saved:", d)'
as $T "$B/expenses" | py 'print("expenses now:", "data" in d)'
as $T "$B/purchases?limit=1" | py 'print("purchases now:", d.get("message"))'
as $T -XPUT $B/permissions/roles -d '{"cashier":["pos","settings"]}' | py 'print("cashier sets roles:", d.get("message"))'

echo "== a manager who may manage users, but not permissions or admins"
j -XPUT $B/permissions/roles -d '{"manager":["pos","users"],"cashier":["pos"]}' >/dev/null
M=$(j -XPOST $B/users -d '{"name":"Mgr Users","username":"mgr9","password":"mgr912345","role":"manager"}' | py 'print(d["id"])')
TM=$(login mgr9 mgr912345)
as $TM -XPOST $B/users -d '{"name":"Boss","username":"boss9","password":"boss12345","role":"admin"}' | py 'print("make admin:", d.get("message"))'
N=$(as $TM -XPOST $B/users -d '{"name":"New Cash","username":"cash9","password":"cash912345","role":"cashier","perms":["settings","users"]}' | py 'print(d["id"])')
j $B/users | py 'u=[x for x in d if x["username"]=="cash9"][0]; print("perms ignored:", u["own_perms"], sorted(u["perms"]))'
as $TM -XPUT $B/users/1 -d '{"name":"Hacked"}' | py 'print("edit admin:", d.get("message"))'
as $TM -XPUT $B/permissions/roles -d '{"cashier":["pos","settings"]}' | py 'print("set roles:", d.get("message"))'
as $TM -XPUT $B/settings -d '{"shop_name":"x"}' | py 'print("settings:", d.get("message"))'

echo "== defaults back"
j -XPUT $B/permissions/roles -d "$(j $B/permissions | python3 -c 'import sys,json;print(json.dumps(json.load(sys.stdin)["defaults"]))')" | py 'print("cashier:", sorted(d["cashier"]))'

echo "== old supplier due paid on the purchase screen"
SP=$(j -XPOST $B/suppliers -d '{"name":"Due Supplier","phone":"01700000077"}' | py 'print(d["id"])')
j -XPOST $B/purchases -d '{"supplier_id":'$SP',"items":[{"variant_id":1,"qty":2,"unit_cost":100}]}' | py 'print("first bill due", d["due_amount"])'
j -XPOST $B/purchases -d '{"supplier_id":'$SP',"items":[{"variant_id":1,"qty":1,"unit_cost":100}],"old_due":{"amount":500,"account_id":1}}' | py 'print(d.get("message"))'
P2=$(j -XPOST $B/purchases -d '{"supplier_id":'$SP',"items":[{"variant_id":1,"qty":1,"unit_cost":100}],"old_due":{"amount":150,"account_id":1}}' | py 'print(d["id"], d["due_amount"], d["old_due_payment"]["amount"], d["old_due_payment"]["voucher_no"] is not None)')
echo "second bill: $P2"
$PSQL -tAc "select purchase_id is null, amount from supplier_payments where supplier_id=$SP"
$PSQL -tAc "select due_amount from purchases where supplier_id=$SP order by id"
j $B/suppliers/$SP | py 'print("supplier owes", d["balance"])'

echo "== old customer due taken at the POS"
CU=$(j -XPOST $B/customers -d '{"name":"Due Customer","phone":"01800000077"}' | py 'print(d["id"])')
j -XPOST $B/sales -d '{"customer_id":'$CU',"items":[{"variant_id":1,"qty":1}],"payments":[],"next_payment_date":"2030-01-01"}' | py 'print("first sale due", d["due_amount"] > 0)'
j -XPOST $B/sales -d '{"items":[{"variant_id":1,"qty":1}],"payments":[{"account_id":1,"amount":5000}],"old_due":{"amount":10,"account_id":1}}' | py 'print(d.get("message"))'
S=$(j -XPOST $B/sales -d '{"customer_id":'$CU',"items":[{"variant_id":1,"qty":1}],"payments":[{"account_id":1,"amount":5000}],"old_due":{"amount":100,"account_id":1}}' | py 'print(d["id"], d["old_due_collection"]["amount"], d["old_due_collection"]["receipt_no"] is not None)')
echo "sale: $S"
SID=${S%% *}
$PSQL -tAc "select sale_id is null, amount from customer_collections where customer_id=$CU"
j -XPOST $B/sales/$SID/cancel -d '{"reason":"test old due","pin":"1234"}' | py 'print("cancel", d.get("status"))'
$PSQL -tAc "select count(*) from customer_collections where customer_id=$CU"

echo "== notes are private"
j -XPOST $B/notes -d '{"title":"Order eggs","body":"<b>call</b><script>x</script>","priority":"urgent","remind_at":"2026-01-01T10:00"}' | py 'print(len(d), d[0]["title"], d[0]["body"], d[0]["remind_at"])'
j -XPOST $B/notes -d '{"title":"  "}' | py 'print(d.get("message"))'
N=$(j $B/notes | py 'print(d[0]["id"])')
curl -s -H "Authorization: Bearer $T" $B/notes; echo
curl -s -H "Authorization: Bearer $T" -H 'Content-Type: application/json' -XPOST $B/notes -d '{"id":'$N',"title":"x"}'; echo
curl -s -H "Authorization: Bearer $T" -XDELETE $B/notes/$N; echo
j -XPOST $B/notes -d '{"id":'$N',"title":"Order eggs","status":"done"}' | py 'print(d[0]["status"])'

echo "== customer credit limit (owner only)"
CL=$(j -XPOST $B/customers -d '{"name":"Limit Customer","phone":"01900000088"}' | py 'print(d["id"])')
curl -s -H "Authorization: Bearer $T" -H 'Content-Type: application/json' -XPUT $B/customers/$CL/credit-limit -d '{"credit_limit":5000}' | py 'print("cashier sets limit:", d.get("message"))'
j -XPUT $B/customers/$CL/credit-limit -d '{"credit_limit":1500}' | py 'print("owner sets limit:", d["credit_limit"])'
j $B/customers/$CL | py 'print("customer shows limit:", d["credit_limit"])'
SALE='{"customer_id":'$CL',"items":[{"variant_id":1,"qty":1}],"payments":[],"next_payment_date":"2030-01-01"}'
curl -s -H "Authorization: Bearer $T" -H 'Content-Type: application/json' -XPOST $B/sales -d "$SALE" | py 'print("cashier 1st credit sale:", d.get("due_amount", d.get("message")))'
curl -s -H "Authorization: Bearer $T" -H 'Content-Type: application/json' -XPOST $B/sales -d "$SALE" | py 'print("cashier 2nd credit sale:", d.get("due_amount", d.get("message")))'
j -XPOST $B/sales -d "$SALE" | py 'print("owner over the limit:", d.get("due_amount", d.get("message")))'
j -XPUT $B/customers/$CL/credit-limit -d '{"credit_limit":""}' | py 'print("limit removed:", d["credit_limit"])'
curl -s -H "Authorization: Bearer $T" -H 'Content-Type: application/json' -XPOST $B/sales -d "$SALE" | py 'print("cashier after removing:", d.get("due_amount", d.get("message")))'
