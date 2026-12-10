/**
 * Antigravity Unified Serial Session Service
 * Provides a single process-wide `PolicySerialSessionService` (defaulting to
 * `createAgySerialTransport` for safe POSIX 0-byte `EOF` disconnect handling and
 * non-resetting DTR/RTS open/re-open) and unforgeable `SerialSessionOwner` shared
 * across `pio_serial_monitor`, `pio_serial_write`, `pio_flash`, `pio_telemetry_profile`,
 * and server shutdown. Virtualizes stable logical sessions (`logicalSessionId`,
 * monotonic `SerialSessionBuffer`, and single `<sessionId>.log` spool file) across
 * mid-soak USB-CDC resets and verified `VID:PID + serialNumber` macOS port drift.
 *
 * Provides:
 * - AgySerialSessionState: Logical session state union including 'reconnecting'.
 * - AgyUsbDeviceIdentity: Verified unique USB VID:PID+serialNumber descriptor tuple.
 * - AgySerialStartRequest: Request payload for starting a serial session with optional autoReconnect.
 * - AgySerialSessionInfo: SerialSessionInfo enriched with logical reconnect state and spoolLogPath.
 * - AgySerialReadResult: SerialBufferRead enriched with logical reconnect state and spoolLogPath.
 * - AgySerialCaptureOnceResult: Result returned by one-shot monitor capture.
 * - AgySerialServiceOptions: Dependency injection options for unit testing and reconnect tuning.
 * - AgySerialService: Unified single-owner serial service, mid-soak reconnect supervisor, and spool tee manager.
 * - agySerialService: Process-wide default AgySerialService singleton.
 * - getAgySerialService: Returns the process-wide AgySerialService singleton.
 */

import fs from "node:fs";
import path from "node:path";
import type { z } from "zod";
import { portalEvents } from "../../api/events.js";
import type { SerialDiscoveryRecord } from "../../core/devices/serial-discovery-binding.js";
import { redactSecretsInText } from "../../core/policy/redact.js";
import type { captureSessionMemory } from "../../core/serial/memory-capture.js";
import type { PowerCaptureSchema } from "../../core/serial/power-capture.js";
import {
  SerialSessionBuffer,
  type SerialBufferRead,
  type SerialReadOptions,
} from "../../core/serial/session-buffer.js";
import type {
  SerialSessionInfo,
  SerialSessionOwner,
  SerialSessionRequest,
} from "../../core/serial/session-manager.js";
import {
  type MonitorCaptureSchema,
  PolicySerialSessionService,
} from "../../core/serial/session-policy.js";
import { PlatformIOError } from "../../utils/errors.js";
import { hardwareLockManager } from "../../utils/lock-manager.js";
import { portSemaphoreManager } from "../../utils/semaphore.js";
import { normalizeSerialPort } from "../../utils/serial-port.js";
import { validateProjectPath } from "../../utils/validation.js";
import { createAgySerialTransport } from "./serial-transport.js";

const WORKSPACE_METADATA_DIR = ".pio-mcp-workspace";
const LOGS_SUBDIR = "logs";
const SERIAL_LOGS_SUBDIR = "serial";
const DEFAULT_SPOOL_SYNC_INTERVAL_MS = 250;
const SPOOL_READ_PAGE_LINES = 500;
const MAX_SPOOL_SYNC_PAGES = 20;
const MAX_SERIAL_WRITE_BYTES = 65536;
const DEFAULT_RECONNECT_FAST_POLL_MS = 50;
const DEFAULT_RECONNECT_SLOW_POLL_MS = 500;
const DEFAULT_RECONNECT_FAST_WINDOW_MS = 5000;
const DEFAULT_RECONNECT_TIMEOUT_MS = 60_000;
const HEX_USB_ID_PATTERN = /^[0-9a-f]{4}$/iu;

type BaseSerialStartRequest = Omit<
  SerialSessionRequest,
  "resource" | "additionalResources" | "revalidateEndpoint"
>;

/**
 * Logical serial session state union extending transport/manager states with `"reconnecting"`.
 */
export type AgySerialSessionState = SerialSessionInfo["state"] | "reconnecting";

/**
 * Verified unique USB hardware descriptor bound at initial `startSession` time.
 */
export interface AgyUsbDeviceIdentity {
  readonly vendorId: string; // Lowercase 4-hex-digit USB vendor ID (e.g. '303a')
  readonly productId: string; // Lowercase 4-hex-digit USB product ID (e.g. '1001')
  readonly serialNumber: string; // Non-empty USB serial number string
}

/**
 * Request shape accepted by `AgySerialService.startSession` and one-shot captures.
 */
export type AgySerialStartRequest = BaseSerialStartRequest & {
  autoReconnect?: boolean; // Automatically reconnect across mid-soak USB-CDC resets (default true on startSession)
};

/**
 * Serial session descriptor enriched with logical reconnect metadata and workspace spool log path.
 */
export interface AgySerialSessionInfo
  extends Omit<SerialSessionInfo, "state"> {
  state: AgySerialSessionState; // Logical session state including 'reconnecting'
  autoReconnect?: boolean; // Whether mid-soak automatic reconnect is enabled for this session
  reconnectCount?: number; // Number of completed mid-soak USB-CDC reconnects
  lastDisconnectedAt?: string; // ISO-8601 timestamp of most recent unexpected disconnect
  spoolLogPath?: string; // Redacted workspace spool file path when tracked
}

/**
 * Serial buffer read result enriched with logical reconnect metadata and workspace spool log path.
 */
export interface AgySerialReadResult extends Omit<SerialBufferRead, "state"> {
  state: AgySerialSessionState; // Logical session state including 'reconnecting'
  autoReconnect?: boolean; // Whether mid-soak automatic reconnect is enabled for this session
  reconnectCount?: number; // Number of completed mid-soak USB-CDC reconnects
  lastDisconnectedAt?: string; // ISO-8601 timestamp of most recent unexpected disconnect
  spoolLogPath?: string; // Redacted workspace spool file path when tracked
}

/**
 * Result returned by `AgySerialService.captureOnce`.
 */
export interface AgySerialCaptureOnceResult {
  result: SerialBufferRead; // Bounded, redacted read slice from the capture window
  session: AgySerialSessionInfo; // Terminal session metadata
  spoolLogPath: string; // Workspace spool file holding captured redacted lines
}

/**
 * Dependency injection options for constructing an `AgySerialService`.
 */
