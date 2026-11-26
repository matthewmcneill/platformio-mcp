---
schema_version: 1
charter:
  pr_id: PR-04
  programme_id: prog-pio-antigravity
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
  verification_floor:
  - npm run agy:build
  - npx tsc --noEmit
  - npx eslint "src/agy/**/*.ts"
  - npm run agy:test
  - npx vitest run tests --exclude tests/mcp.test.ts --exclude tests/mcp-agent-smoke.test.ts
    --exclude tests/port-claim-concurrency.test.ts --exclude tests/cli-entrypoint.test.ts
    --exclude tests/codex-plugin-skills.test.ts
  charter_locked: true
  charter_hash: 611eb3f3a050fb4f421437e184519dcfb59b282955d018231239a658e73af707
status: GRADUATED
approved_at: '2026-11-26T19:14:57.734579Z'
github_pr: null
work_orders:
- id: WO-04.1
  slug: wo1-partition-pinaudit-views
  title: Inline Partition Map/Diff and ESP32 GPIO Pin Safety Matrix views
  complexity: standard
  status: COMPLETED
  attempts: 1
  commit_sha: 51684f67cece57ef9d98a4c92015a0f0288ad92f
- id: WO-04.2
  slug: wo2-telemetry-view
  title: Power (PPK2/serial) and Heap/Stack Telemetry SVG views with interactive client
    sliders
  complexity: architect
  status: COMPLETED
  attempts: 1
  commit_sha: 5021a9e67383aebe2a203da4bfcecd397ed0fc6a
- id: WO-04.3
  slug: wo3-pipeline-devices-views
  title: Build/Flash/HIL/Test Pipeline stepper and Connected Devices/Port Diagnosis
    views
  complexity: standard
  status: COMPLETED
  attempts: 1
  commit_sha: 83d304a2809138655c9af972247d6e3234572fd9
- id: WO-04.4
  slug: wo4-bind-inline-uris
  title: Bind UI_URIS.diagnostics and widget discriminators across build, test, flash,
    devices, and Node gates
  complexity: mechanical
  status: COMPLETED
  attempts: 1
  commit_sha: eaa00898ed3bc6a9e11fd72f692a27aac72e62b9
- id: WO-04.5
  slug: wo5-bind-inline-uris-exec
  title: Implement UI_URIS.diagnostics bindings, widget discriminators, and Node protocol
    and bundle gates
  complexity: standard
  status: COMPLETED
  attempts: 1
  commit_sha: ab9d17ea7b77e38b04de276c5c3fffe77f8d8ae0
---

# PR-04 — Unified Diagnostics Remaining 5 Views (partition, pin-audit, telemetry, pipeline, devices)

## 1. PR Charter: Scope, Goals, & Non-Goals

### Scope & Goals
Deliver **`PR-04` (`pr-04-agy-inline-diagnostics`)** on stacked branch `feat/pr-04-agy-inline-diagnostics` from `feat/pr-03-agy-full-tools-serial`, implementing the **5 remaining inline diagnostic views** inside the single `ui://pio-agy/diagnostics/v1.html` bundle (`apps/src/diagnostics/**`, raw ceiling **`< 950 KB`**, gzip `< 200 KB`) and wiring `UI_URIS.diagnostics` + `structuredContent.widget` routing across `pio_build`, `pio_test`, `pio_flash`, and `pio_devices`:

1. **Partition Map & Diff + GPIO Pin Safety Views (`WO-04.1`, `complexity: standard`)**:
   - `apps/src/diagnostics/PartitionView.tsx` (`widget === "partition"`): renders `pio_partition_table` (`mode: "offline"`) and `pio_partition_compare` (`mode: "compare"`, `port`) payloads with a proportional flash partition SVG bar, structured partition table (`name`, `type`, `subtype`, `offset`, `size`), highlighted expected-vs-device diff rows when `mode === "compare"`, and `PartitionIssue` remediation actions (`openWorkspaceFile` on CSV/table paths and capability-gated *"Ask Agent to Fix Partition"* via `sendChatMessage`).
   - `apps/src/diagnostics/PinAuditView.tsx` (`widget === "pin-audit"`): renders `pio_pin_audit` (`boardId`, `findings`, `boardReport`, `esp32Profile`) with a color-coded ESP32 GPIO safety matrix (`dangerousPins`, `flashSpiPins`, `inputOnlyPins`, strapping pins, `saferAlternatives`), clickable finding file links (`openWorkspaceFile`), and capability-gated *"Swap to Safe GPIO"* (`sendChatMessage`).
