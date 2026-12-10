/**
 * PIO Workbench Cockpit Type Definitions & Payload Normalizers
 * Defines strongly typed client-side interfaces matching the Antigravity server's
 * `pio_workbench`, `pio_app_snapshot`, `pio_app_poll_delta`, `pio_app_read_log_tail`,
 * `pio_app_save_prefs`, `pio_app_manage_workspaces`, `pio_serial_monitor`,
 * `pio_project_context`, and `pio_libraries` structuredContent contracts.
 *
 * Provides:
 * - ALL_WORKSPACES_SCOPE: Sentinel value (`"__all__"`) selecting Global All-Workspaces mode.
 * - CockpitWorkspaceScope: Resolved workspace scope (`"all" | "workspace" | "unbound"`).
 * - CockpitFocusTab: Supported Cockpit focus target identifiers (including backwards-compatible `logs`).
 * - CockpitViewTab: Supported top-level Cockpit view tab identifiers (`tasks`, `devices`, `config`).
 * - CockpitSourceFilter: Task stream source filter modes (`all`, `agent`, `dashboard`).
 * - CockpitTaskRecord: Compact nested task metadata inside a command record.
 * - CockpitCommandRecord: Compact recent command execution record.
 * - CockpitSerialDevice: Connected serial hardware descriptor.
 * - CockpitSerialSession: Owned serial monitor session descriptor.
 * - CockpitSpoolerState: Active serial monitor daemon descriptor.
 * - CockpitLockState: Hardware lock custody snapshot.
 * - CockpitProjectContext: Active workspace PlatformIO context summary.
 * - CockpitOpenTabRef: Persisted UI tab reference stored in `prefs.openTabs`.
 * - CockpitPrefs: Persisted UI preferences returned by snapshot/save_prefs.
 * - CockpitSavedLogFile: Compact descriptor for a saved workspace `.log` file.
 * - CockpitHydrationPayload: Merged payload from `pio_workbench` or `pio_app_snapshot`.
 * - CockpitLogTailResult: Redacted log tail payload from `pio_app_read_log_tail`.
 * - CockpitSavePrefsResult: Preferences save response from `pio_app_save_prefs`.
 * - CockpitManageWorkspacesResult: Response payload from `pio_app_manage_workspaces`.
 * - CockpitProjectContextResult: Response payload from `pio_project_context`.
 * - CockpitDepsCheckResult: Dependency audit summary from `pio_libraries` (`deps_check`).
 * - CockpitInstalledLibsResult: Installed libraries list from `pio_libraries` (`installed`).
 * - CockpitLogDrawerState: UI state for the inline Full Log Tail Drawer.
 * - isCockpitFocusTab: Type guard for valid focus tab names.
 * - normalizeCockpitFocusTab: Normalizes incoming focus values (`logs` -> `tasks`) to a {@link CockpitViewTab}.
 * - normalizeSourceFilter: Normalizes arbitrary preference strings to a CockpitSourceFilter.
 * - normalizeSavedLogs: Normalizes saved workspace log entries safely.
 * - parseCockpitPrefs: Validates persisted UI preferences safely.
 * - parseCockpitPayload: Extracts typed hydration fields from unknown structuredContent.
 * - parseLogTailResult: Extracts typed log tail fields from `pio_app_read_log_tail`.
 * - parseSavePrefsResult: Extracts typed preferences fields from `pio_app_save_prefs`.
 * - parseManageWorkspacesResult: Extracts typed workspace mutation fields.
 * - parseSerialStatusSessions: Extracts owned serial sessions from `pio_serial_monitor`.
 * - parseSerialActionSession: Extracts single serial session from start/stop responses.
 * - parseProjectContextResult: Extracts config/validation fields from `pio_project_context`.
 * - parseDepsCheckResult: Extracts dependency audit summary from `pio_libraries`.
 * - parseInstalledLibsResult: Extracts installed libraries from `pio_libraries`.
 */

import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";

/** Sentinel workspace identifier selecting Global All-Workspaces aggregation mode. */
export const ALL_WORKSPACES_SCOPE = "__all__";

/**
 * Resolved workspace scope reported by `pio_app_snapshot` and `pio_app_poll_delta`.
 */
export type CockpitWorkspaceScope = "all" | "workspace" | "unbound";

/**
 * Supported Cockpit focus targets (`tasks`, `logs`, `devices`, `config`).
 * Note: `"logs"` is retained for backwards compatibility and normalizes to `"tasks"`.
 */
export type CockpitFocusTab = "tasks" | "logs" | "devices" | "config";

/**
 * Supported top-level Cockpit view tabs (`tasks`, `devices`, `config`).
 */
export type CockpitViewTab = "tasks" | "devices" | "config";

/**
 * Supported task stream source filter modes.
 */
export type CockpitSourceFilter = "all" | "agent" | "dashboard";

/**
 * Optional configuration props accepted by `<CockpitApp />` (primarily for tests).
 */
export interface CockpitAppProps {
  transport?: Transport; // Optional custom MCP transport override
  autoResize?: boolean; // Whether ResizeObserver auto-resize is enabled (default true)
  pollActiveIntervalMs?: number; // Optional override for active delta poll interval in ms
  pollIdleIntervalMs?: number; // Optional override for idle delta poll interval in ms
}

