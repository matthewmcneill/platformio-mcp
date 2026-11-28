---
schema_version: 1
wo_id: WO-11.1
pr_id: PR-11
title: Enforce fail-closed audit containment, fix EventTracker mcpContext leak, and
  add pio_app_serial_poll shim
complexity: architect
status: COMPLETED
allowed_files:
- src/agy/dispatch.ts
- src/agy/state/event-tracker.ts
- src/agy/tools/serial.ts
- src/agy/tools/app-only.ts
- src/agy/index.ts
- tests/agy/server-core.test.ts
- tests/agy/app-only-mvp.test.ts
- tests/agy/mvp-tools.test.ts
- tests/agy/hardening.test.ts
- tests/agy/server-protocol.test.ts
- tests/agy/pr03-serial-diag-tools.test.ts
forbidden_files:
- apps/**
- src/core/**
- src/tools/**
- src/utils/**
- src/boards/**
- src/api/**
- src/index.ts
- web/**
- plugins/**
- docs/**
- package.json
- vitest.config.ts
required_skills:
- house-style-docs
- mcp-app-development
verification_command: npm run agy:build && npx tsc --noEmit && npx eslint "src/agy/dispatch.ts"
  "src/agy/state/event-tracker.ts" "src/agy/tools/serial.ts" "src/agy/tools/app-only.ts"
  "src/agy/index.ts" && npx vitest run tests/agy
max_attempts: 5
max_structural_failures: 2
spec_hash: c8e09856c1c6e2ed33c463b2e7e6b25dae75f783298251e09c19f5d8c41814d9
completion:
  status: COMPLETED
  attempt_num: 2
  receipt_id: rcpt_26ff1d88f74e
  commit_sha: 07a2b4b01efd7daea124661fa71bf9a50debf567
  files_modified:
  - src/agy/dispatch.ts
  - src/agy/index.ts
  - src/agy/state/event-tracker.ts
  - src/agy/tools/app-only.ts
  - src/agy/tools/serial.ts
  - tests/agy/app-only-mvp.test.ts
  - tests/agy/hardening.test.ts
  - tests/agy/mvp-tools.test.ts
  - tests/agy/pr03-serial-diag-tools.test.ts
  - tests/agy/server-core.test.ts
  - tests/agy/server-protocol.test.ts
  verification_summary: 'npm run agy:build && npx tsc --noEmit && npx eslint "src/agy/dispatch.ts"
    "src/agy/state/event-tracker.ts" "src/agy/tools/serial.ts" "src/agy/tools/app-only.ts"
    "src/agy/index.ts" && npx vitest run tests/agy: Duration  6.33s (transform 874ms,
    setup 55ms, import 2.42s, tests 3.15s'
  out_of_scope_findings: []
  escalation_request: null
  decisions_made: []
  dead_ends: []
---

# WO-11.1 — Fail-Closed Audit Containment, EventTracker Isolation & `pio_app_serial_poll` Shim

## 1. Objective & Scope
Implement fail-closed audit containment in `src/agy/dispatch.ts`, eliminate `AsyncLocalStorage` `mcpContext` leakage across `EventTracker` background hardware scans in `src/agy/state/event-tracker.ts`, remove the suppression carve-out on model-facing `pio_serial_monitor` in `src/agy/tools/serial.ts`, expose app-only `pio_app_serial_poll` (`29` total tools = `22` model + `7` app-only) across `src/agy/tools/app-only.ts` and `src/agy/index.ts`, and update/extend the `tests/agy/*.test.ts` Node test suite.

## 2. Technical Specification

### 2.1 `src/agy/dispatch.ts`
1. Export `APP_ONLY_SILENT_TOOLS: ReadonlySet<string>` containing strictly the 7 app-only tool names:
   - `"pio_app_snapshot"`
   - `"pio_app_poll_delta"`
   - `"pio_app_read_log_tail"`
   - `"pio_app_save_prefs"`
   - `"pio_app_query_size_symbols"`
   - `"pio_app_manage_workspaces"`
   - `"pio_app_serial_poll"`
2. Export `isSilentDispatchAllowed(toolName: string): boolean` returning `APP_ONLY_SILENT_TOOLS.has(toolName)`.
3. In `dispatchAgyTool`:
   - Compute `const silentAllowed = isSilentDispatchAllowed(toolName);`.
   - Compute `const recordCommand = opts?.recordCommand === false && silentAllowed ? false : true;` (fail-closed: non-allowlisted tools ALWAYS record even when `opts?.recordCommand === false` is passed).
   - Compute `const emitActivity = opts?.emitActivity === false && silentAllowed ? false : true;`.
   - When `recordCommand === false`, execute `handler` via `await mcpContext.exit(() => handler({ activityId, projectDir: validatedDir }))` so `PlatformIOExecutor.execute` observes `mcpContext.getStore() === undefined` and never appends child `PIO Task: ...` entries to `command_history.json`.
   - When `recordCommand === true`, execute `handler` inside `await mcpContext.run({ activityId, targetProjectDir: validatedDir }, () => handler({ activityId, projectDir: validatedDir }))` as before.
4. Update the module JSDoc `Provides:` list and inline/JSDoc docs per `house-style-docs`.

### 2.2 `src/agy/state/event-tracker.ts`
1. Import `mcpContext` from `../../utils/mcp-context.js`.
2. Update `DEFAULT_POLL_INTERVAL_MS = 15_000` and `DEFAULT_IDLE_TIMEOUT_MS = 30_000` (and update `EventTrackerOptions` trailing comments to match `default 15,000` / `default 30,000`).
3. In `markUiPollActive()`, create `setInterval` inside `mcpContext.exit(() => setInterval(() => { void this.runScheduledScan(); }, this.pollIntervalMs))` so Node's `AsyncLocalStorage` never binds any caller's `mcpContext` store to the interval callback.
4. In `runScheduledScan()`, invoke `const latest = await mcpContext.exit(() => this.deviceLister());` so background USB device scans never inherit an `activityId` and never emit `command_history_updated`.

### 2.3 `src/agy/tools/serial.ts`
1. Extract and export reusable read-only helpers:
   - `executeSerialStatus(args: { projectDir?: string; sessionId?: string } | undefined, ctxProjectDir: string | undefined, deps: PioSerialDeps): Promise<CallToolResult>`
   - `executeSerialRead(args: { sessionId?: string; port?: string; cursor?: number; maxLines?: number; durationSeconds?: number } | undefined, deps: PioSerialDeps): Promise<CallToolResult>`
   Both must preserve the exact behavior and `structuredContent` shapes of `pio_serial_monitor` `action === "status"` and `action === "read"` (with full JSDoc comments and module header `Provides:` updates).
2. In `pio_serial_monitor`:
   - Delegate `action === "status"` to `executeSerialStatus(args, ctx.projectDir, deps)` and `action === "read"` to `executeSerialRead(args, deps)`.
   - **REMOVE** the `{ recordCommand: false, emitActivity: false }` carve-out on `pio_serial_monitor` so 100% of `pio_serial_monitor` invocations (`status`, `read`, `start`, `stop`, `capture`, `health`) are always recorded.

### 2.4 `src/agy/tools/app-only.ts` & `src/agy/index.ts`
1. In `src/agy/tools/app-only.ts`:
   - Import `getAgySerialService, type AgySerialService` from `../state/serial-service.js` and `executeSerialRead, executeSerialStatus, type PioSerialDeps` from `./serial.js`.
   - Add optional `serialService?: AgySerialService` to `PioAppOnlyDeps` (defaulting to `getAgySerialService()` when building `serialDeps`).
   - Export `PioAppSerialPollInputSchema` with:
     - `action: z.enum(["status", "read"]).optional()`
     - `projectDir: z.string().optional()`
     - `sessionId: z.string().optional()`
     - `port: z.string().optional()`
     - `cursor: z.number().int().min(0).optional()`
     - `maxLines: z.number().int().min(1).max(1000).optional()`
     - `durationSeconds: z.number().min(0).max(120).optional()`
   - Register `pio_app_serial_poll` inside `registerMvpAppTools` with:
     - `annotations: { title: "App Serial Poll", readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }`
     - `_meta: { ui: { visibility: ["app"] } }`
     - Dispatched via `dispatchAgyTool("pio_app_serial_poll", explicitDir, async (ctx) => ..., { recordCommand: false, emitActivity: false })`
     - Delegating `action === "read"` to `executeSerialRead(args, serialDeps)` and `action === "status"` (or omitted) to `executeSerialStatus(args, ctx.projectDir, serialDeps)`.
   - Update module JSDoc counts from `6` to `7` and list `PioAppSerialPollInputSchema` in `Provides:`.
2. In `src/agy/index.ts`:
   - Pass `serialService` to `registerMvpAppTools(server, { tracker, prefsStore, serialService, deviceLister: options.deviceLister })`.
   - Update header and `createAgyServer` JSDoc counts from `28`/`6` to `29`/`7`.

### 2.5 Node Tests (`tests/agy/*.test.ts`)
1. Update tool count assertions (`28`/`6` -> `29`/`7`, `30` -> `31` with `PIO_AGY_ENABLE_ADVANCED_TOOLS=true`) and expected app-only tool lists in:
   - `tests/agy/mvp-tools.test.ts`
   - `tests/agy/hardening.test.ts`
   - `tests/agy/server-protocol.test.ts`
   - `tests/agy/app-only-mvp.test.ts`
2. In `tests/agy/hardening.test.ts` (around line 363 `pio_build` stress test), remove `{ recordCommand: false, emitActivity: false }` (and verify `pio_build` cannot suppress recording if desired).
3. In `tests/agy/server-core.test.ts`:
   - Add tests verifying non-allowlisted tools (`pio_build`, `pio_flash`, `pio_clean`, `pio_serial_monitor`, `pio_serial_write`, `pio_task_control`, `pio_devices`) STILL write `command_history.json`, emit `portalEvents`, and preserve `mcpContext.getStore()?.activityId` even if `{ recordCommand: false, emitActivity: false }` is passed.
   - Add tests verifying allowlisted `pio_app_poll_delta` / `pio_app_snapshot` / `pio_app_serial_poll` with `{ recordCommand: false, emitActivity: false }` run with `mcpContext.getStore() === undefined` and write zero `command_history.json` entries, plus `APP_ONLY_SILENT_TOOLS` / `isSilentDispatchAllowed` assertions.
   - Add test verifying `EventTracker.markUiPollActive()` called inside `mcpContext.run({ activityId: "leaked-id", targetProjectDir }, ...)` invokes `deviceLister` with `mcpContext.getStore() === undefined` on ticks and leaves `revision` unchanged when devices are unchanged.
4. In `tests/agy/app-only-mvp.test.ts`:
   - Add tests covering `pio_app_serial_poll` (`status` and `read`, `visibility: ["app"]`, `readOnlyHint: true`, zero `command_history.json` writes, unchanged `revision`).
5. In `tests/agy/pr03-serial-diag-tools.test.ts`:
   - Update/verify assertions so model-facing `pio_serial_monitor({ action: "status" })` (and `{}`) and `pio_serial_monitor({ action: "read" })` ARE recorded in `command_history.json` and emit activity/revision updates while returning the expected `structuredContent`.

## 3. Verification & Acceptance
- Run `npm run agy:build && npx tsc --noEmit && npx eslint "src/agy/dispatch.ts" "src/agy/state/event-tracker.ts" "src/agy/tools/serial.ts" "src/agy/tools/app-only.ts" "src/agy/index.ts" && npx vitest run tests/agy`.
- Verify zero stray edits outside `allowed_files` and stamp receipt via `~/.local/bin/pa wo verify WO-11.1 --command 'npm run agy:build && npx tsc --noEmit && npx eslint "src/agy/dispatch.ts" "src/agy/state/event-tracker.ts" "src/agy/tools/serial.ts" "src/agy/tools/app-only.ts" "src/agy/index.ts" && npx vitest run tests/agy'`.

## Completion Report
_No completion report recorded._
