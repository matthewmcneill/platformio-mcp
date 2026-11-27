---
schema_version: 1
wo_id: WO-08.2
pr_id: PR-08
title: Redesign Cockpit Command Launcher as collapsible New Task drawer and move filters
  into Task Stream
complexity: architect
status: COMPLETED
allowed_files:
- apps/src/cockpit/types.ts
- apps/src/cockpit/CockpitApp.tsx
- apps/src/shared/styles.css
- apps/src/__tests__/cockpit.test.tsx
- apps/src/__tests__/hardening.test.tsx
forbidden_files:
- src/**
- tests/**
- plugins/**
- docs/**
- web/**
- apps/src/diagnostics/**
- apps/src/serial/**
- apps/src/shared/bridge.ts
- apps/src/shared/safe-ansi.tsx
- apps/src/shared/theme.ts
- package.json
- vitest.config.ts
required_skills:
- house-style-docs
- mcp-app-development
verification_command: npm run agy:build && npx tsc --noEmit && npx eslint "src/agy/state/prefs-store.ts"
  "src/agy/tools/app-only.ts" && npm run agy:test
max_attempts: 5
max_structural_failures: 2
spec_hash: 4b00fc1bd6f9fefb9112d92701cb7a31d82a9a881d13a046aac4de1a13bd4061
completion:
  status: COMPLETED
  attempt_num: 3
  receipt_id: rcpt_53bb7428b5e2
  commit_sha: f3d359df8cfbfc4a67d102fbe781acb69d12a031
  files_modified:
  - apps/src/__tests__/cockpit.test.tsx
  - apps/src/__tests__/hardening.test.tsx
  - apps/src/cockpit/CockpitApp.tsx
  - apps/src/cockpit/types.ts
  - apps/src/shared/styles.css
  verification_summary: 'npm run agy:build && npx tsc --noEmit && npx eslint "src/agy/state/prefs-store.ts"
    "src/agy/tools/app-only.ts" && npm run agy:test: Duration  1.67s (transform 1.09s,
    setup 0ms, import 2.16s, tests 2.22s, environment 1.94s)'
  out_of_scope_findings: []
  escalation_request: null
  decisions_made: []
  dead_ends: []
---

# WO-08.2 — Collapsible New Task Drawer & Task Stream Filter Bar (Option 2)

## 1. Objective & Scope
Redesign the Cockpit Command Launcher and Task Stream filter controls across `apps/src/cockpit/types.ts`, `apps/src/cockpit/CockpitApp.tsx`, `apps/src/shared/styles.css`, `apps/src/__tests__/cockpit.test.tsx`, and `apps/src/__tests__/hardening.test.tsx`:
1. Remove `Source`, `Has logs`, and `Auto-track` from the top workspace header (`.agy-cockpit-controls`), keeping the header focused on Workspace management (`Workspace`, `+ Add Workspace`, `Remove`, `Refresh`) and the project context strip.
2. Place a clearly labeled Task Stream Filter Bar (`.agy-task-filter-bar`) inside `#cockpit-panel-tasks` directly above the task list, containing `Source` (`aria-label="Source filter"`), `Has logs` (`aria-label="Only show tasks with logs"`), and `Auto-track` (`aria-label="Auto-track active workspace and task"`).
3. Replace the always-visible `.agy-cockpit-launcher` strip with a prominent **`New Task`** button + 1-click danger **`Cancel`** button (when `isSelectedTaskRunning && effectiveTaskId`) in `#cockpit-panel-tasks` `.agy-panel-header`, plus a collapsible structured **Run Task** drawer (`#cockpit-new-task-drawer`) collapsed by default (`showTaskDrawer = false`).
4. Implement smart default environment resolution (`resolveDefaultEnv`), per-workspace `selectedEnvs` persistence, contextual `Port` and option flags (`verbose`, `compileOnly`, `full`), risk-styled action picker & submit footer, and comprehensive React & hardening tests.

## 2. Technical Specification

### 2.1 `apps/src/cockpit/types.ts`
1. Add `selectedEnvs?: Record<string, string>; // Remembered PlatformIO environment per workspace` to `CockpitPrefs`.
2. In `parseCockpitPrefs(raw)`: validate and normalize `raw.selectedEnvs` into a clean `Record<string, string>` using the same string-value record guard pattern as `serialFilters`, including `selectedEnvs` on the returned `CockpitPrefs` only when at least one valid string entry exists.

### 2.2 `apps/src/cockpit/CockpitApp.tsx`
1. **Workspace Header Cleanup**:
   - Remove `Source` select, `Has logs` checkbox, and `Auto-track` checkbox from `<header className="agy-card agy-cockpit-header">` `.agy-cockpit-controls`, keeping only `Workspace` select, `+ Add Workspace`, `Remove`, and `Refresh` (top bar) plus the workspace context bar.
2. **Task Stream Header Actions (`#cockpit-panel-tasks` `.agy-panel-header`)**:
   - Keep `Task Stream` title, task count badge, and running/notice badge.
   - Add a right-aligned action group (`.agy-task-stream-actions`) containing:
     - Prominent **`New Task`** button (`type="button"`, `className="agy-btn agy-btn--xs agy-btn--primary"`, `aria-expanded={showTaskDrawer}`, `aria-controls="cockpit-new-task-drawer"`), disabled when `!isConnected || !activeProjectDir`, containing a crisp CSP-safe inline SVG `<TaskIcon kind="new-task" />` (`data-icon="new-task"`, `aria-hidden="true"`) + text `New Task`. (Extend `CockpitTaskIconKind` and `TaskIcon` cleanly with `"new-task"`.)
     - Prominent danger **`Cancel`** button (`type="button"`, `className="agy-btn agy-btn--xs agy-btn--danger"`, shown whenever `isSelectedTaskRunning && effectiveTaskId`), disabled when `!isConnected || runningLauncherAction !== null`, keeping task cancellation 1 click away even while the drawer is collapsed.
3. **Task Stream Filter Bar (`.agy-task-filter-bar`)**:
   - Render inside `#cockpit-panel-tasks` directly above the task list (`role="group"`, `aria-label="Task stream filters"`).
   - Start with `<span className="agy-filter-bar-label">Filter:</span>`.
   - Include the 3 list controls with their exact accessible labels:
     - `Source` select (`aria-label="Source filter"`)
     - `Has logs` checkbox (`aria-label="Only show tasks with logs"`)
     - `Auto-track` checkbox (`aria-label="Auto-track active workspace and task"`)
4. **Collapsible Structured "Run Task" Drawer (`#cockpit-new-task-drawer`)**:
   - Remove the old `.agy-cockpit-launcher` bar.
   - Add drawer state:
     - `showTaskDrawer` (default `false`)
     - `launcherAction: "build" | "check" | "test" | "flash" | "clean"` (default `"build"`)
     - `launcherVerbose` (default `false`)
     - `launcherCompileOnly` (default `false`)
     - `launcherFullClean` (default `false`)
   - Reset `selectedEnv` to `""` when switching workspaces (`handleWorkspaceChange`, `handleAddWorkspaceSubmit`, `handleRemoveWorkspace`, or when `activeProjectDir` changes across snapshots) so the new workspace's remembered or smart default environment takes effect cleanly.
   - Add helper `resolveDefaultEnv(availableEnvs: string[], savedEnv?: string, defaultEnvironment?: string): string`:
     - Abstract base pattern: `/^(base|common)([_-]|$)/i`.
     - Precedence:
       1. `savedEnv` if non-empty and in `availableEnvs`
       2. `defaultEnvironment` if non-empty, in `availableEnvs`, AND (not matching abstract base pattern OR all `availableEnvs` match the abstract base pattern)
       3. First env in `availableEnvs` that does not match the abstract base pattern
       4. Fallback `availableEnvs[0] ?? ""`.
   - Compute `effectiveEnv`:
     - If `selectedEnv` is non-empty and in `availableEnvs`, use `selectedEnv`; otherwise `resolveDefaultEnv(availableEnvs, activeProjectDir ? prefs.selectedEnvs?.[activeProjectDir] : undefined, projectContext?.defaultEnvironment)`.
   - Render `#cockpit-new-task-drawer` (`role="region"`, `aria-label="New Task Drawer"`, class `agy-task-drawer` + tone modifier `--warning` for `flash` / `--danger` for `clean`) only when `showTaskDrawer` is `true`:
     - **Action picker (`role="radiogroup"`, `aria-label="Task action"`)**:
       - 5 action options with `<TaskIcon />` and optional risk badge:
         - `build` -> `Build` (`pio_build`, icon `"build"`, tone `"neutral"`, submitLabel `"Run Build"`)
         - `check` -> `Check` (`pio_check`, icon `"check"`, tone `"neutral"`, submitLabel `"Run Check"`)
         - `test` -> `Test` (`pio_test`, icon `"test"`, tone `"neutral"`, submitLabel `"Run Test"`)
         - `flash` -> `Flash` (`pio_flash`, icon `"upload"`, tone `"warning"`, badge `"Hardware"`, submitLabel `"Flash Firmware"`)
         - `clean` -> `Clean` (`pio_clean`, icon `"clean"`, tone `"danger"`, badge `"Destructive"`, submitLabel `"Clean Build"`)
       - Each option button has `type="button"`, `role="radio"`, `aria-checked={launcherAction === item.id}`.
     - **Contextual fields (`.agy-task-drawer-fields`)**:
       - `Environment` select (`aria-label="Target environment"`): changing it updates `selectedEnv` AND persists `{ selectedEnvs: { [activeProjectDir]: nextEnv } }` via `persistPrefsAndRefresh` / `pio_app_save_prefs` (without forcing workspace change) when `activeProjectDir` is set.
       - `Port` select (`aria-label="Target port"`): rendered **only** when `launcherAction === "flash"` or (`launcherAction === "test"` && `!launcherCompileOnly`). When `devices.length === 0`, render a clear inline muted/warning message (e.g., `"No serial devices detected. Connect a board before flashing."` / `"No serial port detected for device test."`) instead of an empty `<select>`; for `flash`, disable the submit button when `devices.length === 0`.
     - **Contextual option checkboxes (`.agy-task-drawer-options`)**:
       - `Verbose output` (`aria-label="Verbose output"`) shown for `build`, `flash`, `test` -> passes `verbose: true` ONLY when checked.
       - `Compile only (no upload)` (`aria-label="Compile only"`) shown for `test` -> passes `compileOnly: true` ONLY when checked.
       - `Full clean (remove downloaded deps)` (`aria-label="Full clean"`) shown for `clean` -> passes `full: true` ONLY when checked.
     - **Explicit Execute Footer (`.agy-task-drawer-footer`)**:
       - Warning/danger risk callout (`.agy-task-drawer-risk`) when `flash` or `clean` is selected.
       - Target summary (`.agy-task-drawer-summary`) showing selected action + target env (+ port if applicable + active flags).
       - Submit button styled by risk (`agy-btn--primary` for Build/Check/Test, `agy-btn--warning` for Flash, `agy-btn--danger` for Clean), showing `Running <ActionLabel>...` while `runningLauncherAction !== null`, otherwise `Run Build` / `Run Check` / `Run Test` / `Flash Firmware` / `Clean Build`.
       - `Close` button (`type="button"`, `aria-label="Close new task drawer"`) to dismiss without running.
       - On successful launch (`!res.isError`), close the drawer (`setShowTaskDrawer(false)`); on `res.isError` or thrown error, keep the drawer open so the user can adjust inputs while viewing the error banner.
   - Zero `dangerouslySetInnerHTML`, strict CSP compliance.

### 2.3 `apps/src/shared/styles.css`
1. Add theme-variable styles for `.agy-btn--primary`, `.agy-btn--warning`, `.agy-task-stream-actions`, `.agy-task-filter-bar`, `.agy-filter-bar-label`, `.agy-task-drawer` (with `--warning` / `--danger` modifiers), `.agy-task-action-grid`, `.agy-task-action-btn` (with `--selected` / `--warning` / `--danger` modifiers), `.agy-task-drawer-fields`, `.agy-task-drawer-options`, `.agy-task-drawer-risk`, `.agy-task-drawer-footer`, and `.agy-task-drawer-summary`.
2. Remove unused `.agy-cockpit-launcher` and `.agy-launcher-actions` rules. Zero external fonts or remote assets.

### 2.4 `apps/src/__tests__/cockpit.test.tsx` & `apps/src/__tests__/hardening.test.tsx`
1. Update the Command Launcher test in `cockpit.test.tsx`:
   - Verify drawer is collapsed by default (`screen.queryByRole("region", { name: "New Task Drawer" })` is `null`, `queryByLabelText("Target environment")` is `null`, and no `Run Build` / `Flash Firmware` / `Clean Build` buttons are present initially).
   - Verify `Source filter`, `Only show tasks with logs`, and `Auto-track active workspace and task` live inside `#cockpit-panel-tasks` (`.agy-task-filter-bar`).
   - Open `New Task`, change `Target environment` to `esp32dev` (verifying `pio_app_save_prefs` receives `selectedEnvs: { "/Users/dev/esp32-sensor": "esp32dev" }`), execute `Build`, `Clean`, `Check`, `Flash` (with `port`), and `Test` (verifying drawer closes on success and stays open with error banner on `isError: true`).
   - Verify running task `Cancel` works from Task Stream header while drawer is collapsed, and `Release Lock` works.
2. Add focused tests in `cockpit.test.tsx`:
   - Contextual fields (`Port` hidden for `Build`/`Check`/`Clean`, shown for `Flash` and `Test`, hidden for `Test` when `Compile only` checked; `Verbose`, `Compile only`, `Full clean` forwarded only when checked).
   - `Flash Firmware` disabled when `devices: []` with inline no-device warning.
   - `resolveDefaultEnv` / smart default env skips abstract `base_esp32` in favor of first concrete env (`esp32s3nano`), and respects persisted `prefs.selectedEnvs[activeProjectDir]`.
3. Ensure `hardening.test.tsx` passes with zero regressions.

## 3. Verification & Acceptance
- Run `npm run agy:build && npx tsc --noEmit && npx eslint "src/agy/state/prefs-store.ts" "src/agy/tools/app-only.ts" && npm run agy:test`.
- Verify `cockpit.html` raw size `< 1.2 MB` / gzip `< 220 KiB` and `0` `dangerouslySetInnerHTML`.
- Run `~/.local/bin/pa wo verify WO-08.2 --command 'npm run agy:build && npx tsc --noEmit && npx eslint "src/agy/state/prefs-store.ts" "src/agy/tools/app-only.ts" && npm run agy:test'`.

## Completion Report
_No completion report recorded._
