# PIO Antigravity Operating Rules

## Recommended Tool Workflow
1. **Orient first (read-only)**: Call `pio_project_context` on the target `projectDir` (or `pio_workbench` with `{}` to inspect active workspace, recent tasks, and locks) and `pio_devices` to confirm attached serial adapters and target resolution.
2. **Compile before flashing**: Run `pio_build` to verify firmware compilation and capture structured compiler diagnostics before attempting hardware writes.
3. **Flash & verify safely**: Use `pio_flash` for USB firmware upload (including ESP32 `fastDirect` / `beforeReset` / `bootloopRetryTimeoutMs`), filesystem (`target: "filesystem"`), OTA (`target: "ota"`), or `verify` assertions.
4. **Diagnose crashes & footprint**: Run `pio_decode_backtrace` for crash logs or offline coredumps and `pio_size_report` for ELF flash/RAM symbol breakdowns.
5. **Manage background tasks**: Use `pio_task_status` to monitor background jobs and `pio_task_control` (`cancel_task`, `release_lock`, `reset_server`) when stopping runs or recovering locks.

## Hardware Lock Awareness
- `pio_flash` honors exclusive hardware custody via the shared `SERVER_DATA_DIR` (`~/.platformio-mcp`) lock manager so concurrent builds, uploads, or serial monitors cannot collide on the same UART port.
- Never force-release a lock with `pio_task_control(action: "release_lock")` unless you have verified the owning session/process is no longer active.
- Keep `PIO_MCP_DATA_DIR` pointed at the shared hardware-lock root (`~/.platformio-mcp`); UI preferences are stored separately in `--plugin-data`.

## Coexistence with `platformio-mcp`
- `pio-antigravity` runs in parallel under MCP server namespace `pio-antigravity_pio` and does not collide with `platformio-mcp_platformio`.
- Both plugins share `~/.platformio-mcp` for cross-process serial port lock coordination so neither plugin can clobber an active flash or monitor session owned by the other.
