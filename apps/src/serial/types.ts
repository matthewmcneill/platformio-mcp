/**
 * PIO Serial Monitor Workbench Type Definitions & Normalizers
 * Defines strongly typed client-side contracts and defensive parsers for
 * `pio_serial_monitor`, `pio_serial_write`, `pio_app_snapshot`, `pio_app_poll_delta`,
 * `pio_app_save_prefs`, `pio_app_read_log_tail`, and `pio_decode_backtrace`,
 * plus monotonic cursor merging and ANSI-stripped regex filtering helpers.
 *
 * Provides:
 * - MAX_SERIAL_LINES: UI ring buffer capacity per serial session (2,000 lines).
 * - DEFAULT_BAUD_RATE: Default UART baud rate for new sessions (115,200).
 * - BAUD_RATE_OPTIONS: Standard embedded UART baud rate presets.
 * - SerialAppProps: Optional props accepted by `<SerialApp />`.
 * - SerialDeviceInfo: Connected serial hardware descriptor.
 * - SerialSessionDescriptor: Owned direct serial monitor session descriptor.
 * - SerialPrefs: Persisted UI preferences including per-port `serialFilters`.
 * - SerialProjectContext: Active PlatformIO workspace environment metadata.
 * - SerialLogEntry: Parsed ANSI line paired with monotonic sequence and plain text.
 * - SerialBufferState: Per-session monotonic cursor and bounded line buffer.
 * - SerialStreamMergeInput: Incremental read/delta slice applied to a buffer.
 * - SerialMonitorPayload: Normalized structured payload from `pio_serial_monitor`.
 * - SerialSnapshotPayload: Normalized hydration fields from `pio_app_snapshot`.
 * - SerialLogTailResult: Normalized spool tail result from `pio_app_read_log_tail`.
 * - SerialSpoolDrawerState: UI state for the inline Spool Log Tail Drawer.
 * - SerialBacktraceFrame: Decoded crash frame summary from `pio_decode_backtrace`.
 * - SerialBacktraceResult: Normalized crash backtrace decode result.
 * - parseSerialMonitorPayload: Normalizes `pio_serial_monitor` structuredContent.
 * - parseSerialSnapshotPayload: Normalizes `pio_app_snapshot` structuredContent.
 * - parseSerialLogTailResult: Normalizes `pio_app_read_log_tail` structuredContent.
 * - parseSerialBacktraceResult: Normalizes `pio_decode_backtrace` structuredContent.
 * - parseSerialPrefs: Normalizes `pio_app_save_prefs` structuredContent.
 * - parseAnsiLineEntry: Parses one raw line via `parseAnsiLines` with plain text.
 * - mergeSerialStreamBuffer: Monotonically merges incremental slices into a ring buffer.
 * - compileFilterRegex: Compiles a safe case-insensitive filter regex without throwing.
 * - extractSerialErrorMessage: Extracts concise error text from a failed CallToolResult.
 * - deriveDefaultSpoolPath: Builds fallback workspace spool log path when omitted.
 * - formatSelectedLinesContext: Formats selected serial lines for model context attachment.
 * - formatBacktracePrompt: Formats a diagnostic chat prompt for selected crash lines.
 */

import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { parseAnsiLines, type AnsiLine } from "../shared/safe-ansi";

/** Maximum retained lines per serial session in the UI ring buffer. */
export const MAX_SERIAL_LINES = 2000;

/** Default UART baud rate used when starting a new serial session. */
export const DEFAULT_BAUD_RATE = 115200;

/** Standard UART baud rates surfaced in the session control bar. */
export const BAUD_RATE_OPTIONS = [
  9600, 19200, 38400, 57600, 74880, 115200, 230400, 460800, 921600, 1500000,
  2000000,
] as const;

/**
 * Optional configuration props accepted by {@link SerialApp} (primarily for tests).
 */
export interface SerialAppProps {
  transport?: Transport; // Optional custom MCP transport override
  autoResize?: boolean; // Whether ResizeObserver auto-resize is enabled (default true)
  pollActiveIntervalMs?: number; // Optional override for active delta poll interval in ms
  pollIdleIntervalMs?: number; // Optional override for idle delta poll interval in ms
  filterSaveDebounceMs?: number; // Debounce delay in ms for saving regex filter prefs
}

/**
 * Connected serial hardware port descriptor.
 */
