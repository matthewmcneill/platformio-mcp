---
schema_version: 1
wo_id: WO-07.1
pr_id: PR-07
title: Persist hasLogsOnly preference and list workspace saved logs in pio_app_snapshot
complexity: standard
status: COMPLETED
allowed_files:
- src/agy/state/prefs-store.ts
- src/agy/tools/app-only.ts
- tests/agy/app-only-mvp.test.ts
forbidden_files:
- apps/**
- docs/**
- plugins/**
- web/**
- src/core/**
- src/tools/**
- src/utils/**
- src/agy/index.ts
- src/agy/tools/build.ts
- src/agy/tools/workbench.ts
- package.json
- vitest.config.ts
required_skills:
- house-style-docs
- mcp-app-development
verification_command: npm run agy:build && npx tsc --noEmit && npx eslint "src/agy/state/prefs-store.ts"
  "src/agy/tools/app-only.ts" && npm run agy:test
max_attempts: 5
max_structural_failures: 2
spec_hash: c09f17ae6966d1ebc7010cd6ca1525f87714413510a68579012256dd6858f484
completion:
  status: COMPLETED
  attempt_num: 3
  receipt_id: rcpt_a57977a97ff8
  commit_sha: 1185d1db8314f6a50b12e3e59f162f666d460e62
  files_modified:
  - src/agy/state/prefs-store.ts
  - src/agy/tools/app-only.ts
  - tests/agy/app-only-mvp.test.ts
  verification_summary: 'npm run agy:build && npx tsc --noEmit && npx eslint "src/agy/state/prefs-store.ts"
    "src/agy/tools/app-only.ts" && npm run agy:test: Duration  1.52s (transform 1.23s,
    setup 0ms, import 2.59s, tests 2.10s, environment 2.03s)'
  out_of_scope_findings: []
  escalation_request: null
  decisions_made: []
  dead_ends: []
---

# WO-07.1 — Persist `hasLogsOnly` Preference & List Saved Workspace Logs

## 1. Objective & Scope
Extend the Antigravity UI preferences store (`src/agy/state/prefs-store.ts`) and app-only tools (`src/agy/tools/app-only.ts`) so:
1. `hasLogsOnly` boolean UI preference is validated, persisted via `pio_app_save_prefs`, and returned inside `pio_app_snapshot` `prefs`.
2. `pio_app_snapshot` includes a bounded, symlink-safe `savedLogs` list of recent `.log` files discovered under `<activeProjectDir>/.pio-mcp-workspace/logs/` (`build`, `upload`, `test`, `serial`, and root `logs/`), staying strictly under the 256 KB snapshot ceiling.
3. Strictly Node-only unit tests in `tests/agy/app-only-mvp.test.ts` cover `hasLogsOnly` round-trip persistence and `savedLogs` ordering, categorization, symlink skipping, and 30-entry cap.

## 2. Technical Specification

### 2.1 `src/agy/state/prefs-store.ts`
1. Add `hasLogsOnly?: boolean; // Whether Cockpit Tasks view filters to tasks with logs` to the `UiPrefs` interface.
2. Add `hasLogsOnly: z.boolean().optional(),` to `UiPrefsSchema`.
3. Keep `PrefsStore` atomic temp-file + `renameSync` persistence semantics unchanged.

### 2.2 `src/agy/tools/app-only.ts`
1. **`PioAppSavePrefsInputSchema` & `pio_app_save_prefs`**:
   - Add `hasLogsOnly: z.boolean().optional()` to `PioAppSavePrefsInputSchema`.
   - Inside `pio_app_save_prefs`, when `args?.hasLogsOnly !== undefined`, set `patch.hasLogsOnly = args.hasLogsOnly`.
2. **`SavedWorkspaceLogEntry` & `listWorkspaceSavedLogs(projectDir: string)`**:
   - Define a concise interface (e.g. `SavedWorkspaceLogEntry`) and constant `MAX_SNAPSHOT_SAVED_LOGS = 30` and `SAVED_LOG_SUBDIRS = ["build", "upload", "test", "serial"] as const`.
   - Write a concise, modular, JSDoc-documented helper `listWorkspaceSavedLogs(projectDir: string)` that scans:
     - Direct entries under `<projectDir>/.pio-mcp-workspace/logs/` (category `"logs"` when regular `.log` file)
     - Entries inside each subdirectory `<projectDir>/.pio-mcp-workspace/logs/<subdir>/` for `subdir` in `["build", "upload", "test", "serial"]` (category `subdir`).
   - Use `fs.lstatSync(entryPath)` on every candidate directory and file:
     - Skip symbolic links (`lstat.isSymbolicLink()`, such as `latest-build.log`) and non-regular files (`!lstat.isFile()`) to avoid duplicates and symlink escapes.
     - Only include `.log` files (`name.endsWith(".log")`, or case-insensitive `.toLowerCase().endsWith(".log")`).
     - Wrap per-directory / per-entry filesystem reads in `try/catch` so missing directories or transient `ENOENT`/`EACCES` errors degrade gracefully without failing `pio_app_snapshot`.
   - Map each valid entry to `{ path: string, name: string, category: string, sizeBytes: number, mtimeMs: number }`.
   - Sort newest `mtimeMs` first (`b.mtimeMs - a.mtimeMs`), tie-breaking deterministically by `a.path.localeCompare(b.path)`.
   - Return `.slice(0, 30)`.
3. **`pio_app_snapshot` Integration**:
   - Compute `savedLogs = activeProjectDir && fs.existsSync(activeProjectDir) ? listWorkspaceSavedLogs(activeProjectDir) : []`.
   - Include `savedLogs` in `pio_app_snapshot` `structuredContent` passed through `enforceStructuredContentCeiling(..., MAX_APP_SNAPSHOT_BYTES)` (256 KB ceiling).

### 2.3 `tests/agy/app-only-mvp.test.ts`
1. **Strictly Node-Only (`B5`)**: Do not add DOM/React imports or touch files outside `allowed_files`.
2. **Preferences Round-Trip Test**:
   - Call `pio_app_save_prefs({ hasLogsOnly: true })` and assert the returned `prefs.hasLogsOnly === true`, then call `pio_app_snapshot` and assert `structuredContent.prefs.hasLogsOnly === true`. Also verify toggling back to `false` persists cleanly.
3. **`savedLogs` Discovery & Safety Tests**:
   - Create `.pio-mcp-workspace/logs/` with `.log` files in `build/`, `upload/`, `test/`, `serial/`, and root `logs/`, plus a symlink (e.g. `latest-build.log` -> one of the build logs) and a non-`.log` file / subdirectory.
   - Verify `pio_app_snapshot` returns `savedLogs` sorted newest `mtimeMs` first (with `path` tie-breaker), skips symlinks and non-regular/non-`.log` entries, assigns accurate `category` (`"build"`, `"upload"`, `"test"`, `"serial"`, `"logs"`), includes `{ path, name, category, sizeBytes, mtimeMs }`, and caps the list at 30 entries when > 30 `.log` files exist.
   - Verify `savedLogs` is `[]` when `.pio-mcp-workspace/logs/` does not exist.

## 3. Verification & Acceptance
- Run `npm run agy:build && npx tsc --noEmit && npx eslint "src/agy/state/prefs-store.ts" "src/agy/tools/app-only.ts" && npm run agy:test`.
- Run `~/.local/bin/pa wo verify WO-07.1`.

## Completion Report
_No completion report recorded._
