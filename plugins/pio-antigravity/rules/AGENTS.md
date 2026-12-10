# PIO Antigravity Operating Rules

## Recommended Tool & MCP App Workflows
1. **Orient first (read-only)**: Call `pio_project_context` on `projectDir` (or `pio_workbench({})` to open `ui://pio-agy/cockpit/v1.html`), `pio_devices` (`devices` view) to verify attached adapters/locks, and `pio_boards` / `pio_libraries` for board or dependency lookup.
2. **Initialize, packages, build, lint & test**: Use `pio_project_init` and `pio_manage_packages` for project setup, then `pio_build`, `pio_check`, `pio_test`, and `pio_clean`. `pio_build` and `pio_test` render inline `pipeline` views in `ui://pio-agy/diagnostics/v1.html`.
3. **Flash & verify**: Use `pio_flash` for USB firmware (ESP32 `fastDirect`, `noBuild`, `appOnly`, `beforeReset`, `bootloopRetryTimeoutMs`), `target: "filesystem"`, `target: "ota"`, or `verify` boot assertions (inline `pipeline`). Before USB uploads, `pio_flash` automatically stops open/reconnecting `AgySerialService` sessions on the target project/port, then runs post-flash boot capture (`bootCaptureSeconds`: Global Workbench default, `PIO_AGY_BOOT_CAPTURE_SECONDS`, or `5s`; `0` / `startMonitorAfter: false` skips; `startMonitorAfter: true` keeps open with `autoReconnect: true`) into `.pio-mcp-workspace/logs/serial/<sessionId>.log` while keeping `logs/upload/` clean.
4. **Serial workbench**: Manage sessions via `pio_serial_monitor` (`aux_pane` `ui://pio-agy/serial/v1.html`). `start` defaults to `autoReconnect: true` (`"reconnecting"` across mid-soak ESP32-S3/C3 USB-CDC resets and macOS `/dev/cu.usbmodem*` drift matched by `VID:PID + SER`, keeping one `<sessionId>.log` spool file without DTR/RTS re-open resets). Use `pio_serial_write` (`destructiveHint: true`) for confirmation-gated TX only while `"open"`.
5. **Inline firmware diagnostics**:
   - `pio_decode_backtrace` (`backtrace`) for crash logs or offline `coredumpPath`.
   - `pio_size_report` (`size`) for ELF section totals and flash/RAM symbol footprint.
   - `pio_partition_table` (offline) vs. `pio_partition_compare` (live flash read diff, `partition`).
   - `pio_pin_audit` (`pin-audit`) for GPIO strapping, boot, and peripheral conflict checks.
   - `pio_telemetry_profile` (`telemetry`) for `mode: "memory"` or `mode: "power"` (`ppk2` strictly passive `ampere` or `serial`).
6. **Task lifecycle & optional advanced tools**: Poll `pio_task_status` and manage jobs/locks via `pio_task_control` (`cancel_task`, `release_lock`, `reset_server`). `pio_debug` and `pio_run_target` are disabled unless `PIO_AGY_ENABLE_ADVANCED_TOOLS=true`.

## Surface & Log Fallback Awareness
- **Global Workbench vs. Side Pane scoping**: The `global` sidebar Cockpit defaults to `All Workspaces` (`__all__`) across registered workspaces and exposes the workspace switcher, `+ Add Workspace` / `Remove`, `Auto-track`, and **Workbench Defaults** (`Default post-flash boot capture`) in Config. The `aux_pane` Side Pane is conversation-fixed to the owning workspace (`unbound` until an agent tool call binds it), hides Global-only workspace/default controls, and never mutates Global `activeWorkspace` or `autoTrack` preferences.
- In `aux_pane` / `inline` views, file/log links invoke `com.google.antigravity/toggle-aux-pane` (`fileView`). In `global` sidebar views (where `message` and `updateModelContext` capabilities are absent), `fileView` degrades cleanly to an inline `pio_app_read_log_tail` drawer or copyable path, and chat/context buttons are capability-gated.

## Hardware Lock & Coexistence
- `pio-antigravity` runs under MCP namespace `pio-antigravity_pio` alongside `platformio-mcp_platformio` without tool/server collisions.
- Both servers share `SERVER_DATA_DIR` (`~/.platformio-mcp`, via `PIO_MCP_DATA_DIR`) for cross-process UART lock coordination; `--plugin-data` isolates `ui-prefs.json` separately.
- Never force-release an active lock with `pio_task_control(action: "release_lock")` unless you have verified the owning process is no longer running.
