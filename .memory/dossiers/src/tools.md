# src/tools

## Invariants & contracts

### [docseed-0d2eca30] **`src/tools/devices.ts`** - MCP tool: `list_devices`.
`invariant · kind: semantic · anchors: src/tools/devices.ts · source_doc: docs/PIOMCPDesignSpecification.md · evidence: doc:docs/PIOMCPDesignSpecification.md`

### [docseed-1990a638] **Core Backing**: `executePartitionTable()` ([`src/tools/partition-table.ts`](../src/tools/partition-table.ts#L70)).
`invariant · kind: semantic · anchors: src/tools/partition-table.ts · source_doc: docs/pio-antigravity-design-spec.md · evidence: doc:docs/pio-antigravity-design-spec.md`

### [docseed-269be2e2] **Core Backing**: `firmwareSizeReport()` ([`src/tools/analysis.ts`](../src/tools/analysis.ts#L162)).
`invariant · kind: semantic · anchors: src/tools/analysis.ts · source_doc: docs/pio-antigravity-design-spec.md · evidence: doc:docs/pio-antigravity-design-spec.md`

### [docseed-29f270b6] [MODIFY] [`src/tools/monitor.ts`](../src/tools/monitor.ts)
`contract · kind: semantic · anchors: src/tools/monitor.ts · source_doc: docs/codex-plugin-implementation-plan.md · evidence: doc:docs/codex-plugin-implementation-plan.md`

### [docseed-2a9038e8] **`src/tools/projects.ts`** - MCP tool: `init_project`.
`invariant · kind: semantic · anchors: src/tools/projects.ts · source_doc: docs/PIOMCPDesignSpecification.md · evidence: doc:docs/PIOMCPDesignSpecification.md`

### [docseed-2f3d64e3] **`src/tools/monitor.ts`** - MCP tool: start_monitor
`invariant · kind: semantic · anchors: src/tools/monitor.ts · source_doc: implementation_plan.md · evidence: doc:implementation_plan.md`

### [docseed-2f819be4] **`src/tools/projects.ts`** - MCP tool: init_project
`invariant · kind: semantic · anchors: src/tools/projects.ts · source_doc: implementation_plan.md · evidence: doc:implementation_plan.md`

### [docseed-34f02da6] **Core Backing**: `startMonitor()`, `stopMonitor()`, `getMonitorStatus()`, `captureSerialWindow()`, `queryLogs()` ([`src/tools/monitor.ts`](../src/tools/monitor.ts)), `agentMonitorHealth()` ([`src/tools/agent.ts`](../src/tools/agent.ts#L1080)), and `SerialSessionManager` ([`src/core/serial/session-manager.ts`](../src/core/serial/session-manager.ts)).
`invariant · kind: semantic · anchors: src/tools/monitor.ts, src/tools/agent.ts, src/core/serial/session-manager.ts · source_doc: docs/pio-antigravity-design-spec.md · evidence: doc:docs/pio-antigravity-design-spec.md`

### [docseed-37013376] `target === "ota"` → `executeOtaUpload()` ([`src/tools/ota.ts`](../src/tools/ota.ts#L65)).
`invariant · kind: semantic · anchors: src/tools/ota.ts · source_doc: docs/pio-antigravity-design-spec.md · evidence: doc:docs/pio-antigravity-design-spec.md`

### [docseed-3763ccc3] `fastDirect` or ESP32 direct upload options → `uploadFirmware()` ([`src/tools/upload.ts`](../src/tools/upload.ts#L216)) + [`src/core/esp-direct-upload.ts`](../src/core/esp-direct-upload.ts).
`invariant · kind: semantic · anchors: src/tools/upload.ts, src/core/esp-direct-upload.ts · source_doc: docs/pio-antigravity-design-spec.md · evidence: doc:docs/pio-antigravity-design-spec.md`

### [docseed-3ab1007a] **Core Backing**: `getProjectContext()` ([`src/tools/projects.ts`](../src/tools/projects.ts#L432)), `agentValidateProject()` ([`src/tools/agent.ts`](../src/tools/agent.ts#L204)), `getProjectConfig()`, `getSystemInfo()`, `getPolicyStatus()`.
`invariant · kind: semantic · anchors: src/tools/projects.ts, src/tools/agent.ts · source_doc: docs/pio-antigravity-design-spec.md · evidence: doc:docs/pio-antigravity-design-spec.md`

### [docseed-4be42d4d] **`src/tools/boards.ts`** - MCP tools: `list_boards`, `get_board_info`.
`invariant · kind: semantic · anchors: src/tools/boards.ts · source_doc: docs/PIOMCPDesignSpecification.md · evidence: doc:docs/PIOMCPDesignSpecification.md`

### [docseed-60fd032b] `verify` supplied → `agentFlashMonitorVerify()` ([`src/tools/agent.ts`](../src/tools/agent.ts#L726)) / `executeFlashVerification()` ([`src/tools/flash-verification.ts`](../src/tools/flash-verification.ts#L45)).
`invariant · kind: semantic · anchors: src/tools/agent.ts, src/tools/flash-verification.ts · source_doc: docs/pio-antigravity-design-spec.md · evidence: doc:docs/pio-antigravity-design-spec.md`

