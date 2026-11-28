# PIO Antigravity (`pio-antigravity`)

**PIO Antigravity** (**PIO Workbench**) is an Antigravity-native PlatformIO plugin built as an isolated additive layer on top of [`platformio-mcp`](../../README.md). It brings building, flashing, serial monitoring, and firmware diagnostics directly into the Antigravity workspace using interactive MCP Apps—so everything happens right beside your agent conversation without spinning up a separate browser dashboard.

## What's Included

### 1. Side-Pane & Global PIO Workbench Cockpit
Open **PIO Workbench** either in the Antigravity side pane next to your chat or as a full-page **Global** view across all registered PlatformIO workspaces:
- Live task stream (`pio_build`, `pio_test`, `pio_flash`, `pio_serial_monitor`, `pio_devices`, etc.) with environment and source filters
- Collapsible **Task Details** inspector showing the exact CLI command, parameters sent, structured response, and a live 30-line log tail
- One-click **Open Full Log** to open the saved upload/build spool log directly in Antigravity's native side-pane viewer

![PIO Workbench in Antigravity side pane](../../docs/assets/pio_agy_workbench_side_pane.png)

![Global multi-workspace PIO Workbench](../../docs/assets/pio_agy_workbench_global.png)

![Full upload log opened in native side pane](../../docs/assets/pio_agy_upload_log.png)

### 2. Single-Owner Serial Monitor
- Live filtered serial stream with tee'd spool logs and line selection
- Collapsible TX console backed by `pio_serial_write` with confirmation gating
- Single-owner session coordination so agents, the UI, and external terminals don't fight over busy serial ports

### 3. 7-View Inline Diagnostics
Compact inline cards rendered right in the conversation for:
- **Pipeline** (`pio_build`, `pio_test`, `pio_flash`)
- **Devices** (`pio_devices` — attached adapters, target resolution, lock custody, port diagnostics)
- **Backtrace** (`pio_decode_backtrace` — crash backtraces and offline coredumps)
- **Size Report** (`pio_size_report` — ELF section totals and flash/RAM symbol footprint)
- **Partition Table** (`pio_partition_table` offline inspection & `pio_partition_compare` live flash diffs)
- **Pin Audit** (`pio_pin_audit` — GPIO strapping, boot, and peripheral conflict checks)
- **Telemetry** (`pio_telemetry_profile` — memory heap/stack profiles and power telemetry, including PPK2 passive ampere mode)

## Quick Start

### Prerequisites
- Node.js >= 20
- PlatformIO Core CLI ([install guide](https://platformio.org/install/cli))
- Antigravity

### Build & Install (Dev Symlink)

From the repository root:

```bash
npm install
npm --prefix apps install
npm run agy:build
npm run agy:install:dev
```

`npm run agy:install:dev` symlinks `plugins/pio-antigravity` into `~/.gemini/config/plugins/pio-antigravity` (supports `--dry-run` and `--force`, or override the target directory with `PIO_AGY_PLUGINS_DIR`). Restart or reload plugins in Antigravity to pick it up.

To run the Antigravity test suite:

```bash
npm run agy:test
```

## Tool Surface Overview

- **22 model-facing tools** across project discovery, build/lint/test, USB/OTA/filesystem flashing, serial monitoring, and inline diagnostics—with strict `readOnlyHint` / `destructiveHint` annotations.
- **6 app-only UI plumbing tools** (`_meta.ui.visibility: ["app"]`) for workbench snapshots, delta polling, log tails, UI preferences, ELF symbol paging, and workspace registration—keeping live UI refresh traffic out of the LLM's context window.
- **2 optional advanced tools** (`pio_debug`, `pio_run_target`) disabled by default; set `PIO_AGY_ENABLE_ADVANCED_TOOLS=true` to enable them.

## Hardware Lock Coexistence

`pio-antigravity` runs under MCP namespace `pio-antigravity_pio` and shares `~/.platformio-mcp` (`PIO_MCP_DATA_DIR`) with `platformio-mcp` for cross-process UART lock coordination, so both can stay installed side by side without port or tool collisions.

## Further Reading

- [Plugin Skill Reference](skills/pio-antigravity/SKILL.md) — full tool catalog and standard workflows
- [Operating Rules](rules/AGENTS.md) — recommended tool sequences and surface fallback notes
- [PIO Antigravity Design Specification](../../docs/pio-antigravity-design-spec.md) — architecture, isolation boundaries, and protocol stack
