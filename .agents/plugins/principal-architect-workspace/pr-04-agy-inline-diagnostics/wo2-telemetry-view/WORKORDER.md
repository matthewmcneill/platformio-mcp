---
schema_version: 1
wo_id: WO-04.2
pr_id: PR-04
title: Power (PPK2/serial) and Heap/Stack Telemetry SVG views with interactive client
  sliders
complexity: architect
status: COMPLETED
allowed_files:
- apps/src/diagnostics/TelemetryView.tsx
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
spec_hash: f79049c441238c3e1a6a27b5daa42d1a86d47051580f6d9f3bc00e4e5ebc3d6c
completion:
  status: COMPLETED
  attempt_num: 1
  receipt_id: rcpt_97805297fdd5
  commit_sha: 5021a9e67383aebe2a203da4bfcecd397ed0fc6a
  files_modified:
  - apps/src/__tests__/diagnostics.test.tsx
  - apps/src/diagnostics/DiagnosticsApp.tsx
  - apps/src/diagnostics/TelemetryView.tsx
  - apps/src/diagnostics/diagnostics.css
  - apps/src/diagnostics/types.ts
  verification_summary: 'npm run agy:build && npx tsc --noEmit && npx eslint "src/agy/**/*.ts"
    && npm run agy:test: Duration  1.18s (transform 641ms, setup 0ms, import 1.31s,
    tests 1.48s, environment 1.24s)'
  out_of_scope_findings: []
  escalation_request: null
  decisions_made: []
  dead_ends: []
---

# WO-04.2 — Power & Heap/Stack Telemetry Inline Diagnostic View (`telemetry`)

## 1. Objective & Scope
Implement `apps/src/diagnostics/TelemetryView.tsx` (`widget === "telemetry"`), defensive telemetry payload normalizers in `apps/src/diagnostics/types.ts`, compact host-themed SVG visualization styles in `apps/src/diagnostics/diagnostics.css`, router wiring in `apps/src/diagnostics/DiagnosticsApp.tsx`, and thorough React/jsdom tests in `apps/src/__tests__/diagnostics.test.tsx`.

## 2. Technical Specification

### 2.1 Required Skills & Strict Guardrails
- Read `/Users/mcneillm/.gemini/antigravity/builtin/skills/mcp-app-development/SKILL.md`, `/Users/mcneillm/Documents/Projects/platformio-mcp/.agents/skills/embedded-systems/SKILL.md`, and `/Users/mcneillm/Documents/Projects/platformio-mcp/.agents/skills/house-style-docs/SKILL.md` before coding.
- **Zero edits to `apps/src/shared/**`**. Keep styles inside `apps/src/diagnostics/diagnostics.css`.
- **CSP & SVG Safety**: Zero `dangerouslySetInnerHTML`, zero `eval(` / `new Function(`, zero `http(s)://` literals anywhere in non-comment source code (so inline `<svg>` elements MUST omit `xmlns="http://www.w3.org/2000/svg"`).
- **Compact Inline Height**: All inline SVG charts MUST stay compact (`<= 420 px` tall, e.g., `160–220 px` SVG height) so the full inline widget renders cleanly within Antigravity's inline iframe auto-resize ceiling (`800 px`).
- **Zero Server Round-Trips on Sliders**: Interactive sleep-threshold and battery-capacity sliders MUST recalculate metrics and chart overlays purely client-side without calling `callServerTool`.

### 2.2 Defensive Normalizer (`parseTelemetryWidgetPayload` in `types.ts`)
Must handle ALL `pio_telemetry_profile` payload variants without throwing on partial/null/legacy shapes:
1. **`mode === "power"`**:
   - Note the two server shapes:
     - `source === "lines" | "serial" | "session"`: statistics live under `payload.analysis` (`average_ma`, `min_ma`, `max_ma`, `p95_ma`, `sample_count`, `duration_s`, `voltage_mv`, `charge_uah`, `energy_mwh`, `threshold_ma`, `threshold_source`, `sleep_fraction`, `sleep_avg_ma`, `active_avg_ma`, `timeline: Array<{ t_s, avg_ma }>`, `battery_1000mah_hours`, `provenance`, `battery_estimate_basis`). When 0 readings were captured, `analysis` may be `null` and `ok === false` (`unparsedLines`, `lineCount`).
     - `source === "ppk2"` (`ppk2Mode === "ampere"`, passive ampere mode only): `projectPpk2PowerReport` spreads all `analyzePowerObservations` metrics directly at top level alongside `source: "ppk2"`, `mode: "power"`, `ppk2Mode: "ampere"`, `port`, `dutPort`, `seconds`, `sample_count`, `raw_sample_count`, `collection_complete`, `output_off_written`, `current_limit_ma`, `voltage_mv`, `provenance: "external_meter"`.
   - Normalize from `asRecord(rec.analysis) ?? rec` so both nested and flat payloads populate a single strongly typed `PowerTelemetryPayload`.
