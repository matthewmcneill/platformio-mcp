---
schema_version: 1
pr_id: PR-05
github_pr: null
audit_round: 1
head_sha: 0cf562af365f9552ae50811e409fe552cd5c1529
auditor_harness: antigravity
verdict: CHANGES_REQUESTED
findings:
- id: BLOCKING-1
  axis: test_quality
  file_path: tests/agy/minimal-core-mutation.test.ts
  line_range: L48-L61
  summary: The static import boundary regex in tests/agy/minimal-core-mutation.test.ts
    uses [^"'\n]+ between import/export and from, which rejects newlines and silently
    skips multiline TypeScript import/export statements. Across src/agy/**/*.ts, 26
    of 222 static from imports (spanning 10 of 16 files, including Prettier-wrapped
    imports in src/agy/tools/build.ts, src/agy/index.ts, and src/agy/tools/diagnostics.ts)
    are skipped by importRegex. A forbidden multiline import (such as import { diagnoseTargetPortFailure
    } from "../../tools/run-target.js" split across lines) passes this CI gate silently.
  remediation: Update the static import/export extractor in tests/agy/minimal-core-mutation.test.ts
    to parse multiline imports and re-exports cleanly (for example via ts.preProcessFile(content,
    true, true) from the typescript devDependency or a multiline-safe specifier extractor
    that covers newlines between import/export and from), and add a regression check
    proving multiline forbidden imports are caught.
---

<!-- pa:audit pr_id=PR-05 round=1 head_sha=0cf562af365f9552ae50811e409fe552cd5c1529 verdict=CHANGES_REQUESTED blocking=1 major=0 minor=0 -->

**Audit Verdict:** CHANGES_REQUESTED (1 blocking, 0 non-blocking)


## Cold-Firewall Audit Summary (`PR-05` — Round 1)

- **PR**: `PR-05` (`pr-05-agy-hardening-cutover`)
- **Base -> Head**: `feat/pr-04-agy-inline-diagnostics` .. `0cf562af365f9552ae50811e409fe552cd5c1529`
- **Verdict**: `CHANGES_REQUESTED` (`1` blocking finding, `0` non-blocking findings)

### 1. `spec_alignment` — PASS
- **`PR-04` `NON-BLOCKING-1`**: `src/agy/tools/build.ts` emits explicit `operation: "build"` in both `pio_build` branches (`buildProject` and `agentBuildDiagnose`) and `operation: "test"` in `pio_test` (`L201`, `L218`, `L636`); `apps/src/diagnostics/types.ts` `inferPipelineOperation()` (`L1951-L1961`) matches explicit `rec.operation` first, verified by `tests/agy/mvp-tools.test.ts`, `tests/agy/pr03-project-build-tools.test.ts`, and `apps/src/__tests__/diagnostics.test.tsx`.
- **Direct Port Diagnostics**: `src/agy/tools/devices.ts` replaces `diagnoseTargetPortFailure` (`src/tools/run-target.ts`) with direct `inspectPortDiagnostics` (`src/core/devices/port-diagnostics.ts`), producing exact `DevicesView` `portDiagnosis` fields (`observed` and `unavailable`), verified by updated mocks/assertions in `tests/agy/mvp-tools.test.ts`.
- **`PR-02` `NON-BLOCKING-1`**: `tests/agy/ui-bundles.test.ts` scans all non-test files in `apps/src/` plus `apps/*.html` for `dangerouslySetInnerHTML`, `eval(`, `new Function(`, and `http(s)://`, and validates all 3 `apps/dist/*.html` bundles for inline-only `<script` tags, zero single/double/unquoted external `<script src=...>` / `<link href=...>`, zero `eval(`/`new Function(`, and zero JSX/object `dangerouslySetInnerHTML` props.
- **Hardening Suites**: `apps/src/__tests__/hardening.test.tsx` covers `RpcQueue` (28 mixed tasks, `<= 4` total / `<= 2` background, interactive priority, error slot recovery), `createDeltaPoller` (single-flight coalescing, `500 ms` -> `4,000 ms` backoff, `visibilityState` pause/resume, `stop()`), global surface capability gating + `toggle-aux-pane` fallback across `CockpitApp`, `SerialApp`, and 5 `DiagnosticsApp` views, plus XSS resistance. `tests/agy/hardening.test.ts` covers `EventTracker` lazy scan, overlap suppression, 15s idle stop, and `dispose()` cleanup across all 11 `portalEvents` channels, 28 vs 30 `PIO_AGY_ENABLE_ADVANCED_TOOLS` tool registration, `< 512 KB` clamping + secret redaction, and `try/finally` Option-2 bypass cleanup.
- **Plugin Polish & Design Spec**: `plugins/pio-antigravity/skills/pio-antigravity/SKILL.md` and `plugins/pio-antigravity/rules/AGENTS.md` (`2,816` bytes UTF-8, zero YAML frontmatter) reflect the complete 28-tool + 2 optional advanced tool / 3-app surface, verified in `tests/agy/server-protocol.test.ts`. `docs/pio-antigravity-design-spec.md` is synchronized with observed bundle byte sizes and cutover instructions.

### 2. `invariants` — PASS
- `git diff --name-only feat/pr-04-agy-inline-diagnostics..HEAD -- src/core src/tools src/utils src/boards src/api src/index.ts web` is empty (`0` files).
- `git diff --name-only feat/fast-direct-upload-bootloop-catch..HEAD -- src/core src/tools src/utils src/boards src/api src/index.ts web` contains strictly the 4 Option-2 policy bypass files (`src/core/action-dispatcher.ts`, `src/core/policy/bypass.ts`, `src/core/policy/load-policy.ts`, `src/core/policy/revision-guard.ts`).
- Independent full-AST/multiline scan across all 16 files in `src/agy/**/*.ts` confirms zero forbidden direct imports (`core/dashboard`, `api/server`, `src/index`, `adapters/`, `tools/run-target`, `tools/flash-verification`, `web/`, `plugins/platformio-mcp`).
- All `tests/agy/*.test.ts` files remain strictly Node-only (`B5`).
- Built bundle sizes are strictly within budget:
  - `cockpit.html`: `672,866` bytes raw (`< 1,200,000`), `173,980` bytes gzip (`< 220 KiB`)
  - `diagnostics.html`: `751,763` bytes raw (`< 950,000`), `190,231` bytes gzip (`< 200 KiB`)
  - `serial.html`: `664,066` bytes raw (`< 950,000`), `173,334` bytes gzip (`< 190 KiB`)
- `plugins/pio-antigravity/rules/AGENTS.md` measures `2,816` bytes (`< 4,096`).

### 3. `edge_cases` — CONCERNS (`BLOCKING-1`)
- Multiline `import { ... } from "..."` / `export { ... } from "..."` syntax edge case is missed by `importRegex` in `tests/agy/minimal-core-mutation.test.ts` (`L48`). Shallow-checkout `git rev-parse --verify --quiet` guards (`L66`, `L106`) and `Option-2` `finally` bypass restoration are handled cleanly.

### 4. `test_quality` — FAIL (`BLOCKING-1`)
- `BLOCKING-1`: `tests/agy/minimal-core-mutation.test.ts` (`L48-L61`) silently skips 26 of 222 `from` imports across `src/agy/**/*.ts` because `[^"'\n]+` cannot cross line breaks, defeating the CI import boundary gate for Prettier-formatted multiline imports.
- All `charter.verification_floor` commands ran directly on `0cf562af365f9552ae50811e409fe552cd5c1529` and exited `0`:
  - `npm run agy:build`: passed (`cockpit.html` `657.1 KiB` raw / `169.9 KiB` gzip, `diagnostics.html` `734.1 KiB` raw / `185.8 KiB` gzip, `serial.html` `648.5 KiB` raw / `169.3 KiB` gzip).
  - `npx tsc --noEmit`: passed (`0` errors).
  - `npx eslint "src/agy/**/*.ts" "src/core/action-dispatcher.ts" "src/core/policy/bypass.ts" "src/core/policy/load-policy.ts" "src/core/policy/revision-guard.ts"`: passed (`0` errors).
  - `npm run agy:test`: passed (`tests/agy` `11/11` files, `64/64` tests; `apps` `6/6` files, `60/60` tests).
  - `node plugins/pio-antigravity/scripts/install-dev-symlink.mjs --dry-run`: passed.
  - `npx vitest run tests --exclude tests/mcp.test.ts --exclude tests/mcp-agent-smoke.test.ts --exclude tests/port-claim-concurrency.test.ts --exclude tests/cli-entrypoint.test.ts --exclude tests/codex-plugin-skills.test.ts`: passed (`260/260` files, `2,134` passed, `3` pre-existing skipped).

### 5. `scope_hygiene` — PASS
- All 14 modified code/test/doc files lie strictly inside `PR-05.charter.allowed_modules` (`src/agy/**`, `apps/**`, `plugins/pio-antigravity/**`, `tests/agy/**`, `docs/pio-antigravity-design-spec.md`), alongside the 4 PA tracking files (`PROJECT.md` + `wo1..wo3/WORKORDER.md`).
- Zero `{a,b}` brace globs in `PROGRAM.md`, `PROJECT.md`, or `WORKORDER.md`; valid `charter_hash` and `spec_hash` digests, receipts, and `PA-WorkOrder` / `PA-Verified-Hash` commit trailers.
