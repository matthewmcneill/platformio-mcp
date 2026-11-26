# PIO Antigravity (Option A) — Architecture & Tool-Catalog Design Specification (v3)

| Field | Value |
| :--- | :--- |
| **Date** | `2026-11-26` (v3 Sync) |
| **Companion Investigation** | [`mcp-apps-investigation.md`](./mcp-apps-investigation.md) |
| **Plugin Identity** | `pio-antigravity` (MCP server key `pio`; Antigravity namespaced server `pio-antigravity_pio`) |
| **Fork Architecture** | Isolated additive layer (`src/agy/`, `apps/`, `plugins/pio-antigravity/`, `tests/agy/`) over Option-2 4-file policy bypass in `src/core/` with untouched `src/tools/`, `src/utils/`, `src/boards/`, `src/api/`, `src/index.ts`, and `web/` |
| **Policy Posture** | **Option 2 Surgical 3-Choke-Point Policy Bypass** (`standalone` in-memory state enabled on `src/agy/index.ts` boot; default `false` elsewhere; zero `default-policy.yaml`, zero `ACTION_POLICY_MAP`, zero `.pio-mcp-policy.json` interference; safety annotations + `hardwareLockManager` + `redactSecretsInText` retained) |
| **Protocol Stack** | `@modelcontextprotocol/sdk/server/mcp.js` (`McpServer`), `@modelcontextprotocol/ext-apps/server` (`registerAppTool`, `registerAppResource`, `RESOURCE_MIME_TYPE`), `@modelcontextprotocol/ext-apps` & `@modelcontextprotocol/ext-apps/react` (`v1.7.5`), Antigravity extensions (`com.google.antigravity/ui`, `com.google.antigravity/message`, `com.google.antigravity/toggle-aux-pane`) |
| **Status** | `PR-01`–`PR-05` Complete: Option-2 4-file surgical bypass, 28 standard tools = 22 model + 6 app-only + 2 optional advanced tools in `src/agy/tools/advanced.ts`, 3 consolidated single-file MCP Apps |

---

## 1. Architectural Principles & Minimal-Core-Mutation Contract

### 1.1 The Isolation & Option-2 Surgical Bypass Rule

`pio-antigravity` is built as an **isolated additive layer** inside the `platformio-mcp` fork so upstream merges and existing CLI/MCP workflows stay clean and deterministic:

| Layer / File | Integration Mechanism | Core Files Modified |
| :--- | :--- | :--- |
| **Option-2 Policy Bypass** | Default-off (`false`) in-memory bypass flag in [`src/core/policy/bypass.ts`](../src/core/policy/bypass.ts) activated once at `src/agy/index.ts` boot via `enablePolicyBypassMode()`. Returns `buildBypassPolicyState()` (`profile: "standalone"`, `source: "bypass:standalone"`, `digest: "bypass-standalone-v1"`) with zero disk I/O and zero `.pio-mcp-policy.json` / `~/.platformio-mcp/policy.yaml` interference across 3 choke points: [`load-policy.ts`](../src/core/policy/load-policy.ts), [`revision-guard.ts`](../src/core/policy/revision-guard.ts), and [`action-dispatcher.ts`](../src/core/action-dispatcher.ts). | **4 allowlisted files only** (`bypass.ts`, `load-policy.ts`, `revision-guard.ts`, `action-dispatcher.ts`) |
| **Tool Dispatch & Redaction** | [`src/agy/dispatch.ts`](../src/agy/dispatch.ts) (`dispatchAgyTool`) drops `ACTION_POLICY_MAP` and `.pio-mcp-policy.json` resolution; owns `mcpContext.run`, command ledger (`registerCommand` / `updateCommandStatus`), `redactSecretsInText` / `redactUnknownSecrets`, `PlatformIOError` normalization, and `< 512 KB` `structuredContent` ceiling enforcement. | **0** |
| **Event Bus & Telemetry** | [`src/agy/state/event-tracker.ts`](../src/agy/state/event-tracker.ts) (`EventTracker`) attaches listeners to the `portalEvents` `EventEmitter` singleton exported by [`src/api/events.ts`](../src/api/events.ts) (`revision` counter, per-domain dirty flags, redacted log ring buffers, lazy 15s hardware scan). [`src/api/server.ts`](../src/api/server.ts) (Express/Socket.IO) is **never imported**. | **0** |
| **MCP Server & Tool Catalog** | [`src/agy/index.ts`](../src/agy/index.ts) (`createAgyServer`) instantiates `McpServer` (`@modelcontextprotocol/sdk/server/mcp.js`) and registers tools/resources with `registerAppTool` and `registerAppResource` (`@modelcontextprotocol/ext-apps/server`). Completely bypasses [`src/index.ts`](../src/index.ts), `MCP_ACTIONS`, and `src/adapters/*`. | **0** |
| **TypeScript Build** | Root [`tsconfig.json`](../tsconfig.json) already specifies `"include": ["src/**/*"]`, `"outDir": "./build"`, `"module": "NodeNext"`, and `"strict": true`. `src/agy/**/*.ts` compiles automatically into `build/agy/` with zero `tsconfig.json` edits. | **0** |
| **MCP Apps Frontend (`apps/`)** | Dedicated Vite + React 18 + `@modelcontextprotocol/ext-apps` single-file workspace (`PR-02`–`PR-04`) producing **3 consolidated bundles**: `cockpit.html`, `serial.html`, `diagnostics.html`. Zero Ant Design, zero Socket.IO, zero imports from `web/`. [`src/agy/resources.ts`](../src/agy/resources.ts) serves these bundles from `apps/dist/` (or clean CSP-compliant placeholder HTML5 fallbacks if missing). | **0** |
| **Plugin Packaging & Tests** | Symlink-safe parallel Antigravity plugin under `plugins/pio-antigravity/` and Node-only Vitest suite under `tests/agy/`. Coexists cleanly alongside `plugins/platformio-mcp/`. | **0** *(additive `agy:*` scripts in `package.json`)* |

### 1.2 One-Way Dependency Architecture