export interface AgySerialServiceOptions {
  service?: PolicySerialSessionService; // Optional injected PolicySerialSessionService
  owner?: SerialSessionOwner; // Optional pre-created SerialSessionOwner
  spoolIntervalMs?: number; // Periodic background spool tee interval in ms
  reconnectFastPollMs?: number; // Fast reconnect polling cadence in ms (default 50)
  reconnectSlowPollMs?: number; // Backoff reconnect polling cadence in ms (default 500)
  reconnectFastWindowMs?: number; // Initial fast polling window duration in ms (default 5000)
  reconnectTimeoutMs?: number; // Maximum reconnect timeout in ms before disconnecting (default 60_000)
  sleep?: (ms: number) => Promise<void>; // Optional async sleep override for deterministic tests
  isUploadLocked?: (projectDir: string, port: string) => boolean; // Optional upload lock/claim probe override
}

interface TrackedSessionState {
  logicalSessionId: string;
  backendSessionId: string;
  ownedBackendIds: Set<string>;
  projectDir: string;
  initialPort: string;
  port: string;
  startedAt: string;
  request: BaseSerialStartRequest;
  autoReconnect: boolean;
  usbIdentity: AgyUsbDeviceIdentity | null;
  logicalState: AgySerialSessionState;
  reconnectCount: number;
  lastDisconnectedAt?: string;
  spoolLogPath: string;
  logicalBuffer: SerialSessionBuffer;
  activeBackendOpen: boolean;
  lastCleanupPending: boolean;
  lastCleanupError?: string;
  backendTeeCursor: number;
  backendPartialFlushed: boolean;
  latestBackendPartial: string;
  stopRequested: boolean;
  timer?: ReturnType<typeof setInterval>;
  syncInFlight: Promise<void>;
  reconnectTask?: Promise<void>;
  reconnectAbort?: AbortController;
}

function stripAutoReconnect(
  request: AgySerialStartRequest,
): BaseSerialStartRequest {
  return {
    projectDir: request.projectDir,
    path: request.path,
    baudRate: request.baudRate,
    ...(request.operationTimeoutMs !== undefined
      ? { operationTimeoutMs: request.operationTimeoutMs }
      : {}),
    ...(request.buffer !== undefined ? { buffer: request.buffer } : {}),
  };
}

function defaultIsUploadLocked(_projectDir: string, port: string): boolean {
  try {
    if (hardwareLockManager.getLockStatus().isLocked) {
      return true;
    }
    if (!port) {
      return false;
    }
    const claim = portSemaphoreManager.getClaim(port);
    if (!claim) {
      return false;
    }
    return (
      claim.type !== "monitor" && !portSemaphoreManager.isClaimStale(claim)
    );
  } catch {
    return false;
  }
}

function resolveVerifiedUsbIdentity(
  selectedPath: string,
  discovered: readonly SerialDiscoveryRecord[],
): AgyUsbDeviceIdentity | null {
  if (!Array.isArray(discovered) || discovered.length === 0) {
    return null;
  }
  const normalizedSelected = normalizeSerialPort(selectedPath);
  const matches = discovered.filter(
    (rec) =>
      Boolean(rec) &&
      typeof rec.path === "string" &&
      normalizeSerialPort(rec.path) === normalizedSelected,
  );
  if (matches.length !== 1) {
    return null;
  }

  const record = matches[0]!;
  if (
    typeof record.vendorId !== "string" ||
    !HEX_USB_ID_PATTERN.test(record.vendorId) ||
    typeof record.productId !== "string" ||
    !HEX_USB_ID_PATTERN.test(record.productId) ||
    typeof record.serialNumber !== "string" ||
    record.serialNumber.trim().length === 0 ||
    record.serialNumber.length > 512 ||
    /[\x00-\x1f\x7f]/u.test(record.serialNumber)
  ) {
    return null;
  }

  const vendorId = record.vendorId.toLowerCase();
  const productId = record.productId.toLowerCase();
  const serialNumber = record.serialNumber;

  const sharedAcrossOtherEndpoint = discovered.some(
    (rec) =>
      Boolean(rec) &&
      typeof rec.path === "string" &&
      normalizeSerialPort(rec.path) !== normalizedSelected &&
      rec.vendorId?.toLowerCase() === vendorId &&
      rec.productId?.toLowerCase() === productId &&
      rec.serialNumber === serialNumber,
  );
  if (sharedAcrossOtherEndpoint) {
    return null;
  }

  return Object.freeze({
    vendorId,
    productId,
    serialNumber,
  });
}

function isStrictlyInsideDir(candidatePath: string, rootDir: string): boolean {
  const rel = path.relative(rootDir, candidatePath);
  return rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel);
}

function validateNonRootDirectory(projectDir: string): string {
  let validated: string;
  try {
    validated = validateProjectPath(projectDir);
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Invalid project directory.";
    throw new PlatformIOError(message, "INVALID_PROJECT_DIR", { projectDir });
  }

  const resolved = path.resolve(validated);
  if (resolved === path.parse(resolved).root) {
    throw new PlatformIOError(
      "Filesystem root directory is not allowed as projectDir.",
      "INVALID_PROJECT_DIR",
      { projectDir: resolved },
    );
  }

  return validated;
}

function assertNoSymlinkEscape(
  baseDir: string,
  segments: readonly string[],
): string {
  let current = baseDir;
  for (const segment of segments) {
    current = path.join(current, segment);
    if (fs.existsSync(current)) {
      const stat = fs.lstatSync(current);
      if (stat.isSymbolicLink()) {
        throw new PlatformIOError(
          `Serial log path segment must not be a symlink: ${current}`,
          "INVALID_LOG_PATH",
          { path: current },
        );
      }
      if (!stat.isDirectory()) {
        throw new PlatformIOError(
          `Serial log path segment is not a directory: ${current}`,
          "INVALID_LOG_PATH",
          { path: current },
        );
      }
    }
  }
  return current;
}

function resolveSafeSpoolLogDir(projectDir: string): string {
  const canonicalProjectDir = fs.realpathSync(
    validateNonRootDirectory(projectDir),
  );
  const targetDir = assertNoSymlinkEscape(canonicalProjectDir, [
    WORKSPACE_METADATA_DIR,
    LOGS_SUBDIR,
    SERIAL_LOGS_SUBDIR,
  ]);
  fs.mkdirSync(targetDir, { recursive: true });

  const realSerialDir = fs.realpathSync(targetDir);
  if (!isStrictlyInsideDir(realSerialDir, canonicalProjectDir)) {
    throw new PlatformIOError(
      "Serial log directory escapes the project workspace.",
      "INVALID_LOG_PATH",
      { serialLogDir: realSerialDir, projectDir: canonicalProjectDir },
    );
  }
  return realSerialDir;
}

