---
schema_version: 1
wo_id: WO-07.2
pr_id: PR-07
title: Overhaul Cockpit Tasks & Logs UX with attached logs, Has logs filter, smart
  Auto-track, and saved log browser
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
spec_hash: 161071db390b2b0c231618eae6f4965c769f55c4606ebac676c1749be6a8c4a3
completion:
  status: COMPLETED
  attempt_num: 3
  receipt_id: rcpt_6cf75ec54d4c
  commit_sha: 797b7d97688780599c682b912222af0ddb0e3839
  files_modified:
  - apps/src/__tests__/cockpit.test.tsx
  - apps/src/__tests__/hardening.test.tsx
  - apps/src/cockpit/CockpitApp.tsx
  - apps/src/cockpit/types.ts
  - apps/src/shared/styles.css
  verification_summary: 'npm run agy:build && npx tsc --noEmit && npx eslint "src/agy/state/prefs-store.ts"
    "src/agy/tools/app-only.ts" && npm run agy:test: Duration  1.45s (transform 933ms,
    setup 0ms, import 1.88s, tests 2.07s, environment 1.77s)'
  out_of_scope_findings: []
  escalation_request: null
  decisions_made: []
  dead_ends: []
---

# WO-07.2 — Cockpit Tasks & Logs UX Overhaul

## 1. Objective & Scope
Refactor the Cockpit Tasks & Logs UX across `apps/src/cockpit/types.ts`, `apps/src/cockpit/CockpitApp.tsx`, `apps/src/shared/styles.css`, `apps/src/__tests__/cockpit.test.tsx`, and `apps/src/__tests__/hardening.test.tsx` so:
1. The detached top-level `Logs` tab is removed; logs are attached to the `Tasks` view (and side-by-side in wide `global` mode), while `focus: "logs"` remains backwards-compatible by activating `tasks` and focusing/revealing the attached Task Log inspector.
2. Tasks without any log source omit the `Log` button.
3. A persisted `Has logs` checkbox (`hasLogsOnly`) filters the Task Stream to commands/tasks with log sources.
4. `Auto-track` and initial task selection prioritize tasks with logs or running status so logless scans (e.g., `pio device list --json-output`) never steal focus from active/previous build/flash/test/serial logs.
5. A compact **Saved workspace logs** selector lets users browse previous workspace logs, selecting a task with `logPaths` (or choosing a saved log) auto-loads its redacted tail inline via `pio_app_read_log_tail`, and `Open Full Log` is only rendered when a saved log file or buffered lines actually exist.
6. Crisp `14x14` inline React `<svg>` task-type and source icons (`data-icon="<kind>"`, zero external deps, zero `dangerouslySetInnerHTML`) are rendered on command headers and task rows with subtle status dot / color accents.

## 2. Technical Specification

### 2.1 `apps/src/cockpit/types.ts`
1. **Prefs & Saved Log Types**:
   - Add `hasLogsOnly?: boolean;` to `CockpitPrefs` (with inline doc comment matching house style).
   - Add `CockpitSavedLogFile` interface:
     ```ts
     export interface CockpitSavedLogFile {
       path: string;
       name: string;
       category: string;
       sizeBytes: number;
       mtimeMs: number;
     }
     ```
   - Add `savedLogs?: CockpitSavedLogFile[];` to `CockpitHydrationPayload`.
2. **Focus Normalization & Parsing**:
   - Keep `CockpitFocusTab` backwards-compatible with `"logs"` inputs (or normalize `"logs"` via helper `normalizeCockpitFocusTab(value: unknown): "tasks" | "devices" | "config" | undefined` while keeping `isCockpitFocusTab` recognizing `"tasks" | "logs" | "devices" | "config"`).
   - Add `parseCockpitPrefs` (or ensure `normalizePrefs` validates `hasLogsOnly` as `boolean` when present, `autoTrack` as `boolean`, `sourceFilter` as `string`, `activeWorkspace` as `string`, etc., preserving existing fields cleanly) and export `parseCockpitPrefs` so both `parseCockpitPayload` and `parseSavePrefsResult` use it cleanly.
   - Add `normalizeSavedLogs(raw: unknown): CockpitSavedLogFile[]` and parse optional `savedLogs` in `parseCockpitPayload` when `Array.isArray(raw.savedLogs)`.

