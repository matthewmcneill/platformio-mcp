---
schema_version: 1
charter:
  pr_id: PR-03
  programme_id: prog-pio-antigravity
  slug: pr-03-agy-full-tools-serial
  title: Complete 22 Model + 6 App-Only Tools, Unified Serial Service & Serial Workbench
    App
  branch: feat/pr-03-agy-full-tools-serial
  base_branch: feat/pr-02-agy-cockpit-mvp
  depends_on:
  - PR-02
  allowed_modules:
  - src/agy/**
  - apps/serial.html
  - apps/src/shared/**
  - apps/src/cockpit/**
  - apps/src/serial/**
  - apps/src/__tests__/**
  - apps/scripts/**
  - apps/vite.config.ts
  - tests/agy/**
  required_skills:
  - house-style-docs
  - mcp-app-development
  - embedded-systems
  verification_floor:
  - npm run agy:build
  - npx tsc --noEmit
  - npx eslint "src/agy/**/*.ts"
  - npm run agy:test
  - npx vitest run tests --exclude tests/mcp.test.ts --exclude tests/mcp-agent-smoke.test.ts
    --exclude tests/port-claim-concurrency.test.ts --exclude tests/cli-entrypoint.test.ts
    --exclude tests/codex-plugin-skills.test.ts
  charter_locked: true
  charter_hash: 47c9b4c50399754845fed9175f3bdecde746196442bebf0706afd8baec355b7d
status: GRADUATED
approved_at: '2026-11-26T17:10:02.185918Z'
github_pr: null
work_orders:
- id: WO-03.1
  slug: wo1-project-build-tools
  title: Project, board/library discovery, static check, and unit test model tools
  complexity: standard
  status: COMPLETED
  attempts: 1
  commit_sha: 1568a4f2487c72ffec34e6956fb26bc121528e9c
- id: WO-03.2
  slug: wo2-serial-diag-tools
  title: Unified PolicySerialSessionService, serial/diagnostics/telemetry tools, and
    advanced tools gate
  complexity: architect
  status: COMPLETED
  attempts: 1
  commit_sha: 7a74952edbdf294a3e3d944d276c392d7e154af4
- id: WO-03.3
  slug: wo3-cockpit-full-controls
  title: App-only pio_app_manage_workspaces and full Cockpit controls (launcher, rack,
    workspaces, config/deps)
  complexity: standard
  status: COMPLETED
  attempts: 1
  commit_sha: 1720bc3944d02c6259346e5ddeb2c15b97c517dd
- id: WO-03.4
  slug: wo4-serial-workbench-app
  title: Serial Monitor Workbench single-file MCP App, placeholder test fix, and 3-bundle
    gate
  complexity: architect
  status: COMPLETED
  attempts: 1
  commit_sha: bf6367dead77e808c749f2d03584e08acdc563d2
- id: WO-03.5
  slug: wo5-audit-fixes
  title: Audit Round 1 fixes for serial dispatch flags, activeSession cloning, spool
    preflight, and workbench fallback
  complexity: standard
  status: COMPLETED
  attempts: 1
  commit_sha: 1e2a8b0f4612b480e96c150a6e7190d29bf3117f
---

# PR-03 — Complete 22 Model + 6 App-Only Tools, Unified Serial Service & Serial Workbench App

## 1. PR Charter: Scope, Goals, & Non-Goals

### Scope & Goals
Deliver **`PR-03` (`pr-03-agy-full-tools-serial`)** on stacked branch `feat/pr-03-agy-full-tools-serial` from `feat/pr-02-agy-cockpit-mvp`, completing the entire **28-tool surface (22 model-facing + 6 app-only)**, introducing the unified single-owner **`PolicySerialSessionService` (`src/agy/state/serial-service.ts`)**, upgrading **PIO Workbench Cockpit (`cockpit.html`)** with full launcher/workspace/hardware controls, and shipping the **Serial Monitor Workbench (`serial.html`)** single-file MCP App:

