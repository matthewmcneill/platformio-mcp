---
schema_version: 1
wo_id: WO-03.3
pr_id: PR-03
title: App-only pio_app_manage_workspaces and full Cockpit controls (launcher, rack,
  workspaces, config/deps)
complexity: standard
status: COMPLETED
allowed_files:
- src/agy/tools/app-only.ts
- src/agy/index.ts
- apps/src/cockpit/CockpitApp.tsx
- apps/src/cockpit/types.ts
- apps/src/shared/styles.css
- apps/src/__tests__/cockpit.test.tsx
- tests/agy/app-only-mvp.test.ts
- tests/agy/mvp-tools.test.ts
- tests/agy/server-protocol.test.ts
- tests/agy/size-symbols.test.ts
- tests/agy/pr03-project-build-tools.test.ts
- tests/agy/pr03-serial-diag-tools.test.ts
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
- package.json
- vitest.config.ts
- src/agy/tools/project.ts
- src/agy/tools/build.ts
- src/agy/tools/serial.ts
- src/agy/tools/diagnostics.ts
- src/agy/tools/advanced.ts
- src/agy/state/**
- apps/src/diagnostics/**
- apps/src/serial/**
- apps/scripts/**
required_skills:
- house-style-docs
- mcp-app-development
verification_command: npm run agy:build && npx tsc --noEmit && npx eslint "src/agy/**/*.ts"
  && npm run agy:test
max_attempts: 5
max_structural_failures: 2
spec_hash: ba42f7aef92a5695eea774ef0b75e5680343e20d522266dec01740165b42330e
completion:
  status: COMPLETED
  attempt_num: 1
  receipt_id: rcpt_2caa452cabf7
  commit_sha: 1720bc3944d02c6259346e5ddeb2c15b97c517dd
  files_modified:
  - apps/src/__tests__/cockpit.test.tsx
  - apps/src/cockpit/CockpitApp.tsx
  - apps/src/cockpit/types.ts
  - apps/src/shared/styles.css
  - src/agy/index.ts
  - src/agy/tools/app-only.ts
  - tests/agy/app-only-mvp.test.ts
  - tests/agy/mvp-tools.test.ts
  - tests/agy/pr03-project-build-tools.test.ts
  - tests/agy/pr03-serial-diag-tools.test.ts
  - tests/agy/server-protocol.test.ts
  - tests/agy/size-symbols.test.ts
  verification_summary: 'npm run agy:build && npx tsc --noEmit && npx eslint "src/agy/**/*.ts"
    && npm run agy:test: Duration  1.66s (transform 446ms, setup 0ms, import 1.15s,
    tests 1.32s, environment 1.73s)'
  out_of_scope_findings: []
  escalation_request: null
  decisions_made: []
  dead_ends: []
---

# WO-03.3 — `pio_app_manage_workspaces` & Full Cockpit Controls

## 1. Objective & Scope
Implement **`pio_app_manage_workspaces`** (`_meta.ui.visibility: ["app"]`) in `src/agy/tools/app-only.ts` to complete the full **28-tool catalog (`22` model + `6` app-only)**, upgrade **PIO Workbench Cockpit (`apps/src/cockpit/**`)** with Command Launcher, Hardware Rack serial/spooler controls, Workspace Add/Remove management, and Config & Deps inspection (strictly Option 2 — ZERO Policy/Approvals/Audit/Automation UI), and update both Node-only and React/jsdom tests.

## 2. Technical Specification

### 2.1 Skills & Security Constraints
- Read `/Users/mcneillm/Documents/Projects/platformio-mcp/.agents/skills/house-style-docs/SKILL.md` and `/Users/mcneillm/.gemini/antigravity/builtin/skills/mcp-app-development/SKILL.md` before coding.
- Zero `dangerouslySetInnerHTML`, zero `eval(`/`new Function(`, zero external `http(s)://` URLs.
- Keep `apps/dist/cockpit.html` strictly `< 1.2 MB` raw and `< 220 KB` gzip.
- **Option 2 Scope**: Do NOT render Policy, Approvals, Audit, or Automation panels/tabs in Cockpit.

### 2.2 6th App-Only Tool: `pio_app_manage_workspaces` (`src/agy/tools/app-only.ts`)
Add `pio_app_manage_workspaces` inside `registerMvpAppTools` (and update JSDoc comments in `app-only.ts` and `src/agy/index.ts` for 6 app-only / 28 total tools):
- **Schema (`PioAppManageWorkspacesInputSchema`)**: `{ action: z.enum(["list", "add", "remove"]), dir?: z.string() }`.
- **Metadata**: `_meta: { ui: { visibility: ["app"] } }`.
- **Annotations**: `{ title: "App Manage Workspaces", readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false }`.
- **Strict App-Only Dispatch**: MUST execute inside `dispatchAgyTool("pio_app_manage_workspaces", undefined, ..., { recordCommand: false, emitActivity: false })` so workspace UI actions never mutate `command_history.json` or increment `EventTracker` activity revision.
- **Behavior**:
  - `action === "list"`: reads `await listWorkspacesBounded()`, reads `deps.prefsStore.get()`, returns `{ action: "list", workspaces, activeProjectDir: prefs.activeWorkspace ?? workspaces[0] ?? null, prefs }`.
  - `action === "add"`: requires non-empty `dir`; validates with `validateNonRootWorkspace(dir)` (rejecting `/` with `INVALID_PROJECT_DIR`); checks `await isValidProject(validated)` (`src/tools/projects.js` — throws `PlatformIOError("Directory must contain a valid platformio.ini.", "INVALID_PLATFORMIO_PROJECT")` when false); calls `await addWorkspace(validated)`; saves `{ activeWorkspace: validated }` via `deps.prefsStore.save`; returns `{ action: "add", workspaces, activeProjectDir: validated, prefs }` bounded `< 32 KB`.
  - `action === "remove"`: requires non-empty `dir`; resolves/validates path; filters matching directory out of `await getWorkspaces()`; calls `await rewriteRegistry(remaining)`; if removed dir matched `prefs.activeWorkspace`, updates `deps.prefsStore.save({ activeWorkspace: remaining[0] ?? "" })` (or clears `activeWorkspace` cleanly — note `PrefsStore` allows string or we treat `""` / fallback consistently); returns `{ action: "remove", workspaces: remaining, activeProjectDir: remaining[0] ?? null, prefs }` bounded `< 32 KB`.
