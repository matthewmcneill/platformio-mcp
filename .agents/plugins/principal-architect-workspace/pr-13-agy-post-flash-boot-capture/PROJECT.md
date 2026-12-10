---
schema_version: 1
charter:
  pr_id: PR-13
  programme_id: prog-pio-antigravity
  slug: pr-13-agy-post-flash-boot-capture
  title: Add unified AgySerialService post-flash boot capture, global default setting,
    and pio_flash schema/docs polish
  branch: feat/pr-13-agy-post-flash-boot-capture
  base_branch: feat/pr-12-agy-live-sync-and-surface-scoping
  depends_on:
  - PR-12
  allowed_modules:
  - src/agy/state/prefs-store.ts
  - src/agy/tools/flash.ts
  - src/agy/tools/app-only.ts
  - src/agy/index.ts
  - apps/src/cockpit/types.ts
  - apps/src/cockpit/CockpitApp.tsx
  - apps/src/shared/styles.css
  - plugins/pio-antigravity/rules/AGENTS.md
  - plugins/pio-antigravity/skills/pio-antigravity/SKILL.md
  - tests/agy/mvp-tools.test.ts
  - tests/agy/app-only-mvp.test.ts
  - tests/agy/server-core.test.ts
  - apps/src/__tests__/cockpit.test.tsx
  required_skills:
  - house-style-docs
  - mcp-app-development
  verification_floor:
  - npm run agy:build
  - npx tsc --noEmit
  - npx eslint "src/agy/state/prefs-store.ts" "src/agy/tools/flash.ts" "src/agy/tools/app-only.ts"
    "src/agy/index.ts"
  - npm run agy:test
  charter_locked: true
  charter_hash: 1caa9e2669c688c07c4eb9a1bb73ddd4ddb170238a875bb983a757c83b527898
status: GRADUATED
approved_at: '2026-11-28T23:30:49.884814Z'
github_pr: null
work_orders:
- id: WO-13.1
  slug: wo1-post-flash-boot-capture-backend
  title: Implement AgySerialService post-flash boot capture, 4-tier bootCaptureSeconds
    precedence, and pio_flash schema/text enrichment
  complexity: architect
  status: COMPLETED
  attempts: 3
  commit_sha: 56941d179883dfb822705c2b779459b36ac0a364
- id: WO-13.2
  slug: wo2-workbench-boot-capture-setting-and-docs
  title: Add Global Workbench boot capture default setting, update plugin docs for
    29 tools, and add Cockpit tests
  complexity: standard
  status: COMPLETED
  attempts: 3
  commit_sha: f7bfa104dfdb7c8ff9d0189d0223d1cc22fd5814
---

# PR-13 — Add unified AgySerialService post-flash boot capture, global default setting, and pio_flash schema/docs polish

## 1. PR Charter: Scope, Goals, & Non-Goals

### Goals
1. **Unified In-Process Post-Flash Boot Capture via `AgySerialService`**:
   - Always pass `startMonitorAfter: false` into `uploadFirmwareCore` and `uploadFilesystem` so the legacy disconnected `src/tools/monitor.ts` daemon is never spawned.
   - On foreground USB firmware upload success (and filesystem upload when explicitly requested), attach `AgySerialService` directly in-process using a 25 ms `/dev` port-readiness & USB-CDC re-enumeration retry loop (~3 s window, retrying transient open/reset-disconnect errors) and auto-resolving `monitor_speed` from `platformio.ini` (including `extends` inheritance and `[env]` defaults, fallback `115200`).
   - Keep upload logs 100% pure (`.pio-mcp-workspace/logs/upload/...log`) and capture redacted boot sequences into separate serial spool logs (`.pio-mcp-workspace/logs/serial/<sessionId>.log`).
   - Surface `bootLog`, `bootLogPath`, `serialSessionId`, `bootCaptureSeconds`, `bootBaudRate`, `monitorLeftOpen`, and optional non-fatal `bootCaptureNote` in `structuredContent` and model-facing `text` (`startMonitorAfter: true` keeps the `AgySerialService` session open; otherwise close it cleanly after capturing).
   - Surface `monitorSnippet` and `rawMonitorLogPath` in `pio_flash({ verify })` model-facing `text`.
