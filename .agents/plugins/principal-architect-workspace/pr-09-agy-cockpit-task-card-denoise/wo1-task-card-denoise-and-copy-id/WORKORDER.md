---
schema_version: 1
wo_id: WO-09.1
pr_id: PR-09
title: De-noise Cockpit Task Stream cards, flatten 0/1-task items, and add Copy Task
  ID button
complexity: standard
status: COMPLETED
allowed_files:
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
- apps/src/cockpit/types.ts
- apps/src/shared/bridge.ts
- apps/src/shared/safe-ansi.tsx
- apps/src/shared/theme.ts
- package.json
- vitest.config.ts
required_skills:
- house-style-docs
- mcp-app-development
verification_command: npm run agy:build && npx tsc --noEmit && npm run agy:test
max_attempts: 5
max_structural_failures: 2
spec_hash: 96df5defdcc149b36706dfed9933a32e1914eba75263ebf46b448ce79c64f640
completion:
  status: COMPLETED
  attempt_num: 3
  receipt_id: rcpt_4a05a03425b5
  commit_sha: 27603e355ac2161efd9d77bfd305606c1f57c780
  files_modified:
  - apps/src/__tests__/cockpit.test.tsx
  - apps/src/__tests__/hardening.test.tsx
  - apps/src/cockpit/CockpitApp.tsx
  - apps/src/shared/styles.css
  verification_summary: 'npm run agy:build && npx tsc --noEmit && npm run agy:test:
    Duration  1.63s (transform 1.00s, setup 0ms, import 1.90s, tests 2.26s, environment
    1.86s)'
  out_of_scope_findings: []
  escalation_request: null
  decisions_made: []
  dead_ends: []
---

# WO-09.1 — De-noise Cockpit Task Stream Cards & Add Copy Task ID Button

## 1. Objective & Scope
De-noise the Cockpit `Task Stream` list across `apps/src/cockpit/CockpitApp.tsx`, `apps/src/shared/styles.css`, `apps/src/__tests__/cockpit.test.tsx`, and `apps/src/__tests__/hardening.test.tsx` without altering `apps/src/cockpit/types.ts` or any server/core files:
1. Flatten 0-task and 1-task commands (`cmd.tasks.length <= 1`) into a single selectable `.agy-command-group--flat` card with zero nested `.agy-subtask-list` or `.agy-task-row`.
2. Collapse nominal `success` (`exitCode === undefined || exitCode === 0`) to dot-only status (`formatCompactStatusBadge` returns `null`), reserving compact badges for non-nominal states (`running`, `error`, `failed`, `terminated`) and non-zero exit codes (`error · exit 2` / `exit 2`).
3. Replace bordered `agent`/`dashboard` text badges and raw `taskId` row text with an icon-only `.agy-source-glyph` tooltip, quiet `port · mcpToolName` metadata (`.agy-command-submeta`), and a 1-click **Copy task ID** button on every card and multi-step row, while keeping the selected `taskId` badge in `#cockpit-panel-logs` unchanged.
4. Keep multi-step commands (`cmd.tasks.length > 1`) lightweight with `.agy-task-row--step` rows (plain `.agy-step-type`, optional `.agy-step-meta`, non-nominal badge only, Copy task ID button, and log-gated `Log` button).

## 2. Technical Specification

### 2.1 `apps/src/cockpit/CockpitApp.tsx`
1. **CSP-Safe Copy & Copied Icons (`CockpitTaskIconKind` & `TaskIcon`)**:
   - Extend `CockpitTaskIconKind` with `"copy" | "copied"`.
   - Extend `TaskIcon` (`14x14`, `viewBox="0 0 16 16"`, `aria-hidden="true"`, `data-icon="copy"` / `data-icon="copied"`) with pure inline SVG paths:
     - `"copy"`: overlapping clipboard/document rects/paths.
     - `"copied"`: checkmark path (`<path d="m3.5 8.5 3 3 6-6.5" />` or similar crisp check icon).
   - Zero `dangerouslySetInnerHTML`, zero external URLs or fonts.
