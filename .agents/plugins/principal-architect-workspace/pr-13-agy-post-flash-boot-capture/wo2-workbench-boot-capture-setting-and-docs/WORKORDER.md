---
schema_version: 1
wo_id: WO-13.2
pr_id: PR-13
title: Add Global Workbench boot capture default setting, update plugin docs for 29
  tools, and add Cockpit tests
complexity: standard
status: COMPLETED
allowed_files:
- apps/src/cockpit/types.ts
- apps/src/cockpit/CockpitApp.tsx
- apps/src/shared/styles.css
- plugins/pio-antigravity/rules/AGENTS.md
- plugins/pio-antigravity/skills/pio-antigravity/SKILL.md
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
verification_command: npm run agy:build && npx tsc --noEmit && npx eslint "src/agy/state/prefs-store.ts"
  "src/agy/tools/flash.ts" "src/agy/tools/app-only.ts" "src/agy/index.ts" && npm run
  agy:test
max_attempts: 5
max_structural_failures: 2
spec_hash: 4508ae4238e08234b1d6110650c2708d7f06eb2560f26b18d2a4ac7683251346
completion:
  status: COMPLETED
  attempt_num: 3
  receipt_id: rcpt_05d395b94b68
  commit_sha: 56941d179883dfb822705c2b779459b36ac0a364
  files_modified:
  - apps/src/__tests__/cockpit.test.tsx
  - apps/src/cockpit/CockpitApp.tsx
  - apps/src/cockpit/types.ts
  - apps/src/shared/styles.css
  - plugins/pio-antigravity/rules/AGENTS.md
  - plugins/pio-antigravity/skills/pio-antigravity/SKILL.md
  verification_summary: 'npm run agy:build && npx tsc --noEmit && npx eslint "src/agy/state/prefs-store.ts"
    "src/agy/tools/flash.ts" "src/agy/tools/app-only.ts" "src/agy/index.ts" && npm
    run agy:test: Duration  2.10s (transform 1.13s, setup 0ms, import 2.33s, tests
    2.85s, environment 1.55s)'
  out_of_scope_findings: []
  escalation_request: null
  decisions_made: []
  dead_ends: []
---

# WO-13.2 — Global Workbench Boot Capture Setting & Plugin Documentation (`29` Tools)

## 1. Objective & Scope
Expose the **Default post-flash boot capture** preference (`defaultBootCaptureSeconds`) inside Global PIO Workbench's Config panel (`CockpitApp.tsx`, hidden on Side Pane), update `apps/src/cockpit/types.ts` and `apps/src/shared/styles.css`, update `plugins/pio-antigravity/rules/AGENTS.md` and `plugins/pio-antigravity/skills/pio-antigravity/SKILL.md` to reflect `29` standard tools (`22` model + `7` app-only including `pio_app_serial_poll`) plus `PR-12`/`PR-13` behaviors, and add Cockpit React tests in `apps/src/__tests__/cockpit.test.tsx`.

## 2. Technical Specification

### 2.1 `apps/src/cockpit/types.ts`
1. Add `defaultBootCaptureSeconds?: number;` to `CockpitPrefs` with a house-style trailing comment.
2. In `parseCockpitPrefs(raw)`, parse `raw.defaultBootCaptureSeconds` when `typeof raw.defaultBootCaptureSeconds === "number" && Number.isFinite(raw.defaultBootCaptureSeconds) && raw.defaultBootCaptureSeconds >= 0 && raw.defaultBootCaptureSeconds <= 60`.