### [docseed-84dbc98d] **Core Backing**: `listInstalledLibraries()`, `searchLibraries()` ([`src/tools/libraries.ts`](../src/tools/libraries.ts)), `inspectDependencies()` ([`src/tools/dependency-inspection.ts`](../src/tools/dependency-inspection.ts#L32)), `executePackageAction()` ([`src/tools/packages.ts`](../src/tools/packages.ts#L168)).
`invariant · kind: semantic · anchors: src/tools/libraries.ts, src/tools/dependency-inspection.ts, src/tools/packages.ts · source_doc: docs/pio-antigravity-design-spec.md · evidence: doc:docs/pio-antigravity-design-spec.md`

### [docseed-9caf378c] **Core Backing**: `cleanProject()` ([`src/tools/build.ts`](../src/tools/build.ts#L445)).
`invariant · kind: semantic · anchors: src/tools/build.ts · source_doc: docs/pio-antigravity-design-spec.md · evidence: doc:docs/pio-antigravity-design-spec.md`

### [docseed-9f94302f] [MODIFY] [`src/tools/agent.ts`](../src/tools/agent.ts)
`contract · kind: semantic · anchors: src/tools/agent.ts · source_doc: docs/codex-plugin-implementation-plan.md · evidence: doc:docs/codex-plugin-implementation-plan.md`

### [docseed-9fde7147] Both flash paths, `src/tools/upload.ts:86` and `src/tools/upload.ts:233`, call `claimPort()` without ever checking whether the port is already claimed.
`invariant · kind: semantic · anchors: src/tools/upload.ts:86, src/tools/upload.ts:233 · source_doc: docs/cli-first-adapter-design.md · evidence: doc:docs/cli-first-adapter-design.md`

### [docseed-a51244a5] **Core Backing**: `searchBoards()`, `listBoards()`, `getBoardInfo()` ([`src/tools/boards.ts`](../src/tools/boards.ts)).
`invariant · kind: semantic · anchors: src/tools/boards.ts · source_doc: docs/pio-antigravity-design-spec.md · evidence: doc:docs/pio-antigravity-design-spec.md`

### [docseed-a527b925] **Core Backing**: `listDevices()` ([`src/tools/devices.ts`](../src/tools/devices.ts#L32)), `resolveTarget()` ([`src/core/target-resolution.ts`](../src/core/target-resolution.ts)), `getSpoolerStates()`, `hardwareLockManager.getLockStatus()`, `diagnoseTargetPortFailure()` ([`src/tools/run-target.ts`](../src/tools/run-target.ts#L454)).
`invariant · kind: semantic · anchors: src/tools/devices.ts, src/core/target-resolution.ts, src/tools/run-target.ts · source_doc: docs/pio-antigravity-design-spec.md · evidence: doc:docs/pio-antigravity-design-spec.md`

### [docseed-a6c6d548] **Core Backing**: `agentSafePinAudit()` ([`src/tools/agent.ts`](../src/tools/agent.ts#L531)), `agentGenerateBoardReport()` ([`src/tools/agent.ts`](../src/tools/agent.ts#L1026)), `esp32BoardProfile` ([`src/boards/esp32-profile.ts`](../src/boards/esp32-profile.ts)).
`invariant · kind: semantic · anchors: src/tools/agent.ts, src/boards/esp32-profile.ts · source_doc: docs/pio-antigravity-design-spec.md · evidence: doc:docs/pio-antigravity-design-spec.md`

### [docseed-b3d062a5] **`src/tools/upload.ts`** - MCP tool: `upload_firmware`.
`invariant · kind: semantic · anchors: src/tools/upload.ts · source_doc: docs/PIOMCPDesignSpecification.md · evidence: doc:docs/PIOMCPDesignSpecification.md`

### [docseed-b44d7f46] **`src/tools/libraries.ts`** - MCP tools: search_libraries, install_library, list_installed_libraries
`invariant · kind: semantic · anchors: src/tools/libraries.ts · source_doc: implementation_plan.md · evidence: doc:implementation_plan.md`

### [docseed-bf968f69] **Core Backing**: `checkProject()` ([`src/tools/build.ts`](../src/tools/build.ts#L260)).
`invariant · kind: semantic · anchors: src/tools/build.ts · source_doc: docs/pio-antigravity-design-spec.md · evidence: doc:docs/pio-antigravity-design-spec.md`

### [docseed-c12ac754] **`src/tools/upload.ts`** - MCP tool: upload_firmware
`invariant · kind: semantic · anchors: src/tools/upload.ts · source_doc: implementation_plan.md · evidence: doc:implementation_plan.md`

### [docseed-c83b6cad] **`src/tools/libraries.ts`** - MCP tools: `search_libraries`, `install_library`, `list_installed_libraries`.
`invariant · kind: semantic · anchors: src/tools/libraries.ts · source_doc: docs/PIOMCPDesignSpecification.md · evidence: doc:docs/PIOMCPDesignSpecification.md`

