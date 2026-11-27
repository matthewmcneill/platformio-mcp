---
schema_version: 1
charter:
  pr_id: PR-09
  programme_id: prog-pio-antigravity
  slug: pr-09-agy-cockpit-task-card-denoise
  title: 'De-noise Cockpit Task Stream cards: flatten 0/1-task items, single-signal
    status, and Copy Task ID button'
  branch: feat/pr-09-agy-cockpit-task-card-denoise
  base_branch: feat/pr-08-agy-cockpit-new-task-drawer
  depends_on:
  - PR-08
  allowed_modules:
  - apps/src/cockpit/CockpitApp.tsx
  - apps/src/shared/styles.css
  - apps/src/__tests__/cockpit.test.tsx
  - apps/src/__tests__/hardening.test.tsx
  required_skills:
  - house-style-docs
  - mcp-app-development
  verification_floor:
  - npm run agy:build
  - npx tsc --noEmit
  - npm run agy:test
  charter_locked: true
  charter_hash: fc9d9c0908e63fa427f7b9a6c002a0acffafc54f2d11f30da109b18d018ed4f2
status: GRADUATED
approved_at: '2026-11-27T14:13:19.883495Z'
github_pr: null
work_orders:
- id: WO-09.1
  slug: wo1-task-card-denoise-and-copy-id
  title: De-noise Cockpit Task Stream cards, flatten 0/1-task items, and add Copy
    Task ID button
  complexity: standard
  status: COMPLETED
  attempts: 3
  commit_sha: 27603e355ac2161efd9d77bfd305606c1f57c780
---

# PR-09 — De-noise Cockpit Task Stream cards: flatten 0/1-task items, single-signal status, and Copy Task ID button

## 1. PR Charter: Scope, Goals, & Non-Goals

## 2. Architectural Requirements, Cross-PR Interfaces, & Required Skills/Tools

## 3. Implementation Plan & Work Order Breakdown

### Goal Description
Deliver `PR-09` (`feat/pr-09-agy-cockpit-task-card-denoise`) stacked on `feat/pr-08-agy-cockpit-new-task-drawer` within the 4-file frontend Charter boundary ([CockpitApp.tsx](apps/src/cockpit/CockpitApp.tsx), [styles.css](apps/src/shared/styles.css), [cockpit.test.tsx](apps/src/__tests__/cockpit.test.tsx), and [hardening.test.tsx](apps/src/__tests__/hardening.test.tsx)) to de-noise Cockpit `Task Stream` cards:
1. Flatten 0-task and 1-task commands (`cmd.tasks.length <= 1`) into a single selectable `.agy-command-group--flat` card with zero nested `.agy-subtask-list` or `.agy-task-row`.
2. Collapse status/exit indicators to a single signal on nominal `success` (`formatCompactStatusBadge` returns `null` on `success` with undefined or `0` exit code, showing dot-only status; compact `running`, `error · exit 2`, etc. badges appear only for non-nominal states or non-zero exit codes).
3. Replace verbose `agent`/`dashboard` badges and raw `taskId` row text with an icon-only `.agy-source-glyph` tooltip, quiet `port · mcpToolName` metadata (`.agy-command-submeta`), a 1-click **Copy task ID** button (`copiedTaskId` + `1800ms` reset timer + CSP-safe `"copy"`/`"copied"` SVGs + clipboard/execCommand fallback), and keep selected `taskId` visible in the `#cockpit-panel-logs` header.
4. Render multi-step commands (`cmd.tasks.length > 1`) with lightweight `.agy-task-row--step` child rows (plain `.agy-step-type`, optional `.agy-step-meta`, non-nominal step badges only, Copy task ID button, and log-gated `Log` button).

### User Review Required
> [!IMPORTANT]
> - **Raw `taskId` Removal from List Rows**: Task Stream list rows no longer render visible `.agy-task-id` text; callers and tests locate tasks via `button[data-task-id="..."]` / `title="Task ID: ..."`, copy IDs via the 1-click **Copy task ID** button (`aria-label="Copy task ID <id>"`), and inspect the active ID in the `#cockpit-panel-logs` header.
> - **Bundle & Security Floor**: `cockpit.html` remains `< 1.2 MB` raw and `< 220 KiB` gzip, with `0` `dangerouslySetInnerHTML` in `apps/src/`, zero external fonts/assets, and zero modifications to `src/` or `tests/`.

### Proposed Changes & Work Order Breakdown

| WO ID | Slug | Complexity | Scope Summary | Required Skills |
| :--- | :--- | :--- | :--- | :--- |
| `WO-09.1` | `wo1-task-card-denoise-and-copy-id` | `standard` | `[MODIFY]` [CockpitApp.tsx](apps/src/cockpit/CockpitApp.tsx) (`TaskIcon` `"copy"`/`"copied"`, `copiedTaskId` + clipboard fallback, `formatCompactStatusBadge`, `buildQuietMetaParts`, flat 0/1-task cards, lightweight multi-step rows), [styles.css](apps/src/shared/styles.css) (compact card/glyph/copy/step theme-variable styles), [cockpit.test.tsx](apps/src/__tests__/cockpit.test.tsx) & [hardening.test.tsx](apps/src/__tests__/hardening.test.tsx) (`data-task-id` query updates + flattening, non-nominal badge, multi-step, and copy-ID/fallback coverage) | `house-style-docs`, `mcp-app-development` |

### Verification Plan
1. Execute `WO-09.1` on stacked branch `pr-09-agy-cockpit-task-card-denoise/wo1-task-card-denoise-and-copy-id` and verify with `~/.local/bin/pa wo verify WO-09.1 --command 'npm run agy:build && npx tsc --noEmit && npm run agy:test'`.
2. Fast-forward `feat/pr-09-agy-cockpit-task-card-denoise`, run the full Charter `verification_floor`, check `cockpit.html < 1.2 MB` raw / `< 220 KiB` gzip, `0` `dangerouslySetInnerHTML` in `apps/src/`, and the strictly 4-file Option-2 `src/core/` diff, complete Cold-Firewall Audit (`Step 6A`), and graduate `PR-09` (`Step 6B`).

## 4. Outcome & Session Log

<!-- pa:graduation-summary start -->
### Graduation Summary (`PR-09` / `pr-09-agy-cockpit-task-card-denoise` — `GRADUATED`)

- **Completed Date:** 2026-11-27
- **Graduation Mode:** `external`
- **Latest Audit:** Round 1 — `APPROVED` (`5e8112fb71f8`)

| WO-ID | Status | Attempts | Commit SHA |
|---|---|---|---|
| WO-09.1 | COMPLETED | 3 | `27603e355ac2` |
<!-- pa:graduation-summary end -->
