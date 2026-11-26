---
schema_version: 1
wo_id: WO-03.2
pr_id: PR-03
title: Unified PolicySerialSessionService, serial/diagnostics/telemetry tools, and
  advanced tools gate
complexity: architect
status: COMPLETED
allowed_files:
- src/agy/state/serial-service.ts
- src/agy/tools/serial.ts
- src/agy/tools/diagnostics.ts
- src/agy/tools/advanced.ts
- src/agy/index.ts
- tests/agy/pr03-serial-diag-tools.test.ts
- tests/agy/pr03-project-build-tools.test.ts
- tests/agy/server-core.test.ts
- tests/agy/mvp-tools.test.ts
- tests/agy/app-only-mvp.test.ts
- tests/agy/server-protocol.test.ts
forbidden_files:
- src/core/**
- src/tools/**
- src/utils/**
- src/boards/**
- src/api/**
- src/adapters/**
- src/index.ts
- web/**
- plugins/**
- apps/**
- package.json
- vitest.config.ts
- src/agy/tools/project.ts
- src/agy/tools/build.ts
- src/agy/tools/app-only.ts
required_skills:
- house-style-docs
- mcp-app-development
- embedded-systems
verification_command: npm run agy:build && npx tsc --noEmit && npx eslint "src/agy/**/*.ts"
  && npm run agy:test
max_attempts: 5
max_structural_failures: 2
spec_hash: 31a5c0080f7905e70a6db19f7cede774aa17c5e695efeea7d8d479e8d214c671
completion:
  status: COMPLETED
  attempt_num: 1
  receipt_id: rcpt_3b4ff9fc48f1
  commit_sha: 7a74952edbdf294a3e3d944d276c392d7e154af4
  files_modified:
  - src/agy/index.ts
  - src/agy/state/serial-service.ts
  - src/agy/tools/advanced.ts
  - src/agy/tools/diagnostics.ts
  - src/agy/tools/serial.ts
  - tests/agy/app-only-mvp.test.ts
  - tests/agy/mvp-tools.test.ts
  - tests/agy/pr03-project-build-tools.test.ts
  - tests/agy/pr03-serial-diag-tools.test.ts
  - tests/agy/server-core.test.ts
  - tests/agy/server-protocol.test.ts
  verification_summary: 'npm run agy:build && npx tsc --noEmit && npx eslint "src/agy/**/*.ts"
    && npm run agy:test: Duration  941ms (transform 321ms, setup 0ms, import 937ms,
    tests 835ms, environment 985ms)'
  out_of_scope_findings: []
  escalation_request: null
  decisions_made: []
  dead_ends: []
---

# WO-03.2 — Unified Serial Service, Serial Tools, Diagnostics/Telemetry & Advanced Gate

## 1. Objective & Scope
Implement the unified single-owner `PolicySerialSessionService` service (`src/agy/state/serial-service.ts`), the serial workbench model tools (`pio_serial_monitor`, `pio_serial_write` in `src/agy/tools/serial.ts`), the 4 remaining diagnostic/telemetry model tools (`pio_partition_table`, `pio_partition_compare`, `pio_pin_audit`, `pio_telemetry_profile` in `src/agy/tools/diagnostics.ts`), and the opt-in `PIO_AGY_ENABLE_ADVANCED_TOOLS === "true"` gate (`pio_debug`, `pio_run_target` in `src/agy/tools/advanced.ts`), bringing total standard tools to **27 (`22` model + `5` app-only)** while preserving zero `src/adapters/*` imports anywhere in `src/agy/`.

## 2. Technical Specification