```mermaid
flowchart TB
  subgraph Host["Antigravity Host Surfaces"]
    INLINE["Inline Diagnostics (<=800px: diagnostics/v1.html)"]
    AUX["Side Pane (aux_pane: cockpit/v1.html, serial/v1.html, fileView)"]
    GLOB["Sidebar Full-Page (global: cockpit/v1.html)"]
  end

  subgraph Apps["3 Consolidated Single-File MCP Apps (apps/dist/*.html)"]
    UI["React 18 + @modelcontextprotocol/ext-apps + RpcQueue (<=4 in-flight)"]
  end

  subgraph Agy["src/agy/ (Isolated Antigravity MCP Server Layer)"]
    SRV["McpServer + StdioServerTransport (src/agy/index.ts)"]
    DISP["Unified Dispatcher + Result Envelope (dispatch.ts, result.ts)"]
    RES["3-Bundle UI Resource Registry (resources.ts)"]
    TRACK["EventTracker + PrefsStore (event-tracker.ts, prefs-store.ts)"]
    MTOOLS["22 Model-Facing Tools (10 in PR-01, 22 in PR-03)"]
    ATOOLS["6 App-Only Tools (visibility: app; 4 in PR-01, 6 in PR-03)"]
  end

  subgraph Core["Existing Core + 4-File Option-2 Bypass"]
    BYPASS["src/core/policy/bypass.ts + 3 choke points"]
    TOOLS["src/tools/* (build, upload, monitor, analysis, agent, boards, libraries, ota, coredump, partition)"]
    CORE["src/core/* (flash, serial/session-manager, esp-direct-upload, tasks, power, memory, target-resolution, port-diagnostics)"]
    UTILS["src/utils/* (lock-manager, command-registry, build-cache, workspace-registry, process-manager)"]
    BOARDS["src/boards/* (esp32-profile.ts)"]
    EVENTS["src/api/events.ts (portalEvents singleton only)"]
  end

  Host <-->|"JSON-RPC over postMessage"| UI
  Host <-->|"MCP stdio via launch-pio-agy.mjs"| SRV
  SRV -->|"enablePolicyBypassMode()"| BYPASS
  SRV --> RES
  SRV --> MTOOLS
  SRV --> ATOOLS
  RES -.->|"Reads apps/dist/*.html or placeholder"| UI
  MTOOLS --> DISP
  ATOOLS --> DISP
  ATOOLS --> TRACK
  DISP --> TOOLS
  DISP --> CORE
  DISP --> UTILS
  DISP --> BOARDS
  TRACK -->|"Subscribes via EventEmitter.on()"| EVENTS
```

> [!IMPORTANT]
> **Hard Boundary:** `src/agy/` **never** imports [`src/api/server.ts`](../src/api/server.ts), [`src/core/dashboard.ts`](../src/core/dashboard.ts), [`src/index.ts`](../src/index.ts), `src/adapters/*`, `web/*`, or `plugins/platformio-mcp/*`. Zero mutations are permitted in `src/tools/`, `src/utils/`, `src/boards/`, `src/api/`, `src/index.ts`, or `web/`.

---

## 2. Curated MCP Tool Catalog (22 Model Tools + 6 App-Only Tools = 28 Total)

### 2.1 Tool Design Principles

1. **Collapse 70+ Redundant Tools to 22 Orthogonal Capabilities**: Eliminate legacy `pio_*` compatibility shims and overlapping `agent_*` wrappers so the model sees one unambiguous verb per intent (`10` model tools landed in `PR-01`; `+12` in `PR-03`). Two power-user tools (`pio_debug`, `pio_run_target`) are optionally gated behind `PIO_AGY_ENABLE_ADVANCED_TOOLS=true` in [`src/agy/tools/advanced.ts`](../src/agy/tools/advanced.ts).
2. **Strict Read-Only vs. Mutating Annotations**: Every inspection/diagnostic tool sets `readOnlyHint: true, destructiveHint: false` so Antigravity executes discovery uninterrupted. Physical hardware writes (`pio_flash`, `pio_serial_write`), destructive cleans (`pio_clean`), hardware tests (`pio_test`), package mutations (`pio_manage_packages`), and process/lock resets (`pio_task_control`) declare `destructiveHint: true` so Antigravity's native tool confirmation guards hardware side effects.
3. **Dual-Payload Discipline & Strict `< 512 KB` Ceiling**: Every UI-bound tool returns concise text in `content` and typed JSON in `structuredContent` enforced strictly `< 512 KB` (`MAX_STRUCTURED_CONTENT_BYTES = 512 * 1024` in [`src/agy/result.ts`](../src/agy/result.ts)), keeping well below Antigravity's `1 MiB` trajectory limit.
4. **Zero-Context UI Plumbing (`visibility: ["app"]`)**: Workbench hydration, delta polling, log-tail reading, UI preference persistence, ELF symbol paging, and workspace registration live exclusively in **6 `_meta.ui.visibility: ["app"]` tools** (`4` landed in `PR-01`, `+1` in `PR-02`, `+1` in `PR-03`). Raw MCP `tools/list` returns all registered tools (`14` in `PR-01`, `28` when complete); Antigravity filters `visibility: ["app"]` tools from the LLM while allowing `app.callServerTool()`.

---

### 2.2 Master Catalog — 22 Model-Facing Tools

