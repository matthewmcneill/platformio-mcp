---
schema_version: 1
wo_id: WO-02.2
pr_id: PR-02
title: PIO Workbench Cockpit MVP with responsive layout, live log tail, device rack
  and prefs
complexity: architect
status: COMPLETED
allowed_files:
- apps/src/cockpit/**
- apps/src/shared/styles.css
- apps/src/__tests__/cockpit.test.tsx
forbidden_files:
- src/**
- web/**
- plugins/**
- tests/**
- package.json
- vitest.config.ts
- apps/src/diagnostics/**
- apps/src/shared/bridge.ts
- apps/src/shared/theme.ts
- apps/src/shared/safe-ansi.tsx
- apps/scripts/**
required_skills:
- mcp-app-development
- house-style-docs
verification_command: npm run agy:build && npx tsc --noEmit && npx eslint "src/agy/**/*.ts"
  && npm run agy:test
max_attempts: 5
max_structural_failures: 2
spec_hash: a8fecf153d376e75514b35addd6125d07eb7fa6db9cdee539f9d24f007d2dea0
completion:
  status: COMPLETED
  attempt_num: 1
  receipt_id: rcpt_b3058e55a788
  commit_sha: 6836620b41c9f44b0960444fdd9eb58dfaa93ac6
  files_modified:
  - apps/src/__tests__/cockpit.test.tsx
  - apps/src/cockpit/CockpitApp.tsx
  - apps/src/cockpit/main.tsx
  - apps/src/cockpit/types.ts
  - apps/src/shared/styles.css
  verification_summary: 'npm run agy:build && npx tsc --noEmit && npx eslint "src/agy/**/*.ts"
    && npm run agy:test: Duration  927ms (transform 217ms, setup 0ms, import 650ms,
    tests 541ms, environment 924ms)'
  out_of_scope_findings: []
  escalation_request: null
  decisions_made: []
  dead_ends: []
---

# WO-02.2 — PIO Workbench Cockpit MVP (`apps/src/cockpit/**`)

## 1. Objective & Scope
Implement the full **PIO Workbench Cockpit MVP** (`ui://pio-agy/cockpit/v1.html` -> `apps/dist/cockpit.html`, strictly `< 1.2 MB` raw & `< 220 KB` gzip) supporting responsive `aux_pane` (`< 720px`) and `global` sidebar (`>= 720px`) layouts, automatic `pio_app_snapshot` hydration, `pio_workbench` `ontoolresult` synchronization, live coalesced `pio_app_poll_delta` task/log updates, `openWorkspaceFile` with automatic `pio_app_read_log_tail` drawer fallback, hardware/lock custody rack, and `pio_app_save_prefs` persistence.

## 2. Technical Specification

### 2.1 Skills, Security & Option-2 Scope Rules
- Read `.agents/skills/house-style-docs/SKILL.md` and `/Users/mcneillm/.gemini/antigravity/builtin/skills/mcp-app-development/SKILL.md` before coding.
- Strictly zero `dangerouslySetInnerHTML`, zero external URLs, zero `eval` / `new Function`.
- **Option 2 Scope**: Do NOT render Policy, Approvals, Audit, or Automation panels/tabs in Cockpit.

### 2.2 Cockpit Architecture (`apps/src/cockpit/`)
1. **Types & State (`apps/src/cockpit/types.ts`)**:
   - Strongly typed client interfaces matching `PR-01` `pio_workbench`, `pio_app_snapshot`, `pio_app_poll_delta`, `pio_app_read_log_tail`, and `pio_app_save_prefs` payloads (`activeProjectDir`, `workspaces`, `devices`, `commands`, `spoolers`, `lockState`, `prefs`, `revision`, `projectContext`, `focus`, `taskId`, `buildLogDelta`, `nextLogCursor`).
