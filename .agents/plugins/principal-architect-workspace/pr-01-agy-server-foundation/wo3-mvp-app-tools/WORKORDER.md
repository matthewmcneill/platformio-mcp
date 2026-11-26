---
schema_version: 1
wo_id: WO-01.3
pr_id: PR-01
title: 4 MVP app-only tools (visibility app) & registration
complexity: standard
status: COMPLETED
allowed_files:
- src/agy/tools/app-only.ts
- src/agy/index.ts
- tests/agy/app-only-mvp.test.ts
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
- src/agy/tools/workbench.ts
- src/agy/tools/project.ts
- src/agy/tools/devices.ts
- src/agy/tools/build.ts
- src/agy/tools/flash.ts
- src/agy/tools/diagnostics.ts
- web/**
- plugins/**
- package.json
- docs/**
required_skills:
- house-style-docs
- mcp-app-development
verification_command: npx tsc --noEmit && npx eslint "src/agy/**/*.ts" "src/core/action-dispatcher.ts"
  "src/core/policy/bypass.ts" "src/core/policy/load-policy.ts" "src/core/policy/revision-guard.ts"
  && npx vitest run tests/agy/policy-bypass.test.ts tests/agy/server-core.test.ts
  tests/agy/mvp-tools.test.ts tests/agy/app-only-mvp.test.ts
max_attempts: 5
max_structural_failures: 2
spec_hash: ff329aafeb82fb972fe872f113a1f3eb80a15de474e04a92fb65145777eda921
completion:
  status: COMPLETED
  attempt_num: 1
  receipt_id: rcpt_d11186ec689b
  commit_sha: 5bd6792f076f3e94d171c71ea2e19bd49e1b10bd
  files_modified:
  - src/agy/index.ts
  - src/agy/tools/app-only.ts
  - tests/agy/app-only-mvp.test.ts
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

# WO-01.3 — 4 MVP App-Only Tools (`visibility: ["app"]`) & Registration

## 1. Objective & Scope
Implement the 4 MVP UI-plumbing tools with `_meta.ui.visibility: ["app"]` in `src/agy/tools/app-only.ts`, register them in `src/agy/index.ts` (bringing raw `tools/list` to 14 tools: 10 model + 4 app-only), and test them in `tests/agy/app-only-mvp.test.ts`.

## 2. Technical Specification

### 2.1 App-Only Registration & Isolation Rules
- Read `.agents/skills/house-style-docs/SKILL.md` and `/Users/mcneillm/.gemini/antigravity/builtin/skills/mcp-app-development/SKILL.md` before coding.
- Register every app-only tool using `registerAppTool` (`@modelcontextprotocol/ext-apps/server`) with:
  - `_meta: { ui: { visibility: ["app"] } }` (hidden from LLM, callable via `app.callServerTool()`, present in raw MCP `tools/list`).
  - `annotations: { readOnlyHint: true, destructiveHint: false, ... }` for read/poll tools and `{ readOnlyHint: false, destructiveHint: false, idempotentHint: true }` for `pio_app_save_prefs`.
- Polling/read app tools MUST invoke `dispatchAgyTool(..., { recordCommand: false, emitActivity: false })` so UI polling never pollutes `command_history.json` or creates infinite `EventTracker` revision loops.
- Never import `src/core/dashboard.ts`, `src/api/server.ts`, `src/index.ts`, or `src/adapters/*`.

### 2.2 Tool Specifications (`src/agy/tools/app-only.ts`)
Export `registerMvpAppTools(server: McpServer, deps: { tracker: EventTracker; prefsStore: PrefsStore })`:

1. **`pio_app_snapshot`**:
   - Input Schema: `{ projectDir: z.string().optional() }`
   - Calls `deps.tracker.markUiPollActive()`.
   - Resolves `activeProjectDir` (explicit `projectDir` -> `prefs.activeWorkspace` -> `portalEvents.getLastKnownWorkspace()` -> first entry of `getWorkspaces()`).
   - Returns bounded snapshot (`< 256 KB`) containing `{ activeProjectDir, workspaces, devices, commands, spoolers, lockState, prefs, revision, projectContext? }` (using `tracker.getDevicesSnapshot()` or refreshing once safely, `getCommandHistory(activeProjectDir)`, `getSpoolerStates()`, `hardwareLockManager.getLockStatus()`, `getWorkspaces()`, and lightweight `getProjectContext` without duplicate `pio device list` blocking if projectDir is missing).
