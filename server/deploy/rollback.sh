#!/usr/bin/env bash
# Go back to an earlier BikriPro release on this VPS. Run as root:
#   bikripro-rollback            list the releases kept here (newest first)
#   bikripro-rollback previous   the release before the current one
#   bikripro-rollback <release>  a release by name, as listed
# This switches the code and the web app only (both live in the release folder). Shop databases stay as they are: if an update changed
# them, restore the copy made just before it (shown below) with pg_restore.
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "Run as root."; exit 1; }
cd /srv/bikripro/releases
CURRENT="$(basename "$(readlink -f /srv/bikripro/current)")"
mapfile -t ALL < <(ls -1t)

if [ $# -eq 0 ]; then
  for r in "${ALL[@]}"; do
    rev="$(cat "$r/REVISION" 2>/dev/null | cut -c1-7 || true)"
    printf '%s %s%s\n' "$([ "$r" = "$CURRENT" ] && echo '*' || echo ' ')" "$r" "${rev:+  (commit $rev)}"
  done
  echo; echo "* = running now. Use: bikripro-rollback previous   or   bikripro-rollback <release>"
  exit 0
fi

TARGET="$1"
if [ "$TARGET" = previous ]; then
  TARGET=""
  for i in "${!ALL[@]}"; do [ "${ALL[$i]}" = "$CURRENT" ] && TARGET="${ALL[$((i + 1))]:-}"; done
  [ -n "$TARGET" ] || { echo "No earlier release is kept here."; exit 1; }
fi
echo "$TARGET" | grep -Eq '^[0-9]{14}(-[0-9a-f]+)?$' && [ -d "$TARGET/server" ] || { echo "No release \"$TARGET\". Run bikripro-rollback to see the list."; exit 1; }
[ "$TARGET" != "$CURRENT" ] || { echo "$TARGET is already running."; exit 0; }

exec 9>/run/bikripro-update.lock
flock -n 9 || { echo "An update is running. Try again when it finishes."; exit 1; }
ln -sfn "/srv/bikripro/releases/$TARGET" /srv/bikripro/current
systemctl restart bikripro 9>&-
for i in $(seq 1 20); do curl -fsS http://127.0.0.1:8788/healthz >/dev/null 2>&1 && break; sleep 1; done
curl -fsS http://127.0.0.1:8788/healthz >/dev/null && echo "Running $TARGET again (was $CURRENT)." || { echo "BikriPro did not start; see: journalctl -u bikripro -n 50"; exit 1; }
if [ -d "/srv/bikripro/backups/pre-update-$CURRENT" ]; then
  echo "Databases as they were before $CURRENT: /srv/bikripro/backups/pre-update-$CURRENT"
  echo "Restore one shop only if that update changed its data:"
  echo "  sudo -u bikripro pg_restore --clean --if-exists -d bikripro_shop_<shop> /srv/bikripro/backups/pre-update-$CURRENT/bikripro_shop_<shop>.dump"
fi
