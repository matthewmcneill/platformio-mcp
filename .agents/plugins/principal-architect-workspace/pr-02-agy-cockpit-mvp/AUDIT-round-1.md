---
schema_version: 1
pr_id: PR-02
github_pr: null
audit_round: 1
head_sha: d33700c15159ae7a96c8aaa76f29706d8eeb8215
auditor_harness: antigravity
verdict: APPROVED
findings:
- id: NON-BLOCKING-1
  axis: test_quality
  file_path: tests/agy/ui-bundles.test.ts
  line_range: L71-L98
  summary: Built-bundle assertions verify DOCTYPE, </html>, and double-quoted <script
    src="http/<link href="http absence, omitting explicit bundle assertions for inline
    <script, single-quoted external tags, eval(, and new Function(.
  remediation: Extend tests/agy/ui-bundles.test.ts during PR-05 hardening (CSP static
    checks) to assert inline <script presence, regex external <script>/<link> tag
    rejection across single/double quotes, and zero eval( / new Function( in apps/dist/*.html
    (apps/scripts/build-apps.mjs already enforces source hygiene).
---

<!-- pa:audit pr_id=PR-02 round=1 head_sha=d33700c15159ae7a96c8aaa76f29706d8eeb8215 verdict=APPROVED blocking=0 major=1 minor=0 -->

**Audit Verdict:** APPROVED (0 blocking, 1 non-blocking)

# Cold-Firewall Audit Report — PR-02 (Round 1)


## Verdict & Summary

**Verdict: `APPROVED`** at `HEAD` SHA `d33700c15159ae7a96c8aaa76f29706d8eeb8215` on branch `feat/pr-02-agy-cockpit-mvp` (base: `feat/pr-01-agy-server-foundation`).

The cumulative `PR-02` diff satisfies all requirements in `PROGRAM.md` (`prog-pio-antigravity`), the locked Part I `PR Charter` (`charter_hash: 604dd4ac4b30eb89f215020988b3365cfeb9542f83bdf78e961f6975e839eb94`), and `docs/pio-antigravity-design-spec.md`. The Minimal-Core-Mutation (Option 2) invariant holds with zero changes to core/tool/web/legacy-plugin directories, both single-file bundles build cleanly well beneath raw and gzip ceilings, `pio_app_query_size_symbols` honors `{ recordCommand: false, emitActivity: false }` and `< 128 KB` bounds, and all Node-only and jsdom verification gates pass.


## 5-Axis Evaluation

1. **`spec_alignment` (PASS)**:
   - **Isolated `apps/` Single-File Workspace (`WO-02.1`)**: `apps/package.json`, committed `apps/package-lock.json`, `apps/tsconfig.json` (strict TS), `apps/vite.config.ts` (`react()`, `viteSingleFile()`, jsdom test env), and `apps/scripts/build-apps.mjs` build `apps/dist/cockpit.html` and `apps/dist/diagnostics.html` cleanly without Ant Design, Socket.IO, or Tailwind. Root `vitest.config.ts` excludes `"apps/**"` alongside `"web/**"`, and root `package.json` adds only `agy:build:apps`, `agy:build`, and `agy:test`.
   - **Shared Bridge, Theme & ANSI Runtime (`apps/src/shared/`)**: `bridge.ts` implements `RpcQueue` (`MAX_IN_FLIGHT = 4`, `MAX_BACKGROUND_IN_FLIGHT = 2`, interactive priority ahead of background queue), `createDeltaPoller` (`500 ms` active / `4,000 ms` idle after 6 unchanged polls, single-flight coalescing, visibility pause/resume), `pathToFileUri` + `openWorkspaceFile` (`com.google.antigravity/toggle-aux-pane` `fileView`), and capability gates (`canUpdateModelContext`, `attachModelContext`, `canSendMessage`, `sendChatMessage` with `target: "new"`). `theme.ts` (`useAgyHostContext`) registers all handlers before `app.connect()`, applies `applyDocumentTheme()` + `applyHostStyleVariables()`, and computes `isGlobalSurface`. `safe-ansi.tsx` parses ANSI SGR styles, `
`, and standalone `
` overwrites into pure React `<span>` elements. `styles.css` relies strictly on host CSS variables with dark/light fallbacks.
   - **PIO Workbench Cockpit MVP (`apps/src/cockpit/`)**: Supports responsive `aux_pane` (`< 720 px` tabs) and `global` (`>= 720 px` split-pane) layouts, single-flight `pio_app_snapshot({})` hydration, `pio_workbench` `ontoolresult` sync, `pio_app_poll_delta` state/log delta merges, 30-line live ANSI tailing, `"Open Full Log"` (`openWorkspaceFile` with automatic `pio_app_read_log_tail` drawer fallback), hardware/spooler/lock rack, and eager `pio_app_save_prefs` + snapshot refresh.
   - **Unified Inline Diagnostics MVP + `pio_app_query_size_symbols` (`WO-02.3`)**: `DiagnosticsApp.tsx` switches on `structuredContent.widget` across `backtrace` (`BacktraceView.tsx` covering `backtrace` and `coredump` modes, `elfSha256`/`artifactIdentity`, clickable `file:line` jumps + copy fallback, capability-gated *"Attach Frame"* & *"Investigate in Background"*), `size` (`SizeView.tsx` with Flash/RAM gauges/estimates, section bars, `topFiles`, debounced search/section/pagination backed by `pio_app_query_size_symbols`, clickable source paths + copy fallback), and clean placeholder fallback for deferred widgets. `src/agy/tools/app-only.ts` registers `pio_app_query_size_symbols` (`_meta.ui.visibility: ["app"]`, `readOnlyHint: true`, section normalization, substring filter, pagination, redaction, `< 128 KB` ceiling).
   - **Bundle Ceilings & Node-Only Gate (`WO-02.4`)**: `src/agy/resources.ts` exports `APP_BUNDLE_MAX_BYTES` and `APP_BUNDLE_MAX_GZIP_BYTES`, resolving `cockpit.html` & `diagnostics.html` with `fromBundle: true` while leaving `serial.html` on CSP-clean placeholder (`fromBundle: false`).

2. **`invariants` (PASS)**:
   - `git diff --name-only feat/pr-01-agy-server-foundation..HEAD -- src/core src/tools src/utils src/boards src/api src/index.ts web plugins/platformio-mcp` returned `0` files; `git diff --name-only feat/fast-direct-upload-bootloop-catch..HEAD -- src/core src/tools src/utils src/boards src/api src/index.ts web` contains strictly the 4 authorized Option-2 files (`src/core/action-dispatcher.ts`, `src/core/policy/bypass.ts`, `src/core/policy/load-policy.ts`, `src/core/policy/revision-guard.ts`).
   - `pio_app_query_size_symbols` enforces `{ recordCommand: false, emitActivity: false }` (verified by code inspection and `tests/agy/size-symbols.test.ts` spying on `registerCommand`, `updateCommandStatus`, `portalEvents`, and `tracker.getRevision()`).
   - `RpcQueue` guarantees `<= 4` total in-flight and `<= 2` background in-flight; `createDeltaPoller` pauses when hidden and coalesces overlapping polls; `openWorkspaceFile` falls back to `pio_app_read_log_tail`.
   - Exact built bundle sizes measured via Node `fs.readFileSync` + `zlib.gzipSync`:
     - `apps/dist/cockpit.html`: `650,463` bytes (`635.2 KiB`) raw `< 1,200,000` bytes; `169,749` bytes (`165.8 KiB`) gzip `< 225,280` bytes (`220 * 1024`).
     - `apps/dist/diagnostics.html`: `651,128` bytes (`635.9 KiB`) raw `< 950,000` bytes; `169,008` bytes (`165.0 KiB`) gzip `< 204,800` bytes (`200 * 1024`).
   - Raw `tools/list` exposes `15` total tools (`10` model + `5` app-only).

3. **`edge_cases` (PASS)**:
   - Empty/offline workspaces render disabled workspace selector and clean empty states without throwing.
   - Both `backtrace` and `coredump` diagnostic modes handle unresolved frames (`??`), relative vs absolute paths (`isAbsoluteFilePath` prevents invalid `file://` URIs), and `toggle-aux-pane` failures via copyable path banners.
   - Unknown diagnostic widgets render the clean placeholder card (`data-testid="unknown-widget-placeholder"`).
   - Capability gating hides *"Attach Frame"* and *"Investigate in Background"* on `global` surfaces lacking `updateModelContext`/`message`.
   - Regex metacharacters in symbol search (`operator[0](*`) do not throw because `pio_app_query_size_symbols` uses case-insensitive substring matching (`includes`).
   - `redactUnknownSecrets` and `enforceStructuredContentCeiling(..., 128 * 1024)` enforce secret redaction and `< 128 KB` JSON byte limits.

4. **`test_quality` (PASS — 1 non-blocking observation)**:
   - Static scan of `tests/agy/*.test.ts` confirmed strictly Node-only imports (zero React, jsdom, `@testing-library`, or `@modelcontextprotocol/ext-apps/react` imports).
   - `apps/src/__tests__/{bridge.test.ts,safe-ansi.test.tsx,cockpit.test.tsx,diagnostics.test.tsx}` run cleanly in `apps/` jsdom Vitest without affecting root `npx vitest run tests`.
   - All `charter.verification_floor` commands passed after final commit (details below). See `NON-BLOCKING-1` for optional hardening of `tests/agy/ui-bundles.test.ts` in `PR-05`.

5. **`scope_hygiene` (PASS)**:
   - All changed code/test files lie strictly within `charter.allowed_modules` (`apps/**`, `src/agy/resources.ts`, `src/agy/tools/app-only.ts`, `src/agy/index.ts`, `tests/agy/**`, `package.json`, `vitest.config.ts`), plus `.agents/plugins/principal-architect-workspace/` tracking files.
   - Zero `{a,b}` brace globs in `PROGRAM.md`, `PROJECT.md`, or `WORKORDER.md` `allowed_modules` / `allowed_files`; `apps/package-lock.json` committed; `git status --porcelain` is clean (`apps/dist` and `apps/node_modules` properly ignored).
   - Static scan of `apps/src/` (non-test) and `apps/*.html` confirmed zero `dangerouslySetInnerHTML`, zero `eval(`, zero `new Function(`, and zero `http://`/`https://` URLs. Direct inspection of `apps/dist/{cockpit,diagnostics}.html` confirmed inline `<script`, zero external `<script src>`/`<link href>` tags, zero `eval(`, and zero `new Function(` (`dangerouslySetInnerHTML` in dist occurs solely inside React 18 `react-dom` runtime prop allowlist string).
   - Option 2 Scope: zero Policy, Approvals, Audit, or Automation panels/tabs in Cockpit.


## Verification Floor Output

- `npm run agy:build` (`tsc && npm --prefix apps run build`): exit `0` (`cockpit.html` `635.2 KiB` raw / `165.8 KiB` gzip; `diagnostics.html` `635.9 KiB` raw / `165.0 KiB` gzip)
- `npx tsc --noEmit`: exit `0`
- `npm --prefix apps run typecheck` (`tsc --noEmit`): exit `0`
- `npx eslint "src/agy/**/*.ts"` (+ 4 Option-2 policy files): exit `0`
- `npm run agy:test` (`PIO_AGY_REQUIRE_BUNDLES=1 vitest run tests/agy && npm --prefix apps test`): exit `0` (`7` Node test files / `41` tests passed; `4` jsdom test files / `28` tests passed)
- `npx vitest run tests/agy` (without `PIO_AGY_REQUIRE_BUNDLES=1`): exit `0` (`7` files / `41` tests passed)
- `npx vitest run tests --exclude tests/mcp.test.ts --exclude tests/mcp-agent-smoke.test.ts --exclude tests/port-claim-concurrency.test.ts --exclude tests/cli-entrypoint.test.ts --exclude tests/codex-plugin-skills.test.ts`: exit `0` (`256` files passed, `2111` tests passed, `3` skipped in `76.01s`)


## Findings

- **`NON-BLOCKING-1` (`test_quality`, `tests/agy/ui-bundles.test.ts` `L71-L98`)**: Built-bundle assertions check `<!doctype html>`, `</html>`, and double-quoted `<script src="http` / `<link href="http`, omitting explicit assertions for inline `<script`, single-quoted external tags, `eval(`, and `new Function(`. `apps/scripts/build-apps.mjs` already enforces source hygiene on every build, and direct inspection confirmed `0` `eval(` / `0` `new Function(` / `0` external tags in both built HTML documents; tighten `tests/agy/ui-bundles.test.ts` in `PR-05` hardening.
