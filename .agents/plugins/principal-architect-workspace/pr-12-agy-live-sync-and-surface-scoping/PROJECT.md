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
status: GRADUATED
approved_at: '2026-11-28T11:36:19.916149Z'
github_pr: null
work_orders:
- id: WO-12.1
  slug: wo1-cross-process-sync-and-surface-resolution
  title: Add EventTracker.syncDiskState, All Workspaces aggregation, and surface-aware
    resolution
  complexity: architect
  status: COMPLETED
  attempts: 2
  commit_sha: 5fa5c057f7d57540c33320019ca98d8a65ed5cc0
- id: WO-12.2
  slug: wo2-cockpit-surface-scoping-and-live-logs
  title: Implement Global vs Side Pane Cockpit surface scoping and live cross-process
    log refresh
  complexity: architect
  status: COMPLETED
  attempts: 4
  commit_sha: 1f4a6574bdbc303b3532be8ecccc29e638fb9dd1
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

### Goal Description
Deliver `PR-12` (`feat/pr-12-agy-live-sync-and-surface-scoping`) stacked on `feat/pr-11-agy-audit-containment-and-serial-shim` within the 13-file Charter boundary to add zero-pollution cross-process `fs.statSync` disk change detection, live disk log tail refresh, and explicit Global (`All Workspaces`) vs. Conversation Side Pane (`aux_pane`) surface scoping:
1. **`WO-12.1` (Cross-Process Disk Sync, `All Workspaces` Aggregation & Surface-Aware Resolution)**:
   - Export `DiskSyncOptions`, `DiskSyncResult`, and `EventTracker.syncDiskState(options)` in [event-tracker.ts](src/agy/state/event-tracker.ts) using lightweight `fs.statSync` fingerprints (`mtimeMs:size` / `"missing"`) across up to 25 workspaces (`command_history.json` + `.pio-mcp-workspace/logs/` subdirs), `workspaces.json`, and optional `activeLogPath`, seeding first observations silently (except newly discovered workspaces that already contain `command_history.json`) and never bumping `revision` when idle.
   - Export `ALL_WORKSPACES_SCOPE = "__all__"` in [prefs-store.ts](src/agy/state/prefs-store.ts) and accept `"__all__"` cleanly in `activeWorkspace`.
   - Re-export `ALL_WORKSPACES_SCOPE`, export `AgyWorkbenchSurface` and `AgyWorkspaceScope`, add `cwdResolver` on `PioAppOnlyDeps`, add `surface` and `activeLogPath` to `pio_app_snapshot` / `pio_app_poll_delta`, intercept `args.projectDir === ALL_WORKSPACES_SCOPE` before `dispatchAgyTool`, tag compacted commands and saved logs with `projectDir` / `projectName`, maintain an mtime-keyed command cache, implement chronological `All Workspaces` aggregation, enforce strict `aux_pane` isolation (`"unbound"` -> `"No activity available"` instead of falling back to `prefs.activeWorkspace` or `workspaces[0]`), and trigger `syncDiskState` inside `pio_app_snapshot` and `pio_app_poll_delta` in [app-only.ts](src/agy/tools/app-only.ts).
   - Pass `activeProjectDir` to `compactCommandRecord` in [workbench.ts](src/agy/tools/workbench.ts), and expand [server-core.test.ts](tests/agy/server-core.test.ts), [app-only-mvp.test.ts](tests/agy/app-only-mvp.test.ts), and [mvp-tools.test.ts](tests/agy/mvp-tools.test.ts).
2. **`WO-12.2` (Cockpit Global vs. Side Pane Surface Scoping & Live Cross-Process Log Refresh)**:
   - Extend `DeltaPollParams` and `DeltaPollResult` in [bridge.ts](apps/src/shared/bridge.ts) with `surface`, `activeLogPath`, `workspaceScope`, `activeProjectDir`, `savedLogs`, and `activeLogChanged`.
   - Export `ALL_WORKSPACES_SCOPE` and `CockpitWorkspaceScope`, add `projectDir` / `projectName` to `CockpitCommandRecord` and `CockpitSavedLogFile`, and parse `workspaceScope` in [types.ts](apps/src/cockpit/types.ts).
   - Update [CockpitApp.tsx](apps/src/cockpit/CockpitApp.tsx) and [styles.css](apps/src/shared/styles.css) for Global (`All Workspaces` default, workspace pills, multi-project Panel 2 resolution, drawer Workspace selector, `Auto-track`) vs. Side Pane (hidden workspace switcher & `Auto-track`, zero Global prefs writes, `"No activity available"` unbound state, smart auto-select on incoming tasks) plus live cross-process disk log tail & `savedLogs` refresh.
   - Update existing Global capability assertions and add full Global, Side Pane, and live-sync tests in [cockpit.test.tsx](apps/src/__tests__/cockpit.test.tsx) and [hardening.test.tsx](apps/src/__tests__/hardening.test.tsx).

