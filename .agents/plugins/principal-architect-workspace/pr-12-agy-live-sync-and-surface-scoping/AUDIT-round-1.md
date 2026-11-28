---
schema_version: 1
pr_id: PR-12
github_pr: null
audit_round: 1
head_sha: 05bd493d35680fbe91d43d57c7c9091acfe7e406
auditor_harness: antigravity
verdict: APPROVED
findings: []
---

<!-- pa:audit pr_id=PR-12 round=1 head_sha=05bd493d35680fbe91d43d57c7c9091acfe7e406 verdict=APPROVED blocking=0 major=0 minor=0 -->

**Audit Verdict:** APPROVED (0 blocking, 0 non-blocking)


## Cold-Firewall Audit Summary (`PR-12` — Round 1)

- **PR**: `PR-12` (`pr-12-agy-live-sync-and-surface-scoping`)
- **Base .. Head**: `feat/pr-11-agy-audit-containment-and-serial-shim` .. `05bd493d35680fbe91d43d57c7c9091acfe7e406`
- **Verdict**: `APPROVED` (`0` blocking findings, `0` non-blocking findings)

### 1. `spec_alignment` — PASS
- **`WO-12.1` (`src/agy/state/event-tracker.ts`, `src/agy/state/prefs-store.ts`, `src/agy/tools/app-only.ts`, `src/agy/tools/workbench.ts`, `tests/agy/*.test.ts`)**:
  - `src/agy/state/event-tracker.ts`: Exports `MAX_DISK_SYNC_WORKSPACES = 25`, `DiskSyncOptions`, `DiskSyncResult`, and `EventTracker.syncDiskState(options)`. Uses `fs.statSync` fingerprints (`mtimeMs:size` / `"missing"`) across up to 25 deduplicated workspaces (`command_history.json` and `.pio-mcp-workspace/logs/` plus `build`/`upload`/`test`/`serial`), `workspaces.json`, and optional `activeLogPath`. First observations seed baselines silently without bumping `revision` (except newly discovered non-missing `command_history.json` when `workspacesChanged` is true), idle calls leave `revision` untouched, and `activeLogPath` changes report `activeLogChanged: true` without spurious `revision` bumps.
  - `src/agy/state/prefs-store.ts`: Exports `ALL_WORKSPACES_SCOPE = "__all__"` and accepts `"__all__"` cleanly in `UiPrefs.activeWorkspace`.
  - `src/agy/tools/app-only.ts`: Re-exports `ALL_WORKSPACES_SCOPE`, exports `AgyWorkbenchSurface`, `AgyWorkspaceScope`, `readAggregatedCommands`, and `listAggregatedSavedLogs`, adds `cwdResolver` on `PioAppOnlyDeps`, adds `surface` and `activeLogPath` to `PioAppSnapshotInputSchema` / `PioAppPollDeltaInputSchema`, intercepts `ALL_WORKSPACES_SCOPE` before `dispatchAgyTool` / `validateProjectPath`, tags commands and saved logs with `projectDir` + `projectName`, uses an mtime-keyed cache (`MAX_COMMAND_CACHE_ENTRIES = 50`) without creating `.pio-mcp-workspace/registry` on missing workspaces, enforces strict `aux_pane` isolation (`"unbound"` when no conversation workspace / `cwd` `platformio.ini`, never falling back to `prefs.activeWorkspace` or `workspaces[0]`), triggers `syncDiskState` inside `pio_app_snapshot` and `pio_app_poll_delta`, and accepts `ALL_WORKSPACES_SCOPE` in `pio_app_save_prefs`.
  - `src/agy/tools/workbench.ts`: Normalizes `"__all__"` away from `savedWorkspace` and passes `activeProjectDir` to `compactCommandRecord(cmd, activeProjectDir)`.
- **`WO-12.2` (`apps/src/shared/bridge.ts`, `apps/src/shared/styles.css`, `apps/src/cockpit/types.ts`, `apps/src/cockpit/CockpitApp.tsx`, `apps/src/__tests__/cockpit.test.tsx`)**:
  - `apps/src/shared/bridge.ts`: Extends `DeltaPollParams` (`surface`, `activeLogPath`) and `DeltaPollResult` (`workspaceScope`, `activeProjectDir`, `savedLogs`, `activeLogChanged`).
  - `apps/src/cockpit/types.ts`: Exports `ALL_WORKSPACES_SCOPE`, `CockpitWorkspaceScope`, adds `projectDir` / `projectName` to `CockpitCommandRecord` and `CockpitSavedLogFile`, adds `workspaceScope` to `CockpitHydrationPayload` + `parseCockpitPayload`, and adds `projectDir` to `CockpitLogDrawerState`.
  - `apps/src/cockpit/CockpitApp.tsx` & `apps/src/shared/styles.css`: Sends `surface` on `pio_app_snapshot` and `pio_app_poll_delta` plus `activeLogPath` when viewing a task log; implements Global `All Workspaces` mode (workspace dropdown with `All Workspaces`, bench summary badge, `.agy-workspace-pill` on cards, Panel 2 multi-project log/cancel resolution, New Task `Workspace` selector); isolates Side Pane (`aux_pane`) by hiding workspace controls and `Auto-track`, blocking `activeWorkspace`/`autoTrack` preference writes, ignoring `delta.lastWorkspaceDir`, rendering `.agy-unbound-state` (`"No activity available"`) with disabled `New Task` when unbound, and smart-preserving user task selection across incoming deltas; applies `delta.savedLogs` and forces `pio_app_read_log_tail` refresh on `delta.activeLogChanged`, running disk tasks, or status/`logPaths` changes.