2. **Hydration & Live Updates (`apps/src/cockpit/CockpitApp.tsx`, `main.tsx`)**:
   - Uses `useAgyHostContext` (`appInfo: { name: "PIO Workbench", version: "1.0.0" }`) + single `RpcQueue` (`MAX_IN_FLIGHT = 4`, `MAX_BACKGROUND = 2`).
   - On connection: performs single-flight initial hydration via `queue.enqueueInteractive(() => app.callServerTool({ name: "pio_app_snapshot", arguments: {} }))`.
   - Subscribes to `toolResult` (`ontoolresult` from `pio_workbench({ projectDir, focus, taskId })`): merges `activeProjectDir`, `workspaces`, `devices`, `commands`, `spoolers`, `lockState`, `revision`, `prefs`, updates active tab when `focus` is supplied (`"tasks"` / `"logs"` / `"devices"` / `"config"`), and selects `taskId` if supplied.
   - Runs `createDeltaPoller` calling `pio_app_poll_delta({ projectDir, sinceRevision, activeTaskId, logCursor })` via `enqueueBackground`. When `unchanged === false`, merges updated `commands`, `devices`, `spoolers`, `lockState`, `workspaces`, `lastWorkspaceDir`, `buildLogDelta`, and advances `logCursor = nextLogCursor`.
3. **Interactive Cockpit Controls & Responsive Layout**:
   - **Responsive Layout (`apps/src/shared/styles.css`)**:
     - Compact `aux_pane` mode (`< 720px`): concise header + tab switcher (`Tasks`, `Logs`, `Devices`) so narrow panes stay legible without horizontal overflow.
     - Wide `global` sidebar mode (`>= 720px` media/container query): split-pane grid displaying Workspace/Task Stream/Devices alongside the live log viewer simultaneously.
   - **Workspace & Preferences Controls**:
     - Workspace `<select>` listing `workspaces` plus active `projectContext` summary badges (`environments`, `defaultEnvironment`, `board` / `sourceFiles.length`).
     - Changing workspace or toggling `autoTrack` / `sourceFilter` calls `pio_app_save_prefs` immediately (`enqueueInteractive`) and refreshes `pio_app_snapshot` for the selected `projectDir` (no waiting for teardown).
   - **Task Stream & 30-Line Inline Live Log Tail + Full Log Fallback (`R2`)**:
     - Lists recent `commands` and nested `tasks` filtered by `sourceFilter` (`all` / `agent` / `dashboard`), highlighting selected task and status (`running` / `success` / `error`).
     - Renders the trailing 30 lines of buffered log output for the active task via `<SafeAnsiLog maxLines={30} />`.
     - **"Open Full Log"** button:
       1. If the selected task has `logPaths[0]`, calls `openWorkspaceFile(app, logPath)`.
       2. If `openWorkspaceFile` returns `false` (always the case in `global` sidebar mode, or if `fileView` is unsupported, or if `logPaths` is absent/in `SERVER_DATA_DIR`), automatically calls `pio_app_read_log_tail({ taskId, commandId, projectDir, logPath })` via `enqueueInteractive` and opens an inline **Full Log Tail Drawer** showing the redacted tail (`<= 128 KB`), byte count, `truncated` indicator, and `<SafeAnsiLog />`.
   - **Hardware & Port Lock Status Rack**:
     - Displays connected `devices` (`port`, `detectedBoard`, `description`, `hwid`), active monitor `spoolers`, and `lockState` (`Locked` / `Unlocked`, `sessionId`, `reason`).
     - Includes a manual *"Refresh"* button calling `pio_app_snapshot` via `enqueueInteractive`.
4. **Tests (`apps/src/__tests__/cockpit.test.tsx`)**:
   - Exercise initial `pio_app_snapshot` hydration with `{}`.
   - Exercise `ontoolresult` (`pio_workbench` update changing active task/focus).
   - Exercise `pio_app_poll_delta` merging updated commands + `buildLogDelta` lines.
   - Exercise workspace switcher calling `pio_app_save_prefs` + refreshing `pio_app_snapshot`.
   - Exercise `"Open Full Log"` calling `toggle-aux-pane` when available AND automatically falling back to `pio_app_read_log_tail` drawer when `toggle-aux-pane` returns `isError: true` (or rejects `-32601`).
   - Assert zero Policy/Approvals/Audit tabs exist.

## 3. Verification & Acceptance
- Run `verification_command` cleanly; verify `apps/dist/cockpit.html` is `< 1.2 MB` raw and `< 220 KB` gzip.
- Run `~/.local/bin/pa wo verify WO-02.2` on completion.

## Completion Report
_No completion report recorded._
