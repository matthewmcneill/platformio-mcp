---
schema_version: 1
wo_id: WO-03.4
pr_id: PR-03
title: Serial Monitor Workbench single-file MCP App, placeholder test fix, and 3-bundle
  gate
complexity: architect
status: COMPLETED
allowed_files:
- apps/serial.html
- apps/src/serial/**
- apps/src/shared/styles.css
- apps/scripts/build-apps.mjs
- apps/vite.config.ts
- apps/src/__tests__/serial.test.tsx
- tests/agy/server-core.test.ts
- tests/agy/ui-bundles.test.ts
- tests/agy/server-protocol.test.ts
forbidden_files:
- src/**
- web/**
- plugins/**
- package.json
- vitest.config.ts
- apps/src/cockpit/**
- apps/src/diagnostics/**
- apps/src/shared/bridge.ts
- apps/src/shared/theme.ts
- apps/src/shared/safe-ansi.tsx
- tests/agy/mvp-tools.test.ts
- tests/agy/app-only-mvp.test.ts
required_skills:
- house-style-docs
- mcp-app-development
- embedded-systems
verification_command: npm run agy:build && npx tsc --noEmit && npx eslint "src/agy/**/*.ts"
  && npm run agy:test
max_attempts: 5
max_structural_failures: 2
spec_hash: 2fa7779bda04e3483fd7faeb091d7a1d892b1924d2e0e49dd0420e44c95c5ac7
completion:
  status: COMPLETED
  attempt_num: 1
  receipt_id: rcpt_4a091e29df30
  commit_sha: bf6367dead77e808c749f2d03584e08acdc563d2
  files_modified:
  - apps/scripts/build-apps.mjs
  - apps/serial.html
  - apps/src/__tests__/serial.test.tsx
  - apps/src/serial/SerialApp.tsx
  - apps/src/serial/main.tsx
  - apps/src/serial/types.ts
  - apps/src/shared/styles.css
  - apps/vite.config.ts
  - tests/agy/server-core.test.ts
  - tests/agy/server-protocol.test.ts
  - tests/agy/ui-bundles.test.ts
  verification_summary: 'npm run agy:build && npx tsc --noEmit && npx eslint "src/agy/**/*.ts"
    && npm run agy:test: Duration  1.65s (transform 891ms, setup 0ms, import 1.99s,
    tests 1.88s, environment 1.72s)'
  out_of_scope_findings: []
  escalation_request: null
  decisions_made: []
  dead_ends: []
---

# WO-03.4 — Serial Monitor Workbench Single-File App & Protocol/Bundle Gate

## 1. Objective & Scope
Create the **Serial Monitor Workbench** single-file MCP App (`apps/serial.html`, `apps/src/serial/**`), register `"serial"` in `apps/scripts/build-apps.mjs` (`apps/dist/serial.html`, `< 950 KB` raw & `< 190 KB` gzip), fix the `PR-02` placeholder-absence assertion in `tests/agy/server-core.test.ts` (lines 311–325) so tests remain deterministic now that `serial.html` is built on disk, and verify all **3 built single-file HTML bundles** + **28 tools** across `tests/agy/ui-bundles.test.ts`, `tests/agy/server-protocol.test.ts`, and `apps/src/__tests__/serial.test.tsx`.

## 2. Technical Specification

### 2.1 Skills, CSP & Security Rules
- Read `/Users/mcneillm/Documents/Projects/platformio-mcp/.agents/skills/house-style-docs/SKILL.md`, `/Users/mcneillm/.gemini/antigravity/builtin/skills/mcp-app-development/SKILL.md`, and `/Users/mcneillm/Documents/Projects/platformio-mcp/.agents/skills/embedded-systems/SKILL.md` before coding.
- Strictly zero `dangerouslySetInnerHTML`, zero `eval(`/`new Function(`, zero external `http(s)://` URLs anywhere in `apps/serial.html`, `apps/src/serial/**`, or `apps/dist/serial.html`.
- `apps/dist/serial.html` MUST be strictly `< 950,000` bytes raw and `< 190 * 1024` bytes (`190 KiB`) gzip.

