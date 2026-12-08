# Changelog

All notable changes to this project are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and version numbers follow [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.1.8] - 2026-12-08

### Fixed

- Cooldown feedback was unreadable. Any wait shorter than a minute was printed as "less than a minute", so every command cooldown looked like it was never enforced. Durations under a minute now render in seconds, and the cooldown, slow-down, economy-lock and cooldown-list replies show the real wait.
- A reply could be delayed or lost when an auxiliary dependency was slow. Message archiving and de-duplication are now bounded and best effort: when MongoDB or Redis does not answer within three seconds the response is still sent, and the miss is logged instead of aborting the message.
- The runtime prefix lookup no longer blocks command dispatch. If the shared cache does not answer within two seconds, the configured prefix is used and the failure is logged.
- Cooldown and anti-spam checks now settle within two seconds when Redis is unavailable. Cooldowns fail closed and anti-spam fails open, matching their existing behaviour when Redis is absent, so a stalled Redis can no longer freeze command handling.
- Guard denials from the library, including hourly and daily send caps, per-thread caps and the concurrency bound, now take the retry and notice path instead of dropping the reply with only a log line.
- A failure before dispatch is now logged with its event kind, thread and reason instead of surfacing as an unhandled rejection while the chat sees nothing.
- Console logs no longer appear as raw JSON. The bot logger renders colorized, human-readable lines, and plain text log lines are never emitted as JSON.

### Changed

- A command response that cannot be sent is now logged as an error with the thread it failed in, so a missing reply is diagnosable from the logs.
- The concurrency guard now records the event kind, thread and current load when it ignores an event.
- Logging defaults to colorized output (`usePrettyOutput` is enabled), so bot and library logs stay readable and distinct in the console.

## [0.1.7] - 2026-12-08

### Added

- Welcome and goodbye notices are now real image cards. Every join or leave renders a PNG with a gradient background, the member's real Facebook profile photo in a circular frame, a verified badge when Messenger reports one, the join or leave time, the live member count with the bot excluded, the configured welcome or goodbye message, and a footer. The card is sent as an image only, with no text caption.
- If the profile photo cannot be fetched or decoded, the card shows the member's initial as a plain monogram instead — never an invented face.
- The help menu was rewritten. A category name now opens the whole category instead of a single command's detail card, category views list every command with its description, the main menu shows all eleven categories with their command counts, and an unknown topic returns a clear message instead of a dead end.
- The bot information panel now shows which library the bot runs on, next to the bot's own version, plus runtime, locale, timezone, environment, and uptime.
- A Noto Sans font is now bundled with the bot so cards render correctly on Docker hosts that ship no system fonts, and the Docker image includes it.

### Changed

- Updated the Messenger library to `panindigan-automate@0.4.3`, from `0.3.9`.
- Added a canvas library for rendering the cards, using the bundled font instead of system fonts.

### Fixed

- The hidden reference that leaked into notices is gone. Text such as "You will be missed. leave:Member 2816:1796659128602" no longer appears: the suffix was removed from welcome, goodbye, re-added, cooldown, slow-down, unknown-command, maintenance, rate-limit, and content-guard replies. This is safe because the library only suppresses identical sends within a five-second window, which real membership events never fall into.
- The content-guard notice had broken characters and a hidden suffix; it is now a clean panel.
- Cards measure their text before drawing, so long messages wrap and the card grows instead of being cut off mid-sentence. Long names are shortened with an ellipsis, and emoji are removed because the bundled font has no emoji glyphs.
- Unknown-command and cooldown replies now include the command name and the wait time, so repeated replies differ naturally without any hidden suffix.

## [0.1.6] - 2026-12-03

### Fixed

- **Mobile cookie exports no longer warn about a missing `presence` cookie.** `presence` is not a standard facebook.com login cookie and is commonly absent on mobile browsers (e.g. Quetta) that are not in desktop-site mode. The optional-cookie check now only looks at `sb` and `fr`, and the message no longer tells mobile users to re-export from a desktop browser. Required cookies remain `c_user`, `xs` and `datr`.
- **Dependency updated to `panindigan-automate@0.3.9`** for the mobile login fix (client hints now follow the configured User-Agent).

### Added

- Optional Aiven PostgreSQL support alongside the existing primary PostgreSQL configuration. Configure `databases.postgresql.aiven` (disabled by default), set `AIVEN_POSTGRES_DATABASE_URL`, and place the CA PEM at `ca/ca.pem` (default, gitignored) or override with `AIVEN_POSTGRES_CA_CERT_PATH` / `databases.postgresql.aiven.tls.caCertPath`. `databases.postgresql.failoverToAiven` can fall back to Aiven at startup if the primary PostgreSQL initialization fails. Existing PostgreSQL behavior remains unchanged.

### Changed