1. **Project, Discovery, Check & Test Model Tools (`WO-03.1`, `complexity: standard`)**:
   - Implement `pio_boards`, `pio_libraries`, `pio_project_init`, `pio_manage_packages` in `src/agy/tools/project.ts`, plus `pio_check` and `pio_test` in `src/agy/tools/build.ts`, and wire into `src/agy/index.ts`.
   - Maintain strict annotations: read-only discovery (`pio_boards`, `pio_libraries` with `readOnlyHint: true, destructiveHint: false`), non-destructive quality/init (`pio_project_init`, `pio_check` with `readOnlyHint: false, destructiveHint: false`), and destructive/hardware-affecting (`pio_test`, `pio_manage_packages` with `destructiveHint: true`).
2. **Unified Serial Service, Serial Tools, & Diagnostics/Telemetry Backend Tools (`WO-03.2`, `complexity: architect`)**:
   - Create `src/agy/state/serial-service.ts`: process-wide `PolicySerialSessionService` singleton + single unforgeable `SerialSessionOwner`, executing every serial operation inside `service.run({ caller: { actor: "agent" } }, ...)`, teeing redacted output lines cleanly to `<projectDir>/.pio-mcp-workspace/logs/serial/<sessionId>.log` (for `fileView` + `pio_app_read_log_tail`), and cleaning up active sessions during server shutdown (`src/agy/index.ts`).
   - Create `src/agy/tools/serial.ts`: **`pio_serial_monitor`** (`_meta.ui.resourceUri = UI_URIS.serial`, `aux_pane` entrypoint `"PIO Serial"`, `readOnlyHint: false, destructiveHint: false`) and **`pio_serial_write`** (`destructiveHint: true` — `R3`), both backed by the unified serial service singleton.
   - Extend `src/agy/tools/diagnostics.ts`: **`pio_partition_table`** (strictly offline `readDevice: false`, `readOnlyHint: true`, `widget: "partition"`), **`pio_partition_compare`** (live flash read diff `readDevice: true, port`, `destructiveHint: true` — `R3`, `widget: "partition"`), **`pio_pin_audit`** (`readOnlyHint: true`, `widget: "pin-audit"`), and **`pio_telemetry_profile`** (`mode: "memory" | "power"`, passive serial + PPK2 `ampere` mode only — zero `power_source` actuation — `widget: "telemetry"` — `R3`). Attach `UI_URIS.diagnostics` on these diagnostic tools (in `PR-03`, `DiagnosticsApp` shows structured fallback/preview until `PR-04` renders the 5 inline visual views).
   - Add optional **`PIO_AGY_ENABLE_ADVANCED_TOOLS === "true"`** gate in `src/agy/` registering `pio_debug` (`src/core/debug/*`) and `pio_run_target` (`buildTarget` + `src/core/target-effects.ts` — ZERO `src/tools/run-target.ts` or `src/adapters/*` imports!). Default `false` so standard `tools/list` exposes `22` model tools + `6` app-only = `28` tools.
3. **`pio_app_manage_workspaces` + Full Cockpit Controls (`WO-03.3`, `complexity: standard`)**:
   - Implement **`pio_app_manage_workspaces`** (`_meta.ui.visibility: ["app"]`) in `src/agy/tools/app-only.ts` (bringing app-only count to **6 / 6** — `pio_app_safety_overview` and `pio_app_clear_automation` are permanently omitted under Option 2) using `validateProjectPath` + `getWorkspaces`/`addWorkspace`/`rewriteRegistry` + `PrefsStore` (`switch`/`add`) and `{ recordCommand: false, emitActivity: false }` so workspace UI calls never pollute build command history.
   - Upgrade `apps/src/cockpit/**` (and `apps/src/shared/styles.css` as needed) with Command Launcher (`pio_build`, `pio_clean`, `pio_check`, `pio_test`, `pio_flash`), Hardware Rack (start/stop serial session, lease status, inspect spool log), Workspace Switch/Add/Remove (`pio_app_manage_workspaces`), and Config & Deps view (`pio_project_context`, `pio_libraries`). Strictly NO Policy/Approvals/Audit/Automation UI (`cockpit.html` stays `< 1.2 MB` raw / `< 220 KB` gzip).
