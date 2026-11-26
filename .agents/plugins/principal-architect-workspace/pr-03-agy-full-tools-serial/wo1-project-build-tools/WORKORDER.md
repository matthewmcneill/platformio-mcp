---
schema_version: 1
wo_id: WO-03.1
pr_id: PR-03
title: Project, board/library discovery, static check, and unit test model tools
complexity: standard
status: COMPLETED
allowed_files:
- src/agy/tools/project.ts
- src/agy/tools/build.ts
- src/agy/index.ts
- tests/agy/pr03-project-build-tools.test.ts
- tests/agy/mvp-tools.test.ts
- tests/agy/app-only-mvp.test.ts
- tests/agy/server-protocol.test.ts
forbidden_files:
- src/core/**
- src/tools/**
- src/utils/**
- src/boards/**
- src/api/**
- src/adapters/**
- src/index.ts
- web/**
- plugins/**
- apps/**
- package.json
- vitest.config.ts
- src/agy/tools/serial.ts
- src/agy/tools/diagnostics.ts
- src/agy/tools/app-only.ts
- src/agy/state/**
required_skills:
- house-style-docs
- embedded-systems
verification_command: npm run agy:build && npx tsc --noEmit && npx eslint "src/agy/**/*.ts"
  && npm run agy:test
max_attempts: 5
max_structural_failures: 2
spec_hash: f9e76a522ff75525c9e9f55aa86e359d65c3d476654386db054bd51209b043a0
completion:
  status: COMPLETED
  attempt_num: 1
  receipt_id: rcpt_5b30a0b123da
  commit_sha: 1568a4f2487c72ffec34e6956fb26bc121528e9c
  files_modified:
  - src/agy/index.ts
  - src/agy/tools/build.ts
  - src/agy/tools/project.ts
  - tests/agy/app-only-mvp.test.ts
  - tests/agy/mvp-tools.test.ts
  - tests/agy/pr03-project-build-tools.test.ts
  - tests/agy/server-protocol.test.ts
  verification_summary: 'npm run agy:build && npx tsc --noEmit && npx eslint "src/agy/**/*.ts"
    && npm run agy:test: Duration  868ms (transform 313ms, setup 0ms, import 861ms,
    tests 730ms, environment 1.15s)'
  out_of_scope_findings: []
  escalation_request: null
  decisions_made: []
  dead_ends: []
---

# WO-03.1 — Project, Board/Library Discovery, Check & Test Model Tools

## 1. Objective & Scope
Implement the 6 model-facing PlatformIO project, discovery, package, static analysis, and testing tools (`pio_boards`, `pio_libraries`, `pio_project_init`, `pio_manage_packages` in `src/agy/tools/project.ts`, and `pio_check`, `pio_test` in `src/agy/tools/build.ts`), wire them cleanly into `src/agy/index.ts`, and add strictly Node-only unit tests while keeping all existing `PR-01`–`PR-02` tools and protocol tests green (`16` model + `5` app-only = `21` tools at this milestone).

## 2. Technical Specification

### 2.1 Skills & House-Style Rules
- Read `/Users/mcneillm/Documents/Projects/platformio-mcp/.agents/skills/house-style-docs/SKILL.md` and `/Users/mcneillm/Documents/Projects/platformio-mcp/.agents/skills/embedded-systems/SKILL.md` before writing code.
- Maintain complete module JSDoc headers (`Provides:` list), JSDoc blocks on exported schemas/registrars, `//` trailing property comments on interfaces, `PlatformIOError` error normalization, and zero `src/adapters/*` imports.
- Do NOT edit `src/core/**`, `src/tools/**`, `src/utils/**`, `src/boards/**`, `src/api/**`, `src/index.ts`, `web/**`, or `apps/**`.

### 2.2 Project & Package Tools (`src/agy/tools/project.ts`)
Preserve `pio_project_context` unchanged and add 4 tools inside `registerProjectTools(server)`:
1. **`pio_boards`**:
   - **Schema (`PioBoardsInputSchema`)**: `{ query?: string, boardId?: string, platform?: string, framework?: string, mcu?: string, limit?: number (int, 1..200, default 50) }`.
   - **Annotations**: `{ title: "Discover PlatformIO Boards", readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }`.
   - **Behavior**: Runs via `dispatchAgyTool("pio_boards", undefined, ...)`. If `boardId` is non-empty, calls `getBoardInfo(boardId.trim())` returning `{ mode: "detail", board, boards: [board], total: 1 }`. Otherwise if `platform`, `framework`, or `mcu` is provided, calls `searchBoards({ platform, framework, mcu, name: query })`; else calls `listBoards(query)`. Slices results to `limit` (`total`, `returned`, `boards`).
2. **`pio_libraries`**:
   - **Schema (`PioLibrariesInputSchema`)**: `{ mode?: "installed" | "search" | "deps_check" | "outdated" (default "installed"), projectDir?: string, environment?: string, query?: string, kind?: "library" | "platform" | "tool", page?: number (int, 1..100000), limit?: number (int, 1..200, default 50) }`.
   - **Annotations**: `{ title: "Inspect & Search Libraries", readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true }`.
   - **Behavior**:
     - `mode === "search"`: requires non-empty `query` (else throw `PlatformIOError(..., "INVALID_LIBRARY_QUERY")`); if `kind === "platform" || kind === "tool"`, delegates to `executePackageAction("pkg_search", { query, kind, page: page ?? 1 }, { actor: "agent" })`, else calls `searchLibraries(query, limit)`.
     - `mode === "deps_check"`: requires `projectDir` (`INVALID_PROJECT_DIR` if absent); validates `environment` via `validateEnvironmentName` if supplied; calls `inspectDependencies({ projectDir, environment, build: false }, { actor: "agent" })`.
     - `mode === "outdated"`: requires `projectDir`; validates `environment` if supplied; calls `executePackageAction("pkg_outdated", { projectDir, environment }, { actor: "agent" })`.
     - `mode === "installed"` (default): optionally scopes by validated `ctx.projectDir`; calls `listInstalledLibraries(ctx.projectDir)` and slices to `limit`.