export interface SerialDeviceInfo {
  port: string; // OS serial device path (e.g., /dev/cu.usbmodem101 or COM3)
  description: string; // Human-readable adapter or device description
  hwid: string; // Hardware USB VID:PID / serial string
  detectedBoard?: string; // Optional matched PlatformIO board ID
}

/**
 * Owned serial monitor session metadata returned by `pio_serial_monitor`.
 */
export interface SerialSessionDescriptor {
  sessionId: string; // Unique owned serial session identifier
  projectDir: string; // Associated PlatformIO project directory
  path: string; // OS serial port path
  baudRate: number; // Configured UART baud rate
  startedAt: string; // ISO-8601 session start timestamp
  state: string; // Session transport state (open, reconnecting, stopped, closed, disconnected, error)
  autoReconnect?: boolean; // Whether mid-soak automatic reconnect is enabled for this session
  reconnectCount?: number; // Number of completed mid-soak USB-CDC reconnects
  lastDisconnectedAt?: string; // ISO-8601 timestamp of most recent unexpected disconnect
  cleanupPending?: boolean; // True while session teardown is in progress
  cleanupError?: string; // Optional cleanup failure note
  spoolLogPath?: string; // Redacted workspace spool file path
  linesBuffered?: number; // Current buffered line count on server
  nextCursor?: number; // Server line cursor if reported
  bytesReceived?: number; // Cumulative received byte count
}

/**
 * Persisted UI preferences slice consumed by the Serial Monitor Workbench.
 */
export interface SerialPrefs {
  activeWorkspace?: string; // Persisted active PlatformIO project directory
  autoTrack?: boolean; // Auto-track preference preserved across saves
  sourceFilter?: string; // Cockpit source filter preserved across saves
  serialFilters?: Record<string, string>; // Per-port persisted regex filter patterns
  updatedAt?: string; // ISO-8601 save timestamp
}

/**
 * Compact PlatformIO project environment summary used for backtrace decoding.
 */
export interface SerialProjectContext {
  projectDir: string; // Active project directory
  environments: string[]; // Declared environment names in platformio.ini
  defaultEnvironment?: string; // Default PlatformIO environment
  board?: string; // Optional board identifier
}

/**
 * Parsed single serial log line storing both rendered ANSI spans and plain text.
 */
export interface SerialLogEntry {
  seq: number; // Monotonic zero-based line sequence index
  raw: string; // Original redacted line string from server
  plain: string; // ANSI-stripped, CR-resolved text used for regex matching and selection
  parsed: AnsiLine; // Safe React-renderable ANSI span model
}

/**
 * Per-session monotonic cursor state and bounded log ring buffer.
 */
export interface SerialBufferState {
  lines: SerialLogEntry[]; // Retained log entries capped at MAX_SERIAL_LINES
  cursor: number; // Monotonic next line cursor (never decreases)
  serverDroppedLines: number; // Evicted oldest lines reported by server/tracker
  uiDroppedLines: number; // Evicted oldest lines trimmed by the UI ring buffer
  truncated: boolean; // True when older lines were evicted before or during streaming
}

/**
 * Incremental line batch produced by `pio_app_poll_delta` or `pio_serial_monitor`.
 */
export interface SerialStreamMergeInput {
  lines: string[]; // Newly delivered lines in order
  nextCursor?: number; // Explicit next monotonic cursor from server
  cursor?: number; // Alternate cursor field from read/capture payloads
  droppedLines?: number; // Cumulative server-side dropped line count
  truncated?: boolean; // True when requested cursor lagged behind available ring
}

/**
 * Normalized structured payload parsed from `pio_serial_monitor`.
 */
export interface SerialMonitorPayload {
  action?: string; // Tool sub-action (`status`, `start`, `read`, `stop`, `capture`, `health`)
  projectDir?: string | null; // Resolved project workspace directory
  hasProjectDir: boolean; // True when payload explicitly included `projectDir`
  session?: SerialSessionDescriptor; // Single session descriptor (start/stop/activeSession)
  sessions?: SerialSessionDescriptor[]; // Full owned session list (`status`)
  sessionId?: string | null; // Target or active session identifier
  port?: string | null; // Target or active serial port path
  baudRate?: number; // Session baud rate when present
  state?: string; // Session state string when present
  autoReconnect?: boolean; // Session mid-soak autoReconnect flag when present
  reconnectCount?: number; // Completed mid-soak reconnect count when present
  lastDisconnectedAt?: string; // ISO-8601 timestamp of most recent unexpected disconnect when present
  spoolLogPath?: string | null; // Redacted workspace spool file path
  lines?: string[]; // Incremental or captured lines
  cursor?: number; // Reported line cursor
  nextCursor?: number; // Reported next line cursor
  droppedLines?: number; // Reported dropped line count
  truncated?: boolean; // Reported truncation indicator
  devices?: SerialDeviceInfo[]; // Connected serial ports
  spoolers?: Record<string, { environment?: string; baudRate?: number }>; // Active spooler metadata
  prefs?: SerialPrefs; // Persisted UI preferences including `serialFilters`
}

