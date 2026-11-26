---
schema_version: 1
wo_id: WO-02.1
pr_id: PR-02
title: Isolated apps Vite single-file workspace, shared bridge, theme, safe-ansi and
  vitest exclude
complexity: architect
status: COMPLETED
allowed_files:
- apps/package.json
- apps/package-lock.json
- apps/tsconfig.json
- apps/vite.config.ts
- apps/scripts/build-apps.mjs
- apps/cockpit.html
- apps/diagnostics.html
- apps/src/shared/**
- apps/src/cockpit/main.tsx
- apps/src/diagnostics/main.tsx
- apps/src/__tests__/bridge.test.ts
- apps/src/__tests__/safe-ansi.test.tsx
- package.json
- vitest.config.ts
- tests/agy/server-protocol.test.ts
- tests/agy/server-core.test.ts
forbidden_files:
- src/core/**
- src/tools/**
- src/utils/**
- src/boards/**
- src/api/**
- src/index.ts
- src/agy/**
- web/**
- plugins/**
- docs/**
required_skills:
- mcp-app-development
- house-style-docs
verification_command: npm run agy:build && npx tsc --noEmit && npx eslint "src/agy/**/*.ts"
  && npm run agy:test
max_attempts: 5
max_structural_failures: 2
spec_hash: 8c9064415cd6f94c12833a70a6c15f18eff8f1ce0e95f163536eaf047162843e
completion:
  status: COMPLETED
  attempt_num: 1
  receipt_id: rcpt_f8b2b529a21e
  commit_sha: 44f80cbc511b4679ab4fc65e5b47654ef637ecc1
  files_modified:
  - apps/cockpit.html
  - apps/diagnostics.html
  - apps/package-lock.json
  - apps/package.json
  - apps/scripts/build-apps.mjs
  - apps/src/__tests__/bridge.test.ts
  - apps/src/__tests__/safe-ansi.test.tsx
  - apps/src/cockpit/main.tsx
  - apps/src/diagnostics/main.tsx
  - apps/src/shared/bridge.ts
  - apps/src/shared/safe-ansi.tsx
  - apps/src/shared/styles.css
  - apps/src/shared/theme.ts
  - apps/tsconfig.json
  - apps/vite.config.ts
  - package.json
  - tests/agy/server-core.test.ts
  - tests/agy/server-protocol.test.ts
  - vitest.config.ts
  verification_summary: 'npm run agy:build && npx tsc --noEmit && npx eslint "src/agy/**/*.ts"
    && npm run agy:test: Duration  718ms (transform 72ms, setup 0ms, import 266ms,
    tests 240ms, environment 512ms)'
  out_of_scope_findings: []
  escalation_request: null
  decisions_made: []
  dead_ends: []
---

# WO-02.1 — Isolated `apps/` Single-File Workspace, Shared Runtime & Vitest Isolation

## 1. Objective & Scope
Create the standalone Vite + React 18 + `@modelcontextprotocol/ext-apps` single-file workspace under `apps/`, generate and commit `apps/package-lock.json`, configure root `package.json` `agy:*` scripts and `vitest.config.ts` `apps/**` exclusion, implement the shared client bridge/theme/ANSI/CSS modules under `apps/src/shared/`, provide bootstrap entry stubs for `cockpit.html` and `diagnostics.html`, and add Vitest jsdom unit tests in `apps/src/__tests__/`.

## 2. Technical Specification

### 2.1 Skills & Style Requirements
- Read `.agents/skills/house-style-docs/SKILL.md` and `/Users/mcneillm/.gemini/antigravity/builtin/skills/mcp-app-development/SKILL.md` before coding.
- Every `.ts` / `.tsx` file under `apps/src/` must include a concise JSDoc module header (`Provides:`) and JSDoc on exported symbols following `house-style-docs`.
- Strict CSP & security hygiene: zero `dangerouslySetInnerHTML`, zero `eval` / `new Function`, zero external `http://` or `https://` script/stylesheet/font/image URLs anywhere in `apps/`.