| # | Tool Name | PR | Domain | `readOnly` | `destructive` | `idempotent` | `openWorld` | UI Binding / Surface (`widget`) |
| :-: | :--- | :---: | :--- | :---: | :---: | :---: | :---: | :--- |
| 1 | `pio_workbench` | `PR-01` | Discovery | `true` | `false` | `true` | `false` | `ui://pio-agy/cockpit/v1.html` (`aux_pane`, `global`; `cockpit`) |
| 2 | `pio_project_context` | `PR-01` | Discovery | `true` | `false` | `true` | `false` | Text/JSON only |
| 3 | `pio_devices` | `PR-01` | Discovery | `true` | `false` | `true` | `false` | `ui://pio-agy/diagnostics/v1.html` (`devices` in `PR-04`) |
| 4 | `pio_task_status` | `PR-01` | Discovery | `true` | `false` | `true` | `false` | Text/JSON only |
| 5 | `pio_build` | `PR-01` | Build/WS | `false` | `false` | `false` | `true` | `ui://pio-agy/diagnostics/v1.html` (`pipeline` in `PR-04`, explicit `operation: "build"`) |
| 6 | `pio_clean` | `PR-01` | Build/WS | `false` | `true` | `true` | `false` | Text/JSON only |
| 7 | `pio_flash` | `PR-01` | Hardware | `false` | `true` | `false` | `false` | `ui://pio-agy/diagnostics/v1.html` (`pipeline` in `PR-04`) |
| 8 | `pio_task_control` | `PR-01` | Hardware | `false` | `true` | `true` | `false` | Text/JSON only |
| 9 | `pio_decode_backtrace` | `PR-01` | Diagnostics | `true` | `false` | `true` | `false` | `ui://pio-agy/diagnostics/v1.html` (`inline`; `backtrace`) |
| 10 | `pio_size_report` | `PR-01` | Diagnostics | `true` | `false` | `true` | `false` | `ui://pio-agy/diagnostics/v1.html` (`inline`; `size`) |
| 11 | `pio_boards` | `PR-03` | Discovery | `true` | `false` | `true` | `false` | Text/JSON only |
| 12 | `pio_libraries` | `PR-03` | Discovery | `true` | `false` | `true` | `true` | Text/JSON only |
| 13 | `pio_project_init` | `PR-03` | Build/WS | `false` | `false` | `false` | `true` | Text/JSON only |
| 14 | `pio_check` | `PR-03` | Build/WS | `false` | `false` | `false` | `true` | Text/JSON only |
| 15 | `pio_test` | `PR-03` | Build/WS | `false` | `true` | `false` | `false` | `ui://pio-agy/diagnostics/v1.html` (`inline`; `pipeline` in `PR-04`, explicit `operation: "test"`) |
| 16 | `pio_manage_packages` | `PR-03` | Build/WS | `false` | `true` | `false` | `true` | Text/JSON only |
| 17 | `pio_serial_monitor` | `PR-03` | Hardware | `false` | `false` | `false` | `false` | `ui://pio-agy/serial/v1.html` (`aux_pane`) |
| 18 | `pio_serial_write` | `PR-03` | Hardware | `false` | `true` | `false` | `false` | Text/JSON only |
| 19 | `pio_partition_table` | `PR-03` | Diagnostics | `true` | `false` | `true` | `false` | `ui://pio-agy/diagnostics/v1.html` (`inline`; `partition` in `PR-04`) |
| 20 | `pio_partition_compare` | `PR-03` | Diagnostics | `true` | `false` | `true` | `false` | `ui://pio-agy/diagnostics/v1.html` (`inline`; `partition` in `PR-04`) |
| 21 | `pio_pin_audit` | `PR-03` | Diagnostics | `true` | `false` | `true` | `false` | `ui://pio-agy/diagnostics/v1.html` (`inline`; `pin-audit` in `PR-04`) |
| 22 | `pio_telemetry_profile` | `PR-03` | Diagnostics | `false` | `false` | `false` | `false` | `ui://pio-agy/diagnostics/v1.html` (`inline`; `telemetry` in `PR-04`) |

---

### 2.3 Detailed Tool Schemas & Core Backings

#### Landed in `PR-01` (10 Model-Facing Tools)

1. **`pio_workbench`** ([`src/agy/tools/workbench.ts`](../src/agy/tools/workbench.ts))
   - **Purpose**: Opens or updates the PIO Workbench cockpit in Antigravity's `aux_pane` or `global` sidebar. Every argument is optional because entrypoint launches send `{}`.
   - **`_meta`**:
     ```json
     {
       "ui": { "resourceUri": "ui://pio-agy/cockpit/v1.html" },
       "com.google.antigravity/ui": {
         "entrypoints": [
           { "type": "aux_pane", "title": "PIO Workbench" },
           { "type": "global", "title": "PIO Workbench" }
         ]
       }
     }
     ```
   - **Input Schema (`PioWorkbenchInputSchema`)**: `{ projectDir?: string, focus?: "tasks" | "logs" | "devices" | "config", taskId?: string }`
   - **Core Backing**: Resolves `activeProjectDir` via `ctx.projectDir ?? prefs.activeWorkspace ?? tracker.getLastWorkspaceDir() ?? workspaces[0]`; returns bounded snapshot (`widget: "cockpit"`, `activeProjectDir`, `workspaces` max 50, `devices`, `commands` max 25, `spoolers`, `lockState`, `focus`, `taskId`, `revision`, `prefs`).

2. **`pio_project_context`** ([`src/agy/tools/project.ts`](../src/agy/tools/project.ts))
   - **Purpose**: Single-call pre-flight snapshot collapsing project layout, environments, source files, build-cache readiness, readiness validation, optional resolved config, optional system info, and effective policy status.
   - **Input Schema (`PioProjectContextInputSchema`)**: `{ projectDir: string, includeBuildHistory?: boolean, includeConfig?: boolean, includeSystemInfo?: boolean, validate?: boolean }`
   - **Core Backing**: `getProjectContext()` ([`src/tools/projects.ts`](../src/tools/projects.ts)), `agentValidateProject()` ([`src/tools/agent.ts`](../src/tools/agent.ts)), `getProjectConfig()`, `getSystemInfo()`, `getPolicyStatus()` ([`src/core/policy/status.ts`](../src/core/policy/status.ts)).

3. **`pio_devices`** ([`src/agy/tools/devices.ts`](../src/agy/tools/devices.ts))
   - **Purpose**: Lists attached serial hardware, resolves target bindings (`projectDir` + `environment` → port), shows active monitor spoolers and `hardwareLockManager` lock custody, and optionally runs port diagnostics (`diagnosePort`) via direct `inspectPortDiagnostics` ([`src/core/devices/port-diagnostics.ts`](../src/core/devices/port-diagnostics.ts)) (zero `src/tools/run-target.ts` coupling).
   - **UI**: `ui://pio-agy/diagnostics/v1.html` (`widget: "devices"`).
   - **Input Schema (`PioDevicesInputSchema`)**: `{ projectDir?: string, environment?: string, diagnosePort?: string }`
   - **Core Backing**: `listDevices()` ([`src/tools/devices.ts`](../src/tools/devices.ts)), `resolveTarget()` ([`src/core/target-resolution.ts`](../src/core/target-resolution.ts)), `getSpoolerStates()` ([`src/tools/monitor.ts`](../src/tools/monitor.ts)), `hardwareLockManager.getLockStatus()`, `inspectPortDiagnostics()` ([`src/core/devices/port-diagnostics.ts`](../src/core/devices/port-diagnostics.ts)).

