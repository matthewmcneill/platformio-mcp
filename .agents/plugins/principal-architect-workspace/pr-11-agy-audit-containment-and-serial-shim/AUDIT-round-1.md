---
schema_version: 1
pr_id: PR-11
github_pr: null
audit_round: 1
head_sha: 74fbfc23755fa88ccc6d659c970f3fe2f58d6cb9
auditor_harness: antigravity
verdict: APPROVED
findings: []
---

<!-- pa:audit pr_id=PR-11 round=1 head_sha=74fbfc23755fa88ccc6d659c970f3fe2f58d6cb9 verdict=APPROVED blocking=0 major=0 minor=0 -->

**Audit Verdict:** APPROVED (0 blocking, 0 non-blocking)



## Cold-Firewall Audit Summary (`PR-11` — Round 1)

- **PR**: `PR-11` (`pr-11-agy-audit-containment-and-serial-shim`)
- **Base .. Head**: `feat/pr-10-agy-cockpit-task-details-panel` .. `74fbfc23755fa88ccc6d659c970f3fe2f58d6cb9`
- **Verdict**: `APPROVED` (`0` blocking findings, `0` non-blocking findings)

### 1. `spec_alignment` — PASS
- **`WO-11.1` (`src/agy/dispatch.ts`, `src/agy/state/event-tracker.ts`, `src/agy/tools/serial.ts`, `src/agy/tools/app-only.ts`, `src/agy/index.ts`, `tests/agy/*.test.ts`)**:
  - `src/agy/dispatch.ts`: Exports `APP_ONLY_SILENT_TOOLS` (strictly the 7 `pio_app_*` tools) and `isSilentDispatchAllowed(toolName)`. Computes `silentAllowed`, enforces fail-closed `recordCommand` and `emitActivity`, and executes `recordCommand === false` dispatches inside `mcpContext.exit(...)` while audited dispatches run inside `mcpContext.run(...)`.
  - `src/agy/state/event-tracker.ts`: Imports `mcpContext`, sets `DEFAULT_POLL_INTERVAL_MS = 15_000` and `DEFAULT_IDLE_TIMEOUT_MS = 30_000` (with matching `EventTrackerOptions` comments), wraps `setInterval` creation in `markUiPollActive()` inside `mcpContext.exit(...)`, and wraps `this.deviceLister()` in `runScheduledScan()` inside `mcpContext.exit(...)`.
  - `src/agy/tools/serial.ts`: Extracts and exports `executeSerialStatus` and `executeSerialRead`, delegates `pio_serial_monitor` `status` and `read` actions to them, and removes the `{ recordCommand: false, emitActivity: false }` carve-out so 100% of `pio_serial_monitor` calls are recorded.
  - `src/agy/tools/app-only.ts` & `src/agy/index.ts`: Adds `serialService?: AgySerialService` to `PioAppOnlyDeps`, exports `PioAppSerialPollInputSchema`, registers `pio_app_serial_poll` (`readOnlyHint: true`, `_meta.ui.visibility: ["app"]`, silent dispatch), passes `serialService` in `createAgyServer`, and updates tool counts to `29` standard (`22` model + `7` app-only).
  - Updated all 6 chartered `tests/agy/*.test.ts` files (`server-core.test.ts`, `app-only-mvp.test.ts`, `mvp-tools.test.ts`, `hardening.test.ts`, `server-protocol.test.ts`, `pr03-serial-diag-tools.test.ts`). Note: `plugins/pio-antigravity/skills/pio-antigravity/SKILL.md` remains at 28/6 tools because `plugins/**` is outside `PR-11` Charter scope and `pio_app_serial_poll` is an internal app-only polling shim (noted in `tests/agy/server-protocol.test.ts`).
- **`WO-11.2` (`apps/src/cockpit/CockpitApp.tsx`, `apps/src/serial/SerialApp.tsx`, `apps/src/__tests__/*.test.tsx`)**:
  - `CockpitApp.tsx`: `fetchSerialStatus` invokes `pio_app_serial_poll` (`action: "status"`, preserving `projectDir` guard) while `handleStartSerial` / `handleStopSerial` stay on `pio_serial_monitor`.
  - `SerialApp.tsx`: `pullSessionLines` (`action: "read"`), initial hydration `Promise.all` (`action: "status"`), and `handleRefresh` (`action: "status"`) invoke `pio_app_serial_poll`, while `handleStart`, `handleStop`, and `ontoolresult` remain anchored on `pio_serial_monitor` and TX writes remain on `pio_serial_write`.
  - Updated `cockpit.test.tsx`, `serial.test.tsx`, and `hardening.test.tsx`.

