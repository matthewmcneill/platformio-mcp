---
schema_version: 1
pr_id: PR-03
github_pr: null
audit_round: 2
head_sha: f4510c8c7e1f847f364f2be8181139b386014b2b
auditor_harness: antigravity
verdict: APPROVED
findings: []
---

<!-- pa:audit pr_id=PR-03 round=2 head_sha=f4510c8c7e1f847f364f2be8181139b386014b2b verdict=APPROVED blocking=0 major=0 minor=0 -->

# Cold-Firewall Audit — PR-03 (Round 2)

**Audit Verdict:** APPROVED (0 blocking, 0 non-blocking)
**Audited HEAD:** `f4510c8c7e1f847f364f2be8181139b386014b2b` (`feat/pr-02-agy-cockpit-mvp..HEAD`)


## Round 1 Remediation Verification (`295cb3fc264527092c160cfb20e5ade61489ad62..HEAD`)
- **`BLOCKING-1` RESOLVED (`src/agy/tools/serial.ts:L670-L672`)**: `pio_serial_monitor` now passes `{ recordCommand: false, emitActivity: false }` to `dispatchAgyTool` whenever `action === "status" || action === "read"` (including `{}` default `"status"` at `L333`). Confirmed in `tests/agy/pr03-serial-diag-tools.test.ts` (`L484-L505`, `L531-L555`, `L561-L589`) that `status` and `read` leave `command_history.json` and `EventTracker.getRevision()` unchanged while `start`, `stop`, and `pio_serial_write` record command history and advance revision.
- **`BLOCKING-2` RESOLVED (`src/agy/tools/serial.ts:L365-L390`, `L423`, `L496`, `L665`)**: `pio_serial_monitor({ action: "status" })` deep-clones `sessions` (`sessions.map((session) => structuredClone(session))`), `activeSession` (`activeSession ? structuredClone(activeSession) : null`), `devices`, `spoolers`, `lockState`, and `prefs.serialFilters` (and `"start"`, `"stop"`, `"health"` also `structuredClone`), eliminating `redactUnknownSecrets` `"[Circular]"` corruption. Confirmed in `tests/agy/pr03-serial-diag-tools.test.ts` (`L531-L555`) with an active open session.
- **`NON-BLOCKING-1` RESOLVED (`src/agy/state/serial-service.ts:L159-L177`, `L295-L354`)**: `AgySerialService.startSession` now pre-validates `.pio-mcp-workspace/logs/serial` symlink containment via `resolveSafeSpoolLogDir(validatedDir)` before calling `this.service.startWithDiscovery(...)`, and wraps post-start spool file initialization, timer creation, and initial `syncSpoolLog` in `try/catch` that clears timers/tracking and stops the started session via `this.service.sessions.stop(this.owner, info.sessionId)` on failure. Confirmed in `tests/agy/pr03-serial-diag-tools.test.ts` (`L430-L476`).
- **`NON-BLOCKING-2` RESOLVED (`src/agy/tools/workbench.ts:L140-L147`)**: `pio_workbench` normalizes `savedWorkspace = prefs.activeWorkspace?.trim() ? prefs.activeWorkspace : undefined` prior to nullish-coalescing (`ctx.projectDir ?? savedWorkspace ?? deps.tracker.getLastWorkspaceDir() ?? workspaces[0]`), matching `pio_serial_monitor` (`L119`) and `pio_app_snapshot` (`L519`). Confirmed in `tests/agy/mvp-tools.test.ts` (`L436-L465`).
- **`NON-BLOCKING-3` RESOLVED (`tests/agy/pr03-serial-diag-tools.test.ts`, `tests/agy/mvp-tools.test.ts`)**: All missing Node-only regression assertions (active-session `status` object equality vs `"[Circular]"`, `command_history`/`revision` invariance on `status`/`read` vs mutation on `start`/`stop`/`write`, symlink preflight + post-start rollback, and empty `activeWorkspace` fallback in `pio_workbench`) are implemented and passing.


## 1. Spec Alignment
- **Complete 28-Tool Surface (`src/agy/index.ts`, `src/agy/tools/*.ts`)**: Verified all **22 model-facing tools** (omitting `visibility`) and **6 app-only tools** (`_meta.ui.visibility: ["app"]`; `pio_app_safety_overview` and `pio_app_clear_automation` permanently omitted under Option 2). `PIO_AGY_ENABLE_ADVANCED_TOOLS === "true"` defaults off and conditionally registers `pio_debug` (`src/core/debug/*`) and `pio_run_target` (`src/core/target-effects.ts` + `buildTarget`), disposing debugger sessions and preparation cache on `dispose()`.
- **Unified Serial Service (`src/agy/state/serial-service.ts`)**: Single process-wide `PolicySerialSessionService` + `SerialSessionOwner` (`agySerialService`) backs `pio_serial_monitor`, `pio_serial_write`, `pio_telemetry_profile`, and `dispose()` (`stopAllSessions()` via `stopAll`), teeing redacted lines to `<projectDir>/.pio-mcp-workspace/logs/serial/<sessionId>.log` and `portalEvents.emitSerialLog`.
- **`pio_app_manage_workspaces` & Full Cockpit Controls (`src/agy/tools/app-only.ts`, `apps/src/cockpit/**`)**: Implements `list`/`add`/`remove` (`isValidProject` + root `/` rejection + `< 32 KB` ceiling + `{ recordCommand: false, emitActivity: false }`); `CockpitApp` provides Command Launcher (`pio_build`, `pio_clean`, `pio_check`, `pio_test`, `pio_flash`, `cancel_task`, `release_lock`), Hardware Rack (`Start Serial`, `Stop Serial`, `Inspect Spool Log` with `pio_app_read_log_tail` fallback), inline Workspace Add/Remove, and Config & Deps (`pio_project_context`, `pio_libraries`) with zero Policy, Approvals, Audit, or Automation panels.
- **Serial Monitor Workbench (`apps/serial.html`, `apps/src/serial/**`)**: Hydrates on `{}` via `pio_app_snapshot({})` + `pio_serial_monitor({ action: "status" })`, syncs via `ontoolresult`, streams lines monotonically (`MAX_SERIAL_LINES = 2000`, `createDeltaPoller` `serialCursors` + `read` fallback), persists per-port regex filters via `pio_app_save_prefs`, supports line selection -> `Attach Lines` / `Decode Backtrace` / `Ask Agent`, collapsible TX console (`pio_serial_write`), and `Open Spool File` (`openWorkspaceFile` + `pio_app_read_log_tail` drawer fallback).