function resolveSafeSpoolLogPath(
  projectDir: string,
  sessionId: string,
): string {
  if (
    !/^[a-zA-Z0-9._-]+$/.test(sessionId) ||
    sessionId === "." ||
    sessionId === ".."
  ) {
    throw new PlatformIOError(
      "Invalid serial session ID for spool log filename.",
      "INVALID_LOG_PATH",
      { sessionId },
    );
  }

  const realSerialDir = resolveSafeSpoolLogDir(projectDir);

  const spoolLogPath = path.join(realSerialDir, `${sessionId}.log`);
  if (fs.existsSync(spoolLogPath)) {
    const stat = fs.lstatSync(spoolLogPath);
    if (stat.isSymbolicLink() || !stat.isFile()) {
      throw new PlatformIOError(
        "Serial spool log target must be a regular file.",
        "INVALID_LOG_PATH",
        { spoolLogPath },
      );
    }
  } else {
    const fd = fs.openSync(
      spoolLogPath,
      fs.constants.O_CREAT | fs.constants.O_WRONLY | fs.constants.O_APPEND,
      0o600,
    );
    fs.closeSync(fd);
  }

  const realLogFile = fs.realpathSync(spoolLogPath);
  if (!isStrictlyInsideDir(realLogFile, realSerialDir)) {
    throw new PlatformIOError(
      "Serial spool log file escapes the serial log directory.",
      "INVALID_LOG_PATH",
      { spoolLogPath: realLogFile },
    );
  }

  return realLogFile;
}

/**
 * Unified single-owner serial session service managing direct serial sessions,
 * mid-soak USB-CDC auto-reconnect, bounded memory/power captures, redacted
 * workspace spool log teeing, pre-upload handoff, and clean shutdown.
 */
export class AgySerialService {
  readonly service: PolicySerialSessionService; // Underlying policy-bound serial session service
  readonly owner: SerialSessionOwner; // Single unforgeable owner principal for this process
  private readonly spoolIntervalMs: number;
  private readonly reconnectFastPollMs: number;
  private readonly reconnectSlowPollMs: number;
  private readonly reconnectFastWindowMs: number;
  private readonly reconnectTimeoutMs: number;
  private readonly customSleepFn?: (ms: number) => Promise<void>;
  private readonly isUploadLockedFn: (
    projectDir: string,
    port: string,
  ) => boolean;
  private readonly trackedSessions = new Map<string, TrackedSessionState>();

  /**
   * Constructs an `AgySerialService` with optional injected `service`, `owner`,
   * and mid-soak reconnect timing/lock overrides for isolated unit tests.
   *
   * @param options - Optional service, owner, spool sync, and reconnect overrides.
   */
  constructor(options: AgySerialServiceOptions = {}) {
    this.service =
      options.service ??
      new PolicySerialSessionService({ transport: createAgySerialTransport });
    this.owner = options.owner ?? this.service.sessions.createOwner();
    this.spoolIntervalMs =
      options.spoolIntervalMs ?? DEFAULT_SPOOL_SYNC_INTERVAL_MS;
    this.reconnectFastPollMs = Math.max(
      1,
      options.reconnectFastPollMs ?? DEFAULT_RECONNECT_FAST_POLL_MS,
    );
    this.reconnectSlowPollMs = Math.max(
      1,
      options.reconnectSlowPollMs ?? DEFAULT_RECONNECT_SLOW_POLL_MS,
    );
    this.reconnectFastWindowMs = Math.max(
      0,
      options.reconnectFastWindowMs ?? DEFAULT_RECONNECT_FAST_WINDOW_MS,
    );
    this.reconnectTimeoutMs = Math.max(
      0,
      options.reconnectTimeoutMs ?? DEFAULT_RECONNECT_TIMEOUT_MS,
    );
    this.customSleepFn = options.sleep;
    this.isUploadLockedFn = options.isUploadLocked ?? defaultIsUploadLocked;
  }

  /**
   * Executes an operation inside `service.run({ caller: { actor: "agent" } }, ...)`.
   *
   * @param fn - Async serial operation callback.
   * @returns Result resolved by `fn`.
   */
  runAsAgent<T>(fn: () => Promise<T>): Promise<T> {
    return this.service.run({ caller: { actor: "agent" } }, fn);
  }

  /**
   * Resolves the workspace spool log path for a tracked session, if known.
   *
   * @param sessionId - Active, reconnecting, or stopped serial session ID.
   * @returns Spool log file path or undefined.
   */
  getSpoolLogPath(sessionId: string): string | undefined {
    return this.trackedSessions.get(sessionId)?.spoolLogPath;
  }

  /**
   * Resolves the project workspace directory associated with an owned session.
   *
   * @param sessionId - Target serial session ID.
   * @returns Canonical project directory or undefined when unknown.
   */
  getSessionProjectDir(sessionId: string): string | undefined {
    const tracked = this.trackedSessions.get(sessionId);
    if (tracked) {
      return tracked.projectDir;
    }
    try {
      return this.service.sessions
        .list(this.owner)
        .find((session) => session.sessionId === sessionId)?.projectDir;
    } catch {
      return undefined;
    }
  }

  /**
   * Resolves the serial port path associated with an owned session.
   *
   * @param sessionId - Target serial session ID.
   * @returns Current serial port path or undefined when unknown.
   */
  getSessionPort(sessionId: string): string | undefined {
    const tracked = this.trackedSessions.get(sessionId);
    if (tracked) {
      return tracked.port;
    }
    try {
      return this.service.sessions
        .list(this.owner)
        .find((session) => session.sessionId === sessionId)?.path;
    } catch {
      return undefined;
    }
  }

