---
schema_version: 1
charter:
  pr_id: PR-02
  programme_id: prog-pio-antigravity
  slug: pr-02-agy-cockpit-mvp
  title: Apps Single-File Build, Shared Bridge, Cockpit MVP & Unified Diagnostics
    (backtrace + size)
  branch: feat/pr-02-agy-cockpit-mvp
  base_branch: feat/pr-01-agy-server-foundation
  depends_on:
  - PR-01
  allowed_modules:
  - apps/**
  - src/agy/resources.ts
  - src/agy/tools/app-only.ts
  - src/agy/index.ts
  - tests/agy/**
  - package.json
  - vitest.config.ts
  required_skills:
  - mcp-app-development
  - house-style-docs
  verification_floor:
  - npm run agy:build
  - npx tsc --noEmit
  - npx eslint "src/agy/**/*.ts"
  - npm run agy:test
  - npx vitest run tests --exclude tests/mcp.test.ts --exclude tests/mcp-agent-smoke.test.ts
    --exclude tests/port-claim-concurrency.test.ts --exclude tests/cli-entrypoint.test.ts
    --exclude tests/codex-plugin-skills.test.ts
  charter_locked: true
  charter_hash: 604dd4ac4b30eb89f215020988b3365cfeb9542f83bdf78e961f6975e839eb94
status: GRADUATED
approved_at: '2026-11-26T15:52:58.802674Z'
github_pr: null
work_orders:
- id: WO-02.1
  slug: wo1-apps-scaffold-bridge
  title: Isolated apps Vite single-file workspace, shared bridge, theme, safe-ansi
    and vitest exclude
  complexity: architect
  status: COMPLETED
  attempts: 1
  commit_sha: 44f80cbc511b4679ab4fc65e5b47654ef637ecc1
- id: WO-02.2
  slug: wo2-cockpit-app
  title: PIO Workbench Cockpit MVP with responsive layout, live log tail, device rack
    and prefs
  complexity: architect
  status: COMPLETED
  attempts: 1
  commit_sha: 6836620b41c9f44b0960444fdd9eb58dfaa93ac6
- id: WO-02.3
  slug: wo3-diagnostics-mvp
  title: Unified Inline Diagnostics MVP (backtrace and size) plus pio_app_query_size_symbols
  complexity: standard
  status: COMPLETED
  attempts: 1
  commit_sha: 2e14a76bbfaa821c559953fdbb4266b09b0e812c
- id: WO-02.4
  slug: wo4-resource-bundle-gate
  title: UI resource bundle budget constants and strictly Node-only CI bundle gate
  complexity: mechanical
  status: COMPLETED
  attempts: 1
  commit_sha: e1d1c6f1d8ed5e022aedac3b2b7f731aa69d4f34
---

# PR-02 — Apps Single-File Build, Shared Bridge, Cockpit MVP & Unified Diagnostics (backtrace + size)

## 1. PR Charter: Scope, Goals, & Non-Goals

### Scope & Goals
Deliver **`PR-02` (`pr-02-agy-cockpit-mvp`)** on stacked branch `feat/pr-02-agy-cockpit-mvp` from `feat/pr-01-agy-server-foundation`, building the standalone single-file MCP Apps workspace (`apps/`), the shared concurrency-safe Antigravity host bridge, the **PIO Workbench Cockpit (`cockpit.html`)**, and the **Unified Inline Diagnostics (`diagnostics.html`) MVP** (`backtrace` + `size`) plus `pio_app_query_size_symbols`:

