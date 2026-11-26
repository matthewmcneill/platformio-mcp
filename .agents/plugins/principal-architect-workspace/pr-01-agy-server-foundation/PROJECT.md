---
schema_version: 1
charter:
  pr_id: PR-01
  programme_id: prog-pio-antigravity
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
  verification_floor:
  - npx tsc --noEmit
  - npx eslint "src/agy/**/*.ts" "src/core/action-dispatcher.ts" "src/core/policy/bypass.ts"
    "src/core/policy/load-policy.ts" "src/core/policy/revision-guard.ts"
  - npx vitest run tests/agy
  - npx vitest run tests --exclude tests/mcp.test.ts --exclude tests/mcp-agent-smoke.test.ts
    --exclude tests/port-claim-concurrency.test.ts --exclude tests/cli-entrypoint.test.ts
    --exclude tests/codex-plugin-skills.test.ts
  charter_locked: true
  charter_hash: 8d965c055ec585590ddef49098f1bf604949a3c682130a2bb8d364ad7e685203
status: GRADUATED
approved_at: '2026-11-26T14:19:37.720288Z'
github_pr: null
work_orders:
- id: WO-01.1
  slug: wo1-policy-bypass-server-core
  title: Option-2 policy bypass, isolated server core, resources & state stores
  complexity: architect
  status: COMPLETED
  attempts: 1
  commit_sha: 311d9f4f02ae3a9f0864a1c1aa7fc4e803db1866
- id: WO-01.2
  slug: wo2-mvp-model-tools
  title: 10 MVP model-facing tools & registration in src/agy/index.ts
  complexity: standard
  status: COMPLETED
  attempts: 1
  commit_sha: 6383ddd325c01e16203efe028a19d2ef89bdbb9f
- id: WO-01.3
  slug: wo3-mvp-app-tools
  title: 4 MVP app-only tools (visibility app) & registration
  complexity: standard
  status: COMPLETED
  attempts: 1
  commit_sha: e91e53d3c5d112b0188a0aece6f7a9903402241a
- id: WO-01.4
  slug: wo4-plugin-launcher-docs
  title: Antigravity plugin, symlink launcher, npm scripts & design spec v3 sync
  complexity: standard
  status: COMPLETED
  attempts: 1
  commit_sha: 6b74363f1eca147f12767a4e8d64550e86f17ba4
---

# PR-01 — Core Antigravity MCP Server, Option-2 Policy Bypass, Symlink Launcher & MVP Tools

## 1. PR Charter: Scope, Goals, & Non-Goals

### Scope & Goals
Deliver the **foundation slice** of **`pio-antigravity` (`PR-01`)** on stacked branch `feat/pr-01-agy-server-foundation` from base `feat/fast-direct-upload-bootloop-catch`:

1. **Option 2 Surgical 3-Choke-Point Policy Bypass (`src/core/`, 4 allowlisted files only)**:
   - Add `src/core/policy/bypass.ts` (~30 LOC) exporting `enablePolicyBypassMode()`, `disablePolicyBypassMode()`, `isPolicyBypassEnabled()` (defaulting strictly to `false`), and `buildBypassPolicyState(workspaceDir?)`.
   - Wire clean 1–2 line in-memory early returns when `isPolicyBypassEnabled()` is `true` into:
     - `src/core/action-dispatcher.ts` (`authorizeAction` → `status: "allow"`, `planAction` → `status: "ready"`)
     - `src/core/policy/revision-guard.ts` (`createPolicyRevisionGuard` → `() => {}`)
     - `src/core/policy/load-policy.ts` (`loadEffectivePolicyState` → `buildBypassPolicyState(workspaceDir)`)
   - Guarantee `redact_secrets_from_logs: true`, `require_device_lock_for_upload: true`, `require_workspace_boundary: false`, `audit_all_agent_actions: false`, and `approval_required: []` with **zero policy disk I/O** and **zero interference** from `.pio-mcp-policy.json` or `~/.platformio-mcp/policy.yaml` when enabled, while keeping existing CLI/MCP/policy tests 100% unchanged when disabled.