  /**
   * Opens a serial session with native discovery, binds verified USB VID:PID+SER
   * identity when uniquely available, initializes its symlink-safe redacted spool
   * log file, and starts background tee synchronization.
   *
   * @param request - Target project directory, serial port path, baud rate, and optional autoReconnect flag.
   * @returns Enriched logical session metadata including `spoolLogPath` and `autoReconnect`.
   */
  async startSession(
    request: AgySerialStartRequest,
  ): Promise<AgySerialSessionInfo> {
    const validatedDir = validateNonRootDirectory(request.projectDir);
    resolveSafeSpoolLogDir(validatedDir);

    const baseRequest = stripAutoReconnect(request);
    const effectiveAutoReconnect = request.autoReconnect ?? true;

    const info = await this.runAsAgent(() =>
      this.service.startWithDiscovery(this.owner, {
        ...baseRequest,
        projectDir: validatedDir,
      }),
    );

    try {
      const canonicalProjectDir =
        info.projectDir || fs.realpathSync(validatedDir);
      const spoolLogPath = resolveSafeSpoolLogPath(
        canonicalProjectDir,
        info.sessionId,
      );

      const discovered = await this.runAsAgent(() =>
        this.service.listSerialDevices(canonicalProjectDir),
      ).catch(() => [] as readonly SerialDiscoveryRecord[]);
      const usbIdentity = resolveVerifiedUsbIdentity(info.path, discovered);

      const existing = this.trackedSessions.get(info.sessionId);
      if (existing) {
        this.clearSessionTimer(existing);
        existing.reconnectAbort?.abort();
      }

      const tracked: TrackedSessionState = {
        logicalSessionId: info.sessionId,
        backendSessionId: info.sessionId,
        ownedBackendIds: new Set<string>([info.sessionId]),
        projectDir: canonicalProjectDir,
        initialPort: info.path,
        port: info.path,
        startedAt: info.startedAt,
        request: {
          ...baseRequest,
          projectDir: canonicalProjectDir,
        },
        autoReconnect: effectiveAutoReconnect,
        usbIdentity,
        logicalState: info.state,
        reconnectCount: 0,
        spoolLogPath,
        logicalBuffer: new SerialSessionBuffer(request.buffer, false),
        activeBackendOpen: true,
        lastCleanupPending: info.cleanupPending,
        lastCleanupError: info.cleanupError,
        backendTeeCursor: 0,
        backendPartialFlushed: false,
        latestBackendPartial: "",
        stopRequested: false,
        syncInFlight: Promise.resolve(),
      };

      if (info.state === "open") {
        this.startSessionTimer(tracked);
      }

      this.trackedSessions.set(info.sessionId, tracked);
      await this.syncSpoolLog(info.sessionId);

      return this.projectSessionInfo(tracked);
    } catch (error) {
      const trackedEntry = this.trackedSessions.get(info.sessionId);
      if (trackedEntry) {
        trackedEntry.stopRequested = true;
        this.clearSessionTimer(trackedEntry);
        trackedEntry.reconnectAbort?.abort();
        this.trackedSessions.delete(info.sessionId);
      }
      await this.runAsAgent(() =>
        this.service.sessions.stop(this.owner, info.sessionId),
      ).catch(() => {});
      throw error;
    }
  }

  /**
   * Reads buffered lines for an owned session from its virtualized logical buffer
   * (preserving monotonic line cursors across mid-soak USB-CDC reconnects) and
   * flushes the session's spool log tee cursor.
   *
   * @param sessionId - Owned serial session ID.
   * @param options - Optional cursor, line/byte bounds, timeout, and pattern wait options.
   * @returns Logical serial buffer read snapshot plus reconnect metadata and `spoolLogPath`.
   */
  async readSession(
    sessionId: string,
    options: SerialReadOptions = {},
  ): Promise<AgySerialReadResult> {
    const entry = this.trackedSessions.get(sessionId);
    if (!entry) {
      const read = await this.runAsAgent(() =>
        this.service.sessions.read(this.owner, sessionId, options),
      );
      return {
        ...read,
        spoolLogPath: this.getSpoolLogPath(sessionId),
      };
    }

    await this.syncSpoolLog(sessionId);

    const timeoutMs = options.timeoutMs ?? 0;
    let logicalRead: SerialBufferRead;
    if (
      timeoutMs > 0 &&
      (entry.logicalState === "open" || entry.logicalState === "reconnecting")
    ) {
      const pumpIntervalMs = Math.max(5, Math.min(25, this.spoolIntervalMs));
      const pumpTimer = setInterval(() => {
        void this.syncSpoolLog(sessionId);
      }, pumpIntervalMs);
      pumpTimer.unref?.();
      try {
        logicalRead = await entry.logicalBuffer.read(options);
      } finally {
        clearInterval(pumpTimer);
      }
    } else {
      logicalRead = await entry.logicalBuffer.read(options);
    }

    const fallbackPartial =
      !logicalRead.moreAvailable && entry.logicalState === "open"
        ? entry.latestBackendPartial
        : "";
    const effectivePartial = logicalRead.partial || fallbackPartial;
    const effectiveReadStatus =
      logicalRead.readStatus === "empty" &&
      effectivePartial.length > 0 &&
      entry.logicalState === "open"
        ? "ready"
        : logicalRead.readStatus;

    return {
      ...logicalRead,
      redactionApplied: true,
      partial: effectivePartial,
      readStatus: effectiveReadStatus,
      state: entry.logicalState,
      autoReconnect: entry.autoReconnect,
      reconnectCount: entry.reconnectCount,
      ...(entry.lastDisconnectedAt
        ? { lastDisconnectedAt: entry.lastDisconnectedAt }
        : {}),
      spoolLogPath: entry.spoolLogPath,
    };
  }

  /**
   * Writes raw bytes or UTF-8 text to an owned open serial session inside `service.run`,
   * routing to the active reopened backend transport or rejecting with `SERIAL_RECONNECTING`
   * while a mid-soak reconnect is in progress.
   *
   * @param sessionId - Owned serial session ID.
   * @param payload - UTF-8 string or raw Buffer up to 64 KiB.
   * @returns Byte write confirmation from the serial transport.
   */
  async writeSession(
    sessionId: string,
    payload: string | Buffer,
  ): Promise<{ bytesWritten: number; drained: true; byteLength: number }> {
    const buffer =
      typeof payload === "string" ? Buffer.from(payload, "utf8") : payload;
    if (buffer.length > MAX_SERIAL_WRITE_BYTES) {
      throw new PlatformIOError(
        "Serial writes are limited to 64 KiB.",
        "SERIAL_WRITE_LIMIT",
      );
    }

    const entry = this.trackedSessions.get(sessionId);
    if (entry) {
      if (entry.activeBackendOpen) {
        await this.syncSpoolLog(sessionId);
      }
      if (entry.logicalState === "reconnecting") {
        throw new PlatformIOError(
          "Serial session is reconnecting after USB disconnect; retry once open.",
          "SERIAL_RECONNECTING",
          { sessionId, port: entry.port },
        );
      }
    }

    const targetBackendId = entry ? entry.backendSessionId : sessionId;
    const writeResult = await this.runAsAgent(() =>
      this.service.sessions.write(this.owner, targetBackendId, buffer),
    );
    return {
      ...writeResult,
      byteLength: buffer.length,
    };
  }

