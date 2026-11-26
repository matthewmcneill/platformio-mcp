---
schema_version: 1
wo_id: WO-03.5
pr_id: PR-03
title: Audit Round 1 fixes for serial dispatch flags, activeSession cloning, spool
  preflight, and workbench fallback
complexity: standard
status: COMPLETED
allowed_files:
- src/agy/tools/serial.ts
- src/agy/state/serial-service.ts
- src/agy/tools/workbench.ts
- tests/agy/pr03-serial-diag-tools.test.ts
- tests/agy/mvp-tools.test.ts
forbidden_files:
- src/core/**
- src/tools/**
- src/utils/**
- src/boards/**
- src/api/**
- src/index.ts
- web/**
- plugins/**
- apps/**
- package.json
- vitest.config.ts
required_skills:
- house-style-docs
- mcp-app-development
- embedded-systems
verification_command: npm run agy:build && npx tsc --noEmit && npx eslint "src/agy/**/*.ts"
  && npm run agy:test
max_attempts: 5
max_structural_failures: 2
spec_hash: 13aa70511d0790bc949e2f01f2d0040b83cbce9e4ff0f03d575d32a35ccef578
completion:
  status: COMPLETED
  attempt_num: 1
  receipt_id: rcpt_b7c277eae29a
  commit_sha: 1e2a8b0f4612b480e96c150a6e7190d29bf3117f
  files_modified:
  - src/agy/state/serial-service.ts
  - src/agy/tools/serial.ts
  - src/agy/tools/workbench.ts
  - tests/agy/mvp-tools.test.ts
  - tests/agy/pr03-serial-diag-tools.test.ts
  verification_summary: 'npm run agy:build && npx tsc --noEmit && npx eslint "src/agy/**/*.ts"
    && npm run agy:test: Duration  1.15s (transform 573ms, setup 0ms, import 1.36s,
    tests 1.37s, environment 1.16s)'
  out_of_scope_findings: []
  escalation_request: null
  decisions_made: []
  dead_ends: []
---

# WO-03.5 — Audit Round 1 Remediation Fixes

## 1. Objective & Scope
Resolve all 2 blocking and 3 non-blocking findings identified in `.agents/plugins/principal-architect-workspace/pr-03-agy-full-tools-serial/AUDIT-round-1.md`:
1. **`BLOCKING-1` (`src/agy/tools/serial.ts`)**: Pass `{ recordCommand: false, emitActivity: false }` to `dispatchAgyTool` when `pio_serial_monitor` executes `action === "status"` or `action === "read"`.
2. **`BLOCKING-2` (`src/agy/tools/serial.ts`)**: Deep-clone `activeSession` (and `sessions` elements) in `pio_serial_monitor` `action === "status"` (and ensure no shared object references exist in any `pio_serial_monitor` / `pio_serial_write` `structuredContent` payload) so `redactUnknownSecrets` never replaces `activeSession` with `"[Circular]"`.
3. **`NON-BLOCKING-1` (`src/agy/state/serial-service.ts`)**: Pre-validate the spool directory (`resolveSafeSpoolLogPath`) BEFORE calling `this.service.startWithDiscovery(...)` in `AgySerialService.startSession`, and wrap post-start spool file creation/sync in `try/catch` that stops the started underlying session before rethrowing if post-start setup fails.
4. **`NON-BLOCKING-2` (`src/agy/tools/workbench.ts`)**: Normalize empty string `prefs.activeWorkspace` (`prefs.activeWorkspace?.trim() ? prefs.activeWorkspace : undefined`) before `??` fallback in `pio_workbench`.
5. **`NON-BLOCKING-3` (`tests/agy/pr03-serial-diag-tools.test.ts`, `tests/agy/mvp-tools.test.ts`)**: Add strictly Node-only unit test assertions covering all fixes above.

## 2. Technical Specification

### 2.1 Skills & Code Quality Rules
- Read `/Users/mcneillm/Documents/Projects/platformio-mcp/.agents/skills/house-style-docs/SKILL.md`, `/Users/mcneillm/.gemini/antigravity/builtin/skills/mcp-app-development/SKILL.md`, and `/Users/mcneillm/Documents/Projects/platformio-mcp/.agents/skills/embedded-systems/SKILL.md` before coding.
- Keep `tests/agy/*.test.ts` strictly Node-only (`B5`). Zero changes outside `allowed_files`. Zero `src/adapters/*` imports.