4. **`pio_task_status`** ([`src/agy/tools/build.ts`](../src/agy/tools/build.ts))
   - **Purpose**: Inspects one background `taskId` (`mode: "task"`), lists project task history (`mode: "history"`), or summarizes recent global + workspace tasks when called with `{}` (`mode: "global"`).
   - **Input Schema (`PioTaskStatusInputSchema`)**: `{ projectDir?: string, taskId?: string, limit?: number, status?: "running" | "success" | "error" | "terminated" }`
   - **Core Backing**: `checkTaskStatusSummaryCore()`, `listTaskHistoryCore()` ([`src/core/tasks.ts`](../src/core/tasks.ts)), `getCommandHistory()`, `getWorkspaces()`.

5. **`pio_build`** ([`src/agy/tools/build.ts`](../src/agy/tools/build.ts))
   - **UI**: `ui://pio-agy/diagnostics/v1.html` (`widget: "pipeline"`, explicit `operation: "build"`).
   - **Input Schema (`PioBuildInputSchema`)**: `{ projectDir: string, environment?: string, verbose?: boolean, background?: boolean, jobs?: number, forceExecution?: boolean }`
   - **Core Backing**: Calls `agentBuildDiagnose()` ([`src/tools/agent.ts`](../src/tools/agent.ts)) for standard foreground builds (structured diagnostics, build-cache hit status, RAM/Flash summary); delegates to `buildProject()` ([`src/tools/build.ts`](../src/tools/build.ts)) when `background: true`, `jobs` is set, or `forceExecution: true`.

6. **`pio_clean`** ([`src/agy/tools/build.ts`](../src/agy/tools/build.ts))
   - **Input Schema (`PioCleanInputSchema`)**: `{ projectDir: string, environment?: string, full?: boolean, background?: boolean }`
   - **Core Backing**: `cleanProject()` ([`src/tools/build.ts`](../src/tools/build.ts)).

7. **`pio_flash`** ([`src/agy/tools/flash.ts`](../src/agy/tools/flash.ts))
   - **UI**: `ui://pio-agy/diagnostics/v1.html` (`widget: "pipeline"`).
   - **Input Schema (`PioFlashInputSchema`)**: `{ projectDir: string, target?: "firmware" | "filesystem" | "ota", environment?: string, port?: string, host?: string, otaPort?: number, auth?: string, fastDirect?: boolean, noBuild?: boolean, appOnly?: boolean, beforeReset?: "default_reset" | "usb_reset" | "no_reset" | "no_reset_no_sync" | "default-reset" | "usb-reset" | "no-reset" | "no-reset-no-sync", bootloopRetryTimeoutMs?: number, verbose?: boolean, background?: boolean, startMonitorAfter?: boolean, verify?: { expect?: string[], failOn?: string[], timeoutSeconds?: number, stabilityWindowSeconds?: number, autoBuild?: boolean } }`
   - **Core Backing**:
     - `target === "ota"` → `executeOtaUpload()` ([`src/tools/ota.ts`](../src/tools/ota.ts)).
     - `target === "filesystem"` → `hardwareLockManager.withImplicitLock(() => uploadFilesystem(...))` ([`src/tools/upload.ts`](../src/tools/upload.ts)).
     - `verify` supplied → `agentFlashMonitorVerify()` ([`src/tools/agent.ts`](../src/tools/agent.ts)).
     - Default `"firmware"` → `uploadFirmwareCore()` ([`src/core/flash.ts`](../src/core/flash.ts)) forwarding `noBuild`, `appOnly`, `beforeReset`, and `bootloopRetryTimeoutMs` ([`src/core/esp-direct-upload.ts`](../src/core/esp-direct-upload.ts)).

8. **`pio_task_control`** ([`src/agy/tools/build.ts`](../src/agy/tools/build.ts))
   - **Input Schema (`PioTaskControlInputSchema`)**: `{ action: "cancel_task" | "release_lock" | "reset_server", projectDir?: string, taskId?: string, sessionId?: string }`
   - **Core Backing**: `cancelTaskCore()` ([`src/core/tasks.ts`](../src/core/tasks.ts)), `hardwareLockManager.releaseLock()`, `killAllTrackedProcesses()`.

9. **`pio_decode_backtrace`** ([`src/agy/tools/diagnostics.ts`](../src/agy/tools/diagnostics.ts))
   - **UI**: `ui://pio-agy/diagnostics/v1.html` (`inline`, `structuredContent.widget = "backtrace"`).
   - **Input Schema (`PioDecodeBacktraceInputSchema`)**: `{ projectDir: string, environment: string, text?: string, coredumpPath?: string, includeAllHex?: boolean, expectedElfSha256?: string }`
   - **Core Backing**: `decodeBacktrace()` ([`src/tools/analysis.ts`](../src/tools/analysis.ts)) for crash text; offline core dumps via `executeCoredump()` ([`src/tools/coredump.ts`](../src/tools/coredump.ts)) with ELF resolution via `.pio/build/<env>/firmware.elf` → `findFirmwareArtifact()` → `collectBuildMetadata()` (`PR-01` Option-2 bypass allows `executeCoredump` with zero `POLICY_DENIED`).

10. **`pio_size_report`** ([`src/agy/tools/diagnostics.ts`](../src/agy/tools/diagnostics.ts))
    - **UI**: `ui://pio-agy/diagnostics/v1.html` (`inline`, `structuredContent.widget = "size"`).
    - **Input Schema (`PioSizeReportInputSchema`)**: `{ projectDir: string, environment: string, top?: number, filter?: string, expectedElfSha256?: string }`
    - **Core Backing**: `firmwareSizeReport()` ([`src/tools/analysis.ts`](../src/tools/analysis.ts)).

#### Landed in `PR-03` (12 Additional Model-Facing Tools → 22 Total)