  /**
   * Stops a single owned serial session, cancels any active tee timer or mid-soak
   * reconnect loop immediately, and flushes all remaining redacted lines to its spool log.
   *
   * @param sessionId - Owned serial session ID.
   * @returns Terminal session metadata including `spoolLogPath`.
   */
  async stopSession(sessionId: string): Promise<AgySerialSessionInfo> {
    const entry = this.trackedSessions.get(sessionId);
    if (!entry) {
      const stopped = await this.runAsAgent(() =>
        this.service.sessions.stop(this.owner, sessionId),
      );
      return {
        ...stopped,
      };
    }

    entry.stopRequested = true;
    this.clearSessionTimer(entry);
    entry.reconnectAbort?.abort();
    if (entry.reconnectTask) {
      await entry.reconnectTask.catch(() => {});
    }

    const stoppedBackend = await this.runAsAgent(() =>
      this.service.sessions.stop(this.owner, entry.backendSessionId),
    ).catch(() => undefined);
    if (stoppedBackend) {
      entry.lastCleanupPending = stoppedBackend.cleanupPending;
      entry.lastCleanupError = stoppedBackend.cleanupError;
    }

    await this.syncSpoolLog(sessionId);

    entry.activeBackendOpen = false;
    entry.logicalState = "stopped";
    entry.logicalBuffer.close("stopped");

    return this.projectSessionInfo(entry, stoppedBackend);
  }

  /**
   * Stops all active or reconnecting sessions owned by this service via
   * `sessions.stopAll(owner)` (preserving owner validity for subsequent operations),
   * aborts all reconnect loops, cancels tee timers, and flushes every tracked spool log.
   *
   * @returns Deduplicated array of terminal session descriptors.
   */
  async stopAllSessions(): Promise<AgySerialSessionInfo[]> {
    for (const entry of this.trackedSessions.values()) {
      entry.stopRequested = true;
      this.clearSessionTimer(entry);
      entry.reconnectAbort?.abort();
    }

    await Promise.allSettled(
      [...this.trackedSessions.values()].map(
        (entry) => entry.reconnectTask ?? Promise.resolve(),
      ),
    );

    const stoppedList = await this.runAsAgent(() =>
      this.service.sessions.stopAll(this.owner),
    );
    const stoppedById = new Map<string, SerialSessionInfo>(
      stoppedList.map((info) => [info.sessionId, info]),
    );

    await Promise.allSettled(
      [...this.trackedSessions.keys()].map((id) => this.syncSpoolLog(id)),
    );

    const allOwnedBackendIds = new Set<string>();
    const results: AgySerialSessionInfo[] = [];

    for (const entry of this.trackedSessions.values()) {
      for (const backendId of entry.ownedBackendIds) {
        allOwnedBackendIds.add(backendId);
      }
      entry.activeBackendOpen = false;
      entry.logicalState = "stopped";
      entry.logicalBuffer.close("stopped");
      results.push(
        this.projectSessionInfo(entry, stoppedById.get(entry.backendSessionId)),
      );
    }

    for (const rawInfo of stoppedList) {
      if (!allOwnedBackendIds.has(rawInfo.sessionId)) {
        results.push({ ...rawInfo });
      }
    }

    return results;
  }

  /**
   * Stops any open or reconnecting tracked sessions matching `filter.port`
   * (current or initial canonical port) or `filter.projectDir` so OS `flock`
   * and `DeviceLeaseStore` custody release cleanly prior to USB flashing.
   *
   * @param filter - Optional target projectDir and/or serial port filter.
   * @returns Array of stopped logical session descriptors.
   */
  async stopSessionsForUpload(filter?: {
    projectDir?: string;
    port?: string;
  }): Promise<AgySerialSessionInfo[]> {
    for (const entry of this.trackedSessions.values()) {
      if (entry.activeBackendOpen) {
        await this.syncSpoolLog(entry.logicalSessionId).catch(() => {});
      }
    }

    const trimmedPort = filter?.port?.trim();
    const targetPort = trimmedPort
      ? normalizeSerialPort(trimmedPort)
      : undefined;

    let targetDir: string | undefined;
    const trimmedDir = filter?.projectDir?.trim();
    if (trimmedDir) {
      try {
        const validated = validateNonRootDirectory(trimmedDir);
        targetDir = fs.existsSync(validated)
          ? fs.realpathSync(validated)
          : path.resolve(validated);
      } catch {
        targetDir = fs.existsSync(trimmedDir)
          ? fs.realpathSync(trimmedDir)
          : path.resolve(trimmedDir);
      }
    }

    const matchedIds: string[] = [];
    for (const entry of this.trackedSessions.values()) {
      if (
        entry.logicalState !== "open" &&
        entry.logicalState !== "reconnecting"
      ) {
        continue;
      }
      const matchesFilter = targetPort
        ? normalizeSerialPort(entry.port) === targetPort ||
          normalizeSerialPort(entry.initialPort) === targetPort
        : targetDir
          ? entry.projectDir === targetDir
          : true;
      if (matchesFilter) {
        matchedIds.push(entry.logicalSessionId);
      }
    }

    const stopped: AgySerialSessionInfo[] = [];
    for (const logicalId of matchedIds) {
      stopped.push(await this.stopSession(logicalId));
    }
    return stopped;
  }

  /**
   * Lists owned serial sessions inside `service.run`, scoped to `projectDir`
   * when provided, projecting one unified descriptor per tracked logical session
   * across mid-soak backend re-opens.
   *
   * @param projectDir - Optional workspace directory to filter and policy-scope listing.
   * @returns Array of enriched logical session descriptors.
   */
  async listSessions(projectDir?: string): Promise<AgySerialSessionInfo[]> {
    for (const entry of this.trackedSessions.values()) {
      if (entry.activeBackendOpen) {
        await this.syncSpoolLog(entry.logicalSessionId).catch(() => {});
      }
    }

    let canonicalFilterDir: string | undefined;
    const rawSessions = await this.runAsAgent(async () => {
      if (projectDir !== undefined) {
        const validated = validateNonRootDirectory(projectDir);
        canonicalFilterDir = fs.realpathSync.native(validated);
        return this.service.listSessions(this.owner, validated);
      }
      return this.service.sessions.list(this.owner);
    });

    const rawById = new Map<string, SerialSessionInfo>(
      rawSessions.map((info) => [info.sessionId, info]),
    );
    const allOwnedBackendIds = new Set<string>();
    for (const entry of this.trackedSessions.values()) {
      for (const backendId of entry.ownedBackendIds) {
        allOwnedBackendIds.add(backendId);
      }
    }

    const projected: AgySerialSessionInfo[] = [];
    for (const rawInfo of rawSessions) {
      if (!allOwnedBackendIds.has(rawInfo.sessionId)) {
        projected.push({ ...rawInfo });
      }
    }

    for (const entry of this.trackedSessions.values()) {
      if (
        canonicalFilterDir !== undefined &&
        entry.projectDir !== canonicalFilterDir
      ) {
        continue;
      }
      projected.push(
        this.projectSessionInfo(entry, rawById.get(entry.backendSessionId)),
      );
    }

    return projected;
  }

