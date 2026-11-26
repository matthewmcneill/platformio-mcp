---
schema_version: 1
wo_id: WO-05.1
pr_id: PR-05
title: Audit carryover fixes, CSP bundle checks, and Node/React concurrency & XSS
  hardening tests
complexity: architect
status: COMPLETED
allowed_files:
- src/agy/tools/build.ts
- src/agy/tools/devices.ts
- apps/src/diagnostics/types.ts
- apps/src/__tests__/hardening.test.tsx
- apps/src/__tests__/diagnostics.test.tsx
- tests/agy/hardening.test.ts
- tests/agy/mvp-tools.test.ts
- tests/agy/pr03-project-build-tools.test.ts
- tests/agy/ui-bundles.test.ts
forbidden_files:
- src/core/**
- src/tools/**
- src/utils/**
- src/boards/**
- src/api/**
- src/index.ts
- src/adapters/**
- web/**
- plugins/**
- docs/**
- package.json
- vitest.config.ts
required_skills:
- plugin
- mcp-app-development
- house-style-docs
verification_command: npm run agy:build && npx tsc --noEmit && npx eslint "src/agy/**/*.ts"
  && npm run agy:test
max_attempts: 5
max_structural_failures: 2
spec_hash: 16121d048288e45b1424cdbfb2d3afec30f487cd87b22f656297bc8fe27ba70e
completion:
  status: COMPLETED
  attempt_num: 1
  receipt_id: rcpt_1a5572994d27
  commit_sha: f18eaf8021e2716e31b0efb1821e12a8127bba9a
  files_modified:
  - apps/src/__tests__/diagnostics.test.tsx
  - apps/src/__tests__/hardening.test.tsx
  - apps/src/diagnostics/types.ts
  - src/agy/tools/build.ts
  - src/agy/tools/devices.ts
  - tests/agy/hardening.test.ts
  - tests/agy/mvp-tools.test.ts
  - tests/agy/pr03-project-build-tools.test.ts
  - tests/agy/ui-bundles.test.ts
  verification_summary: 'npm run agy:build && npx tsc --noEmit && npx eslint "src/agy/**/*.ts"
    && npm run agy:test: Duration  1.42s (transform 869ms, setup 0ms, import 1.77s,
    tests 2.45s, environment 1.89s)'
  out_of_scope_findings: []
  escalation_request: null
  decisions_made: []
  dead_ends: []
---

# WO-05.1 — Hardening Suite, Carryover Fixes & CSP Bundle Gate

## 1. Objective & Scope
Resolve all open audit carryover findings (`PR-04` `NON-BLOCKING-1` pipeline operation metadata, `src/tools/run-target.ts` coupling removal in `src/agy/tools/devices.ts`, and `PR-02` `NON-BLOCKING-1` strict CSP/script checks in `tests/agy/ui-bundles.test.ts`), add comprehensive React/jsdom concurrency/capability/XSS hardening tests in `apps/src/__tests__/hardening.test.tsx`, and add strictly Node-only backend concurrency, tool-surface, envelope, and bypass hardening tests in `tests/agy/hardening.test.ts`.

## 2. Technical Specification

### 2.1 Required Skills & Strict Guardrails
- Read `/Users/mcneillm/.gemini/antigravity/builtin/skills/plugin/SKILL.md`, `/Users/mcneillm/.gemini/antigravity/builtin/skills/mcp-app-development/SKILL.md`, and `/Users/mcneillm/Documents/Projects/platformio-mcp/.agents/skills/house-style-docs/SKILL.md` before coding.
- **Strictly Node-Only `tests/agy/*.test.ts` (`B5`)**: ZERO React, `jsdom`, `@testing-library/*`, or `@modelcontextprotocol/ext-apps/react` imports anywhere under `tests/agy/`. All React/DOM/jsdom tests live under `apps/src/__tests__/`.
- **Minimal-Core-Mutation**: ZERO edits outside `allowed_files`; zero new `src/adapters/*` or `src/tools/run-target.ts` imports.

