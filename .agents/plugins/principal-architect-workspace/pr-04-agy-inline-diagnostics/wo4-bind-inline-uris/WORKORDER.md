---
schema_version: 1
wo_id: WO-04.4
pr_id: PR-04
title: Bind UI_URIS.diagnostics and widget discriminators across build, test, flash,
  devices, and Node gates
complexity: mechanical
status: COMPLETED
allowed_files:
- src/agy/tools/build.ts
- src/agy/tools/flash.ts
- src/agy/tools/devices.ts
- src/agy/tools/diagnostics.ts
- tests/agy/mvp-tools.test.ts
- tests/agy/server-protocol.test.ts
- tests/agy/ui-bundles.test.ts
- tests/agy/pr03-project-build-tools.test.ts
- tests/agy/pr03-serial-diag-tools.test.ts
forbidden_files:
- src/core/**
- src/tools/**
- src/utils/**
- src/boards/**
- src/api/**
- src/adapters/**
- src/index.ts
- src/agy/dispatch.ts
- src/agy/result.ts
- src/agy/resources.ts
- src/agy/state/**
- src/agy/tools/workbench.ts
- src/agy/tools/project.ts
- src/agy/tools/serial.ts
- src/agy/tools/app-only.ts
- src/agy/tools/advanced.ts
- apps/**
- plugins/**
- web/**
- package.json
- vitest.config.ts
required_skills:
- mcp-app-development
- embedded-systems
- house-style-docs
verification_command: npm run agy:build && npx tsc --noEmit && npx eslint "src/agy/**/*.ts"
  && npm run agy:test
max_attempts: 5
max_structural_failures: 2
spec_hash: c59f17c51ebb565045a73536b7e0319cf023bdb8339853e188f57ea92ce5883a
completion:
  status: COMPLETED
  attempt_num: 1
  receipt_id: rcpt_63e45a080c2a
  commit_sha: 71a59307e4bd3ba44b8dd0f77cc4a854c463fa46
  files_modified:
  - src/agy/tools/build.ts
  - src/agy/tools/devices.ts
  - src/agy/tools/diagnostics.ts
  - src/agy/tools/flash.ts
  - tests/agy/mvp-tools.test.ts
  - tests/agy/pr03-project-build-tools.test.ts
  - tests/agy/pr03-serial-diag-tools.test.ts
  - tests/agy/server-protocol.test.ts
  - tests/agy/ui-bundles.test.ts
  verification_summary: 'npm run agy:build && npx tsc --noEmit && npx eslint "src/agy/**/*.ts"
    && npm run agy:test: Duration  1.37s (transform 725ms, setup 0ms, import 1.45s,
    tests 1.84s, environment 1.57s)'
  out_of_scope_findings: []
  escalation_request: null
  decisions_made: []
  dead_ends: []
---

# WO-04.4 — Bind Inline Diagnostics URIs (`pio_build`, `pio_test`, `pio_flash`, `pio_devices`) & Node Gate

## 1. Objective & Scope
Switch `pio_build`, `pio_test`, `pio_flash`, and `pio_devices` from `server.registerTool` to `registerAppTool` with `_meta: { ui: { resourceUri: UI_URIS.diagnostics } }` and emit exact `structuredContent.widget` discriminators (`"pipeline"` / `"devices"`) via `buildAgyToolResult`, verify consistency across all 6 tools in `src/agy/tools/diagnostics.ts`, and update strictly Node-only tests under `tests/agy/` to enforce 10-tool URI metadata, `widget` routing contracts, and single-file bundle ceilings (`diagnostics.html < 950,000` bytes raw & `< 200 KiB` gzip).

## 2. Technical Specification

### 2.1 Required Skills & Strict Guardrails
- Read `/Users/mcneillm/.gemini/antigravity/builtin/skills/mcp-app-development/SKILL.md`, `/Users/mcneillm/Documents/Projects/platformio-mcp/.agents/skills/embedded-systems/SKILL.md`, and `/Users/mcneillm/Documents/Projects/platformio-mcp/.agents/skills/house-style-docs/SKILL.md` before coding.
- **Strictly Node-only `tests/agy/*.test.ts` (`B5`)**: ZERO React, `jsdom`, or `@modelcontextprotocol/ext-apps/react` imports anywhere in `tests/agy/`.
- **Minimal-Core-Mutation & No `src/adapters/*`**: ZERO edits outside `allowed_files`; ZERO new `src/adapters/*` imports in `src/agy/`.
- Preserve all existing MCP tool safety annotations (`readOnlyHint`, `destructiveHint`, `idempotentHint`, `openWorldHint`) and omit `visibility` on model tools so both LLM and app callers remain allowed.

