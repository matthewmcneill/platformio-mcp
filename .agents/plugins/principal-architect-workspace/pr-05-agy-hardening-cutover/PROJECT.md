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
status: GRADUATED
approved_at: '2026-11-26T20:04:54.393896Z'
github_pr: null
work_orders:
- id: WO-05.1
  slug: wo1-hardening-suite
  title: Audit carryover fixes, CSP bundle checks, and Node/React concurrency & XSS
    hardening tests
  complexity: architect
  status: COMPLETED
  attempts: 1
  commit_sha: 45c3659d4d70dac6e9e2aaaaa818ccd2eafc93b2
- id: WO-05.2
  slug: wo2-plugin-docs-polish
  title: Update plugin SKILL.md and AGENTS.md (<4KB) to 28-tool / 3-app surface and
    verify launcher
  complexity: standard
  status: COMPLETED
  attempts: 1
  commit_sha: bd3abba68721ff0a08ba19a23974f76a8ff7a193
- id: WO-05.3
  slug: wo3-minimal-core-diff-cutover
  title: Minimal-Core-Mutation CI test gate and final design specification cutover
  complexity: mechanical
  status: COMPLETED
  attempts: 1
  commit_sha: 35820b82c47d0666aaa3111c50b7b826a92a0e26
- id: WO-05.4
  slug: wo4-audit-fixes
  title: Remediate Audit Round 1 BLOCKING-1 multiline import extraction in minimal-core-mutation
    test
  complexity: mechanical
  status: COMPLETED
  attempts: 1
  commit_sha: a8dc9fa43615a8eb9a1c3b0b7d24d47cb77c67c5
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

### Goal Description
Deliver `PR-05` (`feat/pr-05-agy-hardening-cutover`) stacked cleanly on `feat/pr-04-agy-inline-diagnostics`, closing audit carryover items (`PR-04` `NON-BLOCKING-1` explicit `operation` on `pio_build`/`pio_test`, removing `src/tools/run-target.ts` coupling in `src/agy/tools/devices.ts`, and `PR-02` `NON-BLOCKING-1` strict single/double-quoted CSP & script checks in `tests/agy/ui-bundles.test.ts`), landing comprehensive frontend (`RpcQueue`, `createDeltaPoller`, capability gating, XSS) and backend (`EventTracker`, 28/30-tool registration, `< 512 KB` envelope, Option-2 bypass toggle) hardening suites, updating `plugins/pio-antigravity/` skills and `< 4 KB` operating rules to the full 28-tool / 3-app surface, enforcing the Minimal-Core-Mutation CI gate (`tests/agy/minimal-core-mutation.test.ts`), and finalizing `docs/pio-antigravity-design-spec.md`.

### User Review Required
> [!IMPORTANT]
> - **Node-Only vs. DOM Test Split (`B5`)**: All `tests/agy/*.test.ts` files remain strictly Node-only (zero React, `jsdom`, or `@testing-library/*` imports). React/DOM concurrency, capability-gating, and XSS tests live in [hardening.test.tsx](apps/src/__tests__/hardening.test.tsx).
> - **Direct Core Port Diagnostics**: [devices.ts](src/agy/tools/devices.ts) replaces `diagnoseTargetPortFailure` ([run-target.ts](src/tools/run-target.ts)) with direct `inspectPortDiagnostics` ([port-diagnostics.ts](src/core/devices/port-diagnostics.ts)), preserving `DevicesView` `portDiagnosis` fields while eliminating transitive `src/adapters/*` imports.
> - **Strict Rule Size & Shallow-CI Safety**: [AGENTS.md](plugins/pio-antigravity/rules/AGENTS.md) MUST stay strictly `< 4,096` bytes UTF-8, and [minimal-core-mutation.test.ts](tests/agy/minimal-core-mutation.test.ts) MUST skip git diff assertions gracefully when `feat/fast-direct-upload-bootloop-catch` is unavailable in shallow checkouts.

### Proposed Changes & Work Order Breakdown

