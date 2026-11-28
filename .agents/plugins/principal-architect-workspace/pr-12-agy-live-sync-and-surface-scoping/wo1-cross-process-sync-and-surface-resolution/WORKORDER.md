---
schema_version: 1
wo_id: WO-12.1
pr_id: PR-12
title: Add EventTracker.syncDiskState, All Workspaces aggregation, and surface-aware
  resolution
complexity: architect
status: COMPLETED
allowed_files:
- src/agy/state/event-tracker.ts
- src/agy/state/prefs-store.ts
- src/agy/tools/app-only.ts
- src/agy/tools/workbench.ts
- tests/agy/server-core.test.ts
- tests/agy/app-only-mvp.test.ts
- tests/agy/mvp-tools.test.ts
forbidden_files:
- apps/**
- src/core/**
- src/tools/**
- src/utils/**
- src/boards/**
- src/api/**
- src/index.ts
- web/**
- plugins/**
- docs/**
- package.json
- vitest.config.ts
required_skills:
- house-style-docs
- mcp-app-development
verification_command: npm run agy:build && npx tsc --noEmit && npx eslint "src/agy/state/event-tracker.ts"
  "src/agy/state/prefs-store.ts" "src/agy/tools/app-only.ts" "src/agy/tools/workbench.ts"
  && npx vitest run tests/agy
max_attempts: 5
max_structural_failures: 2
spec_hash: 8573b1dcacf7fea049462771f639d474bffbfd0f454221fd25dd64b3347360dc
completion:
  status: COMPLETED
  attempt_num: 2
  receipt_id: rcpt_4328c56286e8
  commit_sha: 5fa5c057f7d57540c33320019ca98d8a65ed5cc0
  files_modified:
  - src/agy/state/event-tracker.ts
  - src/agy/state/prefs-store.ts
  - src/agy/tools/app-only.ts
  - src/agy/tools/workbench.ts
  - tests/agy/app-only-mvp.test.ts
  - tests/agy/mvp-tools.test.ts
  - tests/agy/server-core.test.ts
  verification_summary: 'npm run agy:build && npx tsc --noEmit && npx eslint "src/agy/state/event-tracker.ts"
    "src/agy/state/prefs-store.ts" "src/agy/tools/app-only.ts" "src/agy/tools/workbench.ts"
    && npx vitest run tests/agy: Duration  5.32s (transform 617ms, setup 49ms, import
    1.90s, tests 2.77s, envir'
  out_of_scope_findings: []
  escalation_request: null
  decisions_made: []
  dead_ends: []
---

# WO-12.1 — Cross-Process `statSync` Live Sync, `All Workspaces` Aggregation & Surface-Aware Resolution

## 1. Objective & Scope
Add zero-pollution cross-process filesystem change detection via `EventTracker.syncDiskState(...)`, introduce `ALL_WORKSPACES_SCOPE = "__all__"`, implement mtime-cached command reading and `All Workspaces` chronological aggregation in `src/agy/tools/app-only.ts`, enforce strict `global` vs. `aux_pane` workspace scoping without clobbering Global preferences or leaking across conversations, and update `src/agy/tools/workbench.ts` plus Node tests in `tests/agy/`.

## 2. Technical Specification

### 2.1 `src/agy/state/event-tracker.ts`
1. Import `fs` from `"node:fs"` and `path` from `"node:path"`.
2. Export `MAX_DISK_SYNC_WORKSPACES = 25` (or use `const MAX_DISK_SYNC_WORKSPACES = 25`, and document in header `Provides:` as appropriate).
3. Export `DiskSyncOptions`:
   ```ts
   export interface DiskSyncOptions {
     workspaceDirs: readonly string[]; // Workspace directories to stat-check (capped at 25)
     workspacesRegistryPath?: string; // Optional path to SERVER_DATA_DIR/workspaces.json
     activeLogPath?: string; // Optional path to currently selected disk log file
   }
   ```
4. Export `DiskSyncResult`:
   ```ts
   export interface DiskSyncResult {
     commandsChanged: boolean; // True when any workspace command_history.json changed (or newly seen workspace already had history)
     workspacesChanged: boolean; // True when workspacesRegistryPath changed
     logsChanged: boolean; // True when any workspace .pio-mcp-workspace/logs directory changed
     activeLogChanged: boolean; // True when activeLogPath fingerprint changed
     changedWorkspaceDirs: string[]; // Deduplicated workspace dirs whose command_history.json or logs changed
   }
   ```
5. Maintain private fingerprint state on `EventTracker` (e.g., `diskFingerprints = new Map<string, string>()`, `activeLogFingerprint?: { path: string; fingerprint: string }`).
   - Helper `statFingerprint(targetPath: string): string`: uses `fs.statSync(targetPath)` returning `` `${Math.trunc(stat.mtimeMs)}:${stat.size}` `` or `"missing"` on error (`ENOENT` / `EACCES`).
6. Implement `syncDiskState(options: DiskSyncOptions): DiskSyncResult`:
   - Slice/deduplicate `options.workspaceDirs` up to `MAX_DISK_SYNC_WORKSPACES = 25` (ignoring empty strings).
   - Check `options.workspacesRegistryPath` (if provided):
     - On first observation of `workspacesRegistryPath`, seed baseline fingerprint WITHOUT bumping `workspacesChanged` or `revision`.
     - On subsequent calls, if fingerprint differs, update baseline and set `workspacesChanged = true`.
   - For each workspace `wsDir`:
     - History path: `path.join(wsDir, ".pio-mcp-workspace", "registry", "command_history.json")`.
       - First-time observation: seed baseline fingerprint WITHOUT bumping `revision` — **EXCEPT** if `workspacesChanged === true` and `historyFingerprint !== "missing"`, in which case set `commandsChanged = true` and add `wsDir` to `changedWorkspaceDirs` so a newly added workspace immediately brings in its pre-existing command history!
       - Subsequent observation: if fingerprint changed, update baseline, set `commandsChanged = true`, and add `wsDir` to `changedWorkspaceDirs`.
     - Logs dirs: `path.join(wsDir, ".pio-mcp-workspace", "logs")` plus subdirs `"build"`, `"upload"`, `"test"`, `"serial"`.
       - First-time observation of each dir: seed baseline WITHOUT bumping `revision` (unless `workspacesChanged === true` and `logsFingerprint !== "missing"`? Wait: check carefully — seeding logs on existing dirs or setting `logsChanged` when `workspacesChanged` and non-missing is optional, or only on subsequent change; ensure first-time observation on initial snapshot with `workspacesChanged === false` NEVER bumps `revision`!).
       - Subsequent observation: if any of those 5 dir fingerprints changed, update baseline, set `logsChanged = true`, and add `wsDir` to `changedWorkspaceDirs`.
   - Check `options.activeLogPath` (trimmed non-empty):
     - If `activeLogPath` differs from previously tracked `activeLogFingerprint?.path` (or first observation of this `activeLogPath`), seed baseline `{ path: activeLogPath, fingerprint }` WITHOUT setting `activeLogChanged = true` (so merely selecting a different log never triggers a spurious reload) and WITHOUT bumping `revision`.
     - When `activeLogFingerprint.path === activeLogPath` and fingerprint changed, update fingerprint and set `activeLogChanged = true` (note: do NOT bump `revision` solely for `activeLogChanged`, OR if `logsChanged` isn't set, `pio_app_poll_delta` handles `activeLogChanged` independently without polluting global `revision` for idle polls — wait: check `logsChanged`: if `logsChanged` is true, `logs` domain is bumped; for `activeLogChanged` alone, keep `activeLogChanged: true` in `DiskSyncResult` and let `pio_app_poll_delta` return `unchanged: false, activeLogChanged: true`!).
     - Wait: if `options.activeLogPath` is omitted/empty, clear `this.activeLogFingerprint = undefined`.
   - Build `domains: DirtyDomain[]` strictly from changed domains:
     - `commandsChanged` -> `"commands"`
     - `workspacesChanged` -> `"workspaces"`
     - `logsChanged` -> `"logs"`
   - If `domains.length > 0`, call `this.recordRevision(domains)`. When nothing changed on disk, do **NOT** call `this.recordRevision(...)`.
   - Preserve `PR-11` `mcpContext.exit(...)` isolation and `15_000` / `30_000` hardware scan defaults intact.

### 2.2 `src/agy/state/prefs-store.ts`
1. Export `ALL_WORKSPACES_SCOPE = "__all__"`.
2. Ensure `UiPrefsSchema` and `PrefsStore` accept `"__all__"` cleanly in `activeWorkspace` (string already valid; update `UiPrefs.activeWorkspace` trailing comment to mention `"__all__"` sentinel and `Provides:` header).

### 2.3 `src/agy/tools/app-only.ts`
1. Import `ALL_WORKSPACES_SCOPE` from `../state/prefs-store.js` and re-export `ALL_WORKSPACES_SCOPE`.
2. Export:
   - `export type AgyWorkbenchSurface = "global" | "aux_pane";`
   - `export type AgyWorkspaceScope = "all" | "workspace" | "unbound";`
3. Add optional `cwdResolver?: () => string` to `PioAppOnlyDeps` (default `() => process.cwd()`).
4. Update schemas:
   - `PioAppSnapshotInputSchema`: add `surface: z.enum(["global", "aux_pane"]).optional()`.
   - `PioAppPollDeltaInputSchema`: add `surface: z.enum(["global", "aux_pane"]).optional()` and `activeLogPath: z.string().optional()`.
5. Intercept `ALL_WORKSPACES_SCOPE` before `dispatchAgyTool`:
   - In `pio_app_snapshot` and `pio_app_poll_delta`: check `const trimmedProjectDir = args?.projectDir?.trim() ?? ""; const requestedAllWorkspaces = trimmedProjectDir === ALL_WORKSPACES_SCOPE;`
   - Compute `explicitDir = trimmedProjectDir.length > 0 && !requestedAllWorkspaces ? trimmedProjectDir : undefined;` so `dispatchAgyTool` / `validateProjectPath` never treats `"__all__"` as a filesystem path.
6. Compact commands & saved logs with project metadata:
   - Update `compactCommandRecord(record: CommandRecord, projectDir?: string): Record<string, unknown>` to attach `projectDir` and `projectName: path.basename(projectDir)` when `projectDir` is non-empty.
   - Update `SavedWorkspaceLogEntry` to include `projectDir?: string` and `projectName?: string`.
   - Update `listWorkspaceSavedLogs(projectDir: string): SavedWorkspaceLogEntry[]` to attach `projectDir` and `projectName: path.basename(projectDir)` to each entry.
7. Mtime-keyed in-memory per-workspace command cache & aggregation:
   - Add an in-memory cache (`Map<string, { fingerprint: string; commands: Record<string, unknown>[] }>` or raw `CommandRecord[]` / compacted commands, capped at `50` entries using FIFO/LRU eviction) keyed by resolved workspace path and validated against `fs.statSync(historyPath)` (`${Math.trunc(stat.mtimeMs)}:${stat.size}`).
   - IMPORTANT: Check `fs.existsSync(historyPath)` / `fs.statSync(historyPath)` directly before calling `getCommandHistory(projectDir)` (or parse `historyPath` directly) so read-only snapshot/poll calls NEVER trigger `getRegistryFilePath()` directory creation on missing workspaces.
   - Export/add helpers:
     - `readAggregatedCommands(workspaceDirs: readonly string[], limit: number = MAX_SNAPSHOT_COMMANDS): Record<string, unknown>[]`: reads up to `25` workspaces using the mtime-keyed cache, tags each record via `compactCommandRecord(cmd, wsDir)`, merges chronologically sorted by `timestamp` descending then `id` descending (or `localeCompare` deterministic tie-break), and slices to `limit`.
     - `listAggregatedSavedLogs(workspaceDirs: readonly string[], limit: number = MAX_SNAPSHOT_SAVED_LOGS): SavedWorkspaceLogEntry[]`: collects `listWorkspaceSavedLogs(wsDir)` across up to `25` workspaces, sorts by `mtimeMs` descending then `path.localeCompare`, and slices to `limit`.
8. `pio_app_save_prefs` & `resolveActiveWorkspaceFromPrefs`:
   - In `resolveActiveWorkspaceFromPrefs(prefs: UiPrefs): string | undefined`: treat `prefs.activeWorkspace?.trim()` as `undefined` when it equals `ALL_WORKSPACES_SCOPE` or is empty, so `"__all__"` is never returned as a concrete directory path.
   - In `pio_app_save_prefs`: if `explicitWorkspace === ALL_WORKSPACES_SCOPE`, set `patch.activeWorkspace = ALL_WORKSPACES_SCOPE` without calling `validateNonRootWorkspace`! Otherwise validate via `validateNonRootWorkspace(explicitWorkspace)`.
9. Surface-aware workspace resolution helper:
   - `surface === "aux_pane"`:
     - Strictly resolve: `ctx.projectDir` -> `deps.tracker.getLastWorkspaceDir()` -> (`cwd` ONLY if `fs.existsSync(path.join(cwd, "platformio.ini"))`, where `cwd = (deps.cwdResolver ?? (() => process.cwd()))()`) -> `null`.
     - NEVER read `prefs.activeWorkspace` and NEVER fall back to `workspaces[0]`.
     - When resolved dir is `null`: `workspaceScope = "unbound"`, `activeProjectDir = null`.
     - When resolved dir is non-null: `workspaceScope = "workspace"`, `activeProjectDir = resolvedDir`.
   - `surface === "global"`:
     - If `requestedAllWorkspaces` -> `workspaceScope = "all"`, `activeProjectDir = null` (or `ALL_WORKSPACES_SCOPE`? Wait: check contract! In Charter & prompt: `activeProjectDir: null` when `"all"` or `"unbound"`, or wait — let's verify: prompt says for `pio_app_snapshot`: `return workspaceScope, activeProjectDir, workspaces, commands, savedLogs, projectContext (only when workspaceScope === "workspace")` and for `All Workspaces`: `activeProjectDir: null`, `workspaceScope: "all"`. Yes! `activeProjectDir: null` when `workspaceScope === "all"` or `"unbound"`, and concrete string when `workspaceScope === "workspace"`!).
     - Else if `ctx.projectDir` -> `workspaceScope = "workspace"`, `activeProjectDir = ctx.projectDir`.
     - Else if `!prefs.activeWorkspace || prefs.activeWorkspace.trim() === "" || prefs.activeWorkspace.trim() === ALL_WORKSPACES_SCOPE` -> `workspaceScope = "all"`, `activeProjectDir = null` (default!).
     - Else -> `workspaceScope = "workspace"`, `activeProjectDir = prefs.activeWorkspace.trim()`.
   - `surface === undefined` (backwards-compatible default for existing callers/tests):
     - If `requestedAllWorkspaces` -> `workspaceScope = "all"`, `activeProjectDir = null`.
     - Else resolve `resolved = ctx.projectDir ?? resolveActiveWorkspaceFromPrefs(prefs) ?? deps.tracker.getLastWorkspaceDir() ?? workspaces[0] ?? null`; if `resolved`, `workspaceScope = "workspace"`, `activeProjectDir = resolved`; else `workspaceScope = "unbound"`, `activeProjectDir = null`.
10. `pio_app_snapshot` behavior:
    - Determine `workspaces = await listWorkspacesBounded()`, resolve `{ workspaceScope, activeProjectDir }`.
    - Determine `watchedDirs`: if `workspaceScope === "all"`, `workspaces.slice(0, 25)`; else if `workspaceScope === "workspace" && activeProjectDir`, `[activeProjectDir]`; else `[]`.
    - Call `deps.tracker.syncDiskState({ workspaceDirs: watchedDirs, workspacesRegistryPath: path.join(SERVER_DATA_DIR, "workspaces.json") })` BEFORE reading `deps.tracker.getRevision()`. (Also respect `process.env.PIO_MCP_DATA_DIR`? Wait: `workspace-registry.ts` uses `SERVER_DATA_DIR` directly (`path.join(SERVER_DATA_DIR, "workspaces.json")`), so use `path.join(SERVER_DATA_DIR, "workspaces.json")`).
    - Read `commands` & `savedLogs`:
      - `workspaceScope === "all"`: `readAggregatedCommands(watchedDirs, MAX_SNAPSHOT_COMMANDS)` and `listAggregatedSavedLogs(watchedDirs, MAX_SNAPSHOT_SAVED_LOGS)`.
      - `workspaceScope === "workspace"` (`activeProjectDir` present): read cached compacted commands for `activeProjectDir` (`compactCommandRecord(cmd, activeProjectDir)`) and `listWorkspaceSavedLogs(activeProjectDir)`.
      - `workspaceScope === "unbound"`: `commands = []`, `savedLogs = []`.
    - `projectContext`: fetch `getProjectContext(activeProjectDir, false)` ONLY when `workspaceScope === "workspace" && activeProjectDir && fs.existsSync(activeProjectDir)`.
    - Return `workspaceScope`, `activeProjectDir`, `workspaces`, `commands`, `savedLogs`, `devices`, `spoolers`, `lockState`, `prefs`, `revision`, and optional `projectContext`, enforced under `MAX_APP_SNAPSHOT_BYTES`.
11. `pio_app_poll_delta` behavior:
    - Read `prefs = deps.prefsStore.get()`, `workspaces = await listWorkspacesBounded()` (Wait: `listWorkspacesBounded()` is lightweight or we can check if `workspaces` changed via `syncDiskState`, wait: to know `watchedDirs` in `"all"` mode, reading `workspaces` or checking `workspacesRegistryPath` is needed; reading `listWorkspacesBounded()` when `workspaceScope === "all"` or checking `workspaces.json` stat first is even faster, or `await listWorkspacesBounded()` when needed — note `getWorkspaces()` uses `proper-lockfile` so if `workspaces.json` hasn't changed on disk, caching or only calling `listWorkspacesBounded()` when `workspaceScope === "all"` / `surface === undefined` / `dirty.workspaces` avoids unnecessary lockfile churn! Specifically: we can read `workspaces` without lock or call `listWorkspacesBounded()` when `surface === "global"` or `requestedAllWorkspaces` or `surface === undefined`, and avoid `listWorkspacesBounded()` in `aux_pane` idle polls unless `dirty.workspaces` is true!).
    - Call `const diskSync = deps.tracker.syncDiskState({ workspaceDirs: watchedDirs, workspacesRegistryPath: path.join(SERVER_DATA_DIR, "workspaces.json"), activeLogPath: args.activeLogPath })` **BEFORE** `const delta = deps.tracker.getDelta(args.sinceRevision)`.
    - Handle `aux_pane` late-binding: if `surface === "aux_pane"` and `ctx.projectDir === undefined`, check if `deps.tracker.getLastWorkspaceDir()` or `cwd` (with `platformio.ini`) is now present. Note that if `deps.tracker.getLastWorkspaceDir()` was set via `workspace_state` event, `delta.dirty.workspaces` is true; if `cwd` gained a `platformio.ini` or we want `aux_pane` to bind cleanly on `poll_delta`, track or re-evaluate resolution! Note: if `sinceRevision === 0` or `delta.unchanged === false`, or if `aux_pane` transitioned from unbound to bound, include `workspaceScope`, `activeProjectDir`, `commands`, `savedLogs`!
    - Wait: what if `delta.unchanged && !hasBuildLogChanges && !hasSerialLogChanges && !diskSync.activeLogChanged` (and not newly bound in `aux_pane`)? Return compact `{ unchanged: true, revision: delta.revision }` under `MAX_APP_IDLE_DELTA_BYTES`!
    - When NOT unchanged:
      - If `diskSync.workspacesChanged` or `delta.dirty.workspaces`, refresh `workspaces = await listWorkspacesBounded()` and recompute `watchedDirs` if in `"all"` mode.
      - Include `commands`: when `delta.dirty.commands || (workspaceScope === "all" && delta.dirty.workspaces)` (or newly bound), return updated `commands` for the resolved scope (`all` -> `readAggregatedCommands`, `workspace` -> cached workspace commands, `unbound` -> `[]`).
      - Include `savedLogs`: when `delta.dirty.logs || delta.dirty.commands || (workspaceScope === "all" && delta.dirty.workspaces)` (or newly bound), return updated `savedLogs` for the resolved scope.
      - Include `workspaceScope` and `activeProjectDir` in non-idle delta responses when relevant (always safe in non-idle delta, well within `MAX_APP_DELTA_BYTES`).
      - Include `activeLogChanged: true` when `diskSync.activeLogChanged` is true.
12. Preserve `APP_ONLY_SILENT_TOOLS` strictly (all 7 `pio_app_*` tools) and keep all 22 model tools 100% audited.

### 2.4 `src/agy/tools/workbench.ts`
1. Pass `activeProjectDir` to `compactCommandRecord(cmd, activeProjectDir)` so workbench hydration commands also carry `projectDir` and `projectName`.

### 2.5 Tests (`tests/agy/`)
1. `tests/agy/server-core.test.ts`:
   - Test `EventTracker.syncDiskState`:
     - First observation seeds baseline fingerprints without bumping `revision`.
     - Idle repeat call with unchanged files does NOT bump `revision` and returns all false flags.
     - Modifying `command_history.json` bumps `revision` with `dirty.commands = true` and `changedWorkspaceDirs`.
     - Modifying `.pio-mcp-workspace/logs/` (or `build/` subdir) bumps `revision` with `dirty.logs = true`.
     - Modifying `workspaces.json` bumps `revision` with `dirty.workspaces = true`, and if a newly seen workspace already has `command_history.json`, sets `commandsChanged = true`.
     - Modifying `activeLogPath` returns `activeLogChanged = true` on subsequent poll (and switching `activeLogPath` to a different file seeds baseline without spurious `activeLogChanged = true`).
     - Workspace cap (`25`).
2. `tests/agy/app-only-mvp.test.ts`:
   - Test `pio_app_snapshot` and `pio_app_poll_delta`:
     - `surface: "global"` defaults to `workspaceScope: "all"`, `activeProjectDir: null`, aggregates commands + savedLogs across multiple workspaces with `projectDir` / `projectName`, and does not pass `"__all__"` to `validateProjectPath`.
     - `pio_app_save_prefs({ activeWorkspace: "__all__" })` succeeds and preserves `"__all__"`.
     - `pio_app_poll_delta` detects cross-process `command_history.json` edits and `activeLogPath` appends, and returns compact `{ unchanged: true, revision }` when idle.
     - `surface: "aux_pane"` strictly ignores `prefs.activeWorkspace` and `workspaces[0]`, returns `workspaceScope: "unbound"`, `activeProjectDir: null`, `commands: []`, `savedLogs: []`, `projectContext: undefined` when no `projectDir` / `lastWorkspaceDir` / `cwd` `platformio.ini` exists, and binds to `cwd` only when `platformio.ini` exists (using injected `cwdResolver`).
3. `tests/agy/mvp-tools.test.ts`:
   - Verify `pio_workbench` includes `projectDir` and `projectName` on returned `commands`.

## 3. Verification & Acceptance
- Run `npm run agy:build && npx tsc --noEmit && npx eslint "src/agy/state/event-tracker.ts" "src/agy/state/prefs-store.ts" "src/agy/tools/app-only.ts" "src/agy/tools/workbench.ts" && npx vitest run tests/agy`.
- Stamp receipt via `~/.local/bin/pa wo verify WO-12.1`.

## Completion Report
_No completion report recorded._