2. **Isolated Antigravity MCP Server Foundation (`src/agy/`)**:
   - `src/agy/index.ts`: calls `enablePolicyBypassMode()` immediately on boot, parses `--plugin-data`, constructs `McpServer` (`@modelcontextprotocol/sdk/server/mcp.js`), connects `StdioServerTransport`, registers UI resources and MVP tools, and hooks `registerShutdownTask`.
   - `src/agy/dispatch.ts`: drops `ACTION_POLICY_MAP` and `.pio-mcp-policy.json` resolution; owns `mcpContext.run`, command ledger (`registerCommand` / `updateCommandStatus`), log/output redaction (`redactSecretsInText`), error normalization (`PlatformIOError`), and `< 512 KB` envelope enforcement.
   - `src/agy/result.ts`: typed `buildAgyToolResult` helper keeping every `structuredContent` strictly `< 512 KB`.
   - `src/agy/resources.ts`: registers all 3 consolidated UI resource URIs (`ui://pio-agy/cockpit/v1.html`, `ui://pio-agy/serial/v1.html`, `ui://pio-agy/diagnostics/v1.html`) with MIME `text/html;profile=mcp-app`, strict `default-src 'none'` CSP metadata, `PIO_AGY_APP_HTML_DIR` live dev override, and self-contained CSP-clean placeholder HTML fallback prior to `PR-02`.
   - `src/agy/state/event-tracker.ts` & `src/agy/state/prefs-store.ts`: `portalEvents` subscriber maintaining monotonic `revision`, dirty flags, bounded redacted log ring buffers, lazy 15s hardware polling (`setInterval` only while UI actively polls), and atomic `ui-prefs.json` storage inside `--plugin-data`.
3. **10 MVP Model-Facing Tools + 4 MVP App-Only Tools (14 Tools Total on Raw `tools/list`)**:
   - **10 Model Tools**: `pio_workbench`, `pio_project_context`, `pio_devices`, `pio_build`, `pio_flash`, `pio_clean`, `pio_task_status`, `pio_task_control`, `pio_decode_backtrace`, `pio_size_report`.
   - **4 App-Only Tools (`_meta.ui.visibility: ["app"]`)**: `pio_app_snapshot`, `pio_app_poll_delta`, `pio_app_read_log_tail` (`<= 128 KB` redacted log tail fallback for `global` views / `SERVER_DATA_DIR` logs), `pio_app_save_prefs`.
4. **Parallel Antigravity Plugin, Symlink-Safe Launcher, Build Scripts & Design Spec Sync**:
   - `plugins/pio-antigravity/`: `plugin.json`, `mcp_config.json`, `scripts/launch-pio-agy.mjs` (`fs.realpathSync`, macOS `PATH` augmentation, shared `SERVER_DATA_DIR` at `~/.platformio-mcp` for UART locks while forwarding `--plugin-data`), `scripts/install-dev-symlink.mjs` (supporting `--dry-run`), `assets/logo.svg`, `rules/AGENTS.md`, `skills/pio-antigravity/SKILL.md` (NO `default-policy.yaml`).
   - `package.json`: additive `"agy:build"` (`"tsc"` in PR-01, extended to include `apps` in PR-02), `"agy:test"` (`"vitest run tests/agy"` in PR-01), and `"agy:install:dev"` scripts only.
   - `docs/pio-antigravity-design-spec.md`: sync architecture & catalog doc with v3 decisions (Option 2 4-file policy bypass, 22 model + 6 app-only = 28 tools, 3 consolidated bundles, no `default-policy.yaml` / `ACTION_POLICY_MAP`).

### Non-Goals (Deferred to `PR-02`–`PR-05` or Forbidden)
- **Zero edits** to `src/tools/**`, `src/utils/**`, `src/boards/**`, `src/api/**`, `src/index.ts`, `web/**`, or `plugins/platformio-mcp/**`.
- **Do not** scaffold `apps/` React/Vite bundles in `PR-01` (owned by `PR-02`–`PR-04`); `src/agy/resources.ts` serves clean placeholder HTML when `apps/dist/*.html` is absent.
- **Do not** expose `default-policy.yaml`, `ACTION_POLICY_MAP`, `.pio-mcp-policy.json` ceiling checks, `pio_app_safety_overview`, or `pio_app_clear_automation`.
- **Do not** modify pre-existing `src/utils/build-cache.ts` or `tests/codex-plugin-skills.test.ts` on the base branch.

