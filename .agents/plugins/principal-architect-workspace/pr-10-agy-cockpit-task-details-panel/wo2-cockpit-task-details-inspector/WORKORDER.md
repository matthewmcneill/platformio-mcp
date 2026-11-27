---
schema_version: 1
wo_id: WO-10.2
pr_id: PR-10
title: Render collapsible Task Details inspector and clickable Log Files chips in
  Cockpit Panel 2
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
verification_command: npm run agy:build && npx tsc --noEmit && npx eslint "src/agy/tools/app-only.ts"
  "src/agy/tools/workbench.ts" && npm run agy:test
max_attempts: 5
max_structural_failures: 2
spec_hash: dece3d90d17b321a8cf602fb0cfbdf186dce8b71645d76bd3a98d75c833e17d3
completion:
  status: COMPLETED
  attempt_num: 2
  receipt_id: rcpt_48ee7d2d9793
  commit_sha: a60000696d2aa7cfa10248ffc02fdc5b6ea24b37
  files_modified:
  - apps/src/__tests__/cockpit.test.tsx
  - apps/src/__tests__/hardening.test.tsx
  - apps/src/cockpit/CockpitApp.tsx
  - apps/src/cockpit/types.ts
  - apps/src/shared/styles.css
  verification_summary: 'npm run agy:build && npx tsc --noEmit && npx eslint "src/agy/tools/app-only.ts"
    "src/agy/tools/workbench.ts" && npm run agy:test: Duration  1.76s (transform 1.02s,
    setup 0ms, import 1.99s, tests 2.43s, environment 1.71s)'
  out_of_scope_findings: []
  escalation_request: null
  decisions_made: []
  dead_ends: []
---

# WO-10.2 — Cockpit Task Details Inspector & Clickable Log Files

## 1. Objective & Scope
Upgrade Cockpit Panel 2 (`#cockpit-panel-logs`) into a full Task Details + Log Output inspector across `apps/src/cockpit/types.ts`, `apps/src/cockpit/CockpitApp.tsx`, `apps/src/shared/styles.css`, `apps/src/__tests__/cockpit.test.tsx`, and `apps/src/__tests__/hardening.test.tsx`, surfacing `mcpRequest`, `mcpResponse`, CLI `commandDesc`, `pid`, `port`, `exitCode`, error callouts, and clickable per-file `Log Files` chips while keeping zero `dangerouslySetInnerHTML` and staying strictly under `cockpit.html` bundle size ceilings (`< 1.2 MB` raw, `< 220 KiB` gzip).

## 2. Technical Specification

### 2.1 `apps/src/cockpit/types.ts`
1. Extend `CockpitTaskRecord`:
   - Add `commandDesc?: string; // Exact CLI command recorded for the task`
   - Add `pid?: number; // OS process ID when recorded`
   - Update `normalizeTaskRecord` to preserve `commandDesc` (when `typeof raw.commandDesc === "string"`) and `pid` (when `typeof raw.pid === "number" && Number.isFinite(raw.pid)`).
2. Extend `CockpitCommandRecord`:
   - Add `mcpRequest?: unknown; // Secret-redacted, bounded MCP tool request arguments`
   - Add `mcpResponse?: unknown; // Secret-redacted, bounded MCP tool response payload`
   - Update `normalizeCommands` to preserve `mcpRequest` (when `item.mcpRequest !== undefined`) and `mcpResponse` (when `item.mcpResponse !== undefined`).

### 2.2 `apps/src/cockpit/CockpitApp.tsx`
1. **Pure Formatting & Collection Helpers**:
   - `formatCliCommand(raw?: string): string | undefined`: strips leading `PIO Task: ` prefix if present (`raw.replace(/^PIO Task:\s*/, "").trim()`) and returns `undefined` if empty.
   - `formatDetailTimestamp(epochMs?: number): string | undefined`: formats positive finite epoch ms into a readable local date/time string (`new Date(epochMs).toLocaleString()` inside `try/catch`); returns `undefined` if non-finite or `<= 0`.
   - `formatDetailPayload(value: unknown): { text: string; truncated: boolean } | null`:
     - If `value === undefined`, return `null`.
     - If `value` is a record with `truncated === true` and `typeof value.preview === "string"`, return `{ text: value.preview, truncated: true }`.
     - If `typeof value === "string"`, return `value.length > 0 ? { text: value, truncated: value.endsWith("... [truncated]") } : null`.
     - Otherwise serialize via `JSON.stringify(value, null, 2)` inside `try/catch` (falling back to `String(value)`), returning `{ text, truncated: false }`.
     - Pure React text rendering only — ZERO `dangerouslySetInnerHTML`.
   - `collectCommandLogPaths(selectedTask: CockpitTaskRecord | null, selectedCommand: CockpitCommandRecord | null): string[]`: deduplicates all non-empty `logPaths` across `selectedTask?.logPaths` first, then any additional `logPaths` across `selectedCommand?.tasks`.
   - Helper for extracting basename cleanly across POSIX/Windows separators (`path.split(/[\\/]/).pop() || path`).