/**
 * Compact task execution record nested under a {@link CockpitCommandRecord}.
 */
export interface CockpitTaskRecord {
  taskId: string; // Unique task or execution trace identifier
  type: string; // Execution category (e.g., build, monitor, upload, test, debug)
  status: string; // Execution status (inactive, running, success, error, terminated)
  commandDesc?: string; // Exact CLI command recorded for the task
  pid?: number; // OS process ID when recorded
  port?: string; // Optional serial port associated with upload/monitor tasks
  exitCode?: number; // Optional process exit code when completed
  logPaths?: string[]; // Optional array of on-disk log file paths
  error?: string; // Optional error message on task failure
}

/**
 * Compact command history record returned by `pio_workbench`, `pio_app_snapshot`,
 * and `pio_app_poll_delta`.
 */
export interface CockpitCommandRecord {
  id: string; // Unique command invocation ID
  commandDesc: string; // Human-readable command or tool description
  timestamp: number; // Epoch milliseconds when the command started
  status: string; // Aggregate command status (running, success, error, terminated)
  mcpToolName?: string; // Invoked MCP tool name (e.g., pio_build)
  source?: string; // Originating actor (`agent` or `dashboard`)
  projectDir?: string; // Owning workspace directory path when aggregated
  projectName?: string; // Human-readable owning workspace basename
  error?: string; // Optional error summary
  mcpRequest?: unknown; // Secret-redacted, bounded MCP tool request arguments
  mcpResponse?: unknown; // Secret-redacted, bounded MCP tool response payload
  tasks: CockpitTaskRecord[]; // Nested subtask descriptors
}

/**
 * Detected serial hardware port descriptor.
 */
export interface CockpitSerialDevice {
  port: string; // OS device path (e.g., /dev/cu.usbmodem201 or COM3)
  description: string; // Human-readable USB/serial adapter description
  hwid: string; // Hardware USB VID:PID / serial identifier
  detectedBoard?: string; // Optional matched PlatformIO board ID
  claim?: unknown; // Optional port claim metadata
}

/**
 * Active serial monitor spooler metadata keyed by port.
 */
export interface CockpitSpoolerState {
  baudRate?: number; // Configured UART baud rate
  environment?: string; // Associated PlatformIO environment
  hwid?: string | null; // Tracked USB HWID for re-enumeration
  logFile?: string; // Path to active spooler log file
  spoolLogPath?: string; // Alias for workspace spool log path
  sessionId?: string; // Optional owned serial session identifier
  taskId?: string; // Associated monitor task ID
  projectDir?: string; // Owning project directory
  startedAt?: string; // ISO-8601 monitor start timestamp
  lastActivityAt?: string; // ISO-8601 timestamp of most recent serial write
  [key: string]: unknown; // Forward-compatible metadata fields
}

/**
 * Owned direct serial monitor session returned by `pio_serial_monitor`.
 */
export interface CockpitSerialSession {
  sessionId: string; // Unique owned serial session identifier
  projectDir: string; // Owning workspace directory
  path: string; // OS serial port path
  baudRate: number; // Configured UART baud rate
  startedAt: string; // ISO-8601 session start timestamp
  state: string; // Transport state (open, reconnecting, closed, disconnected, error, authorizing)
  autoReconnect?: boolean; // Whether mid-soak automatic reconnect is enabled for this session
  reconnectCount?: number; // Number of completed mid-soak USB-CDC reconnects
  lastDisconnectedAt?: string; // ISO-8601 timestamp of most recent unexpected disconnect
  cleanupPending?: boolean; // True while session teardown is finishing
  cleanupError?: string; // Optional cleanup failure message
  spoolLogPath?: string; // Redacted workspace spool log path
  linesBuffered?: number; // Buffered lines count
  nextCursor?: number; // Monotonic line cursor
  bytesReceived?: number; // Received byte counter
}

/**
 * Global hardware lock custody snapshot.
 */
export interface CockpitLockState {
  isLocked: boolean; // True when an active hardware lock lease is held
  sessionId?: string; // Owning session identifier when locked
  reason?: string; // Optional lock reason string
  lockedAt?: number; // Epoch ms from HardwareLockManager
  timestamp?: number; // Epoch ms from EventTracker lock_state events
}

/**
 * Active PlatformIO project context summary included in `pio_app_snapshot`.
 */
export interface CockpitProjectContext {
  projectDir: string; // Absolute resolved project directory
  hasPlatformioIni: boolean; // True when platformio.ini exists at projectDir
  environments?: string[]; // Declared environment names from platformio.ini
  defaultEnvironment?: string; // Default environment inferred by PlatformIO
  board?: string; // Optional board identifier when surfaced by context
  sourceFiles?: string[]; // Relative paths of source files under src/
  libDeps?: string[]; // Declared library dependencies
  cacheReady?: boolean; // True when a recent successful build cache hit exists
  firmwarePath?: string; // Path to most recent compiled firmware binary
  connectedDevices?: Array<{
    port: string;
    description: string;
    detectedBoard?: string;
  }>; // Connected devices observed in project context
  lastBuild?: {
    status: string;
    logPath?: string;
  }; // Summary of most recent build
  nextSteps?: string[]; // Actionable next-step hints
}

