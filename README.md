# Schumann Codex portal

Target: https://app.schumann.com.de. Manually provisioned account web application wrapping local Codex app-server over stdio. The app-server has no public listening port. Passkey authentication requires WebAuthn user verification, supports Apple synced passkeys, and permits device passcode fallback according to the authenticator. It cannot enforce biometrics exclusively.

## Current status

Installed on `2.29.156.57` as of 2026-11-08 using `root`, `~/.ssh/id_rsa`, and the configured SOCKS5 proxy. SSH host key accepted on first use with the owner's authorization. Ubuntu 26.04.1, Node.js 24.22.2, Caddy 2.11.9, and Codex CLI 0.167.0 are installed. Both services are active; the app listens only on loopback port 3000. Installed Ubuntu's bubblewrap package and verified user namespaces under service security restrictions.

`npm run check` and all six tests pass on the server. HTTP checks verified health, the browser bundle, unauthorized session rejection, invalid-origin rejection, and passkey login challenge generation. A real Codex app-server thread starts successfully. The browser dependency is pinned to published version 14.0.0; the server dependency remains 14.1.0. The generated dependency lockfile is retained in this repository; npm reported zero dependency vulnerabilities at installation.

IPv6-only DNS is configured: `app.schumann.com.de` has AAAA `2a01:4f9:c015:4131::1` and no A record. Let’s Encrypt validated the server over IPv6 and issued the certificate; HTTPS health checks pass. The authoring SOCKS5 proxy could not connect to the IPv6-only site, so external reachability evidence comes from successful ACME validation. SSH administration continues over IPv4.

Deployment remains incomplete: Codex is authenticated using ChatGPT and the owner has enrolled a passkey. Live prompts, shell-based file reading, and app-server process restart/thread resume passed. Full authenticated browser upload/close flows and portal service restart/resume still require validation. The chat now fills the viewport, with session management in a hamburger menu. Browser layout automation was unavailable in the authoring environment; syntax checks pass.

## Deployment

1. Use a fresh Ubuntu/Debian server. Install Node.js 24 LTS and Caddy from their official repositories. Ensure unprivileged user namespaces work for the Codex Linux sandbox. Do not disable the Codex sandbox to work around setup failures.
2. Point DNS A record `app.schumann.com.de` to the server IPv4 address. Set AAAA only if IPv6 is configured and reachable. Open inbound TCP 80/443 for Caddy; keep SSH available to your admin address. Do not expose port 3000 or Codex directly.
3. Copy this directory to a temporary directory on the server, excluding `data/`, `node_modules/`, `.env`, and `.git`. Run `sudo bash deploy/install.sh` from that directory. The installer preserves existing Caddy configuration but requires Caddy and Node to be installed. Set CODEX_BIN in `/etc/codex-portal.env` if npm's global binary is outside the service PATH.
4. Authenticate Codex as the service user, for example `sudo -u codexportal -H codex login --device-auth`, and complete sign-in on your own device. Alternatively configure an API key securely for that service user. Never reuse/copy the Mac's Codex credential file automatically.
5. Create each approved account manually on the server:
   ```sh
   cd /opt/codex-portal
   sudo -u codexportal -H env DATA_DIR=/var/lib/codex-portal/data node src/admin.mjs create-account owner
   sudo -u codexportal -H env DATA_DIR=/var/lib/codex-portal/data node src/admin.mjs issue-code owner
   ```
   Share the printed 24-character code privately with that account owner. It expires after ten minutes, can enroll exactly one passkey, and is stored only as a SHA-256 hash. Issuing a new code revokes the previous unused code. There is no public account creation endpoint. Every additional device/passkey requires a new administrator-issued code, even when the user is already signed in. Apple may synchronize an existing passkey to another device using iCloud Keychain; this does not require a separate enrollment.
6. Visit the HTTPS URL on your iPhone or Mac, choose **Link a new device**, enter the code, and register a passkey. Future sign-ins use the passkey. Keep an encrypted, consistent backup of `/var/lib/codex-portal`, which contains conversations, uploads, the account database and Codex credentials.
7. Retain and review generated `package-lock.json` on the first successful install; use `npm ci --omit=dev` for later deployments. Review/pin the installed Codex CLI version after testing.

