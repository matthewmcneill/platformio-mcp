---
schema_version: 1
pr_id: PR-14
github_pr: null
audit_round: 1
head_sha: d92b48985f70b8bf18c0b3c860a754e317d2d8cc
auditor_harness: antigravity
verdict: APPROVED
findings: []
---

<!-- pa:audit pr_id=PR-14 round=1 head_sha=d92b48985f70b8bf18c0b3c860a754e317d2d8cc verdict=APPROVED blocking=0 major=0 minor=0 -->

**Audit Verdict:** APPROVED (0 blocking, 0 non-blocking)



## Cold-Firewall Audit Summary (`PR-14` — Round 1)

- **PR**: `PR-14` (`pr-14-agy-usb-cdc-soak-reconnect`)
- **Base .. Head**: `feat/pr-13-agy-post-flash-boot-capture` .. `d92b48985f70b8bf18c0b3c860a754e317d2d8cc`
- **Verdict**: `APPROVED` (`0` blocking findings, `0` non-blocking findings)

### 1. `spec_alignment` — PASS
- **`WO-14.1` (`src/agy/state/serial-transport.ts`, `src/agy/state/serial-service.ts`, `src/agy/tools/serial.ts`, `src/agy/tools/flash.ts`, `src/agy/index.ts`, `tests/agy/*.test.ts`)**:
  - `src/agy/state/serial-transport.ts`: Exports `safePosixSerialRead`, `wrapSafeSerialBinding`, and `createAgySerialTransport` with zero `src/core/` edits. Implements an iterative `while (true)` `fsRead` + `poller.once("readable")` loop across `EAGAIN`/`EWOULDBLOCK`/`EINTR`, converts 0-byte POSIX `EOF` into immediate `EIO` (`disconnect: true`) errors, marks POSIX disconnect errnos (`EIO`, `ENXIO`, `EBADF`, `ENODEV`, `UNKNOWN`, `errno === -1`) with `disconnect: true` (or `canceled: true` when closed), defaults `hupcl: false` on POSIX and `hupcl: true` on `win32`, and never invokes `port.set()` on open or re-open.
  - `src/agy/state/serial-service.ts`: Defaults `PolicySerialSessionService({ transport: createAgySerialTransport })`. Virtualizes `logicalSessionId`, monotonic `SerialSessionBuffer` line cursors, and single `.pio-mcp-workspace/logs/serial/<sessionId>.log` spool files across mid-soak USB-CDC resets. Defaults `autoReconnect` to `true` on `startSession` and `false` on one-shot captures (`captureOnce`, `captureMemoryOnce`, `capturePowerOnce`). Captures verified unique USB `VID:PID + serialNumber` identity at `startSession`, transitions unexpected `"disconnected"/"error"` to `"reconnecting"` with redacted boundary markers and `DeviceLease` cleanup, polls at `50 ms` fast / `500 ms` slow up to `60_000 ms` while yielding on `hardwareLockManager` or non-monitor `portSemaphoreManager` claims, rejects `writeSession`/`captureMemory`/`capturePower` with `SERIAL_RECONNECTING` during reconnect, and exposes `getSessionPort` and `stopSessionsForUpload`.
  - `src/agy/tools/serial.ts`: Adds `autoReconnect?: boolean` (`.describe(...)`) to `PioSerialMonitorInputSchema`, treats `"reconnecting"` as active across `status`/`read`/`stop`/`health`, surfaces `autoReconnect`, `reconnectCount`, and `lastDisconnectedAt`, and folds in `attachSerialMonitorTask` so `pio_serial_monitor` commands (`start`, `read`, `stop`, `capture`, `health`) attach spool `logPaths` for Cockpit `Has logs` filtering.
  - `src/agy/tools/flash.ts` and `src/agy/index.ts`: Invokes `serialService.stopSessionsForUpload({ projectDir, port: args.port })` prior to USB `firmware`, `filesystem`, and `verify` uploads (skipped for `ota`), passes `autoReconnect: keepOpen` to `startSession`, and continues polling across `"reconnecting"` during `capturePostFlashBoot`.
