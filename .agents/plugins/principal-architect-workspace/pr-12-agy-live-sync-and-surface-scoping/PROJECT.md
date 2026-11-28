---
schema_version: 1
charter:
  pr_id: PR-12
  programme_id: prog-pio-antigravity
  slug: pr-12-agy-live-sync-and-surface-scoping
  title: Add cross-process statSync live sync, live log tail refresh, and Global vs
    Side Pane surface scoping
  branch: feat/pr-12-agy-live-sync-and-surface-scoping
  base_branch: feat/pr-11-agy-audit-containment-and-serial-shim
  depends_on:
  - PR-11
  allowed_modules:
  - src/agy/state/event-tracker.ts
  - src/agy/state/prefs-store.ts
  - src/agy/tools/app-only.ts
  - src/agy/tools/workbench.ts
  - apps/src/shared/bridge.ts
  - apps/src/shared/styles.css
  - apps/src/cockpit/types.ts
  - apps/src/cockpit/CockpitApp.tsx
  - tests/agy/server-core.test.ts
  - tests/agy/app-only-mvp.test.ts
  - tests/agy/mvp-tools.test.ts
  - apps/src/__tests__/cockpit.test.tsx
  - apps/src/__tests__/hardening.test.tsx
  required_skills:
  - house-style-docs
  - mcp-app-development
  verification_floor:
  - npm run agy:build
  - npx tsc --noEmit
  - npx eslint "src/agy/state/event-tracker.ts" "src/agy/state/prefs-store.ts" "src/agy/tools/app-only.ts"
    "src/agy/tools/workbench.ts"
  - npm run agy:test
  charter_locked: true
  charter_hash: 1d7fc1a54f756f22f79c697754a6110e8f766461cc44b635cf7b12dbb63b06ae
status: PLANNED
approved_at: null
github_pr: null
work_orders: []
---

# PR-12 — Add cross-process statSync live sync, live log tail refresh, and Global vs Side Pane surface scoping

## 1. PR Charter: Scope, Goals, & Non-Goals

### Goals
1. **Cross-Process Live Sync Without Polluted Revision or Audit Logs**:
   - Antigravity runs multiple isolated `pio-antigravity` stdio server processes concurrently (Global Workbench vs. per-conversation servers). Add lightweight `fs.statSync` (`mtimeMs:size` / `"missing"`) change detection in `EventTracker.syncDiskState(...)` and mtime-cached command reading in `src/agy/tools/app-only.ts` so `pio_app_poll_delta` detects cross-process changes to `<projectDir>/.pio-mcp-workspace/registry/command_history.json`, `workspaces.json`, workspace `.pio-mcp-workspace/logs/` directories, and an actively selected task's disk log file (`activeLogPath`) without spawning subprocesses, mutating `command_history.json`, or bumping `revision` when idle.
2. **Global Workbench (`surface: "global"`)**:
   - Keep the top Workspace switcher (defaulting to **`All Workspaces`**, `ALL_WORKSPACES_SCOPE = "__all__"`), `+ Add Workspace`, `Remove`, and the `Auto-track` toggle.
   - In `All Workspaces` mode, merge recent tasks chronologically across all registered workspaces, tag each card/group with a compact workspace pill (`projectName`) and `projectDir`, resolve Panel 2 details/logs/`savedLogs`/Cancel against the selected task's `projectDir`, and provide a `Workspace` selector inside the **New Task** drawer.
3. **Conversation Side Pane (`surface: "aux_pane"`)**:
   - Hide the top Workspace switcher (`+ Add Workspace`, `Remove`) and hide the `Auto-track` toggle.
   - Fix conversation context strictly via `ctx.projectDir` -> `deps.tracker.getLastWorkspaceDir()` -> `process.cwd()` (strictly if `platformio.ini` exists) -> `null` (`workspaceScope: "unbound"`, `activeProjectDir: null`, `commands: []`, `savedLogs: []`, `projectContext: undefined`). Never fall back to `prefs.activeWorkspace` or `workspaces[0]`, and never read or overwrite Global's `activeWorkspace` or `autoTrack` preferences.
   - Render `"No activity available"` and disable `New Task` when unbound.
4. **Live Cross-Process Disk Log Tail Refresh**:
   - Refresh the active task's disk log tail via `pio_app_read_log_tail` whenever `delta.activeLogChanged` is true or the selected task is running / changes status or `logPaths`, and apply `delta.savedLogs` in `CockpitApp.tsx`.

### Non-Goals
- No edits to `src/core/`, `src/tools/`, `src/utils/`, `src/boards/`, `src/api/`, `src/index.ts`, or `web/`. Keep `PR-11` fail-closed `APP_ONLY_SILENT_TOOLS` containment and `mcpContext.exit` isolation intact.

## 2. Architectural Requirements, Cross-PR Interfaces, & Required Skills/Tools

- **Backend Contracts (`src/agy/`)**:
  - `src/agy/state/prefs-store.ts`: Export `ALL_WORKSPACES_SCOPE = "__all__"`.
  - `src/agy/state/event-tracker.ts`: Export `DiskSyncOptions`, `DiskSyncResult`, and `EventTracker.syncDiskState(options)`.
  - `src/agy/tools/app-only.ts`: Re-export `ALL_WORKSPACES_SCOPE`, export `AgyWorkbenchSurface`, `AgyWorkspaceScope`, support `surface` and `activeLogPath` in snapshot/delta schemas, intercept `args.projectDir === ALL_WORKSPACES_SCOPE` before `dispatchAgyTool`, tag compacted commands and saved logs with `projectDir` + `projectName`, maintain an mtime-keyed command cache, and return `workspaceScope`, `activeProjectDir`, `savedLogs`, `activeLogChanged` cleanly within `MAX_APP_SNAPSHOT_BYTES` / `MAX_APP_DELTA_BYTES` / `MAX_APP_IDLE_DELTA_BYTES`.
  - `src/agy/tools/workbench.ts`: Pass `activeProjectDir` to `compactCommandRecord`.
- **Frontend & Bridge Contracts (`apps/src/`)**:
  - `apps/src/shared/bridge.ts`, `apps/src/cockpit/types.ts`, `apps/src/cockpit/CockpitApp.tsx`, `apps/src/shared/styles.css`.
  - Strict CSP invariants: `default-src 'none'`, zero remote assets, zero runtime `dangerouslySetInnerHTML` in `apps/src/`, `cockpit.html < 1.2 MB` raw and `< 220 KiB` gzipped.
  - Existing `cockpit.test.tsx` Global-control tests must explicitly provide Global host capabilities (`{ serverTools: {} }`).
- **Required Skills**: `house-style-docs`, `mcp-app-development`.

## 3. Implementation Plan & Work Order Breakdown

_(To be authored by Tier 2 Principal Architect in Part II before `pa pr approve-plan PR-12`.)_

## 4. Outcome & Session Log

_(To be updated upon audit and graduation.)_