/**
 * Normalized hydration payload parsed from `pio_app_snapshot`.
 */
export interface SerialSnapshotPayload {
  activeProjectDir: string | null; // Active workspace directory or null
  hasActiveProjectDir: boolean; // True when `activeProjectDir` was present
  devices?: SerialDeviceInfo[]; // Connected serial ports
  spoolers?: Record<string, { environment?: string; baudRate?: number }>; // Active spooler metadata
  prefs?: SerialPrefs; // Persisted UI preferences including `serialFilters`
  revision?: number; // Monotonic EventTracker revision
  projectContext?: SerialProjectContext; // Active workspace environment summary
}

/**
 * Normalized response returned by `pio_app_read_log_tail`.
 */
export interface SerialLogTailResult {
  logPath: string | null; // Resolved on-disk spool path or null
  text: string; // Secret-redacted trailing spool content
  bytesReturned: number; // UTF-8 byte length of returned text
  truncated: boolean; // True when older bytes were omitted
}

/**
 * Inline Spool Log Tail Drawer UI state.
 */
export interface SerialSpoolDrawerState {
  open: boolean; // True when the drawer is displayed
  loading: boolean; // True while `pio_app_read_log_tail` is in flight
  logPath: string | null; // Resolved spool file path
  text: string; // Redacted spool tail text
  bytesReturned: number; // Returned UTF-8 byte count
  truncated: boolean; // Whether older spool content was truncated
  error: string | null; // Error message if tail read failed
}

/**
 * Single decoded crash backtrace frame from `pio_decode_backtrace`.
 */
export interface SerialBacktraceFrame {
  address: string; // Normalized hex program counter or stack address
  role: string; // Address provenance (pc, lr, register, backtrace, other)
  frame: number | null; // Zero-based backtrace index when applicable
  register: string | null; // Register name when extracted from registers
  function: string | null; // Demangled function name or null
  file: string | null; // Source file path or null
  line: number | null; // 1-based source line number or null
  resolved: boolean; // True when addr2line resolved symbol and source location
}

/**
 * Normalized decoded crash backtrace summary displayed inline.
 */