### User Review Required
> [!IMPORTANT]
> - **Side Pane (`aux_pane`) Isolation**: `surface: "aux_pane"` never reads or writes `prefs.activeWorkspace` or `prefs.autoTrack` and never falls back to `workspaces[0]`, rendering `"No activity available"` when no workspace is bound to the conversation.
> - **Global Workbench (`global`) Default**: `surface: "global"` defaults to `"All Workspaces"` (`"__all__"`) when no concrete workspace is persisted, merging up to 25 workspaces chronologically and scoping Panel 2 details/logs/cancel to the selected task's `projectDir`.

### Proposed Changes & Work Order Breakdown

| WO ID | Slug | Complexity | Scope Summary | Required Skills |
| :--- | :--- | :--- | :--- | :--- |
| `WO-12.1` | `wo1-cross-process-sync-and-surface-resolution` | `architect` | `[MODIFY]` [event-tracker.ts](src/agy/state/event-tracker.ts), [prefs-store.ts](src/agy/state/prefs-store.ts), [app-only.ts](src/agy/tools/app-only.ts), [workbench.ts](src/agy/tools/workbench.ts), [server-core.test.ts](tests/agy/server-core.test.ts), [app-only-mvp.test.ts](tests/agy/app-only-mvp.test.ts), [mvp-tools.test.ts](tests/agy/mvp-tools.test.ts) | `house-style-docs`, `mcp-app-development` |
| `WO-12.2` | `wo2-cockpit-surface-scoping-and-live-logs` | `architect` | `[MODIFY]` [bridge.ts](apps/src/shared/bridge.ts), [styles.css](apps/src/shared/styles.css), [types.ts](apps/src/cockpit/types.ts), [CockpitApp.tsx](apps/src/cockpit/CockpitApp.tsx), [cockpit.test.tsx](apps/src/__tests__/cockpit.test.tsx), [hardening.test.tsx](apps/src/__tests__/hardening.test.tsx) | `house-style-docs`, `mcp-app-development` |

### Verification Plan
1. Execute `WO-12.1` on stacked branch `pr-12-agy-live-sync-and-surface-scoping/wo1-cross-process-sync-and-surface-resolution` and verify with `~/.local/bin/pa wo verify WO-12.1`.
2. Execute `WO-12.2` on stacked branch `pr-12-agy-live-sync-and-surface-scoping/wo2-cockpit-surface-scoping-and-live-logs` and verify with `~/.local/bin/pa wo verify WO-12.2`.
3. Fast-forward `feat/pr-12-agy-live-sync-and-surface-scoping`, verify `cockpit.html` size ceilings (`< 1.2 MB` raw, `< 220 KiB` gzip), `0` runtime `dangerouslySetInnerHTML`, `0` `tsc`/`eslint` errors, `npm run agy:test`, and the strictly 4-file Option-2 `src/core/` diff, complete Cold-Firewall Audit (`Step 6A`), and graduate `PR-12` (`Step 6B`).

## 4. Outcome & Session Log

_(To be updated upon audit and graduation.)_

<!-- pa:graduation-summary start -->
### Graduation Summary (`PR-12` / `pr-12-agy-live-sync-and-surface-scoping` — `GRADUATED`)

- **Completed Date:** 2026-11-28
- **Graduation Mode:** `external`
- **Latest Audit:** Round 1 — `APPROVED` (`05bd493d3568`)

| WO-ID | Status | Attempts | Commit SHA |
|---|---|---|---|
| WO-12.1 | COMPLETED | 2 | `5fa5c057f7d5` |
| WO-12.2 | COMPLETED | 4 | `1f4a6574bdbc` |
<!-- pa:graduation-summary end -->
