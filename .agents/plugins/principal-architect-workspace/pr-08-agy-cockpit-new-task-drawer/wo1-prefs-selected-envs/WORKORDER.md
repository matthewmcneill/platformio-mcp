---
schema_version: 1
wo_id: WO-08.1
pr_id: PR-08
title: Persist per-workspace selectedEnvs in PrefsStore and pio_app_save_prefs
complexity: standard
status: COMPLETED
allowed_files:
- src/agy/state/prefs-store.ts
- src/agy/tools/app-only.ts
- tests/agy/app-only-mvp.test.ts
forbidden_files:
- apps/**
- docs/**
- plugins/**
- web/**
- src/core/**
- src/tools/**
- src/utils/**
- src/agy/index.ts
- src/agy/tools/build.ts
- src/agy/tools/flash.ts
- src/agy/tools/workbench.ts
- package.json
- vitest.config.ts
required_skills:
- house-style-docs
- mcp-app-development
verification_command: npm run agy:build && npx tsc --noEmit && npx eslint "src/agy/state/prefs-store.ts"
  "src/agy/tools/app-only.ts" && npx vitest run tests/agy/app-only-mvp.test.ts
max_attempts: 5
max_structural_failures: 2
spec_hash: d956b587b6a14818d3ef3cc43306c00efc4175bca6d2f64c245a3d8353b2c292
completion:
  status: COMPLETED
  attempt_num: 2
  receipt_id: rcpt_2046b868c0e9
  commit_sha: fc25a565f4e631872afb9d36bc1a5a290f0be14a
  files_modified:
  - src/agy/state/prefs-store.ts
  - src/agy/tools/app-only.ts
  - tests/agy/app-only-mvp.test.ts
  verification_summary: 'npm run agy:build && npx tsc --noEmit && npx eslint "src/agy/state/prefs-store.ts"
    "src/agy/tools/app-only.ts" && npx vitest run tests/agy/app-only-mvp.test.ts:
    Duration  777ms (transform 468ms, setup 12ms, import 636ms, tests 71ms, environment
    0ms)'
  out_of_scope_findings: []
  escalation_request: null
  decisions_made: []
  dead_ends: []
---

# WO-08.1 — Persist Per-Workspace `selectedEnvs` in `PrefsStore` & `pio_app_save_prefs`

## 1. Objective & Scope
Extend `src/agy/state/prefs-store.ts` and `src/agy/tools/app-only.ts` so per-workspace remembered PlatformIO environments (`selectedEnvs?: Record<string, string>`) are validated, merged across workspaces on save, and surfaced in `pio_app_snapshot` and `pio_app_save_prefs`, with strictly Node-only unit test coverage in `tests/agy/app-only-mvp.test.ts`.

## 2. Technical Specification

### 2.1 `src/agy/state/prefs-store.ts`
1. Add `selectedEnvs?: Record<string, string>; // Remembered PlatformIO environment per workspace path` to the `UiPrefs` interface (with trailing single-line `//` comment per house style).
2. Add `selectedEnvs: z.record(z.string(), z.string()).optional(),` to `UiPrefsSchema`.
3. In `PrefsStore.save(patch: Partial<UiPrefs>)`:
   - When `patch.selectedEnvs !== undefined`, merge `{ ...(current.selectedEnvs ?? {}), ...patch.selectedEnvs }` into `next.selectedEnvs` so saving one workspace's remembered environment never overwrites other workspaces' saved environments.
   - Keep atomic temp-file write + `renameSync` semantics and existing fields intact.

### 2.2 `src/agy/tools/app-only.ts`
1. Add `selectedEnvs: z.record(z.string(), z.string()).optional(),` to `PioAppSavePrefsInputSchema`.
2. In the `pio_app_save_prefs` tool handler: when `args?.selectedEnvs !== undefined`, forward `patch.selectedEnvs = args.selectedEnvs`.

### 2.3 `tests/agy/app-only-mvp.test.ts`
1. **Strictly Node-Only (`B5`)**: Do not import React, DOM, or `@modelcontextprotocol/ext-apps/react`, and do not touch files outside `allowed_files`.
2. Add a unit test verifying:
   - Calling `pio_app_save_prefs({ selectedEnvs: { "/tmp/ws-a": "esp32s3" } })` persists `prefs.selectedEnvs` as `{ "/tmp/ws-a": "esp32s3" }`.
   - Calling `pio_app_save_prefs({ selectedEnvs: { "/tmp/ws-b": "nucleo_f401re" } })` merges rather than overwrites, returning `{ "/tmp/ws-a": "esp32s3", "/tmp/ws-b": "nucleo_f401re" }`.
   - Calling `pio_app_snapshot` afterwards returns `structuredContent.prefs.selectedEnvs` containing both workspace entries.

## 3. Verification & Acceptance
- Run `npm run agy:build && npx tsc --noEmit && npx eslint "src/agy/state/prefs-store.ts" "src/agy/tools/app-only.ts" && npx vitest run tests/agy/app-only-mvp.test.ts`.
- Run `~/.local/bin/pa wo verify WO-08.1 --command 'npm run agy:build && npx tsc --noEmit && npx eslint "src/agy/state/prefs-store.ts" "src/agy/tools/app-only.ts" && npx vitest run tests/agy/app-only-mvp.test.ts'`.

## Completion Report
_No completion report recorded._