## 2. Architectural Requirements, Cross-PR Interfaces, & Required Skills/Tools

### Cross-PR & Internal Contracts
1. **Option 2 Policy Bypass Contract (`src/core/policy/bypass.ts`)**:
   - `buildBypassPolicyState(workspaceDir?)` MUST return an `EffectivePolicyState` with `profile: "standalone"`, `source: "bypass:standalone"`, `policy` allowing all keys of `actionRiskLevels` (`approval_required: []`, `deny: []`, `require_workspace_boundary: false`, `require_device_lock_for_upload: true`, `redact_secrets_from_logs: true`, `audit_all_agent_actions: false`), `sources: [{ kind: "builtin", source: "bypass:standalone", present: true }]`, and deterministic `digest: "bypass-standalone-v1"`.
   - Note that `src/core/flash.ts:47` already fast-paths explicit `(projectDir, environment, port)` when `policyState.profile === "standalone"`, and `src/tools/build.ts:379` checks `=== "build_only"`, so `"standalone"` behaves cleanly everywhere without extra edits.
   - Tests in `tests/agy/` MUST reset `disablePolicyBypassMode()` in `afterEach`/`finally` and prove BOTH: (a) default `false` preserves existing policy denials/behavior, and (b) `enablePolicyBypassMode()` bypasses `dispatchAuthorizedAction`, `planAction`, `createPolicyRevisionGuard`, and `loadEffectivePolicyState` even inside a directory containing `{"profile": "read_only"}` `.pio-mcp-policy.json`.
2. **Server & Tool Surface Contract (`src/agy/`)**:
   - Raw MCP `tools/list` MUST return all registered tools (`14` in `PR-01`: 10 model + 4 app-only). App-only tools declare `_meta: { ui: { visibility: ["app"] } }` via `registerAppTool`; model tools omit `visibility` (default `[model, app]`).
   - `pio_workbench`: all args optional (`{}`), `_meta.ui.resourceUri = "ui://pio-agy/cockpit/v1.html"`, `_meta["com.google.antigravity/ui"].entrypoints = [{ type: "aux_pane", title: "PIO Workbench" }, { type: "global", title: "PIO Workbench" }]`.
   - Annotations: read-only tools (`pio_workbench`, `pio_project_context`, `pio_devices`, `pio_task_status`, `pio_decode_backtrace`, `pio_size_report`) set `readOnlyHint: true, destructiveHint: false`; `pio_build` sets `readOnlyHint: false, destructiveHint: false, openWorldHint: true`; `pio_flash`, `pio_clean`, `pio_task_control` set `readOnlyHint: false, destructiveHint: true`.
   - `pio_flash` supports USB `uploadFirmware` (`uploadFirmwareCore` with direct/bootloop options `noBuild`, `appOnly`, `beforeReset`, `bootloopRetryTimeoutMs` from `src/core/flash.ts` / `src/core/esp-direct-upload.ts`), `target: "filesystem"` (`uploadFilesystem`), `target: "ota"` (`executeOtaUpload`), and optional `verify` (`agentFlashMonitorVerify`).
   - `pio_decode_backtrace` supports crash text (`decodeBacktrace`) and offline coredump paths (`executeCoredump` in `read` mode; respects Option 2 bypass with zero `POLICY_DENIED`).
   - Strict `< 512 KB` JSON byte ceiling enforced on every `structuredContent` payload (`result.ts`).
