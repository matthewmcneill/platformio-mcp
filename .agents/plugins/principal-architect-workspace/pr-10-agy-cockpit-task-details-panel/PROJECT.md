---
schema_version: 1
charter:
  pr_id: PR-10
  programme_id: prog-pio-antigravity
  slug: pr-10-agy-cockpit-task-details-panel
  title: Surface full task details (MCP request/response, CLI command, PID, clickable
    log files) in Cockpit inspector
  branch: feat/pr-10-agy-cockpit-task-details-panel
  base_branch: feat/pr-09-agy-cockpit-task-card-denoise
  depends_on:
  - PR-09
  allowed_modules:
  - src/agy/tools/app-only.ts
  - src/agy/tools/workbench.ts
  - tests/agy/app-only-mvp.test.ts
  - apps/src/cockpit/types.ts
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
  - npx eslint "src/agy/tools/app-only.ts" "src/agy/tools/workbench.ts"
  - npm run agy:test
  charter_locked: true
  charter_hash: 289aa5001c739b9a6ad495c57c56930a894d389770c08c7a4e43cd88b6caebe2
status: GRADUATED
approved_at: '2026-11-27T16:21:41.902177Z'
github_pr: null
work_orders:
- id: WO-10.1
  slug: wo1-command-detail-payloads
  title: Expose secret-redacted, byte-bounded MCP request/response, CLI command, and
    PID across Cockpit server payloads
  complexity: standard
  status: COMPLETED
  attempts: 1
  commit_sha: a60000696d2aa7cfa10248ffc02fdc5b6ea24b37
- id: WO-10.2
  slug: wo2-cockpit-task-details-inspector
  title: Render collapsible Task Details inspector and clickable Log Files chips in
    Cockpit Panel 2
  complexity: architect
  status: COMPLETED
  attempts: 2
  commit_sha: 47dd631e7284b78d3d4d8996f1f2b25c8ca433d8
---

# PR-10 — Surface full task details (MCP request/response, CLI command, PID, clickable log files) in Cockpit inspector

## 1. PR Charter: Scope, Goals, & Non-Goals

## 2. Architectural Requirements, Cross-PR Interfaces, & Required Skills/Tools

## 3. Implementation Plan & Work Order Breakdown

### Goal Description
Deliver `PR-10` (`feat/pr-10-agy-cockpit-task-details-panel`) stacked on `feat/pr-09-agy-cockpit-task-card-denoise` within the 8-file Charter boundary to surface full MCP & CLI task details and clickable attached log file chips inside Cockpit Panel 2 (`#cockpit-panel-logs`):
1. **`WO-10.1` (Server Detail Payloads & Redaction)**: Export `MAX_COMMAND_PAYLOAD_BYTES = 2048` and `compactCommandRecord` from [app-only.ts](src/agy/tools/app-only.ts), implement `boundCommandPayload` (secret-redacting via `redactUnknownSecrets` and bounding `mcpRequest`/`mcpResponse` to `<= 2048` UTF-8 bytes), include secret-redacted `task.commandDesc` and numeric `task.pid`, reuse `compactCommandRecord` in [workbench.ts](src/agy/tools/workbench.ts), and add Node-only unit coverage in [app-only-mvp.test.ts](tests/agy/app-only-mvp.test.ts).
2. **`WO-10.2` (Cockpit Task Details Inspector & Clickable Log Chips)**: Extend [types.ts](apps/src/cockpit/types.ts) with `commandDesc`, `pid`, `mcpRequest`, and `mcpResponse`; upgrade Panel 2 (`#cockpit-panel-logs`) in [CockpitApp.tsx](apps/src/cockpit/CockpitApp.tsx) into a collapsible **Task Details** + **Log Output** inspector with `CopyTaskIdButton`, formatted execution metadata grid, clickable per-file `Log Files` chips (`handleOpenSpecificLog`), `Parameters Sent` / `Response Received` blocks with `Truncated` badges, and pure React text rendering; add theme-variable styles in [styles.css](apps/src/shared/styles.css); and cover all new UI & XSS hardening behaviors in [cockpit.test.tsx](apps/src/__tests__/cockpit.test.tsx) and [hardening.test.tsx](apps/src/__tests__/hardening.test.tsx).

