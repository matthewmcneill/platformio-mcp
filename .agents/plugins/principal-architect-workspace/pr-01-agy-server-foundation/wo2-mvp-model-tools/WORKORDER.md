---
schema_version: 1
wo_id: WO-01.2
pr_id: PR-01
title: 10 MVP model-facing tools & registration in src/agy/index.ts
complexity: standard
status: COMPLETED
allowed_files:
- src/agy/tools/workbench.ts
- src/agy/tools/project.ts
- src/agy/tools/devices.ts
- src/agy/tools/build.ts
- src/agy/tools/flash.ts
- src/agy/tools/diagnostics.ts
- src/agy/index.ts
- tests/agy/mvp-tools.test.ts
forbidden_files:
- src/core/**
- src/tools/**
- src/utils/**
- src/boards/**
- src/api/**
- src/index.ts
- src/agy/dispatch.ts
- src/agy/result.ts
- src/agy/resources.ts
- src/agy/state/**
- web/**
- plugins/**
- package.json
- docs/**
required_skills:
- house-style-docs
verification_command: npx tsc --noEmit && npx eslint "src/agy/**/*.ts" "src/core/action-dispatcher.ts"
  "src/core/policy/bypass.ts" "src/core/policy/load-policy.ts" "src/core/policy/revision-guard.ts"
  && npx vitest run tests/agy/policy-bypass.test.ts tests/agy/server-core.test.ts
  tests/agy/mvp-tools.test.ts
max_attempts: 5
max_structural_failures: 2
spec_hash: 036d93f58cc895dd6608110d7dff1f17935025c4de26a4868fd7d46dabeaea96
completion:
  status: COMPLETED
  attempt_num: 1
  receipt_id: rcpt_6f91e452d75d
  commit_sha: 311d9f4f02ae3a9f0864a1c1aa7fc4e803db1866
  files_modified:
  - src/agy/index.ts
  - src/agy/tools/build.ts
  - src/agy/tools/devices.ts
  - src/agy/tools/diagnostics.ts
  - src/agy/tools/flash.ts
  - src/agy/tools/project.ts
  - src/agy/tools/workbench.ts
  - tests/agy/mvp-tools.test.ts
  verification_summary: npx tsc --noEmit && npx eslint "src/agy/**/*.ts" "src/core/action-dispatcher.ts"
    "src/core/policy/bypass.ts" "src/core/policy/load-policy.ts" "src/core/policy/revision-guard.ts"
    && npx vitest run tests/agy/policy-bypass.test.ts tests/agy/server-core.test.ts
    tests/agy/mvp-tools.te
  out_of_scope_findings: []
  escalation_request: null
  decisions_made: []
  dead_ends: []
---

# WO-01.2 — 10 MVP Model-Facing Tools & Server Registration

## 1. Objective & Scope
Implement the 10 MVP model-facing MCP tools in `src/agy/tools/` (`workbench.ts`, `project.ts`, `devices.ts`, `build.ts`, `flash.ts`, `diagnostics.ts`), register them inside `createAgyServer()` in `src/agy/index.ts`, and add comprehensive Node-only Vitest unit tests in `tests/agy/mvp-tools.test.ts`.

## 2. Technical Specification

### 2.1 Strict Architectural Invariants
- Never import `src/core/dashboard.ts`, `src/api/server.ts`, `src/index.ts`, or `src/adapters/*` (use `agentFlashMonitorVerify` from `src/tools/agent.js` rather than `src/tools/flash-verification.js` which imports `adapters/serial-client.js`).
- Never modify `src/agy/dispatch.ts`, `src/agy/result.ts`, `src/agy/resources.ts`, `src/agy/state/**`, or any files under `src/core/`, `src/tools/`, `src/utils/`.
- Model-facing tools MUST omit `_meta.ui.visibility` (so default `[model, app]` applies).
- Every tool must wrap execution in `dispatchAgyTool(...)`, return `buildAgyToolResult(...)` (or `buildAgyErrorResult(...)` on failure) respecting the `< 512 KB` `structuredContent` ceiling, and follow `house-style-docs` (`SKILL.md`).

### 2.2 Tool Specifications (10 Model-Facing Tools)
1. **`pio_workbench`** (`src/agy/tools/workbench.ts`):
   - `_meta`:
     - `ui: { resourceUri: UI_URIS.cockpit }`
     - `"com.google.antigravity/ui": { entrypoints: [{ type: "aux_pane", title: "PIO Workbench" }, { type: "global", title: "PIO Workbench" }] }`
   - Annotations: `{ title: "PIO Workbench", readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }`
   - Input Schema (all optional so `{}` works seamlessly): `{ projectDir: z.string().optional(), focus: z.enum(["tasks", "logs", "devices", "config"]).optional(), taskId: z.string().optional() }`
   - Resolves `activeProjectDir` via: explicit `args.projectDir` -> `prefsStore.get().activeWorkspace` -> `portalEvents.getLastKnownWorkspace()` -> first entry in `await getWorkspaces()`.
   - Returns bounded snapshot (`widget: "cockpit"`, `activeProjectDir`, `workspaces`, `devices`, `commands`, `spoolers`, `lockState`, `focus`, `taskId`, `revision`, `prefs`).