2. **Power & Heap Telemetry View (`WO-04.2`, `complexity: architect`)**:
   - `apps/src/diagnostics/TelemetryView.tsx` (`widget === "telemetry"`): renders `pio_telemetry_profile` across both modes inside compact inline host-themed SVGs (`<= 420 px` tall):
     - `mode === "power"` (`ppk2` passive `ampere` / `serial` / `lines`): SVG current waveform/bucket chart, min/avg/max/sleep current stats, and client-side interactive **sleep-threshold (mA)** and **battery-capacity (mAh)** sliders computing live projected battery runtime with zero server round-trips.
     - `mode === "memory"` (`lines` / `session` / `serial`): `free_heap` & `largest_free_block` SVG sparklines, heap fragmentation indicators, and per-task stack high-water mark horizontal bars (`bytes`/`words` unit clarity), plus capability-gated `attachModelContext` / `sendChatMessage`.
3. **Build/Flash/HIL Pipeline + Connected Devices Matrix Views (`WO-04.3`, `complexity: standard`)**:
   - `apps/src/diagnostics/PipelineView.tsx` (`widget === "pipeline"`): handles `pio_build`, `pio_flash`, and `pio_test` payloads with a 4-stage stepper (`Validate / Cache` -> `Compile` -> `Flash / OTA` -> `Verify / Test`), SHA-256 build-cache hit badge (`cacheHit`), RAM/Flash usage bars, clickable compiler error diagnostics (`openWorkspaceFile`), HIL `pio_flash({ verify })` regex assertion checklist, and unit test suite pass/fail results.
   - `apps/src/diagnostics/DevicesView.tsx` (`widget === "devices"`): handles `pio_devices` payloads with USB VID/PID & `detectedBoard` cards, active monitor spooler & lock custody badges, macOS `/dev/cu.*` drift hints + `diagnosePort` output (`portDiagnosis`), `targetResolution` status, and capability-gated *"Bind Target to Chat"* (`attachModelContext`) / *"Investigate Port"* (`sendChatMessage`).
   - Add scoped styles inside `apps/src/diagnostics/` (keeping `apps/src/shared/` untouched) and update `apps/src/diagnostics/DiagnosticsApp.tsx` + `apps/src/diagnostics/types.ts` + React `jsdom` tests under `apps/src/__tests__/`.
4. **Tool `_meta.ui` Binding & Node Protocol/Bundle Gate (`WO-04.4`, `complexity: mechanical`)**:
   - Update `src/agy/tools/build.ts` (`pio_build`, `pio_test`), `src/agy/tools/flash.ts` (`pio_flash`), and `src/agy/tools/devices.ts` (`pio_devices`) to register via `registerAppTool` with `_meta: { ui: { resourceUri: UI_URIS.diagnostics } }` and return `structuredContent.widget` (`"pipeline"` / `"devices"`) via `buildAgyToolResult`. Ensure `diagnostics.ts` remains consistent across all 6 diagnostic/telemetry tools.
   - Update Node-only tests under `tests/agy/` to assert `_meta.ui.resourceUri === UI_URIS.diagnostics` on all 10 inline-diagnostic-bound tools, exact `structuredContent.widget` discriminators, and built `apps/dist/diagnostics.html` remaining strictly `< 950 KB` raw / `< 200 KB` gzip.

### Non-Goals (Deferred to `PR-05` or Forbidden)
- **Zero edits** to `src/core/**`, `src/tools/**`, `src/utils/**`, `src/boards/**`, `src/api/**`, `src/index.ts`, `web/**`, `plugins/**`, `apps/src/shared/**`, `apps/src/cockpit/**`, `apps/src/serial/**`, or `package.json`.
- **Zero new `src/adapters/*` imports** in any modified `src/agy/tools/*.ts` file.
- **Do not** add concurrency/stress CI hardening suites or update design docs — those belong to `PR-05`.

