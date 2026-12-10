---
schema_version: 1
wo_id: WO-14.1
pr_id: PR-14
title: Implement POSIX EOF safe serial transport, AgySerialService mid-soak autoReconnect,
  and pio_flash session handoff
complexity: architect
status: COMPLETED
allowed_files:
- src/agy/state/serial-transport.ts
- src/agy/state/serial-service.ts
- src/agy/tools/serial.ts
- src/agy/tools/flash.ts
- src/agy/index.ts
- tests/agy/usb-cdc-soak-reconnect.test.ts
- tests/agy/pr03-serial-diag-tools.test.ts
- tests/agy/mvp-tools.test.ts
forbidden_files:
- apps/**
- src/core/**
- src/tools/**
- src/utils/**
- src/boards/**
- src/api/**
- src/index.ts
- web/**
- plugins/**
- docs/**
- package.json
- vitest.config.ts
required_skills:
- house-style-docs
- embedded-systems
- mcp-app-development
verification_command: npm run agy:build && npx tsc --noEmit && npx eslint "src/agy/state/serial-transport.ts"
  "src/agy/state/serial-service.ts" "src/agy/tools/serial.ts" "src/agy/tools/flash.ts"
  "src/agy/index.ts" && npx vitest run tests/agy
max_attempts: 5
max_structural_failures: 2
spec_hash: 30ef4bcb665b5a2339c6670db775b790964e7acfd6c0cdede296ae8746230482
completion:
  status: COMPLETED
  attempt_num: 5
  receipt_id: rcpt_f76143eaf926
  commit_sha: b75f835e66009a8697da0f6e4bfe40156ce1b727
  files_modified:
  - src/agy/index.ts
  - src/agy/state/serial-service.ts
  - src/agy/state/serial-transport.ts
  - src/agy/tools/flash.ts
  - src/agy/tools/serial.ts
  - tests/agy/mvp-tools.test.ts
  - tests/agy/pr03-serial-diag-tools.test.ts
  - tests/agy/usb-cdc-soak-reconnect.test.ts
  verification_summary: 'npm run agy:build && npx tsc --noEmit && npx eslint "src/agy/state/serial-transport.ts"
    "src/agy/state/serial-service.ts" "src/agy/tools/serial.ts" "src/agy/tools/flash.ts"
    "src/agy/index.ts" && npx vitest run tests/agy: Duration  5.29s (transform 539ms,
    setup 44ms, import 1.70s,'
  out_of_scope_findings: []
  escalation_request: null
  decisions_made: []
  dead_ends: []
---

# WO-14.1 — Safe POSIX 0-Byte `EOF` Serial Transport, `AgySerialService` Mid-Soak `autoReconnect`, `pio_flash` Session Handoff & Task Log Fold-In

## 1. Objective & Scope
Implement `PR-14`'s backend serial transport and supervisor layer strictly inside `src/agy/` (zero `src/core/` edits):
1. Create `src/agy/state/serial-transport.ts` with `safePosixSerialRead`, `wrapSafeSerialBinding`, and `createAgySerialTransport` to eliminate `@serialport/bindings-cpp`'s recursive 0-byte POSIX `EOF` spin-loop, enforce `hupcl: false` on POSIX (`hupcl: true` on `win32`), and never invoke `port.set()` on open/re-open.
2. Upgrade `src/agy/state/serial-service.ts` to default to `PolicySerialSessionService({ transport: createAgySerialTransport })`, virtualize logical sessions (`logicalSessionId`, owned `SerialSessionBuffer`, single `<sessionId>.log` spool file) across mid-soak USB-CDC re-opens, verify unambiguous `VID:PID + serialNumber` identity across macOS `/dev/cu.usbmodem*` suffix drift, yield quietly during upload locks/claims, and expose `getSessionPort` + `stopSessionsForUpload`.
3. Fold in the stashed working-tree changes (`git stash` entry matching `pr14-fold-serial-has-logs`) ONLY for `WO-14.1`'s allowed files (`src/agy/state/serial-service.ts`, `src/agy/tools/serial.ts`, `tests/agy/pr03-serial-diag-tools.test.ts` — **NEVER** run `git stash pop` or `git stash apply`, which would touch `apps/src/__tests__/cockpit.test.tsx` outside `allowed_files`!).
4. Update `src/agy/tools/serial.ts`, `src/agy/tools/flash.ts`, and `src/agy/index.ts`, and add comprehensive unit/integration coverage in `tests/agy/usb-cdc-soak-reconnect.test.ts`, `tests/agy/pr03-serial-diag-tools.test.ts`, and `tests/agy/mvp-tools.test.ts`.

## 2. Technical Specification

### 2.1 Stashed Working-Tree Fold-In Guardrail (`pr14-fold-serial-has-logs`)
- Inspect the stashed diff selectively with `git stash list` (locate `pr14-fold-serial-has-logs`) and `git stash show -p <stashRef> -- src/agy/state/serial-service.ts src/agy/tools/serial.ts tests/agy/pr03-serial-diag-tools.test.ts`.
- **NEVER** run `git stash pop` or `git stash apply` across the whole stash because the stash also contains `apps/src/__tests__/cockpit.test.tsx` (owned by `WO-14.2`).

### 2.2 `src/agy/state/serial-transport.ts` (`[NEW]`)
1. Document module header (`Provides:`) and all exported types/functions per `house-style-docs`.
2. Export helper interfaces (`PosixPollerLike`, `SafePosixPortBindingLike`, `SerialBindingLike`, `FsReadFn`, `CreateAgySerialTransportDeps`) so unit tests can inject mock bindings, platforms, and `fsRead` implementations cleanly without `any`.
3. Export `async function safePosixSerialRead(portBinding: SafePosixPortBindingLike, buffer: Buffer, offset: number, length: number, fsRead?: FsReadFn): Promise<{ bytesRead: number; buffer: Buffer }>`:
   - Default `fsRead` to a promisified wrapper around `fs.read` (`(fd, buf, off, len, pos) => new Promise<{ bytesRead: number; buffer: Buffer }>((resolve, reject) => fs.read(fd, buf, off, len, pos, (err, bytesRead, outBuf) => (err ? reject(err) : resolve({ bytesRead, buffer: outBuf }))))`).
   - Validate arguments (`Buffer.isBuffer(buffer)`, finite `offset` & `length`, `offset >= 0`, `length >= 0`, `buffer.length >= offset + length`).
   - Execute an iterative `while (true)` loop (**zero recursion**):
     - If `!portBinding.isOpen || typeof portBinding.fd !== "number"`, throw an `Error("Port is not open")` with `(err as Error & { canceled?: boolean }).canceled = true` so `@serialport/stream` treats deliberate `close()` as canceled rather than an unexpected disconnect.
     - Inside `try`, await `const { bytesRead } = await effectiveFsRead(portBinding.fd, buffer, offset, length, null)`.
     - If `bytesRead === 0`: construct `const eofErr = Object.assign(new Error("Serial device disconnected (EOF)"), { code: "EIO", disconnect: true })` and `throw eofErr` immediately.
     - If `bytesRead > 0`: return `{ bytesRead, buffer }`.
     - Inside `catch (rawErr)`:
       - Normalize `const err = (rawErr instanceof Error ? rawErr : new Error(String(rawErr))) as NodeJS.ErrnoException & { canceled?: boolean; disconnect?: boolean }`.
       - If `err.canceled === true` or `err.disconnect === true`: rethrow `err`.
       - If `err.code === "EAGAIN" || err.code === "EWOULDBLOCK" || err.code === "EINTR"`:
         - If `!portBinding.isOpen || typeof portBinding.fd !== "number"`, throw `Object.assign(new Error("Port is not open"), { canceled: true })`.
         - If `!portBinding.poller || typeof portBinding.poller.once !== "function"`, throw `new Error("No poller on POSIX serial binding")`.
         - Await `new Promise<void>((resolve, reject) => portBinding.poller!.once("readable", (pollErr?: Error | null) => (pollErr ? reject(pollErr) : resolve())))` and `continue` the `while (true)` loop.
       - If `err.code === "EIO" || err.code === "ENXIO" || err.code === "EBADF" || err.code === "ENODEV" || err.code === "UNKNOWN" || err.errno === -1`:
         - If `!portBinding.isOpen` (port closed mid-read), set `err.canceled = true`; otherwise set `err.disconnect = true`.
       - Rethrow `err`.
4. Export `function wrapSafeSerialBinding<TBinding extends SerialBindingLike>(binding: TBinding, platform: NodeJS.Platform = process.platform, fsRead?: FsReadFn): TBinding`:
   - Return a shallow wrapper preserving `list` (bound to `binding`) and any extra properties while overriding `async open(openOptions)`:
     - Compute `const effectiveHupcl = typeof openOptions?.hupcl === "boolean" ? openOptions.hupcl : platform === "win32";` (`false` on POSIX `darwin` / `linux`, `true` on `win32`).
     - Call `const portBinding = await binding.open({ ...openOptions, hupcl: effectiveHupcl });`.
     - **Never** invoke `portBinding.set(...)` on open or re-open.
     - When `(platform === "darwin" || platform === "linux")` and `portBinding` has `typeof portBinding.fd === "number"` and `portBinding.poller && typeof portBinding.poller.once === "function"`:
       - Override `portBinding.read = (buf: Buffer, off: number, len: number) => safePosixSerialRead(portBinding, buf, off, len, fsRead);`.
     - Return `portBinding`.
5. Export `async function createAgySerialTransport(options: DirectSerialOptions, onData: (bytes: Buffer) => void, deps?: CreateAgySerialTransportDeps): Promise<DirectSerialTransport>`:
   - Validate with `validateDirectSerialOptions(options)` (`../../core/serial/serial-transport.js`).
   - Enforce Node >= 20 check matching `createDirectSerialTransport`.
   - Load `{ SerialPort }` via `(deps?.loadBackend ?? loadSerialBackend)()` (`../../core/serial/serial-backend.js`), resolve `platform = deps?.platform ?? process.platform`, and construct `port` with `autoOpen: false`, `lock: true`, `highWaterMark: 16384`, `hupcl: platform === "win32"`, and `...(SerialPort.binding ? { binding: wrapSafeSerialBinding(SerialPort.binding, platform, deps?.fsRead) } : {})`.
   - Never call `port.set(...)`. Wrap and return `new DirectSerialTransport(port, options, onData)` (translating unexpected backend load/constructor failures into `PlatformIOError(..., "SERIAL_BACKEND_UNAVAILABLE")` just like `createDirectSerialTransport`).

### 2.3 `src/agy/state/serial-service.ts` (`[MODIFY]`)
1. Export types & enrich existing contracts:
   - `export type AgySerialSessionState = SerialSessionInfo["state"] | "reconnecting";`
   - `export interface AgyUsbDeviceIdentity { readonly vendorId: string; readonly productId: string; readonly serialNumber: string; }`
   - Update `AgySerialStartRequest` to extend `Omit<SerialSessionRequest, "resource" | "additionalResources" | "revalidateEndpoint"> & { autoReconnect?: boolean }`.
   - Update `AgySerialSessionInfo` (`Omit<SerialSessionInfo, "state">` + `state: AgySerialSessionState`, `autoReconnect?: boolean`, `reconnectCount?: number`, `lastDisconnectedAt?: string`, `spoolLogPath?: string`).
   - Update `AgySerialReadResult` (`Omit<SerialBufferRead, "state">` + `state: AgySerialSessionState`, `autoReconnect?: boolean`, `reconnectCount?: number`, `lastDisconnectedAt?: string`, `spoolLogPath?: string`).
   - Update `AgySerialServiceOptions` with DI overrides:
     - `reconnectFastPollMs?: number` (default `50`)
     - `reconnectSlowPollMs?: number` (default `500`)
     - `reconnectFastWindowMs?: number` (default `5000`)
     - `reconnectTimeoutMs?: number` (default `60_000`)
     - `sleep?: (ms: number) => Promise<void>`
     - `isUploadLocked?: (projectDir: string, port: string) => boolean`
2. Default `this.service = options.service ?? new PolicySerialSessionService({ transport: createAgySerialTransport });`.
3. Default `isUploadLocked(projectDir, port)`:
   - Return `true` when `hardwareLockManager.getLockStatus().isLocked` is `true`, OR when `portSemaphoreManager.getClaim(port)` returns a claim where `claim.type !== "monitor" && !portSemaphoreManager.isClaimStale(claim)`.
4. Virtualize logical sessions in `TrackedSessionState`:
   - Store `logicalSessionId` (the initial `info.sessionId`), `backendSessionId` (currently active backend session ID), `ownedBackendIds: Set<string>` (all backend session IDs ever opened for this logical session), `projectDir` (canonical realpath), `initialPort` (`info.path`), `port` (current path, updated across macOS suffix drift), `startedAt` (`info.startedAt`), `request` (validated base request), `autoReconnect: boolean` (`request.autoReconnect ?? true` on `startSession`; one-shot `captureOnce`, `captureMemoryOnce`, `capturePowerOnce` stay one-shot without `autoReconnect`), `usbIdentity: AgyUsbDeviceIdentity | null`, `logicalState: AgySerialSessionState`, `reconnectCount: number` (starts at `0`), `lastDisconnectedAt?: string`, `spoolLogPath` (`<logicalSessionId>.log`), `logicalBuffer: SerialSessionBuffer` (`new SerialSessionBuffer(request.buffer, false)`), `backendTeeCursor: number`, `backendPartialFlushed: boolean`, `latestBackendPartial: string`, `stopRequested: boolean`, `timer?: ReturnType<typeof setInterval>`, `syncInFlight: Promise<void>`, `reconnectTask?: Promise<void>`, `reconnectAbort?: AbortController`.
   - At `startSession(request)`:
     - Validate `validatedDir`, ensure spool dir, start initial backend session via `this.runAsAgent(() => this.service.startWithDiscovery(this.owner, { ...baseRequest, projectDir: validatedDir }))`.
     - Capture verified USB identity via `this.runAsAgent(() => this.service.listSerialDevices(canonicalDir)).catch(() => [])`:
       - Match records where `normalizeSerialPort(rec.path) === normalizeSerialPort(info.path)`.
       - Bind `usbIdentity = { vendorId: rec.vendorId.toLowerCase(), productId: rec.productId.toLowerCase(), serialNumber: rec.serialNumber }` **ONLY** when `matches.length === 1` and `rec.vendorId` (`/^[0-9a-f]{4}$/i`), `rec.productId` (`/^[0-9a-f]{4}$/i`), and non-empty trimmed `rec.serialNumber` are all present, AND no other discovered endpoint in the snapshot shares that exact `(vendorId, productId, serialNumber)` tuple. Otherwise `usbIdentity = null`.
     - Create `TrackedSessionState`, start periodic tee timer, run initial `await this.syncSpoolLog(info.sessionId)`, and return projected `AgySerialSessionInfo`.
5. Spool syncing, boundary markers, & mid-soak reconnect loop:
   - Helper `appendLogicalLines(entry, redactedLines: readonly string[])`:
     - When `redactedLines.length > 0`, build `const textChunk = `${redactedLines.join("\n")}\n``; append `Buffer.from(textChunk, "utf8")` to `entry.logicalBuffer`; append `textChunk` to `entry.spoolLogPath`; and emit `portalEvents.emitSerialLog(entry.port, textChunk, entry.logicalSessionId)`.
   - In `flushSpoolUnlocked(entry)`:
     - If `entry.logicalState === "reconnecting" || entry.logicalState === "stopped"` and `!entry.activeBackendOpen` (no live backend to drain), return cleanly.
     - Read pages from `this.service.sessions.read(this.owner, entry.backendSessionId, { cursor: entry.backendTeeCursor, maxLines: SPOOL_READ_PAGE_LINES, timeoutMs: 0 })`.
     - Redact each line with `redactSecretsInText(line)` and advance `entry.backendTeeCursor`.
     - Track `entry.latestBackendPartial = !isTerminal && typeof read.partial === "string" && !read.moreAvailable ? redactSecretsInText(read.partial) : ""`.
     - When `isTerminal` (`read.state !== "open"`):
       - Flush any un-flushed non-empty `read.partial` (when `!read.moreAvailable`) as a completed redacted line (`entry.backendPartialFlushed = true`, `entry.latestBackendPartial = ""`).
       - Append collected lines via `appendLogicalLines(entry, chunksToWrite)`.
       - If `!read.moreAvailable`:
         - Clear the periodic tee timer for the dead backend.
         - If `entry.stopRequested`: transition `entry.logicalState = "stopped"`, close `entry.logicalBuffer.close("stopped")`, and return.
         - If `entry.autoReconnect && (read.state === "disconnected" || read.state === "error")`:
           - Launch `this.beginAutoReconnect(entry, entry.backendSessionId)` (idempotent — only one reconnect loop per session at a time!) and return without closing `entry.logicalBuffer`!
         - Otherwise (e.g. `autoReconnect === false`): set `entry.logicalState = read.state`, close `entry.logicalBuffer.close(read.state === "error" ? "error" : read.state === "disconnected" ? "disconnected" : "stopped", read.error)`, and return.
   - In `beginAutoReconnect(entry, deadBackendId)`:
     - Mark `entry.activeBackendOpen = false`, `entry.logicalState = "reconnecting"`, `entry.lastDisconnectedAt = new Date().toISOString()`.
     - Immediately stop `deadBackendId` via `await this.runAsAgent(() => this.service.sessions.stop(this.owner, deadBackendId)).catch(() => {})` so OS fd & `DeviceLease` release promptly.
     - Append redacted marker `redactSecretsInText(\`--- [pio-serial] USB-CDC disconnected (\${entry.port}); waiting for device to re-enumerate ---\`)` via `appendLogicalLines`.
     - Create `const abortController = new AbortController(); entry.reconnectAbort = abortController;` and cancellable sleep helper (wakes immediately if `abortController.signal` aborts, tracking both wall-clock and simulated `elapsedMs` so mocked `sleep` functions advance deadlines deterministically without hanging!).
     - Loop while `!entry.stopRequested && !abortController.signal.aborted && elapsedMs < this.reconnectTimeoutMs`:
       - Compute `pollDelay = elapsedMs < this.reconnectFastWindowMs ? this.reconnectFastPollMs : this.reconnectSlowPollMs` (clamped to remaining timeout), await cancellable sleep, and advance `elapsedMs`.
       - If `entry.stopRequested || abortController.signal.aborted`, break.
       - Check `this.isUploadLocked(entry.projectDir, entry.port)` (and `entry.initialPort` if different): if locked, `continue` quietly without touching hardware.
       - Discover devices via `const discovered = await this.runAsAgent(() => this.service.listSerialDevices(entry.projectDir)).catch(() => null);` (if `null` or empty, `continue`).
       - Select candidate port:
         - If `entry.usbIdentity !== null`:
           - Filter `discovered` for records matching `rec.vendorId?.toLowerCase() === entry.usbIdentity.vendorId && rec.productId?.toLowerCase() === entry.usbIdentity.productId && rec.serialNumber === entry.usbIdentity.serialNumber`.
           - If `matches.length > 1`: append `--- [pio-serial] Reconnect aborted: ambiguous duplicate USB serial identity ---`, set `entry.logicalState = "disconnected"`, close `entry.logicalBuffer.close("disconnected", "Ambiguous USB serial identity during reconnect.")`, and return.
           - If `matches.length === 0`: `continue`.
           - `candidatePath = matches[0].path`.
         - Else (`entry.usbIdentity === null`, `endpoint-only`):
           - Look for `discovered.find((rec) => normalizeSerialPort(rec.path) === normalizeSerialPort(entry.initialPort))`.
           - If absent, `continue` (never hop paths without verified `VID:PID + serialNumber`!).
           - `candidatePath = matched.path`.
       - Re-check `entry.stopRequested || abortController.signal.aborted || this.isUploadLocked(entry.projectDir, candidatePath)`.
       - Attempt `const reopened = await this.runAsAgent(() => this.service.startWithDiscovery(this.owner, { ...entry.request, projectDir: entry.projectDir, path: candidatePath }));` inside `try / catch`:
         - If `entry.stopRequested || abortController.signal.aborted` occurred while `startWithDiscovery` was in flight: immediately stop `reopened.sessionId` best-effort and return!
         - Otherwise on success:
           - `entry.ownedBackendIds.add(reopened.sessionId)`
           - `entry.backendSessionId = reopened.sessionId`
           - `entry.backendTeeCursor = 0`
           - `entry.backendPartialFlushed = false`
           - `entry.latestBackendPartial = ""`
           - `entry.port = reopened.path`
           - `entry.activeBackendOpen = reopened.state === "open"`
           - `entry.reconnectCount += 1`
           - `entry.logicalState = reopened.state`
           - Append `redactSecretsInText(\`--- [pio-serial] Reconnected on \${reopened.path} (+\${Math.round(elapsedMs)}ms, attempt #\${entry.reconnectCount}) ---\`)` via `appendLogicalLines`.
           - Restart periodic `entry.timer` (`setInterval` + `.unref?.()`) and trigger `void this.syncSpoolLog(entry.logicalSessionId)`.
           - Return!
         - On transient open/discovery error in `catch`: `continue` polling until timeout.
     - If loop exits without reconnecting and `!entry.stopRequested && !abortController.signal.aborted`:
       - Append `--- [pio-serial] Reconnect timed out after ${this.reconnectTimeoutMs}ms ---` via `appendLogicalLines`.
       - Set `entry.logicalState = "disconnected"` and call `entry.logicalBuffer.close("disconnected", "Serial device did not re-enumerate before timeout.")`.
6. Session operations on `AgySerialService`:
   - `getSessionPort(sessionId: string): string | undefined` (fold from stash: returns `tracked.port`, falling back to `this.service.sessions.list(this.owner)`).
   - `readSession(sessionId, options)`:
     - When `entry = this.trackedSessions.get(sessionId)` exists:
       - Run `await this.syncSpoolLog(sessionId)`.
       - If `(options.timeoutMs ?? 0) > 0` and `(entry.logicalState === "open" || entry.logicalState === "reconnecting")`, run an interval pump (`Math.max(5, Math.min(25, this.spoolIntervalMs))`) calling `void this.syncSpoolLog(sessionId)` while awaiting `entry.logicalBuffer.read(options)` (clearing the pump timer in `finally`). Otherwise await `entry.logicalBuffer.read(options)`.
       - Return `{ ...logicalRead, partial: logicalRead.partial || (!logicalRead.moreAvailable && entry.logicalState === "open" ? entry.latestBackendPartial : ""), state: entry.logicalState, autoReconnect: entry.autoReconnect, reconnectCount: entry.reconnectCount, ...(entry.lastDisconnectedAt ? { lastDisconnectedAt: entry.lastDisconnectedAt } : {}), spoolLogPath: entry.spoolLogPath }`.
     - When untracked: preserve fallback `this.runAsAgent(() => this.service.sessions.read(this.owner, sessionId, options))`.
   - `writeSession(sessionId, payload)`, `captureMemory(sessionId, input, signal)`, `capturePower(sessionId, input, signal)`:
     - When `entry = this.trackedSessions.get(sessionId)` exists:
       - If `entry.logicalState === "reconnecting"`, throw `new PlatformIOError("Serial session is reconnecting after USB disconnect; retry once open.", "SERIAL_RECONNECTING", { sessionId, port: entry.port })`.
       - Route through `entry.backendSessionId`!
   - `stopSession(sessionId)`:
     - When `entry` exists: set `entry.stopRequested = true`, clear tee timer, abort `entry.reconnectAbort?.abort()`, await `entry.reconnectTask?.catch(() => {})`, stop `entry.backendSessionId` best-effort inside `runAsAgent`, run final `syncSpoolLog(sessionId)` / drain, set `entry.logicalState = "stopped"`, close `entry.logicalBuffer.close("stopped")`, and return projected `AgySerialSessionInfo` (`state: "stopped"`).
   - `stopAllSessions()`:
     - Mark `stopRequested = true` and abort reconnect loops across all tracked entries, await `reconnectTask`s, call `this.service.sessions.stopAll(this.owner)` inside `runAsAgent`, flush/close tracked logical buffers, and return deduplicated projected `AgySerialSessionInfo[]`.
   - `stopSessionsForUpload(filter?: { projectDir?: string; port?: string }): Promise<AgySerialSessionInfo[]>`:
     - Normalize `targetPort = filter?.port?.trim() ? normalizeSerialPort(filter.port.trim()) : undefined`.
     - Canonicalize `targetDir` when `filter?.projectDir?.trim()` is provided (falling back to `path.resolve` if path does not exist yet).
     - Select all tracked entries with `entry.logicalState === "open" || entry.logicalState === "reconnecting"` where:
       - If `targetPort`: `normalizeSerialPort(entry.port) === targetPort || normalizeSerialPort(entry.initialPort) === targetPort`.
       - Else if `targetDir`: `entry.projectDir === targetDir`.
       - Else: `true`.
     - Stop each matched entry via `await this.stopSession(entry.logicalSessionId)` and return the stopped descriptors.
   - `listSessions(projectDir?)`:
     - Execute `this.service.listSessions(this.owner, validated)` (when `projectDir !== undefined`) or `this.service.sessions.list(this.owner)` inside `this.runAsAgent(...)` so workspace validation and policy checks always run.
     - Replace all raw backend entries whose `sessionId` belongs to any tracked session's `ownedBackendIds` with one projected `AgySerialSessionInfo` per tracked logical session (filtered to canonical `projectDir` when provided), including `state: entry.logicalState`, `path: entry.port`, `linesBuffered`, `nextCursor`, `bytesReceived` from `entry.logicalBuffer.metadata()`, `autoReconnect: entry.autoReconnect`, `reconnectCount: entry.reconnectCount`, `lastDisconnectedAt`, and `spoolLogPath`.

### 2.4 `src/agy/tools/serial.ts` (`[MODIFY]`) & `src/agy/index.ts` (`[MODIFY]`)
1. Fold in `attachSerialMonitorTask` from `stash@{0}` (`pr14-fold-serial-has-logs`) across `start`, `read`, `stop`, `capture`, and `health` (importing `registerCommand` from `../../utils/command-registry.js`).
2. Add `autoReconnect: z.boolean().optional().describe("Automatically reconnect across mid-soak USB-CDC resets and macOS port re-enumeration when USB VID:PID+SER identity is available (default true on start).")` to `PioSerialMonitorInputSchema`.
3. Update `resolveReadSessionId` and `pickActiveStatusSession` to treat `session.state === "open" || session.state === "reconnecting"` as active sessions so `read`, `stop`, and `status` resolve `"reconnecting"` sessions cleanly without requiring manual `sessionId` disambiguation against old stopped sessions.
4. In `action === "start"`: forward `autoReconnect: args?.autoReconnect` to `deps.serialService.startSession(...)`, and include `autoReconnect: session.autoReconnect ?? true` and `reconnectCount: session.reconnectCount ?? 0` in `structuredContent`.
5. In `executeSerialRead`: include `autoReconnect: read.autoReconnect`, `reconnectCount: read.reconnectCount ?? 0`, and `...(read.lastDisconnectedAt ? { lastDisconnectedAt: read.lastDisconnectedAt } : {})` in `structuredContent`.
6. In `action === "health"`: keep `disconnected: read.state === "disconnected" || read.state === "error"` (so `"reconnecting"` remains non-fatal rather than permanently disconnected) and include `reconnectCount: read.reconnectCount ?? 0` when present.
7. Include `...(args?.autoReconnect !== undefined ? { autoReconnect: args.autoReconnect } : {})` in `argsSummary`.
8. In `src/agy/index.ts`: verify/keep clean wiring of `serialService` across `registerFlashTool`, `registerSerialTools`, `registerDiagnosticsTools`, and `registerMvpAppTools` (and update JSDoc/exports if needed).

### 2.5 `src/agy/tools/flash.ts` (`[MODIFY]`)
1. Before USB `target === "filesystem"`, `args.verify`, and default `target === "firmware"` uploads (i.e. all non-OTA flash paths), invoke:
   ```ts
   await (deps?.serialService ?? getAgySerialService())
     .stopSessionsForUpload?.({ projectDir, port: args.port })
     ?.catch(() => {});
   ```
   so any active or reconnecting `AgySerialService` session releases OS `flock` and `DeviceLeaseStore` custody before `esptool.py` runs (while remaining safe with partial unit-test mock `serialService` objects).
2. In `capturePostFlashBoot`:
   - Pass `autoReconnect: keepOpen` into `serialService.startSession({ projectDir, path: port, baudRate, autoReconnect: keepOpen })`.
   - While `read.state === "reconnecting"` during the capture window, keep polling cleanly without aborting into the terminal `"disconnected" || "error"` branch!

### 2.6 Tests (`tests/agy/`)
1. `tests/agy/usb-cdc-soak-reconnect.test.ts` (`[NEW]`):
   - **`serial-transport.ts` unit tests**:
     - `safePosixSerialRead` on 0-byte `fsRead` (`EOF`) throws immediate `code: "EIO"`, `disconnect: true` without recursion (verify call count === 1).
     - `EAGAIN` / `EWOULDBLOCK` / `EINTR` waits on `poller.once("readable")` and completes the next read iteratively (test 50+ consecutive `EAGAIN` wakeups to prove stack-safe iteration).
     - `EIO` / `ENXIO` / `EBADF` / `ENODEV` / `UNKNOWN` / `errno: -1` sets `disconnect: true`; closed port (`isOpen: false` or `fd: null`) throws `canceled: true`.
     - `wrapSafeSerialBinding` forces `hupcl: false` on `darwin`/`linux`, `hupcl: true` on `win32`, wraps POSIX `read` only when numeric `fd` + `poller` exist, and invokes `set()` **0** times.
   - **`AgySerialService` mid-soak reconnect tests**:
     - Mid-soak WDT reset + macOS `/dev/cu.usbmodem101` -> `/dev/cu.usbmodem102` port drift matched by `VID:PID + SER`: preserves single `sessionId` and single `<sessionId>.log` spool file, emits redacted disconnect + reconnect boundary markers, maintains monotonic `0..N` `readSession` cursors across the reset, updates `listSessions()[0].path` to `/dev/cu.usbmodem102` with `reconnectCount: 1` (and zero duplicate backend entries), rejects `writeSession` with `SERIAL_RECONNECTING` while `"reconnecting"`, and routes `writeSession` to the reopened transport once `"open"`.
     - Safety rejections: refuses path-drift hopping when `serialNumber` mismatches, aborts reconnect into `"disconnected"` when duplicate identical `VID:PID + SER` endpoints appear simultaneously, and restricts `endpoint-only` (no `serialNumber`) reconnects strictly to the original canonical port path.
     - Upload lock yielding: reconnect loop yields quietly without opening hardware while `isUploadLocked` is true and reconnects once unlocked.
     - Cancellation & timeout: `stopSession` aborts an active `"reconnecting"` loop immediately (`state: "stopped"`); `reconnectTimeoutMs` expiry transitions cleanly to `"disconnected"` with timeout marker.
     - `pio_flash` integration: calls `stopSessionsForUpload` before USB upload so an active/reconnecting monitor session releases custody before flashing, and enables `autoReconnect: true` when `startMonitorAfter: true`.
2. `tests/agy/pr03-serial-diag-tools.test.ts` (`[MODIFY]`):
   - Fold in the stashed `attachSerialMonitorTask` command history & `pio_app_read_log_tail` assertions from `pr14-fold-serial-has-logs`, plus verify `pio_serial_monitor` `autoReconnect` schema/response fields and non-fatal `"reconnecting"` health evaluation.
3. `tests/agy/mvp-tools.test.ts` (`[MODIFY]`):
   - Update `pio_flash` boot-capture assertions for `startSession({ ..., autoReconnect: false })` vs `startMonitorAfter: true` (`autoReconnect: true`) and verify `stopSessionsForUpload` invocation before USB firmware, filesystem, and verify uploads (not OTA).

## 3. Acceptance Criteria
- `npm run agy:build && npx tsc --noEmit && npx eslint "src/agy/state/serial-transport.ts" "src/agy/state/serial-service.ts" "src/agy/tools/serial.ts" "src/agy/tools/flash.ts" "src/agy/index.ts" && npx vitest run tests/agy` exits 0 with zero errors.
- `tests/agy/minimal-core-mutation.test.ts` passes with zero edits to `src/core/`.
- No files outside `allowed_files` are modified or untracked in `git status --short`.

## Completion Report
_(To be populated by Tier 3 Engineer via `pa wo verify WO-14.1`.)_