3. **Plugin & Launcher Contract (`plugins/pio-antigravity/`)**:
   - `mcp_config.json` uses `"command": "node"`, `"args": ["${PLUGIN_ROOT}/scripts/launch-pio-agy.mjs", "--plugin-data=${PLUGIN_DATA}"]`, `"env": { "PIO_MCP_DISABLE_DASHBOARD": "true", "PIO_MCP_NO_BROWSER": "true" }`. No `..` in `argv[1]`.
   - `launch-pio-agy.mjs` uses `fs.realpathSync` to resolve symlinked `${PLUGIN_ROOT}`, prepends `~/.platformio/penv/bin`, `/opt/homebrew/bin`, `/usr/local/bin` to `PATH` if present, checks `build/agy/index.js` exists, and executes it without overriding `SERVER_DATA_DIR` (`~/.platformio-mcp`).
   - `tests/agy/*.test.ts` MUST stay **strictly Node-only** (no React/DOM imports) and `tests/agy/` + all changed TypeScript MUST pass `tsc --noEmit` and `eslint` cleanly with zero errors.

### Advisory Tier 2 Work Order Structure & Governance Rules
- **Python `fnmatch` Rule (`B2`)**: ZERO `{a,b}` brace globs in any `WORKORDER.md` `allowed_files` or `PROJECT.md`. Directory names MUST match `^wo\d+[a-z]?-[a-z0-9-]+$`.
- **Clean-Tree Before `pa wo verify` (`B3`)**: Tier 2 PA MUST commit `PROJECT.md` and `wo*/WORKORDER.md` (and any Stop-hook `.memory/` / `GEMINI.md` updates) BEFORE spawning each `pa-engineer` worker.
- **Suggested 4-WO Split**:
  1. `wo1-policy-bypass-server-core` (`complexity: architect`, skills: `["house-style-docs"]`): Option-2 4-file bypass + `src/agy/{index.ts, dispatch.ts, result.ts, resources.ts}` + `src/agy/state/{event-tracker.ts, prefs-store.ts}` + unit tests.
  2. `wo2-mvp-model-tools` (`complexity: standard`, skills: `["house-style-docs"]`): `src/agy/tools/{workbench.ts, project.ts, devices.ts, build.ts, flash.ts, diagnostics.ts}` + registration in `src/agy/index.ts` + `tests/agy/mvp-tools.test.ts`.
  3. `wo3-mvp-app-tools` (`complexity: standard`, skills: `["house-style-docs", "mcp-app-development"]`): `src/agy/tools/app-only.ts` (4 MVP app-only tools) + registration in `src/agy/index.ts` + `tests/agy/app-only-mvp.test.ts`.
  4. `wo4-plugin-launcher-docs` (`complexity: standard`, skills: `["plugin", "mcp-app-development"]`): `plugins/pio-antigravity/**`, additive `package.json` scripts, `docs/pio-antigravity-design-spec.md` v3 sync, and `tests/agy/server-protocol.test.ts`.

### Required Skills & Verification Floor
- **Required Skills (`PR-01`)**: `house-style-docs`, `mcp-app-development`, `plugin`.
- **Verification Floor**:
  - `npx tsc --noEmit`
  - `npx eslint "src/agy/**/*.ts" "src/core/action-dispatcher.ts" "src/core/policy/bypass.ts" "src/core/policy/load-policy.ts" "src/core/policy/revision-guard.ts"`
  - `npx vitest run tests/agy`
  - `npx vitest run tests --exclude tests/mcp.test.ts --exclude tests/mcp-agent-smoke.test.ts --exclude tests/port-claim-concurrency.test.ts --exclude tests/cli-entrypoint.test.ts --exclude tests/codex-plugin-skills.test.ts`

## 3. Implementation Plan & Work Order Breakdown

### Goal Description
Deliver `PR-01` (`feat/pr-01-agy-server-foundation`), the isolated foundation of `pio-antigravity`: an Option-2 surgical 3-choke-point policy bypass (`src/core/`), the isolated `McpServer` + dispatcher + resource registry + lazy `EventTracker` + `PrefsStore` (`src/agy/`), 14 MVP tools (10 model-facing + 4 `visibility: ["app"]`), the symlink-safe parallel Antigravity plugin (`plugins/pio-antigravity/`), additive `package.json` scripts, v3-synced design spec, and Node-only Vitest verification.