Check `systemctl status codex-portal caddy` and `journalctl -u codex-portal`. Source and Git metadata are owned by the unprivileged `codexportal` service user. At the owner’s request, both services can write to `/opt/codex-portal` and their data directory; Codex turns explicitly include the live repository and shared repository directory as writable roots. Workspace-write is used for Codex threads; approvals not supported by this UI fail closed. API routes filter sessions and files by account ownership. However, all Codex processes share the service OS user and underlying read access; this deployment is for trusted manually approved users, not mutually untrusted tenants. Separate OS users or containers are required before offering hostile-tenant isolation.

## API

All `/api/sessions` routes require the HTTP-only passkey-authenticated cookie. Session lifetime: 12 hours. Cookies are Secure and SameSite=Strict in production. Mutating requests require the configured exact Origin. Auth challenges expire after five minutes and are single use. Rate limits are applied per client IP through a loopback Caddy proxy. No password fallback, open signup, or API bearer-token bypass is provided.

- `GET /api/auth/status`: authentication/enrollment state.
- `POST /api/auth/register/options`: `{code}` from the administrator for each new passkey.
- `POST /api/auth/register/verify`: `{credential}`; consumes the enrollment code atomically after successful WebAuthn verification.
- `POST /api/auth/login/options`, then `/api/auth/login/verify` with signed assertion.
- `POST /api/auth/logout`: revoke current session cookie.
- `GET /api/sessions`: list persisted sessions, including closed history.
- `POST /api/sessions`: `{title}` creates a Codex session and workspace.
- `POST /api/sessions/:id/files`: `{name,base64}` uploads a file (10 MB, 100 per session).
- `POST /api/sessions/:id/prompts`: `{text,files:[uploadId]}` starts a turn; concurrent turns return 409. Uploaded file paths are provided to Codex for reading.
- `GET /api/sessions/:id/events?after=0`: up to 200 persisted events and monotonic IDs. Poll using the last received ID. Includes agent deltas, tool events, and completion/failure notifications.
- `DELETE /api/sessions/:id`: stop local process and permanently close access to that session. Keeps history and files.

Open sessions resume their saved Codex thread lazily after service restart. SQLite retains prompt/answer events so browser refresh/disconnection does not discard answers. Reconnect across a service restart cannot continue a turn interrupted by that restart.

## Validation

`npm run check` and `npm test` cover syntax and app-server initialization, thread creation/resume, prompt submission, streamed notifications, and process startup failure using a fake Codex executable. Enrollment tests cover manual-account requirements, hashed codes, expiry, replacement, account binding, single use and rollback. These tests do not call OpenAI.

Before considering deployment complete, install dependencies and verify the browser bundle path, run HTTP tests for unauthorized API access, enrollment races/replay, invalid origins, expired/revoked cookies, passkey registration/assertion verification, file limits, traversal prevention and concurrent prompts. Verify on actual iPhone/Mac hardware, then run a live Codex prompt, a file-reading prompt, answer reload, close, and restart/resume. Confirm TLS and firewall externally. Authentication and browser integration are not yet runtime-tested.

Documentation: https://learn.chatgpt.com/docs/app-server and https://simplewebauthn.dev/docs/packages/server.


## PyDavid Telegram bot

The existing PyDavid identity (`@lunacy_berlin_bot`) runs as the persistent `codex-telegram` systemd service using long polling. The obsolete PythonAnywhere webhook was removed without dropping queued messages. Access is limited to configured and invited users in private chats. The bot sends replies through the server's existing Codex authentication. Text, photos, voice notes, audio, video, video notes, animations, stickers, documents, and media albums are routed to the local LLM API. The bot downloads the original media and posts JSON with the message, complete Telegram update metadata, and base64 attachments to the portal's private Unix socket. The API archives it before invoking the session and returns the final session response for the bot to deliver. The session runs on Codex app-server or Claude Code (see below). No separate transcription API key is required.

Credentials and approved user IDs live only in root-readable `/etc/codex-telegram.env`, outside this repository. Configuration keys: `TELEGRAM_TOKEN`, `TELEGRAM_DAVID_ID`, `TELEGRAM_SAF_ID`, `TELEGRAM_IDLE_MINUTES`, and `TELEGRAM_MIN_MESSAGES`. Automatic rotation requires BOTH a positive idle threshold and a positive minimum incoming message count; both are currently zero pending the owner's requested trigger conditions. `/new` manually summarizes and rotates; `/status` reports state.

