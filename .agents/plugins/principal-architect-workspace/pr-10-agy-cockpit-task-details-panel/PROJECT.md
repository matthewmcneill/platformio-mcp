---
schema_version: 1
charter:
  pr_id: PR-10
  programme_id: prog-pio-antigravity
  slug: pr-10-agy-cockpit-task-details-panel
  title: Surface full task details (MCP request/response, CLI command, PID, clickable
    log files) in Cockpit inspector
  branch: feat/pr-10-agy-cockpit-task-details-panel
  base_branch: feat/pr-09-agy-cockpit-task-card-denoise
  depends_on:
  - PR-09
  allowed_modules:
  - src/agy/tools/app-only.ts
  - src/agy/tools/workbench.ts
  - tests/agy/app-only-mvp.test.ts
  - apps/src/cockpit/types.ts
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
  - npx eslint "src/agy/tools/app-only.ts" "src/agy/tools/workbench.ts"
  - npm run agy:test
  charter_locked: true
  charter_hash: 289aa5001c739b9a6ad495c57c56930a894d389770c08c7a4e43cd88b6caebe2
status: PLANNED
approved_at: null
github_pr: null
work_orders: []
---

# PR-10 — Surface full task details (MCP request/response, CLI command, PID, clickable log files) in Cockpit inspector

## 1. PR Charter: Scope, Goals, & Non-Goals

## 2. Architectural Requirements, Cross-PR Interfaces, & Required Skills/Tools

## 3. Implementation Plan & Work Order Breakdown

## 4. Outcome & Session Log
