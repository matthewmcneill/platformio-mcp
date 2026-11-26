---
schema_version: 1
wo_id: WO-01.4
pr_id: PR-01
title: Antigravity plugin, symlink launcher, npm scripts & design spec v3 sync
complexity: standard
status: COMPLETED
allowed_files:
- plugins/pio-antigravity/**
- package.json
- docs/pio-antigravity-design-spec.md
- tests/agy/server-protocol.test.ts
forbidden_files:
- src/**
- web/**
- plugins/platformio-mcp/**
- tests/agy/policy-bypass.test.ts
- tests/agy/server-core.test.ts
- tests/agy/mvp-tools.test.ts
- tests/agy/app-only-mvp.test.ts
required_skills:
- plugin
- mcp-app-development
verification_command: npm run agy:build && npx tsc --noEmit && npx eslint "src/agy/**/*.ts"
  "src/core/action-dispatcher.ts" "src/core/policy/bypass.ts" "src/core/policy/load-policy.ts"
  "src/core/policy/revision-guard.ts" && npx vitest run tests/agy && npx vitest run
  tests --exclude tests/mcp.test.ts --exclude tests/mcp-agent-smoke.test.ts --exclude
  tests/port-claim-concurrency.test.ts --exclude tests/cli-entrypoint.test.ts --exclude
  tests/codex-plugin-skills.test.ts
max_attempts: 5
max_structural_failures: 2
spec_hash: f975f128bbb28844d8832287cf44baaae994e9967e7c0ebd1158d486f909e200
completion:
  status: COMPLETED
  attempt_num: 1
  receipt_id: rcpt_b36c9dc9845e
  commit_sha: 28ab92a4dbaadc747fff7f337d408bb6d5e997a3
  files_modified:
  - docs/pio-antigravity-design-spec.md
  - package.json
  - plugins/pio-antigravity/assets/logo.svg
  - plugins/pio-antigravity/mcp_config.json
  - plugins/pio-antigravity/plugin.json
  - plugins/pio-antigravity/rules/AGENTS.md
  - plugins/pio-antigravity/scripts/install-dev-symlink.mjs
  - plugins/pio-antigravity/scripts/launch-pio-agy.mjs
  - plugins/pio-antigravity/skills/pio-antigravity/SKILL.md
  - tests/agy/server-protocol.test.ts
  verification_summary: npm run agy:build && npx tsc --noEmit && npx eslint "src/agy/**/*.ts"
    "src/core/action-dispatcher.ts" "src/core/policy/bypass.ts" "src/core/policy/load-policy.ts"
    "src/core/policy/revision-guard.ts" && npx vitest run tests/agy && npx vitest
    run tests --exclude tests/mcp.test.ts -
  out_of_scope_findings: []
  escalation_request: null
  decisions_made: []
  dead_ends: []
---

# WO-01.4 — Antigravity Plugin, Symlink-Safe Launcher, npm Scripts & Design Spec v3 Sync

## 1. Objective & Scope
Deliver the parallel `plugins/pio-antigravity/` Antigravity plugin bundle, symlink-safe launcher and dev-install script, additive `package.json` scripts, updated `docs/pio-antigravity-design-spec.md` (v3 alignment), and end-to-end stdio protocol tests in `tests/agy/server-protocol.test.ts`.

## 2. Technical Specification

### 2.1 Parallel Antigravity Plugin (`plugins/pio-antigravity/`)
Read `/Users/mcneillm/.gemini/antigravity/builtin/skills/plugin/SKILL.md` and `/Users/mcneillm/.gemini/antigravity/builtin/skills/mcp-app-development/SKILL.md` before writing.
**Do NOT create `config/default-policy.yaml`** or reference `ACTION_POLICY_MAP` anywhere.

1. **`plugins/pio-antigravity/plugin.json`**:
   - Strictly include ONLY recognized Antigravity `plugin.json` top-level fields (no extra unknown keys!):
     - `name`: `"pio-antigravity"`
     - `displayName`: `"PIO Antigravity"`
     - `version`: `"0.1.0"`
     - `description`: concise 1-2 sentence description of Antigravity-native PlatformIO workbench & MCP Apps.
     - `logo`: `"assets/logo.svg"`
     - `suggestedPrompts`: array of 3 starter prompts covering project workbench/context, build/flash/verify, and crash backtrace/size diagnostics.
     - `author`: `{ "name": "PIO Agent Contributors" }`
     - `repository`: `{ "type": "git", "url": "https://github.com/jl-codes/platformio-mcp" }`
2. **`plugins/pio-antigravity/mcp_config.json`**:
   ```json
   {
     "mcpServers": {
       "pio": {
         "command": "node",
         "args": [
           "${PLUGIN_ROOT}/scripts/launch-pio-agy.mjs",
           "--plugin-data=${PLUGIN_DATA}"
         ],
         "env": {
           "PIO_MCP_DISABLE_DASHBOARD": "true",
           "PIO_MCP_NO_BROWSER": "true"
         }
       }
     }
   }
   ```
   - Zero `..` in `args[0]`!