  /**
   * Executes a bounded one-shot serial capture inside `service.run` (without
   * long-lived `autoReconnect`) and persists the captured redacted lines to a workspace spool log.
   *
   * @param request - Target project directory, port, and baud rate.
   * @param input - Duration, until pattern, and max_lines options.
   * @returns Bounded capture result, session info, and spool log path.
   */
  async captureOnce(
    request: AgySerialStartRequest,
    input: z.input<typeof MonitorCaptureSchema> = {},
  ): Promise<AgySerialCaptureOnceResult> {
    const validatedDir = validateNonRootDirectory(request.projectDir);
    const baseRequest = stripAutoReconnect(request);
    const { result, session } = await this.runAsAgent(() =>
      this.service.captureMonitorOnce(
        this.owner,
        { ...baseRequest, projectDir: validatedDir },
        input,
      ),
    );
    const spoolLogPath = resolveSafeSpoolLogPath(
      session.projectDir || validatedDir,
      session.sessionId,
    );
    const redactedLines = result.lines.map((line) => redactSecretsInText(line));
    if (redactedLines.length > 0) {
      const chunk = `${redactedLines.join("\n")}\n`;
      fs.appendFileSync(spoolLogPath, chunk, "utf8");
      portalEvents.emitSerialLog(session.path, chunk, session.sessionId);
    }
    return {
      result: {
        ...result,
        lines: redactedLines,
        partial: result.partial
          ? redactSecretsInText(result.partial)
          : result.partial,
      },
      session: { ...session, autoReconnect: false, reconnectCount: 0, spoolLogPath },
      spoolLogPath,
    };
  }

  /**
   * Collects bounded memory telemetry from an active owned session inside `service.run`,
   * routing through the active backend session or rejecting with `SERIAL_RECONNECTING`.
   *
   * @param sessionId - Owned serial session ID.
   * @param input - Memory capture parameters.
   * @param signal - Optional cancellation signal.
   * @returns Memory telemetry report.
   */
  async captureMemory(
    sessionId: string,
    input: Parameters<typeof captureSessionMemory>[3] = {},
    signal?: AbortSignal,
  ) {
    const entry = this.trackedSessions.get(sessionId);
    if (entry) {
      if (entry.activeBackendOpen) {
        await this.syncSpoolLog(sessionId);
      }
      if (entry.logicalState === "reconnecting") {
        throw new PlatformIOError(
          "Serial session is reconnecting after USB disconnect; retry once open.",
          "SERIAL_RECONNECTING",
          { sessionId, port: entry.port },
        );
      }
    }
    const targetBackendId = entry ? entry.backendSessionId : sessionId;
    return this.runAsAgent(() =>
      this.service.captureMemory(this.owner, targetBackendId, input, signal),
    );
  }

  /**
   * Executes a one-shot bounded serial memory telemetry capture inside `service.run`.
   *
   * @param request - Target project directory, port, and baud rate.
   * @param input - Memory capture parameters.
   * @param signal - Optional cancellation signal.
   * @returns Memory telemetry report.
   */
  captureMemoryOnce(
    request: AgySerialStartRequest,
    input: Parameters<typeof captureSessionMemory>[3] = {},
    signal?: AbortSignal,
  ) {
    const validatedDir = validateNonRootDirectory(request.projectDir);
    const baseRequest = stripAutoReconnect(request);
    return this.runAsAgent(() =>
      this.service.captureMemoryOnce(
        this.owner,
        { ...baseRequest, projectDir: validatedDir },
        input,
        signal,
      ),
    );
  }

  /**
   * Collects bounded serial power telemetry from an active owned session inside `service.run`,
   * routing through the active backend session or rejecting with `SERIAL_RECONNECTING`.
   *
   * @param sessionId - Owned serial session ID.
   * @param input - Power capture parameters.
   * @param signal - Optional cancellation signal.
   * @returns Power telemetry report.
   */
  async capturePower(
    sessionId: string,
    input: z.input<typeof PowerCaptureSchema> = {},
    signal?: AbortSignal,
  ) {
    const entry = this.trackedSessions.get(sessionId);
    if (entry) {
      if (entry.activeBackendOpen) {
        await this.syncSpoolLog(sessionId);
      }
      if (entry.logicalState === "reconnecting") {
        throw new PlatformIOError(
          "Serial session is reconnecting after USB disconnect; retry once open.",
          "SERIAL_RECONNECTING",
          { sessionId, port: entry.port },
        );
      }
    }
    const targetBackendId = entry ? entry.backendSessionId : sessionId;
    return this.runAsAgent(() =>
      this.service.capturePower(this.owner, targetBackendId, input, signal),
    );
  }

  /**
   * Executes a one-shot bounded serial power telemetry capture inside `service.run`.
   *
   * @param request - Target project directory, port, and baud rate.
   * @param input - Power capture parameters.
   * @param signal - Optional cancellation signal.
   * @returns Power telemetry report.
   */
  capturePowerOnce(
    request: AgySerialStartRequest,
    input: z.input<typeof PowerCaptureSchema> = {},
    signal?: AbortSignal,
  ) {
    const validatedDir = validateNonRootDirectory(request.projectDir);
    const baseRequest = stripAutoReconnect(request);
    return this.runAsAgent(() =>
      this.service.capturePowerOnce(
        this.owner,
        { ...baseRequest, projectDir: validatedDir },
        input,
        signal,
      ),
    );
  }

  /**
   * Synchronizes unread redacted lines from `backendTeeCursor` for `sessionId` into
   * the session's `logicalBuffer`, `<projectDir>/.pio-mcp-workspace/logs/serial/<sessionId>.log`,
   * and `portalEvents`. Serialized per session to prevent duplicate writes across concurrent callers.
   *
   * @param sessionId - Tracked logical serial session ID.
   */
  async syncSpoolLog(sessionId: string): Promise<void> {
    const entry = this.trackedSessions.get(sessionId);
    if (!entry) {
      return;
    }

    const nextSync = entry.syncInFlight.then(
      () => this.runAsAgent(() => this.flushSpoolUnlocked(entry)),
      () => this.runAsAgent(() => this.flushSpoolUnlocked(entry)),
    );
    entry.syncInFlight = nextSync.catch(() => {});
    await nextSync;
  }