1. **Isolated `apps/` Single-File Vite Workspace & Shared Runtime (`WO-02.1`, `complexity: architect`)**:
   - Create `apps/` (`package.json`, committed `package-lock.json` (`B3`), `tsconfig.json`, `vite.config.ts` with Vite + React 18 + `@vitejs/plugin-react` + `vite-plugin-singlefile` + `@modelcontextprotocol/ext-apps` + Vitest `jsdom` for `apps/src/__tests__/`).
   - Add `apps/scripts/build-apps.mjs` building single-file self-contained HTML bundles (`apps/dist/cockpit.html`, `apps/dist/diagnostics.html`). Note: `apps/dist/` and `apps/node_modules/` are ignored by root `.gitignore` (`dist/` and `node_modules/`).
   - Add `"apps/**"` alongside `"web/**"` in root `vitest.config.ts` `exclude` so Vitest's `tests` substring filter does not run React/jsdom `apps/src/__tests__/` suites under root `node_modules`.
   - Update root `package.json` additive `agy:*` scripts only:
     - `"agy:build:apps": "npm --prefix apps run build"`
     - `"agy:build": "tsc && npm run agy:build:apps"`
     - `"agy:test": "PIO_AGY_REQUIRE_BUNDLES=1 vitest run tests/agy && npm --prefix apps test"`
     *(Also check/install `apps` dependencies via `npm --prefix apps ci` or `install` as needed during `WO-02.1`.)*
   - Build shared runtime under `apps/src/shared/`:
     - `bridge.ts`: `RpcQueue` enforcing `MAX_IN_FLIGHT = 4` (`maxBackground = 2`, interactive click priority over background delta polls, visibility-paused single-flight `pio_app_poll_delta` at `500 ms` active / `4,000 ms` idle), `openWorkspaceFile(app, absPath)` via `com.google.antigravity/toggle-aux-pane` (`tabType: "fileView"`) returning `boolean` so UI falls back gracefully when unavailable in `global` mode (`R2`), and capability-gated `canUpdateModelContext`, `attachModelContext`, `canSendMessage`, `sendChatMessage(app, text, target)`.
     - `theme.ts`: `useAgyHostContext` hook creating/connecting `App`, registering `ontoolinput`, `ontoolresult`, `ontoolcancelled`, `onhostcontextchanged` BEFORE `app.connect()`, calling `applyDocumentTheme()` + `applyHostStyleVariables()` after connect and on theme changes, and exposing `isGlobalSurface`.
     - `safe-ansi.tsx`: pure React ANSI SGR parser rendering safe `<span>` elements with **ZERO `dangerouslySetInnerHTML`** and bounded `\r` carriage-return handling.
     - `styles.css`: compact shared styles strictly using Antigravity CSS host variables (`--color-*`, `--font-sans`, `--font-mono`, `--border-radius-*`) with dark/light fallbacks and zero external font/CDN URLs.

2. **PIO Workbench Cockpit MVP (`apps/src/cockpit/**` -> `ui://pio-agy/cockpit/v1.html`, `WO-02.2`, `complexity: architect`)**:
   - Raw HTML bundle **`< 1.2 MB`** (`< 220 KB` gzip).
   - Supports both `aux_pane` (`< 720 px` compact mode) and `global` sidebar (`>= 720 px` wide split-pane mode) responsively via CSS container/media queries.
   - Auto-hydrates on mount with `{}` via single-flight `pio_app_snapshot`, keeps state synced via `pio_app_poll_delta`, and tracks live task updates when the agent re-invokes `pio_workbench({ projectDir, focus, taskId })` (`ontoolresult`).
   - Interactive controls: Task Stream with 30-line inline live log tail + **"Open Full Log"** (`openWorkspaceFile` with automatic fallback drawer reading redacted tails via `pio_app_read_log_tail` when `fileView` returns `false` in `global` views or out-of-workspace `SERVER_DATA_DIR` logs — `R2`), Hardware & Port Lock Status rack (`pio_devices` / snapshot devices + locks), Workspace selector persisting `activeWorkspace` & `openTabs` via `pio_app_save_prefs`.
   - **Option 2 Scope**: NO Policy, Approvals, Audit, or Automation panels/tabs in Cockpit.

3. **Unified Inline Diagnostics Shell MVP (`backtrace` + `size`) + `pio_app_query_size_symbols` (`WO-02.3`, `complexity: standard`)**:
   - Create `apps/src/diagnostics/**` -> `apps/dist/diagnostics.html` (`ui://pio-agy/diagnostics/v1.html`, raw HTML **`< 950 KB`**, `< 200 KB` gzip), routing on `structuredContent.widget`:
     - **`widget === "backtrace"`**: handles `pio_decode_backtrace` outputs (`mode: "backtrace"` with `frames[]`, `address`/`function`/`file`/`line`/`resolved`, `ok`; and `mode: "coredump"` summary/output). Displays exception/summary header, `elfSha256` / `matched_expected_elf` badge, resolved vs unresolved stack frames, clickable file jumps (`openWorkspaceFile` in `aux_pane`/inline, path copy fallback in `global`), *"Attach Frame"* (`attachModelContext`), and *"Investigate in Background"* (`sendChatMessage(..., "new")`), gated on host capabilities.
     - **`widget === "size"`**: handles `pio_size_report` outputs (section totals `.text`/`.rodata`/`.data`/`.bss`/Flash/RAM gauges, proportional symbol bars, ELF SHA-256 badge), plus live search filter, section selector, and pagination backed by **`pio_app_query_size_symbols`**.
   - Implement **`pio_app_query_size_symbols`** (`_meta: { ui: { visibility: ["app"] } }`) in `src/agy/tools/app-only.ts` (`registerMvpAppTools` / app registrar in `src/agy/index.ts`), delegating to `firmwareSizeReport`, filtering by `section` / case-insensitive `filter`, slicing `[offset, offset + limit)` under `< 128 KB`, and redacting secrets. Update `tests/agy/server-protocol.test.ts` & `tests/agy/app-only-mvp.test.ts` for **15 total tools** (`10` model + `5` app-only) and add `tests/agy/size-symbols.test.ts`.