### 2.2 Audit Carryover Fixes
1. **`PR-04` `NON-BLOCKING-1` (`src/agy/tools/build.ts` + `apps/src/diagnostics/types.ts`)**:
   - In `src/agy/tools/build.ts`:
     - In `pio_build`, emit `operation: "build"` inside `structuredContent` on BOTH the `useRawBuild` (`buildProject`) branch and the foreground `agentBuildDiagnose` branch (placed before `...result` or alongside `widget: "pipeline"` so `operation: "build"` is always present unless overridden intentionally; wait — put `operation: "build"` explicitly so `pio_build` always emits `"build"`!).
     - In `pio_test`, emit `operation: "test"` inside `structuredContent` alongside `widget: "pipeline"` and `projectDir` (so even live `pio_test` results lacking `testReport` / `testReportError` / `diagnostic.stage === "test"`, or passing `port`, identify `"test"` cleanly).
   - In `apps/src/diagnostics/types.ts`:
     - Update `inferPipelineOperation(rec, diagnostic, testReport, testReportError)` to check explicit `rec.operation` FIRST! Accept `"build" | "flash" | "filesystem" | "ota" | "verify" | "test"` when `typeof rec.operation === "string"`, returning it directly (note: if `rec.operation === "flash"` and `rec.verified === true` or `rec.target === "ota"` etc., wait: `pio_build` emits `"build"` and `pio_test` emits `"test"`, while `pio_flash` does not set `operation` or sets target/verify fields; checking `const explicitOp = asString(rec.operation); if (explicitOp === "build" || explicitOp === "flash" || explicitOp === "filesystem" || explicitOp === "ota" || explicitOp === "verify" || explicitOp === "test") return explicitOp;` handles `pio_build`/`pio_test` unambiguously while preserving all fallback inference for `pio_flash` and legacy payloads!).
   - Update `tests/agy/mvp-tools.test.ts` (`pio_build` assertions), `tests/agy/pr03-project-build-tools.test.ts` (`pio_test` assertions for `operation: "test"`), and `apps/src/__tests__/diagnostics.test.tsx` (verify `parsePipelineWidgetPayload({ widget: "pipeline", operation: "test", port: "/dev/cu.usbmodem101", success: true })` infers `operation === "test"` without `testReport`).
2. **Direct `inspectPortDiagnostics` in `src/agy/tools/devices.ts`**:
   - Remove the `diagnoseTargetPortFailure` import from `../../tools/run-target.js` (and remove unused `resolveDiagnosisWorkspace` / `getWorkspaces` import so ESLint passes cleanly).
   - Import `inspectPortDiagnostics` directly from `../../core/devices/port-diagnostics.js`.
   - When `args?.diagnosePort && args.diagnosePort.trim().length > 0`:
     - Let `targetPort = args.diagnosePort.trim()`, `listed = devices.some((d) => d.port === targetPort)`.
     - Call `await inspectPortDiagnostics(targetPort, listed)` inside `try / catch`, constructing `portDiagnosis` with the exact shape expected by `DevicesView.tsx` (`parsePortDiagnosis` in `apps/src/diagnostics/types.ts`):
       - On success: `{ port: targetPort, hint: observation.exists === false ? "Check the device connection and selected port." : observation.held_by_processes.length > 0 ? "Close the process holding the selected port before flashing." : "Inspect the retained command log and selected device.", ...observation, diagnosis_status: "observed" }`.
       - On catch: `{ port: targetPort, hint: error instanceof Error ? error.message : "Inspect the retained command log and selected device.", diagnosis_status: "unavailable" }`.
   - Update `tests/agy/mvp-tools.test.ts` to remove the `vi.mock("../../src/tools/run-target.js", ...)` mock, mock `../../src/core/devices/port-diagnostics.js` (`inspectPortDiagnostics`) instead, and assert `inspectPortDiagnostics` is called with `("/dev/cu.usbmodem101", true)` and `sc.portDiagnosis` contains `diagnosis_status: "observed"`.
