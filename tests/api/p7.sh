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