- **Logging migrated from Pino to Winston.** `pino` and `pino-pretty` removed; `winston` added. Console output uses a clean colorized renderer with soft, readable colors (not glaring) and no raw JSON. Format: `[HH:MM:SS AM/PM]  <ICON>  <MODULE>    ·  <MESSAGE>  ·  key=value`. Severity icons: `✓` info, `▲` warn, `✖` error/fatal. Module names are uppercased and color-coded (e.g. `BOT`, `COMMAND`, `SYS`, `NOTIFY`). Sensitive values remain redacted (`cookie`, `token`, `appstate`, etc.). Bot name from `config.identity.botName` is included in default log meta.

### Fixed

- Messenger `userAgent` is set to a modern Android Chrome Mobile UA to better match mobile-exported cookies and reduce session mismatch.
- Durable Messenger session/appstate persistence: login now prefers the refreshed durable session when `FB_APPSTATE` env is unchanged, preventing stale env cookies from overriding the saved session. If `FB_APPSTATE` changes, the new appstate is used intentionally.
- Hosting platform uptime server compatibility: the uptime HTTP server now uses `process.env.SERVER_PORT` as the primary port (fallback to `process.env.PORT`, then config), binds to `0.0.0.0`, keeps `GET /health` available, adds startup/error logging, and guards port conflicts/listen failures so the bot process can continue without a startup crash.

## [0.1.5] - 2026-12-03

### Added

- Per-group command switch: `disablegroupcommands [group name|thread ID]`, `enablegroupcommands [group name|thread ID]`, and `groupcommandstatus [group name|thread ID]`. You can type the Messenger group name or the thread ID; the status view shows the exact group and thread ID. The switch is stored in `group_settings.commands_enabled` (migration `013_group_commands.sql`) and enforced in the dispatcher before normal command execution.
- `contentguard <on|off|status>` (admin, alias `antibastos`) and `contentguardstatus` (public). When enabled, incoming text messages are checked against this group's configured `word_filters`. Matched messages get a warning recorded and a visible notice. `delete` action is reported honestly: Messenger bots cannot unsend other people's messages, so the bot records a warning instead. Migration `014_content_guard.sql`.
- Automatic welcome notices for new members and farewell notices for departures. Previously the welcome/goodbye text was only stored and previewed; nothing was sent when a member joined or left.
- Welcome cards are personalised from the member's real Messenger profile (`/chat/user_info/`): first name in the greeting, a verified badge when reported, and a safe profile link. If the lookup fails, the card falls back to the name from the thread participant list.
- Welcome cards now show the join time from the Messenger `participant_join` event, the live group member count with the bot excluded, and the new member's position in Messenger's participant list. Values are only shown when Messenger actually supplies them.
- `antileft <on|off|status>` (admin) keeps members in the group: when enabled, a detected departure is reversed with `addParticipant` and announced with a short welcome-back card. `antileftstatus` gives members a read-only status view.
- Deliberate `kick` / `ban` removals are marked so anti-left cannot undo them, and a per-member cooldown plus event deduplication prevents re-add loops.
- New `antileft_enabled` column via migration `012_antileft.sql`, exposed through the automation repository and dashboards.

### Fixed

- Welcome/goodbye cards are one short Messenger-safe message per event, queued on the per-thread outbox so they stay adjacent instead of being buried. An invisible per-event reference prevents the library's 24-hour exact-text idempotency from dropping repeated notices.
- `setwelcome` / `setgoodbye` preserve line breaks and accept `reset` to restore the default; previews and dashboards now use clean cards instead of flat text.
- Grammatical copy pass across all membership and automation replies. Command total is now 282 (moderation 27).

### Honesty note

- Messenger does not expose a "block leaving" API. Anti-left works by detecting a leave and adding the member back; it cannot prevent the click itself.
- Messenger exposes no account creation date, and no historical join order. The bot does not invent one: `bot_users.created_at` is when the bot first saw the account, not when Facebook created it. "List position" is the member's position in Messenger's current participant list, not the order in which people joined.
- Content guard is **text-only word filtering**. It does **not** detect images/videos/stickers, and it cannot "pre-delete before anyone sees it" or unsend another user's Messenger message. It warns/logs when blocked words appear in text.

## [0.1.4] - 2026-11-24

### Added

- Shared response formatter for Messenger replies: clean cards with tone icons, single-rule dividers, and per-category emoji. Applied to `help` (main menu, category lists, and command details), replacing the plain bullet-and-header output.

### Fixed

- Replaced double-line box-drawing characters that Messenger's font rendered as broken, scattered fragments. Cards now use only Messenger-safe characters (emoji, single-line rules, and arrow bullets) and no space-padded columns, so the layout is stable on any device. The 0.1.4 boxed-panel design is superseded by this safer layout.

## [0.1.3] - 2026-11-24

### Fixed

