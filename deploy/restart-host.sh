#!/bin/sh
# systemd supplies the main process exit status to this root-owned hook.
if [ "${SERVICE_RESULT:-}" = exit-code ] &&
   [ "${EXIT_CODE:-}" = exited ] &&
   [ "${EXIT_STATUS:-}" = 77 ]; then
  exec /usr/bin/systemctl --no-block reboot
fi