/**
 * Persisted UI tab reference stored in `ui-prefs.json`.
 */
export interface CockpitOpenTabRef {
  id: string; // Stable tab identifier
  kind: "log" | "serial" | "file" | "task"; // Tab category
  title: string; // Human-readable label
  taskId?: string; // Optional associated task ID
  port?: string; // Optional associated serial port
  projectDir?: string; // Optional associated workspace directory
}

/**
 * Persisted Cockpit UI preferences returned by server snapshot and save_prefs tools.
 */
export interface CockpitPrefs {
  activeWorkspace?: string; // Persisted active workspace directory
  autoTrack?: boolean; // Whether UI automatically tracks latest workspace/task
  hasLogsOnly?: boolean; // Whether Task Stream filters to commands/tasks with logs
  sourceFilter?: string; // Saved task stream source filter
  openTabs?: CockpitOpenTabRef[]; // Saved UI tab references
  serialFilters?: Record<string, string>; // Per-port serial filter patterns
  selectedEnvs?: Record<string, string>; // Remembered PlatformIO environment per workspace
  defaultBootCaptureSeconds?: number; // Default post-flash boot capture window in seconds (0..60)
  updatedAt?: string; // ISO-8601 timestamp of last save
}

/**
 * Compact descriptor for a saved workspace `.log` file returned by `pio_app_snapshot`.
 */
export interface CockpitSavedLogFile {
  path: string; // Absolute path to the workspace log file
  name: string; // Log filename (e.g., build-esp32s3.log)
  category: string; // Subdirectory category (`build`, `upload`, `test`, `serial`, or `logs`)
  sizeBytes: number; // File size in bytes
  mtimeMs: number; // Last modified epoch timestamp in ms
  projectDir?: string; // Owning workspace directory path
  projectName?: string; // Owning workspace basename
}

/**
 * Normalized structured payload parsed from `pio_workbench` or `pio_app_snapshot`.
 */
export interface CockpitHydrationPayload {
  widget?: string; // Optional widget identifier ("cockpit")
  workspaceScope?: CockpitWorkspaceScope; // Effective workspace scope (`all`, `workspace`, `unbound`)
  activeProjectDir: string | null; // Active workspace path or null when none
  hasActiveProjectDir: boolean; // True when payload explicitly included activeProjectDir
  workspaces: string[] | undefined; // Registered workspace paths if provided
  devices: CockpitSerialDevice[] | undefined; // Connected serial devices if provided
  commands: CockpitCommandRecord[] | undefined; // Recent compact command records if provided
  spoolers: Record<string, CockpitSpoolerState> | undefined; // Active spoolers if provided
  lockState: CockpitLockState | undefined; // Hardware lock status if provided
  prefs: CockpitPrefs | undefined; // Saved UI preferences if provided
  revision: number | undefined; // Monotonic tracker revision if provided
  savedLogs?: CockpitSavedLogFile[]; // Recent saved workspace log files if provided
  projectContext: CockpitProjectContext | undefined; // Project summary if provided
  focus: CockpitFocusTab | undefined; // Requested tab focus from pio_workbench
  taskId: string | undefined; // Requested selected task ID from pio_workbench
}

/**
 * Structured payload returned by `pio_app_read_log_tail`.
 */
export interface CockpitLogTailResult {
  logPath: string | null; // Resolved disk log path, or null for in-memory tracker buffer
  text: string; // Secret-redacted trailing log contents
  bytesReturned: number; // UTF-8 byte count of text
  truncated: boolean; // True when older lines/bytes were omitted to fit ceiling
}

/**
 * Structured payload returned by `pio_app_save_prefs`.
 */
export interface CockpitSavePrefsResult {
  saved: boolean; // True when preferences persisted atomically
  updatedAt: string; // ISO-8601 save timestamp
  prefs: CockpitPrefs; // Resulting merged UI preferences
}

/**
 * Structured payload returned by `pio_app_manage_workspaces`.
 */
export interface CockpitManageWorkspacesResult {
  action: "list" | "add" | "remove"; // Executed workspace registry operation
  workspaces: string[]; // Updated list of registered workspace directories
  activeProjectDir: string | null; // Active workspace path or null when empty
  prefs?: CockpitPrefs; // Updated preferences snapshot
}

/**
 * Project validation summary returned inside `pio_project_context`.
 */
export interface CockpitProjectValidation {
  success: boolean; // True when project configuration passes validation
  boardIds: string[]; // Declared board IDs across environments
  missingConfigEntries: string[]; // Missing or suspect config entries
  nextSteps: string[]; // Recommended follow-up hints
}

/**
 * Normalized section of `platformio.ini` returned by `pio_project_context({ includeConfig: true })`.
 */
export interface CockpitConfigSection {
  section: string; // Section name (e.g., env:esp32s3)
  entries: Array<{ key: string; value: string }>; // Key/value config pairs
}

/**
 * Normalized response from `pio_project_context({ includeConfig: true, validate: true })`.
 */