### 2. `invariants` — PASS
- **Charter `allowed_modules` Compliance**: `git diff --name-status feat/pr-11-agy-audit-containment-and-serial-shim..HEAD` modifies strictly 12 chartered code/test files plus the 4 PA workspace files (`PROGRAM.md`, `PROJECT.md`, and 2 `WORKORDER.md` files).
- **Minimal-Core-Mutation**: `git diff --name-only feat/fast-direct-upload-bootloop-catch..HEAD -- src/core src/tools src/utils src/boards src/api src/index.ts web` returns strictly the 4 Option-2 policy bypass files (`src/core/action-dispatcher.ts`, `src/core/policy/bypass.ts`, `src/core/policy/load-policy.ts`, `src/core/policy/revision-guard.ts`).
- **Audit Containment (`PR-11`)**: `src/agy/dispatch.ts` and `src/agy/index.ts` are untouched; `APP_ONLY_SILENT_TOOLS` and `mcpContext.exit` containment remain intact.
- **CSP / XSS & Bundle Ceilings**: `0` runtime `dangerouslySetInnerHTML` in `apps/src/`. `apps/dist/cockpit.html` is `710,492` bytes (`693.8 KiB` raw, < `1.2 MB`; `178.9 KiB` Vite gzip / `181,262` bytes `177.0 KiB` Python `gzip`, < `220 KiB`); `diagnostics.html` is `759,762` bytes (`742.0 KiB` raw / `186.7 KiB` Vite gzip); `serial.html` is `672,068` bytes (`656.3 KiB` raw / `170.2 KiB` Vite gzip).
- **Node-Only Test Split (`B5`)**: `0` React/DOM/jsdom/`@testing-library` imports in `tests/agy/`.

### 3. `edge_cases` — PASS
- `EventTracker.syncDiskState` safely handles missing directories/files (`"missing"` fingerprint), deduplicates and caps workspace checks at `25`, seeds newly selected `activeLogPath` without spurious reload, and leaves `revision` untouched when idle.
- `loadCachedWorkspaceCommands` stats `command_history.json` directly so read-only snapshot/poll calls never create `.pio-mcp-workspace/registry` on uninitialized workspaces, and `workspaceCommandCache` bounds capacity to `50` entries with LRU re-insertion.
- `pio_app_poll_delta` avoids `listWorkspacesBounded()` lockfile overhead on `aux_pane` idle polls and detects `aux_pane` unbound-to-bound transitions via `auxPaneBoundState` (`WeakMap`).
- `CockpitApp.tsx` guards `pio_app_save_prefs` in `aux_pane` mode so only `hasLogsOnly`, `sourceFilter`, and `selectedEnvs` can ever be patched, and prevents `ALL_WORKSPACES_SCOPE` from being forwarded to `pio_app_serial_poll`.

### 4. `test_quality` — PASS
- All `charter.verification_floor` commands passed cleanly on `05bd493d35680fbe91d43d57c7c9091acfe7e406`:
  - `npm run agy:build`: passed (`0` errors; `cockpit.html` `693.8 KiB` raw / `178.9 KiB` Vite gzip).
  - `npx tsc --noEmit`: passed (`0` errors).
  - `npx eslint "src/agy/state/event-tracker.ts" "src/agy/state/prefs-store.ts" "src/agy/tools/app-only.ts" "src/agy/tools/workbench.ts"` (and `apps/src/shared/bridge.ts`, `apps/src/cockpit/types.ts`, `apps/src/cockpit/CockpitApp.tsx`): passed (`0` errors/warnings).
  - `npm run agy:test`: passed (`tests/agy` `11/11` files, `82/82` tests; `apps` `6/6` files, `81/81` tests).

### 5. `scope_hygiene` — PASS
- Clean working tree (`git status --porcelain` empty prior to audit publication).
- Valid `PA-WorkOrder` and `PA-Verified-Hash` trailers on `1f4a6574` (`WO-12.1`) and `89090d68` (`WO-12.2`), zero `{a,b}` brace globs, and zero out-of-scope edits.