2. **`pio_project_context`** (`src/agy/tools/project.ts`):
   - Annotations: `{ title: "Project Context", readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }`
   - Input Schema: `{ projectDir: z.string().min(1), includeBuildHistory: z.boolean().optional(), includeConfig: z.boolean().optional(), includeSystemInfo: z.boolean().optional(), validate: z.boolean().optional() }`
   - Calls `getProjectContext(projectDir, includeBuildHistory)`, `agentValidateProject(projectDir)` (unless `validate === false`), optional `getProjectConfig(projectDir)` (`includeConfig`), optional `getSystemInfo()` (`includeSystemInfo`), and `getPolicyStatus(projectDir)`.
3. **`pio_devices`** (`src/agy/tools/devices.ts`):
   - Annotations: `{ title: "Connected Serial Devices", readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }`
   - Input Schema: `{ projectDir: z.string().optional(), environment: z.string().optional(), diagnosePort: z.string().optional() }`
   - Calls `listDevices()`, optional `resolveTarget({ projectDir, environment })` when `projectDir` is supplied, `getSpoolerStates()`, `hardwareLockManager.getLockStatus()`, and optional `diagnoseTargetPortFailure(diagnosePort, "port_diagnose", resolvedProjectDir, { actor: "agent" })` when `diagnosePort` is provided.
4. **`pio_build`** (`src/agy/tools/build.ts`):
   - Annotations: `{ title: "Build Project", readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true }`
   - Input Schema: `{ projectDir: z.string().min(1), environment: z.string().optional(), verbose: z.boolean().optional(), background: z.boolean().optional(), jobs: z.number().int().min(1).max(1024).optional(), forceExecution: z.boolean().optional() }`
   - Calls `agentBuildDiagnose(projectDir, environment, verbose, false)` for standard foreground builds; delegates to `buildProject(projectDir, environment, verbose, background, { jobs, forceExecution })` when `background === true` or `jobs !== undefined` or `forceExecution === true`.
5. **`pio_clean`** (`src/agy/tools/build.ts`):
   - Annotations: `{ title: "Clean Build Artifacts", readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false }`
   - Input Schema: `{ projectDir: z.string().min(1), environment: z.string().optional(), full: z.boolean().optional(), background: z.boolean().optional() }`
   - Calls `cleanProject(projectDir, background, { environment, full })`.
6. **`pio_task_status`** (`src/agy/tools/build.ts`):
   - Annotations: `{ title: "Task Status & History", readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }`
   - Input Schema: `{ projectDir: z.string().optional(), taskId: z.string().optional(), limit: z.number().int().min(1).max(100).optional(), status: z.enum(["running", "success", "error", "terminated"]).optional() }`
   - When `taskId` is passed, calls `checkTaskStatusSummaryCore({ taskId, projectDir })`; when `projectDir` is passed without `taskId`, calls `listTaskHistoryCore({ projectDir, limit, status })`; when `{}` is passed, summarizes global + known workspace histories without failing.
7. **`pio_task_control`** (`src/agy/tools/build.ts`):
   - Annotations: `{ title: "Control Tasks & Hardware Locks", readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false }`
   - Input Schema: `{ action: z.enum(["cancel_task", "release_lock", "reset_server"]), projectDir: z.string().optional(), taskId: z.string().optional(), sessionId: z.string().optional() }`
   - Dispatches `cancelTaskCore({ taskId, projectDir })`, `hardwareLockManager.releaseLock(...)`, or `killAllTrackedProcesses(projectDir)` + active lock release.
