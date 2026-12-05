#!/usr/bin/env bash
# Nightly safety copy of every shop on the VPS (cron runs it as bikripro at 02:30 Dhaka): a full
# PostgreSQL dump of each shop database and of the shop list, plus each shop's product photos.
# Kept 7 days in /srv/bikripro/backups. Shops can also download their own backup file in the app.
# Optional: BIKRIPRO_OFFSITE (an rclone remote such as "gdrive:bikripro-server") copies them off the VPS.
# `bikripro-backup <label>` (e.g. before an update) writes to backups/<label> instead of today's folder.
set -euo pipefail
set -a; . /etc/bikripro/bikripro.env; set +a
LABEL="${1:-$(date -u +%Y-%m-%d)}"
echo "$LABEL" | grep -Eq '^[A-Za-z0-9._-]{1,80}$' || { echo "Bad backup label"; exit 1; }
DIR=/srv/bikripro/backups/$LABEL
mkdir -p "$DIR"; chmod 700 /srv/bikripro/backups "$DIR"
for db in "$BIKRIPRO_CONTROL_DB" $(psql -d "$BIKRIPRO_CONTROL_DB" -tAc "select db_name from shops order by subdomain"); do
  pg_dump -Fc -Z 6 -d "$db" -f "$DIR/$db.dump.tmp" && mv "$DIR/$db.dump.tmp" "$DIR/$db.dump"
  echo "$(date -u +%FT%TZ) $db $(du -h "$DIR/$db.dump" | cut -f1)"
done
if [ -d "${BIKRIPRO_UPLOAD_ROOT:-/srv/bikripro/uploads}" ]; then
  tar -C "${BIKRIPRO_UPLOAD_ROOT:-/srv/bikripro/uploads}" -czf "$DIR/uploads.tar.gz.tmp" . && mv "$DIR/uploads.tar.gz.tmp" "$DIR/uploads.tar.gz"
fi
find /srv/bikripro/backups -mindepth 1 -maxdepth 1 -type d -mtime +7 -exec rm -rf {} +
if [ -n "${BIKRIPRO_OFFSITE:-}" ] && command -v rclone >/dev/null; then
  rclone copy "$DIR" "$BIKRIPRO_OFFSITE/$(basename "$DIR")" && echo "copied off-site"
fi
# Restore one shop:  pg_restore --clean --if-exists -d bikripro_shop_<shop> /srv/bikripro/backups/<day>/bikripro_shop_<shop>.dump