- Ensure `pio_app_snapshot` also safely handles an empty/cleared `prefs.activeWorkspace` (`prefs.activeWorkspace?.trim() ? prefs.activeWorkspace : undefined`) so removing the last workspace falls back cleanly instead of sticking on `""`.

### 2.3 Full Cockpit Controls (`apps/src/cockpit/**` & `apps/src/shared/styles.css`)
Upgrade `CockpitApp.tsx`, `types.ts`, and `styles.css` while preserving all existing MVP responsiveness (`aux_pane < 720px` tabs & `global >= 720px` split-pane), hydration, delta polling, 30-line live ANSI log tail, and Full Log Drawer fallback:
1. **Workspace Manager (`pio_app_manage_workspaces`)**:
   - Add an inline **"+ Add Workspace"** path input + Submit button (`pio_app_manage_workspaces({ action: "add", dir })`) and a **"Remove"** button for the active registered workspace (`pio_app_manage_workspaces({ action: "remove", dir })`), refreshing `pio_app_snapshot` afterwards. Zero blocking OS file picker dialogs.
2. **Command Launcher**:
   - Add a compact Command Launcher bar (in Tasks/header area) allowing target environment selection (`projectContext.environments`) + action buttons for **`Build` (`pio_build`)**, **`Clean` (`pio_clean`)**, **`Check` (`pio_check`)**, **`Test` (`pio_test`)**, and **`Flash` (`pio_flash`)** (using selected device port if available), dispatched via `queue.enqueueInteractive(() => app.callServerTool(...))`.
   - Show inline busy state, error banner on `isError`, and refresh snapshot + `pollerRef.current?.notifyActivity()` on completion; include **"Cancel"** (`pio_task_control({ action: "cancel_task", taskId })`) when selected task is `running` and **"Release Lock"** (`pio_task_control({ action: "release_lock", sessionId })`) when `lockState.isLocked` is true.
3. **Hardware Rack Upgrades (`devices` panel)**:
   - On each connected device row, provide **"Start Serial"** (`pio_serial_monitor({ action: "start", projectDir: activeProjectDir, port: device.port })`) and on active spooler / serial session rows provide **"Stop Serial"** (`pio_serial_monitor({ action: "stop", sessionId })`) and **"Inspect Spool Log"** (`openWorkspaceFile(app, spoolLogPath)` with `pio_app_read_log_tail` drawer fallback when `false`).
   - Also fetch/track active `pio_serial_monitor({ action: "status" })` sessions on snapshot/refresh/start/stop so `sessionId` and `spoolLogPath` are always surfaced in the Hardware Rack!
4. **Config & Deps View Upgrade (`config` panel)**:
   - Keep existing `projectContext` fields and add interactive **"Refresh Config"** (`pio_project_context({ projectDir, includeConfig: true, validate: true })`) and **"Check Deps"** (`pio_libraries({ mode: "deps_check", projectDir })`) + **"List Installed Libs"** (`pio_libraries({ mode: "installed", projectDir })`) buttons displaying resolved config summary, dependency issues/counts, and installed libraries cleanly inside the Config & Deps panel.

### 2.4 Tests (`apps/src/__tests__/cockpit.test.tsx` & `tests/agy/**`)
- Update `tests/agy/app-only-mvp.test.ts`, `tests/agy/mvp-tools.test.ts`, and `tests/agy/server-protocol.test.ts` to assert all **28 tools (`22` model + `6` app-only)**, and thoroughly test `pio_app_manage_workspaces` (`list`, `add` valid/invalid/root, `remove`, `{ recordCommand: false, emitActivity: false }`). Also update `vi.mock` stubs in `tests/agy/size-symbols.test.ts`, `tests/agy/pr03-project-build-tools.test.ts`, and `tests/agy/pr03-serial-diag-tools.test.ts` so `src/tools/projects.js` (`isValidProject`) and `src/utils/workspace-registry.js` (`addWorkspace`, `rewriteRegistry`) are properly exported when mocked.
- Expand `apps/src/__tests__/cockpit.test.tsx` to verify Workspace Manager (`add`/`remove`), Command Launcher (`pio_build`, `pio_clean`, `pio_check`, `pio_test`, `pio_flash`), Task/Lock controls, Hardware Rack (Start/Stop Serial + Inspect Spool Log fallback), Config & Deps buttons (`pio_project_context`, `pio_libraries`), and zero Policy/Approvals/Audit UI.

## 3. Verification & Acceptance
- Run `npm run agy:build && npx tsc --noEmit && npx eslint "src/agy/**/*.ts" && npm run agy:test` cleanly.
- Verify `apps/dist/cockpit.html` is `< 1.2 MB` raw and `< 220 KB` gzip.
- Run `~/.local/bin/pa wo verify WO-03.3` upon completion.

## Completion Report
_No completion report recorded._
