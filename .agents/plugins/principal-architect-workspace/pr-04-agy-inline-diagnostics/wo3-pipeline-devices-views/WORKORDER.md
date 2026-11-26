---
schema_version: 1
wo_id: WO-04.3
pr_id: PR-04
title: Build/Flash/HIL/Test Pipeline stepper and Connected Devices/Port Diagnosis
  views
complexity: standard
status: COMPLETED
allowed_files:
- apps/src/diagnostics/PipelineView.tsx
- apps/src/diagnostics/DevicesView.tsx
- apps/src/diagnostics/DiagnosticsApp.tsx
- apps/src/diagnostics/types.ts
- apps/src/diagnostics/diagnostics.css
- apps/src/__tests__/diagnostics.test.tsx
forbidden_files:
- src/**
- apps/src/shared/**
- apps/src/cockpit/**
- apps/src/serial/**
- apps/scripts/**
- apps/package.json
- apps/vite.config.ts
- apps/src/diagnostics/PartitionView.tsx
- apps/src/diagnostics/PinAuditView.tsx
- apps/src/diagnostics/TelemetryView.tsx
- apps/src/diagnostics/main.tsx
- tests/**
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
spec_hash: 4c1e918d9d2d0b9edc27a6334238072576b8c3bba35bc1e8075c01fe362df840
completion:
  status: COMPLETED
  attempt_num: 1
  receipt_id: rcpt_0d111e633742
  commit_sha: 83d304a2809138655c9af972247d6e3234572fd9
  files_modified:
  - apps/src/__tests__/diagnostics.test.tsx
  - apps/src/diagnostics/DevicesView.tsx
  - apps/src/diagnostics/DiagnosticsApp.tsx
  - apps/src/diagnostics/PipelineView.tsx
  - apps/src/diagnostics/diagnostics.css
  - apps/src/diagnostics/types.ts
  verification_summary: 'npm run agy:build && npx tsc --noEmit && npx eslint "src/agy/**/*.ts"
    && npm run agy:test: Duration  1.21s (transform 754ms, setup 0ms, import 1.44s,
    tests 1.54s, environment 1.36s)'
  out_of_scope_findings: []
  escalation_request: null
  decisions_made: []
  dead_ends: []
---

# WO-04.3 — Build/Flash/HIL Pipeline & Connected Devices Views (`pipeline`, `devices`)

## 1. Objective & Scope
Implement `apps/src/diagnostics/PipelineView.tsx` (`widget === "pipeline"`) and `apps/src/diagnostics/DevicesView.tsx` (`widget === "devices"`), defensive normalizers in `apps/src/diagnostics/types.ts`, styles in `apps/src/diagnostics/diagnostics.css`, router wiring in `apps/src/diagnostics/DiagnosticsApp.tsx`, and React/jsdom tests in `apps/src/__tests__/diagnostics.test.tsx`.

## 2. Technical Specification

### 2.1 Required Skills & Strict Guardrails
- Read `/Users/mcneillm/.gemini/antigravity/builtin/skills/mcp-app-development/SKILL.md`, `/Users/mcneillm/Documents/Projects/platformio-mcp/.agents/skills/embedded-systems/SKILL.md`, and `/Users/mcneillm/Documents/Projects/platformio-mcp/.agents/skills/house-style-docs/SKILL.md` before coding.
- **Zero edits to `apps/src/shared/**`**. Keep styles inside `apps/src/diagnostics/diagnostics.css`.
- **CSP & XSS Hygiene**: Zero `dangerouslySetInnerHTML`, zero `eval(` / `new Function(`, zero `http(s)://` literals in non-comment source code. Render raw serial/build/test logs via `SafeAnsiLog` (never raw HTML).

