---
schema_version: 1
wo_id: WO-12.2
pr_id: PR-12
title: Implement Global vs Side Pane Cockpit surface scoping and live cross-process
  log refresh
complexity: architect
status: COMPLETED
allowed_files:
- apps/src/shared/bridge.ts
- apps/src/shared/styles.css
- apps/src/cockpit/types.ts
- apps/src/cockpit/CockpitApp.tsx
- apps/src/__tests__/cockpit.test.tsx
- apps/src/__tests__/hardening.test.tsx
forbidden_files:
- src/**
- tests/**
- plugins/**
- docs/**
- web/**
- package.json
- vitest.config.ts
required_skills:
- house-style-docs
- mcp-app-development
verification_command: npm run agy:build && npx tsc --noEmit && npx eslint "src/agy/state/event-tracker.ts"
  "src/agy/state/prefs-store.ts" "src/agy/tools/app-only.ts" "src/agy/tools/workbench.ts"
  && npm run agy:test
max_attempts: 5
max_structural_failures: 2
spec_hash: 0faf62042a289c9388b818e33ec4a7051203204e0d520d590f270db6aaab63cd
completion:
  status: COMPLETED
  attempt_num: 4
  receipt_id: rcpt_2884878ecaac
  commit_sha: 1f4a6574bdbc303b3532be8ecccc29e638fb9dd1
  files_modified:
  - apps/src/__tests__/cockpit.test.tsx
  - apps/src/cockpit/CockpitApp.tsx
  - apps/src/cockpit/types.ts
  - apps/src/shared/bridge.ts
  - apps/src/shared/styles.css
  verification_summary: 'npm run agy:build && npx tsc --noEmit && npx eslint "src/agy/state/event-tracker.ts"
    "src/agy/state/prefs-store.ts" "src/agy/tools/app-only.ts" "src/agy/tools/workbench.ts"
    && npm run agy:test: Duration  2.38s (transform 1.05s, setup 0ms, import 2.64s,
    tests 3.13s, environment 2.'
  out_of_scope_findings: []
  escalation_request: null
  decisions_made: []
  dead_ends: []
---

# WO-12.2 — Cockpit Global vs. Side Pane Surface Scoping & Live Cross-Process Log Refresh

## 1. Objective & Scope
Wire `surface` (`"global"` vs. `"aux_pane"`) and `activeLogPath` across the MCP Apps bridge and Cockpit UI, implement `All Workspaces` mode in Global Workbench (default `"__all__"`, workspace pills, multi-project Panel 2 resolution, drawer workspace selector), enforce isolated Side Pane behavior (no workspace switcher or `Auto-track`, zero Global prefs clobbering, `"No activity available"` unbound empty state), add live cross-process disk log tail & `savedLogs` refresh, and update/expand `apps/src/__tests__/`.

## 2. Technical Specification

### 2.1 `apps/src/shared/bridge.ts`
1. Extend `DeltaPollParams`:
   - `surface?: "global" | "aux_pane";`
   - `activeLogPath?: string;`
2. Extend `DeltaPollResult`:
   - `workspaceScope?: "all" | "workspace" | "unbound";`
   - `activeProjectDir?: string | null;`
   - `savedLogs?: unknown[];`
   - `activeLogChanged?: boolean;`

### 2.2 `apps/src/cockpit/types.ts`
1. Export `ALL_WORKSPACES_SCOPE = "__all__"`.
2. Export `CockpitWorkspaceScope = "all" | "workspace" | "unbound"`.
3. Add optional `projectDir?: string` and `projectName?: string` to `CockpitCommandRecord` and `CockpitSavedLogFile`.
   - Preserve `projectDir` and `projectName` inside `normalizeCommands` and `normalizeSavedLogs`.
4. Add optional `workspaceScope?: CockpitWorkspaceScope` to `CockpitHydrationPayload`.
   - Parse `workspaceScope` (`"all" | "workspace" | "unbound"`) inside `parseCockpitPayload`.

### 2.3 `apps/src/cockpit/CockpitApp.tsx` & `apps/src/shared/styles.css`
1. Surface mode & transport arguments:
   - Compute `const surfaceMode: "global" | "aux_pane" = isGlobalSurface ? "global" : "aux_pane";` (keep a `surfaceModeRef` synced so `getParams` / async callbacks always see the latest surface).
   - Pass `surface: surfaceModeRef.current` in `pio_app_snapshot` calls and `pio_app_poll_delta` `getParams`.
   - Pass `activeLogPath` in `pio_app_poll_delta` `getParams` when `!isViewingSavedLog && selectedTask?.logPaths?.[0]` (using refs so `getParams` reads current selected task's primary log path).
2. Track `workspaceScope` state (`"all" | "workspace" | "unbound"`), updated from `pio_app_snapshot` / `pio_workbench` hydration (`applyHydrationPayload`) and from `delta.workspaceScope` in `handleDelta` (and `delta.activeProjectDir` when provided).
   - When `workspaceScope` is absent in legacy test payloads, infer `"workspace"` if `activeProjectDir` is non-empty, else `"unbound"` (or `"all"` if `isGlobalSurface && activeProjectDir === null && workspaces.length > 0`). Wait: be careful with existing tests where `makeBaseSnapshot()` has `activeProjectDir: "/Users/dev/esp32-sensor"` — that infers `"workspace"`, and when `activeProjectDir: null` and `workspaces: []` it infers `"unbound"`. Explicit `payload.workspaceScope` always takes precedence!
3. Global Workbench (`isGlobalSurface === true`):
   - Render `.agy-cockpit-controls` with `<option value="__all__">All Workspaces</option>` + registered `workspaceOptions`, `+ Add Workspace`, and `Remove` (disabled when in `All Workspaces` / `__all__` mode or `!activeProjectDir`).
   - Dropdown `value`: `workspaceScope === "all" ? ALL_WORKSPACES_SCOPE : (activeProjectDir ?? "")`.
   - Selecting `All Workspaces` calls `pio_app_save_prefs({ activeWorkspace: ALL_WORKSPACES_SCOPE })` and `fetchSnapshot({ projectDir: ALL_WORKSPACES_SCOPE }, { forceApply: true })`.
   - Render `Auto-track` checkbox in `.agy-task-filter-bar`.
   - When `workspaceScope === "all"` (`isAllWorkspacesMode`):
     - In `.agy-cockpit-context-bar`, render a compact bench summary (`All Workspaces · N workspaces` badge where `N = workspaces.length`) instead of a single project path.
     - On each Task Stream card/group (`cmd`), render a compact `.agy-workspace-pill` showing `cmd.projectName` (or `formatWorkspaceLabel(cmd.projectDir)` fallback) when `cmd.projectDir` / `cmd.projectName` is present.
     - Resolve Panel 2 actions (`pio_app_read_log_tail` for selected task or saved log, `Saved logs` entry `projectDir`, `Cancel` task) against `effectiveProjectDir = (isViewingSavedLog ? activeSavedLogEntry?.projectDir : selectedCommand?.projectDir) ?? activeProjectDir`!
     - In the **New Task** drawer:
       - Enable the `New Task` button when `isConnected && (Boolean(activeProjectDir) || (isAllWorkspacesMode && workspaces.length > 0))`.
       - Add a `Workspace` `<select>` inside the drawer (`aria-label="Target workspace"`) defaulting to `selectedCommand?.projectDir ?? workspaces[0] ?? ""` (with state `drawerWorkspace`, cleared/reset appropriately) and submit `runLauncherCommand` using that target workspace (`drawerEffectiveProjectDir`).
4. Side Pane (`isGlobalSurface === false`):
   - Do **NOT** render `.agy-cockpit-controls` (no Workspace dropdown, `+ Add Workspace`, `Remove`, or Add workspace form).
   - Do **NOT** render the `Auto-track` checkbox in `.agy-task-filter-bar`.
   - Never persist `activeWorkspace` or `autoTrack` via `pio_app_save_prefs`.
   - Never switch `activeProjectDir` from cross-process `delta.lastWorkspaceDir`.
   - When unbound (`workspaceScope === "unbound"` or (`!activeProjectDir && workspaceScope !== "all"`)):
     - Render a clean `.agy-unbound-state` notice in Task Stream / main area containing `"No activity available"` (plus a concise note explaining it binds automatically when a PlatformIO tool runs in this conversation), and keep `New Task` disabled.
   - On Side Pane incoming `delta.commands`: auto-select the newest top task (`normalizedCommands[0]`) ONLY if no task was previously selected (`!selectedTaskIdRef.current`) OR the previously selected task was the previous top command/task (`prevTop` / previous top target), without switching workspaces.
5. Live Cross-Process Log Tail & `savedLogs` Sync:
   - In `handleDelta`, apply `delta.savedLogs` (via `normalizeSavedLogs`) whenever `Array.isArray(delta.savedLogs)`.
   - Track a refresh trigger or invalidate `loadedTailKeysRef` when:
     - `delta.activeLogChanged === true`, OR
     - a selected task is `"running"`, OR
     - the selected task's `status` or `logPaths` changed across deltas.
   - Re-fetch the disk tail via `pio_app_read_log_tail` (using `effectiveTaskProjectDir = selectedCommand?.projectDir ?? activeProjectDir`, guarded by `inFlightTailKeysRef` so concurrent calls never stack) and **replace** the task's `taskLogs[effectiveTaskId].lines` with the latest tail lines (instead of early-returning when `existing.lines.length > 0` during a live refresh!).
6. `apps/src/shared/styles.css`:
   - Add `.agy-workspace-pill` and `.agy-unbound-state` styling using existing `--agy-*` CSS variables.

### 2.4 Tests (`apps/src/__tests__/`)
1. `apps/src/__tests__/cockpit.test.tsx`:
   - Remember `createMockHostTransport` defaults `hostCapabilities` to `aux_pane` (`message` + `updateModelContext`).
   - Update existing tests that assert Global controls (`Active workspace` dropdown, `+ Add Workspace`, `Remove`, `Auto-track`, `lastWorkspaceDir` auto-switching) to pass `hostCapabilities: { serverTools: {} }` so they test Global mode accurately.
   - Update existing snapshot argument assertions (`arguments: {}`) where `surface` is now passed (`arguments: { surface: "aux_pane" }` or `expect.objectContaining({ surface: ... })`).
   - Add new tests for:
     - Global `All Workspaces` default (`workspaceScope: "all"`), `.agy-workspace-pill` rendering, Panel 2 multi-project `pio_app_read_log_tail` `projectDir` resolution, New Task drawer `Workspace` selector, and switching to `All Workspaces` calling `pio_app_save_prefs({ activeWorkspace: "__all__" })`.
     - Side Pane (`aux_pane`) hidden workspace controls & hidden `Auto-track`, `"No activity available"` unbound state with disabled `New Task`, zero `activeWorkspace`/`autoTrack` `pio_app_save_prefs` calls, and fixed workspace scoping ignoring `delta.lastWorkspaceDir`.
     - Live cross-process `delta.activeLogChanged: true` + `delta.savedLogs` refreshing the inline `Log Output` via `pio_app_read_log_tail`.
2. `apps/src/__tests__/hardening.test.tsx`:
   - Ensure all existing hardening tests pass (update any `pio_app_snapshot` / Global-control assertions if affected by `surface` scoping).

## 3. Verification & Acceptance
- Run `npm run agy:build && npx tsc --noEmit && npx eslint "src/agy/state/event-tracker.ts" "src/agy/state/prefs-store.ts" "src/agy/tools/app-only.ts" "src/agy/tools/workbench.ts" && npm run agy:test`.
- Verify zero runtime `dangerouslySetInnerHTML` in `apps/src/` and `cockpit.html` `< 1.2 MB` raw and `< 220 KiB` gzipped.
- Stamp receipt via `~/.local/bin/pa wo verify WO-12.2`.

## Completion Report
_No completion report recorded._