### 2.1 Skills & Architectural Invariants
- Read `/Users/mcneillm/Documents/Projects/platformio-mcp/.agents/skills/house-style-docs/SKILL.md`, `/Users/mcneillm/.gemini/antigravity/builtin/skills/mcp-app-development/SKILL.md`, and `/Users/mcneillm/Documents/Projects/platformio-mcp/.agents/skills/embedded-systems/SKILL.md` before coding.
- **ZERO `src/adapters/*` imports** anywhere in `src/agy/` (check `tests/agy/server-core.test.ts` isolation test!).
- **NEVER import `src/tools/run-target.ts`** in `src/agy/tools/advanced.ts` — use `buildTarget` (`../../tools/build.js`) + `src/core/target-effects.ts` directly.
- Every `PolicySerialSessionService` method (`startWithDiscovery`, `sessions.read`, `sessions.write`, `sessions.stop`, `sessions.list`, `listSessions`, `captureMemory`, `captureMemoryOnce`, `capturePower`, `capturePowerOnce`) MUST execute inside `service.run({ caller: { actor: "agent" } }, ...)`.
- `pio_telemetry_profile` (`mode: "power"`, `source: "ppk2"`) MUST strictly enforce **`mode: "ampere"` ONLY** (zero `power_source` actuation!).

### 2.2 Unified Serial Service (`src/agy/state/serial-service.ts`)
Create `AgySerialService` plus a single process-wide singleton (`agySerialService` / `getAgySerialService()`):
1. **Single Process-Wide Service & Owner (`B9`)**:
   - Instantiates one `PolicySerialSessionService` and one unforgeable `SerialSessionOwner` (`service.sessions.createOwner()`), shared across `pio_serial_monitor`, `pio_serial_write`, `pio_telemetry_profile`, and server shutdown so tools never contend on separate `DeviceLeaseStore` owners.
   - Supports optional constructor dependency injection (`service`, `owner`) for isolated unit tests while defaulting to the singleton in `createAgyServer()`.
2. **`service.run` Context Binding**:
   - Provide an internal `runAsAgent(fn)` wrapper calling `this.service.run({ caller: { actor: "agent" } }, fn)` for EVERY `PolicySerialSessionService` operation.
3. **Redacted Spool Log Teeing (`<projectDir>/.pio-mcp-workspace/logs/serial/<sessionId>.log`)**:
   - On `startSession(...)`, safely create `<projectDir>/.pio-mcp-workspace/logs/serial/` (validating via `fs.realpathSync` that the directory does not symlink-escape `projectDir`), record `spoolLogPath = path.join(serialLogDir, "${info.sessionId}.log")`, and initialize the file.
   - Maintain a per-session `teeCursor` independent of callers' read cursors. Whenever `syncSpoolLog(sessionId)` runs (periodically via an `.unref()`'d timer while session is `"open"`, AND synchronously on `readSession`, `stopSession`, and `stopAllSessions`), read unread lines from `teeCursor` via `sessions.read(owner, sessionId, { cursor: teeCursor, maxLines: 500, timeoutMs: 0 })`, apply `redactSecretsInText`, append to `spoolLogPath`, and emit `portalEvents.emitSerialLog(info.path, redactedText, info.sessionId)` so `EventTracker` (`serialLogDeltas`) and `<sessionId>.log` (`fileView` / `pio_app_read_log_tail`) stay continuously synchronized!
4. **Clean Shutdown**:
   - Implement `stopAllSessions()` calling `stopSession(id)` / `service.sessions.stopAll(owner)` inside `runAsAgent(...)`, flushing all spool logs and clearing active tee timers (note: use `stopAll`, NOT `disconnectOwner`, on the process-wide singleton so subsequent in-process tests or reconnects are not permanently poisoned). Wire `await serialService.stopAllSessions()` into `createAgyServer().dispose()` in `src/agy/index.ts`.

