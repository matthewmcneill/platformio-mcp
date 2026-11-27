---
schema_version: 1
charter:
  pr_id: PR-08
  programme_id: prog-pio-antigravity
  slug: pr-08-agy-cockpit-new-task-drawer
  title: Redesign Cockpit Command Launcher as collapsible New Task drawer and move
    filters into Task Stream
  branch: feat/pr-08-agy-cockpit-new-task-drawer
  base_branch: feat/pr-07-agy-cockpit-tasks-logs-ux
  depends_on:
  - PR-07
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
  charter_hash: 62a712a3fd76175a2b0d528a8bedf22bf9ef763c50c8cd8807cfe57196d3f228
status: GRADUATED
approved_at: '2026-11-27T08:43:49.442675Z'
github_pr: null
work_orders:
- id: WO-08.1
  slug: wo1-prefs-selected-envs
  title: Persist per-workspace selectedEnvs in PrefsStore and pio_app_save_prefs
  complexity: standard
  status: COMPLETED
  attempts: 2
  commit_sha: fc25a565f4e631872afb9d36bc1a5a290f0be14a
- id: WO-08.2
  slug: wo2-new-task-drawer-and-filter-bar
  title: Redesign Cockpit Command Launcher as collapsible New Task drawer and move
    filters into Task Stream
  complexity: architect
  status: COMPLETED
  attempts: 3
  commit_sha: f3d359df8cfbfc4a67d102fbe781acb69d12a031
---

# PR-08 — Redesign Cockpit Command Launcher as collapsible New Task drawer and move filters into Task Stream

## 1. PR Charter: Scope, Goals, & Non-Goals

## 2. Architectural Requirements, Cross-PR Interfaces, & Required Skills/Tools

## 3. Implementation Plan & Work Order Breakdown

### Goal Description
Deliver `PR-08` (`feat/pr-08-agy-cockpit-new-task-drawer`) stacked cleanly on `feat/pr-07-agy-cockpit-tasks-logs-ux` within the 8-file Charter boundary:
1. Persist per-workspace remembered PlatformIO environments (`selectedEnvs?: Record<string, string>`) in [prefs-store.ts](src/agy/state/prefs-store.ts) and [app-only.ts](src/agy/tools/app-only.ts) with merge semantics on `PrefsStore.save`, verified by Node-only tests in [app-only-mvp.test.ts](tests/agy/app-only-mvp.test.ts).
2. Redesign the Cockpit Command Launcher in [types.ts](apps/src/cockpit/types.ts), [CockpitApp.tsx](apps/src/cockpit/CockpitApp.tsx), and [styles.css](apps/src/shared/styles.css) using Option 2: move Task Stream list filters (`Source`, `Has logs`, `Auto-track`) out of the workspace header into a clearly labeled Task Stream filter bar, replace the always-visible launcher strip with a **`New Task`** button + collapsible structured **Run Task** drawer (contextual `Environment`, `Port`, option checkboxes, risk-styled actions, explicit submit footer, and smart default env resolution), keep **`Cancel`** 1-click away in the Task Stream header, and cover all flows in [cockpit.test.tsx](apps/src/__tests__/cockpit.test.tsx) and [hardening.test.tsx](apps/src/__tests__/hardening.test.tsx).

### User Review Required
> [!IMPORTANT]
> - **Default Collapsed Launcher**: Task Stream no longer exposes single-click `Build` / `Clean` / `Flash` buttons by default; users click **`New Task`** in the `#cockpit-panel-tasks` header to open `#cockpit-new-task-drawer`.
> - **Per-Workspace Environment Memory**: Changing `Target environment` updates `selectedEnvs: { [activeProjectDir]: nextEnv }` via `pio_app_save_prefs` and merges across workspaces without overwriting other workspaces' saved environments.
> - **Bundle & Security Floor**: `cockpit.html` stays strictly under `1.2 MB` raw / `< 220 KiB` gzip, with `0` `dangerouslySetInnerHTML`, zero external fonts/assets, and strictly Node-only tests in [app-only-mvp.test.ts](tests/agy/app-only-mvp.test.ts).

### Proposed Changes & Work Order Breakdown

| WO ID | Slug | Complexity | Scope Summary | Required Skills |
| :--- | :--- | :--- | :--- | :--- |
| `WO-08.1` | `wo1-prefs-selected-envs` | `standard` | `[MODIFY]` [prefs-store.ts](src/agy/state/prefs-store.ts) (`selectedEnvs` schema & merge in `PrefsStore.save`), [app-only.ts](src/agy/tools/app-only.ts) (`PioAppSavePrefsInputSchema` & handler forwarding), [app-only-mvp.test.ts](tests/agy/app-only-mvp.test.ts) (Node-only multi-workspace merge & snapshot tests) | `house-style-docs`, `mcp-app-development` |
| `WO-08.2` | `wo2-new-task-drawer-and-filter-bar` | `architect` | `[MODIFY]` [types.ts](apps/src/cockpit/types.ts), [CockpitApp.tsx](apps/src/cockpit/CockpitApp.tsx), [styles.css](apps/src/shared/styles.css), [cockpit.test.tsx](apps/src/__tests__/cockpit.test.tsx), [hardening.test.tsx](apps/src/__tests__/hardening.test.tsx) (Task Stream filter bar, `New Task` header button + 1-click `Cancel`, collapsible Option 2 `Run Task` drawer, `resolveDefaultEnv`, contextual fields/flags, risk styling, React & hardening tests) | `house-style-docs`, `mcp-app-development` |

### Verification Plan
1. Execute `WO-08.1` -> `WO-08.2` sequentially on stacked branches (`pr-08-agy-cockpit-new-task-drawer/wo1-prefs-selected-envs` -> `pr-08-agy-cockpit-new-task-drawer/wo2-new-task-drawer-and-filter-bar`), verifying each Work Order with `~/.local/bin/pa wo verify <WO-ID>`.
2. Fast-forward `feat/pr-08-agy-cockpit-new-task-drawer`, execute the full Charter `verification_floor`, verify `cockpit.html < 1.2 MB` raw / `< 220 KiB` gzip, `0` `dangerouslySetInnerHTML`, and the strictly 4-file Option-2 `src/core/` diff, complete Cold-Firewall Audit (`Step 6A`), and graduate `PR-08` (`Step 6B`).

## 4. Outcome & Session Log

<!-- pa:graduation-summary start -->
### Graduation Summary (`PR-08` / `pr-08-agy-cockpit-new-task-drawer` — `GRADUATED`)

- **Completed Date:** 2026-11-27
- **Graduation Mode:** `external`
- **Latest Audit:** Round 1 — `APPROVED` (`dd7908330c49`)

| WO-ID | Status | Attempts | Commit SHA |
|---|---|---|---|
| WO-08.1 | COMPLETED | 2 | `fc25a565f4e6` |
| WO-08.2 | COMPLETED | 3 | `f3d359df8cfb` |
<!-- pa:graduation-summary end -->