### 2.2 Workspace Setup, Build Script & Root Config (`apps/`, `package.json`, `vitest.config.ts`)
1. **`apps/package.json` & `apps/package-lock.json`**:
   - Private ESM package (`"type": "module"`, `"private": true`).
   - Runtime dependencies: `react` (`^18.3.1`), `react-dom` (`^18.3.1`), `@modelcontextprotocol/ext-apps` (`^1.7.5`), `zod` (`^4.6.7`). Do NOT install `antd`, `@ant-design/icons`, `socket.io-client`, or Tailwind CSS.
   - Dev dependencies: `@testing-library/jest-dom`, `@testing-library/react`, `@types/react`, `@types/react-dom`, `@vitejs/plugin-react`, `jsdom`, `typescript`, `vite`, `vite-plugin-singlefile`, `vitest`.
   - Scripts: `"build": "tsc --noEmit && node scripts/build-apps.mjs"`, `"test": "vitest run"`, `"typecheck": "tsc --noEmit"`.
   - Install dependencies (`npm --prefix apps install`) so `apps/package-lock.json` is generated and committed cleanly (`apps/node_modules/` and `apps/dist/` are ignored by root `.gitignore`).
2. **`apps/tsconfig.json`**:
   - Strict TypeScript (`"strict": true`, `"jsx": "react-jsx"`, `"moduleResolution": "Bundler"`, `"module": "ESNext"`, `"target": "ES2022"`, `"lib": ["ES2022", "DOM", "DOM.Iterable"]`, `"noUnusedLocals": true`, `"noUnusedParameters": true`, `"noEmit": true`).
3. **`apps/vite.config.ts` & `apps/scripts/build-apps.mjs`**:
   - Because `vite-plugin-singlefile` only supports one HTML entry per Vite build pass, `apps/scripts/build-apps.mjs` runs `vite`'s programmatic `build()` sequentially for `cockpit` (`apps/cockpit.html` -> `apps/dist/cockpit.html`) and `diagnostics` (`apps/diagnostics.html` -> `apps/dist/diagnostics.html`) with `viteSingleFile()`, `emptyOutDir: false` (clearing `apps/dist` once at start), and `cssCodeSplit: false`.
   - `build-apps.mjs` verifies each output file exists, checks raw + gzip sizes (`cockpit.html < 1_200_000` raw / `< 220 * 1024` gzip; `diagnostics.html < 950_000` raw / `< 200 * 1024` gzip), and fails if external `http(s)://` `<script src>` / `<link href>` or `dangerouslySetInnerHTML` appear.
   - `apps/vite.config.ts` uses `react()` + `viteSingleFile()` and sets `test: { environment: "jsdom" }`.
4. **Bootstrap Entry HTML & Stubs**:
   - `apps/cockpit.html` (pointing to `/src/cockpit/main.tsx`) and `apps/diagnostics.html` (pointing to `/src/diagnostics/main.tsx`) with zero external URLs.
   - Minimal React 18 mount stubs in `apps/src/cockpit/main.tsx` and `apps/src/diagnostics/main.tsx` using `useAgyHostContext` so `npm run agy:build` produces valid single-file bundles immediately (to be replaced with full UIs in `WO-02.2` and `WO-02.3`).
5. **Root `package.json` & `vitest.config.ts`**:
   - Update only additive `agy:*` scripts in `package.json`:
     - `"agy:build:apps": "npm --prefix apps run build"`
     - `"agy:build": "tsc && npm run agy:build:apps"`
     - `"agy:test": "PIO_AGY_REQUIRE_BUNDLES=1 vitest run tests/agy && npm --prefix apps test"`
   - Add `"apps/**"` alongside `"web/**"` in `vitest.config.ts` `test.exclude` so `npx vitest run tests ...` (whose `tests` substring matches `__tests__`) never tries to execute `apps/src/__tests__/` under root Node Vitest.
   - Update `tests/agy/server-protocol.test.ts` script expectations (`agy:build` and `agy:test` matching the new values above — keep `14` tools count untouched until `WO-02.3`) and update `tests/agy/server-core.test.ts` `loadAppHtml` placeholder assertion so it tests unbundled fallback against `serial` (or mocked missing dist) rather than assuming `cockpit.html` is absent from `apps/dist/`.

