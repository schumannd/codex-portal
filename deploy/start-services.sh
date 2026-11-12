#!/usr/bin/env bash
# Reconcile the known portal stack after installation or migration.
# systemd starts the enabled units on every subsequent boot.
set -euo pipefail
if [[ $EUID -ne 0 ]]; then echo 'Run as root' >&2; exit 1; fi
for config in /etc/codex-portal.env /etc/codex-telegram.env; do
  if [[ ! -s "$config" ]]; then
    echo "Required configuration missing or empty: $config. Restore it securely before starting services." >&2
    exit 1
  fi
done
for key in TELEGRAM_TOKEN TELEGRAM_DAVID_ID TELEGRAM_SAF_ID; do
  if ! grep -Eq "^[[:space:]]*${key}=.+" /etc/codex-telegram.env; then
    echo "Missing required Telegram setting: $key" >&2
    exit 1
  fi
done
systemctl daemon-reload
systemctl enable caddy.service codex-portal.service codex-telegram.service
# Restart applies updated source/configuration and also starts stopped units.
systemctl restart caddy.service codex-portal.service codex-telegram.service
for service in caddy codex-portal codex-telegram; do
  systemctl is-enabled --quiet "$service.service"
  if ! systemctl is-active --quiet "$service.service"; then
    systemctl status --no-pager "$service.service" >&2 || true
    exit 1
  fi
done
echo 'Caddy, portal and Telegram are active and enabled for boot.'
