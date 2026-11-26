# src/tools

## Invariants & contracts

### [docseed-008c03ab] **Core Backing**: `cleanProject()` ([`src/tools/build.ts`](../src/tools/build.ts)).
`invariant · kind: semantic · anchors: src/tools/build.ts · source_doc: docs/pio-antigravity-design-spec.md · evidence: doc:docs/pio-antigravity-design-spec.md`

### [docseed-07f146df] **Core Backing**: `getProjectContext()` ([`src/tools/projects.ts`](../src/tools/projects.ts)), `agentValidateProject()` ([`src/tools/agent.ts`](../src/tools/agent.ts)), `getProjectConfig()`, `getSystemInfo()`, `getPolicyStatus()` ([`src/core/policy/status.ts`](../src/core/policy/status.ts)).
`invariant · kind: semantic · anchors: src/tools/projects.ts, src/tools/agent.ts, src/core/policy/status.ts · source_doc: docs/pio-antigravity-design-spec.md · evidence: doc:docs/pio-antigravity-design-spec.md`

### [docseed-0d2eca30] **`src/tools/devices.ts`** - MCP tool: `list_devices`.
`invariant · kind: semantic · anchors: src/tools/devices.ts · source_doc: docs/PIOMCPDesignSpecification.md · evidence: doc:docs/PIOMCPDesignSpecification.md`

### [docseed-1a1ab070] **Core Backing**: `decodeBacktrace()` ([`src/tools/analysis.ts`](../src/tools/analysis.ts)) for crash text; offline core dumps via `executeCoredump()` ([`src/tools/coredump.ts`](../src/tools/coredump.ts)) with ELF resolution via `.pio/build/<env>/firmware.elf` → `findFirmwareArtifact()` → `collectBuildMetadata()` (`PR-01` Option-2 bypass allows `executeCoredump` with zero `POLICY_DENIED`).
`invariant · kind: semantic · anchors: src/tools/analysis.ts, src/tools/coredump.ts · source_doc: docs/pio-antigravity-design-spec.md · evidence: doc:docs/pio-antigravity-design-spec.md`

### [docseed-29f270b6] [MODIFY] [`src/tools/monitor.ts`](../src/tools/monitor.ts)
`contract · kind: semantic · anchors: src/tools/monitor.ts · source_doc: docs/codex-plugin-implementation-plan.md · evidence: doc:docs/codex-plugin-implementation-plan.md`

### [docseed-2a9038e8] **`src/tools/projects.ts`** - MCP tool: `init_project`.
`invariant · kind: semantic · anchors: src/tools/projects.ts · source_doc: docs/PIOMCPDesignSpecification.md · evidence: doc:docs/PIOMCPDesignSpecification.md`

### [docseed-2f3d64e3] **`src/tools/monitor.ts`** - MCP tool: start_monitor
`invariant · kind: semantic · anchors: src/tools/monitor.ts · source_doc: implementation_plan.md · evidence: doc:implementation_plan.md`

### [docseed-2f819be4] **`src/tools/projects.ts`** - MCP tool: init_project
`invariant · kind: semantic · anchors: src/tools/projects.ts · source_doc: implementation_plan.md · evidence: doc:implementation_plan.md`

### [docseed-4aecdd0f] **Core Backing**: `listDevices()` ([`src/tools/devices.ts`](../src/tools/devices.ts)), `resolveTarget()` ([`src/core/target-resolution.ts`](../src/core/target-resolution.ts)), `getSpoolerStates()` ([`src/tools/monitor.ts`](../src/tools/monitor.ts)), `hardwareLockManager.getLockStatus()`, `inspectPortDiagnostics()` ([`src/core/devices/port-diagnostics.ts`](../src/core/devices/port-diagnostics.ts)).
`invariant · kind: semantic · anchors: src/tools/devices.ts, src/core/target-resolution.ts, src/tools/monitor.ts, src/core/devices/port-diagnostics.ts · source_doc: docs/pio-antigravity-design-spec.md · evidence: doc:docs/pio-antigravity-design-spec.md`

### [docseed-4be42d4d] **`src/tools/boards.ts`** - MCP tools: `list_boards`, `get_board_info`.
`invariant · kind: semantic · anchors: src/tools/boards.ts · source_doc: docs/PIOMCPDesignSpecification.md · evidence: doc:docs/PIOMCPDesignSpecification.md`

### [docseed-58118d10] `target === "ota"` → `executeOtaUpload()` ([`src/tools/ota.ts`](../src/tools/ota.ts)).
`invariant · kind: semantic · anchors: src/tools/ota.ts · source_doc: docs/pio-antigravity-design-spec.md · evidence: doc:docs/pio-antigravity-design-spec.md`

### [docseed-61946b71] `target === "filesystem"` → `hardwareLockManager.withImplicitLock(() => uploadFilesystem(...))` ([`src/tools/upload.ts`](../src/tools/upload.ts)).
`invariant · kind: semantic · anchors: src/tools/upload.ts · source_doc: docs/pio-antigravity-design-spec.md · evidence: doc:docs/pio-antigravity-design-spec.md`

### [docseed-71170dff] **`pio_boards`**: `{ query?, boardId?, platform?, framework?, limit? }` → `searchBoards()`, `listBoards()`, `getBoardInfo()` ([`src/tools/boards.ts`](../src/tools/boards.ts)).
`invariant · kind: semantic · anchors: src/tools/boards.ts · source_doc: docs/pio-antigravity-design-spec.md · evidence: doc:docs/pio-antigravity-design-spec.md`