  private startSessionTimer(entry: TrackedSessionState): void {
    this.clearSessionTimer(entry);
    entry.timer = setInterval(() => {
      void this.syncSpoolLog(entry.logicalSessionId);
    }, this.spoolIntervalMs);
    entry.timer.unref?.();
  }

  private clearSessionTimer(entry: TrackedSessionState): void {
    if (entry.timer) {
      clearInterval(entry.timer);
      entry.timer = undefined;
    }
  }

  private appendLogicalLines(
    entry: TrackedSessionState,
    redactedLines: readonly string[],
  ): void {
    if (redactedLines.length === 0) {
      return;
    }
    const textChunk = `${redactedLines.join("\n")}\n`;
    entry.logicalBuffer.append(Buffer.from(textChunk, "utf8"));
    fs.appendFileSync(entry.spoolLogPath, textChunk, "utf8");
    portalEvents.emitSerialLog(entry.port, textChunk, entry.logicalSessionId);
  }

  private projectSessionInfo(
    entry: TrackedSessionState,
    backendInfo?: SerialSessionInfo,
  ): AgySerialSessionInfo {
    if (backendInfo) {
      entry.lastCleanupPending = backendInfo.cleanupPending;
      entry.lastCleanupError = backendInfo.cleanupError;
    }
    const meta = entry.logicalBuffer.metadata();
    return {
      linesBuffered: meta.linesBuffered,
      nextCursor: meta.nextCursor,
      bytesReceived: meta.bytesReceived,
      sessionId: entry.logicalSessionId,
      projectDir: entry.projectDir,
      path: entry.port,
      baudRate: entry.request.baudRate,
      startedAt: entry.startedAt,
      state: entry.logicalState,
      cleanupPending:
        entry.logicalState === "reconnecting" ? false : entry.lastCleanupPending,
      ...(entry.lastCleanupError !== undefined
        ? { cleanupError: entry.lastCleanupError }
        : {}),
      autoReconnect: entry.autoReconnect,
      reconnectCount: entry.reconnectCount,
      ...(entry.lastDisconnectedAt !== undefined
        ? { lastDisconnectedAt: entry.lastDisconnectedAt }
        : {}),
      spoolLogPath: entry.spoolLogPath,
    };
  }

  private cancellableSleep(ms: number, signal: AbortSignal): Promise<void> {
    if (signal.aborted || ms <= 0) {
      return Promise.resolve();
    }
    return new Promise<void>((resolve) => {
      let settled = false;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const finish = () => {
        if (settled) {
          return;
        }
        settled = true;
        if (timer !== undefined) {
          clearTimeout(timer);
          timer = undefined;
        }
        signal.removeEventListener("abort", finish);
        resolve();
      };
      signal.addEventListener("abort", finish, { once: true });
      if (this.customSleepFn) {
        this.customSleepFn(ms).then(finish, finish);
      } else {
        timer = setTimeout(finish, ms);
        timer.unref?.();
      }
    });
  }

  private async flushSpoolUnlocked(entry: TrackedSessionState): Promise<void> {
    if (
      (entry.logicalState === "reconnecting" ||
        entry.logicalState === "stopped") &&
      !entry.activeBackendOpen
    ) {
      return;
    }
    if (!entry.activeBackendOpen) {
      return;
    }

    for (let page = 0; page < MAX_SPOOL_SYNC_PAGES; page++) {
      let read: SerialBufferRead | undefined;
      try {
        read = await this.service.sessions.read(
          this.owner,
          entry.backendSessionId,
          {
            cursor: entry.backendTeeCursor,
            maxLines: SPOOL_READ_PAGE_LINES,
            timeoutMs: 0,
          },
        );
      } catch {
        this.clearSessionTimer(entry);
        return;
      }

      if (!read || !Array.isArray(read.lines)) {
        return;
      }

      const chunksToWrite: string[] = [];
      if (read.lines.length > 0) {
        for (const line of read.lines) {
          chunksToWrite.push(redactSecretsInText(line));
        }
        if (
          typeof read.cursor === "number" &&
          read.cursor > entry.backendTeeCursor
        ) {
          entry.backendTeeCursor = read.cursor;
        } else {
          entry.backendTeeCursor += read.lines.length;
        }
      }

      const isTerminal = read.state !== "open";
      entry.latestBackendPartial =
        !isTerminal &&
        typeof read.partial === "string" &&
        read.partial.length > 0 &&
        !read.moreAvailable
          ? redactSecretsInText(read.partial)
          : "";

      if (
        isTerminal &&
        !entry.backendPartialFlushed &&
        typeof read.partial === "string" &&
        read.partial.length > 0 &&
        !read.moreAvailable
      ) {
        chunksToWrite.push(redactSecretsInText(read.partial));
        entry.backendPartialFlushed = true;
        entry.latestBackendPartial = "";
      }

      if (chunksToWrite.length > 0) {
        this.appendLogicalLines(entry, chunksToWrite);
      }

      if (isTerminal && !read.moreAvailable) {
        this.clearSessionTimer(entry);
        entry.activeBackendOpen = false;

        if (entry.stopRequested) {
          entry.logicalState = "stopped";
          entry.logicalBuffer.close("stopped");
          return;
        }

        if (
          entry.autoReconnect &&
          (read.state === "disconnected" || read.state === "error")
        ) {
          await this.beginAutoReconnect(entry, entry.backendSessionId);
          return;
        }

        entry.logicalState = read.state;
        const closeState =
          read.state === "error"
            ? "error"
            : read.state === "disconnected"
              ? "disconnected"
              : "stopped";
        entry.logicalBuffer.close(closeState, read.error);
        return;
      }

      if (!read.moreAvailable || read.lines.length === 0) {
        return;
      }
    }
  }

  private async beginAutoReconnect(
    entry: TrackedSessionState,
    deadBackendId: string,
  ): Promise<void> {
    if (entry.reconnectTask || entry.stopRequested) {
      return;
    }

    entry.activeBackendOpen = false;
    entry.logicalState = "reconnecting";
    entry.lastDisconnectedAt = new Date().toISOString();

    const stoppedDead = await this.service.sessions
      .stop(this.owner, deadBackendId)
      .catch(() => undefined);
    if (stoppedDead) {
      entry.lastCleanupPending = stoppedDead.cleanupPending;
      entry.lastCleanupError = stoppedDead.cleanupError;
    } else {
      entry.lastCleanupPending = false;
    }

    if (entry.stopRequested) {
      entry.logicalState = "stopped";
      entry.logicalBuffer.close("stopped");
      return;
    }

    this.appendLogicalLines(entry, [
      redactSecretsInText(
        `--- [pio-serial] USB-CDC disconnected (${entry.port}); waiting for device to re-enumerate ---`,
      ),
    ]);

    const abortController = new AbortController();
    entry.reconnectAbort = abortController;

    const task = this.runReconnectLoop(entry, abortController).finally(() => {
      if (entry.reconnectTask === task) {
        entry.reconnectTask = undefined;
      }
      if (entry.reconnectAbort === abortController) {
        entry.reconnectAbort = undefined;
      }
    });
    entry.reconnectTask = task;
  }