4. **Serial Monitor Workbench Single-File App & Protocol/Bundle Tests (`WO-03.4`, `complexity: architect`)**:
   - Create `apps/serial.html` & `apps/src/serial/**` and register `"serial"` in `apps/scripts/build-apps.mjs` (`apps/dist/serial.html`, raw ceiling `< 950 KB`, gzip `< 190 KB`), using `useAgyHostContext`, `RpcQueue` + `createDeltaPoller`, `SafeAnsiLog` (zero `dangerouslySetInnerHTML`), monotonic line-cursor streaming, regex filter persisted per port via `pio_app_save_prefs`, line selection → *"Attach Lines"* (`attachModelContext`) & *"Decode Backtrace"* (`pio_decode_backtrace` / `sendChatMessage`), collapsible TX console (`pio_serial_write`), and **"Open Spool File"** (`openWorkspaceFile` on `.pio-mcp-workspace/logs/serial/<sessionId>.log` with `pio_app_read_log_tail` fallback).
   - Update `tests/agy/server-core.test.ts` (mock missing bundle dir/statSync for placeholder fallback tests now that all 3 HTML bundles build cleanly on disk), `tests/agy/server-protocol.test.ts`, `tests/agy/app-only-mvp.test.ts`, and `tests/agy/ui-bundles.test.ts` for all **28 tools (22 model + 6 app-only)** and **all 3 built single-file bundles**.

### Non-Goals (Deferred to `PR-04`–`PR-05` or Forbidden)
- **Zero edits** to `src/core/**`, `src/tools/**`, `src/utils/**`, `src/boards/**`, `src/api/**`, `src/index.ts`, `web/**`, or `plugins/platformio-mcp/**`.
- **Zero new imports from `src/adapters/*`** anywhere in `src/agy/` (in particular, never import `src/tools/run-target.ts`, `src/tools/flash-verification.ts`, or `src/tools/manifest-upload.ts`).
- **Do not** implement the 5 new inline views (`partition`, `pin-audit`, `telemetry`, `pipeline`, `devices`) inside `apps/src/diagnostics/**` yet — those belong to `PR-04`.
- **Do not** re-introduce `pio_app_safety_overview`, `pio_app_clear_automation`, `default-policy.yaml`, or Cockpit Safety/Approvals/Audit panels.

## 2. Architectural Requirements, Cross-PR Interfaces, & Required Skills/Tools

### Cross-PR & Internal Contracts
1. **Minimal-Core-Mutation Invariant**:
   - `git diff --name-only feat/pr-02-agy-cockpit-mvp..HEAD -- src/core src/tools src/utils src/boards src/api src/index.ts web` MUST be empty (`0` files).
2. **Complete 28-Tool Catalog Contract (`22` Model + `6` App-Only)**:
   - **Model Tools (`22`, omitting `visibility`)**:
     - Discovery/WS (6): `pio_workbench`, `pio_project_context`, `pio_devices`, `pio_boards`, `pio_libraries`, `pio_task_status`
     - Build/Quality/Init (6): `pio_project_init`, `pio_build`, `pio_clean`, `pio_check`, `pio_test`, `pio_manage_packages`
     - Hardware/Serial/Control (4): `pio_flash`, `pio_serial_monitor`, `pio_serial_write`, `pio_task_control`
     - Diagnostics/Telemetry (6): `pio_decode_backtrace`, `pio_size_report`, `pio_partition_table`, `pio_partition_compare`, `pio_pin_audit`, `pio_telemetry_profile`
   - **App-Only Tools (`6`, `_meta: { ui: { visibility: ["app"] } }`)**:
     `pio_app_snapshot`, `pio_app_poll_delta`, `pio_app_read_log_tail`, `pio_app_save_prefs`, `pio_app_query_size_symbols`, `pio_app_manage_workspaces`.
