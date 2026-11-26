---
schema_version: 1
wo_id: WO-06.2
pr_id: PR-06
title: Enrich pio_build and pio_task_status model-facing text with log paths, actions,
  evidence, and task summaries
complexity: standard
status: COMPLETED
allowed_files:
- src/agy/tools/build.ts
- tests/agy/mvp-tools.test.ts
forbidden_files:
- src/core/**
- src/tools/**
- src/utils/**
- src/boards/**
- src/api/**
- src/index.ts
- src/adapters/**
- src/agy/index.ts
- src/agy/dispatch.ts
- src/agy/result.ts
- src/agy/resources.ts
- src/agy/tools/app-only.ts
- src/agy/tools/devices.ts
- src/agy/tools/diagnostics.ts
- src/agy/tools/flash.ts
- src/agy/tools/project.ts
- src/agy/tools/serial.ts
- src/agy/tools/advanced.ts
- apps/**
- plugins/**
- docs/**
- web/**
- package.json
- vitest.config.ts
required_skills:
- house-style-docs
verification_command: npm run agy:build && npx tsc --noEmit && npx eslint "src/agy/tools/build.ts"
  && npm run agy:test
max_attempts: 5
max_structural_failures: 2
spec_hash: 2629dbdbcef2574578fd43975b3afab7b6e207a92bec51276a199d5bececf0d8
completion:
  status: COMPLETED
  attempt_num: 2
  receipt_id: rcpt_ea51179cac67
  commit_sha: 5bc4f3ae89950606085b38cca084cb224ab47e67
  files_modified:
  - src/agy/tools/build.ts
  - tests/agy/mvp-tools.test.ts
  verification_summary: 'npm run agy:build && npx tsc --noEmit && npx eslint "src/agy/tools/build.ts"
    && npm run agy:test: Duration  1.45s (transform 958ms, setup 0ms, import 2.01s,
    tests 2.16s, environment 2.25s)'
  out_of_scope_findings: []
  escalation_request: null
  decisions_made: []
  dead_ends: []
---

# WO-06.2 — Enrich `pio_build` and `pio_task_status` Model-Facing Text

## 1. Objective & Scope
Enrich the model-facing `text` content returned by `pio_build` and `pio_task_status` in `src/agy/tools/build.ts` so LLM callers immediately receive actionable details—log paths (`rawLogPath`, `logPath`/`logPaths`), recommended actions / next steps, failure evidence / bounded output tails, memory/firmware details, and task history summaries—without altering any `structuredContent` payload contracts or Zod schemas. Add comprehensive unit tests in `tests/agy/mvp-tools.test.ts`.

## 2. Technical Specification

### 2.1 `house-style-docs` & Modular Helper Design (`src/agy/tools/build.ts`)
- Read `/Users/mcneillm/Documents/Projects/platformio-mcp/.agents/skills/house-style-docs/SKILL.md` before coding.
- Extract clean, single-purpose, JSDoc-documented internal helpers in `src/agy/tools/build.ts` so neither `pio_build` nor `pio_task_status` duplicates string/evidence/task-line formatting logic:
  - Shared helpers for deduplicating non-empty string lists (`collectUniqueStrings`), bounded line truncation, and rendering bullet sections (`Evidence:`, `Actions:`, etc.).
  - Unified `formatBuildModelText(...)` handling both `useRawBuild` (`buildProject`) and standard foreground (`agentBuildDiagnose`) results.
  - Unified `formatTaskHistoryLines(...)` shared across `pio_task_status` `mode: "history"` and `mode: "global"`, plus `formatTaskDetailModelText(...)` for `mode: "task"`.
- Preserve ALL existing `structuredContent` properties (`widget: "pipeline"`, `operation: "build"`, `mode: "task" | "history" | "global"`, etc.), Zod schemas, MCP annotations, `_meta.ui`, and `buildAgyToolResult` secret redaction / `< 512 KB` enforcement.

### 2.2 `pio_build` Model-Facing Text Requirements
1. **Background Dispatch (`result.status === "running"`)**:
   - Include `taskId` (`result.taskId ?? "unknown"`) and `environment` when known.
   - Include `Log:` / `Logs:` when `rawLogPath` or non-empty `logPaths` is present.
   - Include `Action:` instructing the model to poll `pio_task_status` (citing `taskId` when available) to inspect progress and logs.
2. **Completed Build (Both `agentBuildDiagnose` and Foreground `buildProject`)**:
   - **Headline**: `Build succeeded` / `Build failed` with resolved environment (and `, cache hit` when `cacheHit === true`), plus `diagnostic.summary` when present; on failure, surface `diagnostic.errorType` when present and not already contained in `diagnostic.summary`.
   - **Usage & Artifact**: When `ramUsageBytes !== undefined` or `flashUsageBytes !== undefined`, include memory bytes (`RAM: <n> bytes`, `Flash: <n> bytes`); when `firmwarePath` is present, include `Firmware: <path>`.
   - **Log Path(s)**: Deduplicate `[rawLogPath, diagnostic?.rawLogPath, ...(logPaths ?? [])]` and render `Log: <path>` (or `Logs: <p1>, <p2>`).
   - **Actions / Next Steps**: Deduplicate non-empty entries from `[diagnostic?.recommendedAction, ...(nextSteps ?? [])]` (capped up to 4 items) and render `Action: <item>` (single) or `Actions:` bullet lines (multiple).
   - **Failure Evidence (`!success`)**: Collect up to 5 non-empty lines (each bounded to ~240 chars) from:
     1. `diagnostic?.evidence`,
     2. falling back to `structuredErrors` (`file[:line] message`) when `diagnostic?.evidence` is empty,
     3. falling back to `errors`,
     4. falling back to the last up to 4 non-empty lines of `output`.
     Render under `Evidence:` as indented `- <line>` bullets.

### 2.3 `pio_task_status` Model-Facing Text Requirements
1. **Single Task (`mode: "task"`)**:
   - Headline: `Task <taskId> (<type>): <status>` (also include `diagnostic.errorType` on failure when distinct from `diagnostic.summary`).
   - **Log Path(s)**: Deduplicate `[summary.logPath, ...(summary.logPaths ?? []), summary.raw?.diagnostic?.rawLogPath]` and render `Log:` / `Logs:`.
   - **Diagnostic Details (`summary.raw?.diagnostic`)**: When present, include `Diagnostic: <summary>`, `Action: <recommendedAction>`, and bounded `Evidence:` lines (up to 5 lines from `diagnostic.evidence`).
   - **Output Tail (`summary.output`)**: When non-empty, include a bounded tail (up to last 8 non-empty lines, capped around 1,200 chars) under `Output:` (single line) or `Output tail:` (multiline) so running progress, error messages, or `"Task ID not found"` remain visible to the model.
   - **Running Action Hint**: When `status === "running"` and no diagnostic action is present, include a concise `Action:` hint referencing `pio_task_status` and `pio_task_control`.
2. **Project History (`mode: "history"`)**:
   - Headline: `Found <count> task(s) in <projectDir>` (including `(status=<filter>)` when filtered).
   - When `tasks.length > 0`, render up to 15 task summary lines (noting `... and <N> more task(s).` if truncated), each showing `taskId`, `type`, `status`, optional `exit=<exitCode>`, optional `port=<port>`, `startedAt`, primary `log=<logPaths[0]>`, and bounded `error="<msg>"`.
3. **Global Summary (`mode: "global"`)**:
   - Headline: `Global summary: <count> recent task(s) across <workspaces.length> known workspace(s)` (including `(status=<filter>)` when filtered).
   - Include `Workspaces: <w1>, <w2>` when `workspaces.length > 0`.
   - When `tasks.length > 0`, reuse the same shared task summary helper to render up to 15 recent tasks (with truncation notice if more).

### 2.4 `tests/agy/mvp-tools.test.ts`
- Keep all existing tests passing and strictly Node-only (`B5`).
- Add tests exercising `pio_build` and `pio_task_status` `content[0].text` across:
  - Foreground `pio_build` success (`cacheHit`, `ramUsageBytes`, `flashUsageBytes`, `firmwarePath`, `rawLogPath`, `recommendedAction` / `nextSteps`).
  - Foreground `pio_build` failure (`errorType`, `rawLogPath`, `evidence`, `recommendedAction`, `nextSteps`).
  - Raw foreground `pio_build` (`jobs` / `forceExecution`) failure & success (`structuredErrors`, `rawLogPath`, `diagnostic`).
  - Background `pio_build` (`status: "running"`, `taskId`, `logPaths`, `pio_task_status` polling hint).
  - `pio_task_status` `mode: "task"` (with `logPaths`, `raw.diagnostic` summary/action/evidence, and bounded `output` tail).
  - `pio_task_status` `mode: "history"` (task entries with `taskId`, `type`, `status`, `exitCode`, `logPaths`, `error`).
  - `pio_task_status` `mode: "global"` (workspace list + task entries).
  - Secret redaction in enriched `pio_build` / `pio_task_status` `content[0].text` (verifying leaked tokens in `evidence`/`output`/`error` become `[REDACTED_SECRET]`).

## 3. Verification & Acceptance
- Run `npm run agy:build && npx tsc --noEmit && npx eslint "src/agy/tools/build.ts" && npm run agy:test`.
- Run `pa wo verify WO-06.2`.

## Completion Report
_No completion report recorded._
