---
schema_version: 1
charter:
  pr_id: PR-08
  programme_id: prog-pio-antigravity
  slug: pr-08-agy-cockpit-new-task-drawer
  title: Redesign Cockpit Command Launcher as collapsible New Task drawer and move
    filters into Task Stream
  branch: feat/pr-08-agy-cockpit-new-task-drawer
  base_branch: feat/pr-07-agy-cockpit-tasks-logs-ux
  depends_on:
  - PR-07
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
  charter_hash: 62a712a3fd76175a2b0d528a8bedf22bf9ef763c50c8cd8807cfe57196d3f228
status: PLANNED
approved_at: null
github_pr: null
work_orders: []
---

# PR-08 — Redesign Cockpit Command Launcher as collapsible New Task drawer and move filters into Task Stream

## 1. PR Charter: Scope, Goals, & Non-Goals

## 2. Architectural Requirements, Cross-PR Interfaces, & Required Skills/Tools

## 3. Implementation Plan & Work Order Breakdown

## 4. Outcome & Session Log