### 2.2 Serial Monitor Workbench App (`apps/serial.html`, `apps/src/serial/**`, `apps/src/shared/styles.css`)
Create `apps/serial.html`, `apps/src/serial/main.tsx`, `apps/src/serial/types.ts`, and `apps/src/serial/SerialApp.tsx` (styled cleanly with shared host CSS variables in `apps/src/shared/styles.css`):
1. **Connection & Session Hydration (`useAgyHostContext` + `RpcQueue` + `createDeltaPoller`)**:
   - Uses `useAgyHostContext({ appInfo: { name: "PIO Serial", version: "1.0.0" } })`, one `RpcQueue` (`MAX_IN_FLIGHT = 4`, `MAX_BACKGROUND = 2`), and `createDeltaPoller`.
   - On mount, hydrates seamlessly on `{}` via `pio_app_snapshot({})` + `pio_serial_monitor({ action: "status" })`, and syncs whenever `ontoolresult` pushes a `pio_serial_monitor` result (`session`, `sessions`, `lines`, `cursor`, `nextCursor`, `spoolLogPath`, `devices`, `prefs`, `projectDir`).
   - Session control bar: port selector (from connected `devices` + active sessions), baud rate selector (`115200` default, common rates), **Start** (`pio_serial_monitor({ action: "start", projectDir, port, baudRate })`), **Stop** (`pio_serial_monitor({ action: "stop", sessionId })`), **Refresh** (`pio_serial_monitor({ action: "status" })`).
2. **Monotonic Line-Cursor Streaming**:
   - Tracks `cursor` (`number`) and `droppedLines` per `sessionId`.
   - Uses `createDeltaPoller` (`serialCursors: { [sessionId]: cursor }`) AND falls back/polishes incremental reads via `pio_serial_monitor({ action: "read", sessionId, cursor })` cleanly so lines append monotonically (`MAX_SERIAL_LINES = 2000` ring on UI) without duplicate lines or cursor backwards jumps. Shows `"Dropped N old line(s)"` badge when `droppedLines > 0` / `truncated: true`.
3. **Per-Port Regex Filter Persisted via `pio_app_save_prefs`**:
   - Filter input box matching ANSI-stripped line text against a case-insensitive `RegExp` (gracefully showing an inline filter syntax warning if invalid regex without crashing).
   - Loads initial filter from `prefs.serialFilters[activePort]` when switching ports/sessions, and persists edits via `pio_app_save_prefs({ serialFilters: { ...prefs.serialFilters, [activePort]: pattern } })` (`enqueueInteractive`).
4. **Line Selection → "Attach Lines" & "Decode Backtrace"**:
   - Render each visible line safely via `parseAnsiLines(line)` → React `<span>` nodes (ZERO `dangerouslySetInnerHTML`) with a clickable line checkbox / selection state (`selectedIndices`, *"Clear Selection"*, *"Select Visible"*).
   - **"Attach Lines"** button (gated by `canUpdateModelContext(app)`): calls `attachModelContext(app, { content: [{ type: "text", text: formattedSelectedLines }] })`.
   - **"Decode Backtrace"** button: when `projectDir` and `environment` (from active projectContext/session) are known, invokes `pio_decode_backtrace({ projectDir, environment, text: selectedText })` via `queue.enqueueInteractive` and displays decoded frame summary (plus optional *"Ask Agent"* via `sendChatMessage` when `canSendMessage(app)` and environment is unavailable or user requests further diagnosis).
5. **Collapsible TX Console (`pio_serial_write`)**:
   - Expand/collapse toggle button for TX console containing command input, `appendNewline` checkbox (default `true`), and **Send** button calling `pio_serial_write({ sessionId, data, appendNewline })` via `queue.enqueueInteractive` (disabled unless an active open `sessionId` exists).