### 2.2 Fix `BLOCKING-1` & `BLOCKING-2` in `src/agy/tools/serial.ts`
1. In `pio_serial_monitor` (`dispatchAgyTool` options object around lines 663–678):
   - Keep default command/activity recording for mutating actions (`"start"`, `"stop"`, `"capture"`) and `pio_serial_write`.
   - Pass `{ recordCommand: false, emitActivity: false }` whenever `action === "status" || action === "read"` so UI polling and status reads never write to `command_history.json` or increment `EventTracker.revision`.
2. In `pio_serial_monitor` `action === "status"` (lines 361–384) and across all other `buildAgyToolResult` calls in `src/agy/tools/serial.ts`:
   - Clone `sessions` (`sessions.map((s) => structuredClone(s))`) and `activeSession` (`activeSession ? structuredClone(activeSession) : null`) so `structuredContent.sessions` and `structuredContent.activeSession` do not share object references (`redactUnknownSecrets` marks shared sibling object references as `"[Circular]"`).
   - Verify no other action (`"start"`, `"read"`, `"stop"`, `"capture"`, or `pio_serial_write`) places two references to the same object inside `structuredContent`.

### 2.3 Fix `NON-BLOCKING-1` in `src/agy/state/serial-service.ts`
- In `AgySerialService.startSession` (around lines 290–335):
  1. Call `validateNonRootDirectory(request.projectDir)` AND pre-validate the spool directory (`resolveSafeSpoolLogPath(validatedDir, "preflight")` or validate `<validatedDir>/.pio-mcp-workspace/logs/serial` symlink containment) BEFORE invoking `this.service.startWithDiscovery(...)`.
  2. Wrap everything after `this.service.startWithDiscovery(...)` (resolving the real session spool log path, creating the parent dir/spool file, and running initial `syncSpoolLog` / registering internal state) in `try { ... } catch (err) { await this.runAsAgent(() => this.service.sessions.stop(this.owner, info.sessionId)).catch(() => {}); throw err; }` so no started serial session or port lease can ever leak on post-start error.

### 2.4 Fix `NON-BLOCKING-2` in `src/agy/tools/workbench.ts`
- In `pio_workbench` (around lines 140–145):
  - Normalize `const savedWorkspace = prefs.activeWorkspace?.trim() ? prefs.activeWorkspace : undefined;` and use `ctx.projectDir ?? savedWorkspace ?? deps.tracker.getLastWorkspaceDir() ?? workspaces[0]` so removing the last workspace (`activeWorkspace: ""`) cleanly falls back instead of stopping at `""`.

### 2.5 Fix `NON-BLOCKING-3` — Regression Tests (`tests/agy/pr03-serial-diag-tools.test.ts`, `tests/agy/mvp-tools.test.ts`)
1. In `tests/agy/pr03-serial-diag-tools.test.ts`:
   - Verify `pio_serial_monitor({ action: "status" })` while a session is open returns `structuredContent.activeSession` as an object equal to `structuredContent.sessions[0]` (`typeof activeSession === "object"`, `activeSession.sessionId === ...`, explicitly asserting `activeSession !== "[Circular]"`).
   - Verify `pio_serial_monitor({ action: "status" })` and `pio_serial_monitor({ action: "read", ... })` do NOT invoke `registerCommand` / mutate `command_history.json` and do NOT bump `EventTracker.getRevision()`, whereas `action: "start"`, `action: "stop"`, and `pio_serial_write` DO increment revision / record command history.
   - Verify `AgySerialService.startSession` when `<projectDir>/.pio-mcp-workspace/logs/serial` is a symlink escaping outside `projectDir` rejects AND leaves `await serialService.listSessions()` empty (`length === 0`) and underlying `sessions.stop` (if `startWithDiscovery` ran) or zero leaked sessions.
2. In `tests/agy/mvp-tools.test.ts`:
   - Add a test case verifying `pio_workbench({})` falls back cleanly to `tracker.getLastWorkspaceDir()` or `workspaces[0]` when `prefs.activeWorkspace` is `""`.

## 3. Acceptance Criteria
1. All 5 findings (`BLOCKING-1`, `BLOCKING-2`, `NON-BLOCKING-1`, `NON-BLOCKING-2`, `NON-BLOCKING-3`) from `AUDIT-round-1.md` are fixed and covered by passing unit tests.
2. `npm run agy:build && npx tsc --noEmit && npx eslint "src/agy/**/*.ts" && npm run agy:test` passes with zero warnings/errors and all bundles stay within ceilings.
3. Only `allowed_files` modified; clean commit stamped via `~/.local/bin/pa wo verify WO-03.5`.

## Completion Report
_(Populated by Engineer via `pa wo verify WO-03.5`)_
