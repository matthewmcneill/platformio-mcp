---
schema_version: 1
pr_id: PR-03
github_pr: null
audit_round: 1
head_sha: 295cb3fc264527092c160cfb20e5ade61489ad62
auditor_harness: antigravity
verdict: CHANGES_REQUESTED
findings:
- id: BLOCKING-1
  axis: invariants
  file_path: src/agy/tools/serial.ts
  line_range: L333-L679
  summary: 'pio_serial_monitor omits { recordCommand: false, emitActivity: false }
    for read/list/polling UI actions (status and read). Both CockpitApp.fetchSnapshot
    (fetchSerialStatus) and SerialApp (mount status + handleDelta fallback read) invoke
    these paths automatically, writing spurious pio_serial_monitor records to command_history.json
    and bumping EventTracker.revision (+5 observed on status), polluting the Cockpit
    Task Stream and hijacking autoTrack selection.'
  remediation: 'Pass { recordCommand: false, emitActivity: false } to dispatchAgyTool
    inside pio_serial_monitor whenever action === "status" || action === "read", and
    assert in tests/agy/pr03-serial-diag-tools.test.ts that status/read do not mutate
    command_history.json or EventTracker.getRevision().'
- id: BLOCKING-2
  axis: spec_alignment
  file_path: src/agy/tools/serial.ts
  line_range: L361-L384
  summary: 'pio_serial_monitor({ action: "status" }) returns activeSession: "[Circular]"
    in structuredContent whenever at least one session exists. pickActiveStatusSession
    returns the exact object reference from sessions, and redactUnknownSecrets (src/agy/result.ts:L79-L82)
    replaces the second visit to any shared object reference in its WeakSet with "[Circular]".'
  remediation: 'Clone activeSession before passing it alongside sessions (e.g., activeSession:
    activeSession ? structuredClone(activeSession) : null), and test pio_serial_monitor({
    action: "status" }) with an active session in tests/agy/pr03-serial-diag-tools.test.ts
    asserting structuredContent.activeSession is a full session object matching sessions[0].'
- id: NON-BLOCKING-1
  axis: edge_cases
  file_path: src/agy/state/serial-service.ts
  line_range: L290-L305
  summary: 'AgySerialService.startSession opens the serial port and acquires the DeviceLeaseStore
    lock via startWithDiscovery before resolveSafeSpoolLogPath validates .pio-mcp-workspace/logs/serial,
    without stopping info.sessionId if resolveSafeSpoolLogPath throws INVALID_LOG_PATH.
    Observed at runtime: after symlink-escape rejection, 1 session remains open holding
    the port lease until stopAllSessions().'
  remediation: Pre-validate the workspace serial log directory (or wrap post-start
    setup in try/catch calling sessions.stop(this.owner, info.sessionId) on error)
    and assert zero open sessions remain after symlink rejection in tests/agy/pr03-serial-diag-tools.test.ts.
- id: NON-BLOCKING-2
  axis: edge_cases
  file_path: src/agy/tools/workbench.ts
  line_range: L140-L144
  summary: 'pio_workbench uses prefs.activeWorkspace ?? ... whereas pio_app_manage_workspaces({
    action: "remove" }) writes activeWorkspace: "" when removing the last workspace.
    Unlike pio_app_snapshot and pio_serial_monitor, "" ?? ... evaluates to "" instead
    of falling back to tracker.getLastWorkspaceDir(), workspaces[0], or null.'
  remediation: 'Normalize empty string prefs.activeWorkspace via prefs.activeWorkspace?.trim()
    ? prefs.activeWorkspace : undefined before nullish-coalescing in src/agy/tools/workbench.ts.'
