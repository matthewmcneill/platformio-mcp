---
schema_version: 1
charter:
  pr_id: PR-14
  programme_id: prog-pio-antigravity
  slug: pr-14-agy-usb-cdc-soak-reconnect
  title: Add USB-CDC mid-soak auto-reconnect, POSIX 0-byte EOF disconnect transport,
    non-resetting DTR/RTS re-open, and pio_flash session handoff
  branch: feat/pr-14-agy-usb-cdc-soak-reconnect
  base_branch: feat/pr-13-agy-post-flash-boot-capture
  depends_on:
  - PR-13
  allowed_modules:
  - src/agy/state/serial-transport.ts
  - src/agy/state/serial-service.ts
  - src/agy/tools/serial.ts
  - src/agy/tools/flash.ts
  - src/agy/index.ts
  - apps/src/serial/types.ts
  - apps/src/serial/SerialApp.tsx
  - apps/src/cockpit/types.ts
  - apps/src/cockpit/CockpitApp.tsx
  - plugins/pio-antigravity/rules/AGENTS.md
  - plugins/pio-antigravity/skills/pio-antigravity/SKILL.md
  - tests/agy/usb-cdc-soak-reconnect.test.ts
  - tests/agy/pr03-serial-diag-tools.test.ts
  - tests/agy/mvp-tools.test.ts
  - apps/src/__tests__/serial.test.tsx
  - apps/src/__tests__/cockpit.test.tsx
  required_skills:
  - house-style-docs
  - mcp-app-development
  - embedded-systems
  verification_floor:
  - npm run agy:build
  - npx tsc --noEmit
  - npx eslint "src/agy/state/serial-transport.ts" "src/agy/state/serial-service.ts"
    "src/agy/tools/serial.ts" "src/agy/tools/flash.ts" "src/agy/index.ts"
  - npm run agy:test
  charter_locked: true
  charter_hash: 334e2635e0de9e1d15f4478b1cd7114b018d0411be03fab394614d7628ebf003
status: PLANNED
approved_at: null
github_pr: null
work_orders: []
---

# PR-14 — Add USB-CDC mid-soak auto-reconnect, POSIX 0-byte EOF disconnect transport, non-resetting DTR/RTS re-open, and pio_flash session handoff

## 1. PR Charter: Scope, Goals, & Non-Goals

### Goals
1. **Safe POSIX 0-Byte `EOF` Disconnect & Non-Resetting DTR/RTS Serial Transport (`src/agy/state/serial-transport.ts`)**:
   - Provide `wrapSafeSerialBinding` and `createAgySerialTransport` injected into `PolicySerialSessionService({ transport: createAgySerialTransport })` with **zero** modifications to `src/core/` (preserving the `Minimal-Core-Mutation` 4-file invariant enforced by `tests/agy/minimal-core-mutation.test.ts`).
   - Eliminate `@serialport/bindings-cpp`'s recursive `if (bytesRead === 0) return unixRead(...)` POSIX threadpool spin-loop by wrapping POSIX (`darwin` / `linux`) `PortBinding.read` with a safe `fs.read` + `poller.once("readable")` implementation that treats 0-byte `O_NONBLOCK` character-device `EOF` (and `EIO`, `ENXIO`, `EBADF`, `ENODEV`, `UNKNOWN`, `errno === -1`) as immediate `disconnect = true` errors so dead `/dev/cu.usbmodem*` descriptors close promptly.
   - Enforce non-resetting open/re-open/close control-line discipline:
     - Pass `hupcl: false` on POSIX (`darwin` / `linux`) to avoid OR-ing `HUPCL` hangup pulses on close, while retaining `hupcl: true` on `win32` (where `@serialport/bindings-cpp` maps `hupcl: false` to `DTR_CONTROL_DISABLE`, which silences ESP32-S3 TinyUSB `tud_cdc_connected()`).
     - Never invoke `port.set()` on open or re-open so POSIX kernel CDC-ACM `(DTR=1, RTS=1)` remains intact without walking `(1,1) -> (0,1) -> (0,0)` (preventing host-induced double-resets on ESP32-S3/C3 `USB-Serial/JTAG`, avoiding `(1,0)` virtual `IO0` download-boot latches, and keeping TinyUSB `DTR=1` TX active).