Steam friend alerts are optional and go to the private chat identified by `TELEGRAM_DAVID_ID` when a friend comes online or goes offline. To enable them for `adam_der_profi`, sign into Steam and obtain a [Steam Web API key](https://steamcommunity.com/dev/apikey). Add `TELEGRAM_STEAM_API_KEY` and the account's 17-digit `TELEGRAM_STEAM_ID` to the root-readable `/etc/codex-telegram.env`, then run `sudo systemctl restart codex-telegram`. Steam must make the friend list and presence data available to the Web API.

For urgent Steam friend-online alerts, add `TWILIO_ACCOUNT_SID`, `TWILIO_API_KEY`, `TWILIO_API_SECRET`, `URGENT_CALL_FROM` (a voice-enabled Twilio number), and `URGENT_CALL_TO` (David's phone number) to `/etc/codex-telegram.env` and restart `codex-telegram`. Set both numbers in international E.164 format. The bot requests one phone call per batch of recent online transitions and still sends the details in Telegram. The requested ring time is five seconds, with up to five extra seconds on some carrier routes. When answered, the call reads a brief reminder and hangs up. Startup and offline notices use Telegram only. Failed call attempts are logged and Telegram delivery retries independently. [Twilio Call API](https://www.twilio.com/docs/voice/api/call-resource)

The bot refreshes the friends list and polls `GetPlayerSummaries` at randomized 30–60 second intervals. The first successful poll sends an activation notice and records a baseline. Later polls queue offline-to-online transitions in SQLite. Pending alerts survive service restarts and retry on Telegram delivery failure. An interrupted send can result in a duplicate if Telegram accepted it before the bot recorded delivery.

David's `tg-david` sessions belong to the portal `owner` account; Saf's `tg-saf` sessions belong to a separate `telegram-saf` account. Each has separate accumulated memory at `/var/lib/codex-portal/data/telegram/tg-david/memory.txt` or `tg-saf/memory.txt`. Important facts are summarized and appended when rotating. More than 2,000 lines triggers compression to at most 100 lines. Earlier memory is backed up before replacement; full session event history is retained. The next conversation receives its own memory as context. Memory is stored in SQLite as the recovery source and atomically exported to text files. These are trusted users sharing one OS service account, not hostile-tenant isolation.

PyDavid picks the subscription for each message with `src/allowance.mjs`: the one with more allowance left in its tightest window, Codex (`gpt-6.2-sol`, medium effort) or Claude (`claude-sonnet-5-6`, medium effort). Ties go to Codex, and so do voice notes while Codex has any allowance, because Claude cannot listen to audio. Claude is used only after the service user has its own login (once, in a normal terminal):

```sh
ssh -t devServer 'sudo -iu codexportal env CLAUDE_CONFIG_DIR=/var/lib/codex-portal/.claude /opt/auto-development/claude auth login'
ssh -t devServer 'sudo -iu codexportal env CLAUDE_CONFIG_DIR=/var/lib/codex-portal/.claude node /opt/codex-portal/src/allowance.mjs'
```

The Telegram bot checks that sign-in hourly (`src/claude-signin.mjs`) and messages David, with the command above, when it is missing or rejected, or three days before it ends; then once a day until fixed. A sign-in lasts until a fixed date shown by `claude auth status --text`, and using it does not extend it.

A message that cannot be answered is not retried in silence: the bot replies with the reason at once when no subscription has allowance, and otherwise after three failed attempts.

The second command prints both readings and the choice. On Claude, David's sessions have the full tool set inside the same writable folders as Codex; other users get file tools confined to their workspace, web search and the bot's tools, without a shell.

Incoming updates are committed to SQLite before Telegram acknowledges them. Duplicate update IDs are ignored. A separate worker for each person serializes their prompts and preserves reply chunks across restarts. Delivery is at least once: a crash after Telegram accepts a reply but before the local delivery checkpoint may duplicate a reply. Interrupted generation can also be retried. Review `journalctl -u codex-telegram`; message bodies and credentials are not logged there. Back up `/var/lib/codex-portal` consistently. Restart the Telegram service to apply code or configuration changes.

Validation covers sender/chat authorization, update deduplication, restart recovery, distinct accounts/sessions/memory, both rotation conditions, compression boundaries, and Unicode reply chunking. Live end-to-end Telegram conversation validation requires an approved user to send a message.


Telegram conversations expose a native `send_telegram_message` dynamic tool to Codex, limited to the two configured recipients (David and Safiya). The tool must be used only on an explicit current request to contact someone, labels the sender, waits for Telegram confirmation, and records an outgoing delivery audit in SQLite. It is disabled during memory summaries. No Telegram credentials are passed in the Codex subprocess environment. Existing conversations are upgraded to a tool-enabled Codex thread on their next message; their recent history and accumulated memory are carried forward and the previous thread ID is retained. Other unsupported approval and tool requests still fail closed. Dynamic tool registration requires the app-server experimental API capability; this was checked against the installed CLI schema.


The Telegram agent also has a `github_repository` dynamic tool for all repositories owned by `schumannd`: checkout into the current session workspace, edit/test with Codex sandbox tools, publish commits and normal pushes, dispatch an existing GitHub Actions deployment workflow, and inspect recent workflow status. Git operations use an account-level RSA authentication key under the service user's `.ssh` directory. GitHub CLI workflow operations use `/etc/codex-github.env`, loaded by both application services. No keys or API tokens are committed or passed in the Codex child environment. With the hub configured, repository tools are restricted to the admin. Invited members use isolated workspaces without repository or cross-chat tools. Deployment requires a configured workflow and any provider secrets that workflow needs. The tool does not invent deployment infrastructure or treat a dispatched workflow as a successful deployment. Summary turns cannot invoke GitHub tools. Existing Telegram threads upgrade once on the next message so they receive the expanded tool list and retain recent conversation context. Long-running Telegram turns allow up to 30 minutes.


### Progress, files, projects, and invites

- PyDavid posts one status reply for longer requests. It checks the activity about every eight seconds, edits the status when the activity changes, and replaces it with the answer when the turn finishes.
- Ask PyDavid to generate a file to receive it as a Telegram attachment. Each reply can include up to ten files of 50 MB each.
- Type `/project NAME` in the main chat to create or resume a named conversation. Use `/projects` to switch between saved projects and the general conversation. Each project keeps its own Codex session. In the admin chat, names and aliases from the configured hub can also resolve the project’s repository. When Telegram private-chat topics are enabled for the bot, PyDavid can also open projects in native tabs.
- In the admin chat, type `/invite NAME` to create a single-use link that expires after 24 hours. Share the link privately with the intended member. `/members` shows member and open invite IDs. Use `/revoke USER_ID` to remove a member's access or `/revoke invite INVITE_ID` to cancel an open link.


## Shared agent capabilities (web API and Telegram)

Both entry points now expose the same tool catalog through `src/agent-tools.mjs`: GitHub checkout/publish/deployment, Telegram send, incoming-message lookup, tracked bot-message editing, and persistent contact notes. The web API uses the same local Codex app-server and ChatGPT login as Telegram; there is no separate less-privileged LLM backend. Existing threads upgrade automatically with recent history retained and previous thread IDs recorded.

`/opt/codex-portal` is writable by the service OS user and is included in both systemd units' `ReadWritePaths`. Every agent turn includes that repository and `/var/lib/codex-portal/data/repositories` as Codex writable roots, with network access enabled for development operations. GitHub checkout for `schumannd/codex-portal` uses the live local repository; other account repositories use the shared repository directory. Both web and Telegram services load GitHub and Telegram credentials from the root-readable environment files. Credential values are excluded from the Codex child environment. The installer preserves service-user ownership of source.

David can query both approved contacts’ incoming bot messages; Safiya can query her own. This is access to messages received by PyDavid, not a Telegram personal-inbox client. New messages retain Telegram IDs, reply-to IDs, and timestamps. Earlier records retain their text and update IDs but may lack this metadata. New bot deliveries are recorded with Telegram message IDs so they can be edited on request; old cross-chat deliveries can also be edited if their IDs were recorded by the earlier outgoing audit. Explicitly requested cross-chat instructions can be saved as contact notes and are loaded into the recipient’s next Telegram turn.

Live shared-capability validation passed under matching systemd restrictions (including PrivateTmp): the LLM wrote and read a probe file in the live repository, the harness verified and removed it, incoming Safiya bot messages were retrieved through the tool, and the GitHub tool resolved the existing checkout. No Telegram messages were sent or edited during these read/write permission checks.


## Local message and media API

The portal also listens on `/var/lib/codex-portal/data/llm-api.sock` (override `LLM_API_SOCKET` in both services). This socket is mode 0600 inside the service user's private data directory. It is not a public HTTP endpoint and does not bypass the website's passkey authentication. Restart **both** `codex-portal` and `codex-telegram` after installing this change.

`POST /messages` accepts JSON of the following form over the Unix socket:

```json
{
  "session": "existing-session-id",
  "requestId": "telegram-12345",
  "source": "telegram",
  "text": "User text or caption, or an empty string for media alone",
  "metadata": {"updates": []},
  "files": [{"name": "voice.ogg", "type": "voice", "mimeType": "audio/ogg", "base64": "..."}]
}
```

The response is `{"response":"session's final answer","folder":"/absolute/archive/path"}`. Repeating a session/request ID reuses its archive and cached final response. To resume without reuploading, send only `session`, `requestId`, and `"resume":true`; 404 means the message has not been archived yet. Interrupted inference can be retried, while completed responses are reused. As with Telegram's existing delivery checkpoints, a crash after remote acceptance but before a checkpoint can repeat delivery or an interrupted turn.

The API creates `workspaces/<session>/messages/<UTC timestamp>-<unique suffix>/`, containing the original files, `metadata.json`, and a matching `medadata.json` for the requested spelling. Metadata retains text/captions, all raw Telegram updates (sender, chat, message and update IDs, timestamps, reply/forward fields, album IDs, and media details), downloaded file information, MIME types, sizes, SHA-256 hashes, and absolute paths. Filenames are sanitized and prefixed to avoid traversal and collisions. Archives are private and remain in the session workspace for later reference.

The session prompt explicitly wraps the user's message with the folder, metadata location, and each attachment's local path and type. Images and audio are also sent as app-server `localImage` and `localAudio` inputs. Video and other file formats remain available at the listed local paths for the session's tools. Media decoding/model capability is separate from transport: the real backend must support the supplied media inputs and have suitable tools for formats such as video. The wrapper requires the assistant to report processing failures accurately.

The bot collects album updates for 1.5 seconds after the latest part and forwards them together. It handles media without captions and treats captions such as `/new` as message content. The hosted Telegram Bot API [limits file downloads to 20 MB](https://core.telegram.org/bots/api#getfile); the local endpoint accepts at most 20 files and 100 MB of decoded attachments per message. Oversized or failed downloads receive a clear retry message. API/session failures retain the inbox job for retry using the saved session and request ID.

Tests cover private socket transport, original file bytes, metadata retention, safe filenames, session separation, albums, captionless voice, recovery without a new download, final-answer selection, and the full bot/API/app-server/reply flow with simulated Telegram and app-server endpoints. Live model inference and real Telegram delivery require host runtime validation.

### Restart notification

The Telegram bot sends David exactly `rebooted!` once when the bot process starts after validating its Telegram credentials and webhook configuration. It does not notify Safiya or send notices for individual model turns. Failed notifications retry while the bot continues processing messages, respecting Telegram's retry-after delay. The normal at-least-once delivery limitation also applies to this notice. Restart `codex-telegram` to load this change; restarting only `codex-portal` does not restart the Telegram bot.

Reply context: when a message replies to another message in the same private chat, its text/caption and immediate attachments are included as quoted context. Reply media is downloaded and archived with `replyToMessageId`, deduplicated against direct attachments, and supplied as native media inputs when supported. External replies and nested reply history are not followed. Telegram `.oga` Ogg voice originals are preserved and an identical `.ogg` copy is supplied to Codex. Both services must restart to load these changes.

## Pushing and deploying bot changes

PyDavid commits and pushes its changes with `github_repository publish` (its shell cannot write `.git`), which rebases onto the remote first and never force-pushes. On a conflict the rebase stays open: the bot resolves the files, reruns the tests and publishes again. Once `/opt/codex-portal` is clean, equal to `origin/main` and idle, both services restart themselves (`src/repo-state.mjs`). Replies to David warn about unpushed work. The video site folders become editable for the bot when the server grants `codexportal` write access to them.

## Kleiderschrank

`/kleiderschrank/` serves the wardrobe app from the public [`schumannd/kleiderschrank`](https://github.com/schumannd/kleiderschrank) repository, pinned to a commit tarball in `package.json`. It is public, without sign-in: a device cookie is the key to a wardrobe, stored under `DATA_DIR/wardrobe` with daily snapshots. A device that first visits while signed in to the portal is bound to that account. The app's README describes the limits and why anonymous requests reach only a tool-less Codex. To update it, push that repository, run `npm install --save-exact https://codeload.github.com/schumannd/kleiderschrank/tar.gz/<commit>` here, and push. `/kleiderschrank/health` shows whether background removal and the AI passed their self-test (it runs once per app version). `.npmrc` keeps onnxruntime from downloading GPU libraries.