### 2.2 `apps/src/cockpit/CockpitApp.tsx` & `apps/src/shared/styles.css`
1. Inside `#cockpit-panel-config` in `CockpitApp.tsx`:
   - When `isGlobalSurface` is `true`, render a compact **Workbench Defaults** section/card (always visible on Global surface, including in `All Workspaces` mode when `projectContext` is absent) containing:
     - Label + `<select aria-label="Default post-flash boot capture">` whose value reflects `String(prefs.defaultBootCaptureSeconds ?? 5)`.
     - Standard options:
       - `0` -> `Off (0s — clean upload)`
       - `3` -> `3s`
       - `5` -> `5s (Default)`
       - `10` -> `10s`
       - `15` -> `15s`
       - `30` -> `30s`
       - Plus a dynamic `<option>` if `prefs.defaultBootCaptureSeconds` is another finite numeric value not in `{0, 3, 5, 10, 15, 30}` (e.g., `${customValue}s (Custom)`).
     - Concise hint noting that boot output writes to `.pio-mcp-workspace/logs/serial/<sessionId>.log` and per-call `pio_flash` arguments override this default.
   - On `<select>` change, parse `nextSeconds = Number(event.target.value)` (finite `0..60`), update `prefs` optimistically/immediately with `{ ...prev, defaultBootCaptureSeconds: nextSeconds }`, and call `pio_app_save_prefs({ defaultBootCaptureSeconds: nextSeconds })` (without overwriting `activeWorkspace` or `autoTrack`).
   - Do **NOT** render the **Workbench Defaults** section on Side Pane (`!isGlobalSurface`).
2. Add clean, compact styling classes in `apps/src/shared/styles.css` matching the existing `.agy-rack-section` / `.agy-config-grid` / `.agy-select` aesthetic while preserving strict CSP and keeping `cockpit.html` well under `1.2 MB` raw / `220 KiB` gzipped and `0` `dangerouslySetInnerHTML`.

### 2.3 `plugins/pio-antigravity/rules/AGENTS.md` & `plugins/pio-antigravity/skills/pio-antigravity/SKILL.md`
1. `plugins/pio-antigravity/rules/AGENTS.md`:
   - Update Flash & verify item to document `pio_flash`'s automatic in-process post-flash boot capture (`bootCaptureSeconds`, default `5s` or Global Workbench / `PIO_AGY_BOOT_CAPTURE_SECONDS` setting, `0` to skip, `startMonitorAfter: true` to keep the `AgySerialService` session open) into a separate `.pio-mcp-workspace/logs/serial/<sessionId>.log` spool log while keeping upload logs clean.
   - Update Surface & Log Fallback Awareness to document Global Workbench (`All Workspaces` default, workspace switcher, `Auto-track`, Workbench Defaults) vs. Side Pane (`aux_pane` conversation-fixed scoping).
2. `plugins/pio-antigravity/skills/pio-antigravity/SKILL.md`:
   - Update frontmatter/intro/heading tool count from **28** (`22` model + `6` app-only) to **29 standard tools (`22` model + `7` app-only)**.
   - Document `pio_app_serial_poll` under App-Only UI Plumbing (`7 App Tools`).
   - Update `pio_flash` bullet to describe unified `AgySerialService` post-flash boot capture (`bootCaptureSeconds` default `5s`, `0` to skip, separate serial spool log, `startMonitorAfter: true` keeps session open).
   - Update `pio_workbench` / Consolidated MCP Apps notes for Global (`All Workspaces` default + Workbench Defaults config) vs. Side Pane (`aux_pane` conversation-fixed) scoping.

### 2.4 `apps/src/__tests__/cockpit.test.tsx`
1. Add React tests verifying:
   - Global Cockpit (`{ serverTools: {} }`) renders **Default post-flash boot capture** in Config (including in `All Workspaces` mode), defaults to `"5"`, and saves `0` and `10` via `pio_app_save_prefs({ defaultBootCaptureSeconds })` without overwriting `activeWorkspace`.
   - Side Pane (`aux_pane`, without `serverTools`) does **NOT** render **Default post-flash boot capture** in Config.

## 3. Acceptance Criteria
- `npm run agy:build && npx tsc --noEmit && npx eslint "src/agy/state/prefs-store.ts" "src/agy/tools/flash.ts" "src/agy/tools/app-only.ts" "src/agy/index.ts" && npm run agy:test` exits 0 with all Node and UI tests passing.
- `cockpit.html` remains `< 1.2 MB` raw and `< 220 KiB` gzipped with `0` runtime `dangerouslySetInnerHTML` in `apps/src/`.
- No files outside `allowed_files` are modified.

## Completion Report
_(To be populated by Tier 3 Engineer via `pa wo verify WO-13.2`.)_