### 2.2 `apps/src/cockpit/CockpitApp.tsx`
1. **Remove Detached Top-Level `Logs` Tab**:
   - Top-level tab buttons in `<nav className="agy-cockpit-tabs" role="tablist">` are strictly:
     - `Tasks (${filteredCommands.length})` (`id: "tasks"`)
     - `Devices (${devices.length})` (`id: "devices"`)
     - `Config` (`id: "config"`)
   - Remove `{ id: "logs", label: "Logs" }`.
   - Maintain `activeTab` state across `"tasks" | "devices" | "config"`.
   - When `focus === "logs"` arrives via `toolInput` or `applyHydrationPayload`, normalize to `activeTab = "tasks"` and reveal/focus the attached Task Log panel (`cockpit-panel-logs`, e.g. via a ref + `scrollIntoView` / `focus({ preventScroll: true })` guarded cleanly in JSDOM where `scrollIntoView` may not exist).
   - Update `cockpit-panel-logs` ARIA attributes cleanly (it is attached to the Tasks view rather than an independent `cockpit-tab-logs` tabpanel, so remove broken `aria-labelledby="cockpit-tab-logs"` and mark `data-panel="logs"` and `data-active={activeTab === "tasks" ? "true" : "false"}` with `agy-cockpit-panel--active` whenever `activeTab === "tasks"`).
2. **Shared Log-Presence Helpers & Hiding `Log` Buttons**:
   - Add helper `taskHasLogSource(task: CockpitTaskRecord, taskLogs: Record<string, TaskLogBuffer>): boolean` returning `true` iff `(Boolean(task.logPaths && task.logPaths.length > 0))` OR `(Boolean(taskLogs[task.taskId]?.lines.length))` OR `(task.status === "running")`.
   - Add helper `commandHasLogSource(cmd: CockpitCommandRecord, taskLogs: Record<string, TaskLogBuffer>): boolean` (for taskless command rows: `(taskLogs[cmd.id]?.lines.length ?? 0) > 0 || cmd.status === "running"`; for commands with subtasks: `cmd.tasks.some((t) => taskHasLogSource(t, taskLogs))`).
   - Add helper `commandHasLogsOrRunning(cmd: CockpitCommandRecord, taskLogs: Record<string, TaskLogBuffer>): boolean` returning `true` if `cmd.status === "running"` OR `(cmd.tasks.length === 0 && (taskLogs[cmd.id]?.lines.length ?? 0) > 0)` OR `cmd.tasks.some((t) => taskHasLogSource(t, taskLogs))`.
   - For subtask rows, ONLY render the `Log` button when `taskHasLogSource(task, taskLogs)` is `true`.
   - For taskless command rows (`cmd.tasks.length === 0`), ONLY render the `Log` button when `(taskLogs[cmd.id]?.lines.length ?? 0) > 0 || cmd.status === "running"`.
   - Clicking `Log` selects that task (`handleSelectTask(...)`), clears any manual saved-log override, ensures `activeTab` is `"tasks"`, triggers auto-loading its saved tail if needed, and focuses/scrolls the attached Task Log panel (`cockpit-panel-logs`) rather than switching to a detached tab.
3. **Persisted `Has logs` Filter (`hasLogsOnly`)**:
   - Read `const hasLogsOnly = prefs.hasLogsOnly ?? false;`.
   - Add a `Has logs` checkbox (`aria-label="Only show tasks with logs"`) in `.agy-cockpit-controls` alongside `Source` and `Auto-track`, calling `persistPrefsAndRefresh({ hasLogsOnly: nextHasLogsOnly }, activeProjectDir)` on change (with optimistic `setPrefs` update matching `handleAutoTrackToggle`).
   - When computing `filteredCommands`:
     - First filter by `sourceFilter` (`all` | `agent` | `dashboard`).
     - When `hasLogsOnly` is `true`, exclude commands where `!commandHasLogsOrRunning(cmd, taskLogs)`, and for matching commands with `cmd.tasks.length > 0`, filter `cmd.tasks` to only tasks satisfying `taskHasLogSource(t, taskLogs)`.
     - Ensure `activeSelection` uses `filteredCommands` first when `hasLogsOnly` (or `sourceFilter !== "all"`) is active, falling back cleanly when needed.