4. **Bundle Resolution & Strictly Node-Only CI Bundle Gate (`WO-02.4`, `complexity: mechanical`)**:
   - Ensure `src/agy/resources.ts` seamlessly resolves built `apps/dist/cockpit.html` & `apps/dist/diagnostics.html` (while retaining placeholder HTML for `serial.html` until `PR-03` and supporting `PIO_AGY_APP_HTML_DIR`).
   - Add `tests/agy/ui-bundles.test.ts` (**strictly Node-only**, zero React/DOM imports — `B5`!): when `apps/dist` exists or `PIO_AGY_REQUIRE_BUNDLES=1`, assert `cockpit.html` (`< 1.2 MB`) and `diagnostics.html` (`< 950 KB`) load with `fromBundle: true`, MIME `text/html;profile=mcp-app`, valid HTML5 single-file output, zero external `http://`/`https://` script/link tags, and zero `dangerouslySetInnerHTML`. Gracefully skip missing-bundle assertions when `PIO_AGY_REQUIRE_BUNDLES` is unset so standalone upstream `vitest` runs pass without building `apps/`.

### Non-Goals (Deferred to `PR-03`–`PR-05` or Forbidden)
- **Zero edits** to `src/core/**`, `src/tools/**`, `src/utils/**`, `src/boards/**`, `src/api/**`, `src/index.ts`, `web/**`, or `plugins/platformio-mcp/**`.
- **Do not** build `apps/src/serial/**` (`serial.html`) or add `PR-03` model tools (`pio_boards`, `pio_serial_*`, etc.) — those belong to `PR-03`.
- **Do not** implement `partition`, `pin-audit`, `telemetry`, `pipeline`, or `devices` diagnostic views inside `diagnostics.html` yet — leave clean placeholder fallback for unknown future widgets; those 5 views belong to `PR-04`.
- **Do not** modify `src/utils/build-cache.ts` or `tests/codex-plugin-skills.test.ts`.

## 2. Architectural Requirements, Cross-PR Interfaces, & Required Skills/Tools

### Cross-PR & Internal Contracts
1. **Minimal-Core-Mutation Invariant**:
   - `git diff --name-only feat/pr-01-agy-server-foundation..HEAD -- src/core src/tools src/utils src/boards src/api src/index.ts web` MUST be empty (`0` files).
2. **Data Contracts Consumed From `PR-01` (`src/agy/tools/*.ts`)**:
   - **`pio_workbench` / `pio_app_snapshot`**: returns `{ activeProjectDir, workspaces, devices, commands, spoolers, lockState, prefs, revision, projectContext?, focus?, taskId? }`.
   - **`pio_app_poll_delta`**: input `{ projectDir?, sinceRevision, activeTaskId?, logCursor?, serialCursors? }`; returns `{ unchanged: true, revision }` OR `{ unchanged: false, revision, dirty, commands?, devices?, spoolers?, lockState?, workspaces?, lastWorkspaceDir?, recentActivity?, buildLogDelta?, nextLogCursor?, serialLogDeltas? }`.
   - **`pio_app_read_log_tail`**: input `{ taskId?, commandId?, projectDir?, logPath?, maxBytes? }`; returns `{ logPath, text, bytesReturned, truncated }` (`<= 128 KB`, secret-redacted).
   - **`pio_app_save_prefs`**: input `{ activeWorkspace?, autoTrack?, sourceFilter?, openTabs?, serialFilters? }`; returns `{ saved: true, updatedAt, prefs }`.
   - **`pio_decode_backtrace`**: returns `{ widget: "backtrace", mode: "backtrace" | "coredump", projectDir, ... }` (`frames[]` with `address`, `function`, `file`, `line`, `resolved` in backtrace mode; `output`/`stdout`/`summary`/`elfPath` in coredump mode).
   - **`pio_size_report`**: returns `{ widget: "size", projectDir, environment, symbolCount, memorySource, elf?, sections?, symbols?, files? }`.
   - **New `pio_app_query_size_symbols`**: `{ projectDir, environment, filter?, section?, offset?, limit?, expectedElfSha256? }` → `{ widget: "size", projectDir, environment, totalMatched, offset, limit, symbols, elfSha256? }` strictly `< 128 KB`, `_meta.ui.visibility: ["app"]`, `readOnlyHint: true`.
