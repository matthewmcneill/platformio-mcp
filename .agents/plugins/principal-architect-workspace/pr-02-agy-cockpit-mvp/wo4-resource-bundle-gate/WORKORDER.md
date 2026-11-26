---
schema_version: 1
wo_id: WO-02.4
pr_id: PR-02
title: UI resource bundle budget constants and strictly Node-only CI bundle gate
complexity: mechanical
status: COMPLETED
allowed_files:
- src/agy/resources.ts
- tests/agy/ui-bundles.test.ts
- tests/agy/server-core.test.ts
forbidden_files:
- src/core/**
- src/tools/**
- src/utils/**
- src/boards/**
- src/api/**
- src/index.ts
- src/agy/dispatch.ts
- src/agy/result.ts
- src/agy/index.ts
- src/agy/state/**
- src/agy/tools/**
- apps/**
- web/**
- plugins/**
- package.json
- vitest.config.ts
required_skills:
- mcp-app-development
- house-style-docs
verification_command: npm run agy:build && npx tsc --noEmit && npx eslint "src/agy/**/*.ts"
  && npm run agy:test && npx vitest run tests --exclude tests/mcp.test.ts --exclude
  tests/mcp-agent-smoke.test.ts --exclude tests/port-claim-concurrency.test.ts --exclude
  tests/cli-entrypoint.test.ts --exclude tests/codex-plugin-skills.test.ts
max_attempts: 5
max_structural_failures: 2
spec_hash: b73cc22efe5d3e75e2b614e2763e33bc34cf5a44b37847cb2976e23f3909e2dc
completion:
  status: COMPLETED
  attempt_num: 1
  receipt_id: rcpt_ffa88fd4a4a6
  commit_sha: e1d1c6f1d8ed5e022aedac3b2b7f731aa69d4f34
  files_modified:
  - src/agy/resources.ts
  - tests/agy/ui-bundles.test.ts
  verification_summary: npm run agy:build && npx tsc --noEmit && npx eslint "src/agy/**/*.ts"
    && npm run agy:test && npx vitest run tests --exclude tests/mcp.test.ts --exclude
    tests/mcp-agent-smoke.test.ts --exclude tests/port-claim-concurrency.test.ts --exclude
    tests/cli-entrypoint.test.ts --exclude te
  out_of_scope_findings: []
  escalation_request: null
  decisions_made: []
  dead_ends: []
---

# WO-02.4 — Bundle Resolution Constants & Strictly Node-Only CI Bundle Gate

## 1. Objective & Scope
Finalize bundle ceiling exports in `src/agy/resources.ts` (`cockpit < 1.2 MB`, `serial < 950 KB`, `diagnostics < 950 KB`), ensure `src/agy/resources.ts` cleanly resolves `apps/dist/cockpit.html` & `apps/dist/diagnostics.html` while keeping `serial.html` on placeholder HTML until `PR-03`, and implement the strictly Node-only CI bundle gate in `tests/agy/ui-bundles.test.ts`.

## 2. Technical Specification

### 2.1 Resource Registry (`src/agy/resources.ts`)
- Read `.agents/skills/house-style-docs/SKILL.md` and `/Users/mcneillm/.gemini/antigravity/builtin/skills/mcp-app-development/SKILL.md`.
- Export `APP_BUNDLE_MAX_BYTES` (`{ cockpit: 1_200_000, serial: 950_000, diagnostics: 950_000 } as const`) and `APP_BUNDLE_MAX_GZIP_BYTES` (`{ cockpit: 220 * 1024, serial: 200 * 1024, diagnostics: 200 * 1024 } as const`) with house-style JSDoc and update module header `Provides:` list.
- Preserve existing `UI_URIS`, `loadAppHtml` (including `PIO_AGY_APP_HTML_DIR` live dev override and CSP-clean `buildPlaceholderHtml` fallback), and `registerAgyResources` (`text/html;profile=mcp-app`, `_meta.ui: { csp: {}, prefersBorder: false }`).

### 2.2 Strictly Node-Only CI Bundle Gate (`tests/agy/ui-bundles.test.ts`)
- Strictly Node-only Vitest suite (`node:fs`, `node:path`, `node:zlib`, `@modelcontextprotocol/sdk`, `@modelcontextprotocol/ext-apps/server`; **ZERO React, DOM, or `@modelcontextprotocol/ext-apps/react` imports** — `B5`).
- Determine whether `apps/dist/cockpit.html` and `apps/dist/diagnostics.html` exist on disk or `process.env.PIO_AGY_REQUIRE_BUNDLES === "1"`:
  - When `PIO_AGY_REQUIRE_BUNDLES === "1"`, require both `apps/dist/cockpit.html` and `apps/dist/diagnostics.html` to exist and pass all assertions (failing loudly if missing).
  - When `PIO_AGY_REQUIRE_BUNDLES !== "1"` and `apps/dist/` is absent, gracefully skip bundle-artifact assertions so standalone upstream `npx vitest run tests` passes without building `apps/`.
- For both `cockpit` and `diagnostics` (when built / required):
  - `loadAppHtml(bundle)` returns `{ fromBundle: true }` and reads from `apps/dist/<bundle>.html`.
  - MCP `readResource({ uri })` on `createAgyServer()` serves `RESOURCE_MIME_TYPE` (`text/html;profile=mcp-app`) and `_meta: { ui: { csp: {}, prefersBorder: false } }`.
  - Raw UTF-8 size strictly under `APP_BUNDLE_MAX_BYTES[bundle]` (`< 1_200_000` for `cockpit`, `< 950_000` for `diagnostics`) and `zlib.gzipSync(html).byteLength` strictly under `APP_BUNDLE_MAX_GZIP_BYTES[bundle]` (`< 220 KB` for `cockpit`, `< 200 KB` for `diagnostics`).
  - Valid self-contained HTML5 (`<!doctype html>`, `</html>`, inline `<script`), zero external `http://`/`https://` `<script src>` or `<link href>`, zero `dangerouslySetInnerHTML`, zero `eval(` / `new Function(`.
- Also verify `loadAppHtml("serial")` falls back to CSP-clean placeholder HTML (`fromBundle: false`) when `apps/dist/serial.html` does not exist.
- Ensure `tests/agy/server-core.test.ts` remains clean and resilient whether bundles exist or not.

## 3. Verification & Acceptance
- Run `verification_command` (which includes full `PR-02` `charter.verification_floor`: `agy:build`, `tsc --noEmit`, `eslint`, `agy:test` with `PIO_AGY_REQUIRE_BUNDLES=1`, and root unit suite) and confirm 100% pass.
- Run `~/.local/bin/pa wo verify WO-02.4` on completion.

## Completion Report
_No completion report recorded._