11. **`pio_boards`**: `{ query?, boardId?, platform?, framework?, limit? }` → `searchBoards()`, `listBoards()`, `getBoardInfo()` ([`src/tools/boards.ts`](../src/tools/boards.ts)).
12. **`pio_libraries`**: `{ mode: "installed" | "search" | "deps_check" | "outdated", projectDir?, environment?, query?, limit? }` → `listInstalledLibraries()`, `searchLibraries()`, `inspectDependencies()`, `executePackageAction()`.
13. **`pio_project_init`**: `{ projectDir, board, framework?, platform? }` → `initProjectCore()` + `addWorkspace()`.
14. **`pio_check`**: `{ projectDir, environment?, severity?, pattern?, tool?, skipPackages? }` → `checkProject()`.
15. **`pio_test`**: `{ projectDir, environment?, filter?, ignore?, compileOnly?, withoutBuilding?, withoutUploading?, port? }` (`operation: "test"`) → `runTests()`.
16. **`pio_manage_packages`**: `{ action: "install" | "update" | "uninstall", projectDir, library, environment? }` → `installLibrary()`, `updateLibrary()`, `uninstallLibrary()`.
17. **`pio_serial_monitor`**: `{ action?: "status" | "start" | "stop" | "read" | "capture" | "health", projectDir?, port?, sessionId?, baudRate?, cursor?, durationSeconds?, expect?, maxLines? }` (`_meta.ui.resourceUri = "ui://pio-agy/serial/v1.html"`, `aux_pane` entrypoint) → unified `PolicySerialSessionService` singleton in [`src/agy/state/serial-service.ts`](../src/agy/state/serial-service.ts).
18. **`pio_serial_write`**: `{ sessionId, data, appendNewline? }` (`destructiveHint: true`) → `PolicySerialSessionService` write path.
19. **`pio_partition_table`**: `{ projectDir, environment? }` → `executePartitionTable()` (`ui://pio-agy/diagnostics/v1.html`, `widget: "partition"`).
20. **`pio_partition_compare`**: `{ projectDir, environment?, port? }` → partition diff against connected device (`ui://pio-agy/diagnostics/v1.html`, `widget: "partition"`).
21. **`pio_pin_audit`**: `{ projectDir, environment?, includeBoardReport? }` → `agentSafePinAudit()`, `agentGenerateBoardReport()`, `esp32BoardProfile` (`ui://pio-agy/diagnostics/v1.html`, `widget: "pin-audit"`).
22. **`pio_telemetry_profile`**: `{ mode: "memory" | "power", projectDir, port?, baudRate?, seconds?, source?, stackUnit?, sleepThresholdMa? }` → `analyzeMemoryTelemetry()`, `analyzePowerObservations()` (`ui://pio-agy/diagnostics/v1.html`, `widget: "telemetry"`).

> [!TIP]
> **Optional Opt-In Advanced Tools (`PIO_AGY_ENABLE_ADVANCED_TOOLS=true`) in [`src/agy/tools/advanced.ts`](../src/agy/tools/advanced.ts):**
> Power users running JTAG/SWD probes or custom SCons targets can opt into two gated tools without cluttering everyday model context:
> - **`pio_debug`** (wrapping `debug_start` / `debug_cmd` / `debug_list` / `debug_stop`)
> - **`pio_run_target`** (`destructiveHint: true`, wrapping `classifyTargetEffects()` + `dispatchAuthorizedTarget()` + `buildTarget()` directly for custom targets or `erase_flash` without importing `src/tools/run-target.ts`).

---

### 2.4 App-Only Tool Catalog (6 Tools — `_meta: { ui: { visibility: ["app"] } }`)

All 6 UI plumbing tools are tagged `_meta: { ui: { visibility: ["app"] } }` so Antigravity hides them from the LLM while letting MCP Apps invoke them via `app.callServerTool()`:

| App-Only Tool | PR | Inputs | Output Payload & Max Budget | Purpose / Core Backing |
| :--- | :---: | :--- | :--- | :--- |
| **`pio_app_snapshot`** | `PR-01` | `{ projectDir?: string }` | `{ activeProjectDir, workspaces, devices, commands, spoolers, lockState, prefs, revision, projectContext? }` (`< 256 KB`) | Single-flight Workbench boot hydration without approaching Antigravity's 4-in-flight RPC limit. |
| **`pio_app_poll_delta`** | `PR-01` | `{ projectDir?: string, sinceRevision: number, activeTaskId?: string, logCursor?: number, serialCursors?: Record<string, number> }` | `{ unchanged: true, revision }` (`< 2 KB`) OR `{ unchanged: false, revision, dirty, commands?, devices?, spoolers?, lockState?, workspaces?, lastWorkspaceDir?, recentActivity?, buildLogDelta?, nextLogCursor?, serialLogDeltas? }` (`< 128 KB`) | Coalesced single-flight delta sync driven by `EventTracker` (`markUiPollActive()`, `getDelta()`, `getLogLines()`). |
| **`pio_app_read_log_tail`** | `PR-01` | `{ taskId?: string, commandId?: string, projectDir?: string, logPath?: string, maxBytes?: number }` | `{ logPath, text, bytesReturned, truncated }` (`maxBytes <= 131072` = `MAX_APP_LOG_TAIL_BYTES = 128 KB`, secret-redacted, UTF-8 safe) | Bounded log tail reader for `global` view fallback (`fileView` unavailable) and historical `SERVER_DATA_DIR` / `.pio-mcp-workspace/` logs. |
| **`pio_app_save_prefs`** | `PR-01` | `{ activeWorkspace?: string, autoTrack?: boolean, sourceFilter?: string, openTabs?: TabRef[], serialFilters?: Record<string, string> }` | `{ saved: true, updatedAt, prefs }` (`< 4 KB`) | Eager atomic persistence to `--plugin-data/ui-prefs.json` via `PrefsStore` across ephemeral iframe teardowns. |
| **`pio_app_query_size_symbols`** | `PR-02` | `{ projectDir: string, environment: string, section?: string, query?: string, offset?: number, limit?: number }` | `{ totalMatched, symbols, elfSha256 }` (`< 128 KB`) | Paged/filtered ELF symbol inspection inside `diagnostics/v1.html` (`size` view) under the `1 MiB` trajectory cap. |
| **`pio_app_manage_workspaces`** | `PR-03` | `{ action: "list" | "add" | "remove", dir?: string }` | `{ workspaces, activeProjectDir? }` (`< 32 KB`) | Registers validated PlatformIO folders (`isValidProject()`) via path input — no blocking OS modal dialogs. |

---

## 3. Consolidated MCP Apps UI Architecture (`apps/`) & Surface Specifications

### 3.1 Three Consolidated Single-File Bundles & Observed Size Ceilings

Instead of maintaining 9 separate bundles, `apps/` produces **3 consolidated single-file HTML bundles** (`react`, `react-dom`, `@modelcontextprotocol/ext-apps`, `vite-plugin-singlefile`, zero Ant Design, zero Socket.IO, zero external CDNs).

