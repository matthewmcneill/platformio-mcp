# MCP Apps Investigation: Standalone Portal Migration & Native Capabilities for PIO Agent

| Field | Value |
| :--- | :--- |
| **Date** | `2026-11-26` |
| **Repository Baseline** | `platformio-mcp` (`v3.2.0`, `@modelcontextprotocol/sdk@^1.32.1`, `@modelcontextprotocol/ext-apps@^1.7.5`) |
| **Protocol Baseline** | MCP Apps SEP-1865 (`2026-01-26`) + Antigravity Extensions (`com.google.antigravity/ui`, `com.google.antigravity/message`, `com.google.antigravity/toggle-aux-pane`) |
| **Scope** | (1) Feasibility of migrating the standalone web portal to MCP Apps; (2) Full MCP Apps feature analysis and concrete proposals for `platformio-mcp` |
| **Deliverable Type** | Architecture & feasibility investigation (no source code modified) |

---

## 1. Executive Summary & Verdicts

### Verdict 1 — Standalone Web Portal Migration: Feasible as a Hybrid / Progressive Migration

Migrating the standalone PIO Agent web portal (`Express` + `Socket.IO` + React 18 / Ant Design 6) to Antigravity **MCP Apps** is **technically feasible for ~85–90% of its user-facing workflows** and strongly recommended as the primary interactive UI for Antigravity users. Because the standalone Express server in [`src/api/server.ts`](../src/api/server.ts#L319-L384) already boots lazily on demand (unless `get_dashboard_url`, `pio-agent dashboard`, or `--open-dashboard-on-start` is invoked), making the MCP App cockpit the default UI eliminates local port allocation, launch-ticket bearer tokens, CORS/cookie choreography, and external browser popups for ordinary IDE sessions.

However, **hard-deleting the standalone Express/Socket.IO portal is not feasible today** without breaking four critical capabilities:

1. **Trusted Operator Approval Security Boundary** ([`src/api/server.ts`](../src/api/server.ts#L498-L514), [`src/core/policy/interactive-approvals.ts`](../src/core/policy/interactive-approvals.ts)): Approving/denying hardware-mutating policy requests (`upload_firmware`, `run_tests`, `run_target`, etc.) requires local operator enrollment (`pio-agent dashboard --operator` or local CLI `pio-agent approve/deny`), which stdio MCP `tools/call` cannot cryptographically authenticate on its own.
2. **Low-Latency Push Streaming vs. Polling + 4-In-Flight Concurrency Cap**: Socket.IO pushes 11 live event channels at sub-50ms latency; Antigravity MCP Apps have no arbitrary server-to-view push channel outside tool calls and enforce a hard cap of **4 concurrent `callServerTool()` requests per app**.
3. **Headless & Non-UI MCP Client Compatibility**: CLI workflows (`pio-agent dashboard --serve --operator`), CI/headless flows, and clients without MCP Apps UI support (e.g., Cline, Claude Code CLI) still rely on `get_dashboard_url` and the standalone browser UI.
4. **Native OS Integrations**: The native OS directory chooser ([`src/api/folder-picker.ts`](../src/api/folder-picker.ts): `osascript`, PowerShell, `zenity`) and launching `pio home --port 8008` assume local desktop execution outside a sandboxed origin.

**Recommended Strategy:** **"MCP App First, Standalone Retained for Operator/CLI/Non-UI Flows"** — extract a shared `DashboardTransport` interface so the existing React/Ant Design cockpit runs natively inside Antigravity (`aux_pane` and `global`) over MCP `visibility: ["app"]` tools, while `BrowserDashboardTransport` preserves the standalone Express/Socket.IO portal behind lazy startup.

---

### Verdict 2 — Full Range of MCP Apps Functionality: Higher-Leverage Opportunity Beyond the Portal

Treating MCP Apps purely as a container for the existing portal leaves most of the value on the table. Across SEP-1865 and Antigravity's extensions, MCP Apps enable **two complementary paradigms** tailored to `platformio-mcp`'s 58+ base tools and extended hardware diagnostics:

1. **Persistent Control Surfaces (`aux_pane` & `global`)**: A full PIO Agent Cockpit in the side pane / sidebar plus a live Serial Monitor & Session Workbench — controllable *by the agent itself* (re-calling an `aux_pane` tool updates the open pane).
2. **Inline Tool-Scoped Micro-Widgets (`inline`) + Bidirectional AI Collaboration**: Lightweight (<200 KB) interactive visualizers attached directly to existing tools (`decode_backtrace`, `size_report`, `partition_table`, `power_profile`, `memory_watch`, `agent_safe_pin_audit`, `agent_flash_monitor_verify`), paired with:
   - **`com.google.antigravity/toggle-aux-pane`**: Clicking a decoded crash stack frame, bloated symbol, compiler error, or unsafe GPIO pin line opens that exact workspace `file://` in Antigravity's side pane.
   - **`app.updateModelContext()`**: Users select specific serial log lines, stack frames, or target boards and attach bounded, structured context pills to their next chat message.
   - **`app.sendMessage()` (including `target: "new"`)**: Users click "Fix this symbol", "Swap unsafe GPIO", or "Investigate crash in background" to drive either the active thread or a newly spawned background agent conversation.

---

### Key Baseline Discovery: Existing Codex Prototype & 5 Concrete Gaps

Inspection of the repository reveals that **`platformio-mcp` already ships a partial MCP Apps prototype** originally built for OpenAI Codex:

- Dependency: `@modelcontextprotocol/ext-apps@^1.7.5` in [`package.json`](../package.json#L89).
- Server resource module: [`src/ui/plugin-panel.ts`](../src/ui/plugin-panel.ts) (`PIO_AGENT_PANEL_URI = "ui://pio-agent/dashboard/v1.html"`).
- Server registration: [`src/index.ts`](../src/index.ts#L209-L212) (`capabilities.resources`), [`src/index.ts`](../src/index.ts#L1176-L1196) (`open_pio_agent_panel`), [`src/index.ts`](../src/index.ts#L1765-L1778) (`ListResourcesRequestSchema` / `ReadResourceRequestSchema`), [`src/index.ts`](../src/index.ts#L2445-L2453).
- Frontend entry & bridge: [`web/src/pio-agent-panel.tsx`](../web/src/pio-agent-panel.tsx) and [`web/src/lib/mcp-dashboard-transport.ts`](../web/src/lib/mcp-dashboard-transport.ts).
- Protocol test: [`tests/plugin-ui-resource.test.ts`](../tests/plugin-ui-resource.test.ts).

However, inspecting the actual code revealed **5 specific defects/gaps** preventing this prototype from functioning as a usable Antigravity MCP App today:

> [!WARNING]
> **5 Verified Gaps in the Existing MCP Apps Prototype**
> 1. **Missing Antigravity Entrypoints**: `open_pio_agent_panel` in [`src/index.ts`](../src/index.ts#L1179-L1182) only declares `"openai/ui": { entrypoints: [{ type: "thread" }] }`. Because `com.google.antigravity/ui` (`aux_pane` / `global`) is absent, the panel never appears in Antigravity's side-pane `+` menu or left sidebar.
> 2. **Broken Resource Path & Missing Build Step in `build/index.js`**: [`src/ui/plugin-panel.ts`](../src/ui/plugin-panel.ts#L23) computes `join(moduleDir, "..", "web", "dist")`. When compiled to `build/ui/plugin-panel.js`, that resolves to `build/web/dist` (missing one `".."` — compare [`src/api/server.ts`](../src/api/server.ts#L115), which uses `join(moduleDirectory, "..", "..", "web", "dist")`). Furthermore, `pio-agent-panel.js` is only bundled by [`scripts/build-codex-plugin.mjs`](../scripts/build-codex-plugin.mjs#L137-L147) into `plugins/platformio-mcp/runtime/web/pio-agent-panel.js`, **not** by `npm run build:ui` into `web/dist/`. Since `~/.gemini/config/plugins/platformio-mcp/mcp_config.json` executes `node .../build/index.js` without setting `PIO_MCP_WEB_DIST`, calling `resources/read` on `ui://pio-agent/dashboard/v1.html` fails with `ENOENT`.
> 3. **Exceeds Antigravity's 4-In-Flight RPC Limit**: [`web/src/lib/mcp-dashboard-transport.ts`](../web/src/lib/mcp-dashboard-transport.ts#L73-L84) fires 3 concurrent calls (`list_devices`, `get_project_context`, `list_task_history`) followed immediately by 4 concurrent calls (`get_policy_status`, `get_lock_status`, `list_pending_approvals`, `get_monitor_status`), while [`web/src/pio-agent-panel.tsx`](../web/src/pio-agent-panel.tsx#L58-L74) separately polls `check_task_status` every 5 seconds and build clicks trigger `build_project`. Combined, this easily reaches 5–6 concurrent `callServerTool` calls, breaching Antigravity's limit of 4 in-flight calls per app.
> 4. **Raw JSON UI & Hardcoded Dark Theme**: [`web/src/pio-agent-panel.tsx`](../web/src/pio-agent-panel.tsx#L98-L136) renders unstyled `<pre>{JSON.stringify(...)}</pre>` blocks with hardcoded `#07111f` / `#dcebf9` colors. It never invokes `applyDocumentTheme`, `applyHostStyleVariables`, `onhostcontextchanged`, `ontoolresult`, or `getHostCapabilities()`.
> 5. **Blank State on Entrypoint Launch (`{}`)**: Antigravity launches `aux_pane` and `global` entrypoint tools with empty arguments `{}`. `open_pio_agent_panel({})` returns `{ status: "ready", projectDir: undefined }` ([`src/index.ts`](../src/index.ts#L2445-L2453)), forcing the user to manually type an absolute project path before seeing any data.

---

## 2. Current State Audit (Standalone Portal vs. Existing Prototype)

### 2.1 Architectural Comparison

```mermaid
flowchart LR
  subgraph Current["Current Standalone Portal (Express + Socket.IO)"]
    B["External Browser / In-App Tab"] -->|"HTTP REST (31 routes) + Bearer/Cookie"| EX["Express Server (127.0.0.1:8080+)"]
    B <-->|"Socket.IO WebSocket (11 push events)"| EX
    EX --> BUS["portalEvents + CommandRegistry + SerialSpooler"]
    BUS --> CORE["PlatformIO Core / Serial / Policy Engine"]
  end

  subgraph Target["Proposed Hybrid MCP Apps Architecture"]
    AG["Antigravity Surfaces: inline, aux_pane, global"] <-->|"JSON-RPC over postMessage (ext-apps SDK)"| HOST["Antigravity Host Proxy"]
    HOST <-->|"MCP stdio: resources/read, tools/call (max 4 in-flight)"| MCP["platformio-mcp Server"]
    MCP --> BUS2["portalEvents (revision counter) + App-Only Tools"]
    BUS2 --> CORE2["PlatformIO Core / Serial / Policy Engine"]
    EX2["Lazy Express/Socket.IO (CLI, operator approvals, non-UI clients)"] -.->|"Booted only on demand"| CORE2
  end
```

### 2.2 Standalone Portal Frontend Component Inventory

The standalone portal under [`web/src/`](../web/src/) comprises **10 UI components** and **3 helper modules**:

| File | Lines | Primary Responsibility | Backend Dependencies | Migration Complexity |
| :--- | ---: | :--- | :--- | :--- |
| [`web/src/app.tsx`](../web/src/app.tsx) | 435 | Auth token/cookie boot, Socket.IO connection, AntD `ConfigProvider`, log/workspace state | `io()`, `/api/commands`, `/api/hardware`, `/api/workspaces`, `/api/logs` | **Medium–High** (replace Socket.IO + REST boot with `DashboardTransport` + `App`) |
| [`web/src/components/workspace-cockpit.tsx`](../web/src/components/workspace-cockpit.tsx) | 379 | 64px activity bar, top project selector, auto-track switch, bottom port strip + Hardware Rack drawer, Reset modal, PIO Home launch | `/api/server/reset`, `/api/workspaces/browse`, `/api/commands/pio_home` | **Medium** (needs responsive layout for narrow `aux_pane`; folder browse adaptation) |
| [`web/src/components/command-feed.tsx`](../web/src/components/command-feed.tsx) | 701 | Master task/command accordion, Active-Only & Agent/Dashboard filters, lenient JSON tree for `mcpRequest`/`mcpResponse`, PID/exit/log links, Cancel button | `/api/tasks/:id/cancel`, `CommandRecord[]` stream | **Low–Medium** (needs app-only snapshot/delta feed returning rich `CommandRecord[]`) |
| [`web/src/components/ide-workspace.tsx`](../web/src/components/ide-workspace.tsx) | 236 | Multi-tab terminal viewer (`Tabs`), live build/serial streams, historical log buffer, auto-scroll anchor | `buildLogs`, `serialLogs`, `historicalLogBuffer` | **Medium** (swap WebSocket chunks for cursor/offset polling; **remove `dangerouslySetInnerHTML`** at line 231) |
| [`web/src/components/command-launcher.tsx`](../web/src/components/command-launcher.tsx) | 238 | Command dispatch modal (`build_project`, `upload_firmware`, `upload_filesystem`, `run_tests`, `check_project`, `clean`) with dynamic env dropdown & options | `/api/projects/config`, `/api/commands/*` | **Low** (1-to-1 mapping to existing MCP tools) |
| [`web/src/components/hardware-rack.tsx`](../web/src/components/hardware-rack.tsx) | 204 | Physical serial port cards, board detection, claim/PID tags, Start/Stop Monitor toggle, jump to Logs tab | `/api/spooler/start`, `/api/spooler/stop` | **Low** (maps to `start_monitor` / `stop_monitor`) |
| [`web/src/components/workspace-config.tsx`](../web/src/components/workspace-config.tsx) | 215 | System telemetry card (`core_version`, `python_version`, OS), parsed `platformio.ini` environment cards, embeds dependencies & safety | `/api/system/info`, `/api/projects/config`, `/api/safety/overview` | **Low** (maps to `system_info`, `get_project_config`, and `pio_ui_safety_overview`) |
| [`web/src/components/dependencies-viewer.tsx`](../web/src/components/dependencies-viewer.tsx) | 123 | Read-only installed libraries list + "Manage in PIO Home" launcher | `/api/libraries/installed`, `/api/commands/pio_home` | **Low** (maps to `list_installed_libraries`; optional PIO Home link) |
| [`web/src/components/safety-policy-overview.tsx`](../web/src/components/safety-policy-overview.tsx) | 451 | Policy profile/sources, pending approvals (Approve/Deny), scheduled automation states + Reset Cursor, monitor leases, device locks, diagnostics, audit log, raw log path copy | `/api/safety/overview`, `/api/safety/approvals/:id/{approve,deny}`, `/api/safety/automations/:key/clear` | **High (Security)** (read-only migration is trivial; Approve/Deny requires explicit security posture decision) |
| [`web/src/components/analysis-preview.tsx`](../web/src/components/analysis-preview.tsx) | 76 | Bounded text-safe display of decoded crash frames / largest symbols + ELF SHA-256 inside `CommandFeed` | Pure props (`response.analysis`) | **Trivial** (zero changes needed; great candidate for richer inline widget) |
| [`web/src/components/theme-selector.tsx`](../web/src/components/theme-selector.tsx) | 20 | Dark/light mode switch | Pure React state | **Trivial** (auto-synced with `hostContext.theme` inside MCP App) |
| [`web/src/lib/dashboard-action.ts`](../web/src/lib/dashboard-action.ts) & [`operator-approval.ts`](../web/src/lib/operator-approval.ts) | 90 | Intercepts HTTP 409 `requires_approval`, shows AntD `Modal.confirm`, posts `X-Pio-Dashboard-Approval: 1`, retries frozen request | Same-origin browser cookie + `POST /api/safety/approvals/:id/approve` | **Security Boundary** (cannot carry over unchanged to MCP stdio; see Section 3.3) |

### 2.3 Measured Bundle & Asset Footprint

Measured directly from [`web/dist/`](../web/dist/) and [`plugins/platformio-mcp/runtime/web/`](../plugins/platformio-mcp/runtime/web/):

| Artifact | Measured Size | MCP Apps Impact (Limit: `10 MiB` per `ui://` HTML) |
| :--- | ---: | :--- |
| `web/dist/assets/index-*.js` (Full React + Ant Design + Socket.IO) | `971 KB` | Fits easily (~10% of limit) once inlined; dropping `socket.io-client` saves additional KB. |
| `web/dist/assets/index-*.css` | `8.8 KB` | Negligible; zero external CDN or Google Fonts imports in [`web/index.html`](../web/index.html) or [`web/src/index.css`](../web/src/index.css). |
| `plugins/platformio-mcp/runtime/web/pio-agent-panel.js` | `655 KB` | Current minimal React + `@modelcontextprotocol/ext-apps` bundle (already built by `esbuild`). |
| `web/public/pio_agent.png` | `1.8 MB` | **Blocker if base64-inlined**: expands to `~2.4 MB` inside the HTML document. Replace with inline `<svg>` (`<10 KB`) or `pio_mcp_220x220.png` (`68 KB` → `~91 KB` base64). |

---

## 3. Part 1 — Feasibility Analysis of Migrating the Standalone Web Portal

### 3.1 Nine-Dimension Feasibility Scorecard

| # | Dimension | Feasibility | Key Finding | Estimated Effort |
| :-: | :--- | :--- | :--- | :--- |
| 1 | **REST API Parity (31 routes)** | **High** | 21 routes map to existing MCP tools; 6 need compact `visibility: ["app"]` tools; 2 auth routes disappear; 2 OS-specific flows degrade cleanly. | Medium (2–3 days) |
| 2 | **Real-Time Streaming (11 events)** | **Medium** | No arbitrary server-to-view push in MCP Apps, plus **4 in-flight RPC limit**. Solved via monotonic `revision` + cursor delta-sync (`pio_ui_poll_delta`). | Medium (2–3 days) |
| 3 | **Security & Operator Approvals** | **Constrained** | `visibility: ["app"]` hides tools from the LLM, *not* from stdio callers. Retaining trusted operator approvals requires explicit handoff or opt-in policy config. | Design Decision + 1–2 days |
| 4 | **Single-File Packaging & CSP** | **High** | AntD cockpit single-file HTML is `~1.3–1.6 MiB` (well under `10 MiB`) after swapping `pio_agent.png`; zero external fonts/CDNs already. | Low (1–2 days) |
| 5 | **Multi-Surface Responsive Layout** | **Medium** | Current 900px+ split cockpit fits `global` (sidebar), needs compact stacked/tabbed layout for `aux_pane` (360–550px), and must not render inline. | Medium (2–3 days) |
| 6 | **Host Context & Theme Integration** | **High** | `hostContext.theme` and `styles.variables` map cleanly into Ant Design `ConfigProvider` tokens via `applyDocumentTheme` + `applyHostStyleVariables`. | Low (0.5–1 day) |
| 7 | **Lifecycle & Ephemeral Origins** | **High** | Server already persists tasks, spoolers, and locks outside the browser; only UI prefs need eager persistence (`pio_ui_save_prefs`) since Antigravity sends no teardown. | Low (0.5–1 day) |
| 8 | **Multi-Host & Headless Retention** | **High** | Retaining lazy Express/Socket.IO behind `DashboardTransport` DI preserves Codex, Cline, Claude Code CLI, and `pio-agent dashboard --serve --operator`. | Low (included in DI) |
| 9 | **Code Sharing (`DashboardTransport`)** | **High** | Injecting one transport interface across existing components avoids maintaining two separate frontends. | Medium (2–3 days) |

---

### 3.2 Dimension 1 — Complete Mapping of All 31 Express Routes

Every HTTP route in [`src/api/server.ts`](../src/api/server.ts) was audited against existing MCP tools and `src/core/` primitives:

| Group | Standalone Express Route | Existing MCP Tool / Core Equivalent | Migration Path & Gaps |
| :--- | :--- | :--- | :--- |
| **Auth / Infra** | `GET /healthz`, `GET /auth/launch` | None needed | **Eliminated.** Host manages MCP transport and sandboxed iframe lifecycle; no localhost port, bearer token, or session cookie required. |
| **Devices** | `GET /api/devices`, `GET /api/hardware` | `list_devices` ([`src/tools/devices.ts`](../src/tools/devices.ts)) | **Direct parity.** Also bundled into `pio_ui_snapshot` / `pio_ui_poll_delta` to stay within the 4-call cap. |
| **Workspaces** | `GET /api/workspaces`, `POST /api/workspaces` | `src/utils/workspace-registry.ts` (`getWorkspaces`, `addWorkspace`) + `isValidProject` | **New app-only tool:** `pio_ui_manage_workspaces` (`list` / `add`). |
| **OS Folder Picker** | `POST /api/workspaces/browse` | `pickWorkspaceDirectory()` ([`src/api/folder-picker.ts`](../src/api/folder-picker.ts)) | **Degraded / Optional.** Native `osascript`/PowerShell/`zenity` modals block a background server thread and fail in remote/headless hosts. Replace with workspace dropdown + validated path input (and optional workspace-root auto-discovery). |
| **Command Execution** | `POST /api/commands/build`<br>`POST /api/commands/clean`<br>`POST /api/commands/upload_firmware`<br>`POST /api/commands/upload_filesystem`<br>`POST /api/commands/run_tests`<br>`POST /api/commands/check_project`<br>`POST /api/tasks/:id/cancel`<br>`POST /api/server/reset` | `build_project`, `clean_project`, `upload_firmware`, `upload_filesystem`, `run_tests`, `check_project`, `cancel_task`, `reset_server_state` | **1-to-1 parity.** All 8 mutations already exist as registered, policy-governed MCP tools with matching schemas. *(Note: `upload_firmware`, `upload_filesystem`, `run_tests`, `reset_server_state` are subject to Dimension 3 approval rules.)* |
| **Command History** | `GET /api/commands` | `list_task_history` returns flat `TaskHistoryItem[]`; `getCommandHistory()` returns rich `CommandRecord[]` | **Gap:** `list_task_history` omits `mcpRequest`, `mcpResponse`, `analysis`, `source`, and parent command grouping needed by `CommandFeed`. **Add `pio_ui_snapshot` / `pio_ui_poll_delta`** returning bounded `CommandRecord[]` (capped well below 1 MiB). |
| **Full Logs** | `GET /api/logs` | `check_task_status` / `query_logs` (bounded tails) | **Gap:** `/api/logs` streams arbitrary log files (`fs.createReadStream`), whereas `CallToolResult` in Antigravity is capped at **1 MiB** on trajectory steps. **Add `pio_ui_read_log_chunk`** (`visibility: ["app"]`) with byte-offset/line pagination and secret redaction (`redactSecretsInText`). |
| **Safety & Approvals** | `GET /api/safety/overview`<br>`GET /api/safety/approvals`<br>`POST /api/safety/automations/:key/clear` | `get_policy_status`, `list_pending_approvals`, `list_task_history`, `get_monitor_status`, `readRecentAuditEvents`, `listAutomationStates`, `clearAutomationMonitorState` | **Gap:** Standalone `/api/safety/overview` aggregates policy, pending approvals, automations, active monitors, device locks, recent diagnostics, audit events, and log links in 1 request. **Add `pio_ui_safety_overview` + `pio_ui_clear_automation`** (`visibility: ["app"]`). |
| **Approval Mutations** | `POST /api/safety/approvals/:id/approve`<br>`POST /api/safety/approvals/:id/deny` | `approveRequest` / `denyRequest` guarded by `requireApprovalAuthority` | **Critical Security Boundary (see Section 3.3).** Cannot simply be exposed via standard `actor: "agent"` MCP dispatch. |
| **System & Config** | `GET /api/system/info`, `GET /api/projects/config` | `system_info`, `get_project_config` | **Direct parity.** |
| **Libraries** | `GET /api/libraries/search`<br>`GET /api/libraries/installed`<br>`POST /api/libraries/install`<br>`POST /api/libraries/uninstall` | `search_libraries`, `list_installed_libraries`, `install_library`, `uninstall_library` | **Direct parity.** |
| **Serial Spooler** | `POST /api/spooler/start`, `POST /api/spooler/stop` | `start_monitor`, `stop_monitor` (plus `serial_session_*`) | **Direct parity.** |
| **PIO Home** | `POST /api/commands/pio_home` | `run_shell_command` (critical policy) + `exec("pio home --port 8008")` | **Optional / External link.** Requires critical policy allowance; if launched via a dedicated `pio_ui_launch_pio_home` app tool (or retained only in standalone), `app.openLink({ url: "http://127.0.0.1:8008/" })` opens it externally. |

> [!NOTE]
> **Existing Standalone Bug Discovered During Audit:** In [`src/api/server.ts`](../src/api/server.ts#L1859-L1879), `portalEvents.on("workspaces_updated", ...)` is never wired to `io.emit("workspaces_updated", ...)`, even though [`web/src/app.tsx`](../web/src/app.tsx#L254) listens for `workspaces_updated` and [`src/api/events.ts`](../src/api/events.ts#L226-L231) defines `emitWorkspacesUpdated`. Including workspace list changes in `pio_ui_poll_delta` naturally fixes this for MCP Apps.

---

### 3.3 Dimension 2 — Real-Time Streaming (11 Socket.IO Push Events vs. MCP Polling)

The standalone portal hydrates 11 event types on connect ([`src/api/server.ts`](../src/api/server.ts#L1765-L1857)) and pushes 11 live Socket.IO channels ([`src/api/server.ts`](../src/api/server.ts#L1860-L1878)):

- **State invalidation events**: `server_status`, `workspace_state`, `command_history_updated`, `safety_state_updated`, `hardware_state_updated`, `spooler_states`, `lock_state`, `agent_activity`.
- **High-frequency log streams**: `build_log`, `build_clear`, `serial_log` (plus `serial_clear` / `build_state` on connect).

#### Architectural Constraints in Antigravity MCP Apps

1. **No arbitrary server-to-view push**: MCP Apps receive `ontoolinput`, `ontoolresult`, `ontoolcancelled`, and `onhostcontextchanged` from the host, but an MCP server cannot asynchronously push arbitrary `build_log` or `serial_log` frames to an already-open iframe.
2. **Hard 4-in-flight RPC cap**: `app.callServerTool()` allows **at most 4 concurrent calls per app** (`SKILL.md`). Naive component-level polling (the mistake in `web/src/pio-agent-panel.tsx` + `mcp-dashboard-transport.ts`) fails immediately under load.
3. **1 MiB result cap**: Returning unbounded command histories or multi-megabyte log files exceeds the `1 MiB` `CallToolResult` cap.

#### Recommended Solution: Monotonic Revision + Cursor Delta-Sync (`pio_ui_poll_delta`)

1. **Add an in-memory monotonic `revision` counter to [`src/api/events.ts`](../src/api/events.ts)** incremented on every `portalEvents` emission (recording dirty flags per domain: `commands`, `hardware`, `spoolers`, `locks`, `safety`, `workspaces`, `activity`).
2. **Add one coalesced polling tool `pio_ui_poll_delta` (`visibility: ["app"]`)**:
   - **Inputs**: `{ projectDir?, sinceRevision, activeTaskId?, logByteOffset?, serialCursors?: Record<string, number> }`
   - **Behavior**:
     - If `sinceRevision === currentRevision` and no new log bytes / serial lines exist, returns `{ unchanged: true, revision }` in **<2 KB**.
     - Otherwise, returns only changed slices (`commands`, `hardware`, `spoolers`, `locks`, `safetyDirty`, `workspaces`, plus bounded `buildLogDelta` from `logByteOffset` and `serialLogDeltas` via [`SerialSessionBuffer`](../src/core/serial/session-buffer.ts#L34-L63)'s existing monotonic line `cursor` and built-in secret redaction).
3. **Adaptive Visibility-Aware Cadence**:
   - **Active build/upload/monitor**: poll every `500 ms` (single-flight guard — never issue a second poll before the prior one resolves).
   - **Idle**: back off to `3,000–5,000 ms`.
   - **Hidden (`document.visibilityState === "hidden"`)**: pause polling completely; trigger immediate catch-up poll on visibility restore.
   - **Budget usage**: consumes **1 of 4** in-flight slots continuously, leaving **3 slots** free for user actions (build, cancel, start monitor, fetch historical log chunk).

> [!CAUTION]
> **Why `connectDomains` + Direct WebSocket to `127.0.0.1:8080` Is Rejected:**
> Opening `_meta.ui.csp.connectDomains: ["http://127.0.0.1:*", "ws://127.0.0.1:*"]` so the iframe could open a Socket.IO connection directly to Express would re-introduce Express startup, port discovery, bearer tokens inside tool payloads, and CORS fragility — and would break completely in remote/SSH/sandboxed setups. Antigravity's own `mcp-app-development` guidance states: *"Prefer `tools/call` over `connectDomains`: the server already has credentials, and the call stays auditable."*

---

### 3.4 Dimension 3 — Security, Policy Engine & Operator Approval Boundary (Critical Finding)

This is the single hardest blocker to 100% portal replacement. The standalone portal enforces strict separation between an AI agent (`actor: "agent"`) and a human operator approving physical hardware writes:

- In [`src/api/server.ts`](../src/api/server.ts#L498-L514), `POST /api/safety/approvals/:id/approve` and `/deny` require `requireApprovalAuthority`:
  1. An `operator: true` `HttpOnly; SameSite=Strict` session cookie minted **exclusively** via [`getOperatorDashboardStatus`](../src/api/server.ts#L387-L389) (called only by local CLI `pio-agent dashboard --operator`), combined with exact `Origin` matching and `X-Pio-Dashboard-Approval: 1`; **OR**
  2. `X-Pio-Approval-Token` matching `PIO_MCP_APPROVAL_TOKEN` (32–256 chars); **OR**
  3. Direct local CLI execution (`pio-agent approve <id>` / `pio-agent deny <id>` in [`src/cli.ts`](../src/cli.ts#L191-L192)).
- Conversely, every MCP `tools/call` in [`src/index.ts`](../src/index.ts#L1848-L1853) executes with `actor: "agent"`, and [`src/mcp/tool-registry.ts`](../src/mcp/tool-registry.ts#L68-L98) requires every registered tool to exist in [`MCP_ACTIONS`](../src/core/action-catalog.ts) and pass [`dispatchAuthorizedAction`](../src/core/action-dispatcher.ts).

**Why `_meta.ui.visibility: ["app"]` alone is NOT cryptographic operator proof:**
Antigravity hides `visibility: ["app"]` tools from the LLM's `tools/list` and enforces that only the app iframe invokes them via `app.callServerTool()`. **However**, over raw stdio JSON-RPC, the `platformio-mcp` server receives standard `tools/call` frames and **cannot verify** whether a `tools/call` was genuinely triggered by a human click in a trusted Antigravity iframe rather than a non-compliant MCP host, compromised plugin wrapper, or direct stdio script. Allowing an unconditional `pio_ui_approve_request` tool over stdio would let any stdio caller bypass `requireApprovalAuthority`.

#### Three Concrete Design Options

| Option | Mechanism | Security Guarantee | UX Friction | Recommendation |
| :--- | :--- | :--- | :--- | :--- |
| **A. Strict External Operator Handoff** | Pending approvals render richly in MCP App (risk badge, target board/port, reason, expiry, diff) with a one-click copy `pio-agent approve <id>` command and an explicit note/link to the local `--operator` dashboard. | **100% preserved** (zero change to `requireApprovalAuthority`). | Medium (user runs CLI command or opens `--operator` tab once per 8h session). | **Recommended Default** (especially for `flash_requires_approval`, `strict`, `lab_runner`). |
| **B. Opt-In Policy Profile Flag (`dev` / local explicit opt-in)** | Register `pio_ui_decide_approval` (`visibility: ["app"]`), **disabled by default**, rejected unless policy explicitly sets `allowMcpAppApprovals: true` (disallowed in `strict` and `lab_runner` profiles). | **Explicitly user-consented** per workspace/global policy file (not controlled by LLM or tool args). | Low (one-click Approve/Deny directly inside Antigravity side pane). | **Recommended Optional Enhancement** for solo desktop `dev` workflows. |
| **C. Future Host-Attested Elicitation** | Adopt MCP Elicitation (`elicitation/create`) or host-signed human-gesture tokens if added to SEP-1865 + Antigravity. | Cryptographically / host-enforced human confirmation. | Lowest. | **Future Target** when protocol support lands. |

---

### 3.5 Dimension 4 — Single-File Packaging, Bundle Size & CSP

Antigravity enforces strict isolation on every `ui://` resource:
- **Default CSP**: `default-src 'none'`; inline `<script>` and `<style>`, plus `data:`/`blob:` images, fonts, and media are allowed. External scripts, stylesheets, `<base>`, forms, and `fetch`/WebSocket are blocked unless declared in `_meta.ui.csp`.
- **Single-File Requirement**: All JS, CSS, and assets must be bundled into **one HTML string under `10 MiB`**, returned with MIME type `text/html;profile=mcp-app`.
- **Existing Strengths in `web/`**: Neither [`web/index.html`](../web/index.html) nor [`web/src/index.css`](../web/src/index.css) imports Google Fonts or external CDNs — meaning zero CSP violations from external stylesheets or fonts.
- **Asset Size Audit**:
  - React 18 + Ant Design 6 + `@modelcontextprotocol/ext-apps` (excluding `socket.io-client`) builds to **`~1.3–1.6 MiB`** as a single inlined HTML document (~15% of the `10 MiB` limit).
  - [`web/public/pio_agent.png`](../web/public/pio_agent.png) is **`1.8 MB`** raw (`~2.4 MB` base64), which appears twice in [`workspace-cockpit.tsx`](../web/src/components/workspace-cockpit.tsx#L116) and [`ide-workspace.tsx`](../web/src/components/ide-workspace.tsx#L76) and `app.tsx`. **Action:** Replace with an inline SVG icon (`<10 KB`) or [`pio_mcp_220x220.png`](../web/public/pio_mcp_220x220.png) (`68 KB`).
- **Two Separate Build Modes Recommended**:
  1. **Full Cockpit (`ui://pio-agent/cockpit/v2.html`)**: Uses Ant Design + React (`~1.4 MiB`), loaded once in `aux_pane` or `global`.
  2. **Inline Chat Widgets (`ui://pio-agent/widgets/*/v1.html`)**: Omit Ant Design completely; use lightweight React/Preact + CSS variables (`~80–180 KB` each) so inline chat results parse and render in `<30 ms` without bloating memory across 10+ inline turns in a long conversation.

---

### 3.6 Dimension 5 — Responsive Layout Across Antigravity's Three Surfaces

Antigravity renders MCP Apps in three distinct containers with sharply different geometry:

| Surface | Geometry & Auto-Resize Behavior | Capabilities Available | Fit for Migrated Standalone Portal |
| :--- | :--- | :--- | :--- |
| **`global`** (Left Sidebar) | Full-page container; fills viewport; ignores reported sizes. | `serverTools`, `openLinks` (**no `message` or `updateModelContext`**). | **100% Fit.** Full 3-column layout (64px sider + 320px feed + terminal) fits naturally. |
| **`aux_pane`** (Side Pane) | Fills side-pane container (typically `360–550px` wide); ignores reported sizes; auto-opens & updates on repeat tool calls. | `serverTools`, `openLinks`, `message`, `updateModelContext`, `toggle-aux-pane`. | **Fit with Responsive Breakpoint.** Requires a compact `<720px` stacked/tabbed mode (hide/collapse 64px sider into top pill tabs; toggle between Task Feed, Active Log, Config/Safety, and Hardware Drawer). |
| **`inline`** (Chat Turn) | Chat column width; auto-resize from `150px` up to **`800px` max height**. | `serverTools`, `openLinks`, `message`, `updateModelContext`, `toggle-aux-pane`. | **Poor Fit for Full Cockpit; Ideal for Dedicated Tool Widgets.** Do *not* render the multi-pane cockpit inline. |

---

### 3.7 Dimension 6 — Host Context, Native Theming & Bidirectional Integration

In [`web/src/app.tsx`](../web/src/app.tsx#L377-L405), the standalone portal hardcodes Ant Design custom hex tokens (`#07111F`, `#0F1B2B`, `#1687F8`, `#E8F1FA`). Inside Antigravity:

- `app.getHostContext()` provides `theme` (`"light"` | `"dark"`), `styles.variables` (`--color-background-{primary,secondary,tertiary,inverse,disabled,info,danger,success,warning}`, `--color-text-*`, `--color-border-*`, `--color-ring-*`, `--font-sans`), `locale`, and `timeZone`.
- `app.onhostcontextchanged` fires live whenever the user switches Antigravity's theme.
- **Integration Pattern**: Call `applyDocumentTheme(ctx.theme)` and `applyHostStyleVariables(ctx.styles.variables)` (or `useHostStyles` from `@modelcontextprotocol/ext-apps/react`), then read computed CSS variable values (with PIO Agent hex fallbacks) into Ant Design's `ConfigProvider` `token` and `algorithm`. This ensures Ant Design modals, tables, inputs, and scrollbars blend natively with Antigravity light/dark themes while preserving PIO Agent branding in standalone mode.

---

### 3.8 Dimension 7 — Ephemeral Origins, Missing Teardown & State Persistence

Antigravity's isolation model imposes two rules that differ from a localhost browser tab:

1. **No `ui/resource-teardown`**: Antigravity removes or reloads the iframe without warning and aborts in-flight `tools/call` RPCs. Never wait until close to save state.
2. **Ephemeral/Unique Origin**: `localStorage`, `IndexedDB`, and cookies are unavailable or discarded on reload and never shared between views.

**Why `platformio-mcp` is already resilient:** All durable operational state — background PIO processes ([`process-manager.ts`](../src/utils/process-manager.ts)), serial ring buffers ([`session-buffer.ts`](../src/core/serial/session-buffer.ts)), command history ([`command-registry.ts`](../src/utils/command-registry.ts)), hardware locks ([`lock-manager.ts`](../src/utils/lock-manager.ts)), and approvals ([`approvals.ts`](../src/core/policy/approvals.ts)) — lives in the Node server and `.pio-mcp-workspace/`. Closing an MCP App frame **never** kills a running build or serial monitor. Only lightweight UI state (`activeWorkspace`, `autoTrack`, `sourceFilter`, `openTabTaskIds`) needs eager persistence via a tiny `pio_ui_save_prefs` (`visibility: ["app"]`) tool stored under `SERVER_DATA_DIR`, falling back to `portalEvents.getLastKnownWorkspace()` on `{}` startup.

---

### 3.9 Dimension 8 & 9 — Clean Shared Architecture (`DashboardTransport` DI)

Rather than maintaining two divergent codebases (`web/src/app.tsx` vs. `web/src/pio-agent-panel.tsx`), refactor the frontend around a single injected transport contract (aligning with the design pattern previously noted in [`docs/codex-plugin-implementation-plan.md`](../docs/codex-plugin-implementation-plan.md#L51)):

```ts
export interface DashboardTransport {
  readonly mode: "browser" | "mcp-app";
  readonly capabilities: {
    supportsApprovals: boolean;
    supportsFolderPicker: boolean;
    supportsHostFileJump: boolean;
    supportsSendMessage: boolean;
    supportsModelContext: boolean;
    supportsThemeSync: boolean;
  };
  readInitialSnapshot(projectDir?: string): Promise<PortalSnapshot>;
  pollDelta(cursor: DeltaCursor): Promise<PortalDelta>;
  readLogChunk(params: { commandId?: string; taskId: string; projectDir?: string; offset?: number }): Promise<LogChunk>;
  runCommand(toolName: string, args: Record<string, unknown>): Promise<unknown>;
  cancelTask(projectDir: string, taskId: string): Promise<unknown>;
  toggleMonitor(port: string, projectDir: string | null, start: boolean): Promise<unknown>;
  clearAutomation(projectDir: string, automationKey: string): Promise<unknown>;
  addWorkspace(dir: string): Promise<string[]>;
  // Optional host-specific hooks
  decideApproval?(id: string, action: "approve" | "deny"): Promise<unknown>;
  browseWorkspace?(): Promise<string | null>;
  openFileInHost?(filePath: string, line?: number): Promise<void>;
  attachContextToChat?(label: string, text: string, resourceUri?: string): Promise<void>;
  sendMessageToChat?(text: string, target?: "current" | "new"): Promise<void>;
}
```

- **`BrowserDashboardTransport`**: Uses existing `fetch` + `dashboardActionFetch` + `Socket.IO` events (`web/src/app.tsx` logic). `supportsApprovals = true`, `supportsFolderPicker = true`.
- **`McpAppDashboardTransport`**: Uses `@modelcontextprotocol/ext-apps` `App` + `pio_ui_*` app-only tools + existing MCP tools (`build_project`, `cancel_task`, `start_monitor`, etc.), strictly serialized/bounded to `<= 4` concurrent calls, gating `sendMessage` / `updateModelContext` / `toggle-aux-pane` on `app.getHostCapabilities()` and host surface.

---

## 4. Part 2 — Full Range of MCP Apps Functionality (SEP-1865 & Antigravity)

### 4.1 Complete Protocol & Host Capability Matrix

The table below maps **every capability** in `@modelcontextprotocol/ext-apps` (`v1.7.5`, protocol `2026-01-26`) and Antigravity's extensions, verified against Antigravity's `mcp-app-development` specification and [`node_modules/@modelcontextprotocol/ext-apps/dist/src/spec.types.d.ts`](../node_modules/@modelcontextprotocol/ext-apps/dist/src/spec.types.d.ts):

| Capability / API | Standard / Origin | Antigravity Support | Exact Constraints & Behavior | Best `platformio-mcp` Application |
| :--- | :--- | :--- | :--- | :--- |
| **`ui://` HTML Resources** | SEP-1865 | **Full** | MIME `text/html;profile=mcp-app`; **10 MiB** max; fetched live per open; never saved to trajectory. | Self-contained Cockpit (`aux_pane`/`global`) + compact inline widget bundles (`<200 KB`). |
| **`_meta.ui.resourceUri`** | SEP-1865 | **Full** | Must begin with `ui://` (legacy `_meta["ui/resourceUri"]` also read). Renders inline unless `aux_pane` auto-opens. | Attach lightweight UI views directly to existing tools (`decode_backtrace`, `size_report`, `partition_table`, etc.). |
| **`com.google.antigravity/ui` Entrypoints** | Antigravity Ext | **Full** | `aux_pane` (side pane `+` menu, auto-open, **re-calling tool updates open pane**) & `global` (left sidebar full-page). Invoked with **`{}`**; every arg must be optional. | Cockpit (`aux_pane` + `global`), Serial Workbench (`aux_pane`), GDB Inspector (`aux_pane`). Agent keeps cockpit updated during build/flash loops. |
| **`_meta.ui.visibility`** | SEP-1865 | **Full** | `["model"]`, `["app"]`, or default both. `["app"]` hides tools from the LLM; tools without `"app"` fail `app.callServerTool()`. | Dedicated UI-only data/polling tools (`pio_ui_snapshot`, `pio_ui_poll_delta`, `pio_ui_read_log_chunk`) stay invisible to the LLM's context window! |
| **Dual Payloads (`content` vs `structuredContent`)** | SEP-1865 | **Full** | Model reads `content`; App receives full `CallToolResult` (`structuredContent`). **1 MiB trajectory cap** — above 1 MiB, app receives input only. | Keep LLM `content` concise (saving tokens!) while giving widgets rich chart/table data in `structuredContent` (or paging >1 MiB via `["app"]` tools). |
| **`app.callServerTool()`** | SEP-1865 (`serverTools`) | **Full** | Own server only; tool must be enabled and include `"app"` visibility; **max 4 in flight per app**; aborted on close/reload. | Coalesced delta polling, symbol table filtering, starting/stopping monitors, triggering builds/tests. |
| **`app.sendMessage()`** | SEP-1865 (`message`) | **Partial (Text-only)** | Sends `role: "user"` text message to owning conversation. **Absent in `global` view** (gate via `getHostCapabilities()?.message`). | One-click prompts from widgets: *"Optimize largest symbol X"*, *"Swap dangerous GPIO 12"*, *"Re-run failed test Y"*. |
| **`_meta["com.google.antigravity/message"]`** | Antigravity Ext | **Full** (conversational surfaces) | `{ target: "new" }` starts a **background conversation** in the same project and returns `conversationId`. | *"Investigate crash backtrace in background"* or *"Refactor partition table in parallel conversation"* without derailing main chat. |
| **`app.updateModelContext()`** | SEP-1865 (`updateModelContext`) | **Full** (conversational surfaces) | `text` & `resource_link` blocks; overwrites pending context pill on user's next message. **Absent in `global`**; trigger only on explicit user action. | *"Attach selected serial errors to chat"*, *"Pin selected ESP32 board/port binding"*, *"Attach failing RTOS task stack metrics"*. |
| **`com.google.antigravity/toggle-aux-pane`** | Antigravity Ext | **Full** (non-`global`) | `{ tabType: "fileView", uri: "file:///..." }` opens workspace file in its own side-pane tab. Returns `{ isError: true }` on `global`/invalid URI; `-32601` elsewhere. | **Killer IDE feature:** click any decoded backtrace frame, compiler error, bloat symbol, or pin-audit hit to jump directly to source `file://` in Antigravity! |
| **`app.openLink()`** | SEP-1865 (`openLinks`) | **Full** | `http` / `https` URLs only, opened outside the app. | Open PlatformIO Registry docs, board datasheets, standalone operator dashboard, or `http://127.0.0.1:8008/` PIO Home. |
| **`hostContext` & Theme Variables** | SEP-1865 | **Full** | `theme` (`light`/`dark`), `styles.variables`, `platform: "web"`, `displayMode: "inline"`, `locale`, `timeZone`, `containerDimensions.maxHeight`, `onhostcontextchanged`. | Seamless light/dark synchronization with Antigravity's theme; localized timestamps (`locale`, `timeZone`). |
| **Auto-Resize** | SEP-1865 | **Inline Only** | Inline grows from `150px` up to **`800px`**; `aux_pane` and `global` fill container and ignore size notifications. | Keep inline widgets compact (`220–560px`) with internal virtualized scrolling for large tables/logs. |
| **Declarative CSP (`_meta.ui.csp`) & `prefersBorder`** | SEP-1865 | **Full** | Default `default-src 'none'`. Bare origin allowlists (`connectDomains`, `resourceDomains`, `frameDomains`, `baseUriDomains`); `prefersBorder` boolean. | Zero external domains needed for offline/sandboxed security; `prefersBorder: false` for seamless inline cards. |
| **Antigravity Plugin Packaging & Dev Iteration** | Antigravity | **Full** | `~/.gemini/config/plugins/<name>/` (`plugin.json`, `mcp_config.json` with `${PLUGIN_ROOT}` / `${PLUGIN_DATA}`, `suggestedPrompts`, `logo`, `RefreshMcpServers` RPC). | Zero-config plugin discovery, persistent plugin data dir for UI prefs, fast env-var HTML reload during UI dev. |
| **Display Modes (`fullscreen` / `pip`)** | SEP-1865 | **Not Offered** | `hostContext.displayMode` is `"inline"` only today. | Feature-detect `availableDisplayModes`; design inline widgets to work in `<800px` and route full exploration to `aux_pane` / `global`. |
| **Graceful Teardown (`ui/resource-teardown`)** | SEP-1865 | **Not Sent** | Antigravity never sends `ui/resource-teardown` and aborts in-flight calls on close. | Persist UI preferences eagerly on change; keep hardware state server-side. |
| **Host File Download (`ui/download-file`)** | SEP-1865 | **Not Advertised** | `app.downloadFile()` exists in `@modelcontextprotocol/ext-apps` v1.7.5 (`spec.types.d.ts:76-82`). | Feature-detect `getHostCapabilities()?.downloadFile` to export ELF size CSVs, PPK2 captures, or diagnostic bundles when supported (fallback: write to `.pio-mcp-workspace/exports/` + `toggle-aux-pane`). |
| **View Sampling (`sampling/createMessage`)** | SEP-1865 | **Not Advertised** | `app.createSamplingMessage()` exists in SDK; requires `hostCapabilities.sampling`. | Gate cleanly; use `app.sendMessage()` / `updateModelContext()` in Antigravity. |
| **Server Resources (`list/readServerResource`)** | SEP-1865 | **Not Advertised** | App proxy reads of MCP `resources/*` require `hostCapabilities.serverResources`. | Use `visibility: ["app"]` `tools/call` instead of resource reads for dynamic log/ELF/data fetching. |
| **App-Exposed Tools (`app.registerTool`) & `ontoolinputpartial`** | SEP-1865 | **Not Advertised** | Apps can theoretically expose tools to the host or stream partial arguments. | Not required; standard server tools + `ontoolinput`/`ontoolresult` cover all workflows cleanly. |
| **Permissions (`camera`, `microphone`, `geolocation`, `clipboardWrite`) & `domain`** | SEP-1865 | **Not Advertised** | Standard iframe `allow` policies & stable domain metadata. | Avoid relying on `navigator.clipboard` without fallback (note [`safety-policy-overview.tsx`](../web/src/components/safety-policy-overview.tsx#L426) currently calls `navigator.clipboard.writeText` — provide a fallback copy/selection helper). |

### 4.2 Signature Antigravity Closed-Loop Workflow

The diagram below illustrates how Antigravity's extensions (`inline`, `toggle-aux-pane`, `updateModelContext`, `sendMessage` with `target: "new"`, and agent-updated `aux_pane`) combine into a seamless embedded debugging loop:

```mermaid
sequenceDiagram
  autonumber
  actor User
  participant Chat as Antigravity Chat & Model
  participant Inline as Inline Widget (Crash Analyzer)
  participant AuxFile as Aux Pane (File View)
  participant AuxCockpit as Aux Pane (PIO Cockpit)
  participant MCP as platformio-mcp Server

  User->>Chat: "My ESP32-S3 is Guru Meditation panicking on boot"
  Chat->>MCP: tools/call decode_backtrace(projectDir, env, text)
  MCP-->>Chat: content (concise summary) + structuredContent (frames, ELF SHA-256)
  Chat->>Inline: Render inline Crash Backtrace Analyzer (ui://pio-agent/widgets/backtrace/v1.html)
  User->>Inline: Clicks Frame #2 (src/sensor_bus.cpp:142)
  Inline->>AuxFile: request("com.google.antigravity/toggle-aux-pane", { tabType: "fileView", uri: "file:///.../src/sensor_bus.cpp" })
  User->>Inline: Clicks "Investigate root cause in background"
  Inline->>Chat: sendMessage({ role: "user", content: [...], _meta: { "com.google.antigravity/message": { target: "new" } } })
  Chat-->>Inline: { conversationId: "..." }
  User->>Inline: Clicks "Attach Frame #2 & Registers"
  Inline->>Chat: updateModelContext({ content: [{ type: "text", text: "Selected crash frame..." }] })
  Chat->>MCP: tools/call agent_build_diagnose(...) & open_pio_agent_panel(projectDir)
  MCP-->>AuxCockpit: Re-calling aux_pane tool updates live Cockpit pane automatically
```

---

## 5. Concrete MCP Apps Feature Proposals for `platformio-mcp`

### 5.1 Prioritized Proposal Portfolio (12 Proposals)

| ID | Proposal | Surface(s) | Existing Tools / Core Backed | Key MCP Apps Capabilities | Value | Effort |
| :-: | :--- | :--- | :--- | :--- | :---: | :---: |
| **P1** | **PIO Agent Control Plane Cockpit** | `aux_pane`, `global` | `open_pio_agent_panel`, all dashboard operations | `com.google.antigravity/ui`, `["app"]` delta-sync, host theming, `toggle-aux-pane`, `sendMessage` | **Critical** | Medium |
| **P2** | **Interactive Crash Backtrace & Core Dump Analyzer** | `inline` | `decode_backtrace`, `coredump` (`src/core/analysis/firmware-analysis.ts`) | `structuredContent`, `toggle-aux-pane` source jump, `sendMessage` (`target: "new"`), `updateModelContext` | **Very High** | Low–Medium |
| **P3** | **Firmware Size & Memory Map Explorer** | `inline` | `size_report`, `build_project` (`size-parser.ts`, `platformio-memory.ts`) | `structuredContent`, `["app"]` symbol filter/pagination (`<1 MiB`), `toggle-aux-pane`, `sendMessage` | **Very High** | Low–Medium |
| **P4** | **ESP32 Partition Table Visualizer & Device Diff** | `inline` | `partition_table` (`src/core/esp-partition-report.ts`) | Proportional SVG flash bar, diff badges (`missing_on_device`/`changed`/`extra_on_device`), `sendMessage` | **High** | Low |
| **P5** | **Interactive GPIO Pinout & Safety Audit Map** | `inline` | `agent_safe_pin_audit`, `agent_generate_board_report` (`src/boards/esp32-profile.ts`) | Pin matrix (`dangerousPins`, `flashSpiPins`, `inputOnlyPins`, `saferAlternatives`), `toggle-aux-pane`, `sendMessage` | **High** | Low–Medium |
| **P6** | **Power Profile Waveform & Battery Simulator** | `inline` | `power_profile` (`src/core/power/power-analysis.ts`) | Client-side interactive sliders (`sleepThresholdMa`, mAh) over `buckets`, provenance badge, `updateModelContext` | **High** | Low–Medium |
| **P7** | **Runtime Heap, Fragmentation & Stack Watch** | `inline` | `memory_watch` (`src/core/memory-report.ts`) | Heap/largest-block SVG sparkline, RTOS task stack danger bars, `updateModelContext` | **High** | Low |
| **P8** | **Live Serial Monitor & Session Workbench** | `aux_pane` | `serial_session_*`, `start_monitor`, `monitor_capture`, `port_diagnose` | `SerialSessionBuffer` cursor streaming, regex highlight, line-selection → `updateModelContext` & "Decode Crash" chaining | **Very High** | Medium |
| **P9** | **Build, Flash & HIL Verification Pipeline Card** | `inline` | `agent_build_diagnose`, `agent_flash_monitor_verify`, `flash_verification`, `run_tests`, `upload_ota` | Multi-stage progress card, build-cache hit badge, assertion match checklist, `safeToAutoRetry` button, `toggle-aux-pane` | **High** | Medium |
| **P10** | **Hardware Device & Port Diagnostics Matrix** | `inline`, `aux_pane` | `list_devices`, `port_diagnose`, `agent_resolve_target` | Device cards, USB VID/PID & claim PID status, macOS drift hints, "Bind target to chat" (`updateModelContext`) | **Medium–High** | Low |
| **P11** | **Board, Library & Dependency Picker Wizard** | `inline`, `aux_pane` | `init_project`, `list_boards`, `search_libraries`, `deps_check`, `pkg_outdated` | Searchable 1000+ board picker (fulfills `TODO(Option B)` in `server.ts:1277`), outdated pkg diff, `updateModelContext` | **Medium–High** | Medium |
| **P12** | **Interactive GDB Hardware Debugger Side Pane** | `aux_pane` | `debug_start`, `debug_cmd`, `debug_list`, `debug_stop` | Registers/backtrace/breakpoint inspector, step/halt/continue via `callServerTool`, source jump via `toggle-aux-pane` | **Medium** | High |

---

### 5.2 Detailed Proposal Specifications

#### P1. PIO Agent Control Plane Cockpit (`aux_pane` + `global`)
- **Replaces/Upgrades**: Standalone web portal + prototype `open_pio_agent_panel`.
- **Capabilities Used**: `com.google.antigravity/ui` (`aux_pane` + `global`), `["app"]` delta-sync (`pio_ui_poll_delta`), host theme mapping, `toggle-aux-pane`, `updateModelContext`, `sendMessage`.
- **Key Enhancements Beyond Current Portal**:
  - **Agent-driven live view**: Whenever the agent executes `open_pio_agent_panel({ projectDir })` in a conversation, Antigravity updates the already-open `aux_pane` tab to that project automatically.
  - **Source jump from logs/diagnostics**: Clicking a compiler error or raw log path opens the file directly in Antigravity's side pane via `toggle-aux-pane` instead of only copying a path string to clipboard.
  - **One-click "Ask Agent About Failure"**: Failed tasks in `CommandFeed` show an *"Analyze failure in chat"* button (`updateModelContext` with diagnostic summary + `sendMessage` if in `aux_pane`; hidden automatically in `global`).

#### P2. Interactive Crash Backtrace & Core Dump Analyzer (`inline`)
- **Tools**: `decode_backtrace`, `coredump` (backed by [`src/core/analysis/firmware-analysis.ts`](../src/core/analysis/firmware-analysis.ts) and [`src/tools/coredump.ts`](../src/tools/coredump.ts)).
- **UI**: Displays crash reason/PC/EXCVADDR, ELF identity badge (`matched_expected_elf` / SHA-256), RTOS task selector (for core dumps), and a clean resolved/unresolved call-stack timeline expanding `inlined` frames.
- **MCP Apps Superpowers**:
  - Click any resolved frame (`file` + `line`) → calls `com.google.antigravity/toggle-aux-pane` to open the C/C++ source file immediately in Antigravity's side pane.
  - Click *"Investigate in Background"* → calls `app.sendMessage` with `_meta: { "com.google.antigravity/message": { target: "new" } }` containing the decoded stack + ELF SHA-256 so a background agent inspects the faulting module while the user keeps working.
  - Click *"Attach Frame to Chat"* → calls `app.updateModelContext` with the frame & disassembly snippet.

#### P3. Firmware Size & Memory Map Explorer (`inline`)
- **Tools**: `size_report` (and optionally `build_project` memory summary), backed by `reportFirmwareSize` ([`src/core/analysis/firmware-analysis.ts`](../src/core/analysis/firmware-analysis.ts#L156)) and `size-parser.ts`.
- **UI**: Flash/RAM capacity bars (distinguishing measured section bytes vs. estimated totals), `.text` / `.rodata` / `.data` / `.bss` breakdown, top-25 largest symbols treemap/table, and live regex filter box.
- **MCP Apps Superpowers**:
  - Stays well under the **1 MiB trajectory cap** by rendering the top-25 symbols from `structuredContent` initially, then paging/filtering the full ELF symbol table on demand via a lightweight `["app"]` tool (`pio_ui_query_size_symbols`).
  - Click a bloated symbol → `toggle-aux-pane` opens its defining `.cpp`/`.h` file.
  - Click *"Ask Agent to Reduce Symbol Size"* → `sendMessage` prompts the model with exact symbol size, section (`.rodata` vs `.bss`), and file path.

#### P4. ESP32 Partition Table Visualizer & Device Diff (`inline`)
- **Tools**: `partition_table`, backed by [`src/core/esp-partition-report.ts`](../src/core/esp-partition-report.ts).
- **UI**: Proportional horizontal flash-map bar showing `app` (`factory`, `ota_0`, `ota_1`, `test`) and `data` (`nvs`, `coredump`, `spiffs`, `littlefs`, `fat`, `phy`) partitions with hex boundaries (`offset_hex`–`end_hex`), `encrypted` / `readonly` flags, and unused-flash gaps.
- **Device Diff Mode**: When comparing project CSV vs. live flash (`compareEspPartitions`), renders side-by-side `missing_on_device`, `changed`, and `extra_on_device` highlights plus `PartitionIssue` severity cards with `fix` guidance and *"Apply Recommended Partition Layout"* (`sendMessage`).

#### P5. Interactive GPIO Pinout & Safety Audit Map (`inline`)
- **Tools**: `agent_safe_pin_audit`, `agent_generate_board_report`, backed by [`src/boards/esp32-profile.ts`](../src/boards/esp32-profile.ts) and [`src/tools/agent.ts`](../src/tools/agent.ts).
- **UI**: Visual GPIO grid color-coded against the board profile:
  - **Flash SPI pins** (`[6, 7, 8, 9, 10, 11]` — fatal crash risk)
  - **Strapping / boot-sensitive pins** (`[0, 2, 4, 5, 12, 15]` — boot/flash mode hazards)
  - **Input-only pins** (`[34, 35, 36, 37, 38, 39]` — cannot drive outputs/PWM)
  - **Recommended safer alternatives** (`[25, 26, 27]` highlighted green)
- **MCP Apps Superpowers**: Click any flagged GPIO usage (`src/main.cpp:28`) to jump via `toggle-aux-pane`, or click *"Reassign to Safe Pin GPIO 25"* → `sendMessage` asks the agent to update the firmware and rebuild.

#### P6. Power Profile Waveform & Battery Life Simulator (`inline`)
- **Tools**: `power_profile` (PPK2 meter & serial power capture), backed by `analyzePowerObservations` ([`src/core/power/power-analysis.ts`](../src/core/power/power-analysis.ts)).
- **UI**: Interactive SVG time-series current plot from `buckets` alongside `average_ma`, `min_ma`, `max_ma`, `p95_ma`, `duration_s`, and a clear provenance badge (`external_meter` PPK2 vs. `firmware_estimate` vs. `unspecified_serial`).
- **Interactive Client-Side Simulator**: Sliders for **battery capacity (mAh)**, **target duty cycle**, and **sleep threshold (mA)** recompute projected battery life client-side with zero extra server RPCs; an *"Attach Power Summary"* button calls `updateModelContext`.

#### P7. Runtime Heap, Fragmentation & RTOS Stack Watch (`inline`)
- **Tools**: `memory_watch`, backed by `analyzeMemoryTelemetry` ([`src/core/memory-report.ts`](../src/core/memory-report.ts)).
- **UI**: Dual sparklines for `free_heap` and `largest_free_block`, calculated fragmentation ratio gauge, and sorted FreeRTOS per-task `stackFreeBytes` progress bars highlighting tasks below `stackWarnBytes` (default `512` bytes) or reporting `unknownUnitSamples`.
- **Action**: Click *"Flag Low-Stack Task"* → `updateModelContext` attaches the exact task name, `stackFreeBytes`, and minimum observed margin so the agent can raise `uxTaskCreate` stack depth.

#### P8. Live Serial Monitor & Session Workbench (`aux_pane`)
- **Tools**: `serial_session_start`, `serial_session_read`, `serial_session_write`, `serial_session_stop`, `serial_session_list`, `start_monitor`, `monitor_capture`, `port_diagnose`.
- **UI**: Dedicated side-pane terminal workbench backed by [`SerialSessionBuffer`](../src/core/serial/session-buffer.ts):
  - Baud rate, port state (`open` / `stopped` / `disconnected` / `error`), dropped-line & redaction indicators.
  - Regex filter/highlight (`ERROR|Guru Meditation|panic|Backtrace`), timestamp toggle, and explicit tx command input (`serial_session_write`, gated by policy/approval).
  - **Highlight & Attach**: Select 1–50 log lines → *"Attach Logs to Chat"* (`updateModelContext`) or *"Decode Backtrace"* (calls `decode_backtrace` directly if ELF is built, or sends text to chat).

#### P9. Build, Flash & HIL Verification Pipeline Card (`inline`)
- **Tools**: `agent_build_diagnose`, `agent_flash_monitor_verify`, `flash_verification`, `run_tests`, `upload_ota`.
- **UI**: Compact 4-stage pipeline stepper (`Resolve Target` → `Build / Cache` → `Flash / OTA` → `Monitor & Assert`) displaying:
  - Build cache hit/miss badge ([`build-cache.ts`](../src/utils/build-cache.ts)), policy decision badge, OTA host/port details, runtime regex assertion checklist (`expect` matched / `failOn` absent), and unit test pass/fail breakdown.
  - Clickable compiler error locations (`toggle-aux-pane`) and a conditional *"Retry Safely"* button (`callServerTool`) only when `diagnostic.safeToAutoRetry === true`.

#### P10. Hardware Device & Port Diagnostics Matrix (`inline` + `aux_pane`)
- **Tools**: `list_devices`, `port_diagnose`, `agent_resolve_target`.
- **UI**: Live cards showing serial port path, USB VID/PID, detected board confidence, active lock/claim PID, and macOS `/dev/cu.*` vs. `/dev/tty.*` or ESP32-S3 CDC re-enumeration diagnostics.
- **Action**: *"Bind Target to Chat"* calls `updateModelContext` with the resolved `projectDir`, `environment`, and `port` so the user never has to copy-paste `/dev/cu.usbmodem...` paths into prompts.

#### P11. Board, Library & Dependency Picker Wizard (`inline` + `aux_pane`)
- **Tools**: `init_project`, `list_boards`, `search_libraries`, `deps_check`, `pkg_outdated`.
- **UI**: Fulfils the `TODO(Option B): UI Board Selector flow` noted at [`src/api/server.ts`](../src/api/server.ts#L1277-L1280) — searchable table over PlatformIO's 1000+ boards (filterable by MCU, platform, framework, connectivity) + dependency tree & outdated package badge viewer (`pkg_outdated`).
- **Action**: Selecting a board/framework or library set calls `updateModelContext` or `sendMessage` to scaffold `platformio.ini` cleanly with the agent.

#### P12. Interactive GDB Hardware Debugger Side Pane (`aux_pane`)
- **Tools**: `debug_start`, `debug_cmd`, `debug_list`, `debug_stop` (currently gated in critical/compatibility policy modes).
- **UI**: Side-pane debugger console showing active probe sessions, GDB command history, parsed register/variable watch table, stack frames, and Step / Continue / Halt buttons (all mapped to `debug_cmd` via `callServerTool` when policy permits).
- **Action**: Clicking a stack frame or breakpoint line jumps straight to the file in Antigravity via `toggle-aux-pane`.

---

## 6. Technical Implementation Blueprint

### 6.1 Proposed `visibility: ["app"]` Server Tools

All new app-only tools must be declared in [`MCP_ACTIONS`](../src/core/action-catalog.ts) and registered in [`createToolRegistry`](../src/mcp/tool-registry.ts) with `_meta: { ui: { visibility: ["app"] } }`:

| App-Only Tool Name | Policy Action / Risk | Purpose | Max Payload Target |
| :--- | :--- | :--- | :--- |
| `pio_ui_snapshot` | `query_logs` / `low` (readOnly) | Replaces 7 startup calls in `mcp-dashboard-transport.ts`: returns `{ workspaces, activeProjectDir, devices, commands, spoolers, lockState, projectConfig, systemInfo, prefs, revision }`. | `<256 KB` |
| `pio_ui_poll_delta` | `query_logs` / `low` (readOnly) | Single coalesced poll using `sinceRevision`, `logByteOffset`, and `serialCursors`; returns `{ unchanged: true }` or only changed slices. | `<128 KB` |
| `pio_ui_safety_overview` | `get_policy_status` / `low` (readOnly) | Mirrors `/api/safety/overview`: policy status, pending approvals, automation states, active monitor leases, device locks, diagnostics, audit events, raw log links. | `<256 KB` |
| `pio_ui_read_log_chunk` | `query_logs` / `low` (readOnly) | Paginated, secret-redacted chunk reader for full historical task logs (`offset`, `limitBytes <= 262144`) — never hits 1 MiB cap. | `<=260 KB` |
| `pio_ui_manage_workspaces` | `get_project_config` / `low` | Lists/registers valid PlatformIO workspaces (`isValidProject` check) without touching `folder-picker.ts`. | `<32 KB` |
| `pio_ui_clear_automation` | `cancel_task` / `medium` | Clears stale monitor cursor via `clearAutomationMonitorState` while preserving hardware-write budget. | `<8 KB` |
| `pio_ui_save_prefs` | `query_logs` / `low` | Persists lightweight UI prefs (`activeWorkspace`, `autoTrack`, `sourceFilter`, `openTabs`) under `SERVER_DATA_DIR` / `${PLUGIN_DATA}` because iframe origins are ephemeral. | `<4 KB` |
| `pio_ui_query_size_symbols` | `get_project_config` / `low` (readOnly) | Server-side search/pagination over cached ELF symbol tables for P3 Size Explorer without exceeding 1 MiB tool results. | `<128 KB` |

### 6.2 Dual-Stack UI Bundle Strategy

```text
web/
├── src/
│   ├── app.tsx                      # Standalone Browser Cockpit (BrowserDashboardTransport)
│   ├── cockpit-mcp-app.tsx          # Antigravity aux_pane/global + Codex Cockpit (McpAppDashboardTransport)
│   ├── lib/
│   │   ├── dashboard-transport.ts   # Shared transport interface
│   │   ├── browser-transport.ts     # REST + Socket.IO implementation
│   │   └── mcp-app-transport.ts     # @modelcontextprotocol/ext-apps implementation (<=4 in-flight queue)
│   ├── components/                  # 10 shared Cockpit React/AntD components (zero fetch/io imports)
│   └── widgets/                     # Lightweight (<150 KB each) inline MCP Apps (no Ant Design)
│       ├── backtrace-widget.tsx     # P2: Crash Backtrace & Core Dump Analyzer
│       ├── size-widget.tsx          # P3: Firmware Size & Memory Explorer
│       ├── partition-widget.tsx     # P4: ESP32 Partition Map & Diff
│       ├── pin-audit-widget.tsx     # P5: GPIO Pinout & Safety Map
│       ├── power-widget.tsx         # P6: Power Waveform & Battery Simulator
│       ├── memory-widget.tsx        # P7: Heap, Fragmentation & Stack Watch
│       └── pipeline-widget.tsx      # P9: Build/Flash/HIL Pipeline Card
```

### 6.3 Required Fixes to Server, Build Pipeline & Plugin Packaging

1. **Fix [`src/ui/plugin-panel.ts`](../src/ui/plugin-panel.ts)**:
   - Reuse `resolveDashboardWebRoot()` from [`src/api/server.ts`](../src/api/server.ts#L108-L116) (fixing the `..` vs `../..` depth bug when running from `build/ui/plugin-panel.js`).
   - Add an env var override (`PIO_MCP_APP_HTML_DIR`) so UI edits can be tested live in Antigravity without rebuilding the server binary.
   - Serve pre-built self-contained HTML files for each `ui://pio-agent/...` URI (`text/html;profile=mcp-app`), verifying each is non-empty and `< 10 MiB`.
2. **Unify Build Scripts**:
   - Update `web/vite.config.ts` (or add a post-build `esbuild` single-file HTML step inside `npm run build:ui`) so **both** `build/index.js` (`web/dist/`) and the Codex runtime (`plugins/platformio-mcp/runtime/web/`) ship all compiled MCP App HTML files automatically.
   - Update [`scripts/build-codex-plugin.mjs`](../scripts/build-codex-plugin.mjs) and [`scripts/validate-codex-plugin.mjs`](../scripts/validate-codex-plugin.mjs) to include all new `ui://` HTML artifacts in `inventory.json` and check `< 10 MiB` size bounds.
3. **Register Dual-Host Tool Metadata in [`src/index.ts`](../src/index.ts#L1176-L1196)**:
   - Update `open_pio_agent_panel` `_meta` to support both Antigravity and Codex simultaneously:
     ```ts
     _meta: {
       ui: { resourceUri: PIO_AGENT_PANEL_V2_URI },
       "com.google.antigravity/ui": {
         entrypoints: [
           { type: "aux_pane", title: "PIO Agent" },
           { type: "global", title: "PIO Agent" },
         ],
       },
       "openai/ui": { entrypoints: [{ type: "thread" }] },
     }
     ```
   - Ensure `open_pio_agent_panel` accepts `{}` (all args optional) and populates `structuredContent` with an initial snapshot (or resolved `lastKnownWorkspace`) so `aux_pane` and `global` launch directly into a populated view.
4. **Harden XSS Surface**:
   - Replace `dangerouslySetInnerHTML={{ __html: log.logLine || '' }}` in [`web/src/components/ide-workspace.tsx`](../web/src/components/ide-workspace.tsx#L231) with React text nodes / safe structured ANSI-to-span parsing before bundling into MCP Apps.
5. **Update Antigravity Plugin Config & Skill**:
   - Update `~/.gemini/config/plugins/platformio-mcp/plugin.json` (`displayName`, `logo`, `suggestedPrompts`) and `mcp_config.json` (`${PLUGIN_ROOT}` / `${PLUGIN_DATA}` rather than hardcoded `/Users/mcneillm/...` checkout paths when packaged).
   - Update [`plugins/platformio-mcp/skills/platformio-dashboard/SKILL.md`](../plugins/platformio-mcp/skills/platformio-dashboard/SKILL.md) to prefer `open_pio_agent_panel` when the host supports MCP Apps (`aux_pane` / `global`), falling back to `get_dashboard_url` for non-UI hosts and `--operator` approval enrollment.
6. **Testing Strategy**:
   - Extend [`tests/plugin-ui-resource.test.ts`](../tests/plugin-ui-resource.test.ts) to test **both** `build/index.js` and `plugins/platformio-mcp/scripts/launch-platformio-mcp.mjs`: verify every `ui://` resource loads without `PIO_MCP_WEB_DIST`, has MIME `text/html;profile=mcp-app`, is `<10 MiB`, and declares `com.google.antigravity/ui` + `["app"]` visibilities properly.
   - Add Vitest unit tests for `McpAppDashboardTransport`: enforce `<=4` concurrent `callServerTool` guard, polling backoff + visibility pause, `global` capability hiding (`message` / `updateModelContext` / `toggle-aux-pane`), and graceful `-32601` handling on non-Antigravity hosts.

---

## 7. Phased Roadmap, Risk Register & Open Decisions

### 7.1 Phased Implementation Roadmap

- **Phase 0 — Quick-Win Repair & Antigravity Enablement (1–2 days)**
  - Fix [`src/ui/plugin-panel.ts`](../src/ui/plugin-panel.ts#L23) path resolution and build `pio-agent-panel` during `npm run build:ui`.
  - Add `com.google.antigravity/ui` (`aux_pane` + `global`) to `open_pio_agent_panel`.
  - Add `applyDocumentTheme` / `applyHostStyleVariables` / `onhostcontextchanged`, default workspace auto-detection for `{}` launches, and `pio_ui_snapshot` (collapsing 7 startup calls into 1).
- **Phase 1 — Full Standalone Portal Parity in MCP App Cockpit (1–2 weeks)**
  - Introduce `DashboardTransport` DI across [`web/src/`](../web/src/) and fix `ide-workspace.tsx:231` (`dangerouslySetInnerHTML`).
  - Implement `pio_ui_poll_delta`, `pio_ui_safety_overview`, `pio_ui_read_log_chunk`, `pio_ui_manage_workspaces`, `pio_ui_clear_automation`, `pio_ui_save_prefs`.
  - Add `<720px` responsive layout for Antigravity `aux_pane`, swap the `1.8 MB` PNG for `<100 KB` SVG/PNG, and wire `toggle-aux-pane`, `updateModelContext`, and `sendMessage` (gated on capabilities).
- **Phase 2 — High-ROI Inline Tool Widgets (1–2 weeks)**
  - Ship lightweight `<150 KB` inline widgets for **P2** (`decode_backtrace` / `coredump`), **P3** (`size_report`), **P4** (`partition_table`), **P5** (`agent_safe_pin_audit`), **P6** (`power_profile`), and **P7** (`memory_watch`).
- **Phase 3 — Advanced Hardware Instruments (Ongoing)**
  - Build **P8** (Live Serial Monitor Workbench in `aux_pane`), **P9** (Build/Flash/HIL Pipeline card), **P10** (Device Matrix), **P11** (1000+ Board/Library Picker Wizard), and **P12** (GDB Hardware Debugger `aux_pane`).

### 7.2 Risk Register

| Risk | Likelihood | Impact | Concrete Mitigation |
| :--- | :---: | :---: | :--- |
| **Bypassing operator approval security via stdio MCP** | Medium | **Critical** | Keep `requireApprovalAuthority` strict by default (Option A); only allow in-app approval under an explicit non-default `allowMcpAppApprovals` policy opt-in for `dev` profile (Option B). |
| **Breaching Antigravity's 4-in-flight `callServerTool` cap** | High *(already occurs in prototype)* | High | Route all UI RPCs through a central concurrency limiter (`maxConcurrent = 3` for background + 1 reserved slot for user actions) and coalesce refreshes into `pio_ui_poll_delta`. |
| **Inline chat sluggishness from Ant Design bundle weight** | High | Medium | Dual-stack architecture: reserve Ant Design (`~1.4 MiB`) strictly for `aux_pane` / `global` Cockpit; build inline widgets with lightweight host-styled bundles (`<150 KB`). |
| **Cramped UX in narrow `aux_pane` (360–550px)** | High | Medium | Add responsive `<720px` stacked/tabbed mode to `WorkspaceCockpit`; push deep multi-panel inspection to `global` sidebar view. |
| **State loss from missing `ui/resource-teardown` & ephemeral origin** | Medium | Medium | Keep hardware/process/log state on Node server; persist UI prefs eagerly via `pio_ui_save_prefs`; never store state in `localStorage`/cookies. |
| **Dual-host metadata or packaging drift (Codex vs. Antigravity)** | Medium | Medium | Keep both `com.google.antigravity/ui` and `openai/ui` in one `_meta` block; cover both `build/index.js` and `plugins/platformio-mcp` in [`tests/plugin-ui-resource.test.ts`](../tests/plugin-ui-resource.test.ts). |
| **HTML/XSS injection in build/serial logs** | Low–Medium | High | Eliminate `dangerouslySetInnerHTML` in [`web/src/components/ide-workspace.tsx`](../web/src/components/ide-workspace.tsx#L231) and treat all serial/build text as untrusted data. |

### 7.3 Open Decisions for Alignment

Before starting Phase 0/1 implementation, align on these four architectural choices:

1. **Operator Approval Posture in MCP Apps**: Stay strictly on **Option A** (read-only pending approvals inside the MCP App + copyable `pio-agent approve <id>` / `--operator` browser handoff), or also implement **Option B** (an explicit opt-in `allowMcpAppApprovals` setting restricted to the `dev` profile)?
2. **Long-Term Standalone Portal Lifecycle**: Keep the Express/Socket.IO portal indefinitely as a lazy fallback for CLI/operator/non-UI hosts (recommended), or plan to deprecate non-operator standalone routes once MCP Apps parity lands?
3. **Inline Widget Stack**: Confirm the dual-stack approach (shared Ant Design Cockpit for `aux_pane`/`global` + lightweight `<150 KB` host-styled widgets for `inline`) rather than embedding Ant Design inside every chat turn.
4. **Phase 2 Widget Priority Order**: Confirm which inline widgets deliver the most immediate value first — recommended Tier 1: **P2 Crash Backtrace**, **P3 Size Explorer**, **P4 Partition Visualizer**, and **P5 GPIO Pin Safety Map**.
