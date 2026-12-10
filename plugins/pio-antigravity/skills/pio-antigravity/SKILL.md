---
name: pio-antigravity
description: Use the PIO Antigravity MCP server and 3 interactive MCP Apps (cockpit, serial, 7-view diagnostics) to inspect PlatformIO projects, build/check/test firmware, flash USB/OTA/filesystem images, monitor/write serial streams, audit pins and partition tables, profile memory/power telemetry, and decode crash backtraces or ELF size reports.
---

# PIO Antigravity

`pio-antigravity` runs an Antigravity-native PlatformIO MCP server (`pio-antigravity_pio`) exposing **29 standard tools (`22` model + `7` app-only)**, **2 optional advanced tools** (`PIO_AGY_ENABLE_ADVANCED_TOOLS=true`), and **3 consolidated MCP Apps**.

## Consolidated MCP Apps & Surface Capabilities

- **`ui://pio-agy/cockpit/v1.html`** (`pio_workbench`, `aux_pane` + `global` sidebar): Multi-workspace task stream, build/upload logs, and live device/lock rack (`{}` opens cleanly with zero required arguments). In `global` sidebar mode, it defaults to `All Workspaces` (`__all__`) aggregation and exposes the workspace switcher, `Auto-track`, and **Workbench Defaults** (`Default post-flash boot capture`) in Config; in `aux_pane` Side Pane mode, it stays conversation-fixed to the owning workspace (`unbound` until bound by an agent call) and hides Global-only controls.
- **`ui://pio-agy/serial/v1.html`** (`pio_serial_monitor`, `aux_pane`): Live filtered serial monitor stream with mid-soak `"reconnecting"` status and automatic macOS `/dev/cu.usbmodem*` port-drift tracking, spool tail inspection, line selection, and collapsible TX console (gated strictly on `"open"`).
- **`ui://pio-agy/diagnostics/v1.html`** (`inline`, 7-view router): Renders `pipeline` (`pio_build`, `pio_test`, `pio_flash`), `devices` (`pio_devices`), `backtrace` (`pio_decode_backtrace`), `size` (`pio_size_report`), `partition` (`pio_partition_table`, `pio_partition_compare`), `pin-audit` (`pio_pin_audit`), and `telemetry` (`pio_telemetry_profile`).
- **Surface & Log Fallbacks**: Interactive file/log jumps call `com.google.antigravity/toggle-aux-pane` (`tabType: "fileView"`) to open workspace files or spool logs in the side pane. When `toggle-aux-pane` is unavailable or returns `isError: true` (for example in `global` sidebar views where `message` and `updateModelContext` capabilities are also absent), the cockpit and serial apps fall back automatically to an inline `pio_app_read_log_tail` drawer, diagnostic views surface copyable paths, and message/context buttons are capability-gated.

## Complete Tool Surface (29 Standard + 2 Optional Advanced)

### Discovery & Workbench (6 Model Tools)
- `pio_workbench`: Open or focus `ui://pio-agy/cockpit/v1.html` (`projectDir`, `focus`: `tasks` | `logs` | `devices` | `config`, `taskId`).
- `pio_project_context`: Single-call project inspection returning environments, source inventory, validation status, build-cache readiness, policy status, and optional `platformio.ini` config / system info.
- `pio_devices`: List connected serial devices, resolve target bindings (`projectDir` + `environment`), inspect active spoolers and lock custody, and run port diagnostics (`diagnosePort`); renders `devices` diagnostic view.
- `pio_task_status`: Check a specific `taskId`, filter project task history (`status`, `limit`), or summarize global recent tasks (`{}`).
- `pio_boards`: Search PlatformIO boards by `query`, `boardId`, `platform`, `framework`, or `mcu`.
- `pio_libraries`: Inspect installed libraries (`installed`), search registry (`search`), verify project dependencies (`deps_check`), or check updates (`outdated`).

