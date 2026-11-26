---
schema_version: 1
wo_id: WO-06.1
pr_id: PR-06
title: Fix buildAugmentedPath PATH precedence in launch-pio-agy.mjs and add regression
  tests
complexity: standard
status: COMPLETED
allowed_files:
- plugins/pio-antigravity/scripts/launch-pio-agy.mjs
- tests/agy/server-protocol.test.ts
forbidden_files:
- src/**
- apps/**
- docs/**
- web/**
- plugins/platformio-mcp/**
- plugins/pio-antigravity/plugin.json
- plugins/pio-antigravity/mcp_config.json
- plugins/pio-antigravity/rules/**
- plugins/pio-antigravity/skills/**
- plugins/pio-antigravity/scripts/install-dev-symlink.mjs
- tests/agy/mvp-tools.test.ts
- package.json
- vitest.config.ts
required_skills:
- house-style-docs
verification_command: npm run agy:build && npx tsc --noEmit && npx eslint "src/agy/tools/build.ts"
  && npm run agy:test
max_attempts: 5
max_structural_failures: 2
spec_hash: ebe64a9459e5738487639f73c841ebf6282186e83b60b63db701d308d05cf193
completion:
  status: COMPLETED
  attempt_num: 3
  receipt_id: rcpt_476f86ea85e7
  commit_sha: 69e61845713f111888e3f6e6b899260c15b90028
  files_modified:
  - plugins/pio-antigravity/scripts/launch-pio-agy.mjs
  - tests/agy/server-protocol.test.ts
  verification_summary: 'npm run agy:build && npx tsc --noEmit && npx eslint "src/agy/tools/build.ts"
    && npm run agy:test: Duration  1.58s (transform 1.07s, setup 0ms, import 2.09s,
    tests 2.63s, environment 1.96s)'
  out_of_scope_findings: []
  escalation_request: null
  decisions_made: []
  dead_ends: []
---

# WO-06.1 — Fix Launcher `PATH` Precedence (`buildAugmentedPath`)

## 1. Objective & Scope
Fix `buildAugmentedPath` in `plugins/pio-antigravity/scripts/launch-pio-agy.mjs` so fallback PlatformIO and Homebrew binary directories (`/opt/homebrew/bin`, `/usr/local/bin`, `~/.platformio/penv/bin`) are **appended** after existing `PATH` entries rather than prepended, preserving caller `PATH` precedence while deduplicating entries and skipping missing directories. Update and expand the `buildAugmentedPath` tests in `tests/agy/server-protocol.test.ts`.

## 2. Technical Specification

### 2.1 `plugins/pio-antigravity/scripts/launch-pio-agy.mjs`
1. **Fallback Order & Append Semantics (`buildAugmentedPath`)**:
   - Define fallback candidates in order:
     1. `"/opt/homebrew/bin"`
     2. `"/usr/local/bin"`
     3. `join(homeDir, ".platformio", "penv", "bin")`
   - Parse `existingPath` on `delimiter`, filtering empty segments (`entry.length > 0`) while preserving original order of existing entries.
   - Normalize entries for duplicate detection (`entry.toLowerCase()` when `platform === "win32"`, exact string otherwise).
   - For each candidate, append it to `appended` only if `!seen.has(key) && dirExists(candidate)` (and add `key` to `seen`).
   - Return `[...currentEntries, ...appended].join(delimiter)`.
2. **Documentation Alignment**:
   - Update the module JSDoc bullet for `buildAugmentedPath` (currently `Prepends PlatformIO and Homebrew bin dirs when present.`) and the JSDoc block on `buildAugmentedPath` itself so they accurately state that missing fallback bin directories (`/opt/homebrew/bin`, `/usr/local/bin`, `~/.platformio/penv/bin`) are appended after existing `PATH` entries to preserve `PATH` precedence.
   - Rename internal variable `prepended` to `appended`.
   - Do NOT alter `pathsReferToSameFile`, `resolveLauncherPaths`, or `launchPioAgy` behavior beyond `buildAugmentedPath`.

### 2.2 `tests/agy/server-protocol.test.ts`
1. **Strictly Node-Only (`B5`)**: Do not add DOM/React imports or touch `plugin.json`/`mcp_config.json`/other tests.
2. **Update & Expand `buildAugmentedPath` Unit Tests**:
   - Update `"augments PATH with existing PlatformIO/Homebrew bin dirs without duplicates"` to expect `"/opt/homebrew/bin:/usr/bin:/bin:${penvBin}"` (preserving `/opt/homebrew/bin` at index 0 and appending `penvBin` at the end).
   - Add tests covering:
     - Caller `PATH` precedence preserved when custom entries come first (e.g., `"/custom/venv/bin:/usr/bin:/bin"` with all 3 fallback directories existing yields `"/custom/venv/bin:/usr/bin:/bin:/opt/homebrew/bin:/usr/local/bin:${penvBin}"`).
     - Non-existent fallback directories on disk are skipped without adding missing paths.
     - Empty `existingPath` (`""`) returns only the existing fallback directories in order with no leading or trailing delimiter, and Windows case-insensitive deduplication (`platform: "win32"`, `delimiter: ";"`) works when an entry already exists in different casing.

## 3. Verification & Acceptance
- Run `npm run agy:build && npx tsc --noEmit && npx eslint "src/agy/tools/build.ts" && npm run agy:test`.
- Run `pa wo verify WO-06.1`.

## Completion Report
_No completion report recorded._
