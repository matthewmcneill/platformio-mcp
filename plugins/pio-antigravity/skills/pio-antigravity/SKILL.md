---
name: pio-antigravity
description: Use the curated PIO Antigravity MCP server and interactive MCP Apps workbench to inspect PlatformIO projects, list/diagnose serial hardware, build firmware, flash USB/OTA/filesystem images, and decode crash backtraces or ELF size reports.
---

# PIO Antigravity

`pio-antigravity` provides an Antigravity-native PlatformIO MCP server (`pio-antigravity_pio`) with interactive MCP App surfaces and a focused MVP tool surface.

## Curated MVP Tool Surface (10 Model + 4 App-Only)

### Discovery & Workbench
- `pio_workbench`: Open or update the `ui://pio-agy/cockpit/v1.html` workbench in Antigravity's `aux_pane` or `global` sidebar (`{}` opens with zero required arguments).
- `pio_project_context`: Single-call project inspection returning environments, source inventory, validation status, build-cache readiness, policy status, and optional `platformio.ini` config / system info.
- `pio_devices`: List connected serial devices, resolve target bindings (`projectDir` + `environment`), inspect active spoolers and lock custody, and run port diagnostics (`diagnosePort`).
- `pio_task_status`: Check a specific `taskId`, list project task history, or summarize global recent tasks (`{}`).

### Build, Clean & Task Control
- `pio_build`: Compile firmware with structured compiler error diagnostics (`agentBuildDiagnose`) or delegate `background` / `jobs` / `forceExecution` builds to `buildProject`.
- `pio_clean`: Clean PlatformIO build artifacts (`full: true` option) and invalidate the content-hash build cache.
- `pio_task_control`: Cancel a running background task (`cancel_task`), release a stale hardware lock (`release_lock`), or reset tracked processes (`reset_server`).

### Flashing & Verification
- `pio_flash`: Unified flash tool supporting:
  - USB firmware (`target: "firmware"`, with ESP32 `fastDirect`, `noBuild`, `appOnly`, `beforeReset`, and `bootloopRetryTimeoutMs`)
  - Filesystem images (`target: "filesystem"`)
  - Network OTA (`target: "ota"`, `host`, `otaPort`, `auth`)
  - Post-flash serial verification (`verify: { expect, failOn, timeoutSeconds, stabilityWindowSeconds, autoBuild }`)

### Inline Firmware Diagnostics (`ui://pio-agy/diagnostics/v1.html`)
- `pio_decode_backtrace`: Decode crash backtraces (`text`) or analyze offline coredump files (`coredumpPath`) against the built environment ELF (`expectedElfSha256` verification supported).
- `pio_size_report`: Inspect ELF section totals (`.text`, `.rodata`, `.data`, `.bss`), top symbols, and source-file flash/RAM footprint.

### App-Only UI Plumbing (`_meta.ui.visibility: ["app"]`)
Hidden from the LLM and called directly by MCP Apps via `app.callServerTool()`:
- `pio_app_snapshot`: Single-flight workbench hydration.
- `pio_app_poll_delta`: Coalesced revision-based state/log delta sync.
- `pio_app_read_log_tail`: Bounded (`<= 128 KB`), secret-redacted log tail reader.
- `pio_app_save_prefs`: Atomic UI preference persistence in `--plugin-data/ui-prefs.json`.

## Standard Workflows

1. **Inspect -> Build -> Flash**:
   `pio_project_context` -> `pio_devices` -> `pio_build` -> `pio_flash` (with `verify` when serial boot verification is desired).
2. **Crash Triage**:
   `pio_decode_backtrace` with `projectDir`, `environment`, and `text` (or `coredumpPath`).
3. **Footprint Analysis**:
   `pio_size_report` with `projectDir`, `environment`, and optional `top` / `filter`.