2. **4-Tier Global Default Precedence (`defaultBootCaptureSeconds`)**:
   - Priority: (1) explicit `pio_flash` `bootCaptureSeconds` param (`0`..`60`, `0` disables capture) -> (2) if `startMonitorAfter === false`, `0` -> (3) `prefsStore.get().defaultBootCaptureSeconds` (`ui-prefs.json`) -> (4) `PIO_AGY_BOOT_CAPTURE_SECONDS` env var -> (5) built-in default `5` seconds.
3. **Schema Descriptions, Global Workbench UI Setting & Plugin Docs (`29` Tools)**:
   - Add `.describe(...)` annotations across `PioFlashInputSchema`, record `startMonitorAfter` & `bootCaptureSeconds` in `argsSummary`, expose **Default post-flash boot capture** in Global PIO Workbench's Config panel (`CockpitApp.tsx`, hidden on Side Pane), and update `AGENTS.md` + `SKILL.md` (`29` tools: `22` model + `7` app-only including `pio_app_serial_poll`, plus `PR-12`/`PR-13` behaviors).

### Non-Goals
- No edits to `src/core/`, `src/tools/`, `src/utils/`, `src/boards/`, `src/api/`, `src/index.ts`, or `web/`. Keep `PR-11` fail-closed audit containment and Minimal-Core-Mutation intact.

## 2. Architectural Requirements, Cross-PR Interfaces, & Required Skills/Tools

- **Backend Contracts (`src/agy/`)**:
  - `src/agy/state/prefs-store.ts`: Export `DEFAULT_BOOT_CAPTURE_SECONDS = 5`, `MAX_BOOT_CAPTURE_SECONDS = 60`, and `defaultBootCaptureSeconds?: number` in `UiPrefs` / `UiPrefsSchema`.
  - `src/agy/tools/app-only.ts`: Accept and persist `defaultBootCaptureSeconds` in `pio_app_save_prefs`.
  - `src/agy/tools/flash.ts`: Export `PioFlashDeps`, `resolveEffectiveBootCaptureSeconds`, `resolveMonitorBaudRate`, and updated `registerFlashTool(server, deps?)`; never allow serial attach errors/timeouts to fail a succeeded flash.
  - `src/agy/index.ts`: Pass `{ prefsStore: deps.prefsStore, serialService }` into `registerFlashTool`.
- **Frontend & Docs Contracts**:
  - `apps/src/cockpit/types.ts`, `apps/src/cockpit/CockpitApp.tsx`, `apps/src/shared/styles.css`.
  - `plugins/pio-antigravity/rules/AGENTS.md`, `plugins/pio-antigravity/skills/pio-antigravity/SKILL.md`.
  - Strict CSP (`default-src 'none'`, 0 runtime `dangerouslySetInnerHTML`, `cockpit.html < 1.2 MB` raw / `< 220 KiB` gzip).
- **Required Skills**: `house-style-docs`, `mcp-app-development`.

## 3. Implementation Plan & Work Order Breakdown

### Goal Description
Deliver `PR-13` (`feat/pr-13-agy-post-flash-boot-capture`) stacked on `feat/pr-12-agy-live-sync-and-surface-scoping` within the 13-file Charter boundary across two sequential Work Orders:
1. **`WO-13.1` (Unified `AgySerialService` Post-Flash Boot Capture & `pio_flash` Backend)**:
   - Export `DEFAULT_BOOT_CAPTURE_SECONDS = 5`, `MAX_BOOT_CAPTURE_SECONDS = 60`, and `defaultBootCaptureSeconds?: number` in [prefs-store.ts](src/agy/state/prefs-store.ts), and accept/persist `defaultBootCaptureSeconds` in [app-only.ts](src/agy/tools/app-only.ts).
   - Update [flash.ts](src/agy/tools/flash.ts) to export `PioFlashDeps`, `resolveEffectiveBootCaptureSeconds`, and `resolveMonitorBaudRate`, add `.describe(...)` annotations across `PioFlashInputSchema`, pass `startMonitorAfter: false` into legacy upload functions, attach `AgySerialService` in-process on foreground USB success (25 ms `/dev` port-readiness & USB-CDC re-enumeration retry, `monitor_speed` lookup from `platformio.ini`), bound redacted boot output (`bootLog` / `bootLogPath` / `serialSessionId` / `bootCaptureSeconds` / `bootBaudRate` / `monitorLeftOpen` / `bootCaptureNote`), honor `startMonitorAfter: true` to keep the session open, surface `monitorSnippet` & `rawMonitorLogPath` on `verify`, and keep upload logs pure.
   - Wire `{ prefsStore: deps.prefsStore, serialService }` in [index.ts](src/agy/index.ts) and add comprehensive Node tests in [mvp-tools.test.ts](tests/agy/mvp-tools.test.ts), [app-only-mvp.test.ts](tests/agy/app-only-mvp.test.ts), and [server-core.test.ts](tests/agy/server-core.test.ts).
