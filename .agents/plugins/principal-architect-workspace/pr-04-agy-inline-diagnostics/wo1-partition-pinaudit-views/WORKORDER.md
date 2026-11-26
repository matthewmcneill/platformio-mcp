---
schema_version: 1
wo_id: WO-04.1
pr_id: PR-04
title: Inline Partition Map/Diff and ESP32 GPIO Pin Safety Matrix views
complexity: standard
status: COMPLETED
allowed_files:
- apps/src/diagnostics/PartitionView.tsx
- apps/src/diagnostics/PinAuditView.tsx
- apps/src/diagnostics/DiagnosticsApp.tsx
- apps/src/diagnostics/types.ts
- apps/src/diagnostics/diagnostics.css
- apps/src/diagnostics/main.tsx
- apps/src/__tests__/diagnostics.test.tsx
forbidden_files:
- src/**
- apps/src/shared/**
- apps/src/cockpit/**
- apps/src/serial/**
- apps/scripts/**
- apps/package.json
- apps/vite.config.ts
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
spec_hash: 3ca51d8d3dcc72b5f086584569e9abb3894ca55721f5a7eaa5866aeec82ab601
completion:
  status: COMPLETED
  attempt_num: 1
  receipt_id: rcpt_9251eabc7a68
  commit_sha: 51684f67cece57ef9d98a4c92015a0f0288ad92f
  files_modified:
  - apps/src/__tests__/diagnostics.test.tsx
  - apps/src/diagnostics/DiagnosticsApp.tsx
  - apps/src/diagnostics/PartitionView.tsx
  - apps/src/diagnostics/PinAuditView.tsx
  - apps/src/diagnostics/diagnostics.css
  - apps/src/diagnostics/main.tsx
  - apps/src/diagnostics/types.ts
  verification_summary: 'npm run agy:build && npx tsc --noEmit && npx eslint "src/agy/**/*.ts"
    && npm run agy:test: Duration  1.35s (transform 719ms, setup 0ms, import 1.50s,
    tests 1.44s, environment 1.72s)'
  out_of_scope_findings: []
  escalation_request: null
  decisions_made: []
  dead_ends: []
---

# WO-04.1 — Partition Map/Diff & GPIO Pin Safety Views (`partition`, `pin-audit`)

## 1. Objective & Scope
Implement `PartitionView.tsx` (`widget === "partition"`) and `PinAuditView.tsx` (`widget === "pin-audit"`) inside `apps/src/diagnostics/`, establish scoped CSS styling in `apps/src/diagnostics/diagnostics.css` (without touching `apps/src/shared/`), wire both views into `DiagnosticsApp.tsx`, and add comprehensive React/jsdom tests in `apps/src/__tests__/diagnostics.test.tsx` while keeping `apps/dist/diagnostics.html` strictly `< 950,000` bytes raw and `< 200 KiB` gzip.

## 2. Technical Specification

### 2.1 Required Skills & Strict Guardrails
- Read `/Users/mcneillm/.gemini/antigravity/builtin/skills/mcp-app-development/SKILL.md`, `/Users/mcneillm/Documents/Projects/platformio-mcp/.agents/skills/embedded-systems/SKILL.md`, and `/Users/mcneillm/Documents/Projects/platformio-mcp/.agents/skills/house-style-docs/SKILL.md` before coding.
- **Zero edits to `apps/src/shared/**`**: place all new diagnostic styles in `apps/src/diagnostics/diagnostics.css` and import `"./diagnostics.css"` in `apps/src/diagnostics/main.tsx` (after `"../shared/styles.css"`).
- **Strict CSP/XSS Hygiene (`apps/scripts/build-apps.mjs`)**:
  - **ZERO `dangerouslySetInnerHTML`**, **ZERO `eval(` / `new Function(`**, **ZERO `http://` or `https://` strings anywhere in non-comment source code**.
  - Inline `<svg>` elements MUST **NOT** include `xmlns="http://www.w3.org/2000/svg"` (React HTML5 SVG works without `xmlns`, and `build-apps.mjs` rejects any `http://` literal in `.tsx`/`.css`!).
- **Defensive Normalization**: All parsers in `apps/src/diagnostics/types.ts` must accept partial, legacy, empty, or malformed `structuredContent` shapes without throwing.

### 2.2 `PartitionView.tsx` (`widget === "partition"`)
Handles `pio_partition_table` (`mode: "offline"`) and `pio_partition_compare` (`mode: "compare"`, `port`) payloads produced by `executePartitionTable`:
1. **Payload Normalizer (`parsePartitionWidgetPayload` in `types.ts`)**:
   - Normalizes `mode` (`"offline"` vs `"compare"`, defaulting to `"compare"` if `device` present else `"offline"`), `ok`, `summary`, `projectDir`, `environment`, `board`, `mcu`, `port`, `table_offset`, `table_end`, `flash_size`, `firmware_size`, `table_source`, `comparison_source`, `error_count`, `warning_count`.
   - Normalizes `partitions[]` (`name`, `type`, `subtype`, `offset`, `size`, `flags[]`, `offset_hex`, `size_hex`, `end_hex`), `application_fit[]` (`name`, `size`, `firmware_size`, `fits`, `used_percent`), `issues[]` (`severity`, `code`, `message`, `fix`), `artifacts` (`table`, `firmware`, `observed_table` with `{ path, size, sha256 }`), `comparison[]` (offline diff rows), and `device` (`port`, `erased`, `partitions[]`, `diff[]` with `kind`: `"missing_on_device" | "changed" | "extra_on_device"`, `fields[]`, `expected`, `device`, `log_path`, `sha256`, `offset`).