### [docseed-9f94302f] [MODIFY] [`src/tools/agent.ts`](../src/tools/agent.ts)
`contract · kind: semantic · anchors: src/tools/agent.ts · source_doc: docs/codex-plugin-implementation-plan.md · evidence: doc:docs/codex-plugin-implementation-plan.md`

### [docseed-9fde7147] Both flash paths, `src/tools/upload.ts:86` and `src/tools/upload.ts:233`, call `claimPort()` without ever checking whether the port is already claimed.
`invariant · kind: semantic · anchors: src/tools/upload.ts:86, src/tools/upload.ts:233 · source_doc: docs/cli-first-adapter-design.md · evidence: doc:docs/cli-first-adapter-design.md`

### [docseed-a75f337b] `verify` supplied → `agentFlashMonitorVerify()` ([`src/tools/agent.ts`](../src/tools/agent.ts)).
`invariant · kind: semantic · anchors: src/tools/agent.ts · source_doc: docs/pio-antigravity-design-spec.md · evidence: doc:docs/pio-antigravity-design-spec.md`

### [docseed-b3d062a5] **`src/tools/upload.ts`** - MCP tool: `upload_firmware`.
`invariant · kind: semantic · anchors: src/tools/upload.ts · source_doc: docs/PIOMCPDesignSpecification.md · evidence: doc:docs/PIOMCPDesignSpecification.md`

### [docseed-b44d7f46] **`src/tools/libraries.ts`** - MCP tools: search_libraries, install_library, list_installed_libraries
`invariant · kind: semantic · anchors: src/tools/libraries.ts · source_doc: implementation_plan.md · evidence: doc:implementation_plan.md`

### [docseed-bdd23402] **Core Backing**: `firmwareSizeReport()` ([`src/tools/analysis.ts`](../src/tools/analysis.ts)).
`invariant · kind: semantic · anchors: src/tools/analysis.ts · source_doc: docs/pio-antigravity-design-spec.md · evidence: doc:docs/pio-antigravity-design-spec.md`

### [docseed-c12ac754] **`src/tools/upload.ts`** - MCP tool: upload_firmware
`invariant · kind: semantic · anchors: src/tools/upload.ts · source_doc: implementation_plan.md · evidence: doc:implementation_plan.md`

### [docseed-c83b6cad] **`src/tools/libraries.ts`** - MCP tools: `search_libraries`, `install_library`, `list_installed_libraries`.
`invariant · kind: semantic · anchors: src/tools/libraries.ts · source_doc: docs/PIOMCPDesignSpecification.md · evidence: doc:docs/PIOMCPDesignSpecification.md`

### [docseed-c922d3a5] [MODIFY] [`src/tools/projects.ts`](../src/tools/projects.ts)
`invariant · kind: semantic · anchors: src/tools/projects.ts · source_doc: docs/codex-plugin-implementation-plan.md · evidence: doc:docs/codex-plugin-implementation-plan.md`

### [docseed-d9b2700f] **`src/tools/monitor.ts`** - MCP tool: active `serialport` reading tool (`read_serial`).
`invariant · kind: semantic · anchors: src/tools/monitor.ts · source_doc: docs/PIOMCPDesignSpecification.md · evidence: doc:docs/PIOMCPDesignSpecification.md`

### [docseed-dbc30654] `isPortClaimed()` is consulted in exactly one place, `src/tools/monitor.ts:405`.
`invariant · kind: semantic · anchors: src/tools/monitor.ts:405 · source_doc: docs/cli-first-adapter-design.md · evidence: doc:docs/cli-first-adapter-design.md`

### [docseed-ebba7714] **Core Backing**: Calls `agentBuildDiagnose()` ([`src/tools/agent.ts`](../src/tools/agent.ts)) for standard foreground builds (structured diagnostics, build-cache hit status, RAM/Flash summary); delegates to `buildProject()` ([`src/tools/build.ts`](../src/tools/build.ts)) when `background: true`, `jobs` is set, or `forceExecution: true`.
`invariant · kind: semantic · anchors: src/tools/agent.ts, src/tools/build.ts · source_doc: docs/pio-antigravity-design-spec.md · evidence: doc:docs/pio-antigravity-design-spec.md`

### [docseed-ed9386dd] **`src/tools/build.ts`** - MCP tools: `build_project`, `clean_project`.
`invariant · kind: semantic · anchors: src/tools/build.ts · source_doc: docs/PIOMCPDesignSpecification.md · evidence: doc:docs/PIOMCPDesignSpecification.md`

### [docseed-f596a3ac] **`src/tools/boards.ts`** - MCP tools: list_boards, get_board_info
`invariant · kind: semantic · anchors: src/tools/boards.ts · source_doc: implementation_plan.md · evidence: doc:implementation_plan.md`

### [docseed-f7231fa8] **`src/tools/build.ts`** - MCP tools: build_project, clean_project
`invariant · kind: semantic · anchors: src/tools/build.ts · source_doc: implementation_plan.md · evidence: doc:implementation_plan.md`

### [docseed-fd208a65] **`src/tools/devices.ts`** - MCP tool: list_devices
`invariant · kind: semantic · anchors: src/tools/devices.ts · source_doc: implementation_plan.md · evidence: doc:implementation_plan.md`
