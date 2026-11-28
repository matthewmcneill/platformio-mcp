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
status: PLANNED
approved_at: null
github_pr: null
work_orders: []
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

_(To be authored by Tier 2 Principal Architect in Part II before `pa pr approve-plan PR-13`.)_

## 4. Outcome & Session Log

_(To be updated upon audit and graduation.)_