2. **Supervisor-Level Mid-Soak `autoReconnect` & Single Spool Log Continuity (`src/agy/state/serial-service.ts`)**:
   - Virtualize a stable logical `sessionId`, monotonic `SerialSessionBuffer` line cursor, and single `.pio-mcp-workspace/logs/serial/<sessionId>.log` spool file across backend `PolicySerialSessionService` transport re-opens.
   - Default `autoReconnect` to `true` on long-lived `startSession` calls (`pio_serial_monitor({ action: "start" })` and `pio_flash({ startMonitorAfter: true })` soak handoffs) and `false` on one-shot captures (`captureOnce`, `captureMemoryOnce`, `capturePowerOnce`, and transient `bootCaptureSeconds` windows when `startMonitorAfter !== true`).
   - Capture verified USB `{ vendorId, productId, serialNumber }` identity at initial `startSession`; on unexpected backend `"disconnected"` / `"error"` when `autoReconnect` is enabled:
     1. Flush trailing lines and any partial line, then immediately stop the dead backend session to release the OS fd and `DeviceLease`.
     2. Transition logical session `state` to `"reconnecting"` (`reconnectCount`, `lastDisconnectedAt`), appending redacted boundary markers (`--- [pio-serial] USB-CDC disconnected ... ---` and `--- [pio-serial] Reconnected on <port> (+<ms>ms, attempt #<N>) ---`) to the logical buffer, `<sessionId>.log`, and `portalEvents`.
     3. Poll native discovery (`50 ms` fast poll for the first `5 s`, then capped `500 ms` backoff up to `reconnectTimeoutMs = 60_000`), yielding quietly whenever `hardwareLockManager.getLockStatus().isLocked` or an active non-monitor `portSemaphoreManager` upload claim is present.
     4. Re-open across macOS `/dev/cu.usbmodem*` suffix drift **strictly** when a unique verified `VID:PID + serialNumber` (`usb-descriptor` basis) matches (refusing path-drift hopping when `serialNumber` is absent or ambiguous across multiple attached boards; `endpoint-only` devices retry only their exact original canonical path).