2. **`WO-13.2` (Global Workbench Boot Capture Setting & Plugin Documentation)**:
   - Add `defaultBootCaptureSeconds?: number` to `CockpitPrefs` and `parseCockpitPrefs` in [types.ts](apps/src/cockpit/types.ts).
   - Render the **Workbench Defaults** (`Default post-flash boot capture`) selector inside `#cockpit-panel-config` on Global surface only (hidden on Side Pane) in [CockpitApp.tsx](apps/src/cockpit/CockpitApp.tsx) and [styles.css](apps/src/shared/styles.css), persisting changes via `pio_app_save_prefs`.
   - Update [AGENTS.md](plugins/pio-antigravity/rules/AGENTS.md) and [SKILL.md](plugins/pio-antigravity/skills/pio-antigravity/SKILL.md) to reflect **29 standard tools (`22` model + `7` app-only)**, `pio_app_serial_poll`, `PR-12` surface scoping, and `PR-13` post-flash boot capture, and add React tests in [cockpit.test.tsx](apps/src/__tests__/cockpit.test.tsx).

### Proposed Changes & Work Order Breakdown

| WO ID | Slug | Complexity | Scope Summary | Required Skills |
| :--- | :--- | :--- | :--- | :--- |
| `WO-13.1` | `wo1-post-flash-boot-capture-backend` | `architect` | `[MODIFY]` [prefs-store.ts](src/agy/state/prefs-store.ts), [flash.ts](src/agy/tools/flash.ts), [app-only.ts](src/agy/tools/app-only.ts), [index.ts](src/agy/index.ts), [mvp-tools.test.ts](tests/agy/mvp-tools.test.ts), [app-only-mvp.test.ts](tests/agy/app-only-mvp.test.ts), [server-core.test.ts](tests/agy/server-core.test.ts) | `house-style-docs`, `mcp-app-development` |
| `WO-13.2` | `wo2-workbench-boot-capture-setting-and-docs` | `standard` | `[MODIFY]` [types.ts](apps/src/cockpit/types.ts), [CockpitApp.tsx](apps/src/cockpit/CockpitApp.tsx), [styles.css](apps/src/shared/styles.css), [AGENTS.md](plugins/pio-antigravity/rules/AGENTS.md), [SKILL.md](plugins/pio-antigravity/skills/pio-antigravity/SKILL.md), [cockpit.test.tsx](apps/src/__tests__/cockpit.test.tsx) | `house-style-docs`, `mcp-app-development` |

### Verification Plan
1. Execute `WO-13.1` on stacked branch `pr-13-agy-post-flash-boot-capture/wo1-post-flash-boot-capture-backend` and verify with `~/.local/bin/pa wo verify WO-13.1`.
2. Execute `WO-13.2` on stacked branch `pr-13-agy-post-flash-boot-capture/wo2-workbench-boot-capture-setting-and-docs` and verify with `~/.local/bin/pa wo verify WO-13.2`.
3. Fast-forward `feat/pr-13-agy-post-flash-boot-capture`, verify `cockpit.html` size ceilings (`< 1.2 MB` raw, `< 220 KiB` gzip), `0` runtime `dangerouslySetInnerHTML`, `0` `tsc`/`eslint` errors, `npm run agy:test`, and the strictly 4-file Option-2 `src/core/` diff, complete Cold-Firewall Audit (`Step 6A`), and graduate `PR-13` (`Step 6B`).

## 4. Outcome & Session Log

_(To be updated upon audit and graduation.)_

<!-- pa:graduation-summary start -->
### Graduation Summary (`PR-13` / `pr-13-agy-post-flash-boot-capture` — `GRADUATED`)

- **Completed Date:** 2026-11-28
- **Graduation Mode:** `external`
- **Latest Audit:** Round 1 — `APPROVED` (`706a072b3624`)

| WO-ID | Status | Attempts | Commit SHA |
|---|---|---|---|
| WO-13.1 | COMPLETED | 3 | `8b687687bdfb` |
| WO-13.2 | COMPLETED | 3 | `56941d179883` |
<!-- pa:graduation-summary end -->