3. **`plugins/pio-antigravity/scripts/launch-pio-agy.mjs`**:
   - Resolves `fileURLToPath(import.meta.url)` through `fs.realpathSync` so installing `plugins/pio-antigravity` via symlink under `~/.gemini/config/plugins/pio-antigravity` resolves cleanly to `<repoRoot>/build/agy/index.js`.
   - Prepends `~/.platformio/penv/bin`, `/opt/homebrew/bin`, and `/usr/local/bin` to `PATH` when those directories exist and are missing from `PATH`.
   - Preserves `SERVER_DATA_DIR` (`~/.platformio-mcp`) — NEVER overrides `PIO_MCP_DATA_DIR` with `--plugin-data` (forwards `--plugin-data=...` and remaining `process.argv.slice(2)` to `build/agy/index.js`).
   - Checks `fs.existsSync(targetEntry)` and emits an actionable error to `stderr` (`Run npm run agy:build first`) exiting with code `1` if missing.
   - Spawns `process.execPath` with `[targetEntry, ...args]`, `shell: false`, forwarding stdin/stdout and `SIGINT`/`SIGTERM` cleanly.
   - Exports testable helpers (`buildAugmentedPath`, `resolveLauncherPaths`, `pathsReferToSameFile`) and only auto-executes when invoked directly (`pathsReferToSameFile(process.argv[1], fileURLToPath(import.meta.url))`).
4. **`plugins/pio-antigravity/scripts/install-dev-symlink.mjs`**:
   - Symlinks `<repoRoot>/plugins/pio-antigravity` to `~/.gemini/config/plugins/pio-antigravity` (respecting `PIO_AGY_PLUGINS_DIR` override for tests).
   - Supports `--dry-run` (prints planned action and exits 0 without touching disk) and `--force` / safe idempotency when symlink already matches target.
5. **`plugins/pio-antigravity/assets/logo.svg`**:
   - Crisp self-contained square SVG (`viewBox="0 0 128 128"`, `< 4 KB`, zero external URLs/refs, readable on dark and light themes).
6. **`plugins/pio-antigravity/rules/AGENTS.md`**:
   - Plain Markdown with **zero YAML frontmatter** (< 4 KB): concise guidance on tool workflow (`pio_project_context` / `pio_workbench` -> `pio_build` -> `pio_flash` -> `pio_decode_backtrace` / `pio_size_report`), hardware lock awareness, and coexistence with `platformio-mcp`.
7. **`plugins/pio-antigravity/skills/pio-antigravity/SKILL.md`**:
   - Valid `SKILL.md` with YAML frontmatter (`name: pio-antigravity`, `description`) summarizing the curated MVP tool surface and workflows.

### 2.2 Additive `package.json` Scripts
Add ONLY these 3 scripts to `package.json` `"scripts"` (leave every existing script, dependency, and field untouched):
- `"agy:build": "tsc"`
- `"agy:test": "vitest run tests/agy"`
- `"agy:install:dev": "node plugins/pio-antigravity/scripts/install-dev-symlink.mjs"`

### 2.3 Design Spec Sync (`docs/pio-antigravity-design-spec.md`)
Update `docs/pio-antigravity-design-spec.md` to match all v3 architectural decisions:
- **Option 2 Surgical 3-Choke-Point Policy Bypass** (4 allowlisted `src/core/` files: `bypass.ts`, `load-policy.ts`, `revision-guard.ts`, `action-dispatcher.ts`; default `false`, enabled at `src/agy/index.ts` boot, zero `default-policy.yaml`, zero `ACTION_POLICY_MAP`, zero `.pio-mcp-policy.json` interference; safety annotations + `hardwareLockManager` + `redactSecretsInText` retained).
- **Complete Tool Surface = 28 Tools** (**22 model-facing + 6 app-only `visibility: ["app"]`**; `PR-01` lands 10 model + 4 app-only = 14 tools; `PR-02`/`PR-03` complete 22 + 6, plus `PIO_AGY_ENABLE_ADVANCED_TOOLS=true` gate for `pio_debug` & `pio_run_target`). Remove `pio_app_safety_overview` and `pio_app_clear_automation` and `default-policy.yaml`.
- **3 Consolidated Single-File MCP Apps** (`ui://pio-agy/cockpit/v1.html` `< 1.2 MB`, `ui://pio-agy/serial/v1.html` `< 950 KB`, `ui://pio-agy/diagnostics/v1.html` `< 950 KB` multi-view router for `backtrace`, `size`, `partition`, `pin-audit`, `telemetry`, `pipeline`, `devices`) with `< 512 KB` `structuredContent` cap.
- **Symlink-Safe Launcher & Dual Data Roots** (`launch-pio-agy.mjs`, `--plugin-data` for UI prefs, `~/.platformio-mcp` `SERVER_DATA_DIR` for shared UART locks).

### 2.4 Stdio Protocol & Launcher Integration Tests (`tests/agy/server-protocol.test.ts`)
Strictly Node-only tests verifying:
- Spawning `build/agy/index.js` directly AND spawning `plugins/pio-antigravity/scripts/launch-pio-agy.mjs` (even through a temp symlink directory simulating `~/.gemini/config/plugins/pio-antigravity`!) via `StdioClientTransport`:
  - `tools/list` returns exactly 14 tools (10 model tools without `visibility: ["app"]` + 4 `pio_app_*` tools with `_meta.ui.visibility: ["app"]`).
  - `pio_workbench` accepts `{}` and exposes `_meta.ui.resourceUri === "ui://pio-agy/cockpit/v1.html"` and `com.google.antigravity/ui` `aux_pane` + `global` entrypoints.
  - `resources/list` and `resources/read` serve all 3 `ui://pio-agy/{cockpit,serial,diagnostics}/v1.html` resources with MIME `text/html;profile=mcp-app`, empty CSP (`default-src 'none'`), and valid self-contained HTML.
- Unit checks for `buildAugmentedPath` and `install-dev-symlink.mjs --dry-run` (plus `plugin.json` and `mcp_config.json` validation).

## 3. Verification & Acceptance
- Must pass `verification_command` (build + `tsc --noEmit` + scoped `eslint` + `tests/agy` + full unit suite exclusions) cleanly with exit code 0.
- Run `~/.local/bin/pa wo verify WO-01.4` on completion.

## Completion Report
_Pending execution._
