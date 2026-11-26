---
schema_version: 1
charter:
  pr_id: PR-06
  programme_id: prog-pio-antigravity
  slug: pr-06-agy-launcher-diagnostics-polish
  title: Fix launcher PATH precedence and enrich pio_build / pio_task_status model
    text
  branch: feat/pr-06-agy-launcher-diagnostics-polish
  base_branch: feat/pr-05-agy-hardening-cutover
  depends_on:
  - PR-05
  allowed_modules:
  - plugins/pio-antigravity/scripts/launch-pio-agy.mjs
  - src/agy/tools/build.ts
  - tests/agy/server-protocol.test.ts
  - tests/agy/mvp-tools.test.ts
  required_skills:
  - house-style-docs
  verification_floor:
  - npm run agy:build
  - npx tsc --noEmit
  - npx eslint "src/agy/tools/build.ts"
  - npm run agy:test
  charter_locked: true
  charter_hash: 6c2ab6f23b3b1e71113c5069a04fb92b92bc02b9b2b35738b6149760d32389d4
status: PLANNED
approved_at: null
github_pr: null
work_orders: []
---

# PR-06 — Fix launcher PATH precedence and enrich pio_build / pio_task_status model text

## 1. PR Charter: Scope, Goals, & Non-Goals

## 2. Architectural Requirements, Cross-PR Interfaces, & Required Skills/Tools

## 3. Implementation Plan & Work Order Breakdown

## 4. Outcome & Session Log
