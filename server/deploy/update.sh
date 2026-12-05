#!/usr/bin/env bash
# Update this VPS from GitHub. Run as root:
#   bikripro-update              the latest main
#   bikripro-update <commit>     exactly that commit (what the "Deploy to VPS" button on GitHub sends)
# Downloads the code, builds the web app here, installs it as a new release, copies every shop database
# (backups/pre-update-<release>), brings the databases up to date and restarts the server. If the build
# fails, the running version is left untouched. Undo the code with bikripro-rollback.
set -euo pipefail
export HOME=/root
SRC=/srv/bikripro-src
REF="${1:-${BIKRIPRO_BRANCH:-main}}"
[ "$(id -u)" = 0 ] || { echo "Run as root."; exit 1; }
[ -f /etc/bikripro/bikripro.env ] || { echo "Run install.sh first."; exit 1; }
echo "$REF" | grep -Eq '^([0-9a-f]{7,40}|[A-Za-z0-9._/-]{1,100})$' || { echo "Bad commit or branch: $REF"; exit 1; }
# One update at a time.
exec 9>/run/bikripro-update.lock
flock -n 9 || { echo "Another update is running. Try again when it finishes."; exit 1; }

git -C "$SRC" fetch -q --depth 1 origin "$REF"
git -C "$SRC" reset -q --hard FETCH_HEAD
REL="$(date -u +%Y%m%d%H%M%S)-$(git -C "$SRC" rev-parse --short HEAD)"
echo "==> Building $REL"

# The web app, with its API at /api on each shop's own address. Desktop/mobile tooling is not needed here.
cd "$SRC/frontend"
export ELECTRON_SKIP_BINARY_DOWNLOAD=1 PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 CYPRESS_INSTALL_BINARY=0
export NODE_OPTIONS=--max-old-space-size=1024
npm ci --no-audit --no-fund --loglevel=error
npm run build:vps

R="/srv/bikripro/releases/$REL"
mkdir -p "$R"
rsync -a --delete --exclude node_modules --exclude uploads --exclude .env "$SRC/backend" "$SRC/server" "$R/"
mkdir -p "$R/supabase" && rsync -a --delete "$SRC/supabase/migrations" "$R/supabase/"
rsync -a --delete "$SRC/frontend/dist/" "$R/app/"
git -C "$SRC" rev-parse HEAD > "$R/REVISION"
chown -R bikripro:bikripro "$R"
sudo -u bikripro -H bash -c "cd '$R/backend' && npm ci --omit=dev --no-audit --no-fund --loglevel=error"
sudo -u bikripro -H bash -c "cd '$R/server' && npm ci --omit=dev --no-audit --no-fund --loglevel=error"

# Switch over.
ln -sfn "$R" /srv/bikripro/current
cat > /usr/local/bin/bikripro <<'CLI'
#!/usr/bin/env bash
set -a; . /etc/bikripro/bikripro.env; set +a
cd /srv/bikripro/current/server && exec node cli.mjs "$@"
CLI
chmod 755 /usr/local/bin/bikripro
install -m 755 "$SRC/server/deploy/update.sh" /usr/local/bin/bikripro-update
install -m 755 "$SRC/server/deploy/backup.sh" /usr/local/bin/bikripro-backup
install -m 755 "$SRC/server/deploy/rollback.sh" /usr/local/bin/bikripro-rollback
install -m 644 "$SRC/server/deploy/bikripro.service" /etc/systemd/system/bikripro.service
systemctl daemon-reload
# Caddy settings from this release, for this domain (kept as they are if the new file has a mistake).
DOMAIN="$(. /etc/bikripro/bikripro.env; echo "$BIKRIPRO_BASE_DOMAIN")"
sed "s/bikripro\.example\.com/$DOMAIN/g" "$SRC/server/deploy/Caddyfile" > /etc/caddy/Caddyfile.new
if (set -a; . /etc/default/caddy; set +a; caddy validate --config /etc/caddy/Caddyfile.new --adapter caddyfile >/dev/null 2>&1); then
  mv /etc/caddy/Caddyfile.new /etc/caddy/Caddyfile; systemctl reload caddy || systemctl restart caddy
else
  rm -f /etc/caddy/Caddyfile.new; echo "Warning: the new Caddyfile did not validate; kept the old one"
fi

sudo -u bikripro bikripro init
# A copy of every shop before its database changes (kept 7 days, like the nightly copies).
sudo -u bikripro /usr/local/bin/bikripro-backup "pre-update-$REL" >/dev/null && echo "==> Databases copied to /srv/bikripro/backups/pre-update-$REL"
sudo -u bikripro bikripro migrate
systemctl restart bikripro 9>&-
for i in $(seq 1 20); do curl -fsS http://127.0.0.1:8788/healthz >/dev/null 2>&1 && break; sleep 1; done
curl -fsS http://127.0.0.1:8788/healthz >/dev/null && echo "==> BikriPro $REL is live" || { echo "BikriPro did not start; see: journalctl -u bikripro -n 50"; exit 1; }
ls -1dt /srv/bikripro/releases/* | tail -n +6 | xargs -r rm -rf   # keep the last 5 releases
