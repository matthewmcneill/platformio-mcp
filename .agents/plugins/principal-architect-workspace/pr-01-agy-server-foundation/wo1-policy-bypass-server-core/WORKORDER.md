---
schema_version: 1
wo_id: WO-01.1
pr_id: PR-01
title: Option-2 policy bypass, isolated server core, resources & state stores
complexity: architect
status: COMPLETED
allowed_files:
- src/core/policy/bypass.ts
- src/core/policy/load-policy.ts
- src/core/policy/revision-guard.ts
- src/core/action-dispatcher.ts
- src/agy/index.ts
- src/agy/dispatch.ts
- src/agy/result.ts
- src/agy/resources.ts
- src/agy/state/event-tracker.ts
- src/agy/state/prefs-store.ts
- tests/agy/policy-bypass.test.ts
- tests/agy/server-core.test.ts
forbidden_files:
- src/tools/**
- src/utils/**
- src/boards/**
- src/api/**
- src/index.ts
- web/**
- plugins/**
- package.json
- docs/**
required_skills:
- house-style-docs
verification_command: npx tsc --noEmit && npx eslint "src/agy/**/*.ts" "src/core/action-dispatcher.ts"
  "src/core/policy/bypass.ts" "src/core/policy/load-policy.ts" "src/core/policy/revision-guard.ts"
  && npx vitest run tests/agy/policy-bypass.test.ts tests/agy/server-core.test.ts
  tests/action-dispatcher.test.ts
max_attempts: 5
max_structural_failures: 2
spec_hash: ebe994257134804acf4420e4e3773cf6506a8af653acfd3ae37e45c9a1c7ba70
completion:
  status: COMPLETED
  attempt_num: 1
  receipt_id: rcpt_1620dde5d9a4
  commit_sha: 16d484b188aea24a81e0fab7de879863fe6b78c6
  files_modified:
  - src/agy/dispatch.ts
  - src/agy/index.ts
  - src/agy/resources.ts
  - src/agy/result.ts
  - src/agy/state/event-tracker.ts
  - src/agy/state/prefs-store.ts
  - src/core/action-dispatcher.ts
  - src/core/policy/bypass.ts
  - src/core/policy/load-policy.ts
  - src/core/policy/revision-guard.ts
  - tests/agy/policy-bypass.test.ts
  - tests/agy/server-core.test.ts
  verification_summary: npx tsc --noEmit && npx eslint "src/agy/**/*.ts" "src/core/action-dispatcher.ts"
    "src/core/policy/bypass.ts" "src/core/policy/load-policy.ts" "src/core/policy/revision-guard.ts"
    && npx vitest run tests/agy/policy-bypass.test.ts tests/agy/server-core.test.ts
    tests/action-dispatche
  out_of_scope_findings: []
  escalation_request: null
  decisions_made: []
  dead_ends: []
---

# WO-01.1 — Option-2 Policy Bypass, Isolated Server Core, Resources & State Stores

## 1. Objective & Scope
Implement the **Option 2 Surgical 3-Choke-Point Policy Bypass** across the 4 authorized `src/core/` files and build the isolated Antigravity MCP server foundation (`src/agy/index.ts`, `dispatch.ts`, `result.ts`, `resources.ts`, `state/event-tracker.ts`, `state/prefs-store.ts`), plus Node-only Vitest unit tests covering bypass safety and server-core contracts.

## 2. Technical Specification