Observed raw and gzip byte sizes from `apps/dist/` after `npm run agy:build`:
1. **`cockpit.html`**: `672,866` bytes raw (`173,980` bytes gzip) — ceiling `< 1.2 MB` (`< 220 KiB` gzip).
2. **`diagnostics.html`**: `751,763` bytes raw (`190,231` bytes gzip) — ceiling `< 950 KB` (`< 200 KiB` gzip).
3. **`serial.html`**: `664,066` bytes raw (`173,334` bytes gzip) — ceiling `< 950 KB` (`< 190 KiB` gzip).

| Resource URI | Entrypoint / Surface | `structuredContent.widget` Views | Bundle Budget | `prefersBorder` |
| :--- | :--- | :--- | :---: | :---: |
| `ui://pio-agy/cockpit/v1.html` | `aux_pane`, `global` | `cockpit` | `< 1.2 MB` | `false` |
| `ui://pio-agy/serial/v1.html` | `aux_pane` | `serial` | `< 950 KB` | `false` |
| `ui://pio-agy/diagnostics/v1.html` | `inline` (`150px–800px` auto-resize) | Multi-view router: `backtrace`, `size`, `partition`, `pin-audit`, `telemetry`, `pipeline`, `devices` | `< 950 KB` | `false` |

Every resource serves MIME `text/html;profile=mcp-app` (`RESOURCE_MIME_TYPE` from `@modelcontextprotocol/ext-apps/server`) with strict empty CSP metadata (`_meta: { ui: { csp: {}, prefersBorder: false } }` enforcing `default-src 'none'`; inline scripts/styles + `data:`/`blob:` media allowed; zero `connectDomains` or `resourceDomains`).

---

### 3.2 Shared Client Infrastructure (`apps/src/shared/`)

1. **`bridge.ts` — Concurrency-Safe Host Bridge (`RpcQueue`)**:
   - **Hard 4-In-Flight Guarantee**: Wraps `app.callServerTool()` in a priority FIFO queue (`MAX_IN_FLIGHT = 4`, reserving interactive slots and capping background polling).
   - **Visibility-Aware Single-Flight Polling**: `pio_app_poll_delta` polls at `500 ms` while active, backs off to `4,000 ms` when idle, and pauses when `document.visibilityState === "hidden"`.
   - **Capability-Gated Antigravity Extensions**:
     - `com.google.antigravity/toggle-aux-pane` (`tabType: "fileView"`, `uri: "file:///..."`) opens source files or log artifacts in `aux_pane`; automatically falls back to `pio_app_read_log_tail` in `global` sidebar views.
     - `app.getHostCapabilities()?.updateModelContext` gates *"Attach to Chat"* context pills (hidden in `global`).
     - `app.getHostCapabilities()?.message` gates *"Ask Agent"* / background investigation messages (`_meta: { "com.google.antigravity/message": { target: "new" } }`, hidden in `global`).
2. **`theme.ts` — Native Host Theming (`useAgyHostContext`)**:
   - Registers `ontoolinput`, `ontoolresult`, `ontoolcancelled`, and `onhostcontextchanged` **before** calling `app.connect()`.
   - Calls `applyDocumentTheme()` and `applyHostStyleVariables()` after `connect()` and on every `onhostcontextchanged`.
3. **`safe-ansi.tsx` — XSS-Safe Log Renderer**:
   - Pure React ANSI SGR parser rendering `<span>` elements with CSS variable classes — zero `dangerouslySetInnerHTML`.

---

### 3.3 Surface Layouts & Interaction Contracts

#### A. PIO Workbench Cockpit (`ui://pio-agy/cockpit/v1.html` — `aux_pane` + `global`)
- **Zero-input launch**: `{}` hydrates immediately via `pio_workbench` / `pio_app_snapshot` with inline "+ Add Workspace Path" management.
- **Agent steering**: Re-calling `pio_workbench({ projectDir, focus, taskId })` updates the active `aux_pane` tab via `ontoolresult`.
- **Tabs**: Task Stream, Build/Upload Logs (backed by `pio_app_read_log_tail` or `fileView`), and Connected Devices / Lock Custody (no Policy/Approvals/Audit ceremony tabs).

#### B. Serial Monitor Workbench (`ui://pio-agy/serial/v1.html` — `aux_pane`)
- Live `SerialSessionBuffer` / `PolicySerialSessionService` cursor stream, baud/port/lock badges, regex filter bar, line selection → `updateModelContext` / `pio_decode_backtrace`, and confirmation-gated TX bar (`pio_serial_write`).

#### C. Unified Inline Diagnostics (`ui://pio-agy/diagnostics/v1.html` — `inline`)
Switches on `structuredContent.widget`:
1. `backtrace` (`pio_decode_backtrace`): Exception summary, ELF SHA-256 verification badge, resolved/unresolved frames, click frame → `toggle-aux-pane` (`fileView`), *"Attach Frame"*, *"Investigate in Background"*.
2. `size` (`pio_size_report`): Flash/RAM section totals, top symbols, live filter/pagination via `pio_app_query_size_symbols`, click symbol file → `toggle-aux-pane`.
3. `partition` (`pio_partition_table` / `pio_partition_compare`): Flash layout map and device comparison diff.
4. `pin-audit` (`pio_pin_audit`): GPIO pin conflict/strapping safety matrix.
5. `telemetry` (`pio_telemetry_profile`): Heap & power profile telemetry view.
6. `pipeline` (`pio_build`, `pio_test`, `pio_flash`): Structured build/test/flash pipeline and compiler diagnostics.
7. `devices` (`pio_devices`): Attached hardware, target resolution, and port diagnostics matrix.

---

## 4. Server Internals, Event Tracking & Option-2 Policy Bypass (`src/agy/`)

### 4.1 Module Layout (`src/agy/` & `src/core/policy/bypass.ts`)

