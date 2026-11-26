/**
 * Antigravity Unified Serial Session Service
 * Provides a single process-wide `PolicySerialSessionService` and unforgeable
 * `SerialSessionOwner` shared across `pio_serial_monitor`, `pio_serial_write`,
 * `pio_telemetry_profile`, and server shutdown so tools never contend on
 * separate DeviceLeaseStore owners. Every service operation runs inside
 * `service.run({ caller: { actor: "agent" } }, ...)`, and output lines are
 * redacted and teed cleanly into `<projectDir>/.pio-mcp-workspace/logs/serial/<sessionId>.log`
 * and `portalEvents.emitSerialLog`.
 *
 * Provides:
 * - AgySerialStartRequest: Request payload for starting a serial session.
 * - AgySerialSessionInfo: SerialSessionInfo enriched with optional spoolLogPath.
 * - AgySerialReadResult: SerialBufferRead enriched with optional spoolLogPath.
 * - AgySerialCaptureOnceResult: Result returned by one-shot monitor capture.
 * - AgySerialServiceOptions: Dependency injection options for unit testing.
 * - AgySerialService: Unified single-owner serial service and spool log tee manager.
 * - agySerialService: Process-wide default AgySerialService singleton.
 * - getAgySerialService: Returns the process-wide AgySerialService singleton.
 */