8. **`pio_flash`** (`src/agy/tools/flash.ts`):
   - Annotations: `{ title: "Flash Firmware / Filesystem / OTA", readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false }`
   - Input Schema: `{ projectDir: z.string().min(1), target: z.enum(["firmware", "filesystem", "ota"]).optional(), environment: z.string().optional(), port: z.string().optional(), host: z.string().optional(), otaPort: z.number().int().min(1).max(65535).optional(), auth: z.string().optional(), fastDirect: z.boolean().optional(), noBuild: z.boolean().optional(), appOnly: z.boolean().optional(), beforeReset: z.enum(["default_reset", "usb_reset", "no_reset", "no_reset_no_sync", "default-reset", "usb-reset", "no-reset", "no-reset-no-sync"]).optional(), bootloopRetryTimeoutMs: z.number().int().min(500).max(120000).optional(), verbose: z.boolean().optional(), background: z.boolean().optional(), startMonitorAfter: z.boolean().optional(), verify: z.object({ expect: z.array(z.string()).optional(), failOn: z.array(z.string()).optional(), timeoutSeconds: z.number().positive().max(600).optional(), stabilityWindowSeconds: z.number().positive().max(120).optional(), autoBuild: z.boolean().optional() }).optional() }`
   - Routes:
     - `target === "ota"` -> requires `host`, calls `executeOtaUpload({ projectDir, host, port: otaPort, environment, auth, filesystem: false, build: !(noBuild === true) }, { actor: "agent" })`.
     - `target === "filesystem"` -> calls `hardwareLockManager.withImplicitLock(() => uploadFilesystem(projectDir, port, environment, verbose, background, startMonitorAfter))`.
     - `verify` supplied (USB firmware) -> calls `agentFlashMonitorVerify({ projectDir, environment, port, expectAll: verify.expect, rejectPatterns: verify.failOn, timeoutSeconds: verify.timeoutSeconds, stabilityWindowSeconds: verify.stabilityWindowSeconds, autoBuild: verify.autoBuild ?? !(noBuild === true) })`.
     - Default USB firmware -> calls `uploadFirmwareCore({ projectDir, port, environment, verbose, background, startMonitorAfter, noBuild, appOnly, beforeReset: beforeReset ?? (fastDirect ? "default-reset" : undefined), bootloopRetryTimeoutMs })`.
9. **`pio_decode_backtrace`** (`src/agy/tools/diagnostics.ts`):
   - `_meta`: `{ ui: { resourceUri: UI_URIS.diagnostics } }`
   - Annotations: `{ title: "Decode Crash Backtrace", readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }`
   - Input Schema: `{ projectDir: z.string().min(1), environment: z.string().min(1).max(50), text: z.string().optional(), coredumpPath: z.string().optional(), includeAllHex: z.boolean().optional(), expectedElfSha256: z.string().regex(/^[a-fA-F0-9]{64}$/).optional() }`
   - Validates either `text` or `coredumpPath` is provided.
   - Calls `decodeBacktrace(...)` for crash text, or resolves `.pio/build/<environment>/firmware.elf` (or `findFirmwareArtifact`) and calls `executeCoredump({ projectDir, dumpPath: coredumpPath, elfPath, analyze: true, expectedElfSha256 }, { actor: "agent" })` for offline coredump paths (zero `POLICY_DENIED` under Option 2 bypass).
   - Sets `widget: "backtrace"` in `structuredContent`.
10. **`pio_size_report`** (`src/agy/tools/diagnostics.ts`):
    - `_meta`: `{ ui: { resourceUri: UI_URIS.diagnostics } }`
    - Annotations: `{ title: "Firmware Size Report", readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }`
    - Input Schema: `{ projectDir: z.string().min(1), environment: z.string().min(1).max(50), top: z.number().int().min(1).max(1000).optional(), filter: z.string().max(4096).optional(), expectedElfSha256: z.string().regex(/^[a-fA-F0-9]{64}$/).optional() }`
    - Calls `firmwareSizeReport({ projectDir, environment, top, filter, expectedElfSha256 }, { actor: "agent" })`.
    - Sets `widget: "size"` in `structuredContent`.

### 2.3 Registration & Tests
- Update `src/agy/index.ts` to register all 10 tools inside `createAgyServer()` (via exported `registerMvpModelTools(server, deps)` functions).
- Add Node-only unit tests in `tests/agy/mvp-tools.test.ts` testing via InMemoryTransport / MCP Client (`@modelcontextprotocol/sdk/inMemory.js` + `Client`) or direct server handlers with mocked tool/core modules:
  - Verify all 10 tools appear in `tools/list` with exact names, correct `readOnlyHint`/`destructiveHint`/`openWorldHint` annotations, zero `visibility: ["app"]`, and `pio_workbench` `_meta.ui` + `com.google.antigravity/ui` entrypoints.
  - Verify `pio_workbench({})` works with zero arguments.
  - Verify `pio_flash` routes USB/direct/filesystem/OTA/verify correctly.
  - Verify `pio_decode_backtrace` handles both crash text and offline coredump paths without `POLICY_DENIED`, and `pio_size_report` sets `widget: "size"`.

## 3. Verification & Acceptance
- Must pass `verification_command` cleanly with zero TypeScript errors, zero ESLint errors, and all tests passing.
- Run `~/.local/bin/pa wo verify WO-01.2` on completion.

## Completion Report
_Pending execution._