2. **`pio_app_poll_delta`**:
   - Input Schema: `{ projectDir: z.string().optional(), sinceRevision: z.number().int().min(0), activeTaskId: z.string().optional(), logCursor: z.number().int().min(0).optional(), serialCursors: z.record(z.string(), z.number().int().min(0)).optional() }`
   - Calls `deps.tracker.markUiPollActive()`.
   - Queries `deps.tracker.getDeltaSince(sinceRevision, { activeTaskId, logCursor, serialCursors })`:
     - When nothing changed and no new buffered log lines exist, returns `{ unchanged: true, revision }` (`< 2 KB`).
     - Otherwise returns `{ unchanged: false, revision, dirty, commands?, devices?, spoolers?, lockState?, workspaces?, buildLogDelta?, nextLogCursor? }` strictly `< 128 KB`.
3. **`pio_app_read_log_tail`**:
   - Input Schema: `{ taskId: z.string().optional(), commandId: z.string().optional(), projectDir: z.string().optional(), logPath: z.string().optional(), maxBytes: z.number().int().min(128).max(131072).optional() }`
   - Enforces `<= 128 KB` (`131072` bytes) tail cap (`Math.min(maxBytes ?? 65536, 128 * 1024)`).
   - Resolves the log path safely:
     - If `taskId` / `commandId` is passed, looks up recorded `logPaths` from `getCommandHistory(projectDir)` or `findCommandAcrossWorkspaces(...)` (or falls back to `tracker.getTaskLogLines(taskId)` in-memory buffer).
     - If `logPath` is passed explicitly, validates via `fs.realpathSync` / `path.resolve` that the target file resides strictly inside `<validatedProjectDir>/.pio-mcp-workspace/` or `<SERVER_DATA_DIR>/` (rejects any path outside those directories with `PlatformIOError(..., "INVALID_LOG_PATH")`).
   - Reads the bounded tail, strips/redacts secrets via `redactSecretsInText`, and returns `{ logPath, text, bytesReturned, truncated }`.
4. **`pio_app_save_prefs`**:
   - Input Schema: `{ activeWorkspace: z.string().optional(), autoTrack: z.boolean().optional(), sourceFilter: z.string().optional(), openTabs: z.array(z.object({ id: z.string(), title: z.string(), type: z.string().optional() })).max(50).optional(), serialFilters: z.record(z.string(), z.string()).optional() }`
   - Validates `activeWorkspace` via `validateProjectPath` if provided.
   - Persists atomically via `deps.prefsStore.save(args)` to `--plugin-data/ui-prefs.json` and returns `{ saved: true, updatedAt, prefs }` (`< 4 KB`).

### 2.3 Registration & Unit Tests (`tests/agy/app-only-mvp.test.ts`, `tests/agy/mvp-tools.test.ts`)
- Update `src/agy/index.ts` to call `registerMvpAppTools(server, { tracker, prefsStore })`.
- Update `tests/agy/mvp-tools.test.ts` so its model-tool listing assertion filters out `visibility: ["app"]` tools (since `createAgyServer()` now exposes 14 total tools: 10 model + 4 app-only).
- Add Node-only tests in `tests/agy/app-only-mvp.test.ts` verifying:
  - Raw `tools/list` contains all 14 tools (10 model + 4 app-only) and every `pio_app_*` tool has `_meta.ui.visibility` equal to `["app"]`.
  - `pio_app_snapshot` and `pio_app_poll_delta` do not increment revision/command-history when polling idle state (`unchanged: true`).
  - `pio_app_read_log_tail` enforces the `128 KB` ceiling, redacts secrets, and rejects out-of-workspace path traversal (e.g. `/etc/passwd`).
  - `pio_app_save_prefs` persists and reloads prefs atomically in `--plugin-data`.

## 3. Verification & Acceptance
- Must pass `verification_command` cleanly with zero TypeScript errors, zero ESLint errors, and all tests passing.
- Run `~/.local/bin/pa wo verify WO-01.3` on completion.

## Completion Report
_Pending execution._