3. **Unified `PolicySerialSessionService` & Telemetry Contract (`src/agy/state/serial-service.ts`)**:
   - One singleton `PolicySerialSessionService` + owner per server process so `pio_serial_monitor`, `pio_serial_write`, `pio_telemetry_profile`, and Cockpit never contend on separate `DeviceLeaseStore` owners (`B9`).
   - Every service method call MUST execute inside `service.run({ caller: { actor: "agent" } }, ...)` so `PolicySerialSessionService`'s `AsyncLocalStorage` context is always populated while Option-2 `enablePolicyBypassMode()` handles underlying policy checks in memory.
   - Every tool `structuredContent` payload stays strictly `< 512 KB`; every bundle stays `< 1.2 MB` (`cockpit.html`) or `< 950 KB` (`serial.html`, `diagnostics.html`) raw with zero `dangerouslySetInnerHTML`, zero `eval(`/`new Function(`, and zero external `http(s)://` URLs.
4. **Placeholder Bundle Test Update Note (`PR-02` Carryover)**:
   - Remember `tests/agy/server-core.test.ts` (lines 311–325) previously asserted unbuilt `serial` returned `fromBundle: false`. Once `apps/dist/serial.html` is built by `PR-03`, isolate placeholder/empty-override fallback tests by passing/mocking missing dist checks (or testing with `fs.statSync` spy) cleanly while keeping `tests/agy/**` strictly Node-only (`B5`).
5. **Governance Rules (`B2` & `B3`)**:
   - ZERO `{a,b}` brace globs in any `WORKORDER.md` `allowed_files` or `PROJECT.md`. WO directories MUST match `^wo\d+[a-z]?-[a-z0-9-]+$`.
   - Tier 2 PA MUST commit `PROJECT.md` + `wo*/WORKORDER.md` (and any `.memory/` / `GEMINI.md` updates) BEFORE spawning each `pa-tier3-engineer` worker (`B3`).

### Required Skills & Verification Floor
- **Required Skills (`PR-03`)**: `house-style-docs`, `mcp-app-development`, `embedded-systems`.
- **Verification Floor**:
  - `npm run agy:build`
  - `npx tsc --noEmit`
  - `npx eslint "src/agy/**/*.ts"`
  - `npm run agy:test`
  - `npx vitest run tests --exclude tests/mcp.test.ts --exclude tests/mcp-agent-smoke.test.ts --exclude tests/port-claim-concurrency.test.ts --exclude tests/cli-entrypoint.test.ts --exclude tests/codex-plugin-skills.test.ts`

## 3. Implementation Plan & Work Order Breakdown

### Goal Description
Deliver `PR-03` (`feat/pr-03-agy-full-tools-serial`) stacked cleanly on `feat/pr-02-agy-cockpit-mvp`, completing the entire **28-tool Option-2 surface (`22` model-facing + `6` app-only)**, adding the unified single-owner `PolicySerialSessionService` (`src/agy/state/serial-service.ts`), upgrading **PIO Workbench Cockpit (`cockpit.html`)** with full launcher, hardware rack, workspace management, and config/deps controls, and shipping the **Serial Monitor Workbench (`serial.html`)** single-file MCP App (`< 950 KB` raw / `< 190 KB` gzip).

### User Review Required
> [!IMPORTANT]
> - **Option 2 Scope Preserved**: `pio_app_safety_overview` and `pio_app_clear_automation` remain permanently omitted; Cockpit contains zero Policy, Approvals, Audit, or Automation panels.
> - **Telemetry Safety Invariant**: `pio_telemetry_profile` (`mode: "power"`, `source: "ppk2"`) enforces strictly passive `ampere` mode only (zero `power_source` actuation), and `pio_partition_table` enforces strictly offline `readDevice: false` (live reads require `pio_partition_compare` with `destructiveHint: true`).
> - **Optional Advanced Tools Gate**: `pio_debug` (`src/core/debug/*`) and `pio_run_target` (`buildTarget` + `src/core/target-effects.ts`) remain hidden by default unless `PIO_AGY_ENABLE_ADVANCED_TOOLS=true`, with zero `src/adapters/*` or `src/tools/run-target.ts` imports.