export interface CockpitProjectContextResult {
  projectDir: string; // Validated project directory
  context?: CockpitProjectContext; // Refreshed context metadata
  validation?: CockpitProjectValidation; // Validation findings
  configSections: CockpitConfigSection[]; // Parsed config sections
}

/**
 * Single dependency finding returned by `pio_libraries({ mode: "deps_check" })`.
 */
export interface CockpitDepIssue {
  severity: string; // Finding severity (error, warning, info)
  message: string; // Diagnostic summary
  library?: string; // Optional related library identifier
}

/**
 * Dependency inspection summary from `pio_libraries({ mode: "deps_check" })`.
 */
export interface CockpitDepsCheckResult {
  ok: boolean; // True when dependency check completed without errors
  environment?: string; // Audited PlatformIO environment
  summary: string; // Human-readable summary line
  counts: { error: number; warning: number; info: number }; // Severity totals
  declaredCount: number; // Count of declared lib_deps entries
  installedCount: number; // Count of observed installed libraries
  issues: CockpitDepIssue[]; // Individual dependency findings
}

/**
 * Installed library entry returned by `pio_libraries({ mode: "installed" })`.
 */
export interface CockpitInstalledLib {
  id?: number; // Registry ID when available
  name: string; // Library name
  version?: string; // Installed version string
  description?: string; // Optional short description
}

/**
 * Installed library list returned by `pio_libraries({ mode: "installed" })`.
 */
export interface CockpitInstalledLibsResult {
  total: number; // Total installed libraries
  returned: number; // Returned slice size
  libraries: CockpitInstalledLib[]; // Normalized library descriptors
}

/**
 * UI state backing the fallback Full Log Tail Drawer.
 */
export interface CockpitLogDrawerState {
  open: boolean; // True when the drawer is displayed
  loading: boolean; // True while `pio_app_read_log_tail` is in flight
  taskId?: string; // Target task ID for reload requests
  commandId?: string; // Target command ID for reload requests
  projectDir?: string; // Target workspace directory for reload requests
  requestedLogPath?: string; // Explicit log path requested, if any
  logPath: string | null; // Resolved path returned by server (or null for buffer)
  text: string; // Redacted log tail text
  bytesReturned: number; // Byte length reported by server
  truncated: boolean; // Whether server tail was truncated
  error: string | null; // Error message when tail read failed
}

