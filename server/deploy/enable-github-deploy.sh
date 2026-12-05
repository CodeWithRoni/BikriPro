#!/usr/bin/env bash
# Let GitHub's "Deploy to VPS" button update this server — and do nothing else. Run once on the VPS as root:
#   bash /srv/bikripro-src/server/deploy/enable-github-deploy.sh <VPS IP>
# Creates the user bikripro-deploy, whose only possible command is `bikripro-update <commit>`, makes a new SSH
# key for it, and prints the three values to store in GitHub (Settings → Secrets and variables → Actions):
#   VPS_HOST, VPS_KNOWN_HOSTS and VPS_SSH_KEY. Run it again to replace the key (the old one stops working).
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "Run as root."; exit 1; }
HOST="${1:-}"
echo "$HOST" | grep -Eq '^[0-9]{1,3}(\.[0-9]{1,3}){3}$|^[a-z0-9.-]+\.[a-z]{2,}$' || { echo "Usage: bash enable-github-deploy.sh <VPS IP>"; exit 1; }
[ -x /usr/local/bin/bikripro-update ] || { echo "Install BikriPro first (install.sh)."; exit 1; }

id bikripro-deploy >/dev/null 2>&1 || useradd --create-home --shell /bin/bash bikripro-deploy
passwd -l bikripro-deploy >/dev/null

# The only thing that key can run: "deploy <full commit id>".
cat > /usr/local/bin/bikripro-ci-gate <<'GATE'
#!/usr/bin/env bash
set -euo pipefail
if [[ "${SSH_ORIGINAL_COMMAND:-}" =~ ^deploy\ ([0-9a-f]{40})$ ]]; then
  exec sudo -n /usr/local/bin/bikripro-update "${BASH_REMATCH[1]}"
fi
echo "Only 'deploy <commit>' is allowed here." >&2
exit 1
GATE
chmod 755 /usr/local/bin/bikripro-ci-gate
echo 'bikripro-deploy ALL=(root) NOPASSWD: /usr/local/bin/bikripro-update' > /etc/sudoers.d/bikripro-deploy.tmp
chmod 440 /etc/sudoers.d/bikripro-deploy.tmp
visudo -cf /etc/sudoers.d/bikripro-deploy.tmp >/dev/null && mv /etc/sudoers.d/bikripro-deploy.tmp /etc/sudoers.d/bikripro-deploy

TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
ssh-keygen -q -t ed25519 -N '' -C "github-deploy@$(hostname)" -f "$TMP/key"
install -d -m 700 -o bikripro-deploy -g bikripro-deploy /home/bikripro-deploy/.ssh
echo "restrict,command=\"/usr/local/bin/bikripro-ci-gate\" $(cat "$TMP/key.pub")" > /home/bikripro-deploy/.ssh/authorized_keys
chown bikripro-deploy:bikripro-deploy /home/bikripro-deploy/.ssh/authorized_keys
chmod 600 /home/bikripro-deploy/.ssh/authorized_keys

KNOWN=""
for f in /etc/ssh/ssh_host_ed25519_key.pub /etc/ssh/ssh_host_ecdsa_key.pub /etc/ssh/ssh_host_rsa_key.pub; do
  [ -f "$f" ] && KNOWN+="$HOST $(cut -d' ' -f1,2 "$f")"$'\n'
done

cat <<EOF

GitHub deploy is ready. In GitHub open: your repository → Settings → Secrets and variables → Actions →
New repository secret, and add these three (copy each value exactly, nothing else):

── VPS_HOST ─────────────────────────────────────────────
$HOST
── VPS_KNOWN_HOSTS ──────────────────────────────────────
${KNOWN%$'\n'}
── VPS_SSH_KEY (all lines, BEGIN to END) ────────────────
$(cat "$TMP/key")
─────────────────────────────────────────────────────────
This key is not kept on the server. Do not send it to anyone else; if it leaks, run this script again.
EOF
