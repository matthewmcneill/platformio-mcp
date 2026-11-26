---
schema_version: 1
charter:
  pr_id: PR-07
  programme_id: prog-pio-antigravity
  slug: pr-07-agy-cockpit-tasks-logs-ux
  title: 'Overhaul Cockpit Tasks & Logs UX: attach logs to tasks, hide logless Log
    buttons, add Has logs filter & saved log browser'
  branch: feat/pr-07-agy-cockpit-tasks-logs-ux
  base_branch: feat/pr-06-agy-launcher-diagnostics-polish
  depends_on:
  - PR-06
  allowed_modules:
  - src/agy/state/prefs-store.ts
  - src/agy/tools/app-only.ts
  - apps/src/cockpit/CockpitApp.tsx
  - apps/src/cockpit/types.ts
  - apps/src/shared/styles.css
  - apps/src/__tests__/cockpit.test.tsx
  - apps/src/__tests__/hardening.test.tsx
  - tests/agy/app-only-mvp.test.ts
  required_skills:
  - house-style-docs
  - mcp-app-development
  verification_floor:
  - npm run agy:build
  - npx tsc --noEmit
  - npx eslint "src/agy/state/prefs-store.ts" "src/agy/tools/app-only.ts"
  - npm run agy:test
  charter_locked: true
  charter_hash: 5a6641cdbeea158d95204052572f8a01000bc3f7c9b1be376351d8694cd3fe7d
status: PLANNED
approved_at: null
github_pr: null
work_orders: []
---

# PR-07 — Overhaul Cockpit Tasks & Logs UX: attach logs to tasks, hide logless Log buttons, add Has logs filter & saved log browser

## 1. PR Charter: Scope, Goals, & Non-Goals

## 2. Architectural Requirements, Cross-PR Interfaces, & Required Skills/Tools

## 3. Implementation Plan & Work Order Breakdown

## 4. Outcome & Session Log