2. **`mode === "memory"` (`source: "lines" | "session" | "serial"`)**:
   - Normalize `{ recognized, formats[], sampleCount, metrics: Record<string, MemoryMetricStats>, stacks: MemoryTaskStack[], fragmentation: MemoryFragmentation | null, samples: MemoryTelemetrySample[], samplesTruncated, unknownUnitSamples, lineCount, summary, projectDir, sessionId, port, durationSeconds, collectionComplete }`.
   - Each `MemoryMetricStats` captures `{ metric, unit, samples, first, last, min, max, fittedChange, bytesPerSample, bytesPerSecond, verdict, leakSuspected }`.
   - Each `MemoryTaskStack` captures `{ task, samples, knownByteSamples, unknownUnitSamples, stackFreeBytes, warning, lastBytes }`.
   - Note: `TelemetrySample` includes `{ line, metric, value, unit, task?, elapsedSeconds? }` so `free_heap` and `largest_free_block` sparklines can be plotted chronologically from `samples`, falling back cleanly when `samples` has 0 or 1 points or when only summary `metrics` exist.

### 2.3 `TelemetryView.tsx` Features
1. **Power Mode (`mode === "power"`)**:
   - Header badges: source (`ppk2` with passive `"ampere (passive)"` safety badge, `serial`, `session`, `lines`), `ok` / incomplete status, `provenance`, port/dutPort, sample count & duration.
   - **SVG Current Waveform / Bucket Chart** (`<svg viewBox="0 0 600 180">`, height `<= 420 px`):
     - Plots `timeline` buckets (`t_s` vs `avg_ma`, handling `avg_ma: null` gaps and constant min==max series cleanly with zero `NaN`).
     - Renders an interactive horizontal dashed **Sleep Threshold** line corresponding to the live `sleepThresholdMa` slider state.
     - Graceful empty-state card when `analysis === null` or `timeline.length === 0` (e.g., `unparsedLines` / `summary`).
   - **Stats Grid**: Min, Avg, Max, P95, Sleep Avg, Active Avg (mA), Voltage (mV), Charge (`uAh`), Energy (`mWh`).
   - **Interactive Client-Side Sliders (ZERO server round-trips)**:
     - **Sleep Threshold (mA)** slider (`<input type="range" ... />` initialized from `threshold_ma` or midpoint of `min_ma..max_ma`): updates the SVG threshold overlay, recomputes client-side sleep bucket fraction & estimated average current from `timeline` buckets when available (or shows threshold comparison against `min`/`avg`/`max` when `timeline` is empty).
     - **Battery Capacity (mAh)** slider (`<input type="range" min={100} max={10000} step={50} ... />`, default `1000` mAh): computes live projected battery runtime (`batteryCapacityMah / effectiveAvgMa`, formatted in `h` / `days`) labeled clearly as an ideal sample-mean estimate excluding converter/self-discharge losses.
2. **Memory Mode (`mode === "memory"`)**:
   - Header badges: source, `recognized` status, `formats`, `sampleCount`, `lineCount`, `unknownUnitSamples` warning badge if `> 0`.
   - **`free_heap` & `largest_free_block` SVG Sparklines** (`<= 420 px` tall, compact SVG `viewBox="0 0 280 88"` per sparkline):
     - Plots chronological byte values from `samples` (`metric === "free_heap"` and `metric === "largest_free_block"`, plus any other numeric byte metrics from `metrics` if those two are absent), showing `first`, `last`, `min`, `max`, `verdict`, and `leakSuspected` badge.
   - **Heap Fragmentation Indicator**:
     - Shows `fragmentation.available`, ratio percentage (`(ratio * 100).toFixed(1)%`), `freeHeap` / `largestFreeBlock` formatted via `formatByteCount`, and `fragmented` warning vs healthy badge (or `reason` when unavailable).
   - **Per-Task Stack High-Water Mark Horizontal Bars**:
     - Renders each task row from `stacks[]` with proportional horizontal fill bar, warning badge (`stack.warning === true`), `stackFreeBytes` / `lastBytes` formatted in bytes, and explicit unit clarity warning when `unknownUnitSamples > 0` or `knownByteSamples === 0` (`"Unknown unit (bytes vs words)"` so words are never misread as bytes).
3. **Capability-Gated Host Actions**:
   - *"Attach Telemetry Summary"* (`canUpdateModelContext(app)` -> `attachModelContext(app, ...)`).
   - *"Analyze Telemetry"* (`canSendMessage(app)` -> `sendChatMessage(app, ...)`).
   - Hidden cleanly when capabilities are absent (`isGlobalSurface`).

### 2.4 Wiring & Tests
- Update `apps/src/diagnostics/DiagnosticsApp.tsx` to route `widget === "telemetry"` -> `<TelemetryView />`.
- Add React/jsdom tests in `apps/src/__tests__/diagnostics.test.tsx`:
  - Power mode (`ppk2` passive `ampere` payload + `serial`/`lines` nested `analysis` payload + `analysis: null` empty-readings edge case).
  - Verify changing sleep-threshold (mA) and battery-capacity (mAh) sliders updates projected runtime & SVG threshold state live with **zero `tools/call` requests** (`host.toolCalls` remains empty).
  - Memory mode (`free_heap` & `largest_free_block` SVG sparklines, fragmentation badge, per-task stack bars including `unknownUnitSamples` unit-clarity indicator).
  - Verify capability-gated `attachModelContext` and `sendChatMessage` actions work when advertised and hide when absent.

## 3. Verification & Acceptance
- Run `npm run agy:build && npx tsc --noEmit && npx eslint "src/agy/**/*.ts" && npm run agy:test`.
- Confirm `apps/dist/diagnostics.html` remains `< 950,000` bytes raw and `< 200 KiB` gzip.
- Run `~/.local/bin/pa wo verify WO-04.2`.

## Completion Report
_No completion report recorded._
