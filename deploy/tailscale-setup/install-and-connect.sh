#!/bin/sh
set -eu
if [ "$(id -u)" -ne 0 ]; then
  echo 'Run this script as root on the Hetzner host.' >&2
  exit 1
fi
setup_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
expected=4207f322e10ad26b3054abe7c99dfb54da09843c8d0a50d0a82f8eff4972a0d1
actual=$(sha256sum "$setup_dir/official-install.sh")
actual=${actual%% *}
if [ "$actual" != "$expected" ]; then
  echo 'Official installer changed; refusing to execute it.' >&2
  exit 1
fi
if ! command -v tailscale >/dev/null 2>&1; then
  sh "$setup_dir/official-install.sh"
fi
systemctl enable --now tailscaled
# Preserve the server's current DNS configuration. No exit node or subnet routes.
tailscale up --accept-dns=false
tailscale status
