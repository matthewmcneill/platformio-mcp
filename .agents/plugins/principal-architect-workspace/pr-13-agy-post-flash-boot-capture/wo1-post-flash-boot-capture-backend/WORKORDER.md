---
schema_version: 1
wo_id: WO-13.1
pr_id: PR-13
title: Implement AgySerialService post-flash boot capture, 4-tier bootCaptureSeconds
  precedence, and pio_flash schema/text enrichment
complexity: architect
status: COMPLETED
allowed_files:
- src/agy/state/prefs-store.ts
- src/agy/tools/flash.ts
- src/agy/tools/app-only.ts
- src/agy/index.ts
- tests/agy/mvp-tools.test.ts
- tests/agy/app-only-mvp.test.ts
- tests/agy/server-core.test.ts
forbidden_files:
- apps/**
- src/core/**
- src/tools/**
- src/utils/**
- src/boards/**
- src/api/**
- src/index.ts
- web/**
- plugins/**
- docs/**
- package.json
- vitest.config.ts
required_skills:
- house-style-docs
- mcp-app-development
verification_command: npm run agy:build && npx tsc --noEmit && npx eslint "src/agy/state/prefs-store.ts"
  "src/agy/tools/flash.ts" "src/agy/tools/app-only.ts" "src/agy/index.ts" && npx vitest
  run tests/agy
max_attempts: 5
max_structural_failures: 2
spec_hash: f4b76f44a84af16b9d864ce7d4b25c80a5c466d10372338587bc967b29afd2d4
completion:
  status: COMPLETED
  attempt_num: 3
  receipt_id: rcpt_fadef705c090
  commit_sha: 8b687687bdfb055d69efbe9b13b988506d9d3ae3
  files_modified:
  - src/agy/index.ts
  - src/agy/state/prefs-store.ts
  - src/agy/tools/app-only.ts
  - src/agy/tools/flash.ts
  - tests/agy/app-only-mvp.test.ts
  - tests/agy/mvp-tools.test.ts
  - tests/agy/server-core.test.ts
  verification_summary: 'npm run agy:build && npx tsc --noEmit && npx eslint "src/agy/state/prefs-store.ts"
    "src/agy/tools/flash.ts" "src/agy/tools/app-only.ts" "src/agy/index.ts" && npx
    vitest run tests/agy: Duration  5.51s (transform 694ms, setup 49ms, import 2.01s,
    tests 2.83s, environment 0ms)'
  out_of_scope_findings: []
  escalation_request: null
  decisions_made: []
  dead_ends: []
---

# WO-13.1 — Unified `AgySerialService` Post-Flash Boot Capture & `pio_flash` Backend

## 1. Objective & Scope
Replace `pio_flash`'s legacy disconnected `startMonitor()` daemon handoff with unified in-process `AgySerialService` post-flash boot capture, add 4-tier `bootCaptureSeconds` default precedence (call param -> `startMonitorAfter === false` -> `ui-prefs.json` `defaultBootCaptureSeconds` -> `PIO_AGY_BOOT_CAPTURE_SECONDS` env -> `5`s), add `monitor_speed` parsing from `platformio.ini`, add Zod `.describe(...)` annotations across `PioFlashInputSchema`, surface `monitorSnippet` & `rawMonitorLogPath` on `pio_flash({ verify })`, wire dependencies in `src/agy/index.ts`, and expand Node tests in `tests/agy/`.

## 2. Technical Specification

### 2.1 `src/agy/state/prefs-store.ts`
1. Export constants:
   - `export const DEFAULT_BOOT_CAPTURE_SECONDS = 5;`
   - `export const MAX_BOOT_CAPTURE_SECONDS = 60;`
2. Add `defaultBootCaptureSeconds?: number;` to `UiPrefs` with a concise trailing house-style comment (default post-flash boot capture window in seconds, `0..60`).
3. Add `defaultBootCaptureSeconds: z.number().min(0).max(MAX_BOOT_CAPTURE_SECONDS).optional()` to `UiPrefsSchema`.
4. Update the module header `Provides:` list per `house-style-docs`.

### 2.2 `src/agy/tools/app-only.ts`
1. Import `MAX_BOOT_CAPTURE_SECONDS` from `../state/prefs-store.js`.
2. Add `defaultBootCaptureSeconds: z.number().min(0).max(MAX_BOOT_CAPTURE_SECONDS).optional()` to `PioAppSavePrefsInputSchema`.
3. In `pio_app_save_prefs` handler, persist `if (args?.defaultBootCaptureSeconds !== undefined) { patch.defaultBootCaptureSeconds = args.defaultBootCaptureSeconds; }`.

### 2.3 `src/agy/tools/flash.ts`
1. Export `PioFlashDeps`:
   ```ts
   export interface PioFlashDeps {
     prefsStore?: PrefsStore; // Optional preferences store for global defaultBootCaptureSeconds
     serialService?: AgySerialService; // Unified single-owner serial service for post-flash boot capture
     bootPortWaitTimeoutMs?: number; // Max ms to wait for USB-CDC port enumeration (default 3000)
     portPollIntervalMs?: number; // Poll interval ms for port readiness (default 25)
     capturePollIntervalMs?: number; // Poll interval ms while reading boot lines (default 100)
     sleep?: (ms: number) => Promise<void>; // Injectable async sleep for deterministic unit tests
     portExists?: (port: string) => boolean; // Injectable /dev port readiness probe
     env?: NodeJS.ProcessEnv; // Injectable environment map for PIO_AGY_BOOT_CAPTURE_SECONDS
   }
   ```
2. Export `resolveEffectiveBootCaptureSeconds(input: { argSeconds?: number; startMonitorAfter?: boolean; prefs?: UiPrefs; env?: NodeJS.ProcessEnv }): number`:
   - Priority order:
     1. If `input.argSeconds !== undefined && Number.isFinite(input.argSeconds)`: clamp to `[0, MAX_BOOT_CAPTURE_SECONDS]`.
     2. If `input.startMonitorAfter === false`: return `0`.
     3. If `input.prefs?.defaultBootCaptureSeconds !== undefined && Number.isFinite(input.prefs.defaultBootCaptureSeconds) && input.prefs.defaultBootCaptureSeconds >= 0 && input.prefs.defaultBootCaptureSeconds <= MAX_BOOT_CAPTURE_SECONDS`: return `input.prefs.defaultBootCaptureSeconds`.
     4. Read `rawEnv = (input.env ?? process.env).PIO_AGY_BOOT_CAPTURE_SECONDS?.trim()`. If non-empty and `Number(rawEnv)` is finite and within `[0, MAX_BOOT_CAPTURE_SECONDS]`, return `Number(rawEnv)`.
     5. Return `DEFAULT_BOOT_CAPTURE_SECONDS` (`5`).
3. Export `resolveMonitorBaudRate(projectDir: string, environment?: string): number`:
   - Safely read `path.join(projectDir, "platformio.ini")`; return `115200` on missing/unreadable file.
   - Parse INI sections and key/value pairs (stripping `;` / `#` inline comments cleanly while ignoring empty lines).
   - Resolve `monitor_speed` in priority order:
     1. Target section `[env:<environment>]` (when `environment` is provided) or `[env:<default_env>]` / first `[env:*]` section when `environment` is omitted, traversing `extends` inheritance chains (supports single or comma/whitespace-separated parent section names like `env:base` or `base`, guarded by a visited `Set<string>` to prevent cycles).
     2. `[env]` fallback section (plus its `extends` chain if any).
   - Parse `monitor_speed` as integer; return it when finite and within `300..4000000`, otherwise fall back to `115200`.
4. Update `PioFlashInputSchema`:
   - Add `bootCaptureSeconds: z.number().min(0).max(MAX_BOOT_CAPTURE_SECONDS).optional()`.
   - Add clear `.describe(...)` annotations to EVERY field in `PioFlashInputSchema` (`projectDir`, `target`, `environment`, `port`, `host`, `otaPort`, `auth`, `fastDirect`, `noBuild`, `appOnly`, `beforeReset`, `bootloopRetryTimeoutMs`, `verbose`, `background`, `startMonitorAfter`, `bootCaptureSeconds`, `verify`).
   - Update `pio_flash` tool description to highlight automatic post-flash boot capture into a separate serial log (`bootCaptureSeconds`, default `5s` or global pref, `0` to skip) and `startMonitorAfter: true` to keep the `AgySerialService` session open.
5. Update `registerFlashTool(server: McpServer, deps?: PioFlashDeps)`:
   - Always pass `startMonitorAfter: false` into `uploadFirmwareCore(...)` and `uploadFilesystem(...)` so the legacy `startMonitor()` daemon is NEVER spawned.
   - Resolve `effectiveBootCaptureSeconds = resolveEffectiveBootCaptureSeconds({ argSeconds: args.bootCaptureSeconds, startMonitorAfter: args.startMonitorAfter, prefs: deps?.prefsStore?.get(), env: deps?.env })`.
   - On foreground USB `target: "firmware"` success (`result.success && !args.background && result.status !== "running" && result.port`) when `effectiveBootCaptureSeconds > 0 || args.startMonitorAfter === true`:
     - Run internal helper `capturePostFlashBoot(...)` using `deps?.serialService ?? getAgySerialService()`:
       - `baudRate = resolveMonitorBaudRate(projectDir, args.environment)`.
       - Poll `portExists` (default `(p) => { try { return fs.statSync(p).isCharacterDevice(); } catch { return false; } }`, `portPollIntervalMs` default `25`, `bootPortWaitTimeoutMs` default `3000`) and call `serialService.startSession({ projectDir, path: port, baudRate })`, retrying transient port-absent or open/enumeration errors until the attach deadline.
       - Over `effectiveBootCaptureSeconds * 1000` ms, poll `serialService.readSession(sessionId, { cursor, maxLines: 500 })` every `capturePollIntervalMs` (default `100` ms), advancing `cursor = typeof read.cursor === "number" ? read.cursor : cursor`. Redact lines via `redactSecretsInText` and bound collected lines to `MAX_BOOT_LOG_LINES = 200` and `MAX_BOOT_LOG_CHARS = 8192` (including partial if present at the end).
       - If the session enters `"disconnected"` or `"error"` within the first `1000` ms (delayed native USB-CDC reset), stop the dead session best-effort (`await serialService.stopSession(sessionId).catch(() => {})`) and retry opening once within the attach window.
       - Perform one final `readSession` to flush the serial spool file.
       - If `args.startMonitorAfter !== true`, call `await serialService.stopSession(sessionId)` (`monitorLeftOpen = false`); if `args.startMonitorAfter === true`, leave it open (`monitorLeftOpen = true`).
       - **Non-fatal guarantee**: If serial attach or capture fails after upload succeeded, NEVER throw or mark `pio_flash` as failed; return a clean `bootCaptureNote` instead.
     - Expose `bootLog`, `bootLogPath`, `serialSessionId`, `bootCaptureSeconds: effectiveBootCaptureSeconds`, `bootBaudRate: baudRate`, `monitorLeftOpen`, and optional `bootCaptureNote` in `structuredContent`.
     - Format model-facing `text`: upload status (`succeeded`/`failed` + port) and `rawLogPath` (when present), plus `Boot log (${effectiveBootCaptureSeconds}s @ ${baudRate} baud, ${bootLogPath ?? "no log path"}):` and the redacted boot output (or concise note when 0 lines / attach timeout / error), plus `Serial session left open: ${serialSessionId}` when `monitorLeftOpen` is true.
   - On `target: "filesystem"`: only run `capturePostFlashBoot` on foreground success with `result.port` when `args.startMonitorAfter === true` or `(args.bootCaptureSeconds ?? 0) > 0` (leaving filesystem uploads fast/clean unless explicitly requested).
   - On `args.verify`: include redacted, bounded `result.monitorSnippet` and `result.rawMonitorLogPath` directly in `pio_flash`'s model-facing `text`.
   - Record `startMonitorAfter` and `bootCaptureSeconds` in `argsSummary` when provided.

### 2.4 `src/agy/index.ts`
1. In `registerMvpModelTools`, pass `{ prefsStore: deps.prefsStore, serialService }` into `registerFlashTool(server, { prefsStore: deps.prefsStore, serialService })`.

### 2.5 Tests (`tests/agy/`)
1. `tests/agy/mvp-tools.test.ts`:
   - **PITFALL GUARD**: In `"routes pio_flash across USB, fastDirect, filesystem, OTA, and verify modes"`, pass `bootCaptureSeconds: 0` on the fake `/dev/cu.usbmodem101` USB and `fastDirect` calls, and update assertions to expect `startMonitorAfter: false` on `uploadFirmwareCore` and `false` on `uploadFilesystem` so tests complete rapidly without waiting 3 s on a non-existent port.
   - Add dedicated tests covering:
     - `resolveEffectiveBootCaptureSeconds` across all priority tiers (explicit `argSeconds`, `startMonitorAfter: false`, `prefs.defaultBootCaptureSeconds`, `PIO_AGY_BOOT_CAPTURE_SECONDS`, fallback `5`s, clamping/invalid handling).
     - `resolveMonitorBaudRate` (`[env:<name>]`, `extends` inheritance + cycle guard, `[env]` fallback, out-of-range/missing fallback `115200`).
     - Default `pio_flash` USB boot capture with mocked `AgySerialService` + `portExists` + `sleep` (re-enumeration retry, redacted `bootLog` & `bootLogPath` in both `text` and `structuredContent`, `stopSession` called when `startMonitorAfter` omitted).
     - `startMonitorAfter: true` leaving the `AgySerialService` session open (`monitorLeftOpen: true`, `stopSession` not called).
     - `bootCaptureSeconds: 0` skipping `serialService` entirely.
     - Non-fatal serial attach failure keeping `pio_flash` `success: true` with `bootCaptureNote`.
     - `verify` surfacing `monitorSnippet` (redacted & bounded) and `rawMonitorLogPath` in model-facing `text`.
2. `tests/agy/app-only-mvp.test.ts`:
   - Add test verifying `pio_app_save_prefs` persists and returns `defaultBootCaptureSeconds` (validating `0..60`).
3. `tests/agy/server-core.test.ts`:
   - Add test verifying `PrefsStore` persists `defaultBootCaptureSeconds` and rejects/drops invalid out-of-range values gracefully on `get()`, plus `DEFAULT_BOOT_CAPTURE_SECONDS = 5` and `MAX_BOOT_CAPTURE_SECONDS = 60`.

## 3. Acceptance Criteria
- `npm run agy:build && npx tsc --noEmit && npx eslint "src/agy/state/prefs-store.ts" "src/agy/tools/flash.ts" "src/agy/tools/app-only.ts" "src/agy/index.ts" && npx vitest run tests/agy` exits 0 with zero errors or skipped assertions.
- No files outside `allowed_files` are modified.

## Completion Report
_(To be populated by Tier 3 Engineer via `pa wo verify WO-13.1`.)_