3. **`PR-02` `NON-BLOCKING-1` in `tests/agy/ui-bundles.test.ts`**:
   - Scan ALL non-test `.ts`/`.tsx`/`.css`/`.html` files under `apps/src/` (excluding `__tests__`) PLUS `apps/cockpit.html`, `apps/diagnostics.html`, and `apps/serial.html` asserting ZERO `\bdangerouslySetInnerHTML\b`, ZERO `\b(?:eval\s*\(|new\s+Function\s*\()`, and ZERO `https?:\/\/` URLs.
   - Across ALL 3 built `apps/dist/*.html` bundles (`cockpit.html`, `diagnostics.html`, `serial.html`):
     - Assert at least one inline `<script` tag exists (`/<script\b/i`).
     - Assert EVERY `<script` tag is inline (reject any `<script\b[^>]*\bsrc\s*=` across single quotes, double quotes, or unquoted attributes).
     - Reject both single- and double-quoted (and unquoted) external `<script src=...>` and `<link href=...>` URLs (`/<(?:script|link)\b[^>]*(?:\bsrc|\bhref)\s*=\s*["']?https?:\/\//i`).
     - Assert ZERO `\beval\s*\(` and ZERO `\bnew\s+Function\s*\(` in all 3 built HTML files.
     - Verify zero `dangerouslySetInnerHTML` prop usage in built bundles (note: React 18's bundled `react-dom` runtime embeds internal prop-check literals like `C==="dangerouslySetInnerHTML"`, `a.dangerouslySetInnerHTML`, `"children dangerouslySetInnerHTML ..."`; strip or exclude `react-dom` internal checks or assert zero JSX/object literal `dangerouslySetInnerHTML\s*:` / `dangerouslySetInnerHTML\s*=` patterns in built HTML alongside the strict zero-match scan across all `apps/src/**` and `apps/*.html` source files).

### 2.3 Frontend Hardening Suite (`apps/src/__tests__/hardening.test.tsx`)
Create `apps/src/__tests__/hardening.test.tsx` covering:
1. **`RpcQueue` & `createDeltaPoller` Stress**:
   - Enqueue 24+ mixed interactive and background tasks with deferred gates, asserting peak `inFlight <= 4`, peak `backgroundInFlight <= 2`, interactive priority ordering ahead of queued background tasks, full slot recovery when tasks reject/throw, and zero stuck queued entries at completion.
   - Verify `createDeltaPoller` single-flight coalescing (`triggerNow` during an active poll), `500 ms` active -> `4,000 ms` idle backoff after 6 unchanged polls, and `document.visibilityState === "hidden"` pause + immediate catch-up poll on reveal + listener removal on `stop()`.
2. **Surface Capability Gating & `fileView` Fallback Across All 3 Apps (`CockpitApp`, `SerialApp`, `DiagnosticsApp`)**:
   - In `global` surface (`hostCapabilities: { serverTools: {} }`, omitting `message` and `updateModelContext`) and failing `com.google.antigravity/toggle-aux-pane` (`{ isError: true }` or `-32601`):
     - `CockpitApp`: hides message/context actions if any, and falls back to `pio_app_read_log_tail` drawer when `"Open Full Log"` fails `toggle-aux-pane`.
     - `SerialApp`: hides `Attach Lines` / `Decode Backtrace` (`updateModelContext`/`message`) controls when capabilities are absent, and falls back to `pio_app_read_log_tail` spool drawer / copyable path when `"Open Spool File"` fails `toggle-aux-pane`.
     - `DiagnosticsApp` (test `backtrace`, `partition`, `pin-audit`, `pipeline`, `devices`): hides *"Attach ..."* / *"Ask Agent ..."* / *"Investigate ..."* / *"Bind Target to Chat"* buttons when `updateModelContext`/`message` capabilities are absent, and shows the copyable file path fallback banner when `openWorkspaceFile` returns `false`.
3. **XSS Injection Resistance**:
   - Render `<script>alert(1)</script>`, `<img src=x onerror=alert(1)>`, and `javascript:alert(1)` strings inside Cockpit command logs (`<SafeAnsiLog />`), Serial stream lines, and Diagnostics payloads (`BacktraceView` frame/message, `SizeView` symbol name, `PartitionView` partition name/issue, `PinAuditView` finding message, `DevicesView` device description/port).
   - Assert zero `<script>` or `<img>` elements exist in `container`, zero `onerror` attributes exist, and text renders safely as literal text nodes.

### 2.4 Backend Hardening Suite (`tests/agy/hardening.test.ts` — Strictly Node-Only)
Create `tests/agy/hardening.test.ts` covering:
1. **`EventTracker` Lifecycle & Listener Cleanup**:
   - Verify zero background device scans occur before `markUiPollActive()`.
   - Verify `markUiPollActive()` triggers periodic `deviceLister` scans, suppresses overlapping in-flight scans (`scanInFlight`), automatically stops after `idleTimeoutMs` (`15_000 ms`) of inactivity, and `dispose()` detaches all `portalEvents` listeners cleanly (`listenerCount` returns to pre-test counts).
2. **Tool Registration Matrix (`28` vs `30` Advanced Gate)**:
   - With `PIO_AGY_ENABLE_ADVANCED_TOOLS` unset, `createAgyServer` registers strictly `28` tools (`22` model + `6` app-only).
   - With `PIO_AGY_ENABLE_ADVANCED_TOOLS="true"`, `createAgyServer` registers strictly `30` tools (`24` model including `pio_debug` and `pio_run_target` + `6` app-only), and restores env cleanly in `finally`.
3. **`< 512 KB` Envelope & Option-2 Bypass Cleanup**:
   - Stress `enforceStructuredContentCeiling` and `buildAgyToolResult` / `dispatchAgyTool` with oversized (> 600 KB) logs/arrays containing secrets (`OPENAI_API_KEY=...`, `Bearer ...`), asserting strict `< 512 * 1024` UTF-8 JSON bytes, `truncated: true`, and full secret redaction.
   - Verify `enablePolicyBypassMode()` / `disablePolicyBypassMode()` in `try/finally` cleanly restores `isPolicyBypassEnabled() === false` and legacy `authorizeAction` enforcement resumes (`deny` / `requires_approval`).

## 3. Verification & Acceptance
- Run `npm run agy:build && npx tsc --noEmit && npx eslint "src/agy/**/*.ts" && npm run agy:test` cleanly.
- Run `~/.local/bin/pa wo verify WO-05.1`.

## Completion Report
_No completion report recorded._