4. **Smarter `Auto-track` & Initial Task Selection**:
   - Update `resolveTaskSelection(commands, currentSelectedId, explicitTaskId, autoTrack, prevTopCommandId, taskLogs)`:
     - If `explicitTaskId` is non-empty, return it.
     - If `autoTrack && nextTopCommandId !== null && prevTopCommandId !== null && nextTopCommandId !== prevTopCommandId`: ONLY jump selection to `commands[0]`'s first log-bearing/running target (or `targets[0]`) if `commandHasLogsOrRunning(commands[0], taskLogs)` is `true`! If `commands[0]` is a logless completed command (e.g. `pio device list --json-output` with `status: "success"`, `logPaths: undefined`), keep `currentSelectedId` if still present in `targets`!
     - If `currentSelectedId` is present in `targets`, keep it.
     - Otherwise (initial selection with no `explicitTaskId` and no valid `currentSelectedId`): pick the first target in `targets` that satisfies `(target.task ? taskHasLogSource(target.task, taskLogs) : ((taskLogs[target.command.id]?.lines.length ?? 0) > 0 || target.command.status === "running"))`, falling back to `targets[0].targetId` only if no target has logs/running status.
5. **Saved Previous Logs Browser, Auto Tail Loading, & `Open Full Log` Gating**:
   - Track `savedLogs` state (`CockpitSavedLogFile[]`, updated from `applyHydrationPayload` when `payload.savedLogs !== undefined`, cleared on workspace change when `forceApply` or workspace switch occurs if absent).
   - Track `selectedSavedLogPath: string` (default `""`, meaning `"Follow selected task"`). Clear `selectedSavedLogPath` when switching workspace or when explicitly selecting a task (`handleSelectTask`) or clicking `Log` on a task.
   - Render a compact **Saved logs** `<select>` (`aria-label="Saved workspace logs"`) in the attached Task Log inspector header when `savedLogs.length > 0`:
     - Default `<option value="">Follow selected task</option>`.
     - One `<option key={entry.path} value={entry.path}>` per saved log, labeled cleanly with category, name, and compact size (e.g. `[${entry.category}] ${entry.name} (${formatCompactBytes(entry.sizeBytes)})`).
   - Compute active log context:
     - When `selectedSavedLogPath` is non-empty (and exists in `savedLogs` or was explicitly chosen), `activeLogPath = selectedSavedLogPath`, `activeLogLines` comes from a per-path cache (`savedLogContents[selectedSavedLogPath]`), and `activeLogLabel` reflects the saved file.
     - Otherwise (following selected task): `activeLogPath = selectedLogPath` (`selectedTask?.logPaths?.[0]`), `activeLogLines = effectiveTaskId ? (taskLogs[effectiveTaskId]?.lines ?? []) : []`.
   - **Automatic saved-tail loading via `pio_app_read_log_tail`**:
     - Dedupe in-flight requests via a ref (`inFlightTailKeysRef: Set<string>`) and avoid re-fetching already loaded keys (`loadedTailKeysRef: Set<string>`) so repeated renders/polls do not spam `pio_app_read_log_tail`.
     - When following a task (`!selectedSavedLogPath`) and `selectedLogPath` is defined and `(taskLogs[effectiveTaskId]?.lines.length ?? 0) === 0` (and `effectiveTaskId` is defined and app is connected), automatically enqueue via `queue.enqueueInteractive(() => app.callServerTool({ name: "pio_app_read_log_tail", arguments: { taskId: selectedTask?.taskId, commandId: selectedCommand?.id, projectDir: activeProjectDir ?? undefined, logPath: selectedLogPath } }))` and populate `taskLogs[effectiveTaskId]` (preserving `cursor` if already present, splitting lines cleanly) so the Task Log viewer renders the saved log inline!
     - When `selectedSavedLogPath` is non-empty and not yet loaded in `savedLogContents[selectedSavedLogPath]`, automatically enqueue via `queue.enqueueInteractive` calling `pio_app_read_log_tail({ logPath: selectedSavedLogPath, projectDir: activeProjectDir ?? undefined })` and store the returned lines/metadata in `savedLogContents`.
   - **`Open Full Log` Gating & Empty State**:
     - `const hasActiveLog = Boolean(activeLogPath || activeLogLines.length > 0);`
     - ONLY render the `Open Full Log` button when `hasActiveLog` is `true`! (When `hasActiveLog` is `false`, do not render `Open Full Log` at all, preventing empty `"In-memory tracker buffer"` drawers.)
     - When `Open Full Log` is clicked with `activeLogPath` (including a chosen saved log or task `selectedLogPath`), pass `activeLogPath` to `openWorkspaceFile(app, activeLogPath)` and fall back to `readTailIntoDrawer({ taskId, commandId, projectDir, logPath: activeLogPath })` as before.
     - When `hasActiveLog` is `false`, show `emptyLabel` `"No logs recorded for this task."` (or `"Select a task or saved log to inspect output."` when no task and no saved log is selected).