### Build, Init, Packages, Check & Test (7 Model Tools)
- `pio_project_init`: Initialize a PlatformIO project in `projectDir` for a target `board` (`framework`, `platform`, `platformOptions`).
- `pio_build`: Compile firmware with structured compiler error diagnostics (`verbose`, `background`, `jobs`, `forceExecution`); renders inline `pipeline` view.
- `pio_clean`: Clean PlatformIO build artifacts (`full: true` option) and invalidate the content-hash build cache.
- `pio_check`: Run static analysis (`severity`: `low` | `medium` | `high`, `pattern`, `tool`, `skipPackages`, `jsonOutput`, `background`).
- `pio_test`: Execute PlatformIO Unity/native tests (`filter`, `ignore`, `compileOnly`, `withoutBuilding`, `withoutUploading`, `port`, `background`); renders inline `pipeline` view.
- `pio_manage_packages`: Install, update, or uninstall project library dependencies (`action`: `install` | `update` | `uninstall`).
- `pio_task_control`: Cancel a running background task (`cancel_task`), release a stale hardware lock (`release_lock`), or reset tracked server processes (`reset_server`).

### Flashing & Serial Monitor (3 Model Tools)
- `pio_flash`: Unified flash tool rendering inline `pipeline` diagnostics for:
  - USB firmware (`target: "firmware"`, with ESP32 `fastDirect`, `noBuild`, `appOnly`, `beforeReset`, and `bootloopRetryTimeoutMs`)
  - Filesystem images (`target: "filesystem"`)
  - Network OTA (`target: "ota"`, `host`, `otaPort`, `auth`)
  - Automatic pre-upload session release: before USB `firmware`, `filesystem`, and `verify` uploads, `pio_flash` automatically stops open or `"reconnecting"` `AgySerialService` sessions on the target project/port so device leases and OS port locks release cleanly before upload tools run.
  - Unified `AgySerialService` post-flash boot capture: foreground USB uploads automatically attach `AgySerialService` in-process for `bootCaptureSeconds` (defaults to Global Workbench preference, `PIO_AGY_BOOT_CAPTURE_SECONDS`, or `5s`; `0` or `startMonitorAfter: false` skips capture; `startMonitorAfter: true` keeps the session open with `autoReconnect: true` for long-lived soak monitoring) and write redacted boot output to `.pio-mcp-workspace/logs/serial/<sessionId>.log` while keeping `.pio-mcp-workspace/logs/upload/` logs clean.
  - Post-flash serial verification (`verify: { expect, failOn, timeoutSeconds, stabilityWindowSeconds, autoBuild }`), surfacing `monitorSnippet` and `rawMonitorLogPath`.
- `pio_serial_monitor`: Manage unified single-owner serial sessions (`action`: `status` | `start` | `stop` | `read` | `capture` | `health`, optional `autoReconnect`) bound to `ui://pio-agy/serial/v1.html` (`aux_pane`). `start` defaults `autoReconnect` to `true`, keeping a stable `sessionId`, monotonic line cursor, and single `.pio-mcp-workspace/logs/serial/<sessionId>.log` spool file across mid-soak ESP32-S3/C3 USB-CDC resets and macOS `/dev/cu.usbmodem*` suffix drift (transitioning through `state: "reconnecting"` with `reconnectCount`, matching unique USB `VID:PID + SER` descriptors, yielding during active upload locks, and re-opening with non-resetting DTR/RTS discipline).
- `pio_serial_write`: Write text/commands to an `"open"` `sessionId` (`appendNewline` option; marked `destructiveHint: true` for confirmation gating; disabled while `"reconnecting"`).