### 2.2 `PipelineView.tsx` (`widget === "pipeline"`)
Handles payloads across `pio_build` (`agentBuildDiagnose` & `buildProject` foreground/background/cache), `pio_flash` (USB `firmware`, `filesystem`, `ota` via `executeOtaUpload`, and `verify` HIL via `agentFlashMonitorVerify`), and `pio_test` (`runTests`), including partial or background `status === "running"` results:
1. **Payload Normalizer (`parsePipelineWidgetPayload` in `types.ts`)**:
   - Infers pipeline operation cleanly (`build` vs `flash` USB/filesystem/ota/verify vs `test`) from payload fields (`verified`, `verificationStatus`, `target`, `host`/`target_host`, `testReport`, `testReportError`, `diagnostic.stage`, `status`, `taskId`).
   - Normalizes `projectDir`, `environment`, `success` (`ok ?? success`), `status`, `taskId`, `cacheHit`, `port`, `host`, `targetHost`, `firmwarePath` (`firmwarePath ?? firmware_path`), `firmwareBytes` (`firmware_bytes`), `firmwareSha256` (`firmware_sha256`), `elfCorrespondence` (`elf_correspondence`), `reachable`, `reachabilityStatus` (`reachability_status`), `durationSeconds` (`duration_s`), `ramUsageBytes` (`ramUsageBytes ?? memory?.ram?.usedBytes`), `ramTotalBytes` (`memory?.ram?.totalBytes`), `flashUsageBytes` (`flashUsageBytes ?? memory?.flash?.usedBytes`), `flashTotalBytes` (`memory?.flash?.totalBytes`), `structuredErrors[]` (`category`, `message`, `file`, `line`, `raw`), `errors[]`, `nextSteps[]` (incl. `recommendedNextAction`), `diagnostic` (`stage`, `errorType`, `severity`, `summary`, `evidence[]`, `recommendedAction`, `safeToAutoRetry`, `rawLogPath`), `logPath` (`rawLogPath ?? rawMonitorLogPath ?? log_path ?? logPaths[0]`), `output` (`output ?? output_tail`), `flashSuccess`, `monitorSuccess`, `verificationStatus`, `matchedExpectations[]`, `unmatchedExpectations[]`, `rejectedPatterns[]`, `detectedRuntimeErrors[]`, `monitorSnippet`, `targetBindingDigest`, `testReport` (`total`, `failed`, `errored`, `skipped`, `warned`, `duration_s`, `suites[]` with per-case `name`, `status`, `message`, `file`, `line`), `testReportError`.
2. **4-Stage Stepper**:
   - Renders `1. Validate / Cache` -> `2. Compile` -> `3. Flash / OTA` -> `4. Verify / Test`, computing accurate stage states (`done` | `active` | `failed` | `skipped` | `pending`) for each operation mode and background `status === "running"` state.
3. **Cache, Artifact & Resource Usage Panels**:
   - Prominent **SHA-256 Build Cache Hit** badge when `cacheHit === true` (plus `firmwareSha256` / `targetBindingDigest` / `elfCorrespondence` badges when present).
   - **RAM & Flash Usage Bars**: renders proportional progress bars when capacity is known (`memory.ram` / `memory.flash`) or clean byte usage indicator bars/readouts when only `ramUsageBytes` / `flashUsageBytes` are provided.
4. **Compiler Errors, HIL Verification Checklist & Test Results**:
   - Clickable compiler error diagnostics (`structuredErrors[]`) jumping to `file:line` via `openWorkspaceFile(app, targetPath)` (resolving relative `file` paths against `projectDir`) with copyable path fallback banner when `openWorkspaceFile` returns `false`, plus fallback `errors[]` and `diagnostic` card.
   - Clickable raw log path (`logPath`) via `openWorkspaceFile` with copyable path fallback.
   - **HIL `pio_flash({ verify })` Checklist**: renders `verificationStatus`, `matchedExpectations` (passed), `unmatchedExpectations` (missing), `rejectedPatterns` (triggered), `detectedRuntimeErrors`, and `monitorSnippet` inside `<SafeAnsiLog />`.
   - **Unit Test Suite Results**: renders `testReport` summary counts (`total`, `failed`, `errored`, `skipped`, `warned`, `duration_s`), `testReportError` banner when present, and per-suite/per-case breakdown with clickable `file:line` source links via `openWorkspaceFile`.
   - Capability-gated *"Attach Diagnostic"* (`attachModelContext`) & *"Ask Agent to Fix"* (`sendChatMessage`) buttons when failed or diagnostic findings exist; hidden when capabilities are absent.

