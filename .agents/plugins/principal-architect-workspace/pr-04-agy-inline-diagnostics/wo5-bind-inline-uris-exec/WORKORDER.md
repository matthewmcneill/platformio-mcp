---
schema_version: 1
wo_id: WO-04.5
pr_id: PR-04
title: Implement UI_URIS.diagnostics bindings, widget discriminators, and Node protocol
  and bundle gates
complexity: standard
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
spec_hash: eaca237bf9bae35313fe4759b75c0b9601677579956345ba7890a5ccf671daed
completion:
  status: COMPLETED
  attempt_num: 1
  receipt_id: rcpt_92002d03f321
  commit_sha: ab9d17ea7b77e38b04de276c5c3fffe77f8d8ae0
  files_modified:
  - src/agy/tools/build.ts
  - src/agy/tools/devices.ts
  - src/agy/tools/flash.ts
  - tests/agy/mvp-tools.test.ts
  - tests/agy/pr03-project-build-tools.test.ts
  - tests/agy/server-protocol.test.ts
  - tests/agy/ui-bundles.test.ts
  verification_summary: 'npm run agy:build && npx tsc --noEmit && npx eslint "src/agy/**/*.ts"
    && npm run agy:test: Duration  1.56s (transform 817ms, setup 0ms, import 1.64s,
    tests 2.23s, environment 1.47s)'
  out_of_scope_findings: []
  escalation_request: null
  decisions_made: []
  dead_ends: []
---

# WO-04.5 — Implement Inline Diagnostics URI Bindings & Node Protocol/Bundle Gates

## 1. Objective & Scope
Implement the server-side `registerAppTool(..., _meta: { ui: { resourceUri: UI_URIS.diagnostics } })` bindings and `structuredContent.widget` discriminators (`"pipeline"` / `"devices"`) in `src/agy/tools/build.ts` (`pio_build`, `pio_test`), `src/agy/tools/flash.ts` (`pio_flash`), and `src/agy/tools/devices.ts` (`pio_devices`), audit `src/agy/tools/diagnostics.ts`, and update strictly Node-only tests in `tests/agy/` (`mvp-tools.test.ts`, `pr03-project-build-tools.test.ts`, `server-protocol.test.ts`, `ui-bundles.test.ts`).

## 2. Technical Specification

### 2.1 Required Skills & Strict Guardrails
- Read `/Users/mcneillm/.gemini/antigravity/builtin/skills/mcp-app-development/SKILL.md`, `/Users/mcneillm/Documents/Projects/platformio-mcp/.agents/skills/embedded-systems/SKILL.md`, and `/Users/mcneillm/Documents/Projects/platformio-mcp/.agents/skills/house-style-docs/SKILL.md` before coding.
- **Strictly Node-only `tests/agy/*.test.ts` (`B5`)**: ZERO React, `jsdom`, or `@modelcontextprotocol/ext-apps/react` imports anywhere in `tests/agy/`.
- **Minimal-Core-Mutation & No `src/adapters/*`**: ZERO edits outside `allowed_files`; ZERO new `src/adapters/*` imports in `src/agy/`.
- Preserve all existing MCP tool safety annotations (`readOnlyHint`, `destructiveHint`, `idempotentHint`, `openWorldHint`) and omit `visibility` on model tools.

### 2.2 Tool `_meta.ui` Binding & `widget` Discriminators
1. **`src/agy/tools/build.ts`**:
   - Import `registerAppTool` from `"@modelcontextprotocol/ext-apps/server"` and `UI_URIS` from `"../resources.js"`.
   - Switch **`pio_build`** and **`pio_test`** from `server.registerTool` to `registerAppTool` with `_meta: { ui: { resourceUri: UI_URIS.diagnostics } }`.
   - Keep `pio_clean`, `pio_check`, `pio_task_status`, and `pio_task_control` unchanged on `server.registerTool`.
   - In `pio_build`: pass `widget: "pipeline"` in `buildAgyToolResult({ widget: "pipeline", text, structuredContent: { widget: "pipeline", ... } })` on BOTH branches (`useRawBuild` / `buildProject` AND foreground `agentBuildDiagnose`).
   - In `pio_test`: pass `widget: "pipeline"` in `buildAgyToolResult({ widget: "pipeline", text, structuredContent: { widget: "pipeline", projectDir, ...result } })`.
