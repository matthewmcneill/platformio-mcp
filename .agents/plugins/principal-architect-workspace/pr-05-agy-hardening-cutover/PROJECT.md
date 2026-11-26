---
schema_version: 1
charter:
  pr_id: PR-05
  programme_id: prog-pio-antigravity
  slug: pr-05-agy-hardening-cutover
  title: Concurrency & CSP Hardening, Full Regression Gate & Parallel Plugin Cutover
  branch: feat/pr-05-agy-hardening-cutover
  base_branch: feat/pr-04-agy-inline-diagnostics
  depends_on:
  - PR-04
  allowed_modules:
  - src/agy/**
  - apps/**
  - plugins/pio-antigravity/**
  - tests/agy/**
  - docs/pio-antigravity-design-spec.md
  required_skills:
  - plugin
  - mcp-app-development
  - house-style-docs
  verification_floor:
  - npm run agy:build
  - npx tsc --noEmit
  - npx eslint "src/agy/**/*.ts" "src/core/action-dispatcher.ts" "src/core/policy/bypass.ts"
    "src/core/policy/load-policy.ts" "src/core/policy/revision-guard.ts"
  - npm run agy:test
  - node plugins/pio-antigravity/scripts/install-dev-symlink.mjs --dry-run
  - npx vitest run tests --exclude tests/mcp.test.ts --exclude tests/mcp-agent-smoke.test.ts
    --exclude tests/port-claim-concurrency.test.ts --exclude tests/cli-entrypoint.test.ts
    --exclude tests/codex-plugin-skills.test.ts
  charter_locked: true
  charter_hash: baab9aaf4c4cf8ad3da30e9cc926b3f37571814eed10d46268ab6c4fee8da46f
status: PLANNED
approved_at: null
github_pr: null
work_orders: []
---

# PR-05 — Concurrency & CSP Hardening, Full Regression Gate & Parallel Plugin Cutover

## 1. PR Charter: Scope, Goals, & Non-Goals

### Scope & Goals
Deliver **`PR-05` (`pr-05-agy-hardening-cutover`)** — the final hardening, audit-carryover polish, plugin documentation update, Minimal-Core-Mutation CI enforcement, and cutover PR of programme `prog-pio-antigravity` on stacked branch `feat/pr-05-agy-hardening-cutover` from `feat/pr-04-agy-inline-diagnostics`:

1. **Hardening Suite & Carryover Fixes (`WO-05.1`, `complexity: architect`)**:
   - **Carryover Fixes from Earlier Audits**:
     - Fix `PR-04` `NON-BLOCKING-1`: emit `operation: "test"` on `pio_test` (and `operation: "build"` on `pio_build`) in `src/agy/tools/build.ts`, and match explicit `operation` first in `inferPipelineOperation()` (`apps/src/diagnostics/types.ts`) so `PipelineView` consistently identifies `"test"` even without `testReport`.
     - Replace `diagnoseTargetPortFailure` (`src/tools/run-target.ts`) import in `src/agy/tools/devices.ts` with direct `inspectPortDiagnostics` (`src/core/devices/port-diagnostics.ts`), removing transitive coupling to `src/tools/run-target.ts` / `src/adapters/*` (and update `tests/agy/mvp-tools.test.ts` accordingly).
     - Fix `PR-02` `NON-BLOCKING-1`: expand `tests/agy/ui-bundles.test.ts` on ALL 3 built `apps/dist/*.html` files (`cockpit.html`, `diagnostics.html`, `serial.html`) to reject single- and double-quoted external `<script src=...>` / `<link href=...>`, require every `<script` tag to be inline (zero `src=`), and enforce zero `dangerouslySetInnerHTML`, `eval(`, or `new Function(` across `apps/src/` and built HTML bundles.
   - **Frontend Concurrency, Capability-Gating & XSS Hardening (`apps/src/__tests__/hardening.test.tsx`)**:
     - Stress-test `RpcQueue` with 20+ mixed interactive and background tool calls proving peak concurrency strictly `<= 4`, background concurrency `<= 2`, interactive click priority over queued polls, error recovery releasing queue slots, and `createDeltaPoller` single-flight + `500 ms`/`4,000 ms` backoff + `document.visibilityState === "hidden"` pause/resume.
     - Test `global` sidebar vs. `aux_pane`/`inline` capability gating across `CockpitApp`, `SerialApp`, and `DiagnosticsApp` (`openWorkspaceFile` falling back to `pio_app_read_log_tail` drawer / path copy when `toggle-aux-pane` fails or is unavailable; hiding `updateModelContext`/`sendMessage` buttons when capabilities are absent).
     - Assert XSS resistance across logs, frames, symbols, partitions, and device metadata containing `<script>`, `<img onerror=...>`, and `javascript:` strings (rendered strictly as harmless text/ANSI nodes with zero DOM element injection).
   - **Backend Concurrency, Resource & Bypass Hardening (`tests/agy/hardening.test.ts`, strictly Node-only)**:
     - Verify `EventTracker` stops hardware polling after 15 s of poll inactivity and cleanly detaches `portalEvents` listeners on `dispose()`.
     - Verify `createAgyServer` registers all `28` tools (`22` model + `6` app-only) by default and `30` tools under `PIO_AGY_ENABLE_ADVANCED_TOOLS=true`.
     - Stress-test `< 512 KB` `structuredContent` ceiling enforcement and Option-2 bypass toggle (`enablePolicyBypassMode()` / `disablePolicyBypassMode()` in `finally`).
     - Address any minor edge cases uncovered in `src/agy/**` or `apps/src/**`.
2. **Parallel Plugin Skills, Rules & Symlink Cutover Polish (`WO-05.2`, `complexity: standard`)**:
   - Update `plugins/pio-antigravity/skills/pio-antigravity/SKILL.md` and `plugins/pio-antigravity/rules/AGENTS.md` from the `PR-01` MVP (`10+4`) to the complete **28-tool surface (22 model + 6 app-only + optional `PIO_AGY_ENABLE_ADVANCED_TOOLS`)** and **3 MCP Apps (`cockpit`, `serial`, 7-view `diagnostics`)**, updating standard workflows for serial monitoring, offline vs. live partition comparison, GPIO pin audit, power/memory telemetry, and `fileView` + `pio_app_read_log_tail` fallback.
   - **Strict Size Limit**: Keep `plugins/pio-antigravity/rules/AGENTS.md` strictly `< 4 KB` (asserted by `tests/agy/server-protocol.test.ts`).
   - Verify `plugins/pio-antigravity/plugin.json`, `mcp_config.json`, `scripts/launch-pio-agy.mjs`, and `scripts/install-dev-symlink.mjs --dry-run`.
3. **Minimal-Core-Mutation CI Gate & Final Design Spec Cutover (`WO-05.3`, `complexity: mechanical`)**:
   - Add `tests/agy/minimal-core-mutation.test.ts` (strictly Node-only):
     - Statically scan every `.ts` file in `src/agy/` asserting zero imports of `src/core/dashboard.ts`, `src/api/server.ts`, `src/index.ts`, `src/adapters/*`, `src/tools/run-target.ts`, `src/tools/flash-verification.ts`, `web/*`, or `plugins/platformio-mcp/*`.
     - Verify `git diff --name-only feat/fast-direct-upload-bootloop-catch..HEAD -- src/core src/tools src/utils src/boards src/api src/index.ts web` contains strictly ONLY the 4 Option-2 policy bypass files (`src/core/action-dispatcher.ts`, `src/core/policy/bypass.ts`, `src/core/policy/load-policy.ts`, `src/core/policy/revision-guard.ts`), skipping git-diff assertion gracefully if the base ref is absent in a shallow checkout.
   - Sync `docs/pio-antigravity-design-spec.md` with the final landed implementation (Option-2 4-file bypass, 22 model + 6 app-only = 28 tools + 2 optional advanced tools, 3 consolidated bundles with measured sizes, 7 inline diagnostic views, unified `AgySerialService`, `vitest.config.ts` `apps/**` exclusion, and `npm run agy:install:dev` + `RefreshMcpServers` + `customization://platformio-mcp` cutover instructions).