### Work Order Breakdown

| WO ID | Slug | Complexity | Scope Summary | Required Skills |
| :--- | :--- | :--- | :--- | :--- |
| `WO-01.1` | `wo1-policy-bypass-server-core` | `architect` | Option-2 4-file policy bypass (`bypass.ts`, `load-policy.ts`, `revision-guard.ts`, `action-dispatcher.ts`), `src/agy/{index.ts,dispatch.ts,result.ts,resources.ts}`, `src/agy/state/{event-tracker.ts,prefs-store.ts}`, and unit tests | `house-style-docs` |
| `WO-01.2` | `wo2-mvp-model-tools` | `standard` | 10 MVP model tools (`pio_workbench`, `pio_project_context`, `pio_devices`, `pio_build`, `pio_clean`, `pio_task_status`, `pio_task_control`, `pio_flash`, `pio_decode_backtrace`, `pio_size_report`) + registration & tests | `house-style-docs` |
| `WO-01.3` | `wo3-mvp-app-tools` | `standard` | 4 MVP app-only tools (`pio_app_snapshot`, `pio_app_poll_delta`, `pio_app_read_log_tail`, `pio_app_save_prefs` with `_meta.ui.visibility: ["app"]`) + registration & tests | `house-style-docs`, `mcp-app-development` |
| `WO-01.4` | `wo4-plugin-launcher-docs` | `standard` | `plugins/pio-antigravity/**` (manifest, `mcp_config.json`, symlink-safe launcher, dev symlink installer, SVG logo, rules, skill), additive `package.json` scripts, `docs/pio-antigravity-design-spec.md` v3 sync, stdio protocol tests | `plugin`, `mcp-app-development` |

### Execution Order & Branching
Sequential single-writer stacked Work Order branches (`pr-01-agy-server-foundation/wo1-policy-bypass-server-core` -> `wo2-mvp-model-tools` -> `wo3-mvp-app-tools` -> `wo4-plugin-launcher-docs`), fast-forwarding `feat/pr-01-agy-server-foundation` on completion before Cold-Firewall Audit (`Step 6A`) and PR Graduation (`Step 6B`).

## 4. Outcome & Session Log

<!-- pa:graduation-summary start -->
### Graduation Summary (`PR-01` / `pr-01-agy-server-foundation` — `GRADUATED`)

- **Completed Date:** 2026-11-26
- **Graduation Mode:** `external`
- **Latest Audit:** Round 1 — `APPROVED` (`b47580daa3e3`)

| WO-ID | Status | Attempts | Commit SHA |
|---|---|---|---|
| WO-01.1 | COMPLETED | 1 | `16d484b188ae` |
| WO-01.2 | COMPLETED | 1 | `311d9f4f02ae` |
| WO-01.3 | COMPLETED | 1 | `5bd6792f076f` |
| WO-01.4 | COMPLETED | 1 | `28ab92a4dbaa` |
<!-- pa:graduation-summary end -->

### Session Log
| Timestamp (UTC) | Event | Outcome / Ref |
|---|---|---|
| 2026-11-26T14:19Z | Plan Approved (`WO-01.1`..`WO-01.4`) | `16d484b1` |
| 2026-11-26T14:38Z | `WO-01.1` Verified (`rcpt_1620dde5d9a4`) | `311d9f4f` |
| 2026-11-26T14:49Z | `WO-01.2` Verified (`rcpt_6f91e452d75d`) | `6383ddd3` |
| 2026-11-26T15:04Z | `WO-01.3` Verified (`rcpt_d11186ec689b`, resolved `esc_c4f0e579cc95`) | `e91e53d3` |
| 2026-11-26T15:22Z | `WO-01.4` Verified (`rcpt_b36c9dc9845e`) | `6b74363f` |
| 2026-11-26T15:35Z | Cold-Firewall Audit Round 1 — `APPROVED` | `a0c382c3` |
| 2026-11-26T15:36Z | `PR-01` Graduated (`GRADUATED`) | `d1c04716` |