- id: NON-BLOCKING-3
  axis: test_quality
  file_path: tests/agy/pr03-serial-diag-tools.test.ts
  line_range: L430-L516
  summary: 'PR-03 serial tests only call pio_serial_monitor({ action: "status" })
    when sessions is empty (missing activeSession "[Circular]" corruption), do not
    assert command_history.json / EventTracker.revision invariance on status/read,
    and do not assert zero leaked open sessions after startSession symlink-escape
    rejection.'
  remediation: Extend tests/agy/pr03-serial-diag-tools.test.ts to cover status with
    an active session, command_history/revision invariance on status/read, and zero
    open sessions after symlink-escape rejection.
---

<!-- pa:audit pr_id=PR-03 round=1 head_sha=295cb3fc264527092c160cfb20e5ade61489ad62 verdict=CHANGES_REQUESTED blocking=2 major=3 minor=0 -->

# Cold-Firewall Audit — PR-03 (Round 1)

**Audit Verdict:** CHANGES_REQUESTED (2 blocking, 3 non-blocking)


## 1. Spec Alignment
- **28-Tool Surface & Optional Gate (`src/agy/index.ts`, `src/agy/tools/*.ts`)**: Verified all **22 model-facing tools** (omitting `visibility`) and **6 app-only tools** (`_meta.ui.visibility: ["app"]`, omitting `pio_app_safety_overview` and `pio_app_clear_automation` per Option 2). `PIO_AGY_ENABLE_ADVANCED_TOOLS === "true"` defaults off and conditionally registers `pio_debug` (`src/core/debug/*`) and `pio_run_target` (`src/core/target-effects.ts` + `buildTarget`), disposing debug sessions on shutdown.
- **Unified Serial Service (`src/agy/state/serial-service.ts`)**: Single process-wide `PolicySerialSessionService` + `SerialSessionOwner` (`agySerialService`) backs `pio_serial_monitor`, `pio_serial_write`, `pio_telemetry_profile`, and `dispose()` (`stopAllSessions()` using `stopAll`).
- **`pio_app_manage_workspaces` & Cockpit Full Controls (`src/agy/tools/app-only.ts`, `apps/src/cockpit/**`)**: Implements `list`/`add`/`remove` with `isValidProject` + root rejection + `< 32 KB` ceiling; Cockpit adds Command Launcher, Hardware Rack serial/spool controls, inline Workspace Add/Remove, and Config & Deps with zero Policy/Approvals/Audit/Automation UI.
- **Serial Monitor Workbench (`apps/serial.html`, `apps/src/serial/**`)**: Hydrates on `{}`, streams lines monotonically (`MAX_SERIAL_LINES = 2000`, `createDeltaPoller` `serialCursors` + incremental `read`), persists per-port regex filters via `pio_app_save_prefs`, supports line selection -> `Attach Lines` / `Decode Backtrace`, collapsible TX console (`pio_serial_write`), and `Open Spool File` (`openWorkspaceFile` + `pio_app_read_log_tail` fallback).
- **Blocking Defect (`BLOCKING-2`)**: `pio_serial_monitor({ action: "status" })` passes a shared object reference in both `sessions` and `activeSession`, causing `redactUnknownSecrets` to emit `activeSession: "[Circular]"` whenever a session exists.