### Proposed Changes & Work Order Breakdown

| WO ID | Slug | Complexity | Scope Summary | Required Skills |
| :--- | :--- | :--- | :--- | :--- |
| `WO-03.1` | `wo1-project-build-tools` | `standard` | `[MODIFY]` [project.ts](src/agy/tools/project.ts) (`pio_boards`, `pio_libraries`, `pio_project_init`, `pio_manage_packages`), [build.ts](src/agy/tools/build.ts) (`pio_check`, `pio_test`), [index.ts](src/agy/index.ts); `[NEW]` [pr03-project-build-tools.test.ts](tests/agy/pr03-project-build-tools.test.ts); `[MODIFY]` [mvp-tools.test.ts](tests/agy/mvp-tools.test.ts), [app-only-mvp.test.ts](tests/agy/app-only-mvp.test.ts), [server-protocol.test.ts](tests/agy/server-protocol.test.ts) (`21` tools) | `house-style-docs`, `embedded-systems` |
| `WO-03.2` | `wo2-serial-diag-tools` | `architect` | `[NEW]` [serial-service.ts](src/agy/state/serial-service.ts) (single-owner `PolicySerialSessionService`, `service.run({ caller: { actor: "agent" } })`, redacted spool teeing), [serial.ts](src/agy/tools/serial.ts) (`pio_serial_monitor`, `pio_serial_write`), [advanced.ts](src/agy/tools/advanced.ts) (`PIO_AGY_ENABLE_ADVANCED_TOOLS` gate for `pio_debug` + `pio_run_target`); `[MODIFY]` [diagnostics.ts](src/agy/tools/diagnostics.ts) (`pio_partition_table`, `pio_partition_compare`, `pio_pin_audit`, `pio_telemetry_profile`), [index.ts](src/agy/index.ts) (session cleanup on `dispose()`); `[NEW]` [pr03-serial-diag-tools.test.ts](tests/agy/pr03-serial-diag-tools.test.ts); `[MODIFY]` [server-core.test.ts](tests/agy/server-core.test.ts), [mvp-tools.test.ts](tests/agy/mvp-tools.test.ts), [app-only-mvp.test.ts](tests/agy/app-only-mvp.test.ts), [server-protocol.test.ts](tests/agy/server-protocol.test.ts) (`27` tools) | `house-style-docs`, `mcp-app-development`, `embedded-systems` |
| `WO-03.3` | `wo3-cockpit-full-controls` | `standard` | `[MODIFY]` [app-only.ts](src/agy/tools/app-only.ts) (`pio_app_manage_workspaces` with `{ recordCommand: false, emitActivity: false }`), [index.ts](src/agy/index.ts), [CockpitApp.tsx](apps/src/cockpit/CockpitApp.tsx), [types.ts](apps/src/cockpit/types.ts), [styles.css](apps/src/shared/styles.css) (Command Launcher, Hardware Rack serial/spool controls, Workspace Add/Remove, Config & Deps); `[MODIFY]` [cockpit.test.tsx](apps/src/__tests__/cockpit.test.tsx), [app-only-mvp.test.ts](tests/agy/app-only-mvp.test.ts), [mvp-tools.test.ts](tests/agy/mvp-tools.test.ts), [server-protocol.test.ts](tests/agy/server-protocol.test.ts) (`28` tools) | `house-style-docs`, `mcp-app-development` |
| `WO-03.4` | `wo4-serial-workbench-app` | `architect` | `[NEW]` [serial.html](apps/serial.html), [SerialApp.tsx](apps/src/serial/SerialApp.tsx), [main.tsx](apps/src/serial/main.tsx), [types.ts](apps/src/serial/types.ts), [serial.test.tsx](apps/src/__tests__/serial.test.tsx); `[MODIFY]` [styles.css](apps/src/shared/styles.css), [build-apps.mjs](apps/scripts/build-apps.mjs), [vite.config.ts](apps/vite.config.ts), [server-core.test.ts](tests/agy/server-core.test.ts) (placeholder fallback isolation), [ui-bundles.test.ts](tests/agy/ui-bundles.test.ts), [server-protocol.test.ts](tests/agy/server-protocol.test.ts) (`3` built bundles + `28` tools) | `house-style-docs`, `mcp-app-development`, `embedded-systems` |
| `WO-03.5` | `wo5-audit-fixes` | `standard` | `[MODIFY]` [serial.ts](src/agy/tools/serial.ts) (`{ recordCommand: false, emitActivity: false }` for `status`/`read`; `structuredClone` for `activeSession`/`sessions`), [serial-service.ts](src/agy/state/serial-service.ts) (pre-validate spool dir + rollback `sessions.stop` on post-start failure), [workbench.ts](src/agy/tools/workbench.ts) (normalize empty `activeWorkspace` before `??`), [pr03-serial-diag-tools.test.ts](tests/agy/pr03-serial-diag-tools.test.ts), [mvp-tools.test.ts](tests/agy/mvp-tools.test.ts) | `house-style-docs`, `mcp-app-development`, `embedded-systems` |