- **`WO-14.2` (`apps/src/serial/*`, `apps/src/cockpit/*`, `plugins/pio-antigravity/*`, `apps/src/__tests__/*`)**:
  - `apps/src/serial/types.ts` and `apps/src/serial/SerialApp.tsx`: Normalizes `autoReconnect`, `reconnectCount`, and `lastDisconnectedAt`; prefers `"open"` or `"reconnecting"` sessions; renders `agy-badge--warning` (`"Reconnecting..."` / `"reconnecting"`); keeps **Stop** enabled while `"open"` or `"reconnecting"`; gates **Start**, baud selector, and **TX Console** writes strictly on `"open"`; updates `selectedPort` across macOS `/dev/cu.usbmodem*` path drift; preserves `baudRate` across `read` updates.
  - `apps/src/cockpit/types.ts` and `apps/src/cockpit/CockpitApp.tsx`: Normalizes `autoReconnect`, `reconnectCount`, and `lastDisconnectedAt` on `CockpitSerialSession`; treats `"reconnecting"` as active in Hardware Rack (`agy-badge--warning`) with **Stop Serial** enabled and matched spooler deduplication.
  - `plugins/pio-antigravity/rules/AGENTS.md` and `plugins/pio-antigravity/skills/pio-antigravity/SKILL.md`: Documents mid-soak `autoReconnect`, non-resetting DTR/RTS re-open, macOS `VID:PID + SER` port drift matching, TX gating, and automatic pre-upload `pio_flash` session release.

### 2. `invariants` — PASS
- **Charter `allowed_modules` Compliance**: `git diff --name-only feat/pr-13-agy-post-flash-boot-capture..HEAD` touches strictly the 16 chartered files plus the 3 PA governance files (`PROJECT.md` and 2 `WORKORDER.md` files).
- **Minimal-Core-Mutation**: `git diff --name-only feat/fast-direct-upload-bootloop-catch..HEAD -- src/core src/tools src/utils src/boards src/api src/index.ts web` contains strictly the 4 Option-2 policy bypass files (`src/core/action-dispatcher.ts`, `src/core/policy/bypass.ts`, `src/core/policy/load-policy.ts`, `src/core/policy/revision-guard.ts`).
- **CSP / XSS & Bundle / Budget Ceilings**: `0` runtime `dangerouslySetInnerHTML` in `apps/src/`. `plugins/pio-antigravity/rules/AGENTS.md` is `3,949` bytes (below `4096`, zero YAML frontmatter). `apps/dist/cockpit.html` is `713,330` bytes (`696.6 KiB` raw / `179.5 KiB` gzip, below `1,200,000`), `apps/dist/serial.html` is `673,858` bytes (`658.1 KiB` raw / `170.4 KiB` gzip, below `950,000`), and `apps/dist/diagnostics.html` is `760,229` bytes (`742.4 KiB` raw / `186.7 KiB` gzip, below `950,000`).
- **Node-Only Test Split (`B5`)**: `0` React/DOM/jsdom/`@testing-library` imports in `tests/agy/`.

### 3. `edge_cases` — PASS
- `safePosixSerialRead` validates `Buffer`, finite non-negative `offset`/`length`, and bounds; handles 75+ consecutive `EAGAIN`/`EWOULDBLOCK`/`EINTR` wakeups iteratively without stack growth; cancels cleanly if `isOpen` flips false mid-wait.
- `AgySerialService` refuses path-drift hopping when `serialNumber` is missing or shared across endpoints, aborts reconnect if duplicate `VID:PID + SER` devices appear during reconnect, yields during `hardwareLockManager` or non-monitor `portSemaphoreManager` upload claims, aborts immediately on `stopSession` / `stopAllSessions` / `stopSessionsForUpload`, and transitions to `disconnected` on `reconnectTimeoutMs` expiry.
- `pio_flash` isolates `stopSessionsForUpload` strictly to USB targets (`firmware`, `filesystem`, `verify`) and not `ota`.

### 4. `test_quality` — PASS
- All verification floor commands executed on `d92b48985f70b8bf18c0b3c860a754e317d2d8cc` and passed with 0 errors:
  - `npm run agy:build`: passed (`0` errors).
  - `npx tsc --noEmit`: passed (`0` errors).
  - `npx eslint "src/agy/state/serial-transport.ts" "src/agy/state/serial-service.ts" "src/agy/tools/serial.ts" "src/agy/tools/flash.ts" "src/agy/index.ts"` (plus `apps/src/serial/types.ts`, `apps/src/serial/SerialApp.tsx`, `apps/src/cockpit/types.ts`, `apps/src/cockpit/CockpitApp.tsx`): passed (`0` errors/warnings).
  - `npm run agy:test`: passed (`tests/agy` `12/12` files, `98/98` tests; `apps` `6/6` files, `87/87` tests).

### 5. `scope_hygiene` — PASS
- Clean working tree (`git status --porcelain` empty prior to audit publication).
- Valid `PA-WorkOrder` and `PA-Verified-Hash` trailers on `0f2a749f` (`WO-14.1`) and `cac01750` (`WO-14.2`), zero `{a,b}` brace globs, and zero out-of-scope edits.