2. **`src/agy/tools/flash.ts`**:
   - Import `registerAppTool` from `"@modelcontextprotocol/ext-apps/server"` and `UI_URIS` from `"../resources.js"`.
   - Switch **`pio_flash`** from `server.registerTool` to `registerAppTool` with `_meta: { ui: { resourceUri: UI_URIS.diagnostics } }`.
   - Pass `widget: "pipeline"` in `buildAgyToolResult({ widget: "pipeline", text, structuredContent: { widget: "pipeline", ... } })` across ALL 4 branches (`target === "ota"`, `target === "filesystem"`, `args.verify`, and default `firmware`).
3. **`src/agy/tools/devices.ts`**:
   - Import `registerAppTool` from `"@modelcontextprotocol/ext-apps/server"` and `UI_URIS` from `"../resources.js"`.
   - Switch **`pio_devices`** from `server.registerTool` to `registerAppTool` with `_meta: { ui: { resourceUri: UI_URIS.diagnostics } }`.
   - Pass `widget: "devices"` in `buildAgyToolResult({ widget: "devices", text, structuredContent: { widget: "devices", ...(ctx.projectDir ? { projectDir: ctx.projectDir } : {}), ...(args?.environment ? { environment: args.environment } : {}), devices, count: devices.length, ... } })`.
4. **`src/agy/tools/diagnostics.ts`**:
   - Confirm all 6 diagnostic/telemetry tools (`pio_decode_backtrace`, `pio_size_report`, `pio_partition_table`, `pio_partition_compare`, `pio_pin_audit`, `pio_telemetry_profile`) consistently use `registerAppTool` with `_meta: { ui: { resourceUri: UI_URIS.diagnostics } }` and valid `widget` values (`"backtrace"`, `"size"`, `"partition"`, `"pin-audit"`, `"telemetry"`).

### 2.3 Node-Only Protocol, Widget & Bundle Gate Tests (`tests/agy/`)
1. **`tests/agy/mvp-tools.test.ts`**:
   - Update the `_meta.ui` assertion loop so ALL **10** inline-diagnostic-bound tools (`pio_decode_backtrace`, `pio_size_report`, `pio_partition_table`, `pio_partition_compare`, `pio_pin_audit`, `pio_telemetry_profile`, `pio_build`, `pio_test`, `pio_flash`, `pio_devices`) assert `_meta.ui` equals `{ resourceUri: UI_URIS.diagnostics }` and `_meta["ui/resourceUri"]` equals `UI_URIS.diagnostics` (and `visibility` remains `undefined`).
   - Assert `structuredContent.widget === "devices"` on `pio_devices`, `structuredContent.widget === "pipeline"` on `pio_build` (both foreground and background) and `pio_flash` (USB, fastDirect, filesystem, OTA, verify).
2. **`tests/agy/pr03-project-build-tools.test.ts`**:
   - Assert `pio_test` advertises `_meta.ui` `{ resourceUri: UI_URIS.diagnostics }` and emits `structuredContent.widget === "pipeline"` in both foreground and background calls.
3. **`tests/agy/server-protocol.test.ts`**:
   - Over `StdioClientTransport` (`build/agy/index.js` and symlinked `launch-pio-agy.mjs`), assert all 10 diagnostic-bound tools expose `_meta.ui` equal to `{ resourceUri: "ui://pio-agy/diagnostics/v1.html" }` and verify calling `pio_devices({})` returns `structuredContent.widget === "devices"`.
4. **`tests/agy/ui-bundles.test.ts`**:
   - Verify `diagnostics.html` built bundle passes `< 950,000` bytes raw & `< 200 KiB` gzip, zero `dangerouslySetInnerHTML`, zero external `http(s)://` script/link tags, and contains all 7 diagnostic view discriminator strings (`backtrace`, `size`, `partition`, `pin-audit`, `telemetry`, `pipeline`, `devices`).

## 3. Verification & Acceptance
- Confirm via `git diff --stat` BEFORE verifying that all modified `src/agy/tools/` and `tests/agy/` files reflect actual edits on disk.
- Run `npm run agy:build && npx tsc --noEmit && npx eslint "src/agy/**/*.ts" && npm run agy:test` cleanly.
- Run `~/.local/bin/pa wo verify WO-04.5`.

## Completion Report
_No completion report recorded._
