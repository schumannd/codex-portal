# Startup and migration

The managed application stack is Caddy, codex-portal and codex-telegram.
System SSH and other unrelated host services are not managed by this installer.
`install.sh` installs both application units and `/usr/local/sbin/codex-start-services`.
The startup script enables and restarts all three services and checks their state.
Enabled systemd units run on every boot without login or a shell session.
Both application units restart on exit, retrying every 5 or 10 seconds without
exhausting systemd's start-rate limit. This does not detect a hung process.

On the existing server, from the source directory:

```sh
sudo bash deploy/install.sh
sudo systemctl is-enabled caddy codex-portal codex-telegram
sudo systemctl is-active caddy codex-portal codex-telegram
sudo journalctl -u codex-telegram -n 100 --no-pager
```

The installer now requires Telegram configuration instead of silently omitting
the bot. Later, `sudo codex-start-services` reapplies startup enablement and
restarts the stack. Restarting interrupts active requests.

## Moving to another server

1. Clone `https://github.com/schumannd/codex-portal.git` on the new Ubuntu/Debian
   host. Install Node 24+, Caddy, and bubblewrap as described in README.md.
2. Securely restore `/etc/codex-portal.env`, `/etc/codex-telegram.env`, and, if
   used, `/etc/codex-github.env` with root ownership and mode 600. Never put
   their contents in Git. Required bot keys are TELEGRAM_TOKEN,
   TELEGRAM_DAVID_ID and TELEGRAM_SAF_ID; preserve the other existing settings.
3. For a consistent final backup, stop codex-portal and codex-telegram on the
   old host, then securely copy the entire `/var/lib/codex-portal` directory.
   It includes SQLite databases (including WAL files), conversation memory,
   uploads, Codex login and service-user SSH credentials. Keep this backup
   private and encrypted. Do not run two pollers with the same bot token.
4. Restore that directory on the new host before installing. Run
   `sudo bash deploy/install.sh` from the cloned source, then
   `sudo chown -R codexportal:codexportal /var/lib/codex-portal` and
   `sudo codex-start-services`. A different numeric service UID requires the
   ownership correction. Reauthenticate Codex as codexportal if needed.
5. Transfer any additional Caddy site definitions intentionally, update DNS
   to the new host, and verify HTTPS and outbound Telegram connectivity.
   Check the enabled/active commands above and send `/status` to the bot.
6. Reboot the new host during a maintenance window. After reconnecting,
   repeat the enabled/active checks and `/status` before retiring the old host.

A repository alone cannot transfer secrets, login state, data, DNS, or install
itself on a replacement server. Run this installation procedure on every new
host. An enabled service confirms boot configuration; an active service does
not by itself prove Telegram delivery or successful Codex authentication.
