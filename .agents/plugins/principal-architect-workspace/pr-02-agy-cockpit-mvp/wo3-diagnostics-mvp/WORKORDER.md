---
schema_version: 1
wo_id: WO-02.3
pr_id: PR-02
title: Unified Inline Diagnostics MVP (backtrace and size) plus pio_app_query_size_symbols
complexity: standard
status: COMPLETED
allowed_files:
- src/agy/tools/app-only.ts
- src/agy/index.ts
- apps/src/diagnostics/**
- apps/src/shared/styles.css
- apps/src/__tests__/diagnostics.test.tsx
- tests/agy/app-only-mvp.test.ts
- tests/agy/mvp-tools.test.ts
- tests/agy/server-protocol.test.ts
- tests/agy/size-symbols.test.ts
forbidden_files:
- src/core/**
- src/tools/**
- src/utils/**
- src/boards/**
- src/api/**
- src/index.ts
- src/agy/dispatch.ts
- src/agy/result.ts
- src/agy/resources.ts
- src/agy/state/**
- src/agy/tools/workbench.ts
- src/agy/tools/project.ts
- src/agy/tools/devices.ts
- src/agy/tools/build.ts
- src/agy/tools/flash.ts
- src/agy/tools/diagnostics.ts
- apps/src/cockpit/**
- apps/src/shared/bridge.ts
- apps/src/shared/theme.ts
- apps/src/shared/safe-ansi.tsx
- web/**
- plugins/**
- package.json
- vitest.config.ts
required_skills:
- mcp-app-development
- house-style-docs
verification_command: npm run agy:build && npx tsc --noEmit && npx eslint "src/agy/**/*.ts"
  && npm run agy:test
max_attempts: 5
max_structural_failures: 2
spec_hash: 3c6e65f41c6b497116d2ac6c3febcee8646fb192c1eedbe237fad35b6fe8e84e
completion:
  status: COMPLETED
  attempt_num: 1
  receipt_id: rcpt_4459ea39d7c1
  commit_sha: 2e14a76bbfaa821c559953fdbb4266b09b0e812c
  files_modified:
  - apps/src/__tests__/diagnostics.test.tsx
  - apps/src/diagnostics/BacktraceView.tsx
  - apps/src/diagnostics/DiagnosticsApp.tsx
  - apps/src/diagnostics/SizeView.tsx
  - apps/src/diagnostics/main.tsx
  - apps/src/diagnostics/types.ts
  - apps/src/shared/styles.css
  - src/agy/index.ts
  - src/agy/tools/app-only.ts
  - tests/agy/app-only-mvp.test.ts
  - tests/agy/mvp-tools.test.ts
  - tests/agy/server-protocol.test.ts
  - tests/agy/size-symbols.test.ts
  verification_summary: 'npm run agy:build && npx tsc --noEmit && npx eslint "src/agy/**/*.ts"
    && npm run agy:test: Duration  1.21s (transform 685ms, setup 0ms, import 1.38s,
    tests 1.04s, environment 1.30s)'
  out_of_scope_findings: []
  escalation_request: null
  decisions_made: []
  dead_ends: []
---

# WO-02.3 — Unified Inline Diagnostics MVP (`backtrace` + `size`) & `pio_app_query_size_symbols`

## 1. Objective & Scope
Implement `pio_app_query_size_symbols` (`_meta: { ui: { visibility: ["app"] } }`) in `src/agy/tools/app-only.ts` (bringing raw `tools/list` to 15 tools: 10 model + 5 app-only), build the Unified Inline Diagnostics Shell MVP (`apps/src/diagnostics/**` -> `apps/dist/diagnostics.html`, strictly `< 950 KB` raw & `< 200 KB` gzip) routing `backtrace` and `size` widgets, update existing Node tests (`app-only-mvp.test.ts`, `mvp-tools.test.ts`, `server-protocol.test.ts`) for 15 tools, and add `tests/agy/size-symbols.test.ts` + `apps/src/__tests__/diagnostics.test.tsx`.

## 2. Technical Specification

### 2.1 Server Tool: `pio_app_query_size_symbols` (`src/agy/tools/app-only.ts`, `src/agy/index.ts`)
1. Export `PioAppQuerySizeSymbolsInputSchema` in `src/agy/tools/app-only.ts`:
   - `projectDir: z.string().min(1)`
   - `environment: z.string().min(1).max(50)`
   - `filter: z.string().max(4096).optional()`
   - `query: z.string().max(4096).optional()` *(alias supported interchangeably with `filter`)*
   - `section: z.string().max(64).optional()`
   - `offset: z.number().int().min(0).optional()`
   - `limit: z.number().int().min(1).max(200).optional()`
   - `expectedElfSha256: z.string().regex(/^[a-fA-F0-9]{64}$/).optional()`
2. Register `pio_app_query_size_symbols` inside `registerMvpAppTools` (and update JSDoc in `src/agy/tools/app-only.ts` & `src/agy/index.ts` reflecting 5 app-only tools / 15 total tools) using `registerAppTool`:
   - `_meta: { ui: { visibility: ["app"] } }`
   - `annotations: { title: "App Query ELF Size Symbols", readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }`
   - **Critical PR-01 Invariant**: Wrap handler with `dispatchAgyTool("pio_app_query_size_symbols", args.projectDir, ..., { recordCommand: false, emitActivity: false })` so interactive UI search/filtering never mutates `command_history.json` or triggers `EventTracker` revision loops.
