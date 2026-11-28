---
schema_version: 1
charter:
  pr_id: PR-11
  programme_id: prog-pio-antigravity
  slug: pr-11-agy-audit-containment-and-serial-shim
  title: Enforce fail-closed audit containment, fix EventTracker mcpContext leak,
    and add pio_app_serial_poll shim
  branch: feat/pr-11-agy-audit-containment-and-serial-shim
  base_branch: feat/pr-10-agy-cockpit-task-details-panel
  depends_on:
  - PR-10
  allowed_modules:
  - src/agy/dispatch.ts
  - src/agy/state/event-tracker.ts
  - src/agy/tools/serial.ts
  - src/agy/tools/app-only.ts
  - src/agy/index.ts
  - apps/src/cockpit/CockpitApp.tsx
  - apps/src/serial/SerialApp.tsx
  - tests/agy/server-core.test.ts
  - tests/agy/app-only-mvp.test.ts
  - tests/agy/mvp-tools.test.ts
  - tests/agy/hardening.test.ts
  - tests/agy/server-protocol.test.ts
  - tests/agy/pr03-serial-diag-tools.test.ts
  - apps/src/__tests__/cockpit.test.tsx
  - apps/src/__tests__/serial.test.tsx
  - apps/src/__tests__/hardening.test.tsx
  required_skills:
  - house-style-docs
  - mcp-app-development
  verification_floor:
  - npm run agy:build
  - npx tsc --noEmit
  - npx eslint "src/agy/dispatch.ts" "src/agy/state/event-tracker.ts" "src/agy/tools/serial.ts"
    "src/agy/tools/app-only.ts" "src/agy/index.ts"
  - npm run agy:test
  charter_locked: true
  charter_hash: 147b77b2b33d5bbbbd545ed07345a8a93cd70c63482b88357339294d810fc5e8
status: PLANNED
approved_at: null
github_pr: null
work_orders: []
---

# PR-11 — Enforce fail-closed audit containment, fix EventTracker mcpContext leak, and add pio_app_serial_poll shim

## 1. PR Charter: Scope, Goals, & Non-Goals

## 2. Architectural Requirements, Cross-PR Interfaces, & Required Skills/Tools

## 3. Implementation Plan & Work Order Breakdown

## 4. Outcome & Session Log