2. **Proportional Flash Partition SVG Map**:
   - Compact host-themed `<svg viewBox="0 0 640 72">` (height <= 120px) rendering proportional partition rectangles over `flash_size ?? table_end ?? maxEnd` with partition labels, `offset_hex`–`end_hex` axis ticks, `<title>` hover details, and a clean empty fallback when `partitions` is empty.
3. **Structured Partition Table & Application Fit**:
   - Table displaying `name`, `type`, `subtype`, `offset_hex` (or hex of `offset`), `size` (`formatByteCount`), and `flags` badges (`encrypted`, `readonly`).
   - Application fit cards/bars when `application_fit.length > 0` (`fits` badge + `used_percent`).
4. **Expected-vs-Device Compare Diffs (`mode === "compare"` or `device !== null`)**:
   - Displays device port, `sha256` prefix, and an alert banner if `device.erased` is `true`.
   - Highlights `device.diff` rows (and offline `comparison` rows if present) by kind (`missing_on_device`, `changed` with changed field chips and expected vs device offset/size/flags, `extra_on_device`), or shows an in-sync badge when `diff.length === 0 && !device.erased`.
5. **Remediation & Capability-Gated Actions**:
   - Lists `issues[]` with severity badge, `code`, `message`, and `fix` text.
   - Clickable artifact file links (`artifacts.table.path`, `artifacts.observed_table.path`, `artifacts.firmware.path`, `device.log_path`) calling `openWorkspaceFile(app, targetPath)` with copyable path fallback banner when `openWorkspaceFile` returns `false`.
   - Capability-gated *"Ask Agent to Fix Partition"* button (`canSendMessage(app)`) invoking `sendChatMessage(app, prompt, "current")` summarizing partition errors/diffs; hidden when `!canSendMessage(app)` (`isGlobalSurface`).

### 2.3 `PinAuditView.tsx` (`widget === "pin-audit"`)
Handles `pio_pin_audit` (`projectDir`, `environment`, `boardId`, `findings`, `findingCount`, `boardReport`, `esp32Profile`):
1. **Payload Normalizer (`parsePinAuditWidgetPayload` in `types.ts`)**:
   - Normalizes `projectDir`, `environment`, `boardId`, `findingCount`, `findings[]` (`pin`, `severity`, `reason`, `recommendation`, `saferAlternatives[]`, optional `file?: string | null`, `line?: number | null`), `boardReport` (`boardId`, `platform`, `mcu`, `frameworks[]`, `flashBytes`, `ramBytes`, `dangerousPins[]`, `inputOnlyPins[]`, `flashSpiPins[]`, `recommendedMonitorBaudRate`), and `esp32Profile` (`key`, `title`, `defaultMonitorBaudRate`, `pinProfile: { dangerousPins, inputOnlyPins, flashSpiPins, saferAlternatives }`).
2. **Color-Coded ESP32 GPIO Safety Matrix**:
   - Combines pin risk sets from `boardReport` / `esp32Profile.pinProfile` and `findings` (`dangerousPins` strapping/boot, `flashSpiPins` flash/SPI reserved, `inputOnlyPins` input-only, `saferAlternatives` safe general-purpose GPIOs, and audited flagged pins).
   - Renders grouped or matrix GPIO badges/cells with accessible legend and tooltips so users immediately see which GPIOs are safe vs strapping vs flash SPI vs input-only vs flagged.
3. **Findings List, File Jumps & Capability-Gated Actions**:
   - Displays each finding with `GPIO<pin>` badge, `severity` (`high`/`medium`/`low`/`info`), `reason`, `recommendation`, and `saferAlternatives` chips.
   - Clickable finding `file:line` link via `openWorkspaceFile` (resolving relative paths against `projectDir` when `isAbsoluteFilePath` isn't already satisfied) with copyable path fallback when `openWorkspaceFile` returns `false`.
   - Capability-gated *"Swap to Safe GPIO"* button (`canSendMessage(app)`) sending a targeted remediation prompt via `sendChatMessage(app, ...)` for the flagged pin(s) and safer alternatives; hidden when `!canSendMessage(app)`.

### 2.4 Router Wiring & React Tests
- Update `apps/src/diagnostics/DiagnosticsApp.tsx`: route `widget === "partition"` -> `<PartitionView />` and `widget === "pin-audit"` -> `<PinAuditView />`.
- Update `apps/src/__tests__/diagnostics.test.tsx`:
  - Update the unknown-widget test to pass a genuine future widget name (e.g. `"future-widget"`) instead of `"partition"`.
  - Add unit/integration tests covering `PartitionView` (offline SVG + table + `application_fit` + `PartitionIssue` + file jump + copy fallback + compare mode diffs + erased device + capability-gated *"Ask Agent to Fix Partition"*) and `PinAuditView` (`boardReport` vs `esp32Profile` fallback, GPIO safety matrix categories, clickable finding file links + fallback, capability-gated *"Swap to Safe GPIO"* hidden on global surface).

## 3. Verification & Acceptance
- Run `npm run agy:build && npx tsc --noEmit && npx eslint "src/agy/**/*.ts" && npm run agy:test` cleanly.
- Confirm `apps/dist/diagnostics.html` stays strictly `< 950,000` bytes raw and `< 200 KiB` gzip.
- Run `~/.local/bin/pa wo verify WO-04.1`.

## Completion Report
_No completion report recorded._