### 2.3 Shared Runtime (`apps/src/shared/`)
1. **`apps/src/shared/bridge.ts`**:
   - `RpcQueue`: enforces `maxInFlight = 4` (`MAX_IN_FLIGHT = 4`) and `maxBackground = 2` (`MAX_BACKGROUND_IN_FLIGHT = 2`).
     - `enqueueInteractive<T>(task: () => Promise<T>)`: queued ahead of background work; can use any free slot up to `maxInFlight`.
     - `enqueueBackground<T>(task: () => Promise<T>)`: runs only when `inFlight < maxInFlight` AND `backgroundInFlight < maxBackground`, reserving at least 2 slots for interactive user clicks.
     - `callServerTool(app, params, priority?)`: wraps `app.callServerTool(params)` inside the queue.
     - `getStats()`: returns `{ inFlight, backgroundInFlight, queuedInteractive, queuedBackground }`.
   - `createDeltaPoller(options)`: single-flight, visibility-aware delta polling wrapper around `pio_app_poll_delta`:
     - Active interval: `500 ms`; backs off to `4_000 ms` after consecutive idle (`unchanged: true`) responses (e.g., 6 consecutive idle polls). Resets to `500 ms` on `unchanged: false` or `notifyActivity()`.
     - Drops/coalesces overlapping ticks while a poll request is already in flight.
     - Pauses when `document.visibilityState === "hidden"` and runs an immediate catch-up tick on transition back to `"visible"`.
     - Exports `start()`, `stop()`, `notifyActivity()`, `triggerNow()`.
   - `pathToFileUri(absPath)` & `openWorkspaceFile(app, absPath): Promise<boolean>`:
     - Rejects empty or non-absolute paths cleanly returning `false`.
     - Sends `app.request({ method: "com.google.antigravity/toggle-aux-pane", params: { tabType: "fileView", uri } }, ToggleAuxPaneResultSchema)` (`z.object({ isError: z.boolean().optional() }).passthrough()`).
     - Returns `true` only when no error is thrown and `result?.isError !== true`; returns `false` on `isError: true`, `-32601` (method not found), or rejection so callers fall back gracefully.
   - Capability gating helpers:
     - `canUpdateModelContext(app): boolean`
     - `attachModelContext(app, params): Promise<boolean>`
     - `canSendMessage(app): boolean`
     - `sendChatMessage(app, text, target?: "current" | "new"): Promise<{ sent: boolean; conversationId?: string }>` (passing `_meta: { "com.google.antigravity/message": { target: "new" } }` when `target === "new"`).
2. **`apps/src/shared/theme.ts`**:
   - `useAgyHostContext({ appInfo, capabilities?, autoResize? })`:
     - Instantiates `App`, registers `ontoolinput`, `ontoolresult`, `ontoolcancelled`, and `onhostcontextchanged` BEFORE calling `app.connect()`.
     - Calls `applyDocumentTheme()` and `applyHostStyleVariables()` immediately after `app.connect()` resolves and on every `onhostcontextchanged`.
     - Exposes `{ app, isConnected, error, hostContext, capabilities, toolInput, toolResult, toolCancelledReason, isGlobalSurface }`, where `isGlobalSurface` is `true` when connected and host capabilities lack both `message` and `updateModelContext`.
3. **`apps/src/shared/safe-ansi.tsx`**:
   - Pure React ANSI SGR parser (`parseAnsiLines(text, maxLines?)`, `<SafeAnsiLog text={...} maxLines={...} className={...} />`) rendering `<span>` nodes with CSS classes (`agy-ansi-*`).
   - Handles `\r\n` vs standalone `\r` (overwriting the active line cleanly in place) and strips unsafe/non-SGR escape sequences without `dangerouslySetInnerHTML`.
4. **`apps/src/shared/styles.css`**:
   - Compact stylesheet strictly using `--color-*`, `--font-sans`, `--font-mono`, `--border-radius-*` CSS variables with light/dark `color-scheme` fallbacks and zero external CDN/font URLs.
5. **Unit Tests (`apps/src/__tests__/bridge.test.ts`, `apps/src/__tests__/safe-ansi.test.tsx`)**:
   - Test `RpcQueue` concurrency limits (`<= 4` total, `<= 2` background, interactive priority), `createDeltaPoller` backoff (`500ms` -> `4000ms`), single-flight suppression, and visibility pause/resume.
   - Test `openWorkspaceFile` (`file://` URI, `isError: true`, `-32601` fallback) and capability-gated `attachModelContext` / `sendChatMessage`.
   - Test `<SafeAnsiLog />` SGR colors, `\r` progress overwrite, and literal escaping of `<script>` / `<img onerror=...>` payloads.

## 3. Verification & Acceptance
- Run `verification_command` and confirm zero TypeScript, ESLint, Vite build, Vitest Node, or Vitest jsdom errors.
- Confirm `apps/package-lock.json` is generated and ready to commit (`apps/node_modules/` and `apps/dist/` remain untracked via `.gitignore`).
- Run `~/.local/bin/pa wo verify WO-02.1` on completion.

## Completion Report
_No completion report recorded._