## 2. Architectural Requirements, Cross-PR Interfaces, & Required Skills/Tools

### Cross-PR & Internal Contracts
1. **Minimal-Core-Mutation Invariant**:
   - `git diff --name-only feat/pr-03-agy-full-tools-serial..HEAD -- src/core src/tools src/utils src/boards src/api src/index.ts web` MUST be empty (`0` files).
2. **Unified `diagnostics.html` Routing Matrix (7 Total Views in 1 Bundle)**:
   - `widget === "backtrace"` (`pio_decode_backtrace` — already landed in `PR-02`)
   - `widget === "size"` (`pio_size_report` — already landed in `PR-02`)
   - `widget === "partition"` (`pio_partition_table`, `pio_partition_compare`)
   - `widget === "pin-audit"` (`pio_pin_audit`)
   - `widget === "telemetry"` (`pio_telemetry_profile`)
   - `widget === "pipeline"` (`pio_build`, `pio_flash`, `pio_test`)
   - `widget === "devices"` (`pio_devices`)
   - Defensive payload parsing: every view normalizes partial/legacy/background-pending `structuredContent` safely without throwing on optional/missing fields (`agentBuildDiagnose`, `buildProject`, `uploadFirmwareCore`, `agentFlashMonitorVerify`, `executeOtaUpload`, `runTests`).
3. **Security, CSP & Bundle Ceilings (`B1`, `B5`, `R1`)**:
   - **Zero `dangerouslySetInnerHTML`**, **zero `eval(` / `new Function(`**, **zero `http(s)://` URLs** in `apps/src/diagnostics/**` and compiled `apps/dist/diagnostics.html`.
   - `diagnostics.html` MUST remain `< 950,000` bytes raw and `< 200 KiB` gzip (also verify `apps/scripts/build-apps.mjs` succeeds cleanly).
   - `tests/agy/*.test.ts` stays **strictly Node-only**; all React/SVG/DOM tests live in `apps/src/__tests__/`.
   - Capability gating: `openWorkspaceFile` (`toggle-aux-pane`), `attachModelContext` (`updateModelContext`), and `sendChatMessage` (`sendMessage`) gracefully hide/fallback when `isGlobalSurface` or capability flags are absent.
4. **Governance Rules (`B2` & `B3`)**:
   - ZERO `{a,b}` brace globs anywhere in `WORKORDER.md` `allowed_files` or `PROJECT.md`. WO directories MUST match `^wo\d+[a-z]?-[a-z0-9-]+$`.
   - Tier 2 PA MUST commit `PROJECT.md` + `wo*/WORKORDER.md` (and any `.memory/` / `GEMINI.md` updates) BEFORE spawning each `pa-tier3-engineer` worker (`B3`).

### Required Skills & Verification Floor
- **Required Skills (`PR-04`)**: `mcp-app-development`, `embedded-systems`, `house-style-docs`.
- **Verification Floor**:
  - `npm run agy:build`
  - `npx tsc --noEmit`
  - `npx eslint "src/agy/**/*.ts"`
  - `npm run agy:test`
  - `npx vitest run tests --exclude tests/mcp.test.ts --exclude tests/mcp-agent-smoke.test.ts --exclude tests/port-claim-concurrency.test.ts --exclude tests/cli-entrypoint.test.ts --exclude tests/codex-plugin-skills.test.ts`

## 3. Implementation Plan & Work Order Breakdown

### Goal Description
Deliver `PR-04` (`feat/pr-04-agy-inline-diagnostics`) stacked cleanly on `feat/pr-03-agy-full-tools-serial`, completing all **5 remaining inline diagnostic views** (`partition`, `pin-audit`, `telemetry`, `pipeline`, `devices`) inside the consolidated `ui://pio-agy/diagnostics/v1.html` bundle (`7` total views alongside `backtrace` and `size`), wiring `_meta.ui.resourceUri = UI_URIS.diagnostics` and `structuredContent.widget` discriminators onto `pio_build`, `pio_test`, `pio_flash`, and `pio_devices`, and keeping `apps/dist/diagnostics.html` strictly `< 950,000` bytes raw and `< 200 KiB` gzip.

