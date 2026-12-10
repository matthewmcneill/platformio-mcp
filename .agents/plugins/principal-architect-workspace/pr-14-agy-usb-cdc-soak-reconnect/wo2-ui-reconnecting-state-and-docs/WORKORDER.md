---
schema_version: 1
wo_id: WO-14.2
pr_id: PR-14
title: Add SerialApp & CockpitApp reconnecting state UX, fold Has logs serial task
  test, and update plugin docs
complexity: standard
status: COMPLETED
allowed_files:
- apps/src/serial/types.ts
- apps/src/serial/SerialApp.tsx
- apps/src/cockpit/types.ts
- apps/src/cockpit/CockpitApp.tsx
- plugins/pio-antigravity/rules/AGENTS.md
- plugins/pio-antigravity/skills/pio-antigravity/SKILL.md
- apps/src/__tests__/serial.test.tsx
- apps/src/__tests__/cockpit.test.tsx
forbidden_files:
- src/**
- tests/**
- web/**
- docs/**
- package.json
- vitest.config.ts
required_skills:
- house-style-docs
- mcp-app-development
verification_command: npm run agy:build && npx tsc --noEmit && npm run agy:test
max_attempts: 5
max_structural_failures: 2
spec_hash: 1c6cf176b11a818a01dfe2b7d7d5c13a0b41670472a586d7f39293c6a3b770a1
completion:
  status: COMPLETED
  attempt_num: 1
  receipt_id: rcpt_e949f2b7a373
  commit_sha: 0f2a749f65b333ca51777c700d1e8bb79ab8fa75
  files_modified:
  - apps/src/__tests__/cockpit.test.tsx
  - apps/src/__tests__/serial.test.tsx
  - apps/src/cockpit/CockpitApp.tsx
  - apps/src/cockpit/types.ts
  - apps/src/serial/SerialApp.tsx
  - apps/src/serial/types.ts
  - plugins/pio-antigravity/rules/AGENTS.md
  - plugins/pio-antigravity/skills/pio-antigravity/SKILL.md
  verification_summary: 'npm run agy:build && npx tsc --noEmit && npm run agy:test:
    Duration  1.86s (transform 854ms, setup 0ms, import 1.69s, tests 2.60s, environment
    1.54s)'
  out_of_scope_findings: []
  escalation_request: null
  decisions_made: []
  dead_ends: []
---

# WO-14.2 — Serial & Cockpit `"reconnecting"` State UX, Stashed Cockpit Test Fold-In & Plugin Documentation

## 1. Objective & Scope
Update the Serial Monitor Workbench (`SerialApp.tsx`) and PIO Workbench Cockpit (`CockpitApp.tsx`) to support `state: "reconnecting"` and mid-soak macOS `/dev/cu.usbmodem*` port drift, fold in the stashed `Has logs` `pio_serial_monitor` test in `apps/src/__tests__/cockpit.test.tsx` (from `git stash` entry `pr14-fold-serial-has-logs`), add React UI tests for `"reconnecting"` in both apps, and document soak `autoReconnect`, non-resetting DTR/RTS re-open, and pre-upload `pio_flash` session release in `AGENTS.md` (`< 4 KB`) and `SKILL.md`.

## 2. Technical Specification

### 2.1 Stashed Working-Tree Fold-In Guardrail (`pr14-fold-serial-has-logs`)
- Inspect ONLY `apps/src/__tests__/cockpit.test.tsx` from the stash entry matching `pr14-fold-serial-has-logs` using `git stash list` and `git stash show -p <stashRef> -- apps/src/__tests__/cockpit.test.tsx`.
- **NEVER** run `git stash pop` or `git stash apply` across the entire stash (which would touch `src/` and `tests/` files outside `WO-14.2`'s `allowed_files`!).

### 2.2 `apps/src/serial/types.ts` & `apps/src/serial/SerialApp.tsx`
1. `apps/src/serial/types.ts`:
   - Add `autoReconnect?: boolean;` and `reconnectCount?: number;` (plus optional `lastDisconnectedAt?: string;`) with concise house-style trailing comments to `SerialSessionDescriptor` (and `SerialMonitorPayload` when present on top-level `start`/`read` payloads).
   - Parse `autoReconnect` (when `typeof raw.autoReconnect === "boolean"`), `reconnectCount` (when `typeof raw.reconnectCount === "number" && Number.isFinite(raw.reconnectCount)`), and `lastDisconnectedAt` (when `typeof raw.lastDisconnectedAt === "string"`) in `normalizeSessionDescriptor` and `parseSerialMonitorPayload`.
2. `apps/src/serial/SerialApp.tsx`:
   - Update `pickPreferredSessionId` to prefer active sessions (`s.state === "open" || s.state === "reconnecting"`).
   - Update `getSessionBadgeClass`: return `"agy-badge--warning"` when `state === "reconnecting"`.
   - Distinguish:
     - `const isSessionOpen = activeSession?.state === "open";` (strictly required for UART **TX Console** input, newline checkbox, and **Send** button)
     - `const isSessionReconnecting = activeSession?.state === "reconnecting";`
     - `const isSessionActive = isSessionOpen || isSessionReconnecting;`
   - Keep **Stop** enabled (`disabled={!isConnected || busyAction !== null || !isSessionActive}`) and keep **Start** and **Baud** disabled while `isSessionActive` is `true` so users can cancel an active reconnect loop without accidentally starting a duplicate session.
   - In `handleDelta` (`delta.dirty?.logs` fallback pull) and `handlePortChange`, treat `state === "open" || state === "reconnecting"` as active.
   - In `applyMonitorPayload`: when `resolvedSession?.path` updates for the currently selected session (e.g. macOS suffix drift `/dev/cu.usbmodem101` -> `/dev/cu.usbmodem102`), update `selectedPort` to `resolvedSession.path` so the Port selector and header badge reflect the re-enumerated port automatically!
   - In the **TX Console** header bar:
     - Render badge class `isSessionOpen ? "agy-badge--success" : isSessionReconnecting ? "agy-badge--warning" : ""`
     - Render badge text `isSessionOpen ? "Session Open" : isSessionReconnecting ? "Reconnecting..." : "No Open Session"`.

### 2.3 `apps/src/cockpit/types.ts` & `apps/src/cockpit/CockpitApp.tsx`
1. `apps/src/cockpit/types.ts`:
   - Add `autoReconnect?: boolean;` and `reconnectCount?: number;` (plus optional `lastDisconnectedAt?: string;`) to `CockpitSerialSession` and parse them in `normalizeSerialSession`.
2. `apps/src/cockpit/CockpitApp.tsx`:
   - In the **Serial Sessions** section of Hardware Rack (`#cockpit-panel-devices`):
     - Compute `const isActive = session.state === "open" || session.state === "authorizing" || session.state === "reconnecting";`.
     - Render badge class `session.state === "reconnecting" ? "agy-badge--warning" : isActive ? "agy-badge--success" : ""`.
     - Keep **Stop Serial** rendered and enabled whenever `isActive` is `true`.
   - In `spoolerEntries` session matching, also include `s.state === "reconnecting"` alongside `"open"` and `"authorizing"`.

### 2.4 `plugins/pio-antigravity/rules/AGENTS.md` & `plugins/pio-antigravity/skills/pio-antigravity/SKILL.md`
1. `plugins/pio-antigravity/rules/AGENTS.md`:
   - Concisely update items `3. Flash & verify` and `4. Serial workbench` to note automatic pre-upload `AgySerialService` session release in `pio_flash` and default `autoReconnect` mid-soak USB-CDC recovery (re-attaching across ESP32-S3/C3 resets and macOS `/dev/cu.usbmodem*` drift matched by `VID:PID + SER` into a single `<sessionId>.log` spool file without DTR/RTS re-open resets).
   - **Strict budget**: Keep `plugins/pio-antigravity/rules/AGENTS.md` strictly `< 4 KB` (`< 4096` bytes) with **zero** YAML frontmatter!
2. `plugins/pio-antigravity/skills/pio-antigravity/SKILL.md`:
   - Document `autoReconnect` (default `true` on `pio_serial_monitor` `start` and `pio_flash` `startMonitorAfter: true`), single `<sessionId>.log` continuity across mid-soak USB-CDC resets & macOS `/dev/cu.usbmodem*` suffix drift (`VID:PID + SER` matching, non-resetting DTR/RTS re-open), `"reconnecting"` status, and automatic pre-upload session release in `pio_flash`.

### 2.5 Tests (`apps/src/__tests__/serial.test.tsx` & `apps/src/__tests__/cockpit.test.tsx`)
1. `apps/src/__tests__/cockpit.test.tsx`:
   - Fold in the stashed test `"keeps pio_serial_monitor session commands with spool logPaths visible under Has logs and loads their log tail"`.
   - Add a Hardware Rack test verifying a `state: "reconnecting"` serial session renders the `"agy-badge--warning"` badge and keeps **Stop Serial** enabled and wired to `pio_serial_monitor({ action: "stop", sessionId })`.
2. `apps/src/__tests__/serial.test.tsx`:
   - Add tests verifying `SerialApp` with `state: "reconnecting"`:
     - Renders `"agy-badge--warning"` session badge and `"Reconnecting..."` in the TX Console bar.
     - Keeps **Stop** enabled while disabling **Start**, **Baud**, and **TX Console** input/Send until `state: "open"` resumes.
     - Updates displayed active port path seamlessly when a status/read payload reports macOS port drift (`/dev/cu.usbmodem101` -> `/dev/cu.usbmodem102`) for the same `sessionId` while preserving buffered lines and monotonic cursor.

## 3. Acceptance Criteria
- `npm run agy:build && npx tsc --noEmit && npm run agy:test` exits 0 with all Node and React tests passing.
- `plugins/pio-antigravity/rules/AGENTS.md` is `< 4096` bytes with zero YAML frontmatter.
- Single-file UI bundles remain within size ceilings (`cockpit.html < 1.2 MB`, `serial.html < 950 KB`, `diagnostics.html < 950 KB` raw) with `0` runtime `dangerouslySetInnerHTML`.
- No files outside `allowed_files` are modified.

## Completion Report
_(To be populated by Tier 3 Engineer via `pa wo verify WO-14.2`.)_
