---
schema_version: 1
charter:
  pr_id: PR-06
  programme_id: prog-pio-antigravity
  slug: pr-06-agy-launcher-diagnostics-polish
  title: Fix launcher PATH precedence and enrich pio_build / pio_task_status model
    text
  branch: feat/pr-06-agy-launcher-diagnostics-polish
  base_branch: feat/pr-05-agy-hardening-cutover
  depends_on:
  - PR-05
  allowed_modules:
  - plugins/pio-antigravity/scripts/launch-pio-agy.mjs
  - src/agy/tools/build.ts
  - tests/agy/server-protocol.test.ts
  - tests/agy/mvp-tools.test.ts
  required_skills:
  - house-style-docs
  verification_floor:
  - npm run agy:build
  - npx tsc --noEmit
  - npx eslint "src/agy/tools/build.ts"
  - npm run agy:test
  charter_locked: true
  charter_hash: 6c2ab6f23b3b1e71113c5069a04fb92b92bc02b9b2b35738b6149760d32389d4
status: GRADUATED
approved_at: '2026-11-26T22:45:29.948692Z'
github_pr: null
work_orders:
- id: WO-06.1
  slug: wo1-launcher-path-precedence
  title: Fix buildAugmentedPath PATH precedence in launch-pio-agy.mjs and add regression
    tests
  complexity: standard
  status: COMPLETED
  attempts: 3
  commit_sha: 5bc4f3ae89950606085b38cca084cb224ab47e67
- id: WO-06.2
  slug: wo2-build-task-model-text
  title: Enrich pio_build and pio_task_status model-facing text with log paths, actions,
    evidence, and task summaries
  complexity: standard
  status: COMPLETED
  attempts: 2
  commit_sha: 7ff5c2722e1425e7a52e4c210fa35b4c466400cc
---

# PR-06 — Fix launcher PATH precedence and enrich pio_build / pio_task_status model text

## 1. PR Charter: Scope, Goals, & Non-Goals

## 2. Architectural Requirements, Cross-PR Interfaces, & Required Skills/Tools

## 3. Implementation Plan & Work Order Breakdown

### Goal Description
Deliver `PR-06` (`feat/pr-06-agy-launcher-diagnostics-polish`) stacked cleanly on `feat/pr-05-agy-hardening-cutover`, resolving two usability polish items within the strict 4-file Charter boundary:
1. Update `buildAugmentedPath` in [launch-pio-agy.mjs](plugins/pio-antigravity/scripts/launch-pio-agy.mjs) so missing fallback bin directories (`/opt/homebrew/bin`, `/usr/local/bin`, `~/.platformio/penv/bin`) are **appended** after existing `PATH` entries rather than prepended, preserving caller `PATH` precedence while avoiding duplicates.
2. Enrich model-facing `text` returned by `pio_build` and `pio_task_status` in [build.ts](src/agy/tools/build.ts) so LLM callers directly see log paths (`rawLogPath`, `logPath`/`logPaths`), recommended actions / next steps, failure evidence / bounded output tails, memory/firmware details, and concise task summaries across all execution modes without altering `structuredContent` schemas.

### User Review Required
> [!IMPORTANT]
> - **Caller `PATH` Precedence**: Existing `PATH` entries in `launch-pio-agy.mjs` always take precedence over fallback directories (`/opt/homebrew/bin`, `/usr/local/bin`, `~/.platformio/penv/bin`). Existing tests in [server-protocol.test.ts](tests/agy/server-protocol.test.ts) asserting prepended order will be updated to assert appended fallback order alongside new precedence and edge-case tests.
> - **Structured Payload Stability & Secret Redaction**: All `pio_build` (`widget: "pipeline"`, `operation: "build"`) and `pio_task_status` (`mode: "task" | "history" | "global"`) `structuredContent` fields remain backwards-compatible for MCP Apps UI consumers, and all enriched `text` continues passing through `buildAgyToolResult` secret redaction (`redactSecretsInText`) with bounded line/length limits.
> - **Strict Node-Only Tests (`B5`)**: Both [server-protocol.test.ts](tests/agy/server-protocol.test.ts) and [mvp-tools.test.ts](tests/agy/mvp-tools.test.ts) remain strictly Node-only with zero DOM/React imports.

### Proposed Changes & Work Order Breakdown

| WO ID | Slug | Complexity | Scope Summary | Required Skills |
| :--- | :--- | :--- | :--- | :--- |
| `WO-06.1` | `wo1-launcher-path-precedence` | `standard` | `[MODIFY]` [launch-pio-agy.mjs](plugins/pio-antigravity/scripts/launch-pio-agy.mjs) (`buildAugmentedPath` appends missing `/opt/homebrew/bin`, `/usr/local/bin`, `~/.platformio/penv/bin` after existing `PATH` entries + updated JSDoc), [server-protocol.test.ts](tests/agy/server-protocol.test.ts) (update existing test + add precedence/empty/missing/dedupe assertions) | `house-style-docs` |
| `WO-06.2` | `wo2-build-task-model-text` | `standard` | `[MODIFY]` [build.ts](src/agy/tools/build.ts) (shared bounded text formatters enriching `pio_build` foreground/raw/background and `pio_task_status` `task`/`history`/`global` `text` with log paths, actions, failure evidence, output tails, and task summaries), [mvp-tools.test.ts](tests/agy/mvp-tools.test.ts) (coverage for all `pio_build`/`pio_task_status` modes and secret redaction) | `house-style-docs` |

### Verification Plan
1. Execute `WO-06.1` -> `WO-06.2` sequentially on stacked branches (`pr-06-agy-launcher-diagnostics-polish/wo1-launcher-path-precedence` -> `pr-06-agy-launcher-diagnostics-polish/wo2-build-task-model-text`), verifying each Work Order with `pa wo verify <WO-ID>`.
2. Fast-forward `feat/pr-06-agy-launcher-diagnostics-polish`, execute the full Charter `verification_floor` (`npm run agy:build`, `npx tsc --noEmit`, `npx eslint "src/agy/tools/build.ts"`, `npm run agy:test`), complete Cold-Firewall Audit (`Step 6A`), and graduate `PR-06` (`Step 6B`).

## 4. Outcome & Session Log

<!-- pa:graduation-summary start -->
### Graduation Summary (`PR-06` / `pr-06-agy-launcher-diagnostics-polish` — `GRADUATED`)

- **Completed Date:** 2026-11-26
- **Graduation Mode:** `external`
- **Latest Audit:** Round 1 — `APPROVED` (`7ff5c2722e14`)

| WO-ID | Status | Attempts | Commit SHA |
|---|---|---|---|
| WO-06.1 | COMPLETED | 3 | `69e61845713f` |
| WO-06.2 | COMPLETED | 2 | `5bc4f3ae8995` |
<!-- pa:graduation-summary end -->