### User Review Required
> [!IMPORTANT]
> - **Scoped Diagnostic Styles Only**: All new diagnostic styles live in [diagnostics.css](apps/src/diagnostics/diagnostics.css) imported from [main.tsx](apps/src/diagnostics/main.tsx). `apps/src/shared/**` remains untouched (`0` edits outside `PR-04.allowed_modules`).
> - **CSP & SVG Hygiene**: `apps/scripts/build-apps.mjs` scans all `.ts`/`.tsx`/`.css` files under `apps/src/` and fails on any `http(s)://` URL, `dangerouslySetInnerHTML`, or `eval(`/`new Function(`. Inline `<svg>` elements MUST omit `xmlns="http://www.w3.org/2000/svg"`.
> - **Client-Side Telemetry Sliders & Passive PPK2**: Interactive sleep-threshold (mA) and battery-capacity (mAh) sliders in [TelemetryView.tsx](apps/src/diagnostics/TelemetryView.tsx) compute live projected battery runtime client-side with zero server round-trips, while `pio_telemetry_profile` (`ppk2`) remains strictly passive `ampere` mode.

### Proposed Changes & Work Order Breakdown

| WO ID | Slug | Complexity | Scope Summary | Required Skills |
| :--- | :--- | :--- | :--- | :--- |
| `WO-04.1` | `wo1-partition-pinaudit-views` | `standard` | `[NEW]` [diagnostics.css](apps/src/diagnostics/diagnostics.css), [PartitionView.tsx](apps/src/diagnostics/PartitionView.tsx), [PinAuditView.tsx](apps/src/diagnostics/PinAuditView.tsx); `[MODIFY]` [main.tsx](apps/src/diagnostics/main.tsx), [types.ts](apps/src/diagnostics/types.ts), [DiagnosticsApp.tsx](apps/src/diagnostics/DiagnosticsApp.tsx), [diagnostics.test.tsx](apps/src/__tests__/diagnostics.test.tsx): proportional flash partition SVG bar, expected-vs-device compare diffs, `PartitionIssue` file jumps & chat fix, ESP32 GPIO safety matrix & *"Swap to Safe GPIO"* | `mcp-app-development`, `embedded-systems`, `house-style-docs` |
| `WO-04.2` | `wo2-telemetry-view` | `architect` | `[NEW]` [TelemetryView.tsx](apps/src/diagnostics/TelemetryView.tsx); `[MODIFY]` [types.ts](apps/src/diagnostics/types.ts), [DiagnosticsApp.tsx](apps/src/diagnostics/DiagnosticsApp.tsx), [diagnostics.css](apps/src/diagnostics/diagnostics.css), [diagnostics.test.tsx](apps/src/__tests__/diagnostics.test.tsx): compact `<= 420px` host-themed SVG power waveform + client-side sleep-threshold/battery-capacity sliders (zero RPCs), plus `free_heap` / `largest_free_block` SVG sparklines, fragmentation & per-task stack bars (`bytes`/`words` unit clarity) | `mcp-app-development`, `embedded-systems`, `house-style-docs` |
| `WO-04.3` | `wo3-pipeline-devices-views` | `standard` | `[NEW]` [PipelineView.tsx](apps/src/diagnostics/PipelineView.tsx), [DevicesView.tsx](apps/src/diagnostics/DevicesView.tsx); `[MODIFY]` [types.ts](apps/src/diagnostics/types.ts), [DiagnosticsApp.tsx](apps/src/diagnostics/DiagnosticsApp.tsx), [diagnostics.css](apps/src/diagnostics/diagnostics.css), [diagnostics.test.tsx](apps/src/__tests__/diagnostics.test.tsx): 4-stage Build/Flash/HIL/Test stepper (`cacheHit`, RAM/Flash bars, clickable compiler errors, HIL assertions, unit test suites) and Connected Devices VID/PID cards, spooler/lock custody, macOS `/dev/cu.*` drift & `portDiagnosis`, `targetResolution`, capability-gated *"Bind Target to Chat"* / *"Investigate Port"* | `mcp-app-development`, `embedded-systems`, `house-style-docs` |
| `WO-04.4` | `wo4-bind-inline-uris` | `mechanical` | Initial `WO-04.4` spec pass (no-op code diff superseded by `WO-04.5`) | `mcp-app-development`, `embedded-systems`, `house-style-docs` |
| `WO-04.5` | `wo5-bind-inline-uris-exec` | `standard` | `[MODIFY]` [build.ts](src/agy/tools/build.ts) (`pio_build`, `pio_test` -> `UI_URIS.diagnostics`, `widget: "pipeline"`), [flash.ts](src/agy/tools/flash.ts) (`pio_flash` -> `UI_URIS.diagnostics`, `widget: "pipeline"`), [devices.ts](src/agy/tools/devices.ts) (`pio_devices` -> `UI_URIS.diagnostics`, `widget: "devices"`), [diagnostics.ts](src/agy/tools/diagnostics.ts) (consistency audit); `[MODIFY]` [mvp-tools.test.ts](tests/agy/mvp-tools.test.ts), [pr03-project-build-tools.test.ts](tests/agy/pr03-project-build-tools.test.ts), [server-protocol.test.ts](tests/agy/server-protocol.test.ts), [ui-bundles.test.ts](tests/agy/ui-bundles.test.ts) (strictly Node-only 10-tool URI/widget + bundle ceiling gate) | `mcp-app-development`, `embedded-systems`, `house-style-docs` |