### [docseed-c922d3a5] [MODIFY] [`src/tools/projects.ts`](../src/tools/projects.ts)
`invariant · kind: semantic · anchors: src/tools/projects.ts · source_doc: docs/codex-plugin-implementation-plan.md · evidence: doc:docs/codex-plugin-implementation-plan.md`

### [docseed-d5fb6317] `target === "filesystem"` → `uploadFilesystem()` ([`src/tools/upload.ts`](../src/tools/upload.ts#L53)).
`invariant · kind: semantic · anchors: src/tools/upload.ts · source_doc: docs/pio-antigravity-design-spec.md · evidence: doc:docs/pio-antigravity-design-spec.md`

### [docseed-d9b2700f] **`src/tools/monitor.ts`** - MCP tool: active `serialport` reading tool (`read_serial`).
`invariant · kind: semantic · anchors: src/tools/monitor.ts · source_doc: docs/PIOMCPDesignSpecification.md · evidence: doc:docs/PIOMCPDesignSpecification.md`

### [docseed-dbc30654] `isPortClaimed()` is consulted in exactly one place, `src/tools/monitor.ts:405`.
`invariant · kind: semantic · anchors: src/tools/monitor.ts:405 · source_doc: docs/cli-first-adapter-design.md · evidence: doc:docs/cli-first-adapter-design.md`

### [docseed-e15ac092] **Core Backing**: `installLibrary()`, `updateLibrary()`, `uninstallLibrary()` ([`src/tools/libraries.ts`](../src/tools/libraries.ts)).
`invariant · kind: semantic · anchors: src/tools/libraries.ts · source_doc: docs/pio-antigravity-design-spec.md · evidence: doc:docs/pio-antigravity-design-spec.md`

### [docseed-ed9386dd] **`src/tools/build.ts`** - MCP tools: `build_project`, `clean_project`.
`invariant · kind: semantic · anchors: src/tools/build.ts · source_doc: docs/PIOMCPDesignSpecification.md · evidence: doc:docs/PIOMCPDesignSpecification.md`

### [docseed-f2b495d2] **Core Backing**: `runTests()` ([`src/tools/build.ts`](../src/tools/build.ts#L352)).
`invariant · kind: semantic · anchors: src/tools/build.ts · source_doc: docs/pio-antigravity-design-spec.md · evidence: doc:docs/pio-antigravity-design-spec.md`

### [docseed-f596a3ac] **`src/tools/boards.ts`** - MCP tools: list_boards, get_board_info
`invariant · kind: semantic · anchors: src/tools/boards.ts · source_doc: implementation_plan.md · evidence: doc:implementation_plan.md`

### [docseed-f7231fa8] **`src/tools/build.ts`** - MCP tools: build_project, clean_project
`invariant · kind: semantic · anchors: src/tools/build.ts · source_doc: implementation_plan.md · evidence: doc:implementation_plan.md`

### [docseed-fd208a65] **`src/tools/devices.ts`** - MCP tool: list_devices
`invariant · kind: semantic · anchors: src/tools/devices.ts · source_doc: implementation_plan.md · evidence: doc:implementation_plan.md`

### [docseed-fd8d7aff] **Core Backing**: `decodeBacktrace()` ([`src/tools/analysis.ts`](../src/tools/analysis.ts#L145)); offline core dump files via `executeCoredump()` ([`src/tools/coredump.ts`](../src/tools/coredump.ts#L83)).
`invariant · kind: semantic · anchors: src/tools/analysis.ts, src/tools/coredump.ts · source_doc: docs/pio-antigravity-design-spec.md · evidence: doc:docs/pio-antigravity-design-spec.md`

## Ruled out, failure signatures and gotchas

### [docseed-dba5e494] **Core Backing**: Calls `agentBuildDiagnose()` ([`src/tools/agent.ts`](../src/tools/agent.ts#L330)) by default so the widget receives structured compiler errors (`file`, `line`, `message`), SHA-256 build-cache hit status, and RAM/Flash usage; delegates to `buildProject()` ([`src/tools/build.ts`](../src/tools/build.ts#L65)) when `background: true`.
`failure-signature · kind: procedural · anchors: src/tools/agent.ts, src/tools/build.ts · source_doc: docs/pio-antigravity-design-spec.md · evidence: doc:docs/pio-antigravity-design-spec.md`

## Procedures / Recipes

### [docseed-a652b0fe] **Live Coredump Consideration**: Note that [`executeCoredump()`](../src/tools/coredump.ts) maps live device coredump reads to `run_shell_command` (excluded in `lab_admin`), whereas offline `decode_backtrace` works under `build_project`. In Milestone 2/3, document explicitly if live device coredump capture needs an explicit user policy rule or remains offline-ELF-first.
`recipe · kind: procedural · anchors: src/tools/coredump.ts · source_doc: docs/pio-antigravity-design-spec.md · evidence: doc:docs/pio-antigravity-design-spec.md`
