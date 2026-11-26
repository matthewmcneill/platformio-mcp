---
schema_version: 1
charter:
  pr_id: PR-07
  programme_id: prog-pio-antigravity
  slug: pr-07-agy-cockpit-tasks-logs-ux
  title: 'Overhaul Cockpit Tasks & Logs UX: attach logs to tasks, hide logless Log
    buttons, add Has logs filter & saved log browser'
  branch: feat/pr-07-agy-cockpit-tasks-logs-ux
  base_branch: feat/pr-06-agy-launcher-diagnostics-polish
  depends_on:
  - PR-06
  allowed_modules:
  - src/agy/state/prefs-store.ts
  - src/agy/tools/app-only.ts
  - apps/src/cockpit/CockpitApp.tsx
  - apps/src/cockpit/types.ts
  - apps/src/shared/styles.css
  - apps/src/__tests__/cockpit.test.tsx
  - apps/src/__tests__/hardening.test.tsx
  - tests/agy/app-only-mvp.test.ts
  required_skills:
  - house-style-docs
  - mcp-app-development
  verification_floor:
  - npm run agy:build
  - npx tsc --noEmit
  - npx eslint "src/agy/state/prefs-store.ts" "src/agy/tools/app-only.ts"
  - npm run agy:test
  charter_locked: true
  charter_hash: 5a6641cdbeea158d95204052572f8a01000bc3f7c9b1be376351d8694cd3fe7d
status: GRADUATED
approved_at: '2026-11-26T23:19:07.120721Z'
github_pr: null
work_orders:
- id: WO-07.1
  slug: wo1-prefs-and-saved-logs-backend
  title: Persist hasLogsOnly preference and list workspace saved logs in pio_app_snapshot
  complexity: standard
  status: COMPLETED
  attempts: 3
  commit_sha: 1185d1db8314f6a50b12e3e59f162f666d460e62
- id: WO-07.2
  slug: wo2-cockpit-tasks-logs-flow
  title: Overhaul Cockpit Tasks & Logs UX with attached logs, Has logs filter, smart
    Auto-track, and saved log browser
  complexity: architect
  status: COMPLETED
  attempts: 3
  commit_sha: 797b7d97688780599c682b912222af0ddb0e3839
---

# PR-07 — Overhaul Cockpit Tasks & Logs UX: attach logs to tasks, hide logless Log buttons, add Has logs filter & saved log browser

## 1. PR Charter: Scope, Goals, & Non-Goals

## 2. Architectural Requirements, Cross-PR Interfaces, & Required Skills/Tools

## 3. Implementation Plan & Work Order Breakdown

### Goal Description
Deliver `PR-07` (`feat/pr-07-agy-cockpit-tasks-logs-ux`) stacked cleanly on `feat/pr-06-agy-launcher-diagnostics-polish`, overhauling the Cockpit Tasks & Logs UX within the 8-file Charter boundary:
1. Persist `hasLogsOnly?: boolean` in [prefs-store.ts](src/agy/state/prefs-store.ts) and [app-only.ts](src/agy/tools/app-only.ts), and include a symlink-safe, newest-first, 30-entry `savedLogs` list in `pio_app_snapshot` scanned from `<projectDir>/.pio-mcp-workspace/logs/` (`build`, `upload`, `test`, `serial`, and root `logs/`).
2. Remove the detached top-level `Logs` tab in [CockpitApp.tsx](apps/src/cockpit/CockpitApp.tsx), [types.ts](apps/src/cockpit/types.ts), and [styles.css](apps/src/shared/styles.css) so logs remain attached to `Tasks` (and side-by-side in wide `global` layout), hide `Log` buttons on logless tasks, add the persisted `Has logs` filter, make `Auto-track` ignore logless completed scans, add the `Saved workspace logs` browser with auto-tail loading, and gate `Open Full Log` on actual log existence.

### User Review Required
> [!IMPORTANT]
> - **Top-Level Tab Surface**: Top-level Cockpit tabs become `Tasks`, `Devices`, and `Config` (removing the standalone `Logs` tab). Incoming `focus: "logs"` requests remain backwards-compatible by activating `tasks` and focusing the attached Task Log inspector.
> - **Auto-Load & Empty-Log Gating**: Selecting a task with `logPaths` (when its live buffer is empty) or choosing a file in `Saved workspace logs` triggers a deduped `pio_app_read_log_tail` read to display the log inline, while logless tasks hide both the row `Log` button and `Open Full Log`.
> - **Bundle & Security Floor**: `cockpit.html` stays strictly under `1.2 MB`, with zero `dangerouslySetInnerHTML` and strictly Node-only tests in [app-only-mvp.test.ts](tests/agy/app-only-mvp.test.ts).

### Proposed Changes & Work Order Breakdown

| WO ID | Slug | Complexity | Scope Summary | Required Skills |
| :--- | :--- | :--- | :--- | :--- |
| `WO-07.1` | `wo1-prefs-and-saved-logs-backend` | `standard` | `[MODIFY]` [prefs-store.ts](src/agy/state/prefs-store.ts) (`hasLogsOnly`), [app-only.ts](src/agy/tools/app-only.ts) (`pio_app_save_prefs` `hasLogsOnly`, `listWorkspaceSavedLogs` helper, `savedLogs` in `pio_app_snapshot`), [app-only-mvp.test.ts](tests/agy/app-only-mvp.test.ts) (Node-only tests for prefs round-trip & `savedLogs` sorting/symlink skip/30-cap) | `house-style-docs`, `mcp-app-development` |
| `WO-07.2` | `wo2-cockpit-tasks-logs-flow` | `architect` | `[MODIFY]` [types.ts](apps/src/cockpit/types.ts), [CockpitApp.tsx](apps/src/cockpit/CockpitApp.tsx), [styles.css](apps/src/shared/styles.css), [cockpit.test.tsx](apps/src/__tests__/cockpit.test.tsx), [hardening.test.tsx](apps/src/__tests__/hardening.test.tsx) (remove `Logs` tab, attach logs to `Tasks`, hide logless `Log` buttons, `Has logs` filter, smart `Auto-track`, `Saved workspace logs` browser + auto-tail load, `Open Full Log` gating, inline SVG task/source icons, React & XSS tests) | `house-style-docs`, `mcp-app-development` |

### Verification Plan
1. Execute `WO-07.1` -> `WO-07.2` sequentially on stacked branches (`pr-07-agy-cockpit-tasks-logs-ux/wo1-prefs-and-saved-logs-backend` -> `pr-07-agy-cockpit-tasks-logs-ux/wo2-cockpit-tasks-logs-flow`), verifying each Work Order with `~/.local/bin/pa wo verify <WO-ID>`.
2. Fast-forward `feat/pr-07-agy-cockpit-tasks-logs-ux`, execute the full Charter `verification_floor`, verify `cockpit.html < 1.2 MB` and zero `dangerouslySetInnerHTML`, complete Cold-Firewall Audit (`Step 6A`), and graduate `PR-07` (`Step 6B`).

## 4. Outcome & Session Log

<!-- pa:graduation-summary start -->
### Graduation Summary (`PR-07` / `pr-07-agy-cockpit-tasks-logs-ux` — `GRADUATED`)

- **Completed Date:** 2026-11-26
- **Graduation Mode:** `external`
- **Latest Audit:** Round 1 — `APPROVED` (`3f0e083d75a0`)

| WO-ID | Status | Attempts | Commit SHA |
|---|---|---|---|
| WO-07.1 | COMPLETED | 3 | `1185d1db8314` |
| WO-07.2 | COMPLETED | 3 | `797b7d976887` |
<!-- pa:graduation-summary end -->