3. **Pre-Upload `pio_flash` Session Handoff & `pio_serial_monitor` Task Log Attachment (`src/agy/tools/flash.ts`, `src/agy/tools/serial.ts`)**:
   - Add `stopSessionsForUpload({ projectDir?, port? })` on `AgySerialService` and invoke it in `pio_flash` before USB `firmware`, `filesystem`, and `verify` uploads so open or reconnecting sessions release `flock` and `DeviceLeaseStore` custody before `esptool.py` runs; enable `autoReconnect: true` on sessions left open via `startMonitorAfter: true`.
   - Expose optional `autoReconnect?: boolean` (`.describe(...)`) in `PioSerialMonitorInputSchema` and surface `autoReconnect`, `reconnectCount`, and `"reconnecting"` across `pio_serial_monitor` responses.
   - Fold in the stashed working-tree enhancements (`git stash` entry `pr14-fold-serial-has-logs`): `getSessionPort(sessionId)` + `attachSerialMonitorTask` in `src/agy/tools/serial.ts` (attaching spool `logPaths` to `pio_serial_monitor` commands so they appear under Cockpit's **Has logs** filter) along with its Node and Cockpit tests.
4. **Serial & Cockpit UI `"reconnecting"` State & Plugin Documentation (`apps/src/serial/*`, `apps/src/cockpit/*`, `plugins/pio-antigravity/*`)**:
   - Update `SerialApp.tsx`, `apps/src/serial/types.ts`, `CockpitApp.tsx`, and `apps/src/cockpit/types.ts` to recognize `"reconnecting"` (`agy-badge--warning`), keep **Stop** / **Stop Serial** enabled while `"open"` or `"reconnecting"`, gate **TX Console** writes strictly on `"open"`, and reflect updated `session.path` across macOS suffix drift.
   - Update `plugins/pio-antigravity/rules/AGENTS.md` (`< 4 KB`) and `plugins/pio-antigravity/skills/pio-antigravity/SKILL.md` to document soak `autoReconnect`, non-resetting DTR/RTS re-open discipline, and pre-upload session handoff.

### Non-Goals
- Zero edits to `src/core/**`, `src/tools/**`, `src/utils/**`, `src/boards/**`, `src/api/**`, `src/index.ts`, or `web/**`.
- Keep tool count at **29 tools** (`22` model-facing + `7` app-only) and preserve `PR-11` fail-closed audit containment.

## 2. Architectural Requirements, Cross-PR Interfaces, & Required Skills/Tools

- **Backend Contracts (`src/agy/`)**:
  - `src/agy/state/serial-transport.ts`: Export `wrapSafeSerialBinding`, `createAgySerialTransport`, and helper types; preserve compatibility with injected mock transports/bindings in unit tests.
  - `src/agy/state/serial-service.ts`: Export `AgySerialSessionState` (including `"reconnecting"`), `AgyUsbDeviceIdentity`, updated `AgySerialStartRequest` (`autoReconnect?: boolean`), `AgySerialSessionInfo` (`autoReconnect: boolean`, `reconnectCount: number`, `lastDisconnectedAt?: string`), `AgySerialServiceOptions` (injectable `reconnectFastPollMs`, `reconnectSlowPollMs`, `reconnectFastWindowMs`, `reconnectTimeoutMs`, `sleep`, `isUploadLocked`), `getSessionPort`, and `stopSessionsForUpload`.
  - `src/agy/tools/serial.ts`: Export updated `PioSerialMonitorInputSchema` (`autoReconnect?: boolean`), `executeSerialStatus`, `executeSerialRead`, and `registerSerialTools` (including `attachSerialMonitorTask`).
  - `src/agy/tools/flash.ts`: Invoke `serialService.stopSessionsForUpload({ projectDir, port: args.port })` prior to USB `firmware`, `filesystem`, and `verify` uploads, and pass `autoReconnect: keepOpen` when starting post-flash capture sessions (or promote `autoReconnect` on `keepOpen: true`).
- **Frontend & Docs Contracts**:
  - `apps/src/serial/types.ts` & `apps/src/serial/SerialApp.tsx`, `apps/src/cockpit/types.ts` & `apps/src/cockpit/CockpitApp.tsx`.
  - Strict CSP (`default-src 'none'`, `0` runtime `dangerouslySetInnerHTML`, `cockpit.html < 1.2 MB` raw, `serial.html < 950 KB` raw, `diagnostics.html < 950 KB` raw).
  - `plugins/pio-antigravity/rules/AGENTS.md` (`< 4 KB`, zero YAML frontmatter) and `plugins/pio-antigravity/skills/pio-antigravity/SKILL.md`.
- **Stashed Fold-In Contract**:
  - `git stash` entry `pr14-fold-serial-has-logs` holds the user-approved working-tree additions for `getSessionPort`, `attachSerialMonitorTask`, `tests/agy/pr03-serial-diag-tools.test.ts`, and `apps/src/__tests__/cockpit.test.tsx`; fold the backend/Node test pieces into `WO-14.1` and the `cockpit.test.tsx` test into `WO-14.2`.
- **Required Skills**: `house-style-docs`, `mcp-app-development`, `embedded-systems`.

## 3. Implementation Plan & Work Order Breakdown

## 4. Outcome & Session Log