### Resource Impact Assessment
- **Memory & Payload Budgets**: Every MCP tool `structuredContent` envelope stays strictly `< 512 KB` via `buildAgyToolResult`/`enforceStructuredContentCeiling`; serial session buffers are bounded (`SerialSessionBuffer` defaults + `EventTracker` 500-line/256 KiB ring buffers), and UI bundles stay `< 1.2 MB` (`cockpit.html`) and `< 950 KB` / `< 190 KB` gzip (`serial.html`, `diagnostics.html`).
- **Hardware Power & Custody**: One process-wide `PolicySerialSessionService` + `SerialSessionOwner` prevents `DeviceLeaseStore` contention; `pio_telemetry_profile` (`ppk2`) permits passive `ampere` mode only; destructive device operations (`pio_test`, `pio_manage_packages`, `pio_serial_write`, `pio_partition_compare`, `pio_run_target`) declare `destructiveHint: true`.
- **Security & CSP**: Single-file bundles enforce `default-src 'none'`, zero `dangerouslySetInnerHTML`, zero `eval`/`new Function`, zero external `http(s)://` URLs, secret redaction in spool logs (`redactSecretsInText`), and zero `src/adapters/*` imports in `src/agy/`.

### Verification Plan
1. Execute `WO-03.1` -> `WO-03.2` -> `WO-03.3` -> `WO-03.4` sequentially on stacked branches (`pr-03-agy-full-tools-serial/wo1-project-build-tools` .. `wo4-serial-workbench-app`), verifying each via `~/.local/bin/pa wo verify <WO-ID>` (`npm run agy:build && npx tsc --noEmit && npx eslint "src/agy/**/*.ts" && npm run agy:test`).
2. Fast-forward `feat/pr-03-agy-full-tools-serial`, execute the complete `charter.verification_floor` (including the legacy Vitest suite and Minimal-Core-Mutation diff check), and pass Cold-Firewall Audit (`Step 6A`) prior to `pa pr graduate PR-03` (`Step 6B`).

## 4. Outcome & Session Log

<!-- pa:graduation-summary start -->
### Graduation Summary (`PR-03` / `pr-03-agy-full-tools-serial` — `GRADUATED`)

- **Completed Date:** 2026-11-26
- **Graduation Mode:** `external`
- **Latest Audit:** Round 2 — `APPROVED` (`f4510c8c7e1f`)