2. **State & Per-File Log Opening**:
   - Add `const [detailsExpanded, setDetailsExpanded] = useState(true);`.
   - Add `handleOpenSpecificLog = async (logPath: string) => { ... }` using the exact same `openWorkspaceFile(app, logPath)` -> `readTailIntoDrawer({ taskId: isViewingSavedLog ? undefined : selectedTask?.taskId, commandId: isViewingSavedLog ? undefined : selectedCommand?.id, projectDir: activeProjectDir ?? undefined, logPath })` fallback pattern as `handleOpenFullLog`, managing `isOpeningLog`, `logOpenNotice`, and `actionError` with `isMountedRef.current` guards.
3. **Panel 2 (`#cockpit-panel-logs`, keeping `id="cockpit-panel-logs"` and `data-panel="logs"`)**:
   - **Header**:
     - Heading `<h2 className="agy-panel-title">{isViewingSavedLog ? "Saved Log" : "Task Details"}</h2>`.
     - When `isViewingSavedLog`: keep `activeSavedLogEntry.category` and filename/path badges.
     - When `!isViewingSavedLog`: keep selected `effectiveTaskId` badge (`<span className="agy-badge agy-mono">{effectiveTaskId}</span>`), add `<CopyTaskIdButton taskId={effectiveTaskId} copied={copiedTaskId === effectiveTaskId} onCopy={(id) => void handleCopyTaskId(id)} />` next to it when `effectiveTaskId` is present, and keep `selectedTaskStatus` badge.
     - Keep `Saved logs` `<select aria-label="Saved workspace logs">` and `Open Full Log` button (gated by `hasActiveLog`).
   - **Task Details section** (`<div className="agy-task-details" role="region" aria-label="Task Details">`) rendered when `!isViewingSavedLog && selectedCommand`:
     - `.agy-detail-header` with section label/title and a compact toggle button (`type="button"`, `className="agy-btn agy-btn--xs"`, `aria-expanded={detailsExpanded}`, label `detailsExpanded ? "Hide details" : "Show details"`).
     - When `detailsExpanded` is `true`:
       - **Execution Metadata grid (`.agy-detail-grid`)** rendering non-empty `.agy-detail-item` entries (`.agy-detail-label` + `.agy-detail-value`) for:
         - `Command`: `selectedCommand.commandDesc`
         - `Tool`: `selectedCommand.mcpToolName`
         - `Source`: `selectedCommand.source`
         - `Started`: `formatDetailTimestamp(selectedCommand.timestamp)`
         - `CLI Command`: `formatCliCommand(selectedTask?.commandDesc)`
         - `Port`: `selectedTask?.port`
         - `PID`: `selectedTask?.pid !== undefined ? String(selectedTask.pid) : undefined`
         - `Exit Code`: `selectedTask?.exitCode !== undefined ? String(selectedTask.exitCode) : undefined`
         - `Command ID`: `selectedTask && selectedCommand.id !== selectedTask.taskId ? selectedCommand.id : undefined`
       - **Error callout** (`.agy-error-note`) when `selectedTask?.error || selectedCommand?.error` is present (rendered once inside Task Details when `selectedCommand` is present, or above Log Output if viewing without `selectedCommand` so errors are never duplicated).
       - **Attached Log Files row (`.agy-detail-logs`)** when `attachedLogPaths.length > 0`: renders `Log Files` label + a clickable button chip (`.agy-btn agy-btn--xs agy-detail-log-chip`) for each unique path (`basename`, `title={logPath}`, `aria-label={\`Open log file \${basename}\`}`, `disabled={!isConnected || isOpeningLog}`, calling `void handleOpenSpecificLog(logPath)`).
       - **Parameters Sent** block (`.agy-detail-block`) when `formattedRequest = formatDetailPayload(selectedCommand.mcpRequest)` is non-null: `.agy-detail-block-header` with `Parameters Sent` (and `<span className="agy-badge agy-badge--warning">Truncated</span>` if `formattedRequest.truncated`) + `<pre className="agy-detail-pre">{formattedRequest.text}</pre>`.
       - **Response Received** block (`.agy-detail-block`) when `formattedResponse = formatDetailPayload(selectedCommand.mcpResponse)` is non-null: `.agy-detail-block-header` with `Response Received` (and `<span className="agy-badge agy-badge--warning">Truncated</span>` if `formattedResponse.truncated`) + `<pre className="agy-detail-pre">{formattedResponse.text}</pre>`.
   - **Log Output subsection (`.agy-detail-log-section`)**:
     - `.agy-detail-log-subheader` with `Log Output` heading and `<span className="agy-badge">Last {LIVE_TAIL_MAX_LINES} lines</span>`.
     - Active log path `.agy-log-meta-row` when `activeLogPath` is present.
     - Fallback `.agy-error-note` only when `!isViewingSavedLog && !selectedCommand && (selectedTask?.error || selectedCommand?.error)` (avoiding duplicate error boxes).
     - `<SafeAnsiLog text={activeLogText} maxLines={LIVE_TAIL_MAX_LINES} className="agy-cockpit-live-log" emptyLabel={...} />` preserving existing empty labels (`"Loading saved log output..."`, `"No logs recorded for this task."`, `"Select a task or saved log to inspect output."`).