3. **Host Bridge, Concurrency, & Security Contracts (`apps/src/shared/`)**:
   - `RpcQueue`: strictly `<= 4` concurrent in-flight `callServerTool()` calls (`maxInFlight: 4`, `maxBackground: 2`). Background delta polling drops/deduplicates while a poll is already in flight or when `document.visibilityState === "hidden"`.
   - Strict CSP hygiene: `default-src 'none'`; zero external network requests, zero `eval`/`new Function`, zero `dangerouslySetInnerHTML`, zero unescaped HTML injection anywhere in `apps/src/`.
   - Tests split (`B5`): all UI component / DOM / `RpcQueue` / ANSI tests live under `apps/src/__tests__/*.test.ts*` (run by `npm --prefix apps test`); `tests/agy/*.test.ts` stays **100% Node-only**.
4. **Governance Rules (`B2` & `B3`)**:
   - ZERO `{a,b}` brace globs in any `WORKORDER.md` `allowed_files` or `PROJECT.md`. WO directories MUST match `^wo\d+[a-z]?-[a-z0-9-]+$`.
   - Tier 2 PA MUST commit `PROJECT.md` + `wo*/WORKORDER.md` (and any `.memory/` / `GEMINI.md` updates) BEFORE spawning each `pa-tier3-engineer` worker (`B3`).

### Required Skills & Verification Floor
- **Required Skills (`PR-02`)**: `mcp-app-development`, `house-style-docs`.
- **Verification Floor**:
  - `npm run agy:build`
  - `npx tsc --noEmit`
  - `npx eslint "src/agy/**/*.ts"`
  - `npm run agy:test`
  - `npx vitest run tests --exclude tests/mcp.test.ts --exclude tests/mcp-agent-smoke.test.ts --exclude tests/port-claim-concurrency.test.ts --exclude tests/cli-entrypoint.test.ts --exclude tests/codex-plugin-skills.test.ts`

## 3. Implementation Plan & Work Order Breakdown

### Goal Description
Deliver `PR-02` (`feat/pr-02-agy-cockpit-mvp`), introducing the isolated single-file React 18 + Vite MCP Apps workspace (`apps/`), the concurrency-bounded shared Antigravity bridge (`RpcQueue`, visibility-aware single-flight delta polling, `toggle-aux-pane` with `fileView` fallback, capability-gated chat/context actions, host theme sync, XSS-safe ANSI rendering), the **PIO Workbench Cockpit MVP** (`cockpit.html` `< 1.2 MB` raw / `< 220 KB` gzip), the **Unified Inline Diagnostics MVP** (`diagnostics.html` `< 950 KB` raw / `< 200 KB` gzip for `backtrace` + `size`), the `pio_app_query_size_symbols` app-only tool (bringing total raw `tools/list` to `15`: `10` model + `5` app-only), and the strictly Node-only CI bundle gate.

### Proposed Changes & Work Order Breakdown