| WO ID | Slug | Complexity | Scope Summary | Required Skills |
| :--- | :--- | :--- | :--- | :--- |
| `WO-05.1` | `wo1-hardening-suite` | `architect` | `[MODIFY]` [build.ts](src/agy/tools/build.ts) (`operation: "build"` / `"test"`), [devices.ts](src/agy/tools/devices.ts) (`inspectPortDiagnostics`), [types.ts](apps/src/diagnostics/types.ts) (explicit `operation` precedence in `inferPipelineOperation`), [ui-bundles.test.ts](tests/agy/ui-bundles.test.ts) (`PR-02` `NON-BLOCKING-1`), [mvp-tools.test.ts](tests/agy/mvp-tools.test.ts), [pr03-project-build-tools.test.ts](tests/agy/pr03-project-build-tools.test.ts), [diagnostics.test.tsx](apps/src/__tests__/diagnostics.test.tsx); `[NEW]` [hardening.test.tsx](apps/src/__tests__/hardening.test.tsx) (`RpcQueue`, `createDeltaPoller`, capability gating, XSS), [hardening.test.ts](tests/agy/hardening.test.ts) (`EventTracker`, 28/30 tools, `< 512 KB`, bypass toggle) | `plugin`, `mcp-app-development`, `house-style-docs` |
| `WO-05.2` | `wo2-plugin-docs-polish` | `standard` | `[MODIFY]` [SKILL.md](plugins/pio-antigravity/skills/pio-antigravity/SKILL.md) (full 28-tool + optional advanced + 3-app workflows), [AGENTS.md](plugins/pio-antigravity/rules/AGENTS.md) (strictly `< 4 KB` plain Markdown rules), [server-protocol.test.ts](tests/agy/server-protocol.test.ts) (verify plugin docs/rules & `--dry-run` launcher contracts) | `plugin`, `mcp-app-development`, `house-style-docs` |
| `WO-05.3` | `wo3-minimal-core-diff-cutover` | `mechanical` | `[NEW]` [minimal-core-mutation.test.ts](tests/agy/minimal-core-mutation.test.ts) (static `src/agy/**/*.ts` import scan + shallow-safe 4-file Option-2 `git diff` gate); `[MODIFY]` [pio-antigravity-design-spec.md](docs/pio-antigravity-design-spec.md) (final landed catalog, bundle metrics, `AgySerialService`, test split, cutover instructions) | `plugin`, `mcp-app-development`, `house-style-docs` |
| `WO-05.4` | `wo4-audit-fixes` | `mechanical` | `[MODIFY]` [minimal-core-mutation.test.ts](tests/agy/minimal-core-mutation.test.ts) (`BLOCKING-1`: replace single-line import regex with `ts.preProcessFile` multiline AST/lexer import/re-export/dynamic-import extraction + multiline forbidden-import regression assertions) | `plugin`, `mcp-app-development`, `house-style-docs` |

### Verification Plan
1. Execute `WO-05.1` -> `WO-05.2` -> `WO-05.3` -> `WO-05.4` sequentially on stacked branches (`pr-05-agy-hardening-cutover/wo1-hardening-suite` .. `wo4-audit-fixes`), verifying each WO with `~/.local/bin/pa wo verify <WO-ID>`.
2. Fast-forward `feat/pr-05-agy-hardening-cutover`, verify empty `feat/pr-04-agy-inline-diagnostics..HEAD` and strictly 4-file `feat/fast-direct-upload-bootloop-catch..HEAD` core diff, execute the full `charter.verification_floor`, complete Cold-Firewall Audit (`Step 6A`), and graduate `PR-05` (`Step 6B`).

## 4. Outcome & Session Log

<!-- pa:graduation-summary start -->
### Graduation Summary (`PR-05` / `pr-05-agy-hardening-cutover` — `GRADUATED`)

- **Completed Date:** 2026-11-26
- **Graduation Mode:** `external`
- **Latest Audit:** Round 2 — `APPROVED` (`a8dc9fa43615`)

| WO-ID | Status | Attempts | Commit SHA |
|---|---|---|---|
| WO-05.1 | COMPLETED | 1 | `f18eaf8021e2` |
| WO-05.2 | COMPLETED | 1 | `45c3659d4d70` |
| WO-05.3 | COMPLETED | 1 | `bd3abba68721` |
| WO-05.4 | COMPLETED | 1 | `eba44fe7d321` |
<!-- pa:graduation-summary end -->