const VALID_FOCUS_TABS = new Set<CockpitFocusTab>([
  "tasks",
  "logs",
  "devices",
  "config",
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Type guard verifying whether an arbitrary value is a valid {@link CockpitFocusTab}.
 *
 * @param value - Unknown focus value from tool input or structuredContent.
 * @returns `true` if `value` is one of `"tasks" | "logs" | "devices" | "config"`.
 */
export function isCockpitFocusTab(value: unknown): value is CockpitFocusTab {
  return (
    typeof value === "string" &&
    VALID_FOCUS_TABS.has(value as CockpitFocusTab)
  );
}

/**
 * Normalizes an incoming focus target (including legacy `"logs"`) to a valid
 * top-level {@link CockpitViewTab}.
 *
 * @param value - Unknown focus value from tool input or structuredContent.
 * @returns Normalized `"tasks" | "devices" | "config"` view tab, or `undefined`.
 */
export function normalizeCockpitFocusTab(
  value: unknown,
): CockpitViewTab | undefined {
  if (value === "logs" || value === "tasks") {
    return "tasks";
  }
  if (value === "devices" || value === "config") {
    return value;
  }
  return undefined;
}

/**
 * Normalizes an arbitrary string preference into a supported {@link CockpitSourceFilter}.
 *
 * @param value - Raw filter string from preferences or controls.
 * @returns Normalized `"all" | "agent" | "dashboard"` filter value.
 */
export function normalizeSourceFilter(value: unknown): CockpitSourceFilter {
  if (value === "agent" || value === "dashboard" || value === "all") {
    return value;
  }
  return "all";
}

function normalizeTaskRecord(raw: unknown): CockpitTaskRecord | null {
  if (!isRecord(raw) || typeof raw.taskId !== "string") {
    return null;
  }
  const logPaths = Array.isArray(raw.logPaths)
    ? raw.logPaths.filter((entry): entry is string => typeof entry === "string")
    : undefined;
  return {
    taskId: raw.taskId,
    type: typeof raw.type === "string" ? raw.type : "task",
    status: typeof raw.status === "string" ? raw.status : "inactive",
    ...(typeof raw.commandDesc === "string"
      ? { commandDesc: raw.commandDesc }
      : {}),
    ...(typeof raw.pid === "number" && Number.isFinite(raw.pid)
      ? { pid: raw.pid }
      : {}),
    ...(typeof raw.port === "string" ? { port: raw.port } : {}),
    ...(typeof raw.exitCode === "number" ? { exitCode: raw.exitCode } : {}),
    ...(logPaths && logPaths.length > 0 ? { logPaths } : {}),
    ...(typeof raw.error === "string" ? { error: raw.error } : {}),
  };
}

/**
 * Normalizes an unknown array of compact command records safely.
 *
 * @param raw - Unknown array from snapshot, workbench, or delta payload.
 * @returns Validated {@link CockpitCommandRecord} array.
 */
export function normalizeCommands(raw: unknown): CockpitCommandRecord[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const commands: CockpitCommandRecord[] = [];
  for (const item of raw) {
    if (!isRecord(item) || typeof item.id !== "string") {
      continue;
    }
    const tasks = Array.isArray(item.tasks)
      ? item.tasks
          .map(normalizeTaskRecord)
          .filter((task): task is CockpitTaskRecord => task !== null)
      : [];
    commands.push({
      id: item.id,
      commandDesc:
        typeof item.commandDesc === "string" ? item.commandDesc : item.id,
      timestamp: typeof item.timestamp === "number" ? item.timestamp : 0,
      status: typeof item.status === "string" ? item.status : "running",
      ...(typeof item.mcpToolName === "string"
        ? { mcpToolName: item.mcpToolName }
        : {}),
      ...(typeof item.source === "string" ? { source: item.source } : {}),
      ...(typeof item.projectDir === "string" && item.projectDir.trim().length > 0
        ? { projectDir: item.projectDir }
        : {}),
      ...(typeof item.projectName === "string" && item.projectName.trim().length > 0
        ? { projectName: item.projectName }
        : {}),
      ...(typeof item.error === "string" ? { error: item.error } : {}),
      ...(item.mcpRequest !== undefined
        ? { mcpRequest: item.mcpRequest }
        : {}),
      ...(item.mcpResponse !== undefined
        ? { mcpResponse: item.mcpResponse }
        : {}),
      tasks,
    });
  }
  return commands;
}

/**
 * Normalizes an unknown array of serial devices safely.
 *
 * @param raw - Unknown array from snapshot, workbench, or delta payload.
 * @returns Validated {@link CockpitSerialDevice} array.
 */
export function normalizeDevices(raw: unknown): CockpitSerialDevice[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const devices: CockpitSerialDevice[] = [];
  for (const item of raw) {
    if (!isRecord(item) || typeof item.port !== "string") {
      continue;
    }
    devices.push({
      port: item.port,
      description:
        typeof item.description === "string" ? item.description : "Serial port",
      hwid: typeof item.hwid === "string" ? item.hwid : "",
      ...(typeof item.detectedBoard === "string"
        ? { detectedBoard: item.detectedBoard }
        : {}),
      ...(item.claim !== undefined ? { claim: item.claim } : {}),
    });
  }
  return devices;
}

/**
 * Normalizes an unknown spooler map safely.
 *
 * @param raw - Unknown spoolers object keyed by serial port.
 * @returns Typed map of {@link CockpitSpoolerState}.
 */
export function normalizeSpoolers(
  raw: unknown,
): Record<string, CockpitSpoolerState> {
  if (!isRecord(raw)) {
    return {};
  }
  const normalized: Record<string, CockpitSpoolerState> = {};
  for (const [port, value] of Object.entries(raw)) {
    if (isRecord(value)) {
      normalized[port] = value as CockpitSpoolerState;
    }
  }
  return normalized;
}

/**
 * Normalizes an unknown hardware lock snapshot safely.
 *
 * @param raw - Unknown lockState payload.
 * @returns Validated {@link CockpitLockState} or `undefined`.
 */
export function normalizeLockState(raw: unknown): CockpitLockState | undefined {
  if (!isRecord(raw) || typeof raw.isLocked !== "boolean") {
    return undefined;
  }
  return {
    isLocked: raw.isLocked,
    ...(typeof raw.sessionId === "string" ? { sessionId: raw.sessionId } : {}),
    ...(typeof raw.reason === "string" ? { reason: raw.reason } : {}),
    ...(typeof raw.lockedAt === "number" ? { lockedAt: raw.lockedAt } : {}),
    ...(typeof raw.timestamp === "number" ? { timestamp: raw.timestamp } : {}),
  };
}

function parseStringRecord(raw: unknown): Record<string, string> | undefined {
  if (!isRecord(raw)) {
    return undefined;
  }
  const result: Record<string, string> = {};
  let hasEntry = false;
  for (const [key, val] of Object.entries(raw)) {
    if (typeof val === "string") {
      result[key] = val;
      hasEntry = true;
    }
  }
  return hasEntry ? result : undefined;
}

/**
 * Validates and normalizes persisted Cockpit UI preferences from snapshot or
 * `pio_app_save_prefs` responses.
 *
 * @param raw - Unknown preferences object.
 * @returns Normalized {@link CockpitPrefs} or `undefined` when invalid.
 */
export function parseCockpitPrefs(raw: unknown): CockpitPrefs | undefined {
  if (!isRecord(raw)) {
    return undefined;
  }
  const serialFilters = parseStringRecord(raw.serialFilters);
  const selectedEnvs = parseStringRecord(raw.selectedEnvs);
  const openTabs = Array.isArray(raw.openTabs)
    ? raw.openTabs.filter(
        (tab): tab is CockpitOpenTabRef =>
          isRecord(tab) &&
          typeof tab.id === "string" &&
          typeof tab.title === "string" &&
          (tab.kind === "log" ||
            tab.kind === "serial" ||
            tab.kind === "file" ||
            tab.kind === "task"),
      )
    : undefined;

  return {
    ...(typeof raw.activeWorkspace === "string"
      ? { activeWorkspace: raw.activeWorkspace }
      : {}),
    ...(typeof raw.autoTrack === "boolean"
      ? { autoTrack: raw.autoTrack }
      : {}),
    ...(typeof raw.hasLogsOnly === "boolean"
      ? { hasLogsOnly: raw.hasLogsOnly }
      : {}),
    ...(typeof raw.sourceFilter === "string"
      ? { sourceFilter: raw.sourceFilter }
      : {}),
    ...(openTabs !== undefined ? { openTabs } : {}),
    ...(serialFilters !== undefined ? { serialFilters } : {}),
    ...(selectedEnvs !== undefined ? { selectedEnvs } : {}),
    ...(typeof raw.defaultBootCaptureSeconds === "number" &&
    Number.isFinite(raw.defaultBootCaptureSeconds) &&
    raw.defaultBootCaptureSeconds >= 0 &&
    raw.defaultBootCaptureSeconds <= 60
      ? { defaultBootCaptureSeconds: raw.defaultBootCaptureSeconds }
      : {}),
    ...(typeof raw.updatedAt === "string"
      ? { updatedAt: raw.updatedAt }
      : {}),
  };
}

/**
 * Normalizes an unknown array of saved workspace log entries safely.
 *
 * @param raw - Unknown array from `pio_app_snapshot` `savedLogs`.
 * @returns Validated {@link CockpitSavedLogFile} array.
 */
export function normalizeSavedLogs(raw: unknown): CockpitSavedLogFile[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const entries: CockpitSavedLogFile[] = [];
  for (const item of raw) {
    if (
      !isRecord(item) ||
      typeof item.path !== "string" ||
      item.path.trim().length === 0
    ) {
      continue;
    }
    const fallbackName = item.path.split(/[\\/]/).pop() ?? item.path;
    entries.push({
      path: item.path,
      name:
        typeof item.name === "string" && item.name.trim().length > 0
          ? item.name
          : fallbackName,
      category:
        typeof item.category === "string" && item.category.trim().length > 0
          ? item.category
          : "logs",
      sizeBytes:
        typeof item.sizeBytes === "number" && Number.isFinite(item.sizeBytes)
          ? item.sizeBytes
          : 0,
      mtimeMs:
        typeof item.mtimeMs === "number" && Number.isFinite(item.mtimeMs)
          ? item.mtimeMs
          : 0,
      ...(typeof item.projectDir === "string" && item.projectDir.trim().length > 0
        ? { projectDir: item.projectDir }
        : {}),
      ...(typeof item.projectName === "string" && item.projectName.trim().length > 0
        ? { projectName: item.projectName }
        : {}),
    });
  }
  return entries;
}

function normalizeProjectContext(
  raw: unknown,
): CockpitProjectContext | undefined {
  if (!isRecord(raw) || typeof raw.projectDir !== "string") {
    return undefined;
  }
  return {
    projectDir: raw.projectDir,
    hasPlatformioIni: Boolean(raw.hasPlatformioIni),
    ...(Array.isArray(raw.environments)
      ? {
          environments: raw.environments.filter(
            (e): e is string => typeof e === "string",
          ),
        }
      : {}),
    ...(typeof raw.defaultEnvironment === "string"
      ? { defaultEnvironment: raw.defaultEnvironment }
      : {}),
    ...(typeof raw.board === "string" ? { board: raw.board } : {}),
    ...(Array.isArray(raw.sourceFiles)
      ? {
          sourceFiles: raw.sourceFiles.filter(
            (f): f is string => typeof f === "string",
          ),
        }
      : {}),
    ...(Array.isArray(raw.libDeps)
      ? {
          libDeps: raw.libDeps.filter((d): d is string => typeof d === "string"),
        }
      : {}),
    ...(typeof raw.cacheReady === "boolean"
      ? { cacheReady: raw.cacheReady }
      : {}),
    ...(typeof raw.firmwarePath === "string"
      ? { firmwarePath: raw.firmwarePath }
      : {}),
    ...(Array.isArray(raw.nextSteps)
      ? {
          nextSteps: raw.nextSteps.filter(
            (s): s is string => typeof s === "string",
          ),
        }
      : {}),
  };
}

/**
 * Parses `structuredContent` returned by `pio_workbench` or `pio_app_snapshot`.
 *
 * @param raw - Unknown `structuredContent` object.
 * @returns Normalized {@link CockpitHydrationPayload}, or `null` when invalid.
 */
export function parseCockpitPayload(
  raw: unknown,
): CockpitHydrationPayload | null {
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

  const workspaces = Array.isArray(raw.workspaces)
    ? raw.workspaces.filter((w): w is string => typeof w === "string")
    : undefined;

  const workspaceScope: CockpitWorkspaceScope | undefined =
    raw.workspaceScope === "all" ||
    raw.workspaceScope === "workspace" ||
    raw.workspaceScope === "unbound"
      ? raw.workspaceScope
      : undefined;

  return {
    ...(typeof raw.widget === "string" ? { widget: raw.widget } : {}),
    ...(workspaceScope !== undefined ? { workspaceScope } : {}),
    activeProjectDir,
    hasActiveProjectDir,
    workspaces,
    devices: Array.isArray(raw.devices)
      ? normalizeDevices(raw.devices)
      : undefined,
    commands: Array.isArray(raw.commands)
      ? normalizeCommands(raw.commands)
      : undefined,
    spoolers: isRecord(raw.spoolers)
      ? normalizeSpoolers(raw.spoolers)
      : undefined,
    lockState: normalizeLockState(raw.lockState),
    prefs: parseCockpitPrefs(raw.prefs),
    revision: typeof raw.revision === "number" ? raw.revision : undefined,
    ...(Array.isArray(raw.savedLogs)
      ? { savedLogs: normalizeSavedLogs(raw.savedLogs) }
      : {}),
    projectContext: normalizeProjectContext(raw.projectContext),
    focus: isCockpitFocusTab(raw.focus) ? raw.focus : undefined,
    taskId:
      typeof raw.taskId === "string" && raw.taskId.trim().length > 0
        ? raw.taskId
        : undefined,
  };
}

/**
 * Parses `structuredContent` returned by `pio_app_read_log_tail`.
 *
 * @param raw - Unknown `structuredContent` object.
 * @returns Validated {@link CockpitLogTailResult} or `null` when malformed.
 */
export function parseLogTailResult(raw: unknown): CockpitLogTailResult | null {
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
 * @returns Validated {@link CockpitSavePrefsResult} or `null` when malformed.
 */
export function parseSavePrefsResult(
  raw: unknown,
): CockpitSavePrefsResult | null {
  if (!isRecord(raw) || typeof raw.saved !== "boolean") {
    return null;
  }
  return {
    saved: raw.saved,
    updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : "",
    prefs: parseCockpitPrefs(raw.prefs) ?? {},
  };
}

/**
 * Parses `structuredContent` returned by `pio_app_manage_workspaces`.
 *
 * @param raw - Unknown `structuredContent` object.
 * @returns Validated {@link CockpitManageWorkspacesResult} or `null` when malformed.
 */
export function parseManageWorkspacesResult(
  raw: unknown,
): CockpitManageWorkspacesResult | null {
  if (
    !isRecord(raw) ||
    (raw.action !== "list" && raw.action !== "add" && raw.action !== "remove")
  ) {
    return null;
  }
  const workspaces = Array.isArray(raw.workspaces)
    ? raw.workspaces.filter((w): w is string => typeof w === "string")
    : [];
  const activeProjectDir =
    typeof raw.activeProjectDir === "string" &&
    raw.activeProjectDir.trim().length > 0
      ? raw.activeProjectDir
      : null;

  return {
    action: raw.action,
    workspaces,
    activeProjectDir,
    prefs: parseCockpitPrefs(raw.prefs),
  };
}

function normalizeSerialSession(raw: unknown): CockpitSerialSession | null {
  if (!isRecord(raw) || typeof raw.sessionId !== "string") {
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
    sessionId: raw.sessionId,
    projectDir: typeof raw.projectDir === "string" ? raw.projectDir : "",
    path: portPath,
    baudRate: typeof raw.baudRate === "number" ? raw.baudRate : 115200,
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
      ? { spoolLogPath: raw.spoolLogPath }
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
 * Parses `structuredContent` returned by `pio_serial_monitor({ action: "status" })`.
 *
 * @param raw - Unknown `structuredContent` object.
 * @returns Session array when payload is a valid status response, or `null` otherwise.
 */
export function parseSerialStatusSessions(
  raw: unknown,
): CockpitSerialSession[] | null {
  if (!isRecord(raw) || !Array.isArray(raw.sessions)) {
    return null;
  }
  return raw.sessions
    .map(normalizeSerialSession)
    .filter((item): item is CockpitSerialSession => item !== null);
}

/**
 * Parses a single serial session descriptor from `pio_serial_monitor` start/stop output.
 *
 * @param raw - Unknown `structuredContent` object.
 * @returns Normalized {@link CockpitSerialSession} or `null` when unavailable.
 */
export function parseSerialActionSession(
  raw: unknown,
): CockpitSerialSession | null {
  if (!isRecord(raw)) {
    return null;
  }
  if (isRecord(raw.session)) {
    const nested = normalizeSerialSession(raw.session);
    if (nested) {
      return nested;
    }
  }
  return normalizeSerialSession(raw);
}

function formatConfigValue(value: unknown): string {
  if (Array.isArray(value)) {
    return value.map((item) => String(item)).join(", ");
  }
  if (value === null || value === undefined) {
    return "";
  }
  if (typeof value === "object") {
    return JSON.stringify(value);
  }
  return String(value);
}

function normalizeConfigSections(rawConfig: unknown): CockpitConfigSection[] {
  const sections: CockpitConfigSection[] = [];
  if (Array.isArray(rawConfig)) {
    for (const item of rawConfig) {
      if (!Array.isArray(item) || item.length < 2) {
        continue;
      }
      const section = String(item[0]);
      const rawEntries = item[1];
      const entries: Array<{ key: string; value: string }> = [];
      if (Array.isArray(rawEntries)) {
        for (const pair of rawEntries) {
          if (Array.isArray(pair) && pair.length >= 2) {
            entries.push({
              key: String(pair[0]),
              value: formatConfigValue(pair[1]),
            });
          }
        }
      } else if (isRecord(rawEntries)) {
        for (const [key, val] of Object.entries(rawEntries)) {
          entries.push({ key, value: formatConfigValue(val) });
        }
      }
      sections.push({ section, entries });
    }
    return sections;
  }

  if (isRecord(rawConfig)) {
    for (const [section, rawEntries] of Object.entries(rawConfig)) {
      const entries: Array<{ key: string; value: string }> = [];
      if (isRecord(rawEntries)) {
        for (const [key, val] of Object.entries(rawEntries)) {
          entries.push({ key, value: formatConfigValue(val) });
        }
      } else if (Array.isArray(rawEntries)) {
        for (const pair of rawEntries) {
          if (Array.isArray(pair) && pair.length >= 2) {
            entries.push({
              key: String(pair[0]),
              value: formatConfigValue(pair[1]),
            });
          }
        }
      }
      sections.push({ section, entries });
    }
  }

  return sections;
}

/**
 * Parses `structuredContent` returned by `pio_project_context({ includeConfig: true, validate: true })`.
 *
 * @param raw - Unknown `structuredContent` object.
 * @returns Validated {@link CockpitProjectContextResult} or `null` when malformed.
 */
export function parseProjectContextResult(
  raw: unknown,
): CockpitProjectContextResult | null {
  if (!isRecord(raw) || typeof raw.projectDir !== "string") {
    return null;
  }

  let validation: CockpitProjectValidation | undefined;
  if (isRecord(raw.validation)) {
    validation = {
      success: Boolean(raw.validation.success),
      boardIds: Array.isArray(raw.validation.boardIds)
        ? raw.validation.boardIds.filter(
            (item): item is string => typeof item === "string",
          )
        : [],
      missingConfigEntries: Array.isArray(raw.validation.missingConfigEntries)
        ? raw.validation.missingConfigEntries.filter(
            (item): item is string => typeof item === "string",
          )
        : [],
      nextSteps: Array.isArray(raw.validation.nextSteps)
        ? raw.validation.nextSteps.filter(
            (item): item is string => typeof item === "string",
          )
        : [],
    };
  }

  return {
    projectDir: raw.projectDir,
    context: normalizeProjectContext(raw.context),
    ...(validation ? { validation } : {}),
    configSections: normalizeConfigSections(raw.config),
  };
}

/**
 * Parses `structuredContent` returned by `pio_libraries({ mode: "deps_check" })`.
 *
 * @param raw - Unknown `structuredContent` object.
 * @returns Validated {@link CockpitDepsCheckResult} or `null` when malformed.
 */
export function parseDepsCheckResult(
  raw: unknown,
): CockpitDepsCheckResult | null {
  if (!isRecord(raw) || typeof raw.summary !== "string") {
    return null;
  }
  const countsRaw = isRecord(raw.counts) ? raw.counts : {};
  const issuesRaw = Array.isArray(raw.issues) ? raw.issues : [];
  const issues: CockpitDepIssue[] = [];
  for (const item of issuesRaw) {
    if (!isRecord(item)) {
      continue;
    }
    const message =
      typeof item.message === "string"
        ? item.message
        : typeof item.reason === "string"
          ? item.reason
          : typeof item.title === "string"
            ? item.title
            : JSON.stringify(item);
    issues.push({
      severity: typeof item.severity === "string" ? item.severity : "info",
      message,
      ...(typeof item.library === "string" ? { library: item.library } : {}),
    });
  }

  return {
    ok: typeof raw.ok === "boolean" ? raw.ok : issues.length === 0,
    ...(typeof raw.environment === "string"
      ? { environment: raw.environment }
      : {}),
    summary: raw.summary,
    counts: {
      error: typeof countsRaw.error === "number" ? countsRaw.error : 0,
      warning: typeof countsRaw.warning === "number" ? countsRaw.warning : 0,
      info: typeof countsRaw.info === "number" ? countsRaw.info : 0,
    },
    declaredCount: Array.isArray(raw.declared) ? raw.declared.length : 0,
    installedCount: Array.isArray(raw.installed) ? raw.installed.length : 0,
    issues,
  };
}

/**
 * Parses `structuredContent` returned by `pio_libraries({ mode: "installed" })`.
 *
 * @param raw - Unknown `structuredContent` object.
 * @returns Validated {@link CockpitInstalledLibsResult} or `null` when malformed.
 */
export function parseInstalledLibsResult(
  raw: unknown,
): CockpitInstalledLibsResult | null {
  if (!isRecord(raw) || !Array.isArray(raw.libraries)) {
    return null;
  }
  const libraries: CockpitInstalledLib[] = [];
  for (const item of raw.libraries) {
    if (!isRecord(item) || typeof item.name !== "string") {
      continue;
    }
    libraries.push({
      ...(typeof item.id === "number" ? { id: item.id } : {}),
      name: item.name,
      ...(typeof item.version === "string" ? { version: item.version } : {}),
      ...(typeof item.description === "string"
        ? { description: item.description }
        : {}),
    });
  }

  return {
    total: typeof raw.total === "number" ? raw.total : libraries.length,
    returned: typeof raw.returned === "number" ? raw.returned : libraries.length,
    libraries,
  };
}
