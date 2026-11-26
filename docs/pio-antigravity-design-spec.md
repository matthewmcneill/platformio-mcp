# PIO Antigravity (Option A) — Architecture & Tool-Catalog Design Specification

| Field | Value |
| :--- | :--- |
| **Date** | `2026-11-26` |
| **Companion Investigation** | [`mcp-apps-investigation.md`](./mcp-apps-investigation.md) |
| **Plugin Identity** | `pio-antigravity` (MCP server key `pio`; Antigravity namespaced server `pio-antigravity_pio`) |
| **Fork Architecture** | Isolated additive layer (`src/agy/`, `apps/`, `plugins/pio-antigravity/`, `tests/agy/`) over untouched `src/core/`, `src/tools/`, `src/utils/`, and `src/boards/` |
| **Policy Posture** | `lab_admin` default operator policy (`approval_required: []`, `require_workspace_boundary: true`, `require_device_lock_for_upload: true`, `redact_secrets_from_logs: true`, `audit_all_agent_actions: true`) paired with strict MCP `annotations` for Antigravity-native tool confirmations |
| **Protocol Stack** | `@modelcontextprotocol/sdk/server/mcp.js` (`McpServer`), `@modelcontextprotocol/ext-apps/server` (`registerAppTool`, `registerAppResource`), `@modelcontextprotocol/ext-apps` & `@modelcontextprotocol/ext-apps/react` (`v1.7.5`), Antigravity extensions (`com.google.antigravity/ui`, `com.google.antigravity/message`, `com.google.antigravity/toggle-aux-pane`) |
| **Deliverable Scope** | Architecture & tool-catalog specification (no source, test, or config files modified) |

---

## 1. Architectural Principles & Zero-Core-Mutation Contract

### 1.1 The Isolation Rule

`pio-antigravity` is built as a **strictly additive, isolated layer** inside the `platformio-mcp` fork. Upstream core modules remain **100% untouched** so that `git merge origin/main` from `jl-codes/platformio-mcp` and upstream hardware PRs remain conflict-free.