## 2. Invariants
- **Minimal-Core-Mutation**: `git diff --name-only feat/pr-02-agy-cockpit-mvp..HEAD -- src/core src/tools src/utils src/boards src/api src/index.ts web plugins/platformio-mcp` is empty (`0` files). Relative to `feat/fast-direct-upload-bootloop-catch`, strictly the 4 Option-2 policy bypass files (`src/core/action-dispatcher.ts`, `src/core/policy/bypass.ts`, `src/core/policy/load-policy.ts`, `src/core/policy/revision-guard.ts`) are modified.
- **Adapter & Run-Target Isolation**: Zero `src/adapters/*` imports in `src/agy/`; `src/agy/tools/advanced.ts` imports `src/core/target-effects.ts` + `buildTarget` (`src/tools/build.ts`) directly with zero `src/tools/run-target.ts` imports.
- **Strict `service.run` & Spool Teeing**: Every `PolicySerialSessionService` operation in `AgySerialService` executes inside `service.run({ caller: { actor: "agent" } }, ...)`.
- **Telemetry & Partition Safety**: `pio_telemetry_profile` (`source: "ppk2"`) enforces strictly passive `mode: "ampere"` (zero `power_source` actuation); `pio_partition_table` enforces offline `readDevice: false` (`readOnlyHint: true`); `pio_partition_compare` enforces `readDevice: true` (`destructiveHint: true`).
- **App-Only & Polling Silence**: All 6 app-only tools and `pio_serial_monitor` `status` / `read` actions execute with `{ recordCommand: false, emitActivity: false }`.
- **Bundle Ceilings & CSP/XSS Hygiene**:
  - `apps/dist/cockpit.html`: `672,866 B` (`657.1 KiB`) raw / `169.9 KiB` gzip (caps `< 1,200,000 B` / `< 220 KiB`)
  - `apps/dist/diagnostics.html`: `653,239 B` (`637.9 KiB`) raw / `165.4 KiB` gzip (caps `< 950,000 B` / `< 200 KiB`)
  - `apps/dist/serial.html`: `664,066 B` (`648.5 KiB`) raw / `169.3 KiB` gzip (caps `< 950,000 B` / `< 190 KiB`)
  - Zero `dangerouslySetInnerHTML`, zero `eval(`/`new Function(`, zero external `<script src>`/`<link href>` or external `http(s)://` URLs in `apps/src`, strict `< 512 KB` `structuredContent` ceiling.
- **Node-Only Tests (`B5`) & Brace Globs (`B2`)**: `tests/agy/*.test.ts` is strictly Node-only; zero `{a,b}` brace globs in `PROGRAM.md`, `PROJECT.md`, or `WORKORDER.md` `allowed_modules` / `allowed_files`.


## 3. Edge Cases
- Verified root `/` rejection (`INVALID_PROJECT_DIR`), empty/whitespace `activeWorkspace` fallback in `pio_workbench`, `pio_serial_monitor`, `pio_app_snapshot`, and `pio_app_manage_workspaces`, pre-start and post-start symlink-escape cleanup in `AgySerialService.startSession`, 64 KiB `pio_serial_write` limit, `mergeSerialStreamBuffer` monotonic cursor / dropped-line / 2,000-line ring bounds, invalid regex filter inline warning, offline `pio_pin_audit` `esp32BoardProfile` fallback, and `pio_partition_compare` `PORT_REQUIRED` error.


## 4. Test Quality
- All `charter.verification_floor` commands passed on `HEAD` (`f4510c8c7e1f847f364f2be8181139b386014b2b`):
  - `npm run agy:build`: PASS (`cockpit.html` `657.1 KiB` raw / `169.9 KiB` gzip, `diagnostics.html` `637.9 KiB` raw / `165.4 KiB` gzip, `serial.html` `648.5 KiB` raw / `169.3 KiB` gzip)
  - `npx tsc --noEmit`: PASS
  - `npx eslint "src/agy/**/*.ts"`: PASS
  - `npm run agy:test`: PASS (`tests/agy`: 9 files / 56 passed; `apps`: 5 files / 39 passed)
  - `npx vitest run tests --exclude tests/mcp.test.ts --exclude tests/mcp-agent-smoke.test.ts --exclude tests/port-claim-concurrency.test.ts --exclude tests/cli-entrypoint.test.ts --exclude tests/codex-plugin-skills.test.ts`: PASS (`258` files passed, `2126` passed | `3` skipped)


## 5. Scope Hygiene
- `git status --porcelain` is clean.
- All 35 changed/added files across `feat/pr-02-agy-cockpit-mvp..HEAD` reside strictly within `PR-03` `allowed_modules` and `PR-03` workspace governance files.
- Zero edits to `apps/src/diagnostics/**` (`PR-04` scope), `src/core/**`, `src/tools/**`, `src/utils/**`, `src/boards/**`, `src/api/**`, `src/index.ts`, `web/**`, or `plugins/platformio-mcp/**`.