### 2.3 Serial Workbench Tools (`src/agy/tools/serial.ts`)
Implement `registerSerialTools(server, deps)` (`deps` includes `tracker`, `prefsStore`, `serialService`, `deviceLister?`):
1. **`pio_serial_monitor`**:
   - **Schema (`PioSerialMonitorInputSchema`)**: `{ action?: "status" | "start" | "stop" | "read" | "capture" | "health" (default "status"), projectDir?: string, environment?: string, port?: string, sessionId?: string, baudRate?: number (int, 300..4000000), cursor?: number (int >= 0), durationSeconds?: number (0..120), expect?: string[], failOn?: string[], maxLines?: number (int, 1..5000) }`.
   - Every argument is optional so Antigravity `aux_pane` entrypoint `{}` launches immediately without error!
   - **`_meta`**:
     ```ts
     {
       ui: { resourceUri: UI_URIS.serial },
       "com.google.antigravity/ui": {
         entrypoints: [{ type: "aux_pane", title: "PIO Serial" }],
       },
     }
     ```
   - **Annotations**: `{ title: "Serial Monitor Workbench", readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false }`.
   - **Actions**:
     - `"status"`: lists sessions (`listSessions(projectDir)` inside `service.run`, or `sessions.list` when no `projectDir` is known), connected devices (`deviceLister ?? listDevices`), `prefs` (`serialFilters`), `lockState`, and `spoolLogPath` for active session.
     - `"start"`: resolves `projectDir` (explicit -> `prefs.activeWorkspace` -> `tracker.getLastWorkspaceDir()` -> `workspaces[0]`) and `port` (explicit -> `resolveTarget` -> first discovered device), validates non-root directory, calls `serialService.startSession(...)`, returns `session` + `spoolLogPath`.
     - `"read"`: requires `sessionId` (or falls back to the single active session if unambiguous), calls `serialService.readSession(sessionId, { cursor, maxLines, timeoutMs })`, returns `lines`, `cursor`, `nextCursor`, `droppedLines`, `truncated`, `state`, `spoolLogPath`.
     - `"stop"`: requires `sessionId` (or active session matching `port`), stops session via `serialService.stopSession(sessionId)`, flushes spool log.
     - `"capture"`: one-shot bounded capture (`serialService.captureOnce(...)` using `captureMonitorOnce` inside `service.run` when no active `sessionId`, or reading from `sessionId` for `durationSeconds`), returning `lines`, `matched`, `spoolLogPath`.
     - `"health"`: evaluates serial boot health — if `sessionId` is provided, reads from `serialService` and calls `evaluateMonitorHealth` (`../../core/monitor-health.js`); otherwise calls `agentMonitorHealth` (`../../tools/agent.js`).
   - Returns `widget: "serial"` in `structuredContent` on every action.
2. **`pio_serial_write`**:
   - **Schema (`PioSerialWriteInputSchema`)**: `{ sessionId: string.min(1), data: string.max(65536), appendNewline?: boolean (default true) }`.
   - **Annotations**: `{ title: "Write to Serial Port", readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false }` (`R3`).
   - **Behavior**: Calls `serialService.writeSession(sessionId, payload)` inside `service.run({ caller: { actor: "agent" } }, ...)`, passes `argsSummary` with `{ sessionId, dataBytes, appendNewline, preview: redactSecretsInText(...) }` so secrets sent over UART are never stored unredacted in `command_history.json`.

### 2.4 Partition, Pin-Audit & Telemetry Tools (`src/agy/tools/diagnostics.ts`)
Preserve `pio_decode_backtrace` and `pio_size_report` unchanged and add 4 tools inside `registerDiagnosticsTools(server, deps?)`:
1. **`pio_partition_table`** (`_meta: { ui: { resourceUri: UI_URIS.diagnostics } }`, `widget: "partition"`):
   - **Schema (`PioPartitionTableInputSchema`)**: `{ projectDir: string.min(1), environment?: string, tablePath?: string, format?: "csv" | "binary", tableOffset?: number, sdkconfigPath?: string, flashSize?: number, firmwarePath?: string, observedTablePath?: string, buildMetadata?: boolean }`.
   - **Annotations**: `{ title: "Inspect Partition Table (Offline)", readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }`.
   - **Behavior**: Strictly offline — calls `executePartitionTable({ ...args, projectDir, readDevice: false }, { actor: "agent" })`.