3. **`pio_project_init`**:
   - **Schema (`PioProjectInitInputSchema`)**: `{ projectDir: string.min(1), board: string.min(1), framework?: string, platform?: string, platformOptions?: Record<string, string> }`.
   - **Annotations**: `{ title: "Initialize PlatformIO Project", readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true }`.
   - **Behavior**: Calls `initProjectCore({ projectDir: ctx.projectDir!, board: args.board, framework: args.framework, platformOptions: mergedOptions })` (merging `platform` into `platformOptions` when provided), then calls `await addWorkspace(result.path || ctx.projectDir!).catch(() => {})` and emits `portalEvents.emitWorkspaceState(ctx.projectDir!)` + `portalEvents.emitWorkspacesUpdated?.()` if supported (check `src/api/events.ts` methods) so Cockpit reflects newly initialized workspaces.
4. **`pio_manage_packages`**:
   - **Schema (`PioManagePackagesInputSchema`)**: `{ action: "install" | "update" | "uninstall", projectDir: string.min(1), library: string.min(1), version?: string, environment?: string }`.
   - **Annotations**: `{ title: "Manage Project Packages", readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true }`.
   - **Behavior**: Validates `environment` with `validateEnvironmentName` if provided; dispatches `installLibrary(library, { projectDir, version })`, `updateLibrary(library, projectDir)`, or `uninstallLibrary(library, projectDir)` inside `dispatchAgyTool`.

### 2.3 Check & Test Tools (`src/agy/tools/build.ts`)
Preserve `pio_build`, `pio_clean`, `pio_task_status`, and `pio_task_control` unchanged, and add 2 tools inside `registerBuildTools(server)`:
1. **`pio_check`**:
   - **Schema (`PioCheckInputSchema`)**: `{ projectDir: string.min(1), environment?: string, severity?: "low" | "medium" | "high", pattern?: string, tool?: string, skipPackages?: boolean, jsonOutput?: boolean, background?: boolean }`.
   - **Annotations**: `{ title: "Static Code Analysis", readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true }`.
   - **Behavior**: Delegates to `checkProject(projectDir, args.environment, args.background, { severity: args.severity, pattern: args.pattern, tool: args.tool, skipPackages: args.skipPackages, jsonOutput: args.jsonOutput ?? true })`. Returns concise text summary and structured result (`projectDir`, `...result`).
2. **`pio_test`**:
   - **Schema (`PioTestInputSchema`)**: `{ projectDir: string.min(1), environment?: string, filter?: string, ignore?: string, compileOnly?: boolean, withoutBuilding?: boolean, withoutUploading?: boolean, port?: string, verbose?: boolean, background?: boolean }`.
   - **Annotations**: `{ title: "Run Firmware Unit Tests", readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false }`.
   - **Behavior**: Delegates to `runTests(projectDir, args.environment, args.background, args.compileOnly, { filter: args.filter, ignore: args.ignore, withoutUploading: args.withoutUploading, withoutBuilding: args.withoutBuilding, uploadPort: args.port, verbose: args.verbose })`. Returns concise text summary and structured result (`projectDir`, `...result`).

### 2.4 Server Registration & Tests
- Ensure `src/agy/index.ts` registers all 16 model + 5 app-only = 21 tools with zero `visibility` set on model tools, updating module header comments accordingly.
- Create `tests/agy/pr03-project-build-tools.test.ts` (strictly Node-only, mocking `src/tools/boards.ts`, `src/tools/libraries.ts`, `src/tools/dependency-inspection.ts`, `src/tools/packages.ts`, `src/core/project.ts`, `src/tools/build.ts`, `src/utils/workspace-registry.ts`) verifying:
  - All 6 new tools: schemas, MCP safety annotations (`readOnlyHint` vs `destructiveHint`), validation errors (`deps_check` without `projectDir`, `search` without `query`, invalid `environment`, root `/` rejection), `pio_project_init` calling `addWorkspace`, `pio_manage_packages` routing `install`/`update`/`uninstall`, `pio_check` and `pio_test` option forwarding, and secret redaction.
- Update `tests/agy/mvp-tools.test.ts`, `tests/agy/app-only-mvp.test.ts`, and `tests/agy/server-protocol.test.ts` expected tool lists (`16` model + `5` app-only = `21` tools) and any `vi.mock` stubs required for newly imported modules.

## 3. Verification & Acceptance
- Run `npm run agy:build && npx tsc --noEmit && npx eslint "src/agy/**/*.ts" && npm run agy:test` cleanly with 0 errors.
- Verify `git diff --name-only feat/pr-02-agy-cockpit-mvp..HEAD -- src/core src/tools src/utils src/boards src/api src/index.ts web` is empty (`0` files).
- Run `~/.local/bin/pa wo verify WO-03.1` upon completion.

## Completion Report
_No completion report recorded._