6. **Task-Type & Source Inline SVG Icons (`CockpitApp.tsx`, `styles.css`)**:
   - Restore visual task-type & source icons using pure inline React `<svg>` elements (`width={14}`, `height={14}`, `viewBox="0 0 16 16"`, `fill="none"`, `stroke="currentColor"`, `strokeWidth={1.6}`, `strokeLinecap="round"`, `strokeLinejoin="round"`, `aria-hidden="true"`, `data-icon="<kind>"`), strictly preserving `default-src 'none'` CSP and zero `dangerouslySetInnerHTML`.
   - Derive icon kind cleanly via a shared helper `resolveCommandIconKind(toolName?: string, commandDesc?: string, taskType?: string)` mapping:
     - `build` (`pio_build` / `build`): tool / wrench icon (`data-icon="build"`)
     - `upload` (`pio_flash` / `upload` / `flash`): upload arrow icon (`data-icon="upload"`)
     - `test` (`pio_test` / `test`): flask / test icon (`data-icon="test"`)
     - `check` (`pio_check` / `check`): check-square icon (`data-icon="check"`)
     - `clean` (`pio_clean` / `clean`): clear / brush-x icon (`data-icon="clean"`)
     - `monitor` (`pio_serial_monitor`, `pio_serial_write`, `monitor`, `serial`): terminal / monitor icon (`data-icon="monitor"`)
     - `device` (`pio_devices` / `device`): USB plug icon (`data-icon="device"`)
     - `project` (`pio_boards`, `pio_project_context`, `pio_project_init`): board / folder icon (`data-icon="project"`)
     - `package` (`pio_libraries`, `pio_manage_packages`): book / package icon (`data-icon="package"`)
     - `diagnostics` (`pio_decode_backtrace`, `pio_size_report`, `pio_partition_table`, `pio_partition_compare`, `pio_pin_audit`, `pio_telemetry_profile`, `debug`): pulse / waveform icon (`data-icon="diagnostics"`)
     - `status` (`pio_task_status`, `pio_task_control`): clock / lock icon (`data-icon="status"`)
     - fallback: generic gear/command icon (`data-icon="command"`)
   - Render the command icon alongside the command header description (`cmd.mcpToolName`, `cmd.commandDesc`, first task's `type`) and task icon inside each subtask/task row (`task.type`, `cmd.mcpToolName`, `cmd.commandDesc`).
   - Also render a compact `14x14` source icon on each command header (`cmd.source === "dashboard"` -> desktop/dashboard icon `data-icon="dashboard"`; otherwise `cmd.source === "agent"` -> robot/agent icon `data-icon="agent"`).

### 2.3 `apps/src/shared/styles.css`
1. Ensure `.agy-cockpit-panel--logs` is displayed whenever `activeTab === "tasks"` (via `.agy-cockpit-panel--active`) in narrow `< 720px` `aux_pane` mode (hidden when viewing `Devices` or `Config`), and displayed side-by-side in column 2 in wide `>= 720px` / `global` split-pane layout (`@container cockpit (min-width: 720px)` and `@supports not (container-type: inline-size)` fallback).
2. Add clean styling for the saved logs `<select>` (`.agy-log-browser-select` or `.agy-cockpit-log-select`) and attached Task Log header layout without breaking existing compact spacing or theme variables.
3. Add subtle CSS styling for inline task/source icons (`.agy-task-icon`, `.agy-source-icon`) and status dot / color accents (`.agy-status-dot`, running/upload/success/error accents) using host CSS custom properties with crisp dark/light fallbacks so task states read at a glance.

### 2.4 `apps/src/__tests__/cockpit.test.tsx` & `apps/src/__tests__/hardening.test.tsx`
1. Update existing tab assertions:
   - Verify top-level tabs are `Tasks (...)`, `Devices (...)`, `Config` and `screen.queryByRole("tab", { name: "Logs" })` is `null`.
   - In the `focus: "logs"` test (`cockpit.test.tsx`), verify `Tasks` tab is active (`aria-selected="true"`), `#cockpit-panel-logs` has `data-active="true"`, and `task-stm-2` is selected.
   - Update existing `pio_app_read_log_tail` tests in `cockpit.test.tsx` and `hardening.test.tsx` to account cleanly for automatic saved-tail loading on tasks with `logPaths` (e.g., verify initial auto-load populates the inline Task Log viewer, `toggle-aux-pane` still fires on `Open Full Log` without duplicate `read_log_tail`, and drawer fallback fires on `isError` / `-32601`; in the buffered-task `task-mon-1` test, deliver buffered lines via `pio_app_poll_delta` or verify `Open Full Log` opens the drawer once buffered lines exist).
2. Add new tests in `apps/src/__tests__/cockpit.test.tsx` (and `hardening.test.tsx` where appropriate):
   - **`Log` button omission**: A logless completed command/task (e.g. `pio device list --json-output`, `status: "success"`, no `logPaths`, no buffered lines) renders without a `Log` button, while a task with `logPaths` or buffered lines renders its `Log` button.
   - **`Has logs` filter**: Checking `Only show tasks with logs` (`Has logs`) filters out logless tasks/commands and calls `pio_app_save_prefs({ hasLogsOnly: true })`.
   - **Smart `Auto-track`**: When `autoTrack: true` and a new top command arrives in delta/snapshot that is logless & completed (e.g., `pio device list --json-output`), selection stays on the previously selected build/flash/test/serial task instead of jumping to the device scan.
   - **Auto-loading & Saved logs browser + `Open Full Log` gating**:
     - Selecting a task with `logPaths` (and empty buffer) auto-loads its content inline via `pio_app_read_log_tail`.
     - Choosing an entry in `Saved workspace logs` loads that file via `pio_app_read_log_tail` and displays it inline, and `Open Full Log` opens that saved log path.
     - Selecting a logless completed task hides `Open Full Log` and renders `"No logs recorded for this task."`.
   - **Task-Type & Source Icons**: Verify command/task rows render the expected `data-icon` inline `<svg>` elements (`build`, `upload`, `monitor`, `device`, `agent`, `dashboard`) with zero `dangerouslySetInnerHTML`.
   - Maintain 0 `dangerouslySetInnerHTML`, XSS-safe `SafeAnsiLog` rendering, and `< 1.2 MB` `cockpit.html` bundle size.

## 3. Verification & Acceptance
- Run `npm run agy:build && npx tsc --noEmit && npx eslint "src/agy/state/prefs-store.ts" "src/agy/tools/app-only.ts" && npm run agy:test`.
- Run `~/.local/bin/pa wo verify WO-07.2`.

## Completion Report
_No completion report recorded._