2. **`pio_partition_compare`** (`_meta: { ui: { resourceUri: UI_URIS.diagnostics } }`, `widget: "partition"`):
   - **Schema (`PioPartitionCompareInputSchema`)**: `{ projectDir: string.min(1), environment?: string, port?: string, tablePath?: string, format?: "csv" | "binary", tableOffset?: number, sdkconfigPath?: string, flashSize?: number, buildMetadata?: boolean }`.
   - **Annotations**: `{ title: "Compare Partition Table with Device", readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false }` (`R3`).
   - **Behavior**: Resolves `port` via `resolveTarget({ projectDir, environment: args.environment, port: args.port })` when `args.port` is omitted (throwing `PlatformIOError` with `PORT_REQUIRED` if unresolved), then calls `executePartitionTable({ ...args, projectDir, readDevice: true, port: resolvedPort }, { actor: "agent" })`.
3. **`pio_pin_audit`** (`_meta: { ui: { resourceUri: UI_URIS.diagnostics } }`, `widget: "pin-audit"`):
   - **Schema (`PioPinAuditInputSchema`)**: `{ projectDir: string.min(1), environment?: string, boardId?: string, includeBoardReport?: boolean }`.
   - **Annotations**: `{ title: "Audit GPIO Pin Safety", readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }`.
   - **Behavior**: Resolves `boardId` (from `args.boardId`, else `getProjectContext` / `executeProjectInspection("project_envs", ...)` matching `environment`, defaulting gracefully if missing). Calls `agentSafePinAudit(projectDir, resolvedBoardId)`, optionally `agentGenerateBoardReport(projectDir, resolvedBoardId)` when `includeBoardReport !== false` (catching offline `getBoardInfo` failures cleanly and falling back to `esp32BoardProfile` when board/platform matches ESP32), and returns `{ widget: "pin-audit", projectDir, environment, boardId, findings, findingCount, boardReport, esp32Profile? }`.
4. **`pio_telemetry_profile`** (`_meta: { ui: { resourceUri: UI_URIS.diagnostics } }`, `widget: "telemetry"`):
   - **Schema (`PioTelemetryProfileInputSchema`)**: `{ mode: "memory" | "power", projectDir: string.min(1), environment?: string, sessionId?: string, port?: string, baudRate?: number, seconds?: number, maxLines?: number, source?: "serial" | "ppk2", pattern?: string, stackUnit?: "bytes" | "words", stackWordBytes?: number, stackWarnBytes?: number, voltageMv?: number, currentLimitMa?: number, buckets?: number, sleepThresholdMa?: number, provenance?: "firmware_estimate" | "external_meter" | "unspecified_serial", lines?: string[] }`.
   - **Annotations**: `{ title: "Profile Memory & Power Telemetry", readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false }`.
   - **Behavior**:
     - `mode === "memory"`:
       - If `args.lines` is supplied -> runs offline `analyzeMemoryTelemetry(args.lines, ...)` (or `analyzeMemoryTelemetryPattern` if `pattern` supplied).
       - Else if `args.sessionId` is supplied -> runs `serialService.captureMemory(sessionId, ...)` inside `service.run({ caller: { actor: "agent" } }, ...)`.
       - Else -> resolves target port (`args.port` or `resolveTarget`) and runs `serialService.captureMemoryOnce({ projectDir, path: port, baudRate }, ...)` inside `service.run({ caller: { actor: "agent" } }, ...)`.
     - `mode === "power"`:
       - If `args.source === "ppk2"`: strictly **`mode: "ampere"` ONLY** (zero `power_source` actuation!). Uses `resolvePpk2Environment`, `withPowerSerialDiscovery`, `selectPpk2Port`, `bindPowerSerialDevice`, `AuthorizedPpk2Operation({ ..., request: { port, mode: "ampere", voltageMv, currentLimitMa, seconds } }, { actor: "agent" })`, and `projectPpk2PowerReport(...)`.
       - Else (`source: "serial"` default): if `args.lines` is supplied, parses power lines via `parsePowerLines` + `analyzePowerObservations`; else if `args.sessionId` is supplied, runs `serialService.capturePower(sessionId, ...)`; else resolves port and runs `serialService.capturePowerOnce(...)` inside `service.run({ caller: { actor: "agent" } }, ...)`.