### Resource Impact Assessment
- **Memory & Bundle Budgets**: All 5 new views compile into the existing single-file `apps/dist/diagnostics.html` using pure React inline SVGs (zero third-party charting dependencies), keeping raw HTML `< 950,000` bytes and gzip `< 200 KiB`. Tool `structuredContent` envelopes stay strictly `< 512 KB` via `buildAgyToolResult`.
- **Power & Hardware Custody**: Client-side telemetry sliders compute projected battery life locally with zero RPC traffic or hardware re-acquisition; PPK2 power telemetry stays strictly passive `ampere` mode; `pio_partition_table` stays offline (`readDevice: false`); `pio_devices` remains `readOnlyHint: true`.
- **Security & CSP**: Strict `default-src 'none'` CSP; zero `dangerouslySetInnerHTML`, zero `eval(`/`new Function(`, zero external `http(s)://` URLs; all untrusted serial/build snippets render through `SafeAnsiLog` or React text nodes; host actions gate on `canSendMessage` / `canUpdateModelContext`.

### Verification Plan
1. Execute `WO-04.1` -> `WO-04.2` -> `WO-04.3` -> `WO-04.4` sequentially on stacked branches (`pr-04-agy-inline-diagnostics/wo1-partition-pinaudit-views` .. `wo4-bind-inline-uris`), running `npm run agy:build && npx tsc --noEmit && npx eslint "src/agy/**/*.ts" && npm run agy:test` via `~/.local/bin/pa wo verify <WO-ID>` after each WO.
2. Fast-forward `feat/pr-04-agy-inline-diagnostics`, execute full `charter.verification_floor` (including legacy Vitest suite and empty `src/core`..`web` diff check), and complete Cold-Firewall Audit (`Step 6A`) before `pa pr graduate PR-04` (`Step 6B`).

## 4. Outcome & Session Log

<!-- pa:graduation-summary start -->
### Graduation Summary (`PR-04` / `pr-04-agy-inline-diagnostics` — `GRADUATED`)

- **Completed Date:** 2026-11-26
- **Graduation Mode:** `external`
- **Latest Audit:** Round 1 — `APPROVED` (`73ddc249ac13`)

| WO-ID | Status | Attempts | Commit SHA |
|---|---|---|---|
| WO-04.1 | COMPLETED | 1 | `51684f67cece` |
| WO-04.2 | COMPLETED | 1 | `5021a9e67383` |
| WO-04.3 | COMPLETED | 1 | `83d304a28091` |
| WO-04.4 | COMPLETED | 1 | `eaa00898ed3b` |
| WO-04.5 | COMPLETED | 1 | `ab9d17ea7b77` |
<!-- pa:graduation-summary end -->