```text
src/core/
├── action-dispatcher.ts             # Option-2 choke point: authorizeAction/planAction early return
└── policy/
    ├── bypass.ts                    # NEW (~73 LOC): enable/disable/isPolicyBypassEnabled, buildBypassPolicyState
    ├── load-policy.ts               # Option-2 choke point: loadEffectivePolicyState early return
    └── revision-guard.ts            # Option-2 choke point: createPolicyRevisionGuard no-op early return

src/agy/
├── index.ts                         # CLI bootstrap (--plugin-data), enablePolicyBypassMode(), createAgyServer, main
├── dispatch.ts                      # dispatchAgyTool, normalizeAgyError, mcpContext, command ledger, redaction
├── result.ts                        # buildAgyToolResult, buildAgyErrorResult, enforceStructuredContentCeiling (<512 KB)
├── resources.ts                     # UI_URIS (3 consolidated bundles), loadAppHtml (+PIO_AGY_APP_HTML_DIR), registerAgyResources
├── state/
│   ├── event-tracker.ts             # EventTracker, createEventTracker, eventTracker (portalEvents + lazy 15s scan)
│   ├── prefs-store.ts               # PrefsStore, resolvePluginDataDir (--plugin-data / PIO_AGY_PLUGIN_DATA / ui-prefs.json)
│   └── serial-service.ts            # Unified PolicySerialSessionService singleton + log teeing
└── tools/
    ├── workbench.ts                 # registerWorkbenchTool (pio_workbench)
    ├── project.ts                   # registerProjectTools (pio_project_context, boards, libs, init, packages)
    ├── devices.ts                   # registerDevicesTool (pio_devices)
    ├── build.ts                     # registerBuildTools (pio_build, pio_clean, pio_task_status, pio_task_control, check, test)
    ├── flash.ts                     # registerFlashTool (pio_flash)
    ├── diagnostics.ts               # registerDiagnosticsTools (pio_decode_backtrace, pio_size_report, partition, pin, telemetry)
    ├── serial.ts                    # registerSerialTools (pio_serial_monitor, pio_serial_write)
    ├── advanced.ts                  # Optional advanced tools (pio_debug, pio_run_target gated by PIO_AGY_ENABLE_ADVANCED_TOOLS)
    └── app-only.ts                  # registerMvpAppTools (snapshot, poll_delta, read_log_tail, save_prefs, symbols, workspaces)
```

### 4.2 Lazy Event & Hardware Tracking (`event-tracker.ts`)

Instead of Express's always-on `setInterval(listDevices, 5000)` loop ([`src/api/server.ts`](../src/api/server.ts)):
1. `EventTracker` subscribes on `start()` to `portalEvents` events (`agent_activity`, `build_log`, `build_clear`, `serial_log`, `spooler_states`, `command_history_updated`, `safety_state_updated`, `hardware_state_updated`, `workspace_state`, `workspaces_updated`, `lock_state`), incrementing a monotonic `revision` integer and storing bounded redacted lines per task/port key (`500` lines / `256 KiB` cap).
2. **Zero-idle hardware polling**: A 5-second `listDevices()` refresh starts only when `markUiPollActive()` is called and stops automatically once `Date.now() - lastUiPollAt >= 15_000`.

### 4.3 Option-2 Surgical Policy Bypass Architecture

1. **Default Strict Everywhere Else**: `policyBypassEnabled` in [`src/core/policy/bypass.ts`](../src/core/policy/bypass.ts) defaults strictly to `false` so existing CLI commands, legacy MCP server entrypoints, and policy tests behave 100% identically.
2. **Zero-I/O Standalone Mode in `src/agy/`**: `createAgyServer()` and `main()` call `enablePolicyBypassMode()` immediately on startup. `buildBypassPolicyState()` synthesizes an in-memory `EffectivePolicyState`:
   - `profile: "standalone"`, `source: "bypass:standalone"`, `digest: "bypass-standalone-v1"`
   - `allow: Object.keys(actionRiskLevels)`, `approval_required: []`, `deny: []`
   - `require_workspace_boundary: false`, `require_device_lock_for_upload: true`, `redact_secrets_from_logs: true`, `audit_all_agent_actions: false`
3. **Safety Retained Without Policy Ceremony**:
   - `hardwareLockManager` (`~/.platformio-mcp` `SERVER_DATA_DIR`) continues enforcing exclusive physical port custody across `pio-antigravity` and `platformio-mcp`.
   - `redactSecretsInText` and `redactUnknownSecrets` redact credentials across all tool inputs, outputs, command history, and log tails.
   - `validateProjectPath` (plus explicit filesystem root `/` rejection in `dispatchAgyTool`), `validateEnvironmentName`, and MCP safety annotations (`readOnlyHint` vs. `destructiveHint`) remain enforced.
   - Offline coredump reads (`executeCoredump`) and explicit `(projectDir, environment, port)` flashing execute cleanly without `POLICY_DENIED` or `.pio-mcp-policy.json` interference.

---

## 5. Parallel Plugin Packaging, Symlink-Safe Launcher & Dev Workflow

### 5.1 Additive Repository Tree

```text
platformio-mcp/
├── src/agy/                                  # Antigravity-native McpServer, dispatcher, resources, state, tools
├── apps/                                     # Vite single-file MCP Apps workspace (cockpit, serial, diagnostics)
├── plugins/
│   ├── platformio-mcp/                       # UNCHANGED legacy Codex/browser plugin
│   └── pio-antigravity/                      # Parallel Antigravity plugin
│       ├── plugin.json
│       ├── mcp_config.json
│       ├── scripts/
│       │   ├── launch-pio-agy.mjs            # Symlink-safe launcher (fs.realpathSync + PATH augmentation)
│       │   └── install-dev-symlink.mjs       # Dev symlink installer (--dry-run, --force, PIO_AGY_PLUGINS_DIR)
│       ├── assets/
│       │   └── logo.svg                      # Square SVG (< 4 KB, zero external URLs)
│       ├── rules/
│       │   └── AGENTS.md                     # Plain Markdown, zero YAML frontmatter (< 4 KB)
│       └── skills/
│           └── pio-antigravity/
│               └── SKILL.md                  # Curated workflow skill
└── tests/agy/                                # Node-only Vitest suite + apps/src/__tests__/ jsdom suite
```

### 5.2 Exact Antigravity Plugin Manifests & Symlink-Safe Launcher

1. **`plugins/pio-antigravity/plugin.json`** (strictly valid Antigravity top-level fields only):
   ```json
   {
     "name": "pio-antigravity",
     "displayName": "PIO Antigravity",
     "version": "0.1.0",
     "description": "Antigravity-native PlatformIO workbench with interactive MCP Apps for building, flashing, serial monitoring, and firmware diagnostics.",
     "logo": "assets/logo.svg",
     "suggestedPrompts": [
       "Open the PIO Workbench and inspect this PlatformIO project",
       "Build firmware, flash the connected board, and verify serial boot output",
       "Decode a crash backtrace or inspect firmware flash and RAM size usage"
     ],
     "author": {
       "name": "PIO Agent Contributors"
     },
     "repository": {
       "type": "git",
       "url": "https://github.com/jl-codes/platformio-mcp"
     }
   }
   ```

