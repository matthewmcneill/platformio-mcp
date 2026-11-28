---
schema_version: 1
wo_id: WO-11.2
pr_id: PR-11
title: Route Cockpit and SerialApp status/read polling to pio_app_serial_poll
complexity: standard
status: COMPLETED
allowed_files:
- apps/src/cockpit/CockpitApp.tsx
- apps/src/serial/SerialApp.tsx
- apps/src/__tests__/cockpit.test.tsx
- apps/src/__tests__/serial.test.tsx
- apps/src/__tests__/hardening.test.tsx
forbidden_files:
- src/**
- tests/**
- plugins/**
- docs/**
- web/**
- apps/src/diagnostics/**
- apps/src/shared/**
- apps/src/cockpit/types.ts
- package.json
- vitest.config.ts
required_skills:
- house-style-docs
- mcp-app-development
verification_command: npm run agy:build && npx tsc --noEmit && npx eslint "src/agy/dispatch.ts"
  "src/agy/state/event-tracker.ts" "src/agy/tools/serial.ts" "src/agy/tools/app-only.ts"
  "src/agy/index.ts" && npm run agy:test
max_attempts: 5
max_structural_failures: 2
spec_hash: 4ac36ed82e1c2e9594bf15790581873899fe4a1d60452d15a83a4af8d4cbdaf0
completion:
  status: COMPLETED
  attempt_num: 3
  receipt_id: rcpt_3224f130d9de
  commit_sha: c5057d0a2ad86f61b4857f89817d3511a9e25e33
  files_modified:
  - apps/src/__tests__/cockpit.test.tsx
  - apps/src/__tests__/hardening.test.tsx
  - apps/src/__tests__/serial.test.tsx
  - apps/src/cockpit/CockpitApp.tsx
  - apps/src/serial/SerialApp.tsx
  verification_summary: 'npm run agy:build && npx tsc --noEmit && npx eslint "src/agy/dispatch.ts"
    "src/agy/state/event-tracker.ts" "src/agy/tools/serial.ts" "src/agy/tools/app-only.ts"
    "src/agy/index.ts" && npm run agy:test: Duration  2.79s (transform 2.70s, setup
    0ms, import 4.78s, tests 3.44s, environ'
  out_of_scope_findings: []
  escalation_request: null
  decisions_made: []
  dead_ends: []
---

# WO-11.2 — Route Cockpit and SerialApp Polling to `pio_app_serial_poll`

## 1. Objective & Scope
Switch background and interactive read-only serial `status` and `read` polling in `CockpitApp.tsx` and `SerialApp.tsx` from model-facing `pio_serial_monitor` to the app-only `pio_app_serial_poll` shim landed in `WO-11.1`, while preserving `pio_serial_monitor` for `start`, `stop`, `capture`, `health`, and `ontoolresult` synchronization, and update the React UI test suites (`cockpit.test.tsx`, `serial.test.tsx`, `hardening.test.tsx`).

## 2. Technical Specification

### 2.1 `apps/src/cockpit/CockpitApp.tsx`
1. In `fetchSerialStatus`, update `app.callServerTool` to invoke `name: "pio_app_serial_poll"` with `arguments: { action: "status", ...(projectDir ? { projectDir } : {}) }` (matching existing `projectDir.trim().length > 0` guard).
2. Keep `handleStartSerial` (`action: "start"`) and `handleStopSerial` (`action: "stop"`) invoking `name: "pio_serial_monitor"` (interactive user actions remain audited).

### 2.2 `apps/src/serial/SerialApp.tsx`
1. Switch all `action: "status"` and `action: "read"` calls (`pullSessionLines`, initial hydration `Promise.all`, and `handleRefresh`) to `name: "pio_app_serial_poll"`.
2. Keep `handleStart` (`action: "start"`), `handleStop` (`action: "stop"`), `capture`, `health`, and `ontoolresult` push synchronization anchored on `pio_serial_monitor`, and keep TX writes on `pio_serial_write`.

### 2.3 `apps/src/__tests__/cockpit.test.tsx`, `serial.test.tsx`, `hardening.test.tsx`
1. Update mock host `onToolCall` handlers and `host.toolCalls` expectations so `status` and `read` invocations match `pio_app_serial_poll` while preserving `pio_serial_monitor` `ontoolresult` sync and `start`/`stop`/`capture`/`health` assertions.
2. Verify zero runtime `dangerouslySetInnerHTML` in `apps/src/` and bundle size ceilings (`cockpit.html < 1.2 MB`, `serial.html < 950 KB`, `diagnostics.html < 950 KB`).

## 3. Verification & Acceptance
- Run `npm run agy:build && npx tsc --noEmit && npx eslint "src/agy/dispatch.ts" "src/agy/state/event-tracker.ts" "src/agy/tools/serial.ts" "src/agy/tools/app-only.ts" "src/agy/index.ts" && npm run agy:test`.
- Stamp receipt via `~/.local/bin/pa wo verify WO-11.2 --command 'npm run agy:build && npx tsc --noEmit && npx eslint "src/agy/dispatch.ts" "src/agy/state/event-tracker.ts" "src/agy/tools/serial.ts" "src/agy/tools/app-only.ts" "src/agy/index.ts" && npm run agy:test'`.

## Completion Report
_No completion report recorded._