3. Handler behavior:
   - Calls `firmwareSizeReport({ projectDir: ctx.projectDir!, environment: args.environment, top: 1000, ...(args.expectedElfSha256 ? { expectedElfSha256: args.expectedElfSha256 } : {}) }, { actor: "agent" })`.
   - Filters `report.topSymbols ?? []` by:
     - `section`: if non-empty and not `"all"`, normalize `.text`->`"code"`, `.rodata`->`"rodata"`, `.data`->`"data"`, `.bss`->`"bss"` and match case-insensitively against `symbol.kind` (or `symbol.type`).
     - `searchText = (args.filter ?? args.query ?? "").trim().toLowerCase()`: case-insensitive substring match against `symbol.name` or `symbol.file` (never throws on partial regex metacharacters typed in UI search boxes).
   - Slices `matched.slice(offset, offset + limit)` (`offset = args.offset ?? 0`, `limit = Math.min(args.limit ?? 50, 200)`).
   - Enforces `< 128 KB` (`enforceStructuredContentCeiling(..., 128 * 1024)`) and returns `buildAgyToolResult({ widget: "size", text: ..., structuredContent: { widget: "size", projectDir, environment, totalMatched, offset, limit, symbols, ...(elfSha256 ? { elfSha256 } : {}) } })`.

### 2.2 Unified Inline Diagnostics Shell MVP (`apps/src/diagnostics/**`)
1. **Multi-View Router (`apps/src/diagnostics/DiagnosticsApp.tsx`, `main.tsx`, `types.ts`)**:
   - Connects via `useAgyHostContext({ appInfo: { name: "PIO Diagnostics", version: "1.0.0" } })` with a single `RpcQueue`.
   - Switches cleanly on `toolResult?.structuredContent?.widget`:
     - `"backtrace"` -> `<BacktraceView />`
     - `"size"` -> `<SizeView />`
     - Any other widget (`partition`, `pin-audit`, `telemetry`, `pipeline`, `devices`, etc.) -> clean fallback placeholder card (`"Diagnostic view '<widget>' is not yet enabled in this bundle."`).
   - Also shows a clean loading/awaiting-result card when `toolInput` arrives before `toolResult`, and a clean cancellation/error card on `toolCancelledReason` or `isError`.
2. **`BacktraceView.tsx` (`widget === "backtrace"`)**:
   - Handles both `mode === "backtrace"` (`frames[]`, `causes[]`, `resetReasons[]`, `backtraceCorrupted`, `elf`, `artifactIdentity`, `ok`) and `mode === "coredump"` (`crashed_task`, `reason`, `backtrace[]`, `registers`, `output`, `elfPath`, `elf`, `core_sha256`).
   - Renders exception/cause summary header, ELF SHA-256 + `artifactIdentity` (`matched_expected_elf` / `current_elf_only`) badge, and frame rows distinguishing `resolved` vs unresolved (`??`) frames (plus any `inlined` calls).
   - Frame actions:
     - Clickable `file:line` jump calling `openWorkspaceFile(app, frame.file)` when `frame.file` looks like an absolute path; if `openWorkspaceFile` returns `false`, displays a copyable `file:line` fallback indicator.
     - Capability-gated *"Attach Frame"* (`canUpdateModelContext(app)` -> `attachModelContext(app, ...)`).
     - Capability-gated *"Investigate in Background"* (`canSendMessage(app)` -> `sendChatMessage(app, ..., "new")`).
3. **`SizeView.tsx` (`widget === "size"`)**:
   - Renders ELF SHA-256 badge (`elf.sha256`), `memorySource` (`platformio` vs `estimate_from_size`), Flash & RAM gauges (`memory.flash` / `memory.ram` or `totals.flashEstimate` / `totals.ramEstimate`), proportional section bars (`sections[]` + `.text`/`.data`/`.bss`), and `topFiles` breakdown.
   - Interactive symbol browser: search input (`query`), section selector (`all`, `code`, `rodata`, `data`, `bss`, `weak`, `common`, `other`), and Prev/Next pagination calling `pio_app_query_size_symbols` through `RpcQueue.enqueueInteractive` (debounced on typing).
   - Clickable symbol file paths -> `openWorkspaceFile(app, symbol.file)` with copyable path fallback when `false`.

### 2.3 Tests
1. **Node-Only Tests (`tests/agy/`)** — strictly Node-only (`B5`):
   - Update `tests/agy/server-protocol.test.ts`: expect `15` total tools (`10` model + `5` app-only including `"pio_app_query_size_symbols"`).
   - Update `tests/agy/app-only-mvp.test.ts`: expect `15` total tools / `5` app-only tools (`pio_app_query_size_symbols` has `_meta.ui.visibility: ["app"]` and `readOnlyHint: true`).
   - Update `tests/agy/mvp-tools.test.ts`: expect `appOnlyTools` length `5`.
   - Add `tests/agy/size-symbols.test.ts`: test `pio_app_query_size_symbols` registration, `{ recordCommand: false, emitActivity: false }` (zero command history / `portalEvents` / revision mutation), `section` and case-insensitive `filter`/`query` filtering, `[offset, offset + limit)` pagination, secret redaction, `< 128 KB` ceiling, and `expectedElfSha256` forwarding.
2. **UI Component Tests (`apps/src/__tests__/diagnostics.test.tsx`)**:
   - Test `backtrace` view (`backtrace` mode & `coredump` mode, capability-gated *"Attach Frame"* & *"Investigate in Background"*, `toggle-aux-pane` file jump + fallback).
   - Test `size` view (Flash/RAM gauges, section bars, live search/section filter/pagination invoking `pio_app_query_size_symbols` via `callServerTool`).
   - Test unknown widget placeholder fallback.

## 3. Verification & Acceptance
- Run `verification_command` cleanly; confirm `apps/dist/diagnostics.html` is `< 950 KB` raw and `< 200 KB` gzip, and all 15-tool Node + jsdom tests pass.
- Run `~/.local/bin/pa wo verify WO-02.3` on completion.

## Completion Report
_No completion report recorded._
