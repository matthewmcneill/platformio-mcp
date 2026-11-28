---
schema_version: 1
charter:
  pr_id: PR-11
  programme_id: prog-pio-antigravity
  slug: pr-11-agy-audit-containment-and-serial-shim
  title: Enforce fail-closed audit containment, fix EventTracker mcpContext leak,
    and add pio_app_serial_poll shim
  branch: feat/pr-11-agy-audit-containment-and-serial-shim
  base_branch: feat/pr-10-agy-cockpit-task-details-panel
  depends_on:
  - PR-10
  allowed_modules:
  - src/agy/dispatch.ts
  - src/agy/state/event-tracker.ts
  - src/agy/tools/serial.ts
  - src/agy/tools/app-only.ts
  - src/agy/index.ts
  - apps/src/cockpit/CockpitApp.tsx
  - apps/src/serial/SerialApp.tsx
  - tests/agy/server-core.test.ts
  - tests/agy/app-only-mvp.test.ts
  - tests/agy/mvp-tools.test.ts
  - tests/agy/hardening.test.ts
  - tests/agy/server-protocol.test.ts
  - tests/agy/pr03-serial-diag-tools.test.ts
  - apps/src/__tests__/cockpit.test.tsx
  - apps/src/__tests__/serial.test.tsx
  - apps/src/__tests__/hardening.test.tsx
  required_skills:
  - house-style-docs
  - mcp-app-development
  verification_floor:
  - npm run agy:build
  - npx tsc --noEmit
  - npx eslint "src/agy/dispatch.ts" "src/agy/state/event-tracker.ts" "src/agy/tools/serial.ts"
    "src/agy/tools/app-only.ts" "src/agy/index.ts"
  - npm run agy:test
  charter_locked: true
  charter_hash: 147b77b2b33d5bbbbd545ed07345a8a93cd70c63482b88357339294d810fc5e8
status: GRADUATED
approved_at: '2026-11-28T09:41:35.935035Z'
github_pr: null
work_orders:
- id: WO-11.1
  slug: wo1-audit-containment-and-app-serial-poll
  title: Enforce fail-closed audit containment, fix EventTracker mcpContext leak,
    and add pio_app_serial_poll shim
  complexity: architect
  status: COMPLETED
  attempts: 2
  commit_sha: 07a2b4b01efd7daea124661fa71bf9a50debf567
- id: WO-11.2
  slug: wo2-apps-use-pio-app-serial-poll
  title: Route Cockpit and SerialApp status/read polling to pio_app_serial_poll
  complexity: standard
  status: COMPLETED
  attempts: 3
  commit_sha: c5057d0a2ad86f61b4857f89817d3511a9e25e33
---

# PR-11 — Enforce fail-closed audit containment, fix EventTracker mcpContext leak, and add pio_app_serial_poll shim

## 1. PR Charter: Scope, Goals, & Non-Goals

## 2. Architectural Requirements, Cross-PR Interfaces, & Required Skills/Tools

## 3. Implementation Plan & Work Order Breakdown

### Goal Description
Deliver `PR-11` (`feat/pr-11-agy-audit-containment-and-serial-shim`) stacked on `feat/pr-10-agy-cockpit-task-details-panel` within the 16-file Charter boundary to eliminate background `pio device list` ledger pollution, enforce fail-closed audit containment across all model-facing MCP tools, and shift UI serial status/read polling onto a dedicated app-only shim:
1. **`WO-11.1` (Fail-Closed Containment, `EventTracker` `mcpContext` Isolation & `pio_app_serial_poll` Shim)**:
   - Export `APP_ONLY_SILENT_TOOLS` (strictly the 7 `pio_app_*` tools) and `isSilentDispatchAllowed` in [dispatch.ts](src/agy/dispatch.ts), require `silentAllowed` to honor `recordCommand: false` / `emitActivity: false`, and execute silent dispatches inside `mcpContext.exit(...)` so `PlatformIOExecutor.execute` sees `mcpContext.getStore() === undefined`.
   - Isolate `EventTracker` interval creation and `deviceLister` execution in [event-tracker.ts](src/agy/state/event-tracker.ts) with `mcpContext.exit(...)` and update default polling cadence to `15_000` ms interval / `30_000` ms idle timeout.
   - Extract `executeSerialStatus` and `executeSerialRead` in [serial.ts](src/agy/tools/serial.ts) and remove the suppression carve-out from `pio_serial_monitor` so 100% of model-facing `pio_serial_monitor` calls are recorded.
   - Register app-only `pio_app_serial_poll` in [app-only.ts](src/agy/tools/app-only.ts), wire `serialService` through `createAgyServer` in [index.ts](src/agy/index.ts) (updating counts to `29` total = `22` model + `7` app-only), and update/expand [server-core.test.ts](tests/agy/server-core.test.ts), [app-only-mvp.test.ts](tests/agy/app-only-mvp.test.ts), [mvp-tools.test.ts](tests/agy/mvp-tools.test.ts), [hardening.test.ts](tests/agy/hardening.test.ts), [server-protocol.test.ts](tests/agy/server-protocol.test.ts), and [pr03-serial-diag-tools.test.ts](tests/agy/pr03-serial-diag-tools.test.ts).