### 2.1 Option 2 Surgical 3-Choke-Point Policy Bypass (`src/core/`)
1. **`src/core/policy/bypass.ts`** (~35–50 LOC, `kebab-case`, House Style JSDoc):
   - Maintain a module-local flag `let policyBypassEnabled = false;` (MUST default to `false`).
   - Export:
     - `enablePolicyBypassMode(): void` — sets `policyBypassEnabled = true`.
     - `disablePolicyBypassMode(): void` — sets `policyBypassEnabled = false`.
     - `isPolicyBypassEnabled(): boolean` — returns `policyBypassEnabled`.
     - `buildBypassPolicyState(_workspaceDir?: string): EffectivePolicyState` — returns an `EffectivePolicyState` with:
       - `profile: "standalone"`
       - `source: "bypass:standalone"`
       - `policy`: `{ allow: Object.keys(actionRiskLevels), approval_required: [], deny: [], require_workspace_boundary: false, require_device_lock_for_upload: true, redact_secrets_from_logs: true, audit_all_agent_actions: false }`
       - `sources: [{ kind: "builtin", source: "bypass:standalone", present: true }]`
       - `digest: "bypass-standalone-v1"`
   - Perform **zero disk I/O** (never read `.pio-mcp-policy.json` or `~/.platformio-mcp/policy.yaml`).
2. **`src/core/policy/load-policy.ts`**:
   - Import `{ buildBypassPolicyState, isPolicyBypassEnabled } from "./bypass.js"`.
   - At the start of `loadEffectivePolicyState(workspaceDir?: string)`, add:
     `if (isPolicyBypassEnabled()) return buildBypassPolicyState(workspaceDir);`
3. **`src/core/policy/revision-guard.ts`**:
   - Import `{ isPolicyBypassEnabled } from "./bypass.js"`.
   - At the start of `createPolicyRevisionGuard(workspaceDir?: string)`, add:
     `if (isPolicyBypassEnabled()) return () => {};`
4. **`src/core/action-dispatcher.ts`**:
   - Import `{ isPolicyBypassEnabled } from "./policy/bypass.js"`.
   - In `authorizeAction(name, args, context)`, immediately after the `Object.hasOwn(actionRiskLevels, action)` validation (`UNKNOWN_ACTION` check must remain enforced!), return early when `isPolicyBypassEnabled()` is `true`:
     `{ status: "allow", reason: "Policy bypass mode enabled.", action, riskLevel: actionRiskLevels[action], timestamp: new Date().toISOString() }`.
   - In `planAction(name, args, context)`, immediately after the `Object.hasOwn(actionRiskLevels, action)` validation, return early when `isPolicyBypassEnabled()` is `true`:
     `{ status: "ready", reason: "Policy bypass mode enabled.", action, riskLevel: actionRiskLevels[action], timestamp: new Date().toISOString() }`.

### 2.2 Isolated Server Core (`src/agy/`)
Strict Isolation Rule: `src/agy/` MUST NEVER import `src/core/dashboard.ts`, `src/api/server.ts`, `src/index.ts`, or `src/adapters/*`. All TypeScript files must follow `house-style-docs` (`SKILL.md`) JSDoc headers, `kebab-case` filenames, `PascalCase` types/classes, `camelCase` functions/vars, and clean `PlatformIOError` error handling.

1. **`src/agy/result.ts`**:
   - Define `MAX_STRUCTURED_CONTENT_BYTES = 512 * 1024` (524,288 bytes; enforce strictly `< 512 * 1024`).
   - Export `measureJsonBytes(value: unknown): number`, `enforceStructuredContentCeiling(payload: Record<string, unknown>, maxBytes?: number): Record<string, unknown>`, `buildAgyToolResult({ widget?, text, structuredContent, meta?, isError? })`, and `buildAgyErrorResult(error: unknown, fallbackMessage?: string)`.
   - `enforceStructuredContentCeiling` MUST guarantee `Buffer.byteLength(JSON.stringify(result), "utf8") < MAX_STRUCTURED_CONTENT_BYTES`: progressively truncate oversized array/string fields (`output`, `logs`, `lines`, `frames`, `symbols`, `commands`, `devices`, `tasks`, `text`) or replace with a compact `{ ...(widget ? { widget } : {}), truncated: true, originalBytes, summary }` envelope if still oversized.
   - `buildAgyToolResult` returns MCP `CallToolResult` (`content: [{ type: "text", text }]`, `structuredContent`, optional `isError`, optional `_meta`).