export interface SerialBacktraceResult {
  ok: boolean; // True when at least one address resolved
  error?: string; // Optional diagnostic reason (`no_addresses`, etc.)
  projectDir: string; // Target PlatformIO project directory
  environment: string; // Target PlatformIO build environment
  elfSha256?: string; // Optional inspected ELF SHA-256 digest
  causes: string[]; // Extracted panic/fault cause lines
  resetReasons: string[]; // Extracted chip reset reasons
  backtraceCorrupted: boolean; // True when `|<-CORRUPTED` marker appeared
  frames: SerialBacktraceFrame[]; // Ordered decoded stack/register frames
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function normalizeDevices(raw: unknown): SerialDeviceInfo[] | undefined {
  if (!Array.isArray(raw)) {
    return undefined;
  }
  const devices: SerialDeviceInfo[] = [];
  for (const item of raw) {
    if (!isRecord(item) || typeof item.port !== "string") {
      continue;
    }
    const port = item.port.trim();
    if (!port) {
      continue;
    }
    devices.push({
      port,
      description:
        typeof item.description === "string"
          ? item.description
          : "Serial device",
      hwid: typeof item.hwid === "string" ? item.hwid : "",
      ...(typeof item.detectedBoard === "string" && item.detectedBoard.trim()
        ? { detectedBoard: item.detectedBoard.trim() }
        : {}),
    });
  }
  return devices;
}

function normalizeSpoolers(
  raw: unknown,
): Record<string, { environment?: string; baudRate?: number }> | undefined {
  if (!isRecord(raw)) {
    return undefined;
  }
  const result: Record<string, { environment?: string; baudRate?: number }> = {};
  for (const [port, value] of Object.entries(raw)) {
    if (!isRecord(value)) {
      continue;
    }
    result[port] = {
      ...(typeof value.environment === "string" && value.environment.trim()
        ? { environment: value.environment.trim() }
        : {}),
      ...(typeof value.baudRate === "number" ? { baudRate: value.baudRate } : {}),
    };
  }
  return result;
}

function normalizePrefsObject(raw: unknown): SerialPrefs | undefined {
  if (!isRecord(raw)) {
    return undefined;
  }
  let serialFilters: Record<string, string> | undefined;
  if (isRecord(raw.serialFilters)) {
    serialFilters = {};
    for (const [port, pattern] of Object.entries(raw.serialFilters)) {
      if (typeof pattern === "string") {
        serialFilters[port] = pattern;
      }
    }
  }
  return {
    ...(typeof raw.activeWorkspace === "string"
      ? { activeWorkspace: raw.activeWorkspace }
      : {}),
    ...(typeof raw.autoTrack === "boolean" ? { autoTrack: raw.autoTrack } : {}),
    ...(typeof raw.sourceFilter === "string"
      ? { sourceFilter: raw.sourceFilter }
      : {}),
    ...(serialFilters !== undefined ? { serialFilters } : {}),
    ...(typeof raw.updatedAt === "string" ? { updatedAt: raw.updatedAt } : {}),
  };
}

function normalizeSessionDescriptor(
  raw: unknown,
): SerialSessionDescriptor | null {
  if (!isRecord(raw) || typeof raw.sessionId !== "string") {
    return null;
  }
  const sessionId = raw.sessionId.trim();
  if (!sessionId) {
    return null;
  }
  const portPath =
    typeof raw.path === "string"
      ? raw.path
      : typeof raw.port === "string"
        ? raw.port
        : "";
  if (!portPath) {
    return null;
  }
  return {
    sessionId,
    projectDir: typeof raw.projectDir === "string" ? raw.projectDir : "",
    path: portPath,
    baudRate: typeof raw.baudRate === "number" ? raw.baudRate : DEFAULT_BAUD_RATE,
    startedAt: typeof raw.startedAt === "string" ? raw.startedAt : "",
    state: typeof raw.state === "string" ? raw.state : "open",
    ...(typeof raw.autoReconnect === "boolean"
      ? { autoReconnect: raw.autoReconnect }
      : {}),
    ...(typeof raw.reconnectCount === "number" &&
    Number.isFinite(raw.reconnectCount)
      ? { reconnectCount: raw.reconnectCount }
      : {}),
    ...(typeof raw.lastDisconnectedAt === "string"
      ? { lastDisconnectedAt: raw.lastDisconnectedAt }
      : {}),
    ...(typeof raw.cleanupPending === "boolean"
      ? { cleanupPending: raw.cleanupPending }
      : {}),
    ...(typeof raw.cleanupError === "string"
      ? { cleanupError: raw.cleanupError }
      : {}),
    ...(typeof raw.spoolLogPath === "string" && raw.spoolLogPath.trim()
      ? { spoolLogPath: raw.spoolLogPath.trim() }
      : {}),
    ...(typeof raw.linesBuffered === "number"
      ? { linesBuffered: raw.linesBuffered }
      : {}),
    ...(typeof raw.nextCursor === "number"
      ? { nextCursor: raw.nextCursor }
      : {}),
    ...(typeof raw.bytesReceived === "number"
      ? { bytesReceived: raw.bytesReceived }
      : {}),
  };
}

/**
 * Parses `structuredContent` returned by `pio_serial_monitor` across all actions.
 *
 * @param raw - Unknown `structuredContent` object.
 * @returns Normalized {@link SerialMonitorPayload}, or `null` when malformed.
 */
export function parseSerialMonitorPayload(
  raw: unknown,
): SerialMonitorPayload | null {
  if (!isRecord(raw)) {
    return null;
  }

  const hasProjectDir = Object.prototype.hasOwnProperty.call(raw, "projectDir");
  const projectDir =
    typeof raw.projectDir === "string" && raw.projectDir.trim().length > 0
      ? raw.projectDir
      : null;

  const sessions = Array.isArray(raw.sessions)
    ? raw.sessions
        .map(normalizeSessionDescriptor)
        .filter((s): s is SerialSessionDescriptor => s !== null)
    : undefined;

  const explicitSession =
    normalizeSessionDescriptor(raw.session) ??
    normalizeSessionDescriptor(raw.activeSession) ??
    normalizeSessionDescriptor(raw);

  const lines = Array.isArray(raw.lines)
    ? raw.lines.filter((line): line is string => typeof line === "string")
    : undefined;

  const sessionId =
    typeof raw.sessionId === "string" && raw.sessionId.trim().length > 0
      ? raw.sessionId.trim()
      : explicitSession?.sessionId ?? null;

  const port =
    typeof raw.port === "string" && raw.port.trim().length > 0
      ? raw.port.trim()
      : explicitSession?.path ?? null;

  const spoolLogPath =
    typeof raw.spoolLogPath === "string" && raw.spoolLogPath.trim().length > 0
      ? raw.spoolLogPath.trim()
      : explicitSession?.spoolLogPath ?? null;

  return {
    ...(typeof raw.action === "string" ? { action: raw.action } : {}),
    projectDir,
    hasProjectDir,
    ...(explicitSession ? { session: explicitSession } : {}),
    ...(sessions !== undefined ? { sessions } : {}),
    sessionId,
    port,
    ...(typeof raw.baudRate === "number" ? { baudRate: raw.baudRate } : {}),
    ...(typeof raw.state === "string" ? { state: raw.state } : {}),
    ...(typeof raw.autoReconnect === "boolean"
      ? { autoReconnect: raw.autoReconnect }
      : {}),
    ...(typeof raw.reconnectCount === "number" &&
    Number.isFinite(raw.reconnectCount)
      ? { reconnectCount: raw.reconnectCount }
      : {}),
    ...(typeof raw.lastDisconnectedAt === "string"
      ? { lastDisconnectedAt: raw.lastDisconnectedAt }
      : {}),
    spoolLogPath,
    ...(lines !== undefined ? { lines } : {}),
    ...(typeof raw.cursor === "number" ? { cursor: raw.cursor } : {}),
    ...(typeof raw.nextCursor === "number"
      ? { nextCursor: raw.nextCursor }
      : {}),
    ...(typeof raw.droppedLines === "number"
      ? { droppedLines: raw.droppedLines }
      : {}),
    ...(typeof raw.truncated === "boolean"
      ? { truncated: raw.truncated }
      : {}),
    ...(raw.devices !== undefined ? { devices: normalizeDevices(raw.devices) } : {}),
    ...(raw.spoolers !== undefined
      ? { spoolers: normalizeSpoolers(raw.spoolers) }
      : {}),
    ...(raw.prefs !== undefined ? { prefs: normalizePrefsObject(raw.prefs) } : {}),
  };
}

/**
 * Parses `structuredContent` returned by `pio_app_snapshot` for Serial hydration.
 *
 * @param raw - Unknown `structuredContent` object.
 * @returns Normalized {@link SerialSnapshotPayload}, or `null` when malformed.
 */
export function parseSerialSnapshotPayload(
  raw: unknown,
): SerialSnapshotPayload | null {
  if (!isRecord(raw)) {
    return null;
  }
  const hasActiveProjectDir = Object.prototype.hasOwnProperty.call(
    raw,
    "activeProjectDir",
  );
  const activeProjectDir =
    typeof raw.activeProjectDir === "string" &&
    raw.activeProjectDir.trim().length > 0
      ? raw.activeProjectDir
      : null;

  let projectContext: SerialProjectContext | undefined;
  if (isRecord(raw.projectContext) && typeof raw.projectContext.projectDir === "string") {
    const envs = Array.isArray(raw.projectContext.environments)
      ? raw.projectContext.environments.filter(
          (e): e is string => typeof e === "string" && e.trim().length > 0,
        )
      : [];
    projectContext = {
      projectDir: raw.projectContext.projectDir,
      environments: envs,
      ...(typeof raw.projectContext.defaultEnvironment === "string" &&
      raw.projectContext.defaultEnvironment.trim().length > 0
        ? { defaultEnvironment: raw.projectContext.defaultEnvironment.trim() }
        : {}),
      ...(typeof raw.projectContext.board === "string" &&
      raw.projectContext.board.trim().length > 0
        ? { board: raw.projectContext.board.trim() }
        : {}),
    };
  }

  return {
    activeProjectDir,
    hasActiveProjectDir,
    ...(raw.devices !== undefined ? { devices: normalizeDevices(raw.devices) } : {}),
    ...(raw.spoolers !== undefined
      ? { spoolers: normalizeSpoolers(raw.spoolers) }
      : {}),
    ...(raw.prefs !== undefined ? { prefs: normalizePrefsObject(raw.prefs) } : {}),
    ...(typeof raw.revision === "number" ? { revision: raw.revision } : {}),
    ...(projectContext ? { projectContext } : {}),
  };
}

/**
 * Parses `structuredContent` returned by `pio_app_read_log_tail`.
 *
 * @param raw - Unknown `structuredContent` object.
 * @returns Validated {@link SerialLogTailResult}, or `null` when malformed.
 */
export function parseSerialLogTailResult(
  raw: unknown,
): SerialLogTailResult | null {
  if (!isRecord(raw) || typeof raw.text !== "string") {
    return null;
  }
  return {
    logPath: typeof raw.logPath === "string" ? raw.logPath : null,
    text: raw.text,
    bytesReturned:
      typeof raw.bytesReturned === "number" ? raw.bytesReturned : 0,
    truncated: Boolean(raw.truncated),
  };
}

/**
 * Parses `structuredContent` returned by `pio_app_save_prefs`.
 *
 * @param raw - Unknown `structuredContent` object.
 * @returns Merged {@link SerialPrefs}, or `null` when malformed.
 */
export function parseSerialPrefs(raw: unknown): SerialPrefs | null {
  if (!isRecord(raw)) {
    return null;
  }
  if (isRecord(raw.prefs)) {
    return normalizePrefsObject(raw.prefs) ?? {};
  }
  return normalizePrefsObject(raw) ?? null;
}

/**
 * Parses `structuredContent` returned by `pio_decode_backtrace` (backtrace mode).
 *
 * @param raw - Unknown `structuredContent` object.
 * @returns Normalized {@link SerialBacktraceResult}, or `null` when malformed.
 */
export function parseSerialBacktraceResult(
  raw: unknown,
): SerialBacktraceResult | null {
  if (!isRecord(raw)) {
    return null;
  }
  const frames: SerialBacktraceFrame[] = [];
  if (Array.isArray(raw.frames)) {
    for (const item of raw.frames) {
      if (!isRecord(item)) continue;
      frames.push({
        address: typeof item.address === "string" ? item.address : "0x0",
        role: typeof item.role === "string" ? item.role : "backtrace",
        frame: typeof item.frame === "number" ? item.frame : null,
        register: typeof item.register === "string" ? item.register : null,
        function: typeof item.function === "string" ? item.function : null,
        file: typeof item.file === "string" ? item.file : null,
        line: typeof item.line === "number" ? item.line : null,
        resolved: Boolean(item.resolved),
      });
    }
  }

  const elfSha256 =
    isRecord(raw.elf) && typeof raw.elf.sha256 === "string"
      ? raw.elf.sha256
      : undefined;

  return {
    ok: Boolean(raw.ok),
    ...(typeof raw.error === "string" ? { error: raw.error } : {}),
    projectDir: typeof raw.projectDir === "string" ? raw.projectDir : "",
    environment: typeof raw.environment === "string" ? raw.environment : "",
    ...(elfSha256 ? { elfSha256 } : {}),
    causes: Array.isArray(raw.causes)
      ? raw.causes.filter((c): c is string => typeof c === "string")
      : [],
    resetReasons: Array.isArray(raw.resetReasons)
      ? raw.resetReasons.filter((r): r is string => typeof r === "string")
      : [],
    backtraceCorrupted: Boolean(raw.backtraceCorrupted),
    frames,
  };
}

/**
 * Parses one raw serial log line with {@link parseAnsiLines} into React-safe
 * spans and ANSI-stripped plain text for case-insensitive regex matching.
 *
 * @param seq - Zero-based monotonic line sequence number.
 * @param rawLine - Raw redacted line from the serial transport or spooler.
 * @returns Parsed {@link SerialLogEntry}.
 */
export function parseAnsiLineEntry(
  seq: number,
  rawLine: string,
): SerialLogEntry {
  const parsedLines = parseAnsiLines(rawLine);
  let parsed: AnsiLine;
  if (parsedLines.length === 0) {
    parsed = { spans: [] };
  } else if (parsedLines.length === 1) {
    parsed = parsedLines[0];
  } else {
    parsed = {
      spans: parsedLines.flatMap((line, idx) =>
        idx === 0
          ? line.spans
          : [{ text: " ", classes: [] }, ...line.spans],
      ),
    };
  }
  const plain = parsed.spans.map((span) => span.text).join("");
  return {
    seq,
    raw: rawLine,
    plain,
    parsed,
  };
}

/**
 * Creates an empty {@link SerialBufferState}.
 *
 * @returns Initial empty ring buffer at cursor `0`.
 */
export function createEmptySerialBuffer(): SerialBufferState {
  return {
    lines: [],
    cursor: 0,
    serverDroppedLines: 0,
    uiDroppedLines: 0,
    truncated: false,
  };
}

/**
 * Monotonically merges an incremental read or delta slice into a session's ring buffer.
 * Guarantees that `cursor` never moves backwards, duplicate lines are never appended,
 * and retained lines never exceed `maxLines` (default {@link MAX_SERIAL_LINES} = 2000).
 *
 * @param existing - Prior session buffer state (defaults to empty buffer).
 * @param incoming - Incoming incremental line slice and cursor metadata.
 * @param maxLines - Maximum lines retained in the UI ring buffer.
 * @returns Updated {@link SerialBufferState}.
 */
export function mergeSerialStreamBuffer(
  existing: SerialBufferState | undefined,
  incoming: SerialStreamMergeInput,
  maxLines = MAX_SERIAL_LINES,
): SerialBufferState {
  const base = existing ?? createEmptySerialBuffer();
  const incomingDropped =
    typeof incoming.droppedLines === "number" && incoming.droppedLines >= 0
      ? incoming.droppedLines
      : 0;
  const incomingTruncated = Boolean(incoming.truncated);

  const explicitCursor =
    typeof incoming.nextCursor === "number"
      ? incoming.nextCursor
      : typeof incoming.cursor === "number"
        ? incoming.cursor
        : undefined;

  const incomingCursor =
    explicitCursor !== undefined
      ? explicitCursor
      : base.cursor + incoming.lines.length;

  // Reject stale or out-of-order responses whose cursor lags behind the UI cursor.
  if (incomingCursor < base.cursor) {
    return base;
  }

  // No new cursor advance: keep lines intact and preserve highest drop/truncation markers.
  if (incomingCursor === base.cursor) {
    const nextServerDropped = Math.max(base.serverDroppedLines, incomingDropped);
    const nextTruncated = base.truncated || incomingTruncated;
    if (
      nextServerDropped === base.serverDroppedLines &&
      nextTruncated === base.truncated
    ) {
      return base;
    }
    return {
      ...base,
      serverDroppedLines: nextServerDropped,
      truncated: nextTruncated,
    };
  }

  const deltaCount = incomingCursor - base.cursor;
  const newRawLines =
    incoming.lines.length > deltaCount
      ? incoming.lines.slice(incoming.lines.length - deltaCount)
      : incoming.lines;

  const startSeq = incomingCursor - newRawLines.length;
  const mappedEntries = newRawLines.map((line, index) =>
    parseAnsiLineEntry(startSeq + index, line),
  );

  const combined =
    mappedEntries.length > 0 ? [...base.lines, ...mappedEntries] : base.lines;
  const overflow = Math.max(0, combined.length - maxLines);
  const boundedLines = overflow > 0 ? combined.slice(overflow) : combined;

  return {
    lines: boundedLines,
    cursor: incomingCursor,
    serverDroppedLines: Math.max(base.serverDroppedLines, incomingDropped),
    uiDroppedLines: base.uiDroppedLines + overflow,
    truncated: base.truncated || incomingTruncated || overflow > 0,
  };
}

/**
 * Compiles a case-insensitive regular expression filter without throwing.
 *
 * @param pattern - User-supplied regex source string.
 * @returns Compiled `RegExp` (or `null` if empty/invalid) and optional error string.
 */
export function compileFilterRegex(pattern: string): {
  regex: RegExp | null;
  error: string | null;
} {
  if (pattern.length === 0) {
    return { regex: null, error: null };
  }
  try {
    return { regex: new RegExp(pattern, "i"), error: null };
  } catch (err) {
    return {
      regex: null,
      error: err instanceof Error ? err.message : "Invalid regular expression.",
    };
  }
}

/**
 * Extracts a concise human-readable error message from a failed `CallToolResult`.
 *
 * @param result - MCP tool result returned with `isError: true`.
 * @param fallback - Fallback message when no structured or text message exists.
 * @returns Non-empty error message string.
 */
export function extractSerialErrorMessage(
  result: CallToolResult | undefined,
  fallback: string,
): string {
  if (!result) {
    return fallback;
  }
  if (isRecord(result.structuredContent) && typeof result.structuredContent.message === "string") {
    const trimmed = result.structuredContent.message.trim();
    if (trimmed.length > 0) {
      return trimmed;
    }
  }
  const textBlock = result.content?.find((block) => block.type === "text");
  if (
    textBlock &&
    textBlock.type === "text" &&
    textBlock.text.trim().length > 0
  ) {
    return textBlock.text;
  }
  return fallback;
}

/**
 * Derives the deterministic workspace spool log path when a session descriptor
 * omits `spoolLogPath`.
 *
 * @param projectDir - Active workspace directory.
 * @param sessionId - Owned serial session ID.
 * @returns Resolved `<projectDir>/.pio-mcp-workspace/logs/serial/<sessionId>.log` or `null`.
 */
export function deriveDefaultSpoolPath(
  projectDir: string | null | undefined,
  sessionId: string | null | undefined,
): string | null {
  if (!projectDir || !sessionId) {
    return null;
  }
  const trimmedDir = projectDir.trim().replace(/[\\/]+$/, "");
  const trimmedId = sessionId.trim();
  if (!trimmedDir || !trimmedId) {
    return null;
  }
  const sep = trimmedDir.includes("\\") ? "\\" : "/";
  return [
    trimmedDir,
    ".pio-mcp-workspace",
    "logs",
    "serial",
    `${trimmedId}.log`,
  ].join(sep);
}

/**
 * Formats selected ANSI-stripped serial log lines into a concise model context block.
 *
 * @param lines - Selected serial log entries ordered ascending by sequence.
 * @param metadata - Active port, session ID, and baud rate metadata.
 * @returns Formatted text block passed to `attachModelContext`.
 */
export function formatSelectedLinesContext(
  lines: readonly SerialLogEntry[],
  metadata: {
    port?: string | null;
    sessionId?: string | null;
    baudRate?: number;
  },
): string {
  const headerParts = [
    `Serial monitor lines (${lines.length})`,
    metadata.port ? `port=${metadata.port}` : null,
    metadata.sessionId ? `session=${metadata.sessionId}` : null,
    metadata.baudRate ? `baud=${metadata.baudRate}` : null,
  ].filter((part): part is string => part !== null);

  const body = lines.map((entry) => `[${entry.seq + 1}] ${entry.plain}`).join("\n");
  return `${headerParts.join(" | ")}\n${body}`;
}

/**
 * Formats an agent investigation prompt containing selected serial crash lines
 * and any decoded backtrace summary.
 *
 * @param selectedText - ANSI-stripped text of selected lines.
 * @param metadata - Active workspace, environment, port, and optional decoded report.
 * @returns User prompt sent via `sendChatMessage`.
 */
export function formatBacktracePrompt(
  selectedText: string,
  metadata: {
    projectDir?: string | null;
    environment?: string | null;
    port?: string | null;
    backtrace?: SerialBacktraceResult | null;
  },
): string {
  const lines: string[] = [
    `Diagnose serial output from ${metadata.port ?? "serial device"}` +
      `${metadata.projectDir ? ` in ${metadata.projectDir}` : ""}` +
      `${metadata.environment ? ` (env: ${metadata.environment})` : ""}.`,
  ];

  if (metadata.backtrace) {
    if (metadata.backtrace.causes.length > 0) {
      lines.push(`Decoded causes: ${metadata.backtrace.causes.join("; ")}`);
    }
    const resolvedFrames = metadata.backtrace.frames
      .slice(0, 6)
      .map(
        (frame, idx) =>
          `#${frame.frame ?? idx} ${frame.address} ${frame.function ?? "??"} (${frame.file ?? "??"}:${frame.line ?? "?"})`,
      );
    if (resolvedFrames.length > 0) {
      lines.push(`Decoded frames:\n${resolvedFrames.join("\n")}`);
    }
  }

  if (selectedText.trim().length > 0) {
    lines.push(`Selected serial output:\n${selectedText}`);
  }

  return lines.join("\n\n");
}