- Cooldown, slow-down, and other short notices now actually appear. The library's send idempotency hashes on thread + exact text with a 24-hour TTL, so identical denial text was deduped and silently dropped after the first send. Each notice now carries a zero-width reference tied to the incoming message, so the hash is unique and the reply reaches Messenger while remaining invisible to the user.
- Outbound replies are serialized per thread (FIFO), so multi-part responses stay adjacent and in order instead of being buried by other sends. Split replies now carry `(1/3)`-style part markers, and a failed send no longer silently drops the remaining parts.
- Console logs are now colorized and human-readable instead of raw JSON, with the bot's own visual identity — bracketed 24-hour timestamps with milliseconds, solid background level badges, a diamond brand mark, and corner-bracketed module names — deliberately distinct from the library's logger.

## [0.1.2] - 2026-11-23

### Added

- Durable Messenger sessions: the refreshed session cookie jar is stored in Turso with a local `data/session` file mirror, so restarts, redeploys, and power loss do not log the account out. A corrected `FB_APPSTATE` is still picked up automatically when Facebook rejects a session.
- Continuous uptime: `uptime` and `GET /uptime` now report time online from a durable first-seen timestamp in Turso, alongside the per-process uptime.

### Fixed

- The uptime server now serves `GET /` with a small status overview instead of returning `{"message":"Route GET:/ not found","error":"Not Found","statusCode":404}` to browsers and health probes. Unknown paths still return 404, now with a consistent body listing the available endpoints.

### Changed

- README grammar and accuracy pass: corrected stale version numbers and the uptime-endpoint status, reworded awkward sections, and documented durable sessions and uptime. No content was removed.

## [0.1.1] - 2026-11-23

### Fixed

- Cooldown and anti-spam now produce a visible reply. Anti-spam previously slept and then returned `allowed: true`, making the dispatcher's denial branch unreachable; rapid messages were throttled silently. It now returns a denial with the delay, and the dispatcher replies "Please slow down …".
- Command cooldown acquisition is now atomic (`SET NX` per key with rollback), so concurrent rapid commands can no longer all pass the check before a lock exists.

## [0.1.0] - 2026-11-23

Initial production implementation.

### Added

- Messenger bot service written in TypeScript 7 for Node 22+ (Node 26 recommended), built as ESM and running on `panindigan-automate@0.3.5`.
- AppState-only authentication: `FB_APPSTATE` is parsed and checked for the `c_user`, `xs` and `datr` cookies, and the library session is persisted under `data/session`. There is no email/password login.
- 280 commands across 11 categories — administration, moderation, information, utility, automation, entertainment, economy, leveling, games, media and AI — invoked with a one-character prefix and checked by a startup registry validator.
- Four stores with distinct ownership boundaries: PostgreSQL for authoritative business data, managed Turso (remote libSQL only) for operational history and scheduler checkpoints, MongoDB for document archives, and Redis for cooldowns, locks, deduplication, caching and rate limits.
- Economy with daily, weekly and monthly rewards, work and beg activities, daily streaks, a coin ledger and shop inventory.
- AI commands `ask1` through `ask6` with graduated coin prices, message length limits and per-level quotas; `ask6` is free and carries no application-level request-count limit.
- Global maintenance with scheduling, automatic start and finish, advance notices at 60/30/10/5 minutes, and exceptions for status/help commands and the owner.
- Developer announcements with a required final confirmation before broadcast and per-group delivery tracking.
- Redis-backed rate limiting with fail-closed cooldowns and progressive anti-spam delays.
- Strict Zod configuration validation, environment-only secret resolution and Pino redaction of sensitive log fields.
- Checksummed SQL migrations, JSON backup and restore scripts, a command verification script, and Docker and Docker Compose deployment files.

### Changed

- Applied migrations are treated as immutable: changes must be added as new migration files rather than edits to existing ones.
- Automatic library self-updates are disabled and the Messenger client is limited to options that exist in `panindigan-automate@0.3.5`, so deployments use a pinned, deterministic version.
- Configuration is loaded from a single `config.json` containing only settings and environment-variable names; all secret values are resolved from the environment before any client is constructed.

### Fixed

- Duplicate reward claims and duplicate AI charges are prevented with idempotency keys and unique constraints in PostgreSQL.
- Startup rejects overlapping owner/administrator IDs and AI price or quota combinations that would break the `ask1`–`ask6` ordering.
- A missing or inaccessible Turso database no longer falls back to an empty local SQLite file; startup fails instead of losing operational history.

### Security

- Secrets are never written to configuration files or logs; sensitive fields are redacted and database connection strings, AppState values and tokens are omitted from error output.
- Owner and administrator role changes are recorded in the audit log with critical severity.
- The Docker application image runs as the non-root `node` user, and Compose keeps all database services on an internal network with no ports published to the host.