### Inline Firmware Diagnostics (`ui://pio-agy/diagnostics/v1.html` — 6 Dedicated Model Tools)
- `pio_decode_backtrace` (`backtrace` view): Decode crash backtraces (`text`) or offline coredump files (`coredumpPath`) against the environment ELF (`expectedElfSha256` verification supported).
- `pio_size_report` (`size` view): Inspect ELF section totals (`.text`, `.rodata`, `.data`, `.bss`), top symbols, and source-file flash/RAM footprint.
- `pio_partition_table` (`partition` view): Strictly offline ESP32 partition CSV/binary/offset inspection (`tablePath`, `format`, `tableOffset`, `sdkconfigPath`, `flashSize`, `firmwarePath`, `observedTablePath`).
- `pio_partition_compare` (`partition` view): Read live partition table bytes from attached hardware over `port` and diff against the project's expected layout.
- `pio_pin_audit` (`pin-audit` view): Audit MCU GPIO pin assignments, strapping/boot-sensitive pins, ADC/flash conflicts, and optional board capability report (`includeBoardReport`).
- `pio_telemetry_profile` (`telemetry` view): Profile `mode: "memory"` (heap/stack lines, active session, or one-shot serial capture) or `mode: "power"` (`source: "ppk2"` strictly passive `ampere` mode or `"serial"` current/power telemetry).

### Optional Advanced Tools (`PIO_AGY_ENABLE_ADVANCED_TOOLS=true`)
Disabled by default; set `PIO_AGY_ENABLE_ADVANCED_TOOLS=true` in the server environment to expose:
- `pio_debug`: Supervised JTAG/SWD GDB hardware debugging sessions (`action`: `start` | `cmd` | `list` | `stop`, `load`, `processOnly`).
- `pio_run_target`: Execute named PlatformIO/SCons targets (`buildprog`, `buildfs`, `size`, `erase`, `upload`, or custom targets) with effect classification.

### App-Only UI Plumbing (`_meta.ui.visibility: ["app"]` — 7 App Tools)
Hidden from the model and invoked exclusively by MCP Apps via `app.callServerTool()`:
- `pio_app_snapshot`: Single-flight workbench hydration.
- `pio_app_poll_delta`: Coalesced revision-based task/log/serial/device delta sync.
- `pio_app_read_log_tail`: Bounded (`<= 128 KiB`), secret-redacted task/spool log tail reader.
- `pio_app_save_prefs`: Atomic UI preference persistence in `--plugin-data/ui-prefs.json` (including `defaultBootCaptureSeconds`).
- `pio_app_query_size_symbols`: Paginated/filtered ELF symbol query for `SizeView`.
- `pio_app_manage_workspaces`: List, add, or remove registered PlatformIO workspaces.
- `pio_app_serial_poll`: Read-only `AgySerialService` status and incremental serial log reader (`action`: `status` | `read`) that polls without mutating command history or activity revision.

## Standard Workflows

1. **Inspect -> Build -> Flash -> Verify**:
   `pio_project_context` -> `pio_devices` -> `pio_build` -> `pio_flash` (include `verify` for serial boot-marker assertions).
2. **Live Serial Monitoring & Crash Triage**:
   `pio_serial_monitor` (`action: "start"` / `"read"` / `"capture"`) -> `pio_serial_write` (when device command TX is needed) -> `pio_decode_backtrace` (`text` or `coredumpPath`).
3. **Offline vs. Live Partition Comparison**:
   `pio_partition_table` to validate partition layout offline against firmware/sdkconfig -> `pio_partition_compare` to diff live flash partition table contents on hardware.
4. **GPIO Pin Safety Audit**:
   `pio_pin_audit` with `projectDir` (and optional `environment`, `boardId`, `includeBoardReport`) before wiring or flashing peripheral firmware.
5. **Power & Memory Telemetry**:
   `pio_telemetry_profile` with `mode: "power"` (`source: "ppk2"` passive `ampere` or `"serial"`) or `mode: "memory"` (`lines`, `sessionId`, or one-shot `port` capture).
6. **Quality, Footprint & Packages**:
   `pio_check` (static analysis), `pio_test` (unit/on-target tests), `pio_size_report` (ELF flash/RAM footprint), `pio_libraries` + `pio_manage_packages` (library discovery and installation).