### Non-Goals (Forbidden)
- **Zero edits** to `src/core/**`, `src/tools/**`, `src/utils/**`, `src/boards/**`, `src/api/**`, `src/index.ts`, `web/**`, `plugins/platformio-mcp/**`, `package.json`, or `vitest.config.ts`.
- **Do not** run live unmocked symlink installation into user `~/.gemini/config/plugins/` during tests (test with `--dry-run` or temp dir only).
- **Do not** exceed bundle ceilings: `cockpit.html < 1,200,000` bytes (`< 220 KiB` gzip), `diagnostics.html < 950,000` bytes (`< 200 KiB` gzip), `serial.html < 950,000` bytes (`< 190 KiB` gzip).

## 2. Architectural Requirements, Cross-PR Interfaces, & Required Skills/Tools

### Cross-PR & Programme Completion Contracts
1. **Minimal-Core-Mutation Option-2 Proof**:
   - `git diff --name-only feat/pr-04-agy-inline-diagnostics..HEAD -- src/core src/tools src/utils src/boards src/api src/index.ts web` MUST be empty (`0` files).
   - `git diff --name-only feat/fast-direct-upload-bootloop-catch..HEAD -- src/core src/tools src/utils src/boards src/api src/index.ts web` MUST list strictly ONLY:
     - `src/core/action-dispatcher.ts`
     - `src/core/policy/bypass.ts`
     - `src/core/policy/load-policy.ts`
     - `src/core/policy/revision-guard.ts`
2. **Test & Bundle Hygiene (`B1`, `B5`)**:
   - All `tests/agy/*.test.ts` files MUST stay strictly Node-only (zero React/DOM imports); all React/DOM/jsdom tests live under `apps/src/__tests__/`.
   - `tests/agy/minimal-core-mutation.test.ts` MUST NOT fail on shallow git clones (skip git diff test cleanly if `feat/fast-direct-upload-bootloop-catch` does not exist) and MUST preserve Option-2 `reset`/`disablePolicyBypassMode()` cleanup.
3. **Governance Rules (`B2` & `B3`)**:
   - ZERO `{a,b}` brace globs anywhere in `WORKORDER.md` `allowed_files` or `PROJECT.md`. WO directories MUST match `^wo\d+[a-z]?-[a-z0-9-]+$`.
   - Tier 2 PA MUST commit `PROJECT.md` + `wo*/WORKORDER.md` (and any `.memory/` / `GEMINI.md` updates) BEFORE spawning each `pa-tier3-engineer` worker (`B3`).

### Required Skills & Verification Floor
- **Required Skills (`PR-05`)**: `plugin`, `mcp-app-development`, `house-style-docs`.
- **Verification Floor**:
  - `npm run agy:build`
  - `npx tsc --noEmit`
  - `npx eslint "src/agy/**/*.ts" "src/core/action-dispatcher.ts" "src/core/policy/bypass.ts" "src/core/policy/load-policy.ts" "src/core/policy/revision-guard.ts"`
  - `npm run agy:test`
  - `node plugins/pio-antigravity/scripts/install-dev-symlink.mjs --dry-run`
  - `npx vitest run tests --exclude tests/mcp.test.ts --exclude tests/mcp-agent-smoke.test.ts --exclude tests/port-claim-concurrency.test.ts --exclude tests/cli-entrypoint.test.ts --exclude tests/codex-plugin-skills.test.ts`

## 3. Implementation Plan & Work Order Breakdown

## 4. Outcome & Session Log