### 2.3 `apps/src/shared/styles.css`
1. Add compact theme-variable styles using existing CSS custom properties (`--agy-bg-*`, `--agy-border-*`, `--agy-text-*`, `--agy-font-mono`, `--agy-radius-*`) for:
   - `.agy-task-details`
   - `.agy-detail-header`
   - `.agy-detail-grid`, `.agy-detail-item`, `.agy-detail-label`, `.agy-detail-value`
   - `.agy-detail-block`, `.agy-detail-block-header`
   - `.agy-detail-pre` (`max-height: 160px`, `overflow: auto`, `white-space: pre-wrap`, `word-break: break-word`)
   - `.agy-detail-logs`, `.agy-detail-log-chip`
   - `.agy-detail-log-section`, `.agy-detail-log-subheader`
2. Zero external fonts or remote assets.

### 2.4 `apps/src/__tests__/cockpit.test.tsx` & `apps/src/__tests__/hardening.test.tsx`
1. Ensure all existing tests continue to pass cleanly.
2. Add tests in `apps/src/__tests__/cockpit.test.tsx` verifying:
   - Clicking a task displays full Task Details (`mcpToolName`, stripped CLI `commandDesc`, `pid`, `port`, `exitCode`, `Parameters Sent`, `Response Received`, including `{ truncated: true, preview }` `Truncated` badge).
   - Clicking a logless MCP task (with `mcpRequest` and `mcpResponse`, `tasks: []`) displays full request/response details while hiding `Open Full Log` and showing `"No logs recorded for this task."`.
   - Multi-log tasks render clickable `Log Files` chips for all unique paths, and clicking a specific chip calls `com.google.antigravity/toggle-aux-pane` for that exact `file://` URI and falls back to `pio_app_read_log_tail({ logPath, ... })` on `isError: true`.
   - `Hide details` / `Show details` collapses and re-expands details without hiding `Log Output`.
3. Add XSS hardening test in `apps/src/__tests__/hardening.test.tsx` confirming `<script>alert(1)</script>`, `<img src=x onerror=alert(1)>`, and `javascript:` payloads inside `mcpRequest`, `mcpResponse`, and `task.commandDesc` render strictly as inert text (`assertNoDomXss(container)`).

## 3. Verification & Acceptance
- Run `npm run agy:build && npx tsc --noEmit && npx eslint "src/agy/tools/app-only.ts" "src/agy/tools/workbench.ts" && npm run agy:test`.
- Verify `cockpit.html < 1.2 MB` raw and `< 220 KiB` gzip, `0` runtime `dangerouslySetInnerHTML` in `apps/src/`, and strictly 4-file Option-2 `src/core/` diff.
- Stamp verification receipt via `~/.local/bin/pa wo verify WO-10.2 --command 'npm run agy:build && npx tsc --noEmit && npx eslint "src/agy/tools/app-only.ts" "src/agy/tools/workbench.ts" && npm run agy:test'`.

## Completion Report
_No completion report recorded._
