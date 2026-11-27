---
schema_version: 1
wo_id: WO-10.1
pr_id: PR-10
title: Expose secret-redacted, byte-bounded MCP request/response, CLI command, and
  PID across Cockpit server payloads
complexity: standard
status: COMPLETED
allowed_files:
- src/agy/tools/app-only.ts
- src/agy/tools/workbench.ts
- tests/agy/app-only-mvp.test.ts
forbidden_files:
- src/core/**
- src/tools/**
- src/utils/**
- src/boards/**
- src/api/**
- src/index.ts
- apps/**
- plugins/**
- docs/**
- web/**
- package.json
- vitest.config.ts
required_skills:
- house-style-docs
- mcp-app-development
verification_command: npm run agy:build && npx tsc --noEmit && npx eslint "src/agy/tools/app-only.ts"
  "src/agy/tools/workbench.ts" && npx vitest run tests/agy/app-only-mvp.test.ts
max_attempts: 5
max_structural_failures: 2
spec_hash: 1ac320f27609e2fbc3be704b2a8f6392dbd0dafab804a0b6567dfdc4e4f1eec7
completion:
  status: COMPLETED
  attempt_num: 1
  receipt_id: rcpt_cc9d9cf0618c
  commit_sha: ce96b2e8159b97b4fe782c5ea395c176b59b0886
  files_modified:
  - src/agy/tools/app-only.ts
  - src/agy/tools/workbench.ts
  - tests/agy/app-only-mvp.test.ts
  verification_summary: 'npm run agy:build && npx tsc --noEmit && npx eslint "src/agy/tools/app-only.ts"
    "src/agy/tools/workbench.ts" && npx vitest run tests/agy/app-only-mvp.test.ts:
    Duration  791ms (transform 452ms, setup 12ms, import 618ms, tests 101ms, environment
    0ms)'
  out_of_scope_findings: []
  escalation_request: null
  decisions_made: []
  dead_ends: []
---

# WO-10.1 — Expose Secret-Redacted, Byte-Bounded Command Detail Payloads

## 1. Objective & Scope
Extend the Antigravity server's command serialization helper so `pio_workbench`, `pio_app_snapshot`, and `pio_app_poll_delta` return a single consistent, secret-redacted, byte-bounded command record containing `mcpRequest`, `mcpResponse`, `task.commandDesc`, and `task.pid`, without exceeding existing snapshot (`256 KB`) or delta (`128 KB`) ceilings.

## 2. Technical Specification

### 2.1 `src/agy/tools/app-only.ts`
1. **Export `MAX_COMMAND_PAYLOAD_BYTES`**:
   - Define and export `export const MAX_COMMAND_PAYLOAD_BYTES = 2048;` with a concise JSDoc comment, and document `MAX_COMMAND_PAYLOAD_BYTES` and `compactCommandRecord` in the module header's `Provides:` list per `house-style-docs`.
2. **Implement `boundCommandPayload(value: unknown, maxBytes: number = MAX_COMMAND_PAYLOAD_BYTES): unknown`**:
   - If `value === undefined`, return `undefined`.
   - Run `const redacted = redactUnknownSecrets(value);` first so legacy or current command registry entries never leak secrets.
   - Serialize `redacted` safely using `JSON.stringify(redacted)` inside a `try/catch` (falling back to `String(redacted)` when unserializable or when `JSON.stringify` returns `undefined`).
   - Measure UTF-8 serialized byte length (`Buffer.byteLength(serialized, "utf8")`).
   - If the serialized byte length is `<= maxBytes`, return `redacted` intact (preserving structured JSON objects/arrays/primitives cleanly).
   - If the serialized byte length is `> maxBytes`:
     - If `typeof redacted === "string"`: byte-safely truncate the string and append `"... [truncated]"` so that `Buffer.byteLength(JSON.stringify(result), "utf8") <= maxBytes` (avoiding splitting UTF-16 surrogate pairs).
     - Otherwise (objects/arrays/other non-string values): construct `{ truncated: true, preview }` starting from `serialized.slice(0, Math.max(128, maxBytes - 64)) + "..."` and shrink `preview` byte-safely if needed (without splitting surrogate pairs) so that `Buffer.byteLength(JSON.stringify(result), "utf8") <= maxBytes`.
3. **Export `compactCommandRecord(record: CommandRecord): Record<string, unknown>`**:
   - Add JSDoc and export `compactCommandRecord`:
     - Always include `id`, `commandDesc`, `timestamp`, `status`, `mcpToolName`, `source`, and `...(record.error ? { error: record.error } : {})`.
     - Include `...(record.mcpRequest !== undefined ? { mcpRequest: boundCommandPayload(record.mcpRequest) } : {})`.
     - Include `...(record.mcpResponse !== undefined ? { mcpResponse: boundCommandPayload(record.mcpResponse) } : {})`.
     - Map `(record.tasks ?? []).map((task) => ...)` including:
       - `taskId: task.taskId`
       - `type: task.type`
       - `status: task.status`
       - `...(task.commandDesc ? { commandDesc: redactSecretsInText(task.commandDesc) } : {})`
       - `...(typeof task.pid === "number" ? { pid: task.pid } : {})`
       - `...(task.port ? { port: task.port } : {})`
       - `...(task.exitCode !== undefined ? { exitCode: task.exitCode } : {})`
       - `...(task.logPaths ? { logPaths: task.logPaths } : {})`
       - `...(task.error ? { error: task.error } : {})`
   - Confirm `pio_app_snapshot` and `pio_app_poll_delta` use this updated `compactCommandRecord` while keeping `MAX_APP_SNAPSHOT_BYTES` (`256 * 1024`) and `MAX_APP_DELTA_BYTES` (`128 * 1024`) enforced via `enforceStructuredContentCeiling`.

### 2.2 `src/agy/tools/workbench.ts`
1. Remove the duplicate local `compactCommandRecord` function and unused `type CommandRecord` import if no longer referenced directly.
2. Import `compactCommandRecord` from `./app-only.js` so `pio_workbench`, `pio_app_snapshot`, and `pio_app_poll_delta` return identical command & task detail fields.

### 2.3 `tests/agy/app-only-mvp.test.ts`
1. Keep the test suite strictly Node-only (no React/DOM imports).
2. Add tests verifying:
   - `pio_app_snapshot` and `pio_app_poll_delta` return `mcpRequest`, `mcpResponse`, `task.commandDesc`, and `task.pid`.
   - Secrets embedded inside `mcpRequest`, `mcpResponse`, and `task.commandDesc` (e.g., bearer tokens, API keys, `PASSWORD=...`) are redacted before reaching callers.
   - Oversized `mcpResponse` payloads (`> 2048` bytes) are truncated into `{ truncated: true, preview: string }` (with serialized size `<= 2048` bytes) while keeping `pio_app_snapshot` strictly `< 256 * 1024` bytes and `pio_app_poll_delta` strictly `< 128 * 1024` bytes.

## 3. Verification & Acceptance
- Run `npm run agy:build && npx tsc --noEmit && npx eslint "src/agy/tools/app-only.ts" "src/agy/tools/workbench.ts" && npx vitest run tests/agy/app-only-mvp.test.ts`.
- Stamp verification receipt via `~/.local/bin/pa wo verify WO-10.1 --command 'npm run agy:build && npx tsc --noEmit && npx eslint "src/agy/tools/app-only.ts" "src/agy/tools/workbench.ts" && npx vitest run tests/agy/app-only-mvp.test.ts'`.

## Completion Report
_No completion report recorded._