6. **"Open Spool File" (`openWorkspaceFile` + `pio_app_read_log_tail` fallback)**:
   - **"Open Spool File"** button calling `openWorkspaceFile(app, spoolLogPath)` on `.pio-mcp-workspace/logs/serial/<sessionId>.log`. If `openWorkspaceFile` returns `false`, automatically calls `pio_app_read_log_tail({ projectDir, logPath: spoolLogPath })` and displays the redacted tail in an inline spool drawer!

### 2.3 Build Registration (`apps/scripts/build-apps.mjs`, `apps/vite.config.ts`)
- Add `"serial"` to `BUNDLES` in `apps/scripts/build-apps.mjs`:
  - `name: "serial"`, `entryHtml: path.join(APPS_ROOT, "serial.html")`, `outputHtml: path.join(DIST_DIR, "serial.html")`, `maxRawBytes: 950_000`, `maxGzipBytes: 190 * 1024`.
- Ensure `apps/vite.config.ts` works cleanly with all 3 entrypoints if invoked directly (keep single-file build behavior intact).

### 2.4 Placeholder Test Fix & Full 3-Bundle / 28-Tool Tests (`tests/agy/**`, `apps/src/__tests__/serial.test.tsx`)
- **`tests/agy/server-core.test.ts` (lines 311–325)**:
  - Fix the placeholder fallback test (`loadAppHtml("serial")`) so it no longer assumes `apps/dist/serial.html` is absent from disk: stub `PIO_AGY_APP_HTML_DIR` to a non-existent temp subdir AND spy/mock `fs.statSync` (or mock `fs.statSync` throwing ENOENT for `apps/dist/serial.html` during the placeholder sub-case, restoring immediately after) while also testing empty-file fallback in `overrideDir` and asserting `loadAppHtml("serial")` resolves from disk when `apps/dist/serial.html` exists!
- **`tests/agy/ui-bundles.test.ts`**:
  - Update for all 3 built bundles (`cockpit`, `diagnostics`, `serial`):
    - Mock `fs.statSync` cleanly for the placeholder fallback unit test.
    - Require `hasCockpit`, `hasDiagnostics`, and `hasSerial` when `PIO_AGY_REQUIRE_BUNDLES=1`.
    - Assert `serial.html` raw size `< 950_000` bytes and gzip size `< 190 * 1024` bytes (and `< APP_BUNDLE_MAX_GZIP_BYTES.serial`), valid HTML5, zero external `http(s)://`, and `readResource({ uri: UI_URIS.serial })` returns MIME `text/html;profile=mcp-app` + strict CSP `{}`.
- **`tests/agy/server-protocol.test.ts`**:
  - Verify `readResource({ uri: UI_URIS.serial })` returns the built `serial.html` bundle (not the `"Bundle pending"` placeholder) alongside `cockpit.html`, `diagnostics.html`, and all **28 tools (`22` model + `6` app-only)**.
- **`apps/src/__tests__/serial.test.tsx`**:
  - Comprehensive React Testing Library + jsdom + `MockHostTransport` test covering: `{}` startup hydration, `pio_serial_monitor` `ontoolresult`, monotonic cursor streaming (`pio_app_poll_delta`), per-port regex filtering + `pio_app_save_prefs`, line selection -> `"Attach Lines"` (`updateModelContext`) & `"Decode Backtrace"` (`pio_decode_backtrace`), collapsible TX console (`pio_serial_write`), `"Open Spool File"` (`toggle-aux-pane` + `pio_app_read_log_tail` fallback), and zero `dangerouslySetInnerHTML`.

## 3. Verification & Acceptance
- Run `npm run agy:build && npx tsc --noEmit && npx eslint "src/agy/**/*.ts" && npm run agy:test` cleanly.
- Verify `apps/dist/serial.html` `< 950 KB` raw and `< 190 KB` gzip, `cockpit.html` `< 1.2 MB`, `diagnostics.html` `< 950 KB`.
- Run `~/.local/bin/pa wo verify WO-03.4` upon completion.

## Completion Report
_No completion report recorded._