| WO-ID | Status | Attempts | Commit SHA |
|---|---|---|---|
| WO-03.1 | COMPLETED | 1 | `1568a4f2487c` |
| WO-03.2 | COMPLETED | 1 | `7a74952edbdf` |
| WO-03.3 | COMPLETED | 1 | `1720bc3944d0` |
| WO-03.4 | COMPLETED | 1 | `bf6367dead77` |
| WO-03.5 | COMPLETED | 1 | `1e2a8b0f4612` |
<!-- pa:graduation-summary end -->

### Session Log (`memory_mode: external`)

| Work Order | Outcome | Verified Commit | Receipt | Notes |
| :--- | :--- | :--- | :--- | :--- |
| `WO-03.1` | COMPLETED | `37130cd1` | `rcpt_5b30a0b123da` | `pio_boards`, `pio_libraries`, `pio_project_init`, `pio_manage_packages`, `pio_check`, `pio_test` (`21` tools) |
| `WO-03.2` | COMPLETED | `b98448fd` | `rcpt_3b4ff9fc48f1` | Unified `AgySerialService` (`src/agy/state/serial-service.ts`), `pio_serial_monitor`, `pio_serial_write`, `pio_partition_table`, `pio_partition_compare`, `pio_pin_audit`, `pio_telemetry_profile`, `PIO_AGY_ENABLE_ADVANCED_TOOLS` gate (`27` tools) |
| `WO-03.3` | COMPLETED | `bf6367de` | `rcpt_2caa452cabf7` | `pio_app_manage_workspaces` (`{ recordCommand: false, emitActivity: false }`), full Cockpit Option-2 controls (`28` tools) |
| `WO-03.4` | COMPLETED | `9bb01c51` | `rcpt_4a091e29df30` | `apps/serial.html` + `apps/src/serial/**` (`apps/dist/serial.html`), isolated `server-core.test.ts` placeholder fallback tests, 3-bundle + 28-tool protocol gates |
| `WO-03.5` | COMPLETED | `9fa6a6ec` | `rcpt_b7c277eae29a` | Audit Round 1 fixes (`{ recordCommand: false, emitActivity: false }` on `status`/`read`, `structuredClone` `activeSession`/`sessions`, `resolveSafeSpoolLogDir` preflight + `sessions.stop` rollback, `pio_workbench` empty `activeWorkspace` fallback, regression tests) |
| Audit R2 | APPROVED | `f4510c8c` -> `b90c2ffb` | — | Cold-Firewall Audit Round 2 (`0` blocking, `0` non-blocking findings) |
| Graduation | GRADUATED | `def85b39` | — | `pa pr graduate PR-03` (`tests/agy`: 9 files / 56 passed; `apps`: 5 files / 39 passed; legacy `vitest`: 258 files / 2126 passed, 3 skipped; Minimal-Core-Mutation: `0` files) |

### Landed Artifacts & PR-04 Base Interfaces
- **Bundles (`apps/dist/`)**:
  - `cockpit.html`: `672,866 B` (`657.1 KiB`) raw / `169.9 KiB` Vite gzip (`172,215 B` / `168.2 KiB` gzip-9)
  - `diagnostics.html`: `653,239 B` (`637.9 KiB`) raw / `165.4 KiB` Vite gzip (`167,626 B` / `163.7 KiB` gzip-9)
  - `serial.html`: `664,066 B` (`648.5 KiB`) raw / `169.3 KiB` gzip (`171,642 B` / `167.6 KiB` gzip-9)
- **Tools Ready for `PR-04` Diagnostics Inline Views**: `pio_partition_table` (`widget: "partition"`), `pio_partition_compare` (`widget: "partition"`), `pio_pin_audit` (`widget: "pin-audit"`), `pio_telemetry_profile` (`widget: "telemetry"`), `pio_devices` / `pio_workbench` (`UI_URIS.diagnostics` remains ready for `partition`, `pin-audit`, `telemetry`, `pipeline`, `devices` views in `apps/src/diagnostics/**`).