## 2. Invariants
- **Minimal-Core-Mutation**: `git diff --name-only feat/pr-02-agy-cockpit-mvp..HEAD -- src/core src/tools src/utils src/boards src/api src/index.ts web plugins/platformio-mcp` is empty (`0` files). Relative to `feat/fast-direct-upload-bootloop-catch`, only the 4 Option-2 policy bypass files are touched.
- **Adapter & Run-Target Isolation**: Zero `src/adapters/*` imports in `src/agy/`; `src/agy/tools/advanced.ts` never imports `src/tools/run-target.ts`.
- **`service.run` & Spool Teeing**: Every `PolicySerialSessionService` call in `AgySerialService` executes inside `service.run({ caller: { actor: "agent" } }, ...)`, teeing redacted output to `.pio-mcp-workspace/logs/serial/<sessionId>.log` and `portalEvents.emitSerialLog`.
- **Telemetry & Partition Safety**: `pio_telemetry_profile` (`ppk2`) enforces strictly `mode: "ampere"` only; `pio_partition_table` enforces `readDevice: false` (`readOnlyHint: true`); `pio_partition_compare` uses `readDevice: true` (`destructiveHint: true`).
- **Bundle Ceilings & CSP/XSS Hygiene**: `cockpit.html` `672,866 B` raw / `172,215 B` gzip (< 1.2 MB / 220 KiB); `diagnostics.html` `653,239 B` raw / `167,626 B` gzip (< 950 KB / 200 KiB); `serial.html` `664,066 B` raw / `171,642 B` gzip (< 950 KB / 190 KiB). Zero `dangerouslySetInnerHTML`, zero `eval(`/`new Function(`, zero external `http(s)://` URLs.
- **Node-Only Tests (`B5`) & Brace Globs (`B2`)**: `tests/agy/*.test.ts` is strictly Node-only; zero `{a,b}` brace globs in `PROGRAM.md`, `PROJECT.md`, or `WORKORDER.md` path specs.
- **Blocking Violation (`BLOCKING-1`)**: `pio_serial_monitor` omits `{ recordCommand: false, emitActivity: false }` on `"status"` and `"read"` UI polling/read paths.


## 3. Edge Cases
- **Serial Start Symlink-Escape Leak (`NON-BLOCKING-1`)**: `AgySerialService.startSession` opens hardware custody before validating `.pio-mcp-workspace/logs/serial` and does not stop the opened session on `INVALID_LOG_PATH`.
- **Workbench Empty `activeWorkspace` Fallback (`NON-BLOCKING-2`)**: `pio_workbench` does not treat `prefs.activeWorkspace === ""` as unset after removing the last workspace.
- Other edge cases (`pio_serial_write` 64 KiB cap, `mergeSerialStreamBuffer` monotonic cursor/truncation handling, invalid regex filter handling, offline `pio_pin_audit` `esp32BoardProfile` fallback, `pio_partition_compare` `PORT_REQUIRED`) are handled cleanly.


## 4. Test Quality
- All `charter.verification_floor` commands passed on `HEAD`:
  - `npm run agy:build`: PASS (`cockpit.html` 657.1 KiB raw / 169.9 KiB gzip, `diagnostics.html` 637.9 KiB raw / 165.4 KiB gzip, `serial.html` 648.5 KiB raw / 169.3 KiB gzip)
  - `npx tsc --noEmit`: PASS
  - `npx eslint "src/agy/**/*.ts"`: PASS
  - `npm run agy:test`: PASS (`tests/agy`: 9 files / 55 tests; `apps`: 5 files / 39 tests)
  - `npx vitest run tests --exclude tests/mcp.test.ts --exclude tests/mcp-agent-smoke.test.ts --exclude tests/port-claim-concurrency.test.ts --exclude tests/cli-entrypoint.test.ts --exclude tests/codex-plugin-skills.test.ts`: PASS (258 files / 2125 passed, 3 skipped)
- **Test Gaps (`NON-BLOCKING-3`)**: Missing active-session `status` coverage (`activeSession` check), missing `command_history.json` / `revision` invariance checks on `pio_serial_monitor` `status`/`read`, and missing post-rejection open-session leak assertion on symlink escape.


## 5. Scope Hygiene
- `git status --porcelain` is clean.
- All 32 changed/added files relative to `feat/pr-02-agy-cockpit-mvp` reside strictly within `PR-03` `allowed_modules` and `PR-03` workspace governance files.
- Zero changes to `apps/src/diagnostics/**` (`PR-04` scope), `src/core/**`, `src/tools/**`, `src/utils/**`, `src/boards/**`, `src/api/**`, `src/index.ts`, `web/**`, or `plugins/platformio-mcp/**`.