### 2.3 `DevicesView.tsx` (`widget === "devices"`)
Handles `pio_devices` payloads (`devices[]`, `count`, `targetResolution`, `spoolers`, `lockState`, `portDiagnosis`, optional `projectDir`, `environment`):
1. **Payload Normalizer (`parseDevicesWidgetPayload` in `types.ts`)**:
   - Normalizes `devices[]` (`port`, `description`, `hwid`, `detectedBoard`, `claim`), extracting USB `vid` / `pid` / `serial` tokens defensively from `hwid` (e.g., `USB VID:PID=303A:1001 SER=...`).
   - Normalizes `targetResolution` (`success`, `status`, `confidence`, `projectDir`, `environment`, `board`, `port`, `binding`, `candidates[]`, `summary`, `nextSteps[]`), `spoolers` map (`port -> { baudRate, environment, logFile, taskId, projectDir, startedAt, lastActivityAt }`), `lockState` (`isLocked`, `sessionId`, `reason`, `lockedAt`, `pid`), and `portDiagnosis` (`port`, `hint`, `diagnosis_status`, `exists`, `in_device_list`, `permission: { readable, writable }`, `held_by_processes[]`, `process_check`, `process_check_complete`, `platform`).
2. **Devices Matrix & Hardware Custody UI**:
   - **USB Device Cards**: displays `port`, parsed USB `VID:PID` badge, `detectedBoard` badge, `description`, `hwid`, and macOS `/dev/cu.*` vs `/dev/tty.*` drift guidance (e.g., advising `/dev/cu.*` dial-out port if `/dev/tty.*` is encountered and noting macOS USB CDC re-enumeration behavior).
   - **Spooler & Lock Custody Panel**: displays `lockState` (`Locked (sessionId)` vs `Unlocked`) and active `spoolers` with baud rate, environment, and clickable `logFile` jump via `openWorkspaceFile` + copy fallback.
   - **`targetResolution` Card**: displays `status` badge (`resolved`/`ambiguous`/`unavailable`/`invalid_config`), `confidence`, `environment`, `board`, `port`, `summary`, `candidates[]`, `nextSteps[]`, and binding digest prefix.
   - **`portDiagnosis` Panel**: renders `diagnosis_status`, `port`, `exists`, `in_device_list`, `permission` (`R` / `W`), `held_by_processes` (`pid` / `command`), `process_check`, and actionable `hint`.
   - **Capability-Gated Host Actions**:
     - *"Bind Target to Chat"* (`canUpdateModelContext(app)` -> `attachModelContext(app, ...)` attaching target/device context).
     - *"Investigate Port"* (`canSendMessage(app)` -> `sendChatMessage(app, ...)` asking the agent to inspect/resolve the port or lock state).
     - Cleanly hidden when capabilities are absent (`isGlobalSurface`).

### 2.4 Wiring & Tests
- Update `apps/src/diagnostics/DiagnosticsApp.tsx`: route `widget === "pipeline"` -> `<PipelineView />` and `widget === "devices"` -> `<DevicesView />`.
- Add React/jsdom tests in `apps/src/__tests__/diagnostics.test.tsx`:
  - `PipelineView`: build (`cacheHit`, RAM/Flash, clickable compiler error + fallback), background running state, HIL `pio_flash({ verify })` regex checklist & `<SafeAnsiLog />` XSS safety, OTA transfer summary, and `pio_test` `testReport` suites/cases.
  - `DevicesView`: USB VID/PID & `detectedBoard` cards, spooler + lock custody badges, macOS `/dev/cu.*` drift hint + `portDiagnosis` holders, `targetResolution` card, capability-gated *"Bind Target to Chat"* & *"Investigate Port"* hidden on global surface.

## 3. Verification & Acceptance
- Run `npm run agy:build && npx tsc --noEmit && npx eslint "src/agy/**/*.ts" && npm run agy:test`.
- Confirm `apps/dist/diagnostics.html` remains `< 950,000` bytes raw and `< 200 KiB` gzip.
- Run `~/.local/bin/pa wo verify WO-04.3`.

## Completion Report
_No completion report recorded._