### User Review Required
> [!IMPORTANT]
> - **Payload Ceilings & Secret Redaction**: `mcpRequest` and `mcpResponse` in command history summaries are always passed through `redactUnknownSecrets` and capped at `2048` bytes per field (`{ truncated: true, preview }` for oversized objects/arrays, `... [truncated]` for oversized strings), preserving `MAX_APP_SNAPSHOT_BYTES` (`256 KB`) and `MAX_APP_DELTA_BYTES` (`128 KB`).
> - **Panel 2 Structure & XSS Safety**: `#cockpit-panel-logs` (`data-panel="logs"`) keeps its existing DOM anchor, selected `effectiveTaskId` badge, `Saved workspace logs` picker, `Open Full Log` button, and `<SafeAnsiLog>` empty labels while adding collapsible `Task Details` above `Log Output` with zero `dangerouslySetInnerHTML`.

### Proposed Changes & Work Order Breakdown

| WO ID | Slug | Complexity | Scope Summary | Required Skills |
| :--- | :--- | :--- | :--- | :--- |
| `WO-10.1` | `wo1-command-detail-payloads` | `standard` | `[MODIFY]` [app-only.ts](src/agy/tools/app-only.ts), [workbench.ts](src/agy/tools/workbench.ts), [app-only-mvp.test.ts](tests/agy/app-only-mvp.test.ts) | `house-style-docs`, `mcp-app-development` |
| `WO-10.2` | `wo2-cockpit-task-details-inspector` | `architect` | `[MODIFY]` [types.ts](apps/src/cockpit/types.ts), [CockpitApp.tsx](apps/src/cockpit/CockpitApp.tsx), [styles.css](apps/src/shared/styles.css), [cockpit.test.tsx](apps/src/__tests__/cockpit.test.tsx), [hardening.test.tsx](apps/src/__tests__/hardening.test.tsx) | `house-style-docs`, `mcp-app-development` |

### Verification Plan
1. Execute `WO-10.1` on stacked branch `pr-10-agy-cockpit-task-details-panel/wo1-command-detail-payloads` and verify with `~/.local/bin/pa wo verify WO-10.1 --command 'npm run agy:build && npx tsc --noEmit && npx eslint "src/agy/tools/app-only.ts" "src/agy/tools/workbench.ts" && npx vitest run tests/agy/app-only-mvp.test.ts'`.
2. Execute `WO-10.2` on stacked branch `pr-10-agy-cockpit-task-details-panel/wo2-cockpit-task-details-inspector` and verify with `~/.local/bin/pa wo verify WO-10.2 --command 'npm run agy:build && npx tsc --noEmit && npx eslint "src/agy/tools/app-only.ts" "src/agy/tools/workbench.ts" && npm run agy:test'`.
3. Fast-forward `feat/pr-10-agy-cockpit-task-details-panel`, verify `cockpit.html < 1.2 MB` raw and `< 220 KiB` gzip, `0` runtime `dangerouslySetInnerHTML` in `apps/src/`, and the strictly 4-file Option-2 `src/core/` diff, complete Cold-Firewall Audit (`Step 6A`), and graduate `PR-10` (`Step 6B`).

## 4. Outcome & Session Log

<!-- pa:graduation-summary start -->
### Graduation Summary (`PR-10` / `pr-10-agy-cockpit-task-details-panel` — `GRADUATED`)

- **Completed Date:** 2026-11-27
- **Graduation Mode:** `external`
- **Latest Audit:** Round 1 — `APPROVED` (`71c80aacd280`)

| WO-ID | Status | Attempts | Commit SHA |
|---|---|---|---|
| WO-10.1 | COMPLETED | 1 | `ce96b2e8159b` |
| WO-10.2 | COMPLETED | 2 | `a60000696d2a` |
<!-- pa:graduation-summary end -->