2. **`WO-11.2` (UI Routing to `pio_app_serial_poll`)**:
   - Switch `fetchSerialStatus` in [CockpitApp.tsx](apps/src/cockpit/CockpitApp.tsx) and `status`/`read` polling calls in [SerialApp.tsx](apps/src/serial/SerialApp.tsx) to `pio_app_serial_poll` while preserving `pio_serial_monitor` for `start`/`stop`/`capture`/`health` and `ontoolresult` sync.
   - Update mock host handlers and call expectations in [cockpit.test.tsx](apps/src/__tests__/cockpit.test.tsx), [serial.test.tsx](apps/src/__tests__/serial.test.tsx), and [hardening.test.tsx](apps/src/__tests__/hardening.test.tsx).

### User Review Required
> [!IMPORTANT]
> - **Fail-Closed Containment**: Only the 7 allowlisted `pio_app_*` tools in `APP_ONLY_SILENT_TOOLS` may suppress `command_history.json` writes and `portalEvents` activity emission; non-allowlisted tools always record and run inside `mcpContext.run(...)`.
> - **Model-Facing `pio_serial_monitor` Auditing**: Model calls to `pio_serial_monitor` (`status` and `read` included) are now recorded in `command_history.json`, while Cockpit and SerialApp UI polling moves to `pio_app_serial_poll` (`_meta.ui.visibility: ["app"]`).

### Proposed Changes & Work Order Breakdown

| WO ID | Slug | Complexity | Scope Summary | Required Skills |
| :--- | :--- | :--- | :--- | :--- |
| `WO-11.1` | `wo1-audit-containment-and-app-serial-poll` | `architect` | `[MODIFY]` [dispatch.ts](src/agy/dispatch.ts), [event-tracker.ts](src/agy/state/event-tracker.ts), [serial.ts](src/agy/tools/serial.ts), [app-only.ts](src/agy/tools/app-only.ts), [index.ts](src/agy/index.ts), [server-core.test.ts](tests/agy/server-core.test.ts), [app-only-mvp.test.ts](tests/agy/app-only-mvp.test.ts), [mvp-tools.test.ts](tests/agy/mvp-tools.test.ts), [hardening.test.ts](tests/agy/hardening.test.ts), [server-protocol.test.ts](tests/agy/server-protocol.test.ts), [pr03-serial-diag-tools.test.ts](tests/agy/pr03-serial-diag-tools.test.ts) | `house-style-docs`, `mcp-app-development` |
| `WO-11.2` | `wo2-apps-use-pio-app-serial-poll` | `standard` | `[MODIFY]` [CockpitApp.tsx](apps/src/cockpit/CockpitApp.tsx), [SerialApp.tsx](apps/src/serial/SerialApp.tsx), [cockpit.test.tsx](apps/src/__tests__/cockpit.test.tsx), [serial.test.tsx](apps/src/__tests__/serial.test.tsx), [hardening.test.tsx](apps/src/__tests__/hardening.test.tsx) | `house-style-docs`, `mcp-app-development` |

### Verification Plan
1. Execute `WO-11.1` on stacked branch `pr-11-agy-audit-containment-and-serial-shim/wo1-audit-containment-and-app-serial-poll` and verify with `~/.local/bin/pa wo verify WO-11.1 --command 'npm run agy:build && npx tsc --noEmit && npx eslint "src/agy/dispatch.ts" "src/agy/state/event-tracker.ts" "src/agy/tools/serial.ts" "src/agy/tools/app-only.ts" "src/agy/index.ts" && npx vitest run tests/agy'`.
2. Execute `WO-11.2` on stacked branch `pr-11-agy-audit-containment-and-serial-shim/wo2-apps-use-pio-app-serial-poll` and verify with `~/.local/bin/pa wo verify WO-11.2 --command 'npm run agy:build && npx tsc --noEmit && npx eslint "src/agy/dispatch.ts" "src/agy/state/event-tracker.ts" "src/agy/tools/serial.ts" "src/agy/tools/app-only.ts" "src/agy/index.ts" && npm run agy:test'`.
3. Fast-forward `feat/pr-11-agy-audit-containment-and-serial-shim`, verify bundle size ceilings, `0` runtime `dangerouslySetInnerHTML`, `0` `tsc`/`eslint` errors, `npm run agy:test`, and the strictly 4-file Option-2 `src/core/` diff, complete Cold-Firewall Audit (`Step 6A`), and graduate `PR-11` (`Step 6B`).

## 4. Outcome & Session Log

<!-- pa:graduation-summary start -->
### Graduation Summary (`PR-11` / `pr-11-agy-audit-containment-and-serial-shim` — `GRADUATED`)

- **Completed Date:** 2026-11-28
- **Graduation Mode:** `external`
- **Latest Audit:** Round 1 — `APPROVED` (`74fbfc23755f`)

| WO-ID | Status | Attempts | Commit SHA |
|---|---|---|---|
| WO-11.1 | COMPLETED | 2 | `07a2b4b01efd` |
| WO-11.2 | COMPLETED | 3 | `c5057d0a2ad8` |
<!-- pa:graduation-summary end -->