### Session Log (`memory_mode: external`)

| Work Order | Outcome | Verified Commit | Receipt | Notes |
| :--- | :--- | :--- | :--- | :--- |
| `WO-04.1` | COMPLETED | `5021a9e6` | `rcpt_9251eabc7a68` | `PartitionView.tsx`, `PinAuditView.tsx`, scoped `diagnostics.css`, `DiagnosticsApp.tsx` routing (`partition`, `pin-audit`), React tests |
| `WO-04.2` | COMPLETED | `83d304a2` | `rcpt_97805297fdd5` | `TelemetryView.tsx` (`power` PPK2 passive `ampere`/serial/lines + client-side sliders; `memory` heap sparklines, fragmentation & stack bars) |
| `WO-04.3` | COMPLETED | `71a59307` | `rcpt_0d111e633742` | `PipelineView.tsx` (4-stage Build/Flash/HIL/Test stepper) & `DevicesView.tsx` (VID/PID, spoolers/locks, macOS `/dev/cu.*` drift & `portDiagnosis`) |
| `WO-04.4` | COMPLETED | `a087906d` | `rcpt_63e45a080c2a` | Initial `WO-04.4` pass recorded no `src/`/`tests/` edits on disk; superseded by `WO-04.5` |
| `WO-04.5` | COMPLETED | `170ecece` | `rcpt_92002d03f321` | `registerAppTool` + `UI_URIS.diagnostics` & `widget` (`"pipeline"`/`"devices"`) on `pio_build`, `pio_test`, `pio_flash`, `pio_devices`; 10-tool Node protocol + bundle gates |
| Audit R1 | APPROVED | `73ddc249` -> `b9f462ae` | — | Cold-Firewall Audit Round 1 (`0` blocking, `1` non-blocking: `pio_test` explicit `operation: "test"` / `runTestsWithReport` hint deferred to `PR-05`) |
| Graduation | GRADUATED | `1bb9d0ed` | — | `pa pr graduate PR-04` (`tests/agy`: 9 files / 56 passed; `apps`: 5 files / 51 passed; legacy `vitest`: 258 files / 2126 passed, 3 skipped; PR-04 `src/core`..`web` diff: `0` files) |

### Landed Artifacts & PR-05 Handoff Interfaces
- **Bundles (`apps/dist/`)**:
  - `cockpit.html`: `672,866 B` (`657.1 KiB`) raw / `169.9 KiB` Vite gzip (`172,215 B` / `168.2 KiB` gzip-9; ceiling `< 1.2 MB` / `< 220 KiB`)
  - `diagnostics.html`: `751,658 B` (`734.0 KiB`) raw / `185.7 KiB` Vite gzip (`188,199 B` / `183.8 KiB` gzip-9; ceiling `< 950,000 B` / `< 200 KiB`)
  - `serial.html`: `664,066 B` (`648.5 KiB`) raw / `169.3 KiB` Vite gzip (`171,642 B` / `167.6 KiB` gzip-9; ceiling `< 950,000 B` / `< 190 KiB`)
- **Unified `diagnostics.html` 7-View Routing Surface (10 Model Tools -> `UI_URIS.diagnostics`)**:
  - `"backtrace"` (`pio_decode_backtrace`), `"size"` (`pio_size_report`), `"partition"` (`pio_partition_table`, `pio_partition_compare`), `"pin-audit"` (`pio_pin_audit`), `"telemetry"` (`pio_telemetry_profile`), `"pipeline"` (`pio_build`, `pio_test`, `pio_flash`), `"devices"` (`pio_devices`).
- **PR-05 Carryover (`NON-BLOCKING-1` from `AUDIT-round-1.md`)**:
  - `pio_test` (`src/agy/tools/build.ts`) currently spreads `runTests()` output without `operation: "test"` or `testReport`, so `inferPipelineOperation()` (`apps/src/diagnostics/types.ts`) falls back to `"build"` when `testReport`/`testReportError`/`diagnostic` are absent; emit `operation: "test"` (or wire `runTestsWithReport()`) and add explicit `operation` recognition in `PR-05`.