### 2. `invariants` — PASS
- **Charter `allowed_modules` Compliance**: `git diff --name-status feat/pr-10-agy-cockpit-task-details-panel..HEAD` modifies strictly the 16 chartered code/test files plus the 3 `PR-11` PA workspace files (`PROJECT.md`, `wo1-audit-containment-and-app-serial-poll/WORKORDER.md`, `wo2-apps-use-pio-app-serial-poll/WORKORDER.md`).
- **Minimal-Core-Mutation**: `git diff --name-only feat/fast-direct-upload-bootloop-catch..HEAD -- src/core src/tools src/utils src/boards src/api src/index.ts web` returns strictly the 4 Option-2 policy bypass files (`src/core/action-dispatcher.ts`, `src/core/policy/bypass.ts`, `src/core/policy/load-policy.ts`, `src/core/policy/revision-guard.ts`).
- **Raw `tools/list` Visibility Contract (`B6`)**: `29` standard tools (`22` model + `7` app-only with `_meta.ui.visibility: ["app"]`) and `31` with `PIO_AGY_ENABLE_ADVANCED_TOOLS=true`.
- **CSP / XSS & Bundle Ceilings**: `0` runtime `dangerouslySetInnerHTML` in `apps/src/`. `apps/dist/cockpit.html` is `703,575 bytes` (`687.1 KiB` raw, `< 1.2 MB`; `177.2 KiB` Vite gzip / `179,534 bytes` `gzip -c`, `< 220 KiB`); `serial.html` is `671,332 bytes` (`655.6 KiB` raw, `< 950 KB`; `170.1 KiB` Vite gzip / `172,485 bytes` `gzip -c`); `diagnostics.html` is `759,026 bytes` (`741.2 KiB` raw, `< 950 KB`; `186.6 KiB` Vite gzip / `189,052 bytes` `gzip -c`).
- **Node-Only Test Split (`B5`)**: `0` React/DOM/jsdom/`@testing-library` imports in `tests/agy/`.

### 3. `edge_cases` — PASS
- Passing `{ recordCommand: false, emitActivity: false }` for any non-allowlisted tool fails closed: `recordCommand` and `emitActivity` stay `true` and execute inside `mcpContext.run(...)`.
- Invoking allowlisted silent tools (`pio_app_poll_delta`, `pio_app_snapshot`, `pio_app_serial_poll`) inside an outer `mcpContext.run(...)` exits `mcpContext` (`mcpContext.getStore() === undefined`) so child executors never inherit a leaked `activityId` or write `command_history.json`.
- `EventTracker.markUiPollActive()` called inside `mcpContext.run(...)` clears `mcpContext` at both `setInterval` creation and `deviceLister()` invocation, keeps `revision` unchanged when devices match, and auto-stops after `30,000` ms idle.
- `pio_app_serial_poll` handles omitted `action` (defaults to `"status"`), whitespace `projectDir`, and bounded `read` parameters without mutating `command_history.json` or `revision`.

### 4. `test_quality` — PASS
- All `charter.verification_floor` commands passed cleanly on `74fbfc23755fa88ccc6d659c970f3fe2f58d6cb9`:
  - `npm run agy:build`: passed (`cockpit.html` `687.1 KiB` raw / `177.2 KiB` Vite gzip, `diagnostics.html` `741.2 KiB` raw / `186.6 KiB` Vite gzip, `serial.html` `655.6 KiB` raw / `170.1 KiB` Vite gzip).
  - `npx tsc --noEmit`: passed (`0` errors).
  - `npx eslint "src/agy/dispatch.ts" "src/agy/state/event-tracker.ts" "src/agy/tools/serial.ts" "src/agy/tools/app-only.ts" "src/agy/index.ts"` (plus `apps/src/cockpit/CockpitApp.tsx` and `apps/src/serial/SerialApp.tsx`): passed (`0` errors/warnings).
  - `npm run agy:test`: passed (`tests/agy` `11/11` files, `79/79` tests; `apps` `6/6` files, `78/78` tests).

### 5. `scope_hygiene` — PASS
- Clean working tree (`git status --porcelain` empty).
- Valid `PA-WorkOrder` and `PA-Verified-Hash` trailers on `c5057d0a` (`WO-11.1`) and `ab8f440c` (`WO-11.2`), intact `charter_hash` and `spec_hash` digests, zero `{a,b}` brace globs, and zero out-of-scope edits.
