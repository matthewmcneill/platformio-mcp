---
schema_version: 1
wo_id: WO-05.2
pr_id: PR-05
title: Update plugin SKILL.md and AGENTS.md (<4KB) to 28-tool / 3-app surface and
  verify launcher
complexity: standard
status: COMPLETED
allowed_files:
- plugins/pio-antigravity/skills/pio-antigravity/SKILL.md
- plugins/pio-antigravity/rules/AGENTS.md
- tests/agy/server-protocol.test.ts
forbidden_files:
- src/**
- apps/**
- docs/**
- web/**
- plugins/platformio-mcp/**
- plugins/pio-antigravity/plugin.json
- plugins/pio-antigravity/mcp_config.json
- package.json
- vitest.config.ts
required_skills:
- plugin
- mcp-app-development
- house-style-docs
verification_command: npm run agy:build && npx tsc --noEmit && npx eslint "src/agy/**/*.ts"
  && npm run agy:test && node plugins/pio-antigravity/scripts/install-dev-symlink.mjs
  --dry-run
max_attempts: 5
max_structural_failures: 2
spec_hash: 6591a989a5a9f5a974b396a8803c18bcee9a252f2d7f6813caca4bbe9ea53c2e
completion:
  status: COMPLETED
  attempt_num: 1
  receipt_id: rcpt_cd0b119f71a0
  commit_sha: 45c3659d4d70dac6e9e2aaaaa818ccd2eafc93b2
  files_modified:
  - plugins/pio-antigravity/rules/AGENTS.md
  - plugins/pio-antigravity/skills/pio-antigravity/SKILL.md
  - tests/agy/server-protocol.test.ts
  verification_summary: 'npm run agy:build && npx tsc --noEmit && npx eslint "src/agy/**/*.ts"
    && npm run agy:test && node plugins/pio-antigravity/scripts/install-dev-symlink.mjs
    --dry-run: [dry-run] Would create symlink: /Users/mcneillm/.gemini/config/plugins/pio-antigravity
    -> /Users/mcneillm/Documents'
  out_of_scope_findings: []
  escalation_request: null
  decisions_made: []
  dead_ends: []
---

# WO-05.2 — Parallel Plugin Skills, Rules & Symlink Cutover Polish

## 1. Objective & Scope
Upgrade `plugins/pio-antigravity/skills/pio-antigravity/SKILL.md` and `plugins/pio-antigravity/rules/AGENTS.md` from the `PR-01` MVP (`10+4`) catalog to the complete **28-tool surface (`22` model + `6` app-only)** plus optional `PIO_AGY_ENABLE_ADVANCED_TOOLS=true` (`pio_debug`, `pio_run_target`) and all **3 consolidated MCP Apps** (`cockpit`, `serial`, and 7-view `diagnostics`), while keeping `AGENTS.md` strictly `< 4 KB` (`< 4,096` bytes) with zero YAML frontmatter, and extend `tests/agy/server-protocol.test.ts` to verify the updated docs and launcher/install contracts.

## 2. Technical Specification

### 2.1 Required Skills & Strict Guardrails
- Read `/Users/mcneillm/.gemini/antigravity/builtin/skills/plugin/SKILL.md`, `/Users/mcneillm/.gemini/antigravity/builtin/skills/mcp-app-development/SKILL.md`, and `/Users/mcneillm/Documents/Projects/platformio-mcp/.agents/skills/house-style-docs/SKILL.md` before coding.
- **Strictly `< 4 KB` Rules (`AGENTS.md`)**: `plugins/pio-antigravity/rules/AGENTS.md` MUST NOT start with `---` (no YAML frontmatter) and MUST measure strictly `< 4,096` bytes UTF-8 (aim for ~2.5–3.5 KB so future minor edits stay comfortably below 4 KB).
- **Zero Edits to `plugin.json`, `mcp_config.json`, `src/`, `apps/`**: Do not change `plugin.json`, `mcp_config.json`, `plugins/platformio-mcp/`, `src/`, or `apps/`.
- **Strictly Node-Only `tests/agy/server-protocol.test.ts` (`B5`)**: Keep tests strictly Node-only.

### 2.2 `plugins/pio-antigravity/skills/pio-antigravity/SKILL.md`
Keep the valid YAML frontmatter (`name: pio-antigravity`, updated concise `description:` covering build/flash/serial/partition/pin-audit/telemetry/diagnostics/test) and update the body to document:
1. **Complete 28-Tool Surface (`22` Model + `6` App-Only)** + **Optional Advanced Gate (`PIO_AGY_ENABLE_ADVANCED_TOOLS=true`)**:
   - **Discovery & Workbench**: `pio_workbench`, `pio_project_context`, `pio_devices`, `pio_task_status`, `pio_boards`, `pio_libraries`
   - **Build, Init, Packages, Check & Test**: `pio_project_init`, `pio_build`, `pio_clean`, `pio_check`, `pio_test`, `pio_manage_packages`, `pio_task_control`
   - **Flashing & Serial Monitor**: `pio_flash` (USB `fastDirect` / `noBuild` / `appOnly` / `beforeReset` / `bootloopRetryTimeoutMs`, `filesystem`, `ota`, `verify`), `pio_serial_monitor` (`ui://pio-agy/serial/v1.html`, `aux_pane`), `pio_serial_write` (`destructiveHint: true`)
   - **Inline Firmware Diagnostics (`ui://pio-agy/diagnostics/v1.html` — 7 Views)**:
     - `pio_decode_backtrace` (`backtrace`)
     - `pio_size_report` (`size`)
     - `pio_partition_table` & `pio_partition_compare` (`partition`)
     - `pio_pin_audit` (`pin-audit`)
     - `pio_telemetry_profile` (`telemetry` — `power` PPK2 passive `ampere`/serial + `memory`)
     - Plus `pio_build` / `pio_test` / `pio_flash` (`pipeline`) and `pio_devices` (`devices`)
   - **Optional Advanced Tools (`PIO_AGY_ENABLE_ADVANCED_TOOLS=true`)**: `pio_debug` (JTAG/SWD GDB debug sessions), `pio_run_target` (custom SCons targets / `erase_flash`)
   - **App-Only UI Plumbing (`_meta.ui.visibility: ["app"]`)**: `pio_app_snapshot`, `pio_app_poll_delta`, `pio_app_read_log_tail`, `pio_app_save_prefs`, `pio_app_query_size_symbols`, `pio_app_manage_workspaces`