| Layer / File | Integration Mechanism | Upstream Files Modified |
| :--- | :--- | :--- |
| **Event Bus & Telemetry** | `src/agy/state/event-tracker.ts` attaches listeners to the `portalEvents` `EventEmitter` singleton exported by [`src/api/events.ts`](../src/api/events.ts#L238) (`revision` counter, per-domain dirty flags, redacted build-log ring buffers). [`src/api/server.ts`](../src/api/server.ts) (Express/Socket.IO) is **never imported**. | **0** |
| **Policy & Safety** | [`src/core/policy/profiles.ts`](../src/core/policy/profiles.ts#L151-L172) already defines `policyProfiles.lab_admin`. `src/agy/index.ts` points [`configurePolicyFileFromArgs()`](../src/core/policy/policy-sources.ts#L48-L71) at `plugins/pio-antigravity/config/default-policy.yaml` unless `--policy-file` or `PIO_MCP_POLICY_FILE` is already set. Workspace `.pio-mcp-policy.json` overrides still narrow scope via [`loadEffectivePolicyState()`](../src/core/policy/load-policy.ts#L141-L233). | **0** |
| **MCP Server & Tool Catalog** | `src/agy/` instantiates `McpServer` (`@modelcontextprotocol/sdk/server/mcp.js`) and registers tools/resources with `registerAppTool` and `registerAppResource` (`@modelcontextprotocol/ext-apps/server`). Completely bypasses the 3,052-line [`src/index.ts`](../src/index.ts) monolith, `MCP_ACTIONS`, and `src/adapters/*`. | **0** |
| **TypeScript Build** | Root [`tsconfig.json`](../tsconfig.json) already specifies `"include": ["src/**/*"]`, `"outDir": "./build"`, `"module": "NodeNext"`, and `"strict": true`. Adding `src/agy/**/*.ts` compiles automatically into `build/agy/` with zero `tsconfig.json` edits. | **0** |
| **MCP Apps Frontend (`apps/`)** | Independent Vite + React 18 + `@modelcontextprotocol/ext-apps` workspace using native Antigravity CSS variables and `vite-plugin-singlefile` (or `esbuild` single-file HTML bundling). Zero Ant Design, zero Socket.IO, zero imports from `web/`. | **0** |
| **Plugin Packaging & Tests** | Parallel Antigravity plugin under `plugins/pio-antigravity/` and isolated test suite under `tests/agy/`. Coexists cleanly alongside `plugins/platformio-mcp/`. | **0** *(optional additive `agy:*` scripts in `package.json` during implementation)* |

### 1.2 One-Way Dependency Architecture

```mermaid
flowchart TB
  subgraph Host["Antigravity Host Surfaces"]
    INLINE["Inline Chat Widgets (<=800px)"]
    AUX["Side Pane (aux_pane: Workbench, Serial, fileView)"]
    GLOB["Sidebar Full-Page (global: Workbench)"]
  end

  subgraph Apps["apps/dist/*.html (Single-File MCP Apps, <400KB / <180KB)"]
    UI["React 18 + @modelcontextprotocol/ext-apps + RpcQueue (<=4 in-flight)"]
  end

  subgraph Agy["src/agy/ (Isolated Antigravity MCP Server Layer)"]
    SRV["McpServer + StdioServerTransport (src/agy/index.ts)"]
    DISP["Unified Dispatcher + Result Envelope (dispatch.ts, result.ts)"]
    RES["UI Resource Loader (resources.ts)"]
    TRACK["portalEvents Tracker + UI Prefs Store (event-tracker.ts, prefs-store.ts)"]
    MTOOLS["21 Model-Facing Tools"]
    ATOOLS["8 App-Only Tools (visibility: app)"]
  end

  subgraph Core["Untouched Upstream Core (Zero Modifications)"]
    TOOLS["src/tools/* (build, upload, monitor, analysis, agent, boards, libraries, ota, coredump, partition)"]
    CORE["src/core/* (policy, serial/session-manager, esp-direct-upload, tasks, power, memory, target-resolution)"]
    UTILS["src/utils/* (lock-manager, command-registry, build-cache, workspace-registry, process-manager)"]
    BOARDS["src/boards/* (esp32-profile.ts)"]
    EVENTS["src/api/events.ts (portalEvents singleton only)"]
  end

  Host <-->|"JSON-RPC over postMessage"| UI
  Host <-->|"MCP stdio (tools/call, resources/read)"| SRV
  SRV --> RES
  SRV --> MTOOLS
  SRV --> ATOOLS
  RES -.->|"Reads prebuilt HTML"| UI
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
> **Hard Boundary:** `src/agy/` **never** imports [`src/api/server.ts`](../src/api/server.ts), [`src/index.ts`](../src/index.ts), `src/adapters/*`, `web/*`, or `plugins/platformio-mcp/*`. All runtime execution goes exclusively through `src/tools/*`, `src/core/*`, `src/utils/*`, `src/boards/*`, and the `portalEvents` bus in [`src/api/events.ts`](../src/api/events.ts).

---

## 2. Curated MCP Tool Catalog (21 Model Tools + 8 App-Only Tools)

### 2.1 Tool Design Principles

1. **Collapse 70+ Redundant Tools to 21 Orthogonal Capabilities**: Eliminate `pio_*` compatibility shims, overlapping `agent_*` wrappers, and fragmented library/package aliases so the model always sees one unambiguous verb per intent.
2. **Strict Read-Only vs. Mutating Annotations**: Every inspection/diagnostic tool sets `readOnlyHint: true, destructiveHint: false` so Antigravity executes discovery uninterrupted. Physical hardware writes (`pio_flash`, `pio_serial_write`), destructive cleans (`pio_clean`), hardware tests (`pio_test`), package mutations (`pio_manage_packages`), and process/lock resets (`pio_task_control`) declare `destructiveHint: true` so Antigravity's native confirmation UI guards hardware side effects.
3. **Dual-Payload Discipline & 1 MiB Safety**: Every UI-bound tool returns concise Markdown/text in `content` (minimizing LLM context tokens) and strongly typed JSON in `structuredContent` strictly capped `< 512 KB` (well under Antigravity's `1 MiB` trajectory cap).
4. **Zero-Context UI Plumbing**: Cockpit polling, log chunk paging, ELF symbol filtering, and workspace UI prefs live exclusively in **8 `visibility: ["app"]` tools** hidden from the LLM's `tools/list`.

---

### 2.2 Master Catalog — 21 Model-Facing Tools

| # | Tool Name | Domain | `readOnly` | `destructive` | `idempotent` | `openWorld` | UI Binding / Surface |
| :-: | :--- | :--- | :---: | :---: | :---: | :---: | :--- |
| 1 | `pio_workbench` | Discovery | `true` | `false` | `true` | `false` | `ui://pio-agy/cockpit/v1.html` (`aux_pane`, `global`) |
| 2 | `pio_project_context` | Discovery | `true` | `false` | `true` | `false` | Text/JSON only |
| 3 | `pio_devices` | Discovery | `true` | `false` | `true` | `false` | `ui://pio-agy/devices/v1.html` (`inline`) |
| 4 | `pio_boards` | Discovery | `true` | `false` | `true` | `false` | Text/JSON only |
| 5 | `pio_libraries` | Discovery | `true` | `false` | `true` | `true` | Text/JSON only |
| 6 | `pio_task_status` | Discovery | `true` | `false` | `true` | `false` | Text/JSON only |
| 7 | `pio_project_init` | Build/WS | `false` | `false` | `false` | `true` | Text/JSON only |
| 8 | `pio_build` | Build/WS | `false` | `false` | `false` | `true` | `ui://pio-agy/pipeline/v1.html` (`inline`) |
| 9 | `pio_clean` | Build/WS | `false` | `true` | `true` | `false` | Text/JSON only |
| 10 | `pio_check` | Build/WS | `false` | `false` | `false` | `true` | Text/JSON only |
| 11 | `pio_test` | Build/WS | `false` | `true` | `false` | `false` | `ui://pio-agy/pipeline/v1.html` (`inline`) |
| 12 | `pio_manage_packages` | Build/WS | `false` | `true` | `false` | `true` | Text/JSON only |
| 13 | `pio_flash` | Hardware | `false` | `true` | `false` | `false` | `ui://pio-agy/pipeline/v1.html` (`inline`) |
| 14 | `pio_serial_monitor` | Hardware | `false` | `false` | `false` | `false` | `ui://pio-agy/serial/v1.html` (`aux_pane`) |
| 15 | `pio_serial_write` | Hardware | `false` | `true` | `false` | `false` | Text/JSON only |
| 16 | `pio_task_control` | Hardware | `false` | `true` | `true` | `false` | Text/JSON only |
| 17 | `pio_decode_backtrace` | Diagnostics | `true` | `false` | `true` | `false` | `ui://pio-agy/backtrace/v1.html` (`inline`) |
| 18 | `pio_size_report` | Diagnostics | `true` | `false` | `true` | `false` | `ui://pio-agy/size/v1.html` (`inline`) |
| 19 | `pio_partition_table` | Diagnostics | `true` | `false` | `true` | `false` | `ui://pio-agy/partition/v1.html` (`inline`) |
| 20 | `pio_pin_audit` | Diagnostics | `true` | `false` | `true` | `false` | `ui://pio-agy/pin-audit/v1.html` (`inline`) |
| 21 | `pio_telemetry_profile` | Diagnostics | `false` | `false` | `false` | `false` | `ui://pio-agy/telemetry/v1.html` (`inline`) |

---

### 2.3 Detailed Tool Schemas & Core Backings

#### Domain A — Workbench & Read-Only Discovery (6 Tools)

1. **`pio_workbench`**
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
   - **Input Schema**: `{ projectDir?: string, focus?: "tasks" | "logs" | "devices" | "config", taskId?: string }`
   - **Core Backing**: Resolves `projectDir` via explicit arg → `prefsStore.get().activeWorkspace` → `portalEvents.getLastKnownWorkspace()` → first workspace in `getWorkspaces()`; returns bounded snapshot (`devices`, `tasks`, `focus`, `revision`). Re-calling `pio_workbench` from chat updates the open `aux_pane` view to follow the agent's current task.

2. **`pio_project_context`**
   - **Purpose**: Single-call pre-flight snapshot collapsing project validation, declared environments, `src/` file inventory, `lib_deps`, build-cache status, firmware artifact paths, connected devices, and optional `platformio.ini` / system / policy metadata.
   - **Input Schema**: `{ projectDir: string, includeBuildHistory?: boolean, includeConfig?: boolean, includeSystemInfo?: boolean }`
   - **Core Backing**: `getProjectContext()` ([`src/tools/projects.ts`](../src/tools/projects.ts#L432)), `agentValidateProject()` ([`src/tools/agent.ts`](../src/tools/agent.ts#L204)), `getProjectConfig()`, `getSystemInfo()`, `getPolicyStatus()`.

3. **`pio_devices`**
   - **Purpose**: Lists attached serial hardware, resolves target bindings (`projectDir` + `environment` → port), shows active monitor/upload claims, and optionally runs port diagnostics (including macOS `/dev/cu.*` vs `/dev/tty.*` and ESP32-S3 CDC hints).
   - **UI**: `ui://pio-agy/devices/v1.html` (`inline`).
   - **Input Schema**: `{ projectDir?: string, environment?: string, diagnosePort?: string }`
   - **Core Backing**: `listDevices()` ([`src/tools/devices.ts`](../src/tools/devices.ts#L32)), `resolveTarget()` ([`src/core/target-resolution.ts`](../src/core/target-resolution.ts)), `getSpoolerStates()`, `hardwareLockManager.getLockStatus()`, `diagnoseTargetPortFailure()` ([`src/tools/run-target.ts`](../src/tools/run-target.ts#L454)).

4. **`pio_boards`**
   - **Purpose**: Searches PlatformIO's 1,000+ board catalog or fetches exact specs for one `boardId`.
   - **Input Schema**: `{ query?: string, boardId?: string, platform?: string, framework?: string, limit?: number }`
   - **Core Backing**: `searchBoards()`, `listBoards()`, `getBoardInfo()` ([`src/tools/boards.ts`](../src/tools/boards.ts)).

5. **`pio_libraries`**
   - **Purpose**: Unified read-only library & dependency inspection (`installed` project/global libraries, PlatformIO registry `search`, project `deps_check`, or `outdated` package check).
   - **Input Schema**: `{ mode: "installed" | "search" | "deps_check" | "outdated", projectDir?: string, environment?: string, query?: string, limit?: number }`
   - **Core Backing**: `listInstalledLibraries()`, `searchLibraries()` ([`src/tools/libraries.ts`](../src/tools/libraries.ts)), `inspectDependencies()` ([`src/tools/dependency-inspection.ts`](../src/tools/dependency-inspection.ts#L32)), `executePackageAction()` ([`src/tools/packages.ts`](../src/tools/packages.ts#L168)).

6. **`pio_task_status`**
   - **Purpose**: Checks one background `taskId` (returning bounded redacted log tail) or lists recent project task history after sweeping stale PIDs.
   - **Input Schema**: `{ projectDir?: string, taskId?: string, limit?: number, status?: "running" | "success" | "error" | "terminated" }`
   - **Core Backing**: `checkTaskStatusSummaryCore()`, `listTaskHistoryCore()` ([`src/core/tasks.ts`](../src/core/tasks.ts#L29-L100)).

#### Domain B — Build, Quality & Workspace Mutations (6 Tools)

7. **`pio_project_init`**
   - **Input Schema**: `{ projectDir: string, board: string, framework?: string, platform?: string }`
   - **Core Backing**: `initProjectCore()` ([`src/core/project.ts`](../src/core/project.ts#L11)), registers workspace via `addWorkspace()`.

8. **`pio_build`**
   - **UI**: `ui://pio-agy/pipeline/v1.html` (`inline`).
   - **Input Schema**: `{ projectDir: string, environment?: string, verbose?: boolean, background?: boolean, jobs?: number, forceExecution?: boolean }`
   - **Core Backing**: Calls `agentBuildDiagnose()` ([`src/tools/agent.ts`](../src/tools/agent.ts#L330)) by default so the widget receives structured compiler errors (`file`, `line`, `message`), SHA-256 build-cache hit status, and RAM/Flash usage; delegates to `buildProject()` ([`src/tools/build.ts`](../src/tools/build.ts#L65)) when `background: true`.

9. **`pio_clean`**
   - **Input Schema**: `{ projectDir: string, environment?: string, full?: boolean }`
   - **Core Backing**: `cleanProject()` ([`src/tools/build.ts`](../src/tools/build.ts#L445)).

10. **`pio_check`**
    - **Input Schema**: `{ projectDir: string, environment?: string, severity?: "low" | "medium" | "high", pattern?: string, tool?: string, skipPackages?: boolean }`
    - **Core Backing**: `checkProject()` ([`src/tools/build.ts`](../src/tools/build.ts#L260)).

11. **`pio_test`**
    - **UI**: `ui://pio-agy/pipeline/v1.html` (`inline`).
    - **Input Schema**: `{ projectDir: string, environment?: string, filter?: string, ignore?: string, compileOnly?: boolean, withoutBuilding?: boolean, withoutUploading?: boolean, port?: string }`
    - **Core Backing**: `runTests()` ([`src/tools/build.ts`](../src/tools/build.ts#L352)).

12. **`pio_manage_packages`**
    - **Input Schema**: `{ action: "install" | "update" | "uninstall", projectDir: string, library: string, environment?: string }`
    - **Core Backing**: `installLibrary()`, `updateLibrary()`, `uninstallLibrary()` ([`src/tools/libraries.ts`](../src/tools/libraries.ts)).

#### Domain C — Hardware Flashing, Serial & Process Control (4 Tools)

13. **`pio_flash`**
    - **UI**: `ui://pio-agy/pipeline/v1.html` (`inline`).
    - **Input Schema**: `{ projectDir: string, target?: "firmware" | "filesystem" | "ota", environment?: string, port?: string, host?: string, fastDirect?: boolean, appOnly?: boolean, beforeReset?: EspBeforeResetMode, bootloopRetryTimeoutMs?: number, verbose?: boolean, verify?: { expect?: string[], failOn?: string[], timeoutSeconds?: number, baudRate?: number } }`
    - **Core Backing**:
      - `target === "ota"` → `executeOtaUpload()` ([`src/tools/ota.ts`](../src/tools/ota.ts#L65)).
      - `target === "filesystem"` → `uploadFilesystem()` ([`src/tools/upload.ts`](../src/tools/upload.ts#L53)).
      - `verify` supplied → `agentFlashMonitorVerify()` ([`src/tools/agent.ts`](../src/tools/agent.ts#L726)) / `executeFlashVerification()` ([`src/tools/flash-verification.ts`](../src/tools/flash-verification.ts#L45)).
      - `fastDirect` or ESP32 direct upload options → `uploadFirmware()` ([`src/tools/upload.ts`](../src/tools/upload.ts#L216)) + [`src/core/esp-direct-upload.ts`](../src/core/esp-direct-upload.ts).

14. **`pio_serial_monitor`**
    - **Purpose**: Non-destructive serial observation, session management, bounded captures, and monitor health checks. Separated from `pio_serial_write` so reading serial logs never triggers destructive confirmation prompts.
    - **`_meta`**:
      ```json
      {
        "ui": { "resourceUri": "ui://pio-agy/serial/v1.html" },
        "com.google.antigravity/ui": {
          "entrypoints": [{ "type": "aux_pane", "title": "PIO Serial" }]
        }
      }
      ```
    - **Input Schema**: `{ action?: "status" | "start" | "stop" | "read" | "capture" | "health", projectDir?: string, port?: string, sessionId?: string, baudRate?: number, cursor?: number, durationSeconds?: number, expect?: string, maxLines?: number }` (defaults to `"status"` on `{}`).
    - **Core Backing**: `startMonitor()`, `stopMonitor()`, `getMonitorStatus()`, `captureSerialWindow()`, `queryLogs()` ([`src/tools/monitor.ts`](../src/tools/monitor.ts)), `agentMonitorHealth()` ([`src/tools/agent.ts`](../src/tools/agent.ts#L1080)), and `SerialSessionManager` ([`src/core/serial/session-manager.ts`](../src/core/serial/session-manager.ts)).

15. **`pio_serial_write`**
    - **Purpose**: Sends interactive bytes/lines to an owned serial session (`destructiveHint: true` because firmware may actuate peripherals or alter device state).
    - **Input Schema**: `{ sessionId: string, data: string, appendNewline?: boolean }`
    - **Core Backing**: `SerialSessionManager` write path ([`src/core/serial/session-manager.ts`](../src/core/serial/session-manager.ts)).

16. **`pio_task_control`**
    - **Input Schema**: `{ action: "cancel_task" | "release_lock" | "reset_server", projectDir?: string, taskId?: string, sessionId?: string }`
    - **Core Backing**: `cancelTaskCore()` ([`src/core/tasks.ts`](../src/core/tasks.ts#L151)), `hardwareLockManager.releaseLock()`, `killAllTrackedProcesses()`.

#### Domain D — Firmware & Hardware Diagnostics with Inline MCP Apps (5 Tools)

17. **`pio_decode_backtrace`**
    - **UI**: `ui://pio-agy/backtrace/v1.html` (`inline`).
    - **Input Schema**: `{ projectDir: string, environment: string, text?: string, coredumpPath?: string, includeAllHex?: boolean, expectedElfSha256?: string }`
    - **Core Backing**: `decodeBacktrace()` ([`src/tools/analysis.ts`](../src/tools/analysis.ts#L145)); offline core dump files via `executeCoredump()` ([`src/tools/coredump.ts`](../src/tools/coredump.ts#L83)).

18. **`pio_size_report`**
    - **UI**: `ui://pio-agy/size/v1.html` (`inline`).
    - **Input Schema**: `{ projectDir: string, environment: string, top?: number, filter?: string, expectedElfSha256?: string }`
    - **Core Backing**: `firmwareSizeReport()` ([`src/tools/analysis.ts`](../src/tools/analysis.ts#L162)).

19. **`pio_partition_table`**
    - **UI**: `ui://pio-agy/partition/v1.html` (`inline`).
    - **Input Schema**: `{ projectDir: string, environment?: string, compareDevice?: boolean, port?: string }`
    - **Core Backing**: `executePartitionTable()` ([`src/tools/partition-table.ts`](../src/tools/partition-table.ts#L70)).

20. **`pio_pin_audit`**
    - **UI**: `ui://pio-agy/pin-audit/v1.html` (`inline`).
    - **Input Schema**: `{ projectDir: string, environment?: string, includeBoardReport?: boolean }`
    - **Core Backing**: `agentSafePinAudit()` ([`src/tools/agent.ts`](../src/tools/agent.ts#L531)), `agentGenerateBoardReport()` ([`src/tools/agent.ts`](../src/tools/agent.ts#L1026)), `esp32BoardProfile` ([`src/boards/esp32-profile.ts`](../src/boards/esp32-profile.ts)).

21. **`pio_telemetry_profile`**
    - **UI**: `ui://pio-agy/telemetry/v1.html` (`inline`).
    - **Input Schema**: `{ mode: "memory" | "power", projectDir: string, port?: string, baudRate?: number, seconds?: number, source?: "serial" | "ppk2", stackUnit?: "bytes" | "words", sleepThresholdMa?: number }`
    - **Core Backing**: `analyzeMemoryTelemetry()` ([`src/core/memory-report.ts`](../src/core/memory-report.ts#L22)) + `src/core/serial/memory-capture.ts`; `analyzePowerObservations()` ([`src/core/power/power-analysis.ts`](../src/core/power/power-analysis.ts#L84)) + `src/core/serial/power-capture.ts` / `ppk2-report.ts`.

> [!TIP]
> **Optional Opt-In Advanced Tools (`PIO_AGY_ENABLE_ADVANCED_TOOLS=true`):**
> Power users running JTAG/SWD probes or custom SCons targets can opt into two gated tools without cluttering everyday model context:
> - **`pio_debug`** (`ui://pio-agy/debug/v1.html`, `aux_pane`, wrapping `debug_start/cmd/list/stop`)
> - **`pio_run_target`** (`destructiveHint: true`, wrapping `executeRunTargetAction()` in [`src/tools/run-target.ts`](../src/tools/run-target.ts#L416) for custom targets or `erase_flash`).

---

### 2.4 App-Only Tool Catalog (8 Tools — `_meta: { ui: { visibility: ["app"] } }`)

All 8 UI plumbing tools are hidden from the model (`visibility: ["app"]`) and callable strictly via `app.callServerTool()`:

| App-Only Tool | Inputs | Output Payload & Max Budget | Purpose / Core Backing |
| :--- | :--- | :--- | :--- |
| **`pio_app_snapshot`** | `{ projectDir?: string }` | `{ workspaces, activeProjectDir, devices, commands, spoolers, serialSessions, lockState, projectConfig, systemInfo, policyStatus, prefs, revision }` (`<256 KB`) | Replaces 7 separate startup RPCs with **1 call** so Workbench boot never approaches the 4-in-flight cap. |
| **`pio_app_poll_delta`** | `{ projectDir?: string, sinceRevision: number, activeTaskId?: string, logCursor?: number, serialCursors?: Record<string, number> }` | `{ unchanged: true, revision }` OR `{ unchanged: false, revision, dirty, devices?, commands?, spoolers?, serialSessions?, lockState?, buildLogDelta?, serialLogDeltas? }` (`<128 KB`) | Coalesced single-flight delta sync driven by `EventTracker` revision + [`SerialSessionBuffer`](../src/core/serial/session-buffer.ts) line cursors. |
| **`pio_app_read_log_chunk`** | `{ commandId?: string, taskId: string, projectDir?: string, offset?: number, limitBytes?: number }` | `{ text, nextOffset, totalBytes, eof }` (`limitBytes <= 262144`, secret-redacted) | Paginated historical task log hydration without exceeding Antigravity's `1 MiB` result cap. |
| **`pio_app_safety_overview`** | `{ projectDir?: string }` | `{ policy, automationStates, activeMonitors, deviceLocks, recentDiagnostics, recentAuditEvents, rawLogLinks }` (`<256 KB`) | Aggregated policy, automation, diagnostic, and audit state matching the Config/Safety view. |
| **`pio_app_manage_workspaces`** | `{ action: "list" | "add" | "remove", dir?: string }` | `{ workspaces, activeProjectDir? }` (`<32 KB`) | Registers validated PlatformIO folders (`isValidProject()`) via path input — no OS `osascript`/Zenity modal blocking. |
| **`pio_app_save_prefs`** | `{ activeWorkspace?: string, autoTrack?: boolean, sourceFilter?: string, openTabs?: TabRef[], serialFilters?: Record<string, string> }` | `{ saved: true, updatedAt }` (`<4 KB`) | Eagerly persists UI state to `${PLUGIN_DATA}/ui-prefs.json` because Antigravity iframe origins are ephemeral and send no teardown. |
| **`pio_app_query_size_symbols`** | `{ projectDir: string, environment: string, filter?: string, section?: string, offset?: number, limit?: number }` | `{ totalMatched, symbols: Array<{ name, size, section, file, line }>, elfSha256 }` (`<128 KB`) | Lets `ui://pio-agy/size/v1.html` filter/page large ELF symbol tables cleanly under the `1 MiB` trajectory cap. |
| **`pio_app_clear_automation`** | `{ projectDir: string, automationKey: string }` | `{ cleared: true, state }` (`<8 KB`) | Resets stale monitoring cursors via `clearAutomationMonitorState()` while preserving write budgets. |

---

## 3. MCP Apps UI Architecture (`apps/`) & Surface Specifications

### 3.1 Lightweight Stack & Bundle Budgets

`apps/` uses a dedicated Vite build (`react`, `react-dom`, `@modelcontextprotocol/ext-apps`, `vite-plugin-singlefile`) with **zero Ant Design**, **zero Socket.IO**, and **zero external fonts/CDNs**:

| Resource URI | Entrypoint / Surface | Budget | `prefersBorder` |
| :--- | :--- | :---: | :---: |
| `ui://pio-agy/cockpit/v1.html` | `aux_pane`, `global` | `< 400 KB` | `false` |
| `ui://pio-agy/serial/v1.html` | `aux_pane` | `< 280 KB` | `false` |
| `ui://pio-agy/backtrace/v1.html` | `inline` | `< 180 KB` | `false` |
| `ui://pio-agy/size/v1.html` | `inline` | `< 180 KB` | `false` |
| `ui://pio-agy/partition/v1.html` | `inline` | `< 160 KB` | `false` |
| `ui://pio-agy/pin-audit/v1.html` | `inline` | `< 160 KB` | `false` |
| `ui://pio-agy/telemetry/v1.html` | `inline` | `< 180 KB` | `false` |
| `ui://pio-agy/pipeline/v1.html` | `inline` | `< 160 KB` | `false` |
| `ui://pio-agy/devices/v1.html` | `inline` | `< 150 KB` | `false` |

Every resource runs under Antigravity's strict default CSP (`default-src 'none'`; inline scripts/styles + `data:`/`blob:` SVGs/icons allowed; zero `connectDomains` or `resourceDomains` needed) and stays 25×–60× below the `10 MiB` HTML limit.

---

### 3.2 Shared Client Infrastructure (`apps/src/shared/`)

1. **`bridge.ts` — Concurrency-Safe Host Bridge (`RpcQueue`)**:
   - **Hard 4-In-Flight Guarantee**: Wraps `app.callServerTool()` in a priority FIFO queue (`MAX_IN_FLIGHT = 4`, reserving 2 slots for interactive user clicks and capping background polling to `maxBackground = 2`).
   - **Visibility-Aware Single-Flight Polling**: `pio_app_poll_delta` polls at `500 ms` while a build/upload/monitor is active, backs off to `4,000 ms` when idle, and pauses completely when `document.visibilityState === "hidden"`.
   - **Capability-Gated Antigravity Extension Helpers**:
     ```ts
     // 1. Open source files or logs directly in Antigravity's side pane
     export async function openWorkspaceFile(app: App, absPath: string): Promise<boolean> {
       const res = await app.request(
         {
           method: "com.google.antigravity/toggle-aux-pane",
           params: { tabType: "fileView", uri: pathToFileUri(absPath) },
         },
         z.object({ isError: z.boolean().optional() }).passthrough(),
       ).catch(() => ({ isError: true }));
       return res?.isError !== true;
     }

     // 2. Attach bounded context pills (hidden automatically in `global` surface)
     export function canUpdateModelContext(app: App): boolean {
       return Boolean(app.getHostCapabilities()?.updateModelContext);
     }

     // 3. Send in-thread or background-conversation messages (hidden in `global`)
     export async function sendChatMessage(
       app: App,
       text: string,
       target: "current" | "new" = "current",
     ) {
       if (!app.getHostCapabilities()?.message) return { isError: true };
       return app.sendMessage({
         role: "user",
         content: [{ type: "text", text }],
         ...(target === "new"
           ? { _meta: { "com.google.antigravity/message": { target: "new" } } }
           : {}),
       } as Parameters<App["sendMessage"]>[0]);
     }
     ```
2. **`theme.ts` — Native Host Theming (`useAgyHostContext`)**:
   - Instantiates `App` and registers `ontoolinput`, `ontoolresult`, `ontoolcancelled`, and `onhostcontextchanged` **before** calling `app.connect()`.
   - Calls `applyDocumentTheme()` and `applyHostStyleVariables()` both immediately after `connect()` and on every `onhostcontextchanged`.
   - Exposes `isGlobalSurface = !caps?.message && !caps?.updateModelContext` so `global` views cleanly hide chat-only buttons (`Ask Agent`, `Attach to Chat`, `Jump to File`).
3. **`safe-ansi.tsx` — XSS-Safe Log Renderer**:
   - Replaces the legacy `dangerouslySetInnerHTML` pattern ([`web/src/components/ide-workspace.tsx`](../web/src/components/ide-workspace.tsx#L231)) with a pure React ANSI SGR parser rendering `<span>` elements with CSS variable classes — treating all serial and compiler output strictly as untrusted text.

---

### 3.3 Surface Layouts & Interaction Contracts

#### A. PIO Workbench Cockpit (`ui://pio-agy/cockpit/v1.html` — `aux_pane` + `global`)

**Compact Mode (`aux_pane`, `< 720px` width):**
```text
+-------------------------------------------------------+
| [Project: esp32-sensor v] [Auto]   [Run v] [Ports: 2] |
+-------------------------------------------------------+
| (Tasks) | Logs (2) | Devices | Config & Safety        |
+-------------------------------------------------------+
| [>] Build Project (Success, Cache Hit)     [Open Log] |
|     env: esp32s3  ·  PID: 41892  ·  1.4s              |
| [!] Upload Firmware (Error)     [Analyze]  [Open Log] |
|     esptool: Port busy  ·  [Jump to Diagnostic]       |
+-------------------------------------------------------+
| Active Ports: [● cu.usbmodem101 IDLE] [● cu.SLAB MON] |
+-------------------------------------------------------+
```

**Wide Mode (`global` sidebar, `>= 720px` width):**
```text
+----+---------------------------+------------------------------------------+
| T  | TASK STREAM   [+ Run Cmd] | LOGS: [BUILD 10:14 x] [MON cu.SLAB x]    |
| L  | [Active Only] [All v]     | > Executing: pio run -e esp32s3          |
| D  | ------------------------- | > RAM: [===       ] 28.4% (93 KB)        |
| C  | [●] Build Project         | > Flash: [=====   ] 44.1% (1.47 MB)      |
|    | [!] Upload Firmware       |   [Attach Error Pill] [Ask Agent in Chat]|
+----+---------------------------+------------------------------------------+
| HARDWARE RACK: [cu.usbmodem101 · ESP32-S3 · IDLE -> Start Monitor] [...]  |
+---------------------------------------------------------------------------+
```

Key Cockpit behaviors:
- **Zero-input launch**: `{}` opens directly into the active/most-recent workspace with a "+ Add Workspace Path" inline popover (no OS dialog).
- **Agent steering**: When the agent calls `pio_workbench({ projectDir, focus: "logs", taskId })`, `ontoolresult` updates the open `aux_pane` tab to that project/tab automatically.
- **Native IDE links**: Clicking a compiler diagnostic file path or `.log` artifact calls `openWorkspaceFile()` (`toggle-aux-pane` in `aux_pane`; shows copyable path in `global`).

#### B. Flagship Inline Widgets (`inline`, `150px–800px` auto-resize)

1. **Crash Backtrace Analyzer (`ui://pio-agy/backtrace/v1.html`)**
   - Header: Exception type / `PC` / `EXCVADDR`, target `environment`, ELF match badge (`matched_expected_elf` + short `elf.sha256`).
   - Stack Timeline: Numbered frames distinguishing `Resolved` (bold `function`, `file:line`, inlined frames toggle) vs. `Unresolved` (muted hex).
   - Actions: Click any resolved row → `openWorkspaceFile(file)` via `toggle-aux-pane`; *"Attach Frame"* (`updateModelContext`); *"Investigate in Background"* (`sendMessage` with `target: "new"`).
2. **Firmware Size Explorer (`ui://pio-agy/size/v1.html`)**
   - Top bar: Measured Flash / RAM section totals (`.text`, `.rodata`, `.data`, `.bss`), ELF SHA-256 badge.
   - Symbol table + proportional width bar: Top 25 symbols from `structuredContent`, plus live filter/pagination via `pio_app_query_size_symbols` (`visibility: ["app"]`).
   - Actions: Click symbol with `file` → `toggle-aux-pane`; *"Ask Agent to Shrink Symbol"* (`sendMessage`).
3. **Serial Monitor Workbench (`ui://pio-agy/serial/v1.html`, `aux_pane`)**
   - Live `SerialSessionBuffer` cursor stream, baud/port badge, redaction & dropped-line counters, regex filter bar (`ERROR|panic|Backtrace`).
   - Line selection → *"Attach Selected Lines"* (`updateModelContext`) or *"Decode Backtrace"* (calls `pio_decode_backtrace` or passes lines to chat).
   - Collapsible TX command bar invoking `pio_serial_write` (gated by Antigravity confirmation).
4. **Build/Flash/HIL Pipeline (`ui://pio-agy/pipeline/v1.html`)**, **Partition Map & Diff (`ui://pio-agy/partition/v1.html`)**, **GPIO Pin Safety Map (`ui://pio-agy/pin-audit/v1.html`)**, **Power & Heap Telemetry (`ui://pio-agy/telemetry/v1.html`)**, and **Hardware Devices Matrix (`ui://pio-agy/devices/v1.html`)**:
   - Each renders compact host-themed SVG visualizations (`<= 420px` tall) and exposes contextual `toggle-aux-pane`, `updateModelContext`, and `sendMessage` actions gated on `hostCapabilities`.

---

## 4. Server Internals, Event Tracking & Policy Architecture (`src/agy/`)

### 4.1 Module Layout (`src/agy/`)

```text
src/agy/
├── index.ts                 # CLI bootstrap, lab_admin default policy, McpServer + StdioTransport
├── dispatch.ts              # Workspace validation, dispatchAuthorizedAction, command ledger, mcpContext
├── result.ts                # Dual-payload helpers (content + <512 KB structuredContent)
├── resources.ts             # ui:// resource registry (apps/dist/*.html + PIO_AGY_APP_HTML_DIR dev override)
├── state/
│   ├── event-tracker.ts     # Subscribes to portalEvents, maintains revision counter & active-UI device polling
│   └── prefs-store.ts       # Atomic JSON persistence for ephemeral UI prefs in SERVER_DATA_DIR / PLUGIN_DATA
└── tools/
    ├── workbench.ts         # pio_workbench
    ├── project.ts           # pio_project_context, pio_boards, pio_libraries, pio_project_init, pio_manage_packages
    ├── build.ts             # pio_build, pio_clean, pio_check, pio_test, pio_task_status, pio_task_control
    ├── flash.ts             # pio_flash (USB/direct/OTA/verified)
    ├── serial.ts            # pio_serial_monitor, pio_serial_write
    ├── diagnostics.ts       # pio_decode_backtrace, pio_size_report, pio_partition_table, pio_pin_audit, pio_telemetry_profile
    ├── devices.ts           # pio_devices
    └── app-only.ts          # 8 visibility:["app"] tools (snapshot, poll_delta, log_chunk, safety, workspaces, prefs, symbols, clear_automation)
```

### 4.2 Lazy Event & Hardware Tracking (`event-tracker.ts`)

Instead of Express's always-on `setInterval(listDevices, 5000)` loop ([`src/api/server.ts`](../src/api/server.ts#L1932-L1938)):
1. `EventTracker` subscribes on startup to `portalEvents` events (`agent_activity`, `build_log`, `build_clear`, `serial_log`, `spooler_states`, `command_history_updated`, `safety_state_updated`, `hardware_state_updated`, `workspace_state`, `workspaces_updated`, `lock_state`), incrementing a monotonic `revision` integer and storing bounded redacted lines per `taskId`.
2. **Zero-idle hardware polling**: A 5-second `listDevices()` refresh runs **only when** `Date.now() - lastUiPollAt < 15_000`. When the user closes the Workbench side pane, background USB polling stops automatically.

### 4.3 Policy & Approval Architecture (Decision A4)

`pio-antigravity` replaces the Express `--operator` cookie wall with Antigravity's native tool confirmation UX while preserving all core safety invariants:

1. **Default Policy (`plugins/pio-antigravity/config/default-policy.yaml`)**:
   ```yaml
   profile: lab_admin
   ```
   Under [`policyProfiles.lab_admin`](../src/core/policy/profiles.ts#L151-L172), this guarantees:
   - `approval_required: []` — no `APPROVAL_REQUIRED` dead-ends waiting for an Express cookie or CLI `pio-agent approve`.
   - `require_workspace_boundary: true` — prevents path traversal outside valid workspaces.
   - `require_device_lock_for_upload: true` — preserves `proper-lockfile` exclusive port custody.
   - `redact_secrets_from_logs: true` — redacts tokens/Wi-Fi passwords from logs and serial streams.
   - `audit_all_agent_actions: true` — preserves `.pio-mcp-workspace/audit/events.jsonl` trail.
   - `deny: defaultPolicy.deny` — continues blocking destructive system operations (`erase_disk`, `curl_pipe_to_shell`, etc.).
2. **Antigravity Native Guardrails**: All hardware-mutating tools (`pio_flash`, `pio_serial_write`, `pio_test`, `pio_clean`, `pio_manage_packages`, `pio_task_control`) carry `destructiveHint: true` so Antigravity prompts the user natively according to their IDE tool-approval settings.
3. **Project & User Overrides Preserved**: Adding a workspace `.pio-mcp-policy.json` (e.g., `{"profile": "read_only"}` or `{"profile": "build_only"}`) or setting `PIO_MCP_POLICY_FILE` continues to restrict `pio-antigravity` automatically via [`loadEffectivePolicyState()`](../src/core/policy/load-policy.ts#L141-L233).
4. **Live Coredump Consideration**: Note that [`executeCoredump()`](../src/tools/coredump.ts) maps live device coredump reads to `run_shell_command` (excluded in `lab_admin`), whereas offline `decode_backtrace` works under `build_project`. In Milestone 2/3, document explicitly if live device coredump capture needs an explicit user policy rule or remains offline-ELF-first.

---

## 5. Parallel Plugin Packaging, Repository Layout & Dev Workflow

### 5.1 Additive Repository Tree

```text
platformio-mcp/
├── src/agy/                          # NEW: Antigravity-native McpServer + tools + resources
├── apps/                             # NEW: Lightweight Vite single-file MCP Apps workspace
│   ├── package.json
│   ├── vite.config.ts
│   ├── src/shared/                   # bridge.ts (RpcQueue), theme.ts, safe-ansi.tsx
│   ├── src/cockpit/                  # ui://pio-agy/cockpit/v1.html
│   ├── src/serial/                   # ui://pio-agy/serial/v1.html
│   └── src/widgets/                  # backtrace, size, partition, pin-audit, telemetry, pipeline, devices
├── plugins/
│   ├── platformio-mcp/               # UNCHANGED legacy Codex/browser plugin
│   └── pio-antigravity/              # NEW parallel Antigravity plugin
│       ├── plugin.json
│       ├── mcp_config.json
│       ├── config/
│       │   └── default-policy.yaml   # `profile: lab_admin`
│       ├── assets/
│       │   └── logo.svg
│       ├── rules/
│       │   └── AGENTS.md             # Concise tool-order & safety guidance
│       └── skills/
│           └── pio-antigravity/
│               └── SKILL.md
└── tests/agy/                        # NEW: Isolated Vitest suite for src/agy/ & apps/
```

### 5.2 Exact Antigravity Plugin Manifests

1. **`plugins/pio-antigravity/plugin.json`** (strictly compliant with Antigravity `plugin` manifest fields):
   ```json
   {
     "name": "pio-antigravity",
     "displayName": "PIO Antigravity",
     "version": "0.1.0",
     "description": "Antigravity-native PlatformIO workbench with interactive MCP Apps for building, flashing, serial monitoring, and firmware diagnostics.",
     "logo": "assets/logo.svg",
     "suggestedPrompts": [
       "Open the PIO Workbench and inspect this PlatformIO project",
       "Build firmware, inspect flash/RAM usage, and check GPIO pin safety",
       "Flash the connected board, monitor serial output, and decode any crash backtrace"
     ]
   }
   ```

2. **`plugins/pio-antigravity/mcp_config.json`** (development symlink configuration):
   ```json
   {
     "mcpServers": {
       "pio": {
         "command": "node",
         "args": [
           "${PLUGIN_ROOT}/../../build/agy/index.js",
           "--data-dir=${PLUGIN_DATA}"
         ],
         "env": {
           "PIO_MCP_DISABLE_DASHBOARD": "true",
           "PIO_MCP_NO_BROWSER": "true",
           "PIO_AGY_DEFAULT_POLICY": "${PLUGIN_ROOT}/config/default-policy.yaml"
         }
       }
     }
   }
   ```
   *(For standalone release distribution, a bundler script can copy `build/agy/index.mjs` + `apps/dist/*.html` + `runtime/native` inside `${PLUGIN_ROOT}/runtime/` so the plugin has zero relative path escape outside its directory.)*

### 5.3 Coexistence, Fast Iteration & Cutover Workflow

1. **Parallel Install**:
   - Symlink `plugins/pio-antigravity` to `~/.gemini/config/plugins/pio-antigravity`.
   - Zero collision with `~/.gemini/config/plugins/platformio-mcp`: plugin names differ (`pio-antigravity` vs `platformio-mcp`), and MCP server names differ (`pio-antigravity_pio` vs `platformio-mcp_platformio`).
2. **Additive `package.json` Scripts** (no changes to existing scripts):
   - `"agy:build:apps"`: builds all single-file HTML bundles into `apps/dist/`.
   - `"agy:build"`: runs `npm run agy:build:apps && tsc`.
   - `"agy:test"`: runs `vitest run tests/agy`.
3. **Zero-Rebuild UI Iteration**:
   - Set `PIO_AGY_APP_HTML_DIR=/Users/mcneillm/Documents/Projects/platformio-mcp/apps/dist` in `mcp_config.json` during active UI work; reopening a panel immediately serves rebuilt HTML without restarting the MCP server.
   - When modifying TypeScript server tools in `src/agy/`, run `tsc` and trigger Antigravity's `RefreshMcpServers` RPC with `{"serverName": "pio-antigravity_pio"}`.
4. **Cutover**:
   - Once Milestones 1–4 pass live Antigravity testing, disable the old `platformio-mcp` plugin via Antigravity Customizations (`customization://platformio-mcp`).

---

## 6. Phased Implementation Milestones, Verification & Acceptance

### 6.1 Implementation Milestones

| Milestone | Target Duration | Scope & Deliverables |
| :--- | :---: | :--- |
| **M1: Vertical-Slice MVP** | 3–5 days | `src/agy/` foundation (`index.ts`, `dispatch.ts`, `result.ts`, `resources.ts`, `event-tracker.ts`, `prefs-store.ts`); **10 core model tools** (`pio_workbench`, `pio_project_context`, `pio_devices`, `pio_build`, `pio_flash`, `pio_clean`, `pio_task_status`, `pio_task_control`, `pio_decode_backtrace`, `pio_size_report`) + **4 app-only tools** (`pio_app_snapshot`, `pio_app_poll_delta`, `pio_app_read_log_chunk`, `pio_app_save_prefs`); `apps/` shared bridge/theme/safe-ANSI + **Workbench Cockpit (`aux_pane` + `global`)**, **Backtrace (`inline`)**, **Size Explorer (`inline`)**; parallel `plugins/pio-antigravity/` install + M1 tests. |
| **M2: Full 21-Tool Surface + Serial Workbench** | 4–5 days | Remaining **11 model tools** (`pio_boards`, `pio_libraries`, `pio_project_init`, `pio_check`, `pio_test`, `pio_manage_packages`, `pio_serial_monitor`, `pio_serial_write`, `pio_partition_table`, `pio_pin_audit`, `pio_telemetry_profile`) + remaining **4 app-only tools**; **Serial Monitor Workbench (`aux_pane`)**; full Cockpit Command Launcher, Hardware Rack, and Config/Safety overview. |
| **M3: Full Inline Diagnostic Suite** | 4–5 days | Inline widgets for **Partition Map & Diff**, **GPIO Pin Safety Map**, **Power & Heap Telemetry**, **Build/Flash/HIL Pipeline**, and **Devices Matrix**. |
| **M4: Hardening, Merge Drill & Cutover** | 2–3 days | Concurrency stress tests (`<= 4` in-flight), XSS/CSP assertions, `global` vs `aux_pane` capability gating tests, `git merge origin/main` conflict check, and cutover from `platformio-mcp` to `pio-antigravity`. |

### 6.2 Verification & Acceptance Matrix

| Gate | Automated / Manual Check | Pass Criteria |
| :--- | :--- | :--- |
| **Type Safety & Zero Regression** | `npx tsc --noEmit` & `npm test` | Zero TS errors across `src/` + `src/agy/`; existing `platformio-mcp` Vitest suites remain 100% green. |
| **MCP Protocol Contract (`tests/agy/`)** | Spawn `build/agy/index.js` via `StdioClientTransport` | `tools/list` exposes exactly the 21 model tools (0 `visibility: ["app"]` leaks); `resources/list` + `resources/read` return `text/html;profile=mcp-app`, valid single-file HTML, `< 400 KB` Cockpit / `< 180 KB` inline widgets (strictly `< 10 MiB`). |
| **Concurrency & Resilience** | Unit tests for `RpcQueue` & `EventTracker` | Max concurrent `callServerTool` never exceeds `3` (strictly `<= 4`); polling halts when hidden; `EventTracker` stops hardware polling 15s after last UI poll. |
| **Live Antigravity Smoke Test** | Launch `pio-antigravity_pio` in Antigravity | Appears in side-pane `+` menu & left sidebar (`aux_pane` & `global`); `{}` launch hydrates automatically; theme switches live; `decode_backtrace` frame click opens workspace file via `toggle-aux-pane`; `updateModelContext` pill and `target: "new"` background message work in `aux_pane`/`inline` and hide cleanly in `global`. |
