---
schema_version: 1
wo_id: WO-05.3
pr_id: PR-05
title: Minimal-Core-Mutation CI test gate and final design specification cutover
complexity: mechanical
status: COMPLETED
allowed_files:
- tests/agy/minimal-core-mutation.test.ts
- docs/pio-antigravity-design-spec.md
forbidden_files:
- src/**
- apps/**
- plugins/**
- web/**
- package.json
- vitest.config.ts
required_skills:
- plugin
- mcp-app-development
- house-style-docs
verification_command: npm run agy:build && npx tsc --noEmit && npx eslint "src/agy/**/*.ts"
  "src/core/action-dispatcher.ts" "src/core/policy/bypass.ts" "src/core/policy/load-policy.ts"
  "src/core/policy/revision-guard.ts" && npm run agy:test && node plugins/pio-antigravity/scripts/install-dev-symlink.mjs
  --dry-run
max_attempts: 5
max_structural_failures: 2
spec_hash: af13c09e0fabe8ae1bb5e9fcf5657c2afdb59fca2f6ee9a59338a26125515a68
completion:
  status: COMPLETED
  attempt_num: 1
  receipt_id: rcpt_46b3195e657c
  commit_sha: bd3abba68721ff0a08ba19a23974f76a8ff7a193
  files_modified:
  - docs/pio-antigravity-design-spec.md
  - tests/agy/minimal-core-mutation.test.ts
  verification_summary: npm run agy:build && npx tsc --noEmit && npx eslint "src/agy/**/*.ts"
    "src/core/action-dispatcher.ts" "src/core/policy/bypass.ts" "src/core/policy/load-policy.ts"
    "src/core/policy/revision-guard.ts" && npm run agy:test && node plugins/pio-antigravity/scripts/install-dev-symlink.m
  out_of_scope_findings: []
  escalation_request: null
  decisions_made: []
  dead_ends: []
---

# WO-05.3 — Minimal-Core-Mutation CI Gate & Final Design Spec Cutover

## 1. Objective & Scope
Create the strictly Node-only `tests/agy/minimal-core-mutation.test.ts` CI assertion verifying `src/agy/**/*.ts` import boundaries and the 4-file Option-2 `git diff` invariant (gracefully skipping git diff checks on shallow checkouts lacking base refs), and synchronize `docs/pio-antigravity-design-spec.md` with the final landed `PR-01`–`PR-05` architecture, measured bundle sizes, unified `AgySerialService`, test split, and Antigravity plugin cutover instructions.

## 2. Technical Specification

### 2.1 Required Skills & Strict Guardrails
- Read `/Users/mcneillm/.gemini/antigravity/builtin/skills/plugin/SKILL.md`, `/Users/mcneillm/.gemini/antigravity/builtin/skills/mcp-app-development/SKILL.md`, and `/Users/mcneillm/Documents/Projects/platformio-mcp/.agents/skills/house-style-docs/SKILL.md` before coding.
- **Strictly Node-Only (`B5`)**: Zero React/DOM imports in `tests/agy/minimal-core-mutation.test.ts`.
- **Shallow-Checkout Safety**: Never fail if `feat/fast-direct-upload-bootloop-catch` (or `feat/pr-04-agy-inline-diagnostics`) does not exist in a shallow CI checkout; use `git rev-parse --verify --quiet` and gracefully skip the git diff assertion when absent.
- **Option-2 Bypass Cleanup**: Do not leave `isPolicyBypassEnabled()` true across tests.

### 2.2 `tests/agy/minimal-core-mutation.test.ts`
Create a Node-only Vitest file validating:
1. **Static `src/agy/**/*.ts` Import Boundary Scan**:
   - Recursively collect all `.ts` files under `src/agy/`. Assert non-empty file list (`>= 10` files).
   - Strip block/line comments before scanning static `import`/`export ... from` specifiers and dynamic `import(...)` specifiers (or match `from\s+["']...["']` and `import\(\s*["']...["']\s*\)`) so comment notes never false-positive while real imports are always caught.
   - Assert ZERO imports targeting:
     - `src/core/dashboard.ts` (`core/dashboard`)
     - `src/api/server.ts` (`api/server`)
     - `src/index.ts` (`../index.js`, `../../index.js`, `src/index`)
     - `src/adapters/*` (`/adapters/`)
     - `src/tools/run-target.ts` (`tools/run-target`)
     - `src/tools/flash-verification.ts` (`tools/flash-verification`)
     - `web/*` (`/web/` or `../web`)
     - `plugins/platformio-mcp/*` (`plugins/platformio-mcp`)
