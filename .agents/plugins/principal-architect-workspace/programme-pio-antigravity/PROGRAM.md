---
schema_version: 1
programme_id: prog-pio-antigravity
title: 'PIO Antigravity: Native MCP Apps Workbench & Curated Server'
base_branch: feat/fast-direct-upload-bootloop-catch
status: COMPLETED
prs:
- id: PR-01
  slug: pr-01-agy-server-foundation
  title: Core Antigravity MCP Server, Option-2 Policy Bypass, Symlink Launcher & MVP
    Tools
  branch: feat/pr-01-agy-server-foundation
  base_branch: feat/fast-direct-upload-bootloop-catch
  depends_on: []
  allowed_modules:
  - src/core/policy/bypass.ts
  - src/core/policy/load-policy.ts
  - src/core/policy/revision-guard.ts
  - src/core/action-dispatcher.ts
  - src/agy/**
  - plugins/pio-antigravity/**
  - tests/agy/**
  - package.json
  - docs/pio-antigravity-design-spec.md
  required_skills:
  - house-style-docs
  - mcp-app-development
  - plugin
  status: GRADUATED
  github_pr: null
- id: PR-02
  slug: pr-02-agy-cockpit-mvp
  title: Apps Single-File Build, Shared Bridge, Cockpit MVP & Unified Diagnostics
    (backtrace + size)
  branch: feat/pr-02-agy-cockpit-mvp
  base_branch: feat/pr-01-agy-server-foundation
  depends_on:
  - PR-01
  allowed_modules:
  - apps/**
  - src/agy/resources.ts
  - src/agy/tools/app-only.ts
  - src/agy/index.ts
  - tests/agy/**
  - package.json
  - vitest.config.ts
  required_skills:
  - mcp-app-development
  - house-style-docs
  status: GRADUATED
  github_pr: null
- id: PR-03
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
  status: GRADUATED
  github_pr: null
- id: PR-04
  slug: pr-04-agy-inline-diagnostics
  title: Unified Diagnostics Remaining 5 Views (partition, pin-audit, telemetry, pipeline,
    devices)
  branch: feat/pr-04-agy-inline-diagnostics
  base_branch: feat/pr-03-agy-full-tools-serial
  depends_on:
  - PR-03
  allowed_modules:
  - apps/src/diagnostics/**
  - apps/src/__tests__/**
  - src/agy/tools/diagnostics.ts
  - src/agy/tools/build.ts
  - src/agy/tools/flash.ts
  - src/agy/tools/devices.ts
  - tests/agy/**
  required_skills:
  - mcp-app-development
  - embedded-systems
  - house-style-docs
  status: GRADUATED
  github_pr: null
- id: PR-05
  slug: pr-05-agy-hardening-cutover
  title: Concurrency & CSP Hardening, Full Regression Gate & Parallel Plugin Cutover
  branch: feat/pr-05-agy-hardening-cutover
  base_branch: feat/pr-04-agy-inline-diagnostics
  depends_on:
  - PR-04
  allowed_modules:
  - src/agy/**
  - apps/**
  - plugins/pio-antigravity/**
  - tests/agy/**
  - docs/pio-antigravity-design-spec.md
  required_skills:
  - plugin
  - mcp-app-development
  - house-style-docs
  status: GRADUATED
  github_pr: null
- id: PR-06
  slug: pr-06-agy-launcher-diagnostics-polish
  title: Fix launcher PATH precedence and enrich pio_build / pio_task_status model
    text
  branch: feat/pr-06-agy-launcher-diagnostics-polish
  base_branch: feat/pr-05-agy-hardening-cutover
  depends_on:
  - PR-05
  allowed_modules:
  - plugins/pio-antigravity/scripts/launch-pio-agy.mjs
  - src/agy/tools/build.ts
  - tests/agy/server-protocol.test.ts
  - tests/agy/mvp-tools.test.ts
  required_skills:
  - house-style-docs
  status: GRADUATED
  github_pr: null
- id: PR-07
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
  status: GRADUATED
  github_pr: null
- id: PR-08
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
  status: GRADUATED
  github_pr: null
- id: PR-09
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
  status: GRADUATED
  github_pr: null
- id: PR-10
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
  status: GRADUATED
  github_pr: null
- id: PR-11
  slug: pr-11-agy-audit-containment-and-serial-shim
  title: Enforce fail-closed audit containment, fix EventTracker mcpContext leak,
    and add pio_app_serial_poll shim
  branch: feat/pr-11-agy-audit-containment-and-serial-shim
  base_branch: feat/pr-10-agy-cockpit-task-details-panel
  depends_on:
  - PR-10
  allowed_modules:
  - src/agy/dispatch.ts
  - src/agy/state/event-tracker.ts
  - src/agy/tools/serial.ts
  - src/agy/tools/app-only.ts
  - src/agy/index.ts
  - apps/src/cockpit/CockpitApp.tsx
  - apps/src/serial/SerialApp.tsx
  - tests/agy/server-core.test.ts
  - tests/agy/app-only-mvp.test.ts
  - tests/agy/mvp-tools.test.ts
  - tests/agy/hardening.test.ts
  - tests/agy/server-protocol.test.ts
  - tests/agy/pr03-serial-diag-tools.test.ts
  - apps/src/__tests__/cockpit.test.tsx
  - apps/src/__tests__/serial.test.tsx
  - apps/src/__tests__/hardening.test.tsx
  required_skills:
  - house-style-docs
  - mcp-app-development
  status: GRADUATED
  github_pr: null
- id: PR-12
  slug: pr-12-agy-live-sync-and-surface-scoping
  title: Add cross-process statSync live sync, live log tail refresh, and Global vs
    Side Pane surface scoping
  branch: feat/pr-12-agy-live-sync-and-surface-scoping
  base_branch: feat/pr-11-agy-audit-containment-and-serial-shim
  depends_on:
  - PR-11
  allowed_modules:
  - src/agy/state/event-tracker.ts
  - src/agy/state/prefs-store.ts
  - src/agy/tools/app-only.ts
  - src/agy/tools/workbench.ts
  - apps/src/shared/bridge.ts
  - apps/src/shared/styles.css
  - apps/src/cockpit/types.ts
  - apps/src/cockpit/CockpitApp.tsx
  - tests/agy/server-core.test.ts
  - tests/agy/app-only-mvp.test.ts
  - tests/agy/mvp-tools.test.ts
  - apps/src/__tests__/cockpit.test.tsx
  - apps/src/__tests__/hardening.test.tsx
  required_skills:
  - house-style-docs
  - mcp-app-development
  status: GRADUATED
  github_pr: null
- id: PR-13
  slug: pr-13-agy-post-flash-boot-capture
  title: Add unified AgySerialService post-flash boot capture, global default setting,
    and pio_flash schema/docs polish
  branch: feat/pr-13-agy-post-flash-boot-capture
  base_branch: feat/pr-12-agy-live-sync-and-surface-scoping
  depends_on:
  - PR-12
  allowed_modules:
  - src/agy/state/prefs-store.ts
  - src/agy/tools/flash.ts
  - src/agy/tools/app-only.ts
  - src/agy/index.ts
  - apps/src/cockpit/types.ts
  - apps/src/cockpit/CockpitApp.tsx
  - apps/src/shared/styles.css
  - plugins/pio-antigravity/rules/AGENTS.md
  - plugins/pio-antigravity/skills/pio-antigravity/SKILL.md
  - tests/agy/mvp-tools.test.ts
  - tests/agy/app-only-mvp.test.ts
  - tests/agy/server-core.test.ts
  - apps/src/__tests__/cockpit.test.tsx
  required_skills:
  - house-style-docs
  - mcp-app-development
  status: GRADUATED
  github_pr: null
- id: PR-14
  slug: pr-14-agy-usb-cdc-soak-reconnect
  title: Add USB-CDC mid-soak auto-reconnect, POSIX 0-byte EOF disconnect transport,
    non-resetting DTR/RTS re-open, and pio_flash session handoff
  branch: feat/pr-14-agy-usb-cdc-soak-reconnect
  base_branch: feat/pr-13-agy-post-flash-boot-capture
  depends_on:
  - PR-13
  allowed_modules:
  - src/agy/state/serial-transport.ts
  - src/agy/state/serial-service.ts
  - src/agy/tools/serial.ts
  - src/agy/tools/flash.ts
  - src/agy/index.ts
  - apps/src/serial/types.ts
  - apps/src/serial/SerialApp.tsx
  - apps/src/cockpit/types.ts
  - apps/src/cockpit/CockpitApp.tsx
  - plugins/pio-antigravity/rules/AGENTS.md
  - plugins/pio-antigravity/skills/pio-antigravity/SKILL.md
  - tests/agy/usb-cdc-soak-reconnect.test.ts
  - tests/agy/pr03-serial-diag-tools.test.ts
  - tests/agy/mvp-tools.test.ts
  - apps/src/__tests__/serial.test.tsx
  - apps/src/__tests__/cockpit.test.tsx
  required_skills:
  - house-style-docs
  - mcp-app-development
  - embedded-systems
  status: GRADUATED
  github_pr: null
---

# PIO Antigravity: Native MCP Apps Workbench & Curated Server

## 1. Architectural Vision & System Invariants

Programme `prog-pio-antigravity` delivers **Option A (`pio-antigravity`)** with **Option 2 (Surgical 3-Choke-Point Policy Bypass)**: an Antigravity-native PlatformIO MCP server (`src/agy/`), single-file SEP-1865 MCP Apps UI suite (`apps/`), and parallel Antigravity plugin (`plugins/pio-antigravity/`, MCP server `pio-antigravity_pio`) layered cleanly over the upstream `src/core/`, `src/tools/`, `src/utils/`, and `src/boards/` primitives.

### System Invariants Across All PRs (`PR-01`–`PR-05`)

1. **Minimal-Core-Mutation (Option 2 Surgical Bypass)**:
   - `git diff --name-only feat/fast-direct-upload-bootloop-catch..HEAD -- src/core src/tools src/utils src/boards src/api src/index.ts web` MUST contain **ONLY** these 4 files:
     - `src/core/policy/bypass.ts` (new, ~30 LOC)
     - `src/core/policy/load-policy.ts` (1-line early return when `isPolicyBypassEnabled()` is `true`)
     - `src/core/policy/revision-guard.ts` (1-line early return when `isPolicyBypassEnabled()` is `true`)
     - `src/core/action-dispatcher.ts` (2-line early returns in `authorizeAction` and `planAction` when `isPolicyBypassEnabled()` is `true`)
   - Default bypass flag is `false` so all existing CLI, legacy MCP server, and policy unit tests run 100% unchanged. `src/agy/index.ts` calls `enablePolicyBypassMode()` once immediately on startup (in-memory `standalone` state with `redact_secrets_from_logs: true`, `require_device_lock_for_upload: true`, zero policy YAML/JSON disk I/O).
   - Zero mutations anywhere in `src/tools/`, `src/utils/`, `src/boards/`, `src/api/`, `src/index.ts`, or `web/`. `src/agy/` MUST NEVER import `src/core/dashboard.ts`, `src/api/server.ts`, `src/index.ts`, or `src/adapters/*`.
2. **Safety Primitives Retained Without Policy Ceremony**:
   - Cross-process UART / device custody (`hardwareLockManager`, `DeviceLeaseStore` sharing `~/.platformio-mcp` `SERVER_DATA_DIR`), log/prompt secret redaction (`redactSecretsInText`), path/argv validation (`validateProjectPath`, `validateEnvironmentName`), and honest MCP tool safety annotations (`readOnlyHint` vs. `destructiveHint`) remain strictly enforced.
   - All multi-tenant lab policy infrastructure (`default-policy.yaml`, `ACTION_POLICY_MAP`, `.pio-mcp-policy.json` intersection, `pio_app_safety_overview`, `pio_app_clear_automation`, Cockpit Safety/Approvals/Audit tabs) is dropped.
3. **Python `fnmatch`-Safe Paths & Naming (`B2`)**:
   - **Zero `{a,b}` brace globs** in `PROGRAM.md`, `PROJECT.md` `allowed_modules`, or `WORKORDER.md` `allowed_files`.
   - Every Work Order directory name matches `^wo\d+[a-z]?-[a-z0-9-]+$` (e.g., `wo1-policy-bypass-server-core`, never dots).
4. **Raw `tools/list` Visibility Contract (`B6`)**:
   - Complete surface = **29 tools**: **22 model-facing tools** + **7 app-only tools (`_meta.ui.visibility: ["app"]`)** (after `PR-11` added `pio_app_serial_poll` for read-only UI serial `status`/`read` polling so 100% of model-facing tools are always audited).
   - Model tools omit `visibility` (or keep default `[model, app]`) so both the LLM and `app.callServerTool()` can invoke them. App-only tools (`pio_app_*`) declare `_meta.ui.visibility: ["app"]` in `tools/list`; Antigravity filters them from the LLM while permitting UI RPC calls and restricting `recordCommand: false` + `mcpContext.exit` strictly to `APP_ONLY_SILENT_TOOLS`. Never strip app-only tools server-side.
5. **3 Consolidated Single-File MCP Apps & Realistic Ceilings (`B1`, `R1`)**:
   - `ui://pio-agy/cockpit/v1.html` (`aux_pane` + `global`, raw HTML `< 1.2 MB`)
   - `ui://pio-agy/serial/v1.html` (`aux_pane`, raw HTML `< 950 KB`)
   - `ui://pio-agy/diagnostics/v1.html` (`inline` multi-view router switching on `structuredContent.widget`: `backtrace`, `size`, `partition`, `pin-audit`, `telemetry`, `pipeline`, `devices`; raw HTML `< 950 KB`)
   - Every resource serves MIME `text/html;profile=mcp-app` (`RESOURCE_MIME_TYPE` from `@modelcontextprotocol/ext-apps/server`) with strict `_meta.ui.csp` (`default-src 'none'`, zero remote origins, zero `dangerouslySetInnerHTML`). Every tool `structuredContent` payload MUST remain `< 512 KB`.
6. **Symlink-Safe Plugin Launch & Dual Data Roots (`B4`)**:
   - `plugins/pio-antigravity/mcp_config.json` invokes `node` with `["${PLUGIN_ROOT}/scripts/launch-pio-agy.mjs", "--plugin-data=${PLUGIN_DATA}"]` (zero `..` in `argv[1]`).
   - `launch-pio-agy.mjs` augments macOS `PATH` (`~/.platformio/penv/bin`, `/opt/homebrew/bin`, `/usr/local/bin`), resolves symlinks via `fs.realpathSync`, preserves `SERVER_DATA_DIR` at `~/.platformio-mcp` for shared UART locks, and passes `--plugin-data` only for UI preferences (`ui-prefs.json`).
7. **Unified Serial Session Service (`B9`)**:
   - A single process-wide `PolicySerialSessionService` singleton + owner in `src/agy/state/serial-service.ts` backs `pio_serial_monitor`, `pio_serial_write`, and Cockpit Hardware Rack controls, teeing redacted serial output to `<projectDir>/.pio-mcp-workspace/logs/serial/<sessionId>.log` for `fileView` (`com.google.antigravity/toggle-aux-pane`) inspection.
8. **CI-Safe Test Split & Pre-Existing Base Exclusions (`B5`)**:
   - `tests/agy/*.test.ts` stays **strictly Node-only** (no React/DOM/`@modelcontextprotocol/ext-apps/react`; `apps/dist/*.html` assertions gated on `fs.existsSync` unless `PIO_AGY_REQUIRE_BUNDLES=1`). UI React/jsdom tests live in `apps/src/__tests__/*.test.ts*`.
   - `verification_floor` commands scope ESLint away from pre-existing WIP `src/utils/build-cache.ts` unused-var errors and exclude pre-existing `tests/codex-plugin-skills.test.ts` failures on base commit `657350be`.

---

## 2. Cross-PR Contracts & Interfaces

### Stacked Branch & Interface Progression
1. **`PR-01` (`feat/pr-01-agy-server-foundation`)**:
   - **Exports (`src/core/policy/bypass.ts`)**: `enablePolicyBypassMode()`, `disablePolicyBypassMode()`, `isPolicyBypassEnabled()`, `buildBypassPolicyState(workspaceDir?)`.
   - **Exports (`src/agy/`)**:
     - `src/agy/dispatch.ts`: `dispatchAgyTool(toolName, projectDir, handler, opts?)` (wraps `mcpContext.run`, `registerCommand`/`updateCommandStatus`, `redactSecretsInText`, `< 512 KB` envelope, `PlatformIOError` normalization).
     - `src/agy/result.ts`: `buildAgyToolResult({ widget, text, structuredContent, meta?, isError? })` enforcing `< 512 KB` byte ceiling.
     - `src/agy/resources.ts`: `UI_URIS` (`cockpit`, `serial`, `diagnostics`), `loadAppHtml(bundleName)` with `PIO_AGY_APP_HTML_DIR` override and valid placeholder fallback prior to `PR-02`.
     - `src/agy/state/event-tracker.ts` (delta revision tracking + lazy 15s hardware scan) and `src/agy/state/prefs-store.ts` (`--plugin-data/ui-prefs.json`).
     - `src/agy/index.ts`: `createAgyServer(options?)` + stdio entrypoint.
   - **Tools landed in `PR-01` (14 tools)**:
     - Model (10): `pio_workbench`, `pio_project_context`, `pio_devices`, `pio_build`, `pio_flash`, `pio_clean`, `pio_task_status`, `pio_task_control`, `pio_decode_backtrace`, `pio_size_report`.
     - App-only (4): `pio_app_snapshot`, `pio_app_poll_delta`, `pio_app_read_log_tail`, `pio_app_save_prefs`.
2. **`PR-02` (`feat/pr-02-agy-cockpit-mvp`, stacked on `PR-01`)**:
   - **Adds `apps/` single-file workspace**: `apps/package.json` + `apps/package-lock.json`, `apps/src/shared/{bridge.ts, theme.ts, safe-ansi.tsx, styles.css}` (`RpcQueue` `MAX_IN_FLIGHT = 4`, capability gating, `fileView` with automatic `pio_app_read_log_tail` fallback in `global` sidebar view).
   - **Bundles landed**: `cockpit.html` (`< 1.2 MB`), `diagnostics.html` (`< 950 KB`, views: `backtrace`, `size`).
   - **App-only tool added (+1 → 5)**: `pio_app_query_size_symbols` (`section`, `query`, `offset`, `limit`).
3. **`PR-03` (`feat/pr-03-agy-full-tools-serial`, stacked on `PR-02`)**:
   - **Adds `src/agy/state/serial-service.ts`**: unified `PolicySerialSessionService` singleton + log teeing.
   - **Model tools added (+12 → 22)**: `pio_boards`, `pio_libraries`, `pio_project_init`, `pio_check`, `pio_test`, `pio_manage_packages`, `pio_serial_monitor`, `pio_serial_write`, `pio_partition_table`, `pio_partition_compare`, `pio_pin_audit`, `pio_telemetry_profile` (plus `PIO_AGY_ENABLE_ADVANCED_TOOLS=true` gate for `pio_debug`, `pio_run_target`).
   - **App-only tool added (+1 → 6, complete)**: `pio_app_manage_workspaces`.
   - **Bundles landed/upgraded**: `serial.html` (`< 950 KB`) + full `cockpit.html` controls (no Policy/Audit tabs).
4. **`PR-04` (`feat/pr-04-agy-inline-diagnostics`, stacked on `PR-03`)**:
   - **Adds remaining 5 views inside `diagnostics.html`**: `partition`, `pin-audit`, `telemetry`, `pipeline`, `devices`, and attaches `_meta.ui.resourceUri` to all corresponding model tools while keeping `diagnostics.html < 950 KB`.
5. **`PR-05` (`feat/pr-05-agy-hardening-cutover`, stacked on `PR-04`)**:
   - Hardening tests (`RpcQueue` stress, capability gating, CSP static checks, bundle size ceiling CI tests, Minimal-Core-Mutation assertion `tests/agy/minimal-core-mutation.test.ts`), symlink install dry-run validation, and updated docs/design-spec cutover.
6. **`PR-06` (`feat/pr-06-agy-launcher-diagnostics-polish`, stacked on `PR-05`)**:
   - Fixes `buildAugmentedPath` in `plugins/pio-antigravity/scripts/launch-pio-agy.mjs` to append missing fallback bin directories (`/opt/homebrew/bin`, `/usr/local/bin`, `~/.platformio/penv/bin`) after existing `PATH` entries, and enriches model-facing `text` in `src/agy/tools/build.ts` (`pio_build`, `pio_task_status`) with log paths, actions, failure evidence, and task summaries.
7. **`PR-07` (`feat/pr-07-agy-cockpit-tasks-logs-ux`, stacked on `PR-06`)**:
   - Overhauls PIO Workbench Cockpit Tasks & Logs UX: attaches logs cleanly to tasks (removing the detached `Logs` top-level tab while keeping `focus: "logs"` compatible), hides `Log` buttons & `Open Full Log` when tasks lack logs, adds persisted `Has logs` filter (`hasLogsOnly`), prevents logless scan tasks from stealing `Auto-track` selection, exposes saved `.pio-mcp-workspace/logs/` files (`savedLogs`) with auto-tail loading & saved-log picker, and renders CSP-safe inline SVG task-type & source icons.
8. **`PR-08` (`feat/pr-08-agy-cockpit-new-task-drawer`, stacked on `PR-07`)**:
   - Replaces the inline Command Launcher strip inside `Task Stream` with a prominent **`New Task`** button + collapsible structured **Run Task** drawer (Option 2: contextual `Environment` / `Port` / flag fields, risk-styled actions for `Flash` and `Clean`, and explicit run submission), moves list filters (`Source`, `Has logs`, `Auto-track`) into a clearly labeled filter bar inside `Task Stream`, and persists per-workspace `selectedEnvs` in `ui-prefs.json` (`PrefsStore` + `pio_app_save_prefs`).
9. **`PR-09` (`feat/pr-09-agy-cockpit-task-card-denoise`, stacked on `PR-08`)**:
   - De-noises Cockpit Task Stream cards (`apps/src/cockpit/CockpitApp.tsx`, `apps/src/shared/styles.css`): flattens 0/1-task commands into a single selectable card, uses single-signal dot-only status on nominal `success` (reserving compact status/exit badges for non-nominal states and non-zero exit codes), renders icon-only source glyphs with tooltips and quiet `port · mcpToolName` metadata, hides raw `taskId` text from list rows while keeping it in tooltips + the `Task Log` header, and adds a 1-click **Copy task ID** button on every card and multi-step row.
10. **`PR-10` (`feat/pr-10-agy-cockpit-task-details-panel`, stacked on `PR-09`)**:
   - Surfaces full task & MCP command details inside the Cockpit inspector when selecting any task: exposes secret-redacted, byte-bounded `mcpRequest`, `mcpResponse`, `task.commandDesc`, and `task.pid` across `pio_workbench` / `pio_app_snapshot` / `pio_app_poll_delta`, renders a collapsible **Task Details** section (`Parameters Sent`, `Response Received`, CLI command, PID, port, exit code, error, and clickable per-file **Log Files** chips alongside the live log tail).
11. **`PR-11` (`feat/pr-11-agy-audit-containment-and-serial-shim`, stacked on `PR-10`)**:
   - Enforces fail-closed audit containment (`APP_ONLY_SILENT_TOOLS` allowlist + `mcpContext.exit` inside `dispatchAgyTool`), fixes `EventTracker`'s `AsyncLocalStorage` `mcpContext` timer leak (plus `15s`/`30s` polling defaults) so background `pio device list` scans never spam `command_history.json` or bump `revision` on unchanged hardware, adds read-only app-only shim `pio_app_serial_poll` (`action: "status" | "read"`), removes the suppression carve-out from `pio_serial_monitor`, and routes Cockpit + SerialApp background polling to `pio_app_serial_poll`.
12. **`PR-12` (`feat/pr-12-agy-live-sync-and-surface-scoping`, stacked on `PR-11`)**:
   - Adds cross-process `fs.statSync` disk change detection (`EventTracker.syncDiskState`), mtime-cached command reads, and live disk log tail refresh in `pio_app_poll_delta` / `CockpitApp.tsx`, while separating Global Workbench (`All Workspaces` default, Workspace switcher, `Auto-track`, multi-project Task Stream cards + New Task selector) from fixed Conversation Side Pane scoping (`"No activity available"` when unbound, no Workspace dropdown or `Auto-track`, zero Global prefs clobbering).
13. **`PR-13` (`feat/pr-13-agy-post-flash-boot-capture`, stacked on `PR-12`)**:
   - Replaces `pio_flash`'s disconnected legacy `startMonitor()` handoff with fast in-process `AgySerialService` post-flash boot capture (25 ms `/dev` USB-CDC re-enumeration retry + `monitor_speed` lookup from `platformio.ini`, separated `.pio-mcp-workspace/logs/serial/<sessionId>.log` vs. clean upload logs), 4-tier `bootCaptureSeconds` default precedence (call param -> `ui-prefs.json` `defaultBootCaptureSeconds` -> `PIO_AGY_BOOT_CAPTURE_SECONDS` -> `5`s), Zod `.describe(...)` annotations, Global Workbench Config setting, and updated plugin docs (`29` tools).
14. **`PR-14` (`feat/pr-14-agy-usb-cdc-soak-reconnect`, stacked on `PR-13`)**:
   - Adds `src/agy/state/serial-transport.ts` (`createAgySerialTransport` + `wrapSafeSerialBinding` injected into `PolicySerialSessionService` with zero `src/core/` edits: fixes `@serialport/bindings-cpp` 0-byte POSIX `EOF` spin-loop and `EIO` disconnect handling, sets `hupcl: false` on POSIX while keeping `hupcl: true` on `win32` for TinyUSB `DTR=1`, and never toggles `port.set()` DTR/RTS on open/re-open), upgrades `AgySerialService` with virtualized logical session continuity + monotonic line cursor + single `<sessionId>.log` spool file across mid-soak USB-CDC WDT/brownout resets & macOS `/dev/cu.usbmodem*` suffix drift (verified by exact `VID:PID + serialNumber`, yielding cleanly during `hardwareLockManager`/upload locks), releases open/reconnecting `AgySerialService` sessions before USB `pio_flash`, attaches serial spool `logPaths` to `pio_serial_monitor` tasks (`Has logs`), and renders `"reconnecting"` state cleanly in SerialApp & CockpitApp.

---

## 3. Programme Session Log

| Timestamp (UTC) | Event | PR / Branch | Notes |
|---|---|---|---|
| 2026-11-26T13:52Z | Programme Initialized (`prog-pio-antigravity`) | Base: `feat/fast-direct-upload-bootloop-catch` (`9a9f22d0`) | Enrolled `local_git` / `external` (`repo-memory`) / `autonomous`. Approved Option 2 (4-file surgical policy bypass) + 28-tool / 3-bundle architecture. Ready to lock `PR-01` Charter. |
| 2026-11-26T15:37Z | `PR-01` Graduated | `feat/pr-01-agy-server-foundation` (`d1c04716`) | Audit Round 1 `APPROVED`; 4/4 WOs completed on Attempt 1; 4-file Option-2 `src/core/` diff verified; 14 MVP tools + 3 UI URIs + parallel `plugins/pio-antigravity/` landed. Locking `PR-02` Charter. |
| 2026-11-26T16:55Z | `PR-02` Graduated | `feat/pr-02-agy-cockpit-mvp` (`675fba0f` / `b7b554bb`) | Audit Round 1 `APPROVED`; 4/4 WOs completed on Attempt 1; `cockpit.html` `635.2 KiB` & `diagnostics.html` `635.9 KiB` built cleanly; `vitest.config.ts` excludes `apps/**`; `pio_app_query_size_symbols` landed (15 total tools). Locking `PR-03` Charter. |
| 2026-11-26T19:07Z | `PR-03` Graduated | `feat/pr-03-agy-full-tools-serial` (`def85b39`) | Audit Round 2 `APPROVED` (`f4510c8c`); 5/5 WOs completed; all 28 tools (22 model + 6 app-only) + unified `PolicySerialSessionService` + `serial.html` (`649K`) + full Cockpit (`657K`) + `diagnostics.html` (`638K`) verified with 4-file Option-2 `src/core/` diff. Locking `PR-04` Charter. |
| 2026-11-26T19:58Z | `PR-04` Graduated | `feat/pr-04-agy-inline-diagnostics` (`1bb9d0ed`) | Audit Round 1 `APPROVED` (`73ddc249`); all 7 inline diagnostic views landed inside `diagnostics.html` (`734K` raw, `< 950 KB`); `pio_build`/`pio_test`/`pio_flash`/`pio_devices` bound to `UI_URIS.diagnostics`; Option-2 4-file `src/core/` diff intact. Locking `PR-05` Charter. |
| 2026-11-26T20:38Z | `PR-05` Graduated & Programme `COMPLETED` | `feat/pr-05-agy-hardening-cutover` (`858712f3` / `bba99754`) | Audit Round 2 `APPROVED` (`a028a567`); 4/4 WOs completed (`WO-05.4` `ts.preProcessFile` AST import scan); `cockpit.html` `657.1 KiB`, `diagnostics.html` `734.1 KiB`, `serial.html` `648.5 KiB`; `tests/agy` 65/65, `apps` 60/60, legacy `vitest` 260/260 files (`2,135` passed, `3` skipped); strictly 4-file Option-2 `src/core/` diff verified. |
| 2026-11-26T22:42Z | `PR-06` Chartered | `feat/pr-06-agy-launcher-diagnostics-polish` | Reopened `prog-pio-antigravity` (`status: ACTIVE`) to fix `launch-pio-agy.mjs` PATH precedence (append fallback dirs) and surface `rawLogPath`, `evidence`, and task summaries in `pio_build` / `pio_task_status` model-facing text. Dispatching Tier 2 PA. |
| 2026-11-26T23:14Z | `PR-06` Graduated | `feat/pr-06-agy-launcher-diagnostics-polish` (`8db1ff19`) | Audit Round 1 `APPROVED` (`7d294a4a`); `WO-06.1` (`5bc4f3ae`) + `WO-06.2` (`7ff5c272`); `tests/agy` 71/71, `apps` 60/60 passed; strictly 4-file `src/core/` Option-2 diff intact; live-refreshed `pio-antigravity_pio`. |
| 2026-11-26T23:16Z | `PR-07` Chartered | `feat/pr-07-agy-cockpit-tasks-logs-ux` | Chartered Tasks & Logs UX overhaul (attach logs to tasks, hide logless `Log` buttons, add persisted `Has logs` filter, smarter `Auto-track`, `savedLogs` browser + auto-tail). Creating branch & dispatching Tier 2 PA. |
| 2026-11-26T23:33Z | `PR-07` Graduated & Programme `COMPLETED` | `feat/pr-07-agy-cockpit-tasks-logs-ux` (`f049ff35`) | Audit Round 1 `APPROVED` (`7e4515c5`); `WO-07.1` (`797b7d97`) + `WO-07.2` (`ec4dc412`, incl. CSP-safe inline SVG task-type & source icons); `cockpit.html` `669.9 KiB` raw / `173.5 KiB` gzip (`0` `dangerouslySetInnerHTML`), `tests/agy` 73/73, `apps` 66/66 passed; strictly 4-file `src/core/` Option-2 diff intact; live-refreshed `pio-antigravity_pio`. |
| 2026-11-27T08:40Z | `PR-08` Chartered | `feat/pr-08-agy-cockpit-new-task-drawer` | Reopened `prog-pio-antigravity` (`status: ACTIVE`) to implement Option 2 New Task collapsible drawer, move Task Stream filters cleanly into `Task Stream`, and persist per-workspace `selectedEnvs` in `ui-prefs.json`. Creating stacked branch & dispatching Tier 2 PA. |
| 2026-11-27T09:00Z | `PR-08` Graduated & Programme `COMPLETED` | `feat/pr-08-agy-cockpit-new-task-drawer` (`51738303`) | Audit Round 1 `APPROVED` (`22472fb7` / audited `dd790833`); `WO-08.1` (`f3d359df`) + `WO-08.2` (`14794789`, Option 2 collapsible **New Task** drawer, `Task Stream` filter bar, `resolveDefaultEnv`, `selectedEnvs` persistence, contextual `Port`/flags, risk badges); `cockpit.html` `677.4 KiB` raw / `177,795 bytes` `gzip -c`, `tests/agy` 74/74, `apps` 69/69 passed; strictly 4-file `src/core/` Option-2 diff intact. |
| 2026-11-27T14:10Z | `PR-09` Chartered | `feat/pr-09-agy-cockpit-task-card-denoise` | Reopened `prog-pio-antigravity` (`status: ACTIVE`) to de-noise Cockpit Task Stream cards (flatten 0/1-task items, single-signal dot-only on nominal success, hide raw `taskId` from rows, add 1-click **Copy task ID** button). Creating stacked branch & dispatching Tier 2 PA. |
| 2026-11-27T14:25Z | `PR-09` Graduated & Programme `COMPLETED` | `feat/pr-09-agy-cockpit-task-card-denoise` (`c26eac6e`) | Audit Round 1 `APPROVED` (`9cb73493` / audited `5e8112fb`); `WO-09.1` (`89f44c63`, flat 0/1-task cards, single-signal `formatCompactStatusBadge`, `.agy-source-glyph`, `.agy-command-submeta`, `CopyTaskIdButton` with clipboard/`execCommand` fallback, lightweight `.agy-task-row--step`); `cockpit.html` `697,676 bytes` (`681.3 KiB`) raw / `178,766 bytes` `gzip -c` (`0` runtime `dangerouslySetInnerHTML` in `apps/src/`), `npx tsc --noEmit` 0 errors, `tests/agy` 74/74 & `apps` 73/73 passed; strictly 4-file `src/core/` Option-2 diff intact. |
| 2026-11-27T16:17Z | `PR-10` Chartered | `feat/pr-10-agy-cockpit-task-details-panel` | Reopened `prog-pio-antigravity` (`status: ACTIVE`) to surface full task details (`mcpRequest`, `mcpResponse`, CLI `commandDesc`, `pid`, clickable log file chips) when clicking any task in Cockpit. Creating stacked branch & dispatching Tier 2 PA. |
| 2026-11-27T16:43Z | `PR-10` Graduated & Programme `COMPLETED` | `feat/pr-10-agy-cockpit-task-details-panel` (`832ff07a`) | Audit Round 1 `APPROVED` (`06b8d48f` / audited `71c80aac`); `WO-10.1` (`a6000069`: `MAX_COMMAND_PAYLOAD_BYTES=2048`, secret-redacted `mcpRequest`/`mcpResponse`, `task.commandDesc`, `task.pid`, shared `compactCommandRecord`) + `WO-10.2` (`47dd631e`: collapsible **Task Details** inspector, `CopyTaskIdButton`, metadata grid, `Parameters Sent` / `Response Received`, clickable `Log Files` chips); `cockpit.html` `703,574 bytes` (`687.1 KiB`) raw / `179,988 bytes` `gzip -c` (`0` runtime `dangerouslySetInnerHTML` in `apps/src/`), `npx tsc --noEmit` & ESLint 0 errors, `tests/agy` 76/76 & `apps` 78/78 passed; strictly 4-file `src/core/` Option-2 diff intact. |
| 2026-11-28T09:38Z | `PR-11` Chartered | `feat/pr-11-agy-audit-containment-and-serial-shim` | Reopened `prog-pio-antigravity` (`status: ACTIVE`) to fix `AsyncLocalStorage` `mcpContext` timer/device-scan leak, enforce fail-closed `APP_ONLY_SILENT_TOOLS` audit containment, and add `pio_app_serial_poll` (`29` tools: `22` model + `7` app-only). Creating stacked branch & dispatching Tier 2 PA. |
| 2026-11-28T09:58Z | `PR-11` Graduated & Programme `COMPLETED` | `feat/pr-11-agy-audit-containment-and-serial-shim` (`6ed2b9d7`) | Audit Round 1 `APPROVED` (`d7ea8cf7` / audited `74fbfc23`); `WO-11.1` (`c5057d0a`: fail-closed `APP_ONLY_SILENT_TOOLS` + `mcpContext.exit` in `dispatch.ts`, `EventTracker` timer/scan `mcpContext.exit` + `15s`/`30s` defaults, `pio_app_serial_poll` app-only shim, 100% `pio_serial_monitor` auditing) + `WO-11.2` (`ab8f440c`: route Cockpit & SerialApp `status`/`read` polling to `pio_app_serial_poll`); `cockpit.html` `703,575 bytes` (`179,994 bytes` `gzip -c`), `serial.html` `671,332 bytes` (`172,911 bytes` `gzip -c`), `0` runtime `dangerouslySetInnerHTML` in `apps/src/`, `npx tsc --noEmit` & ESLint 0 errors, `tests/agy` 79/79 & `apps` 78/78 passed; strictly 4-file `src/core/` Option-2 diff intact. |
| 2026-11-28T11:32Z | `PR-12` Chartered | `feat/pr-12-agy-live-sync-and-surface-scoping` | Reopened `prog-pio-antigravity` (`status: ACTIVE`) to add cross-process `fs.statSync` live sync + live disk log tail refresh and separate Global (`All Workspaces` default, switcher, `Auto-track`) from fixed Conversation Side Pane (`No activity available` when unbound). Locking Charter & dispatching Tier 2 PA. |
| 2026-11-28T11:56Z | `PR-12` Graduated & Programme `COMPLETED` | `feat/pr-12-agy-live-sync-and-surface-scoping` (`984509ac`) | Audit Round 1 `APPROVED` (`c5b73f63` / audited `05bd493d`); `WO-12.1` (`1f4a6574`: `EventTracker.syncDiskState`, mtime-cached command reads, `All Workspaces` aggregation, strict `aux_pane` isolation) + `WO-12.2` (`89090d68`: Global `All Workspaces` UI + `Auto-track`, Side Pane fixed/unbound `"No activity available"`, live cross-process disk log tail + `savedLogs` refresh); `cockpit.html` `710,492 bytes` (`181,734 bytes` `gzip -c`), `0` runtime `dangerouslySetInnerHTML` in `apps/src/`, `npx tsc --noEmit` & ESLint 0 errors, `tests/agy` 82/82 & `apps` 81/81 passed; strictly 4-file `src/core/` Option-2 diff intact. |
| 2026-11-28T23:27Z | `PR-13` Chartered | `feat/pr-13-agy-post-flash-boot-capture` | Reopened `prog-pio-antigravity` (`status: ACTIVE`) to replace legacy `startMonitor()` handoff in `pio_flash` with in-process `AgySerialService` post-flash boot capture (4-tier default `5s`, `0` = clean upload), add full Zod `.describe(...)` metadata, Global Workbench default setting, and update plugin docs (`29` tools). Locking Charter & dispatching Tier 2 PA. |
| 2026-11-28T23:43Z | `PR-13` Graduated & Programme `COMPLETED` | `feat/pr-13-agy-post-flash-boot-capture` (`a356e5c0`) | Audit Round 1 `APPROVED` (`edccdb0a` / audited `706a072b`); `WO-13.1` (`56941d17`: unified `AgySerialService` post-flash boot capture, 4-tier `bootCaptureSeconds` default `5s`/`0`=off, `monitor_speed` lookup, Zod `.describe(...)`, `verify` `monitorSnippet` in text) + `WO-13.2` (`f7bfa104`: Global Workbench Config `Default post-flash boot capture` selector, `AGENTS.md`/`SKILL.md` updated for `29` tools); `cockpit.html` `712,964 bytes` (`182,339 bytes` `gzip -c`), `0` runtime `dangerouslySetInnerHTML` in `apps/src/`, `npx tsc --noEmit` & ESLint 0 errors, `tests/agy` 87/87 & `apps` 83/83 passed; strictly 4-file `src/core/` Option-2 diff intact. |
| 2026-12-07T13:36Z | `PR-14` Chartered | `feat/pr-14-agy-usb-cdc-soak-reconnect` | Reopened `prog-pio-antigravity` (`status: ACTIVE`) to deliver safe POSIX 0-byte EOF / non-resetting DTR/RTS serial transport (`src/agy/state/serial-transport.ts`), supervisor-level `AgySerialService` `autoReconnect` across ESP32-S3/C3 USB-CDC resets & macOS port drift (`VID:PID + SER`) into a single spool log, pre-upload `pio_flash` session release, `pio_serial_monitor` task `logPaths` (`Has logs`), and `"reconnecting"` UI state. Locking Charter & dispatching Tier 2 PA. |
| 2026-12-10T15:39Z | `PR-14` Graduated & Programme `COMPLETED` | `feat/pr-14-agy-usb-cdc-soak-reconnect` (`88703f88`) | Audit Round 1 `APPROVED` (`063c3f70` / audited `d92b4898`); `WO-14.1` (`0f2a749f`: POSIX 0-byte `EOF` / `EIO` `serial-transport.ts`, non-resetting `hupcl: false` & zero `port.set()` DTR/RTS, `AgySerialService` mid-soak `autoReconnect` + `VID:PID + SER` macOS port-drift tracking into single `<sessionId>.log`, upload-lock yielding, `pio_flash` `stopSessionsForUpload`, `attachSerialMonitorTask`) + `WO-14.2` (`cac01750`: `SerialApp` & `CockpitApp` `"reconnecting"` UX, folded `Has logs` test, `AGENTS.md` `3,949 bytes` & `SKILL.md`); `cockpit.html` `713,330 bytes` (`182,411 bytes` `gzip -c`), `serial.html` `673,858 bytes` (`173,229 bytes` `gzip -c`), `diagnostics.html` `760,229 bytes` (`189,738 bytes` `gzip -c`), `0` runtime `dangerouslySetInnerHTML` in `apps/src/`, `npx tsc --noEmit` & ESLint 0 errors, `tests/agy` 98/98 & `apps` 87/87 passed; strictly 4-file `src/core/` Option-2 diff intact. |