2. **Compact Formatting Helpers**:
   - `formatCompactStatusBadge(status: string, exitCode?: number): string | null`:
     - Normalize `status` via `const normalizedStatus = status.trim().toLowerCase()`.
     - If `normalizedStatus === "success"` and `(exitCode === undefined || exitCode === 0)`, return `null` (hides both `success` pill and `exit 0` pill).
     - If `exitCode !== undefined && exitCode !== 0`, return `normalizedStatus === "success" ? \`exit \${exitCode}\` : \`\${normalizedStatus || status} · exit \${exitCode}\``.
     - Otherwise return `normalizedStatus || status` (e.g., `"running"`, `"error"`, `"failed"`, `"terminated"`).
   - `buildQuietMetaParts(parts: Array<string | undefined>): string`:
     - Trim each entry, filter out empty/undefined entries, and join with `" · "`.
3. **Copy Task ID State, Timer Cleanup & Clipboard Fallback**:
   - Add `const [copiedTaskId, setCopiedTaskId] = useState<string | null>(null);` and `const copyResetTimerRef = useRef<number | null>(null);`.
   - Clear `copyResetTimerRef.current` in a `useEffect` unmount cleanup (and before setting a new timer).
   - Add `handleCopyTaskId = useCallback(async (taskId: string) => { ... }, [])`:
     - Attempt `navigator.clipboard?.writeText(taskId)` inside `try/catch`.
     - If `navigator.clipboard?.writeText` is unavailable or rejects, fall back to creating a hidden `<textarea>` (`readOnly`, `position: "fixed"`, `opacity: "0"`, `left: "-9999px"`, `value = taskId`), appending to `document.body`, selecting (`textarea.select()`), and running `document.execCommand("copy")` inside `try/catch` (removing the textarea in `finally`).
     - If either clipboard method succeeds, set `setCopiedTaskId(taskId)` and schedule `window.setTimeout(() => { if (isMountedRef.current) setCopiedTaskId(null); }, 1800)` tracked in `copyResetTimerRef`.
     - If both fail or `document` is unavailable, degrade gracefully without throwing or creating unhandled rejections.
4. **Flattened 0/1-Task Cards (`cmd.tasks.length <= 1`)**:
   - Compute:
     - `const singleTask = cmd.tasks.length === 1 ? cmd.tasks[0] : null;`
     - `const targetId = singleTask?.taskId ?? cmd.id;`
     - `const isSelected = effectiveTaskId === targetId;`
     - `const cardStatus = singleTask?.status ?? cmd.status;`
     - `const cardTone = getStatusTone(cardStatus);`
     - `const statusBadgeLabel = formatCompactStatusBadge(cardStatus, singleTask?.exitCode);`
     - `const hasLog = singleTask ? taskHasLogSource(singleTask, taskLogs) : commandHasLogSource(cmd, taskLogs);`
     - `const submeta = buildQuietMetaParts([singleTask?.port, cmd.mcpToolName]);`
   - Render `<li key={cmd.id} className={\`agy-command-group agy-command-group--flat \${isSelected ? "agy-command-group--selected" : ""}\`} data-task-id={targetId}>`:
     - Selectable main button:
       - `type="button"`, `className="agy-task-select-btn agy-task-card-main"`, `aria-current={isSelected ? "true" : undefined}`, `data-task-id={targetId}`, `title={\`Task ID: \${targetId}\`}`, `onClick={() => handleSelectTask(targetId)}`.
       - `.agy-command-heading`: single `<span className={\`agy-status-dot agy-status-dot--\${cardTone}\`} title={cardStatus} aria-hidden="true" />`, single `<TaskIcon kind={commandIconKind} className={\`agy-task-icon--\${commandIconKind}\`} />`, `<span className="agy-command-desc">{cmd.commandDesc}</span>`.
       - Optional `<div className="agy-command-submeta">{submeta}</div>` (or `<span>`) rendered **only** when `submeta` is non-empty (plain muted `11px` text, zero bordered pills, zero raw `taskId`, zero redundant `task.type` pill).
     - Trailing action/meta strip (`.agy-command-trailing`):
       - `<span className={\`agy-badge \${getStatusBadgeClass(cardStatus)}\`}>{statusBadgeLabel}</span>` **only** when `statusBadgeLabel !== null`.
       - Icon-only source glyph when `cmd.source` is present:
         `<span className="agy-source-glyph" title={\`Triggered by \${cmd.source}\`} aria-label={\`Triggered by \${cmd.source}\`}><SourceIcon source={cmd.source} className={cmd.source === "dashboard" ? "agy-source-icon--dashboard" : "agy-source-icon--agent"} /></span>` (no `.agy-badge` border and no `"agent"` / `"dashboard"` visible text).
       - `<span className="agy-muted-time">{timestampLabel}</span>` when `timestampLabel` is non-empty.
       - Copy task ID button:
         `<button type="button" className="agy-btn agy-btn--xs agy-btn--icon agy-copy-id-btn" data-copied={copiedTaskId === targetId ? "true" : "false"} aria-label={copiedTaskId === targetId ? \`Copied task ID \${targetId}\` : \`Copy task ID \${targetId}\`} title={copiedTaskId === targetId ? \`Copied \${targetId}\` : \`Copy task ID: \${targetId}\`} onClick={() => void handleCopyTaskId(targetId)}><TaskIcon kind={copiedTaskId === targetId ? "copied" : "copy"} /></button>`.
       - `Log` button **only** when `hasLog`:
         `<button type="button" className="agy-btn agy-btn--xs" aria-label={\`Inspect log for \${targetId}\`} onClick={() => { handleSelectTask(targetId); revealTaskLogPanel(); }}>Log</button>`.
   - Render **zero** `.agy-subtask-list` and **zero** `.agy-task-row` for 0-task and 1-task commands.
