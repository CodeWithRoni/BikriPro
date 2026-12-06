#!/usr/bin/env bash
# One-time setup of a fresh Ubuntu 24.04 VPS for BikriPro. Run as root:
#   BIKRIPRO_BASE_DOMAIN=bikripro.com.bd BIKRIPRO_ADMIN_EMAIL=you@example.com bash setup-ubuntu.sh
# Installs PostgreSQL 16, Node.js 22 and Caddy, adds 2 GB swap, a firewall, the bikripro user,
# the database role and the shop list. The database password is generated here and only
# written to /etc/bikripro/bikripro.env — it is never printed.
set -euo pipefail
: "${BIKRIPRO_BASE_DOMAIN:?set BIKRIPRO_BASE_DOMAIN, e.g. bikripro.com.bd}"
: "${BIKRIPRO_ADMIN_EMAIL:?set BIKRIPRO_ADMIN_EMAIL, used for certificate notices}"
HERE="$(cd "$(dirname "$0")" && pwd)"
export DEBIAN_FRONTEND=noninteractive NEEDRESTART_MODE=a

apt-get update
apt-get -y upgrade
apt-get -y install curl ca-certificates gnupg ufw rsync git sudo unattended-upgrades postgresql-16

# Node.js 22 (NodeSource)
if ! command -v node >/dev/null || ! node -v | grep -q '^v22'; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  apt-get -y install nodejs
fi
# Caddy (official repository)
if ! command -v caddy >/dev/null; then
  curl -1sLf https://dl.cloudsmith.io/public/caddy/stable/gpg.key | gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt > /etc/apt/sources.list.d/caddy-stable.list
  apt-get update && apt-get -y install caddy
fi

# 2 GB swap so a busy moment never kills PostgreSQL.
if ! swapon --show | grep -q /swapfile; then
  fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile
  echo '/swapfile none swap sw 0 0' >> /etc/fstab
  echo 'vm.swappiness=10' > /etc/sysctl.d/90-bikripro.conf && sysctl -p /etc/sysctl.d/90-bikripro.conf
fi

# Firewall: SSH and web only. PostgreSQL and the Node server stay on localhost.
ufw allow OpenSSH
ufw allow 80/tcp
ufw allow 443/tcp
ufw --force enable

# BikriPro user and folders.
id bikripro >/dev/null 2>&1 || useradd --system --create-home --home-dir /srv/bikripro --shell /bin/bash bikripro
mkdir -p /srv/bikripro/{releases,logs,backups,uploads} /etc/bikripro
chown -R bikripro:bikripro /srv/bikripro
chmod 750 /srv/bikripro
chmod 700 /srv/bikripro/backups

# PostgreSQL: tuning, the login role (owns every shop database), the shop list.
install -m 644 "$HERE/postgresql-2gb.conf" /etc/postgresql/16/main/conf.d/bikripro.conf
systemctl restart postgresql
sudo -u postgres psql -q -v ON_ERROR_STOP=1 -c "do \$\$ begin if not exists (select 1 from pg_roles where rolname='bikripro') then create role bikripro login createdb; end if; end \$\$;"
if [ ! -f /etc/bikripro/bikripro.env ]; then
  PW="$(openssl rand -hex 24)"
  sudo -u postgres psql -q -c "alter role bikripro password '$PW'"
  cat > /etc/bikripro/bikripro.env <<ENV
BIKRIPRO_BASE_DOMAIN=$BIKRIPRO_BASE_DOMAIN
BIKRIPRO_ADMIN_EMAIL=$BIKRIPRO_ADMIN_EMAIL
BIKRIPRO_PORT=8788
BIKRIPRO_CONTROL_DB=bikripro_control
BIKRIPRO_UPLOAD_ROOT=/srv/bikripro/uploads
BIKRIPRO_BACKUP_DIR=/srv/bikripro/backups
PGHOST=127.0.0.1
PGPORT=5432
PGUSER=bikripro
PGPASSWORD=$PW
# Optional: one shared Google project for shops that have not saved their own Google keys (Shop Setup → Google Drive).
# OAuth client (Web application) with redirect URI https://$BIKRIPRO_BASE_DOMAIN/oauth/google, then restart bikripro.
GOOGLE_CLIENT_ID=
GOOGLE_CLIENT_SECRET=
GOOGLE_REDIRECT_URI=https://$BIKRIPRO_BASE_DOMAIN/oauth/google
ENV
  unset PW
fi
chown root:bikripro /etc/bikripro/bikripro.env && chmod 640 /etc/bikripro/bikripro.env
sudo -u postgres psql -tAc "select 1 from pg_database where datname='bikripro_control'" | grep -q 1 || sudo -u postgres createdb -O bikripro bikripro_control

# Caddy and the service file (the code itself arrives with update.sh).
grep -q BIKRIPRO_ADMIN_EMAIL /etc/default/caddy 2>/dev/null || echo "BIKRIPRO_ADMIN_EMAIL=$BIKRIPRO_ADMIN_EMAIL" >> /etc/default/caddy
mkdir -p /etc/systemd/system/caddy.service.d
printf '[Service]\nEnvironmentFile=-/etc/default/caddy\n' > /etc/systemd/system/caddy.service.d/bikripro.conf
sed "s/bikripro\.example\.com/$BIKRIPRO_BASE_DOMAIN/g" "$HERE/Caddyfile" > /etc/caddy/Caddyfile
install -m 644 "$HERE/bikripro.service" /etc/systemd/system/bikripro.service
install -m 755 "$HERE/backup.sh" /usr/local/bin/bikripro-backup
echo '30 20 * * * bikripro /usr/local/bin/bikripro-backup >> /srv/bikripro/logs/backup.log 2>&1' > /etc/cron.d/bikripro-backup  # 02:30 Dhaka
systemctl daemon-reload
systemctl enable bikripro caddy
systemctl restart caddy
echo "Server setup done."