import fs from "node:fs";
import path from "node:path";
import type { z } from "zod";
import { portalEvents } from "../../api/events.js";
import { redactSecretsInText } from "../../core/policy/redact.js";
import type { captureSessionMemory } from "../../core/serial/memory-capture.js";
import type { PowerCaptureSchema } from "../../core/serial/power-capture.js";
import type {
  SerialBufferRead,
  SerialReadOptions,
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
import { validateProjectPath } from "../../utils/validation.js";

const WORKSPACE_METADATA_DIR = ".pio-mcp-workspace";
const LOGS_SUBDIR = "logs";
const SERIAL_LOGS_SUBDIR = "serial";
const DEFAULT_SPOOL_SYNC_INTERVAL_MS = 250;
const SPOOL_READ_PAGE_LINES = 500;
const MAX_SPOOL_SYNC_PAGES = 20;
const MAX_SERIAL_WRITE_BYTES = 65536;

/**
 * Request shape accepted by `AgySerialService.startSession` and one-shot captures.
 */
export type AgySerialStartRequest = Omit<
  SerialSessionRequest,
  "resource" | "additionalResources" | "revalidateEndpoint"
>;

/**
 * Serial session descriptor enriched with its workspace spool log path.
 */
export interface AgySerialSessionInfo extends SerialSessionInfo {
  spoolLogPath?: string; // Redacted workspace spool file path when tracked
}

/**
 * Serial buffer read result enriched with the session's workspace spool log path.
 */
export interface AgySerialReadResult extends SerialBufferRead {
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
}

interface TrackedSessionState {
  sessionId: string;
  projectDir: string;
  port: string;
  spoolLogPath: string;
  teeCursor: number;
  partialFlushed: boolean;
  timer?: ReturnType<typeof setInterval>;
  syncInFlight: Promise<void>;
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
  const canonicalProjectDir = fs.realpathSync(validateNonRootDirectory(projectDir));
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

function resolveSafeSpoolLogPath(projectDir: string, sessionId: string): string {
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
 * bounded memory/power captures, redacted workspace spool log teeing, and clean shutdown.
 */
export class AgySerialService {
  readonly service: PolicySerialSessionService; // Underlying policy-bound serial session service
  readonly owner: SerialSessionOwner; // Single unforgeable owner principal for this process
  private readonly spoolIntervalMs: number;
  private readonly trackedSessions = new Map<string, TrackedSessionState>();

  /**
   * Constructs an `AgySerialService` with optional injected `service` and `owner`
   * for isolated unit tests.
   *
   * @param options - Optional service, owner, and spool sync interval overrides.
   */
  constructor(options: AgySerialServiceOptions = {}) {
    this.service = options.service ?? new PolicySerialSessionService();
    this.owner = options.owner ?? this.service.sessions.createOwner();
    this.spoolIntervalMs =
      options.spoolIntervalMs ?? DEFAULT_SPOOL_SYNC_INTERVAL_MS;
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
   * @param sessionId - Active or recently stopped serial session ID.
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
   * Opens a serial session with native discovery, initializes its symlink-safe
   * redacted spool log file, and starts background tee synchronization.
   *
   * @param request - Target project directory, serial port path, and baud rate.
   * @returns Enriched session metadata including `spoolLogPath`.
   */
  async startSession(
    request: AgySerialStartRequest,
  ): Promise<AgySerialSessionInfo> {
    const validatedDir = validateNonRootDirectory(request.projectDir);
    resolveSafeSpoolLogDir(validatedDir);

    const info = await this.runAsAgent(() =>
      this.service.startWithDiscovery(this.owner, {
        ...request,
        projectDir: validatedDir,
      }),
    );

    try {
      const spoolLogPath = resolveSafeSpoolLogPath(
        info.projectDir || validatedDir,
        info.sessionId,
      );

      const existing = this.trackedSessions.get(info.sessionId);
      if (existing) {
        this.clearSessionTimer(existing);
      }

      const tracked: TrackedSessionState = {
        sessionId: info.sessionId,
        projectDir: info.projectDir || validatedDir,
        port: info.path,
        spoolLogPath,
        teeCursor: 0,
        partialFlushed: false,
        syncInFlight: Promise.resolve(),
      };

      if (info.state === "open") {
        tracked.timer = setInterval(() => {
          void this.syncSpoolLog(info.sessionId);
        }, this.spoolIntervalMs);
        tracked.timer.unref?.();
      }

      this.trackedSessions.set(info.sessionId, tracked);
      await this.syncSpoolLog(info.sessionId);

      return {
        ...info,
        spoolLogPath,
      };
    } catch (error) {
      const trackedEntry = this.trackedSessions.get(info.sessionId);
      if (trackedEntry) {
        this.clearSessionTimer(trackedEntry);
        this.trackedSessions.delete(info.sessionId);
      }
      await this.runAsAgent(() =>
        this.service.sessions.stop(this.owner, info.sessionId),
      ).catch(() => {});
      throw error;
    }
  }

  /**
   * Reads buffered lines for an owned session inside `service.run` and flushes
   * the session's independent spool log tee cursor synchronously.
   *
   * @param sessionId - Owned serial session ID.
   * @param options - Optional cursor, line/byte bounds, timeout, and pattern wait options.
   * @returns Serial buffer read snapshot plus `spoolLogPath`.
   */
  async readSession(
    sessionId: string,
    options: SerialReadOptions = {},
  ): Promise<AgySerialReadResult> {
    const read = await this.runAsAgent(() =>
      this.service.sessions.read(this.owner, sessionId, options),
    );
    await this.syncSpoolLog(sessionId);
    return {
      ...read,
      spoolLogPath: this.getSpoolLogPath(sessionId),
    };
  }

  /**
   * Writes raw bytes or UTF-8 text to an owned open serial session inside `service.run`.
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
    const writeResult = await this.runAsAgent(() =>
      this.service.sessions.write(this.owner, sessionId, buffer),
    );
    return {
      ...writeResult,
      byteLength: buffer.length,
    };
  }

  /**
   * Stops a single owned serial session, cancels its tee timer, and flushes all
   * remaining redacted lines to its spool log file.
   *
   * @param sessionId - Owned serial session ID.
   * @returns Terminal session metadata including `spoolLogPath`.
   */
  async stopSession(sessionId: string): Promise<AgySerialSessionInfo> {
    const entry = this.trackedSessions.get(sessionId);
    if (entry) {
      this.clearSessionTimer(entry);
    }
    const stopped = await this.runAsAgent(() =>
      this.service.sessions.stop(this.owner, sessionId),
    );
    await this.syncSpoolLog(sessionId);
    return {
      ...stopped,
      spoolLogPath: entry?.spoolLogPath,
    };
  }

  /**
   * Stops all active sessions owned by this service via `sessions.stopAll(owner)`
   * (preserving owner validity for subsequent operations), cancels all tee timers,
   * and flushes every tracked spool log.
   *
   * @returns Array of terminal session descriptors.
   */
  async stopAllSessions(): Promise<AgySerialSessionInfo[]> {
    for (const entry of this.trackedSessions.values()) {
      this.clearSessionTimer(entry);
    }
    const stoppedList = await this.runAsAgent(() =>
      this.service.sessions.stopAll(this.owner),
    );
    await Promise.allSettled(
      [...this.trackedSessions.keys()].map((id) => this.syncSpoolLog(id)),
    );
    return stoppedList.map((info) => ({
      ...info,
      spoolLogPath: this.trackedSessions.get(info.sessionId)?.spoolLogPath,
    }));
  }

  /**
   * Lists owned serial sessions inside `service.run`, scoped to `projectDir`
   * when provided.
   *
   * @param projectDir - Optional workspace directory to filter and policy-scope listing.
   * @returns Array of enriched session descriptors.
   */
  async listSessions(projectDir?: string): Promise<AgySerialSessionInfo[]> {
    const sessions = await this.runAsAgent(async () => {
      if (projectDir !== undefined) {
        const validated = validateNonRootDirectory(projectDir);
        return this.service.listSessions(this.owner, validated);
      }
      return this.service.sessions.list(this.owner);
    });
    return sessions.map((info) => ({
      ...info,
      spoolLogPath: this.trackedSessions.get(info.sessionId)?.spoolLogPath,
    }));
  }

  /**
   * Executes a bounded one-shot serial capture inside `service.run` and persists
   * the captured redacted lines to a workspace spool log.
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
    const { result, session } = await this.runAsAgent(() =>
      this.service.captureMonitorOnce(
        this.owner,
        { ...request, projectDir: validatedDir },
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
      session: { ...session, spoolLogPath },
      spoolLogPath,
    };
  }

  /**
   * Collects bounded memory telemetry from an active owned session inside `service.run`.
   *
   * @param sessionId - Owned serial session ID.
   * @param input - Memory capture parameters.
   * @param signal - Optional cancellation signal.
   * @returns Memory telemetry report.
   */
  captureMemory(
    sessionId: string,
    input: Parameters<typeof captureSessionMemory>[3] = {},
    signal?: AbortSignal,
  ) {
    return this.runAsAgent(() =>
      this.service.captureMemory(this.owner, sessionId, input, signal),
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
    return this.runAsAgent(() =>
      this.service.captureMemoryOnce(
        this.owner,
        { ...request, projectDir: validatedDir },
        input,
        signal,
      ),
    );
  }

  /**
   * Collects bounded serial power telemetry from an active owned session inside `service.run`.
   *
   * @param sessionId - Owned serial session ID.
   * @param input - Power capture parameters.
   * @param signal - Optional cancellation signal.
   * @returns Power telemetry report.
   */
  capturePower(
    sessionId: string,
    input: z.input<typeof PowerCaptureSchema> = {},
    signal?: AbortSignal,
  ) {
    return this.runAsAgent(() =>
      this.service.capturePower(this.owner, sessionId, input, signal),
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
    return this.runAsAgent(() =>
      this.service.capturePowerOnce(
        this.owner,
        { ...request, projectDir: validatedDir },
        input,
        signal,
      ),
    );
  }

  /**
   * Synchronizes unread redacted lines from `teeCursor` for `sessionId` into
   * `<projectDir>/.pio-mcp-workspace/logs/serial/<sessionId>.log` and `portalEvents`.
   * Serialized per session to prevent duplicate writes across concurrent callers.
   *
   * @param sessionId - Tracked serial session ID.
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

  private clearSessionTimer(entry: TrackedSessionState): void {
    if (entry.timer) {
      clearInterval(entry.timer);
      entry.timer = undefined;
    }
  }

  private async flushSpoolUnlocked(entry: TrackedSessionState): Promise<void> {
    for (let page = 0; page < MAX_SPOOL_SYNC_PAGES; page++) {
      let read: SerialBufferRead | undefined;
      try {
        read = await this.service.sessions.read(this.owner, entry.sessionId, {
          cursor: entry.teeCursor,
          maxLines: SPOOL_READ_PAGE_LINES,
          timeoutMs: 0,
        });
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
        if (typeof read.cursor === "number" && read.cursor > entry.teeCursor) {
          entry.teeCursor = read.cursor;
        } else {
          entry.teeCursor += read.lines.length;
        }
      }

      const isTerminal = read.state !== "open";
      if (
        isTerminal &&
        !entry.partialFlushed &&
        typeof read.partial === "string" &&
        read.partial.length > 0 &&
        !read.moreAvailable
      ) {
        chunksToWrite.push(redactSecretsInText(read.partial));
        entry.partialFlushed = true;
      }

      if (chunksToWrite.length > 0) {
        const textChunk = `${chunksToWrite.join("\n")}\n`;
        fs.appendFileSync(entry.spoolLogPath, textChunk, "utf8");
        portalEvents.emitSerialLog(entry.port, textChunk, entry.sessionId);
      }

      if (isTerminal && !read.moreAvailable) {
        this.clearSessionTimer(entry);
        return;
      }

      if (!read.moreAvailable || read.lines.length === 0) {
        return;
      }
    }
  }
}

/**
 * Default process-wide `AgySerialService` singleton shared across serial tools,
 * telemetry profiling, and server shutdown.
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