2. **Option-2 4-File Core Diff Invariant (Shallow-Checkout Safe)**:
   - Helper `gitRefExists(ref)` checking `spawnSync("git", ["rev-parse", "--verify", "--quiet", ref])`.
   - When `feat/fast-direct-upload-bootloop-catch` exists:
     - Run `git diff --name-only feat/fast-direct-upload-bootloop-catch..HEAD -- src/core src/tools src/utils src/boards src/api src/index.ts web`.
     - Assert the sorted non-empty file list equals strictly:
       - `src/core/action-dispatcher.ts`
       - `src/core/policy/bypass.ts`
       - `src/core/policy/load-policy.ts`
       - `src/core/policy/revision-guard.ts`
   - When `feat/fast-direct-upload-bootloop-catch` does NOT exist: skip gracefully without failing (e.g., `return` early or conditional `it.skipIf(!hasBaseRef)` — using `it.skipIf(!gitRefExists("feat/fast-direct-upload-bootloop-catch"))` makes skipped vs active status crystal clear in Vitest output!).
   - Likewise, if `feat/pr-04-agy-inline-diagnostics` exists, assert `git diff --name-only feat/pr-04-agy-inline-diagnostics..HEAD -- src/core src/tools src/utils src/boards src/api src/index.ts web` is empty (`[]`), skipping gracefully if absent.

### 2.3 Sync `docs/pio-antigravity-design-spec.md`
Inspect the current measured bundle byte sizes from `apps/dist/*.html` (`cockpit.html`, `diagnostics.html`, `serial.html`) after `npm run agy:build` and update `docs/pio-antigravity-design-spec.md` so every section reflects the landed `PR-01`–`PR-05` implementation accurately:
- Update the header Status table row (`PR-01`–`PR-05` Complete: Option-2 4-file surgical bypass, 28 standard tools = 22 model + 6 app-only + 2 optional advanced tools, 3 consolidated single-file MCP Apps).
- Update §1.2 diagram / notes and §2 (`PR-01`–`PR-04` landed status instead of "Planned in PR-03"):
  - Note `pio_devices` ([`src/agy/tools/devices.ts`](../src/agy/tools/devices.ts)) calls `inspectPortDiagnostics()` ([`src/core/devices/port-diagnostics.ts`](../src/core/devices/port-diagnostics.ts)) directly (no `src/tools/run-target.ts` coupling).
  - Note `pio_build` and `pio_test` emit explicit `operation: "build"` / `"test"` for `PipelineView`.
  - Note `pio_run_target` ([`src/agy/tools/advanced.ts`](../src/agy/tools/advanced.ts)) wraps `classifyTargetEffects()` + `dispatchAuthorizedTarget()` + `buildTarget()` directly without importing `src/tools/run-target.ts`, and `pio_debug` wraps `src/core/debug/*` directly.
- Update §3.1 Bundle Table with exact measured raw & gzip sizes of `cockpit.html`, `serial.html`, and `diagnostics.html` alongside their ceilings (`< 1.2 MB`, `< 950 KB`, `< 950 KB`).
- Update §3.3 & §4.1 (`src/agy/state/serial-service.ts` `AgySerialService` wrapping `PolicySerialSessionService` singleton + single `SerialSessionOwner` + spool log teeing; `src/agy/tools/advanced.ts`; `apps/src/diagnostics/` 7 views).
- Update §5.3 & §6:
  - Document final `package.json` `agy:*` scripts (`agy:build:apps`, `agy:build`, `agy:test` with `PIO_AGY_REQUIRE_BUNDLES=1` + `npm --prefix apps test`, `agy:install:dev`).
  - Document `vitest.config.ts` `apps/**` exclusion and the Node-only `tests/agy/*.test.ts` vs jsdom `apps/src/__tests__/*.test.ts*` split (`B5`), including `tests/agy/hardening.test.ts`, `tests/agy/minimal-core-mutation.test.ts`, and `apps/src/__tests__/hardening.test.tsx`.
  - Document live Antigravity cutover & refresh steps: `npm run agy:build && npm run agy:install:dev` (or `--dry-run`), `RefreshMcpServers` (`{"serverName":"pio-antigravity_pio"}`), plugin page link `[PIO Antigravity](customization://pio-antigravity)` (keyed on plugin directory `pio-antigravity`), and safe coexistence with `platformio-mcp_platformio`.

## 3. Verification & Acceptance
- Run `npm run agy:build && npx tsc --noEmit && npx eslint "src/agy/**/*.ts" "src/core/action-dispatcher.ts" "src/core/policy/bypass.ts" "src/core/policy/load-policy.ts" "src/core/policy/revision-guard.ts" && npm run agy:test && node plugins/pio-antigravity/scripts/install-dev-symlink.mjs --dry-run`.
- Run `~/.local/bin/pa wo verify WO-05.3`.

## Completion Report
_No completion report recorded._