5. **Multi-Step Commands (`cmd.tasks.length > 1`)**:
   - Parent `<li key={cmd.id} className="agy-command-group">`:
     - `.agy-command-meta`:
       - Left (`.agy-command-header-left`):
         - `.agy-command-heading`: single `<span className={\`agy-status-dot agy-status-dot--\${cmdTone}\`} title={cmd.status} aria-hidden="true" />`, single `<TaskIcon kind={commandIconKind} className={\`agy-task-icon--\${commandIconKind}\`} />`, `<span className="agy-command-desc">{cmd.commandDesc}</span>`.
         - Optional `.agy-command-submeta` rendered only when `cmd.mcpToolName?.trim()` is non-empty.
       - Right (`.agy-command-trailing`):
         - `<span className={\`agy-badge \${getStatusBadgeClass(cmd.status)}\`}>{parentStatusBadgeLabel}</span>` **only** when `parentStatusBadgeLabel = formatCompactStatusBadge(cmd.status)` is non-null.
         - Icon-only `.agy-source-glyph` (`title={\`Triggered by \${cmd.source}\`}`, `aria-label={\`Triggered by \${cmd.source}\`}`) when `cmd.source` is present.
         - `<span className="agy-muted-time">{timestampLabel}</span>` when `timestampLabel` is non-empty.
     - Nested `<ul className="agy-subtask-list">`:
       - Each child `<li key={task.taskId} className={\`agy-task-row agy-task-row--step \${isSelected ? "agy-task-row--selected" : ""}\`} data-task-id={task.taskId}>`:
         - Selectable button (`type="button"`, `className="agy-task-select-btn"`, `aria-current={isSelected ? "true" : undefined}`, `data-task-id={task.taskId}`, `title={\`Task ID: \${task.taskId}\`}`, `onClick={() => handleSelectTask(task.taskId)}`):
           - `<span className={\`agy-status-dot agy-status-dot--\${taskTone}\`} title={task.status} aria-hidden="true" />`
           - `<span className="agy-step-type">{task.type}</span>` (plain text, no repeated `<TaskIcon>`, no bordered pill, no raw `taskId`)
           - Optional `<span className="agy-step-meta">{task.port}</span>` when `task.port?.trim()` is non-empty
           - `<span className={\`agy-badge \${getStatusBadgeClass(task.status)}\`}>{stepStatusBadgeLabel}</span>` **only** when `stepStatusBadgeLabel = formatCompactStatusBadge(task.status, task.exitCode)` is non-null.
         - Copy task ID button (`className="agy-btn agy-btn--xs agy-btn--icon agy-copy-id-btn"`, `data-copied={copiedTaskId === task.taskId ? "true" : "false"}`, `aria-label={copiedTaskId === task.taskId ? \`Copied task ID \${task.taskId}\` : \`Copy task ID \${task.taskId}\`}`, `title=...`, rendering `<TaskIcon kind={copiedTaskId === task.taskId ? "copied" : "copy"} />`).
         - `Log` button **only** when `taskHasLogSource(task, taskLogs)` (`aria-label={\`Inspect log for \${task.taskId}\`}`).
