---
schema_version: 1
charter:
  pr_id: PR-09
  programme_id: prog-pio-antigravity
  slug: pr-09-agy-cockpit-task-card-denoise
  title: 'De-noise Cockpit Task Stream cards: flatten 0/1-task items, single-signal
    status, and Copy Task ID button'
  branch: feat/pr-09-agy-cockpit-task-card-denoise
  base_branch: feat/pr-08-agy-cockpit-new-task-drawer
  depends_on:
  - PR-08
  allowed_modules:
  - apps/src/cockpit/CockpitApp.tsx
  - apps/src/shared/styles.css
  - apps/src/__tests__/cockpit.test.tsx
  - apps/src/__tests__/hardening.test.tsx
  required_skills:
  - house-style-docs
  - mcp-app-development
  verification_floor:
  - npm run agy:build
  - npx tsc --noEmit
  - npm run agy:test
  charter_locked: true
  charter_hash: fc9d9c0908e63fa427f7b9a6c002a0acffafc54f2d11f30da109b18d018ed4f2
status: PLANNED
approved_at: null
github_pr: null
work_orders: []
---

# PR-09 — De-noise Cockpit Task Stream cards: flatten 0/1-task items, single-signal status, and Copy Task ID button

## 1. PR Charter: Scope, Goals, & Non-Goals

## 2. Architectural Requirements, Cross-PR Interfaces, & Required Skills/Tools

## 3. Implementation Plan & Work Order Breakdown

## 4. Outcome & Session Log