### 2.2 Tool `_meta.ui` Binding & `widget` Discriminators
1. **`src/agy/tools/build.ts`**:
   - Import `registerAppTool` from `@modelcontextprotocol/ext-apps/server` and `UI_URIS` from `../resources.js`.
   - Switch **`pio_build`** and **`pio_test`** to `registerAppTool` with `_meta: { ui: { resourceUri: UI_URIS.diagnostics } }`.
   - Leave `pio_clean`, `pio_check`, `pio_task_status`, and `pio_task_control` on `server.registerTool` unchanged.
   - In `pio_build`: return `widget: "pipeline"` in `buildAgyToolResult({ widget: "pipeline", text, structuredContent: { widget: "pipeline", ... } })` on BOTH branches (`useRawBuild` / `buildProject` AND foreground `agentBuildDiagnose`).
   - In `pio_test`: return `widget: "pipeline"` in `buildAgyToolResult({ widget: "pipeline", text, structuredContent: { widget: "pipeline", projectDir, ...result } })`.
2. **`src/agy/tools/flash.ts`**:
   - Import `registerAppTool` from `@modelcontextprotocol/ext-apps/server` and `UI_URIS` from `../resources.js`.
   - Switch **`pio_flash`** to `registerAppTool` with `_meta: { ui: { resourceUri: UI_URIS.diagnostics } }`.
   - Return `widget: "pipeline"` in `buildAgyToolResult({ widget: "pipeline", ... })` across all 4 execution branches (`target === "ota"`, `target === "filesystem"`, `args.verify`, and default `firmware`).
3. **`src/agy/tools/devices.ts`**:
   - Import `registerAppTool` from `@modelcontextprotocol/ext-apps/server` and `UI_URIS` from `../resources.js`.
   - Switch **`pio_devices`** to `registerAppTool` with `_meta: { ui: { resourceUri: UI_URIS.diagnostics } }`.
   - Return `widget: "devices"` in `buildAgyToolResult({ widget: "devices", text, structuredContent: { widget: "devices", ...(ctx.projectDir ? { projectDir: ctx.projectDir } : {}), ...(args?.environment ? { environment: args.environment } : {}), devices, count: devices.length, ... } })`.
4. **`src/agy/tools/diagnostics.ts`**:
   - Audit all 6 diagnostic/telemetry tools (`pio_decode_backtrace`, `pio_size_report`, `pio_partition_table`, `pio_partition_compare`, `pio_pin_audit`, `pio_telemetry_profile`) to ensure all 6 consistently use `registerAppTool` with `_meta: { ui: { resourceUri: UI_URIS.diagnostics } }` and emit exact `widget` values (`"backtrace"`, `"size"`, `"partition"`, `"pin-audit"`, `"telemetry"`).

### 2.3 Node-Only Protocol, Widget & Bundle Gate Tests (`tests/agy/`)
1. **`tests/agy/mvp-tools.test.ts`**:
   - Assert `_meta.ui` equals `{ resourceUri: UI_URIS.diagnostics }` and `_meta["ui/resourceUri"]` equals `UI_URIS.diagnostics` (with `visibility` undefined) on ALL **10** inline-diagnostic-bound tools (`pio_decode_backtrace`, `pio_size_report`, `pio_partition_table`, `pio_partition_compare`, `pio_pin_audit`, `pio_telemetry_profile`, `pio_build`, `pio_test`, `pio_flash`, `pio_devices`).
   - Assert `structuredContent.widget === "pipeline"` across `pio_build` (foreground & background) and `pio_flash` (USB, fastDirect, filesystem, OTA, verify), and `structuredContent.widget === "devices"` on `pio_devices`.
2. **`tests/agy/pr03-project-build-tools.test.ts`**:
   - Assert `pio_test` advertises `_meta.ui` `{ resourceUri: UI_URIS.diagnostics }` and emits `structuredContent.widget === "pipeline"` in both foreground and background runs.
3. **`tests/agy/server-protocol.test.ts`**:
   - Over real `StdioClientTransport` (`build/agy/index.js` and symlinked `launch-pio-agy.mjs`), assert all 10 diagnostic-bound tools advertise `_meta.ui` `{ resourceUri: "ui://pio-agy/diagnostics/v1.html" }` and verify calling `pio_devices({})` returns `structuredContent.widget === "devices"`.
4. **`tests/agy/ui-bundles.test.ts`**:
   - Verify `diagnostics.html` built bundle passes `< 950,000` bytes raw & `< 200 KiB` gzip, zero `dangerouslySetInnerHTML` / `eval` / external `http(s)://` script/link tags, and contains the multi-view diagnostics markers (`partition`, `pin-audit`, `telemetry`, `pipeline`, `devices`).

## 3. Verification & Acceptance
- Run `npm run agy:build && npx tsc --noEmit && npx eslint "src/agy/**/*.ts" && npm run agy:test` cleanly.
- Run `~/.local/bin/pa wo verify WO-04.4`.

## Completion Report
_No completion report recorded._
