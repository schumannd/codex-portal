#!/usr/bin/env bash
# Run as root from the uploaded source directory on Debian/Ubuntu with Node 24 installed.
set -euo pipefail
source_dir=$(pwd -P)
if [[ $EUID -ne 0 ]]; then echo 'Run as root' >&2; exit 1; fi
if [[ ! -s /etc/codex-telegram.env ]]; then
  echo 'Restore /etc/codex-telegram.env securely first; refusing to install an incomplete stack.' >&2
  exit 1
fi
node -e 'if(Number(process.versions.node.split(".")[0])<24)process.exit(1)'
command -v caddy >/dev/null || { echo 'Install Caddy from its official Debian repository first' >&2; exit 1; }
command -v bwrap >/dev/null || { echo "Install bubblewrap before installing the portal." >&2; exit 1; }
id codexportal >/dev/null 2>&1 || useradd --system --create-home --home-dir /var/lib/codex-portal --shell /bin/bash codexportal
install -d -m 755 /opt/codex-portal
# Do not upload local runtime data or secrets.
tar --exclude='./data' --exclude='./node_modules' --exclude='./.env' --exclude='./.git' -cf - . | tar -xf - -C /opt/codex-portal
cd /opt/codex-portal
if [[ -f package-lock.json ]]; then
  npm ci --omit=dev
else
  npm install --omit=dev
fi
npm install -g @openai/codex
chown -R codexportal:codexportal /opt/codex-portal
chmod -R go-w /opt/codex-portal
if [[ ! -f /etc/codex-portal.env ]]; then
  (umask 077; printf 'ORIGIN=https://app.schumann.com.de\n' > /etc/codex-portal.env)
fi
install -m 644 deploy/codex-portal.service /etc/systemd/system/codex-portal.service
# Install the reboot-capable entry point from the uploaded source, outside the
# application checkout that Codex can edit.
install -d -o root -g root -m 755 /usr/local/lib/codex-telegram
install -o root -g root -m 644 "$source_dir"/src/*.mjs /usr/local/lib/codex-telegram/
install -o root -g root -m 755 "$source_dir"/deploy/restart-host.sh /usr/local/lib/codex-telegram/
install -m 644 deploy/codex-telegram.service /etc/systemd/system/codex-telegram.service
install -m 755 deploy/start-services.sh /usr/local/sbin/codex-start-services
# Preserve existing Caddy sites. Add an import rather than replacing the main config.
install -d -m 755 /etc/caddy/sites
install -m 644 deploy/Caddyfile /etc/caddy/sites/codex-portal.caddy
if ! grep -qF 'import /etc/caddy/sites/*.caddy' /etc/caddy/Caddyfile; then
  printf '\nimport /etc/caddy/sites/*.caddy\n' >> /etc/caddy/Caddyfile
fi
caddy validate --config /etc/caddy/Caddyfile
/usr/local/sbin/codex-start-services
printf 'Portal installed. Authenticate Codex as codexportal, then manually create an account and issue an enrollment code.\n'