2. **All 3 Consolidated MCP Apps & Surface Notes**:
   - `ui://pio-agy/cockpit/v1.html` (`aux_pane` + `global` sidebar)
   - `ui://pio-agy/serial/v1.html` (`aux_pane` serial workbench)
   - `ui://pio-agy/diagnostics/v1.html` (`inline` 7-view router)
   - Note `com.google.antigravity/toggle-aux-pane` (`fileView`) opens files/logs in the side pane and automatically falls back to `pio_app_read_log_tail` drawer / copyable paths in `global` sidebar surfaces where `message` and `updateModelContext` are absent.
3. **Standard Workflows**:
   - Inspect -> Build -> Flash -> Verify (`pio_project_context` -> `pio_devices` -> `pio_build` -> `pio_flash`)
   - Live Serial Monitoring & Crash Triage (`pio_serial_monitor`, `pio_serial_write`, `pio_decode_backtrace`)
   - Offline vs. Live Partition Comparison (`pio_partition_table` vs `pio_partition_compare`)
   - GPIO Pin Safety Audit (`pio_pin_audit`)
   - Power & Memory Telemetry (`pio_telemetry_profile` with `mode: "power"` / `"memory"`)
   - Quality, Footprint & Packages (`pio_check`, `pio_test`, `pio_size_report`, `pio_libraries`, `pio_manage_packages`)

### 2.3 `plugins/pio-antigravity/rules/AGENTS.md` (Strictly `< 4 KB`)
Update `plugins/pio-antigravity/rules/AGENTS.md` (plain Markdown, zero YAML frontmatter, strictly `< 4,096` bytes UTF-8) to cover:
1. **Recommended Tool & MCP App Workflows**:
   - Orient read-only (`pio_project_context`, `pio_workbench({})`, `pio_devices`, `pio_boards`, `pio_libraries`).
   - Initialize, build, lint & test (`pio_project_init`, `pio_manage_packages`, `pio_build`, `pio_check`, `pio_test`, `pio_clean`) — `pio_build`/`pio_test` render inline `pipeline` diagnostics.
   - Flash & verify (`pio_flash` USB/ESP32 `fastDirect`/filesystem/OTA/`verify` inline `pipeline`).
   - Serial workbench (`pio_serial_monitor` `aux_pane`, `pio_serial_write` confirmation-gated TX; shared single-owner session service + tee logs).
   - Inline diagnostics (`pio_decode_backtrace`, `pio_size_report`, `pio_partition_table`, `pio_partition_compare`, `pio_pin_audit`, `pio_telemetry_profile` power/memory).
   - Task lifecycle & optional advanced tools (`pio_task_status`, `pio_task_control`, opt-in `PIO_AGY_ENABLE_ADVANCED_TOOLS=true` for `pio_debug`, `pio_run_target`).
2. **Surface & Log Fallback Awareness**:
   - `fileView` (`toggle-aux-pane`) degrades cleanly to `pio_app_read_log_tail` / copyable path in `global` sidebar views; `updateModelContext`/`message` actions are capability-gated.
3. **Hardware Lock & Coexistence**:
   - Shared `SERVER_DATA_DIR` (`~/.platformio-mcp`) UART lock coordination across `pio-antigravity_pio` and `platformio-mcp_platformio`; `--plugin-data` isolates `ui-prefs.json`; never force-release active locks without verifying owning process termination.

### 2.4 Protocol & Plugin Doc Assertions (`tests/agy/server-protocol.test.ts`)
Extend `tests/agy/server-protocol.test.ts` (inside existing `plugins/pio-antigravity manifest & package scripts` test or dedicated assertion) to confirm:
- `plugins/pio-antigravity/rules/AGENTS.md` stays strictly `< 4 * 1024` bytes, has no YAML frontmatter, and mentions key workflows (`pio_serial_monitor`, `pio_partition_compare`, `pio_pin_audit`, `pio_telemetry_profile`, `pio_app_read_log_tail`, `PIO_AGY_ENABLE_ADVANCED_TOOLS`, `pio-antigravity_pio`).
- `plugins/pio-antigravity/skills/pio-antigravity/SKILL.md` references ALL 22 model tools, ALL 6 app-only tools, both optional advanced tools (`pio_debug`, `pio_run_target`), and ALL 3 `ui://pio-agy/*` URIs.

## 3. Verification & Acceptance
- Run `npm run agy:build && npx tsc --noEmit && npx eslint "src/agy/**/*.ts" && npm run agy:test && node plugins/pio-antigravity/scripts/install-dev-symlink.mjs --dry-run`.
- Run `~/.local/bin/pa wo verify WO-05.2`.

## Completion Report
_No completion report recorded._