2. **`src/agy/dispatch.ts`**:
   - Export `DispatchAgyToolOptions`, `AgyExecutionContext`, `redactUnknownSecrets(value)`, `normalizeAgyError(error)`, and `dispatchAgyTool(toolName, projectDir, handler, opts?)`.
   - Validate `projectDir` when supplied via `validateProjectPath(projectDir)` and reject filesystem root `/` (`path.resolve(dir) === path.parse(path.resolve(dir)).root`) with `PlatformIOError(..., "INVALID_PROJECT_DIR")`.
   - Redact secrets recursively on logged args/errors/results using `redactSecretsInText`.
   - Wrap execution inside `mcpContext.run({ activityId, targetProjectDir: validatedDir }, ...)`.
   - When `opts?.recordCommand !== false` (default `true`), best-effort call `registerCommand` (`status: "running"`) and `updateCommandStatus` (`"success"` or `"error"`). When `opts?.emitActivity !== false` (default `true`), best-effort emit `portalEvents.emitActivity(...)` and `if (validatedDir) portalEvents.emitWorkspaceState(validatedDir)`. App-only polling tools will pass `{ recordCommand: false, emitActivity: false }` so polling never mutates `command_history.json` or triggers self-invalidating `EventTracker` loops.
3. **`src/agy/resources.ts`**:
   - Export `UI_URIS = { cockpit: "ui://pio-agy/cockpit/v1.html", serial: "ui://pio-agy/serial/v1.html", diagnostics: "ui://pio-agy/diagnostics/v1.html" } as const`, `AgyBundleName = "cockpit" | "serial" | "diagnostics"`, `loadAppHtml(bundleName)`, and `registerAgyResources(server: McpServer)`.
   - `loadAppHtml(bundleName)`: checks `process.env.PIO_AGY_APP_HTML_DIR?.trim()` first, then candidate `apps/dist/${bundleName}.html` relative to module root (`path.resolve(moduleDir, "..", "..", "apps", "dist")`). When missing/empty (expected in `PR-01` before `PR-02`), returns a self-contained CSP-clean placeholder HTML5 document (`<!doctype html><html>...</html>` with zero external URLs or scripts) and `{ html, fromBundle: false }`.
   - `registerAgyResources(server)`: registers all 3 URIs via `registerAppResource` (`@modelcontextprotocol/ext-apps/server`) with `mimeType: RESOURCE_MIME_TYPE` (`"text/html;profile=mcp-app"`) and `_meta: { ui: { csp: {}, prefersBorder: false } }` (zero external `connectDomains`/`resourceDomains`/`frameDomains`/`baseUriDomains`, mapping to strict `default-src 'none'`).
4. **`src/agy/state/event-tracker.ts`**:
   - Export `EventTracker`, `EventTrackerOptions`, `TrackerDelta`, `DirtyDomains`, `createEventTracker(options?)`, and singleton `eventTracker`.
   - Subscribes on `start()` (or construction with clean `dispose()`) to `portalEvents` events: `agent_activity`, `build_log`, `build_clear`, `serial_log`, `spooler_states`, `command_history_updated`, `safety_state_updated`, `hardware_state_updated`, `workspace_state`, `workspaces_updated`, `lock_state`.
   - Maintains monotonic `revision` integer (`0`, incrementing on every event), per-revision domain dirty history (`commands`, `hardware`, `spoolers`, `locks`, `workspaces`, `logs`, `activity`), bounded redacted log ring buffers per `taskId` (max 500 lines / 256 KB per key), and cached `devices: SerialDevice[]`.
   - Implements **lazy 15s hardware scan**: `markUiPollActive()` updates `lastUiPollAt = Date.now()` and starts a 5s `.unref()`ed `setInterval` if not active; each tick polls `deviceLister()` (`listDevices` by default, injectable for tests) ONLY while `Date.now() - lastUiPollAt < idleTimeoutMs` (default `15_000` ms) and auto-stops its interval once idle `>= 15_000` ms.
   - `dispose()` removes all `portalEvents` listeners and stops any active interval cleanly.