  private async runReconnectLoop(
    entry: TrackedSessionState,
    abortController: AbortController,
  ): Promise<void> {
    const startWallMs = Date.now();
    let simulatedElapsedMs = 0;
    let elapsedMs = 0;

    while (
      !entry.stopRequested &&
      !abortController.signal.aborted &&
      elapsedMs < this.reconnectTimeoutMs
    ) {
      const basePollMs =
        elapsedMs < this.reconnectFastWindowMs
          ? this.reconnectFastPollMs
          : this.reconnectSlowPollMs;
      const pollDelay = Math.max(
        1,
        Math.min(basePollMs, this.reconnectTimeoutMs - elapsedMs),
      );
      await this.cancellableSleep(pollDelay, abortController.signal);
      simulatedElapsedMs += pollDelay;
      elapsedMs = Math.max(Date.now() - startWallMs, simulatedElapsedMs);

      if (entry.stopRequested || abortController.signal.aborted) {
        break;
      }

      const currentLocked = this.isUploadLockedFn(entry.projectDir, entry.port);
      const initialLocked =
        normalizeSerialPort(entry.initialPort) !==
        normalizeSerialPort(entry.port)
          ? this.isUploadLockedFn(entry.projectDir, entry.initialPort)
          : false;
      if (currentLocked || initialLocked) {
        continue;
      }

      const discovered = await this.runAsAgent(() =>
        this.service.listSerialDevices(entry.projectDir),
      ).catch(() => null);
      if (entry.stopRequested || abortController.signal.aborted) {
        break;
      }
      if (!discovered || discovered.length === 0) {
        elapsedMs = Math.max(Date.now() - startWallMs, simulatedElapsedMs);
        continue;
      }

      let candidatePath: string;
      if (entry.usbIdentity !== null) {
        const usbIdentity = entry.usbIdentity;
        const matches = discovered.filter(
          (rec) =>
            Boolean(rec) &&
            typeof rec.path === "string" &&
            rec.vendorId?.toLowerCase() === usbIdentity.vendorId &&
            rec.productId?.toLowerCase() === usbIdentity.productId &&
            rec.serialNumber === usbIdentity.serialNumber,
        );
        if (matches.length > 1) {
          this.appendLogicalLines(entry, [
            redactSecretsInText(
              "--- [pio-serial] Reconnect aborted: ambiguous duplicate USB serial identity ---",
            ),
          ]);
          entry.logicalState = "disconnected";
          entry.logicalBuffer.close(
            "disconnected",
            "Ambiguous USB serial identity during reconnect.",
          );
          return;
        }
        if (matches.length === 0) {
          elapsedMs = Math.max(Date.now() - startWallMs, simulatedElapsedMs);
          continue;
        }
        candidatePath = matches[0]!.path;
      } else {
        const matched = discovered.find(
          (rec) =>
            Boolean(rec) &&
            typeof rec.path === "string" &&
            normalizeSerialPort(rec.path) ===
              normalizeSerialPort(entry.initialPort),
        );
        if (!matched) {
          elapsedMs = Math.max(Date.now() - startWallMs, simulatedElapsedMs);
          continue;
        }
        candidatePath = matched.path;
      }

      if (entry.stopRequested || abortController.signal.aborted) {
        break;
      }
      if (this.isUploadLockedFn(entry.projectDir, candidatePath)) {
        elapsedMs = Math.max(Date.now() - startWallMs, simulatedElapsedMs);
        continue;
      }

      try {
        const reopened = await this.runAsAgent(() =>
          this.service.startWithDiscovery(this.owner, {
            ...entry.request,
            projectDir: entry.projectDir,
            path: candidatePath,
          }),
        );
        if (entry.stopRequested || abortController.signal.aborted) {
          await this.runAsAgent(() =>
            this.service.sessions.stop(this.owner, reopened.sessionId),
          ).catch(() => {});
          return;
        }

        entry.ownedBackendIds.add(reopened.sessionId);
        entry.backendSessionId = reopened.sessionId;
        entry.backendTeeCursor = 0;
        entry.backendPartialFlushed = false;
        entry.latestBackendPartial = "";
        entry.port = reopened.path;
        entry.activeBackendOpen = true;
        entry.lastCleanupPending = reopened.cleanupPending;
        entry.lastCleanupError = reopened.cleanupError;
        entry.reconnectCount += 1;
        entry.logicalState = reopened.state;

        const reconnectedAfterMs = Math.max(
          Date.now() - startWallMs,
          simulatedElapsedMs,
        );
        this.appendLogicalLines(entry, [
          redactSecretsInText(
            `--- [pio-serial] Reconnected on ${reopened.path} (+${Math.round(reconnectedAfterMs)}ms, attempt #${entry.reconnectCount}) ---`,
          ),
        ]);

        if (reopened.state === "open") {
          this.startSessionTimer(entry);
        }
        await this.syncSpoolLog(entry.logicalSessionId).catch(() => {});
        return;
      } catch {
        elapsedMs = Math.max(Date.now() - startWallMs, simulatedElapsedMs);
        continue;
      }
    }

    if (!entry.stopRequested && !abortController.signal.aborted) {
      this.appendLogicalLines(entry, [
        redactSecretsInText(
          `--- [pio-serial] Reconnect timed out after ${this.reconnectTimeoutMs}ms ---`,
        ),
      ]);
      entry.logicalState = "disconnected";
      entry.logicalBuffer.close(
        "disconnected",
        "Serial device did not re-enumerate before timeout.",
      );
    }
  }
}

/**
 * Default process-wide `AgySerialService` singleton shared across serial tools,
 * firmware flashing, telemetry profiling, and server shutdown.
 */
export const agySerialService = new AgySerialService();

/**
 * Returns the process-wide `AgySerialService` singleton.
 *
 * @returns Shared `AgySerialService` instance.
 */
export function getAgySerialService(): AgySerialService {
  return agySerialService;
}