6. **Task Log Header Unchanged**:
   - Keep `#cockpit-panel-logs` selected `effectiveTaskId` badge and `selectedTaskStatus` badge unchanged.

### 2.2 `apps/src/shared/styles.css`
1. Add compact theme-variable styles for:
   - `.agy-command-group--flat` (horizontal flex row with clean gap and hover/focus polish)
   - `.agy-command-group--selected` (selected border `--agy-ring-primary` + `--agy-bg-info` tint)
   - `.agy-task-card-main` (vertical stack for `.agy-command-heading` + `.agy-command-submeta`)
   - `.agy-command-header-left` (vertical stack inside multi-step header)
   - `.agy-command-submeta` (`font-size: 11px`, `color: var(--agy-text-tertiary)`, `font-family: var(--agy-font-mono)`, subtle spacing, zero borders)
   - `.agy-command-trailing` (`display: inline-flex`, `align-items: center`, `gap: 6px`, `flex-wrap: wrap`, `margin-left: auto`)
   - `.agy-source-glyph` (borderless inline-flex icon container, muted `color: var(--agy-text-secondary)`)
   - `.agy-btn--icon` (compact square/icon padding for `14px` icon buttons)
   - `.agy-copy-id-btn` and `.agy-copy-id-btn[data-copied="true"]` (success color `--agy-text-success` / `--agy-bg-success` highlight when copied)
   - `.agy-task-row--step`, `.agy-step-type`, `.agy-step-meta` (lightweight multi-step child row styling without borders/pills around step labels).
2. Remove unused `.agy-task-id` and `.agy-source-badge` selectors if no longer referenced (keep `.agy-command-badges`, used in Hardware & Lock Custody). Zero external fonts or remote assets.

### 2.3 `apps/src/__tests__/cockpit.test.tsx` & `apps/src/__tests__/hardening.test.tsx`
1. Update existing assertions in `cockpit.test.tsx` that queried `.agy-task-id` or raw `task-*` text inside Task Stream rows (e.g. lines ~403, ~1994, ~2005, ~2007, ~2019, ~2129) to query `button[data-task-id="..."]` (and still verify selected `taskId` inside `#cockpit-panel-logs` where appropriate).
2. Add focused tests in `cockpit.test.tsx` verifying:
   - **0/1-task flattening & single-signal denoise**: zero `.agy-subtask-list` and zero `.agy-task-row`, 1 status dot and 1 operation icon inside the flat card, zero `"success"` or `"exit 0"` badges, icon-only `.agy-source-glyph` with tooltip and no visible `"agent"` / `"dashboard"` badge text, quiet `port · mcpToolName` submeta, and no raw `taskId` text inside Task Stream list items (while `#cockpit-panel-logs` header still shows selected `taskId`).
   - **Non-nominal status & non-zero exit badge**: `"running"` badge on active tasks and `"error · exit 2"` on failed tasks with `exitCode: 2`.
   - **Multi-step command (`cmd.tasks.length > 1`)**: renders lightweight `.agy-task-row--step` rows omitting repeated `<TaskIcon>` inside step rows, hiding `"success"` / `"exit 0"` on nominal steps, showing `"error · exit 2"` on failed steps, and providing per-step Copy task ID and log-gated `Log` buttons.
   - **Copy task ID button & fallback**: clicking `Copy task ID <id>` calls `navigator.clipboard.writeText(<id>)`, flips button `data-copied="true"` and `svg[data-icon="copied"]`, preserves current task selection (`aria-current="true"`), resets after `1800ms`, and degrades gracefully (no crash/unhandled rejection; `execCommand` fallback tested when `navigator.clipboard` is absent or rejects).
3. Ensure `hardening.test.tsx` passes cleanly with `0` `dangerouslySetInnerHTML` in `apps/src/`.

## 3. Verification & Acceptance
- Run `npm run agy:build && npx tsc --noEmit && npm run agy:test`.
- Confirm `cockpit.html` raw size `< 1.2 MB` and gzip `< 220 KiB`, and `0` `dangerouslySetInnerHTML` in `apps/src/`.
- Stamp verification receipt via `~/.local/bin/pa wo verify WO-09.1 --command 'npm run agy:build && npx tsc --noEmit && npm run agy:test'`.

## Completion Report
_No completion report recorded._