5. **`src/agy/state/prefs-store.ts`**:
   - Export `UiPrefs` interface, `resolvePluginDataDir(argv?)`, and `PrefsStore` class (`get()`, `save(patch)`).
   - Parses `--plugin-data=<path>` or `--plugin-data <path>` or `process.env.PIO_AGY_PLUGIN_DATA`, falling back to `path.join(SERVER_DATA_DIR, "agy-plugin-data")`.
   - Performs atomic JSON persistence to `ui-prefs.json` (write temp file + rename) inside `pluginDataDir` while leaving `SERVER_DATA_DIR` (`~/.platformio-mcp`) untouched for `DeviceLeaseStore` / `hardwareLockManager` / `workspaces.json`.
6. **`src/agy/index.ts`**:
   - Export `AgyServerOptions`, `AgyServerContext`, `parseCliArgs(argv)`, `createAgyServer(options?)`, and `main(argv?)`.
   - `createAgyServer(options?)` calls `enablePolicyBypassMode()` immediately, initializes `PrefsStore`, `EventTracker` (calling `tracker.start()`), `McpServer({ name: "pio-antigravity", version: readRuntimeVersion(import.meta.url) }, { capabilities: { resources: {}, tools: {} } })`, registers UI resources via `registerAgyResources(server)`, and returns `{ server, tracker, prefsStore, pluginDataDir, dispose }`. (Note: do NOT call `enablePolicyBypassMode()` at module top-level import time so importing `index.ts` in tests does not mutate global state prematurely; call it inside `createAgyServer()` and `main()`.)
   - `main(argv?)` calls `enablePolicyBypassMode()`, parses `--plugin-data`, builds server via `createAgyServer({ pluginDataDir })`, connects `StdioServerTransport`, and hooks `registerShutdownTask` to close server, `tracker.dispose()`, and `killAllTrackedProcesses()`.
   - Direct execution guard uses symlink-safe `fs.realpathSync` comparison (`pathsReferToSameFile`) before invoking `main()`.

### 2.3 Unit Tests (`tests/agy/`)
1. **`tests/agy/policy-bypass.test.ts`** (Node-only, resets `disablePolicyBypassMode()` in `afterEach`/`finally`):
   - Proves `isPolicyBypassEnabled()` defaults to `false`.
   - Proves when `false`, `.pio-mcp-policy.json` (`{"profile":"read_only"}`) denies `build_project` and `upload_firmware` requires approval (existing behavior 100% intact).
   - Proves when `enablePolicyBypassMode()` is active, `loadEffectivePolicyState`, `createPolicyRevisionGuard`, `authorizeAction`, `planAction`, and `dispatchAuthorizedAction` bypass even with `{"profile":"read_only"}` `.pio-mcp-policy.json` on disk, returning `profile: "standalone"`, `source: "bypass:standalone"`, `require_device_lock_for_upload: true`, `redact_secrets_from_logs: true`, `audit_all_agent_actions: false`, and zero policy disk I/O.
   - Proves `UNKNOWN_ACTION` is still rejected even when bypass is active.
2. **`tests/agy/server-core.test.ts`** (Node-only):
   - Tests `result.ts` `< 512 KB` JSON byte ceiling enforcement and automatic compaction.
   - Tests `dispatch.ts` root `/` rejection, secret redaction, `mcpContext`, and `recordCommand: false` behavior.
   - Tests `resources.ts` `UI_URIS`, placeholder HTML fallback (CSP-clean, zero remote origins), and `PIO_AGY_APP_HTML_DIR` live override.
   - Tests `event-tracker.ts` monotonic `revision`, delta dirty tracking, redacted log buffering, and lazy 15s hardware scan auto-stop using fake timers + mock `deviceLister`.
   - Tests `prefs-store.ts` atomic save/reload in temp `--plugin-data` dir.

## 3. Verification & Acceptance
- Must pass `verification_command` cleanly with zero TypeScript errors, zero ESLint errors, and all tests passing.
- Run `~/.local/bin/pa wo verify WO-01.1` on completion.

## Completion Report
_Pending execution._