2. **`plugins/pio-antigravity/mcp_config.json`** (zero `..` in `args[0]`):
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

3. **Symlink-Safe Launcher & Dual Data Roots (`launch-pio-agy.mjs`)**:
   - Uses `fs.realpathSync` on `import.meta.url` so even when `~/.gemini/config/plugins/pio-antigravity` is a symlink, it resolves accurately to `<repoRoot>/build/agy/index.js` without `..` in `mcp_config.json`.
   - Prepends `~/.platformio/penv/bin`, `/opt/homebrew/bin`, and `/usr/local/bin` to `PATH` when those directories exist and are absent from `PATH`.
   - Preserves `SERVER_DATA_DIR` (`~/.platformio-mcp`, never overriding `PIO_MCP_DATA_DIR`) so cross-process UART hardware locks stay shared with `platformio-mcp`, while forwarding `--plugin-data=${PLUGIN_DATA}` so `PrefsStore` isolates `ui-prefs.json` in Antigravity's plugin data root.
   - Verifies `build/agy/index.js` exists before spawning (exiting with code `1` and `"Run npm run agy:build first"` if missing) and forwards stdio + `SIGINT`/`SIGTERM`.

### 5.3 Coexistence, Additive Scripts & Fast Iteration

1. **Additive `package.json` Scripts** (existing scripts untouched):
   - `"agy:build": "tsc && npm run agy:build:apps"`
   - `"agy:build:apps": "npm --prefix apps run build"`
   - `"agy:test": "PIO_AGY_REQUIRE_BUNDLES=1 vitest run tests/agy && npm --prefix apps test"`
   - `"agy:install:dev": "node plugins/pio-antigravity/scripts/install-dev-symlink.mjs"`
2. **Test & Build Split (`B5`)**:
   - **Node-Only Suite**: `tests/agy/*.test.ts` (zero React/DOM imports; executes via `npm run agy:test`).
   - **jsdom React Suite**: `apps/src/__tests__/*.test.tsx` (executes via `npm --prefix apps test`).
   - Root `vitest.config.ts` excludes `apps/**` so Vitest root runs avoid JSDOM/React bundling conflicts.
3. **Live Cutover & Plugin Refresh Steps**:
   - Run `npm run agy:build && npm run agy:install:dev` (or `--dry-run` to preview).
   - In Antigravity, invoke `RefreshMcpServers` with `{"serverName":"pio-antigravity_pio"}` to reload the MCP server process.
   - Access the plugin via the plugin page link [PIO Antigravity](customization://pio-antigravity) (keyed on plugin directory `pio-antigravity`) or the side-pane `+` menu.
   - Coexists safely alongside `platformio-mcp_platformio`.

---

## 6. Phased Delivery Roadmap & Verification Gates

### 6.1 Stacked PR Programme (`prog-pio-antigravity`)

| PR | Scope & Deliverables |
| :--- | :--- |
| **`PR-01` (Foundation)** | Option-2 4-file policy bypass (`bypass.ts`, `load-policy.ts`, `revision-guard.ts`, `action-dispatcher.ts`); `src/agy/` core (`index.ts`, `dispatch.ts`, `result.ts`, `resources.ts`, `event-tracker.ts`, `prefs-store.ts`); **10 model + 4 app-only = 14 MVP tools**; `plugins/pio-antigravity/` + `launch-pio-agy.mjs` + `install-dev-symlink.mjs`; additive `package.json` scripts; Node-only `tests/agy/`. |
| **`PR-02` (Cockpit + Backtrace/Size)** | `apps/` single-file workspace (`bridge.ts` `RpcQueue`, `theme.ts`, `safe-ansi.tsx`), `cockpit.html` (`< 1.2 MB`), `diagnostics.html` (`< 950 KB`, `backtrace` & `size` views), `+1` app-only tool (`pio_app_query_size_symbols`). |
| **`PR-03` (Full Tools + Serial)** | `src/agy/state/serial-service.ts` (`PolicySerialSessionService`), `+12` model tools (`22` total) + `+1` app-only tool (`pio_app_manage_workspaces` → `6` total) + optional `PIO_AGY_ENABLE_ADVANCED_TOOLS` gate, `serial.html` (`< 950 KB`). |
| **`PR-04` (Inline Diagnostics)** | Remaining 5 views inside `diagnostics.html` (`partition`, `pin-audit`, `telemetry`, `pipeline`, `devices`) wired to all corresponding model tools. |
| **`PR-05` (Hardening & Cutover)** | `RpcQueue` stress, CSP static checks, bundle size ceiling tests, Minimal-Core-Mutation CI assertion, and cutover documentation. |

### 6.2 Verification & Acceptance Matrix

| Gate | Automated / Manual Check | Pass Criteria |
| :--- | :--- | :--- |
| **Type Safety & Lint** | `npm run agy:build && npx tsc --noEmit` & scoped `npx eslint` | Zero TS or ESLint errors across `src/agy/**/*.ts` and the 4 Option-2 policy files. |
| **Node-Only Server & Protocol Tests** | `npm run agy:test` (`tests/agy/*.test.ts`) | Direct `build/agy/index.js` and symlinked `launch-pio-agy.mjs` over `StdioClientTransport` expose exact `tools/list` (`28` standard tools), `pio_workbench({})` works, all 3 `ui://` resources serve `text/html;profile=mcp-app` with empty CSP (`default-src 'none'`), and `structuredContent < 512 KB`. |
| **Legacy Zero Regression** | `npx vitest run tests` (with documented pre-existing exclusions) | Existing `platformio-mcp` unit and policy tests pass 100% unchanged with bypass defaulting to `false`. |
| **Live Antigravity Smoke Test** | Install via `npm run agy:install:dev` and open `pio-antigravity_pio` | Appears in side-pane `+` menu & left sidebar (`aux_pane` & `global`), hydrates on `{}`, switches theme live, opens files via `toggle-aux-pane`, and shares `~/.platformio-mcp` UART locks cleanly. |