| WO ID | Slug | Complexity | Scope Summary | Required Skills |
| :--- | :--- | :--- | :--- | :--- |
| `WO-02.1` | `wo1-apps-scaffold-bridge` | `architect` | `[NEW]` `apps/` workspace (`package.json`, `package-lock.json`, `tsconfig.json`, `vite.config.ts`, `scripts/build-apps.mjs`, HTML/entry stubs), `apps/src/shared/{bridge.ts,theme.ts,safe-ansi.tsx,styles.css}`, `apps/src/__tests__/{bridge.test.ts,safe-ansi.test.tsx}`; `[MODIFY]` `package.json` (`agy:*` scripts), `vitest.config.ts` (`apps/**` exclude), `tests/agy/server-protocol.test.ts` (script checks), `tests/agy/server-core.test.ts` (placeholder check when bundles built) | `mcp-app-development`, `house-style-docs` |
| `WO-02.2` | `wo2-cockpit-app` | `architect` | `[NEW]`/`[MODIFY]` `apps/src/cockpit/**` (`CockpitApp.tsx`, `main.tsx`, `types.ts`), `apps/src/shared/styles.css`, `apps/src/__tests__/cockpit.test.tsx`: responsive `aux_pane` (`< 720px`) & `global` (`>= 720px`) Cockpit MVP, single-flight `pio_app_snapshot` hydration, `pio_workbench` `ontoolresult` updates, delta sync + 30-line live ANSI tail, `openWorkspaceFile` with `pio_app_read_log_tail` drawer fallback, hardware/lock rack, `pio_app_save_prefs` persistence (zero Policy/Audit tabs) | `mcp-app-development`, `house-style-docs` |
| `WO-02.3` | `wo3-diagnostics-mvp` | `standard` | `[MODIFY]` `src/agy/tools/app-only.ts`, `src/agy/index.ts` (`pio_app_query_size_symbols` with `{ recordCommand: false, emitActivity: false }`); `[NEW]`/`[MODIFY]` `apps/src/diagnostics/**` (`DiagnosticsApp.tsx`, `BacktraceView.tsx`, `SizeView.tsx`, `main.tsx`, `types.ts`), `apps/src/shared/styles.css`, `apps/src/__tests__/diagnostics.test.tsx`, `tests/agy/{app-only-mvp.test.ts,mvp-tools.test.ts,server-protocol.test.ts,size-symbols.test.ts}` (15 tools) | `mcp-app-development`, `house-style-docs` |
| `WO-02.4` | `wo4-resource-bundle-gate` | `mechanical` | `[MODIFY]` `src/agy/resources.ts` (`APP_BUNDLE_MAX_BYTES` / `APP_BUNDLE_MAX_GZIP_BYTES`), `[NEW]` `tests/agy/ui-bundles.test.ts` (strictly Node-only CI bundle gate verifying MIME, single-file HTML5, CSP/script hygiene, raw/gzip ceilings, skipped cleanly when `PIO_AGY_REQUIRE_BUNDLES` unset & `apps/dist` absent), `[MODIFY]` `tests/agy/server-core.test.ts` | `mcp-app-development`, `house-style-docs` |

### Execution Order & Verification Plan
Sequential single-writer stacked Work Order branches (`pr-02-agy-cockpit-mvp/wo1-apps-scaffold-bridge` -> `wo2-cockpit-app` -> `wo3-diagnostics-mvp` -> `wo4-resource-bundle-gate`), committing PA specs and Stop-hook memory files cleanly prior to each Worker dispatch (`B3`), fast-forwarding `feat/pr-02-agy-cockpit-mvp` upon completion, and executing `charter.verification_floor` + Cold-Firewall Audit (`Step 6A`) before `pa pr graduate PR-02` (`Step 6B`).

## 4. Outcome & Session Log

<!-- pa:graduation-summary start -->
### Graduation Summary (`PR-02` / `pr-02-agy-cockpit-mvp` — `GRADUATED`)

- **Completed Date:** 2026-11-26
- **Graduation Mode:** `external`
- **Latest Audit:** Round 1 — `APPROVED` (`d33700c15159`)

| WO-ID | Status | Attempts | Commit SHA |
|---|---|---|---|
| WO-02.1 | COMPLETED | 1 | `44f80cbc511b` |
| WO-02.2 | COMPLETED | 1 | `6836620b41c9` |
| WO-02.3 | COMPLETED | 1 | `2e14a76bbfaa` |
| WO-02.4 | COMPLETED | 1 | `e1d1c6f1d8ed` |
<!-- pa:graduation-summary end -->

### Session Log
| Timestamp (UTC) | Event | Outcome / Ref |
|---|---|---|
| 2026-11-26T15:47Z | Boundary Escalation (`vitest.config.ts`) | `esc_8de2c7a82fd7` approved (`12ecc3e5`) |
| 2026-11-26T15:54Z | Plan Approved (`WO-02.1`..`WO-02.4`) | `44f80cbc` |
| 2026-11-26T16:11Z | `WO-02.1` Verified (`rcpt_f8b2b529a21e`) | `6836620b` |
| 2026-11-26T16:23Z | `WO-02.2` Verified (`rcpt_b3058e55a788`) | `2e14a76b` |
| 2026-11-26T16:39Z | `WO-02.3` Verified (`rcpt_4459ea39d7c1`) | `e1d1c6f1` |
| 2026-11-26T16:45Z | `WO-02.4` Verified (`rcpt_ffa88fd4a4a6`) | `a36e00d3` |
| 2026-11-26T16:52Z | Cold-Firewall Audit Round 1 — `APPROVED` | `2e5b220e` (audited `d33700c1`) |
| 2026-11-26T16:54Z | `PR-02` Graduated (`GRADUATED`) | `675fba0f` |