### 2.5 Optional Advanced Tools Gate (`src/agy/tools/advanced.ts` + `src/agy/index.ts`)
- Only registered when `process.env.PIO_AGY_ENABLE_ADVANCED_TOOLS === "true"`:
  - **`pio_debug`**: `{ action: "start" | "cmd" | "list" | "stop", projectDir?: string, environment?: string, sessionId?: string, command?: string, load?: boolean, timeoutMs?: number, processOnly?: boolean }`, backed directly by `src/core/debug/*` (`DebugClientSessions`, `DebugPreparationCache`, `startLocalPreparedDebugger`, `startRemotePreparedDebugger`, `resolveOperatorRemoteDebugBinding`, `withDebugProbeDiscovery`). Close all debug sessions in `dispose()`.
  - **`pio_run_target`**: `{ projectDir: string.min(1), target: string.min(1), environment?: string, port?: string, verbose?: boolean }`, `destructiveHint: true`, backed directly by `dispatchAuthorizedTarget` (`../../core/target-effects.js`) + `buildTarget` (`../../tools/build.js`). ZERO `src/tools/run-target.ts` or `src/adapters/*` imports!

### 2.6 Server Wiring & Tests
- Update `src/agy/index.ts` to instantiate/bind `agySerialService` (or `options.serialService`), call `registerSerialTools`, pass `serialService` into `registerDiagnosticsTools`, conditionally register `registerAdvancedTools` when `PIO_AGY_ENABLE_ADVANCED_TOOLS === "true"`, and call `await serialService.stopAllSessions()` (+ debug close) in `dispose()`.
- Create `tests/agy/pr03-serial-diag-tools.test.ts` testing:
  - Unified `AgySerialService`: `service.run({ caller: { actor: "agent" } }, ...)` wrapping, redacted spool log teeing to `.pio-mcp-workspace/logs/serial/<sessionId>.log`, and `dispose()` cleanup.
  - `pio_serial_monitor` (`{}`, `start`, `read`, `capture`, `health`, `stop`, UI metadata/entrypoint) & `pio_serial_write` (`destructiveHint: true`, redacted ledger).
  - `pio_partition_table`, `pio_partition_compare`, `pio_pin_audit`, `pio_telemetry_profile` (`memory` + `power` serial + `ppk2` strictly `"ampere"` mode).
  - `PIO_AGY_ENABLE_ADVANCED_TOOLS=true` exposing `pio_debug` and `pio_run_target` (default omitted) + zero `src/tools/run-target.ts` import in `advanced.ts` and zero `src/adapters/*` imports in `src/agy/`.
- Update `tests/agy/mvp-tools.test.ts`, `tests/agy/app-only-mvp.test.ts`, `tests/agy/server-protocol.test.ts` (to 27 tools: 22 model + 5 app-only), `tests/agy/pr03-project-build-tools.test.ts` (use `toBeGreaterThanOrEqual(21)` so tool count check stays stacked-WO-safe, and include `buildTarget` in the `src/tools/build.js` mock), and extend `tests/agy/server-core.test.ts` import isolation regex to explicitly assert `advanced.ts` never imports `tools/run-target`.

## 3. Verification & Acceptance
- Run `npm run agy:build && npx tsc --noEmit && npx eslint "src/agy/**/*.ts" && npm run agy:test` cleanly.
- Verify `git diff --name-only feat/pr-02-agy-cockpit-mvp..HEAD -- src/core src/tools src/utils src/boards src/api src/index.ts web` is empty (`0` files).
- Run `~/.local/bin/pa wo verify WO-03.2` upon completion.

## Completion Report
_No completion report recorded._
