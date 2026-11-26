---
schema_version: 1
wo_id: WO-05.4
pr_id: PR-05
title: Remediate Audit Round 1 BLOCKING-1 multiline import extraction in minimal-core-mutation
  test
complexity: mechanical
status: COMPLETED
allowed_files:
- tests/agy/minimal-core-mutation.test.ts
forbidden_files:
- src/**
- apps/**
- plugins/**
- docs/**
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
spec_hash: b89f3ae61ccd984630681e51edcebd1bb301dc8af66a93671697ac97a7cf46cc
completion:
  status: COMPLETED
  attempt_num: 1
  receipt_id: rcpt_d1e8573ca2ea
  commit_sha: 05b6be5a74e9a7a6b2147758ba96d2f8ad662d92
  files_modified:
  - tests/agy/minimal-core-mutation.test.ts
  verification_summary: npm run agy:build && npx tsc --noEmit && npx eslint "src/agy/**/*.ts"
    "src/core/action-dispatcher.ts" "src/core/policy/bypass.ts" "src/core/policy/load-policy.ts"
    "src/core/policy/revision-guard.ts" && npm run agy:test && node plugins/pio-antigravity/scripts/install-dev-symlink.m
  out_of_scope_findings: []
  escalation_request: null
  decisions_made: []
  dead_ends: []
---

# WO-05.4 — Audit Round 1 Remediation (`BLOCKING-1`: Multiline Import Extraction)

## 1. Objective & Scope
Remediate `BLOCKING-1` from `AUDIT-round-1.md` in `tests/agy/minimal-core-mutation.test.ts` so the static import boundary scan captures all multiline TypeScript `import { ... } from "..."`, `export { ... } from "..."`, `import type`, side-effect `import "..."`, and dynamic `import("...")` specifiers across `src/agy/**/*.ts`, and add a negative regression test proving multiline forbidden imports are caught.

## 2. Technical Specification

### 2.1 Required Skills & Strict Guardrails
- Read `/Users/mcneillm/.gemini/antigravity/builtin/skills/plugin/SKILL.md`, `/Users/mcneillm/.gemini/antigravity/builtin/skills/mcp-app-development/SKILL.md`, and `/Users/mcneillm/Documents/Projects/platformio-mcp/.agents/skills/house-style-docs/SKILL.md` before coding.
- **Strictly Node-Only (`B5`)**: Zero React/DOM imports in `tests/agy/minimal-core-mutation.test.ts`.
- **PA Verification Hygiene**: Do NOT edit `WORKORDER.md` manually before running `~/.local/bin/pa wo verify WO-05.4`.

### 2.2 Fixes in `tests/agy/minimal-core-mutation.test.ts`
1. **Use `ts.preProcessFile` from `"typescript"`**:
   - Import `ts` from `"typescript"`.
   - Extract a clean helper `extractImportSpecifiers(source: string): string[]` using `ts.preProcessFile(source, true, true).importedFiles.map((entry) => entry.fileName)` (which scans multiline `import` / `export ... from` / `import type` / dynamic `import()` specifiers accurately while ignoring comments).
   - Extract a helper `assertNoForbiddenImports(source: string, fileLabel: string): void` checking every extracted specifier against the forbidden patterns (`core/dashboard`, `api/server`, `src/index`, `../index.js`, `../../index.js`, `/adapters/`, `tools/run-target`, `tools/flash-verification`, `/web/`, `../web`, `plugins/platformio-mcp`), and run it across all `src/agy/**/*.ts` files.
   - Verify `totalSpecifiersExtracted >= 150` across `src/agy/**/*.ts` (sanity floor ensuring multiline imports in `build.ts`, `index.ts`, `diagnostics.ts`, etc. are actually scanned rather than skipped!).
2. **Add Multiline Forbidden-Import Regression Test**:
   - Add an `it(...)` test exercising `extractImportSpecifiers` and `assertNoForbiddenImports` against synthetic multiline `import {\n  diagnoseTargetPortFailure,\n} from "../../tools/run-target.js";`, multiline `export {\n  x,\n} from "../adapters/foo.js";`, dynamic `await import("../../core/dashboard.js")`, AND verifying commented-out forbidden imports (`// import ...` and `/* export ... */`) do not false-positive.

## 3. Verification & Acceptance
- Run `npm run agy:build && npx tsc --noEmit && npx eslint "src/agy/**/*.ts" "src/core/action-dispatcher.ts" "src/core/policy/bypass.ts" "src/core/policy/load-policy.ts" "src/core/policy/revision-guard.ts" && npm run agy:test && node plugins/pio-antigravity/scripts/install-dev-symlink.mjs --dry-run`.
- Run `~/.local/bin/pa wo verify WO-05.4`.

## Completion Report
_No completion report recorded._