### Session Log (`memory_mode: external`)

| Work Order | Outcome | Verified Commit | Receipt | Notes |
| :--- | :--- | :--- | :--- | :--- |
| `WO-05.1` | COMPLETED | `45c3659d` | `rcpt_1a5572994d27` | `PR-04` `NON-BLOCKING-1` explicit `operation` (`build`/`test`), direct `inspectPortDiagnostics` in `devices.ts`, `PR-02` `NON-BLOCKING-1` CSP/bundle checks (`ui-bundles.test.ts`), `apps/src/__tests__/hardening.test.tsx` (`8` tests), `tests/agy/hardening.test.ts` (`4` tests) |
| `WO-05.2` | COMPLETED | `bd3abba6` | `rcpt_cd0b119f71a0` | `SKILL.md` + `AGENTS.md` (`2,816` bytes `< 4 KB`, zero frontmatter) upgraded to 28 tools + 2 optional advanced tools + 3 MCP Apps; verified in `server-protocol.test.ts` & `--dry-run` symlink check |
| `WO-05.3` | COMPLETED | `35820b82` | `rcpt_46b3195e657c` | `tests/agy/minimal-core-mutation.test.ts` (shallow-safe Option-2 diff + import boundary gate) and final `docs/pio-antigravity-design-spec.md` sync |
| Audit R1 | CHANGES_REQUESTED | `0cf562af` -> `cd0897a0` | — | `BLOCKING-1`: single-line `importRegex` in `minimal-core-mutation.test.ts` skipped 26 multiline `import { ... } from` statements |
| `WO-05.4` | COMPLETED | `983019c5` / `a8dc9fa4` | `rcpt_d1e8573ca2ea` | Replaced regex with `ts.preProcessFile` (`222` specifiers extracted across `16` `src/agy/**/*.ts` files, `>= 150` floor + multiline regression tests) |
| Audit R2 | APPROVED | `a8dc9fa4` -> `a028a567` | — | Cold-Firewall Audit Round 2 (`0` blocking, `0` non-blocking) |
| Graduation | GRADUATED | `858712f3` | — | `pa pr graduate PR-05` (`tests/agy`: `11` files / `65` passed; `apps`: `6` files / `60` passed; legacy `vitest`: `260` files / `2,135` passed, `3` skipped) |

### Final Programme Verification & Cutover Summary
- **Minimal-Core-Mutation Invariant**:
  - `git diff --name-only feat/pr-04-agy-inline-diagnostics..HEAD -- src/core src/tools src/utils src/boards src/api src/index.ts web`: `0` files.
  - `git diff --name-only feat/fast-direct-upload-bootloop-catch..HEAD -- src/core src/tools src/utils src/boards src/api src/index.ts web`: strictly `4` files (`src/core/action-dispatcher.ts`, `src/core/policy/bypass.ts`, `src/core/policy/load-policy.ts`, `src/core/policy/revision-guard.ts`).
- **Built Bundle Sizes (`apps/dist/`)**:
  - `cockpit.html`: `672,866` B (`657.1 KiB`) raw / `173,980` B (`169.9 KiB`) gzip (ceiling `< 1,200,000` B / `< 220 KiB`)
  - `diagnostics.html`: `751,763` B (`734.1 KiB`) raw / `190,231` B (`185.8 KiB`) gzip (ceiling `< 950,000` B / `< 200 KiB`)
  - `serial.html`: `664,066` B (`648.5 KiB`) raw / `173,334` B (`169.3 KiB`) gzip (ceiling `< 950,000` B / `< 190 KiB`)
- **Plugin & Cutover**:
  - `plugins/pio-antigravity/rules/AGENTS.md`: `2,816` B (`< 4,096` B), zero YAML frontmatter.
  - Live install & reload: `npm run agy:build && npm run agy:install:dev` -> `RefreshMcpServers` (`{"serverName":"pio-antigravity_pio"}`) -> `[PIO Antigravity](customization://pio-antigravity)`.
