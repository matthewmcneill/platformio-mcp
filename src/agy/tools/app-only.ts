/**
 * Antigravity App-Only UI Plumbing Tools
 * Registers the 7 app-only MCP tools (`_meta.ui.visibility: ["app"]`) for
 * single-flight workbench hydration, coalesced delta polling, bounded secret-redacted
 * log tail reading, atomic UI preferences persistence, interactive ELF size symbol
 * querying, non-polluting workspace registry management, and silent serial polling.
 *
 * Provides:
 * - ALL_WORKSPACES_SCOPE: Re-exported sentinel `"__all__"` for Global All-Workspaces mode.
 * - MAX_APP_LOG_TAIL_BYTES: Strict 128 KB ceiling for log tail reads.
 * - MAX_SNAPSHOT_SAVED_LOGS: Maximum 30 saved workspace log entries in snapshots.
 * - MAX_COMMAND_PAYLOAD_BYTES: Strict 2 KB ceiling for compacted MCP request/response payloads.
 * - AgyWorkbenchSurface: Supported Cockpit host surface types (`global` | `aux_pane`).
 * - AgyWorkspaceScope: Resolved workspace scope (`all` | `workspace` | `unbound`).
 * - SavedWorkspaceLogEntry: Metadata shape for discovered workspace `.log` files.
 * - PioAppOnlyDeps: Dependencies injected into registerMvpAppTools.
 * - PioAppSnapshotInputSchema: Zod raw input shape for pio_app_snapshot.
 * - PioAppPollDeltaInputSchema: Zod raw input shape for pio_app_poll_delta.
 * - PioAppReadLogTailInputSchema: Zod raw input shape for pio_app_read_log_tail.
 * - PioAppSavePrefsInputSchema: Zod raw input shape for pio_app_save_prefs.
 * - PioAppQuerySizeSymbolsInputSchema: Zod raw input shape for pio_app_query_size_symbols.
 * - PioAppManageWorkspacesInputSchema: Zod raw input shape for pio_app_manage_workspaces.
 * - PioAppSerialPollInputSchema: Zod raw input shape for pio_app_serial_poll.
 * - compactCommandRecord: Serializes a CommandRecord with secret redaction and bounded payloads.
 * - listWorkspaceSavedLogs: Symlink-safe scanner for `.pio-mcp-workspace/logs/`.
 * - readAggregatedCommands: Chronologically merges cached commands across up to 25 workspaces.
 * - listAggregatedSavedLogs: Merges saved `.log` files across up to 25 workspaces.
 * - registerMvpAppTools: Registers all 7 app-only tools on McpServer.
 */

import fs from "node:fs";
import path from "node:path";
import { registerAppTool } from "@modelcontextprotocol/ext-apps/server";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { SizeSymbol } from "../../core/analysis/size-parser.js";
import { firmwareSizeReport } from "../../tools/analysis.js";
import { listDevices } from "../../tools/devices.js";
import { getSpoolerStates } from "../../tools/monitor.js";
import { getProjectContext, isValidProject } from "../../tools/projects.js";
import { redactSecretsInText } from "../../core/policy/redact.js";
import type { ProjectContext, SerialDevice } from "../../types.js";
import {
  findCommandAcrossWorkspaces,
  getCommandHistory,
  type CommandRecord,
} from "../../utils/command-registry.js";
import { PlatformIOError } from "../../utils/errors.js";
import { hardwareLockManager } from "../../utils/lock-manager.js";
import { SERVER_DATA_DIR } from "../../utils/paths.js";
import { validateProjectPath } from "../../utils/validation.js";
import {
  addWorkspace,
  getWorkspaces,
  rewriteRegistry,
} from "../../utils/workspace-registry.js";
import { dispatchAgyTool } from "../dispatch.js";
import {
  buildAgyToolResult,
  enforceStructuredContentCeiling,
  redactUnknownSecrets,
} from "../result.js";
import {
  MAX_DISK_SYNC_WORKSPACES,
  type EventTracker,
  type LogBufferSlice,
} from "../state/event-tracker.js";
import {
  ALL_WORKSPACES_SCOPE,
  MAX_BOOT_CAPTURE_SECONDS,
  type PrefsStore,
  type UiPrefs,
  type UiTabRef,
} from "../state/prefs-store.js";
export { ALL_WORKSPACES_SCOPE };
import {
  getAgySerialService,
  type AgySerialService,
} from "../state/serial-service.js";
import {
  executeSerialRead,
  executeSerialStatus,
  type PioSerialDeps,
} from "./serial.js";

/** Maximum byte budget for `pio_app_read_log_tail` responses (128 KiB). */
export const MAX_APP_LOG_TAIL_BYTES = 128 * 1024;

const DEFAULT_LOG_TAIL_BYTES = 64 * 1024;
const MAX_APP_SNAPSHOT_BYTES = 256 * 1024;
const MAX_APP_DELTA_BYTES = 128 * 1024;
const MAX_APP_IDLE_DELTA_BYTES = 2 * 1024;
const MAX_APP_PREFS_BYTES = 4 * 1024;
const MAX_APP_SIZE_SYMBOLS_BYTES = 128 * 1024;
const MAX_APP_WORKSPACES_BYTES = 32 * 1024;
const DEFAULT_SIZE_SYMBOLS_LIMIT = 50;
const MAX_SIZE_SYMBOLS_LIMIT = 200;
const MAX_SNAPSHOT_COMMANDS = 25;
const MAX_SNAPSHOT_WORKSPACES = 50;
const MAX_COMMAND_CACHE_ENTRIES = 50;
const WORKSPACE_METADATA_DIR = ".pio-mcp-workspace";

/**
 * Supported Antigravity Cockpit host surfaces.
 */
export type AgyWorkbenchSurface = "global" | "aux_pane";

/**
 * Effective workspace scope resolved for a Cockpit snapshot or delta response.
 */
export type AgyWorkspaceScope = "all" | "workspace" | "unbound";

/** Maximum number of saved workspace `.log` entries returned by `pio_app_snapshot`. */
export const MAX_SNAPSHOT_SAVED_LOGS = 30;

/** Maximum UTF-8 byte budget for compacted `mcpRequest` and `mcpResponse` command payloads (2 KiB). */
export const MAX_COMMAND_PAYLOAD_BYTES = 2048;

const TRUNCATED_STRING_SUFFIX = "... [truncated]";

// Supported subdirectories inside `<projectDir>/.pio-mcp-workspace/logs/`.
const SAVED_LOG_SUBDIRS = ["build", "upload", "test", "serial"] as const;

/**
 * Metadata describing a regular `.log` file discovered inside a workspace's
 * `.pio-mcp-workspace/logs/` directory tree.
 */
export interface SavedWorkspaceLogEntry {
  path: string; // Absolute filesystem path to the regular `.log` file
  name: string; // Base `.log` filename
  category: string; // Log category (`logs`, `build`, `upload`, `test`, or `serial`)
  sizeBytes: number; // File size in bytes
  mtimeMs: number; // Last modification timestamp in milliseconds
  projectDir?: string; // Owning workspace directory path
  projectName?: string; // Basename of the owning workspace directory
}

/**
 * Dependencies required by the MVP app-only tool registrar.
 */
export interface PioAppOnlyDeps {
  tracker: EventTracker; // Started portalEvents tracker for revision and buffered logs
  prefsStore: PrefsStore; // Atomic UI preferences store inside --plugin-data
  serialService?: AgySerialService; // Unified single-owner serial service (defaults to singleton)
  deviceLister?: () => Promise<SerialDevice[]>; // Optional device scanner override
  cwdResolver?: () => string; // Optional working-directory resolver for aux_pane binding
}

/**
 * Zod raw input shape accepted by `pio_app_snapshot`.
 */
export const PioAppSnapshotInputSchema = {
  projectDir: z.string().optional(),
  surface: z.enum(["global", "aux_pane"]).optional(),
};

/**
 * Zod raw input shape accepted by `pio_app_poll_delta`.
 */
export const PioAppPollDeltaInputSchema = {
  projectDir: z.string().optional(),
  surface: z.enum(["global", "aux_pane"]).optional(),
  sinceRevision: z.number().int().min(0),
  activeTaskId: z.string().optional(),
  logCursor: z.number().int().min(0).optional(),
  serialCursors: z.record(z.string(), z.number().int().min(0)).optional(),
  activeLogPath: z.string().optional(),
};

/**
 * Zod raw input shape accepted by `pio_app_read_log_tail`.
 */
export const PioAppReadLogTailInputSchema = {
  taskId: z.string().optional(),
  commandId: z.string().optional(),
  projectDir: z.string().optional(),
  logPath: z.string().optional(),
  maxBytes: z.number().int().min(128).max(MAX_APP_LOG_TAIL_BYTES).optional(),
};

const AppOpenTabInputSchema = z.object({
  id: z.string().min(1),
  title: z.string(),
  kind: z.enum(["log", "serial", "file", "task"]).optional(),
  type: z.string().optional(),
  taskId: z.string().optional(),
  port: z.string().optional(),
  projectDir: z.string().optional(),
});

/**
 * Zod raw input shape accepted by `pio_app_save_prefs`.
 */
export const PioAppSavePrefsInputSchema = {
  activeWorkspace: z.string().optional(),
  autoTrack: z.boolean().optional(),
  sourceFilter: z.string().optional(),
  hasLogsOnly: z.boolean().optional(),
  openTabs: z.array(AppOpenTabInputSchema).max(50).optional(),
  serialFilters: z.record(z.string(), z.string()).optional(),
  selectedEnvs: z.record(z.string(), z.string()).optional(),
  defaultBootCaptureSeconds: z
    .number()
    .min(0)
    .max(MAX_BOOT_CAPTURE_SECONDS)
    .optional(),
};

/**
 * Zod raw input shape accepted by `pio_app_query_size_symbols`.
 */
export const PioAppQuerySizeSymbolsInputSchema = {
  projectDir: z.string().min(1),
  environment: z.string().min(1).max(50),
  filter: z.string().max(4096).optional(),
  query: z.string().max(4096).optional(),
  section: z.string().max(64).optional(),
  offset: z.number().int().min(0).optional(),
  limit: z.number().int().min(1).max(MAX_SIZE_SYMBOLS_LIMIT).optional(),
  expectedElfSha256: z
    .string()
    .regex(/^[a-fA-F0-9]{64}$/)
    .optional(),
};

/**
 * Zod raw input shape accepted by `pio_app_manage_workspaces`.
 */
export const PioAppManageWorkspacesInputSchema = {
  action: z.enum(["list", "add", "remove"]),
  dir: z.string().optional(),
};

/**
 * Zod raw input shape accepted by `pio_app_serial_poll`.
 */
export const PioAppSerialPollInputSchema = {
  action: z.enum(["status", "read"]).optional(),
  projectDir: z.string().optional(),
  sessionId: z.string().optional(),
  port: z.string().optional(),
  cursor: z.number().int().min(0).optional(),
  maxLines: z.number().int().min(1).max(1000).optional(),
  durationSeconds: z.number().min(0).max(120).optional(),
};

function sliceWithoutLoneSurrogate(text: string, maxChars: number): string {
  if (maxChars <= 0) {
    return "";
  }
  let end = Math.min(text.length, maxChars);
  if (end > 0 && end < text.length) {
    const lastCode = text.charCodeAt(end - 1);
    if (lastCode >= 0xd800 && lastCode <= 0xdbff) {
      end -= 1;
    }
  }
  return text.slice(0, end);
}

function truncateStringToJsonBytes(
  value: string,
  suffix: string,
  maxBytes: number,
): string {
  const suffixBytes = Buffer.byteLength(JSON.stringify(suffix), "utf8");
  if (suffixBytes > maxBytes) {
    let lo = 0;
    let hi = value.length;
    while (lo < hi) {
      const mid = Math.floor((lo + hi + 1) / 2);
      const candidate = sliceWithoutLoneSurrogate(value, mid);
      if (Buffer.byteLength(JSON.stringify(candidate), "utf8") <= maxBytes) {
        lo = mid;
      } else {
        hi = mid - 1;
      }
    }
    return sliceWithoutLoneSurrogate(value, lo);
  }

  let lo = 0;
  let hi = value.length;
  while (lo < hi) {
    const mid = Math.floor((lo + hi + 1) / 2);
    const candidate = `${sliceWithoutLoneSurrogate(value, mid)}${suffix}`;
    if (Buffer.byteLength(JSON.stringify(candidate), "utf8") <= maxBytes) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }
  return `${sliceWithoutLoneSurrogate(value, lo)}${suffix}`;
}

function boundCommandPayload(
  value: unknown,
  maxBytes: number = MAX_COMMAND_PAYLOAD_BYTES,
): unknown {
  if (value === undefined) {
    return undefined;
  }

  const redacted = redactUnknownSecrets(value);

  let serialized: string | undefined;
  let isJsonSerializable = true;
  try {
    serialized = JSON.stringify(redacted);
  } catch {
    serialized = undefined;
    isJsonSerializable = false;
  }

  if (serialized === undefined) {
    serialized = String(redacted);
    isJsonSerializable = false;
  }

  if (Buffer.byteLength(serialized, "utf8") <= maxBytes) {
    return isJsonSerializable ? redacted : serialized;
  }

  if (typeof redacted === "string") {
    return truncateStringToJsonBytes(redacted, TRUNCATED_STRING_SUFFIX, maxBytes);
  }

  const initialPreviewMaxChars = Math.max(128, maxBytes - 64);
  const basePreview = sliceWithoutLoneSurrogate(serialized, initialPreviewMaxChars);
  const buildPreviewResult = (
    preview: string,
  ): { truncated: true; preview: string } => ({
    truncated: true,
    preview,
  });

  const initialCandidate = buildPreviewResult(`${basePreview}...`);
  if (Buffer.byteLength(JSON.stringify(initialCandidate), "utf8") <= maxBytes) {
    return initialCandidate;
  }

  const minPreviewBytes = Buffer.byteLength(
    JSON.stringify(buildPreviewResult("...")),
    "utf8",
  );
  if (minPreviewBytes > maxBytes) {
    return { truncated: true, preview: "" };
  }

  let lo = 0;
  let hi = basePreview.length;
  while (lo < hi) {
    const mid = Math.floor((lo + hi + 1) / 2);
    const candidate = buildPreviewResult(
      `${sliceWithoutLoneSurrogate(basePreview, mid)}...`,
    );
    if (Buffer.byteLength(JSON.stringify(candidate), "utf8") <= maxBytes) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }

  return buildPreviewResult(`${sliceWithoutLoneSurrogate(basePreview, lo)}...`);
}

/**
 * Compacts and redacts a command registry entry for Cockpit snapshot, delta,
 * and workbench payloads, bounding `mcpRequest` and `mcpResponse` to
 * `MAX_COMMAND_PAYLOAD_BYTES` while preserving task command descriptions and PIDs.
 *
 * @param record - Raw command record from the command registry.
 * @param projectDir - Optional owning workspace directory used to tag `projectDir` and `projectName`.
 * @returns Compacted, secret-redacted command object safe for MCP payloads.
 */
export function compactCommandRecord(
  record: CommandRecord,
  projectDir?: string,
): Record<string, unknown> {
  const trimmedProjectDir = projectDir?.trim();
  const projectName = trimmedProjectDir
    ? path.basename(trimmedProjectDir) || trimmedProjectDir
    : undefined;

  return {
    id: record.id,
    commandDesc: redactSecretsInText(record.commandDesc),
    timestamp: record.timestamp,
    status: record.status,
    mcpToolName: record.mcpToolName,
    source: record.source,
    ...(trimmedProjectDir
      ? { projectDir: trimmedProjectDir, projectName }
      : {}),
    ...(record.error ? { error: redactSecretsInText(record.error) } : {}),
    ...(record.mcpRequest !== undefined
      ? { mcpRequest: boundCommandPayload(record.mcpRequest) }
      : {}),
    ...(record.mcpResponse !== undefined
      ? { mcpResponse: boundCommandPayload(record.mcpResponse) }
      : {}),
    tasks: (record.tasks ?? []).map((task) => ({
      taskId: task.taskId,
      type: task.type,
      status: task.status,
      ...(task.commandDesc
        ? { commandDesc: redactSecretsInText(task.commandDesc) }
        : {}),
      ...(typeof task.pid === "number" ? { pid: task.pid } : {}),
      ...(task.port ? { port: task.port } : {}),
      ...(task.exitCode !== undefined ? { exitCode: task.exitCode } : {}),
      ...(task.logPaths ? { logPaths: task.logPaths } : {}),
      ...(task.error ? { error: redactSecretsInText(task.error) } : {}),
    })),
  };
}

async function listWorkspacesBounded(): Promise<string[]> {
  try {
    return (await getWorkspaces()).slice(0, MAX_SNAPSHOT_WORKSPACES);
  } catch {
    return [];
  }
}

async function resolveSnapshotDevices(
  tracker: EventTracker,
  deviceLister?: () => Promise<SerialDevice[]>,
): Promise<SerialDevice[]> {
  const cached = tracker.getDevices();
  if (cached.length > 0) {
    return cached;
  }

  try {
    const scan = deviceLister ?? listDevices;
    return await scan();
  } catch {
    return cached;
  }
}

function resolveSpoolerSnapshot(tracker: EventTracker): Record<string, unknown> {
  const live = getSpoolerStates();
  return Object.keys(live).length > 0 ? live : tracker.getSpoolerStates();
}

function canonicalizeExistingOrNearest(targetPath: string): string {
  const resolved = path.resolve(targetPath);
  if (fs.existsSync(resolved)) {
    return fs.realpathSync(resolved);
  }

  const missingSegments: string[] = [];
  let cursor = resolved;
  while (!fs.existsSync(cursor)) {
    const parent = path.dirname(cursor);
    if (parent === cursor) {
      return resolved;
    }
    missingSegments.unshift(path.basename(cursor));
    cursor = parent;
  }

  return path.join(fs.realpathSync(cursor), ...missingSegments);
}

function isStrictlyInsideDir(candidatePath: string, rootDir: string): boolean {
  const rel = path.relative(rootDir, candidatePath);
  return rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel);
}

function collectAllowedLogRoots(projectDir?: string): string[] {
  const roots: string[] = [];
  const pushRoot = (dirPath: string) => {
    const canonical = canonicalizeExistingOrNearest(dirPath);
    if (!roots.includes(canonical)) {
      roots.push(canonical);
    }
  };

  pushRoot(SERVER_DATA_DIR);
  const envDataDir = process.env.PIO_MCP_DATA_DIR?.trim();
  if (envDataDir) {
    pushRoot(envDataDir);
  }
  if (projectDir) {
    pushRoot(path.join(projectDir, WORKSPACE_METADATA_DIR));
  }

  return roots;
}

function resolveValidatedExplicitLogPath(
  rawLogPath: string,
  projectDir?: string,
): string {
  const trimmed = rawLogPath.trim();
  if (trimmed.length === 0 || trimmed.includes("\0")) {
    throw new PlatformIOError(
      "Log path is invalid or empty.",
      "INVALID_LOG_PATH",
      { logPath: rawLogPath },
    );
  }

  const candidate = path.isAbsolute(trimmed)
    ? path.resolve(trimmed)
    : projectDir
      ? path.resolve(projectDir, trimmed)
      : path.resolve(trimmed);

  const canonicalTarget = canonicalizeExistingOrNearest(candidate);
  const allowedRoots = collectAllowedLogRoots(projectDir);
  const allowed = allowedRoots.some((root) =>
    isStrictlyInsideDir(canonicalTarget, root),
  );

  if (!allowed) {
    throw new PlatformIOError(
      "Log path must reside inside <projectDir>/.pio-mcp-workspace/ or <SERVER_DATA_DIR>/.",
      "INVALID_LOG_PATH",
      { logPath: candidate },
    );
  }

  if (!fs.existsSync(canonicalTarget)) {
    throw new PlatformIOError(
      `Log file does not exist: ${canonicalTarget}`,
      "LOG_FILE_NOT_FOUND",
      { logPath: canonicalTarget },
    );
  }

  const stat = fs.statSync(canonicalTarget);
  if (!stat.isFile()) {
    throw new PlatformIOError(
      "Log path must point to a regular file.",
      "INVALID_LOG_PATH",
      { logPath: canonicalTarget },
    );
  }

  return canonicalTarget;
}

function extractTaskLogCandidates(
  command: CommandRecord,
  taskId?: string,
): string[] {
  const paths: string[] = [];
  for (const task of command.tasks ?? []) {
    if (taskId && task.taskId !== taskId && command.id !== taskId) {
      continue;
    }
    for (const candidate of task.logPaths ?? []) {
      if (typeof candidate === "string" && candidate.trim().length > 0) {
        paths.push(candidate.trim());
      }
    }
  }
  return paths;
}

async function resolveLogPathFromHistory(
  taskId: string | undefined,
  commandId: string | undefined,
  projectDir: string | undefined,
): Promise<{ logPath?: string; resolvedProjectDir?: string }> {
  const matchTask = (cmd: CommandRecord) =>
    (commandId !== undefined && cmd.id === commandId) ||
    (taskId !== undefined &&
      (cmd.id === taskId || cmd.tasks.some((t) => t.taskId === taskId)));

  if (projectDir) {
    const history = getCommandHistory(projectDir);
    const matched = history.find(matchTask);
    if (matched) {
      const candidates = extractTaskLogCandidates(matched, taskId);
      const existing = candidates.find((p) => fs.existsSync(p));
      if (existing) {
        return { logPath: existing, resolvedProjectDir: projectDir };
      }
    }
  }

  const lookupKey = taskId ?? commandId;
  if (!lookupKey) {
    return {};
  }

  const crossMatch = await findCommandAcrossWorkspaces(lookupKey);
  if (!crossMatch) {
    return {};
  }

  const candidates = extractTaskLogCandidates(crossMatch.command, taskId);
  const existing = candidates.find((p) => fs.existsSync(p));
  return {
    logPath: existing,
    resolvedProjectDir: crossMatch.projectDir ?? projectDir,
  };
}

function stripLeadingContinuationBytes(buf: Buffer): Buffer {
  let offset = 0;
  while (offset < buf.length && (buf[offset] & 0xc0) === 0x80) {
    offset += 1;
  }
  return offset > 0 ? buf.subarray(offset) : buf;
}

function readAndRedactTail(
  filePath: string,
  byteLimit: number,
): { text: string; bytesReturned: number; truncated: boolean } {
  const stat = fs.statSync(filePath);
  if (stat.size === 0) {
    return { text: "", bytesReturned: 0, truncated: false };
  }

  const bytesToRead = Math.min(stat.size, byteLimit);
  const startOffset = stat.size - bytesToRead;
  const buffer = Buffer.allocUnsafe(bytesToRead);
  const fd = fs.openSync(filePath, "r");

  let bytesRead = 0;
  try {
    while (bytesRead < bytesToRead) {
      const n = fs.readSync(
        fd,
        buffer,
        bytesRead,
        bytesToRead - bytesRead,
        startOffset + bytesRead,
      );
      if (n <= 0) break;
      bytesRead += n;
    }
  } finally {
    fs.closeSync(fd);
  }

  let slice: Buffer =
    bytesRead === bytesToRead ? buffer : buffer.subarray(0, bytesRead);
  if (startOffset > 0) {
    slice = stripLeadingContinuationBytes(slice);
  }

  return clampAndRedactText(slice.toString("utf8"), byteLimit, startOffset > 0);
}

function clampAndRedactText(
  rawText: string,
  byteLimit: number,
  initiallyTruncated: boolean,
): { text: string; bytesReturned: number; truncated: boolean } {
  let safeText = redactSecretsInText(rawText);
  let truncated = initiallyTruncated;

  if (Buffer.byteLength(safeText, "utf8") > byteLimit) {
    const encoded = Buffer.from(safeText, "utf8");
    const sliced = stripLeadingContinuationBytes(
      encoded.subarray(encoded.length - byteLimit),
    );
    safeText = sliced.toString("utf8");
    truncated = true;
  }

  return {
    text: safeText,
    bytesReturned: Buffer.byteLength(safeText, "utf8"),
    truncated,
  };
}

function normalizeTabKind(raw?: string): UiTabRef["kind"] {
  if (raw === "log" || raw === "serial" || raw === "file" || raw === "task") {
    return raw;
  }
  return "log";
}

function normalizeOpenTab(
  tab: z.infer<typeof AppOpenTabInputSchema>,
): UiTabRef {
  return {
    id: tab.id,
    kind: tab.kind ?? normalizeTabKind(tab.type),
    title: tab.title,
    ...(tab.taskId !== undefined ? { taskId: tab.taskId } : {}),
    ...(tab.port !== undefined ? { port: tab.port } : {}),
    ...(tab.projectDir !== undefined ? { projectDir: tab.projectDir } : {}),
  };
}

function validateNonRootWorkspace(workspacePath: string): string {
  let validated: string;
  try {
    validated = validateProjectPath(workspacePath);
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Invalid activeWorkspace path.";
    throw new PlatformIOError(message, "INVALID_PROJECT_DIR", {
      activeWorkspace: workspacePath,
    });
  }

  const resolved = path.resolve(validated);
  if (resolved === path.parse(resolved).root) {
    throw new PlatformIOError(
      "Filesystem root directory is not allowed as activeWorkspace.",
      "INVALID_PROJECT_DIR",
      { activeWorkspace: resolved },
    );
  }

  return validated;
}

function normalizeSizeSectionFilter(rawSection?: string): string {
  const normalized = (rawSection ?? "").trim().toLowerCase();
  if (!normalized || normalized === "all") {
    return "";
  }
  switch (normalized) {
    case ".text":
      return "code";
    case ".rodata":
      return "rodata";
    case ".data":
      return "data";
    case ".bss":
      return "bss";
    default:
      return normalized;
  }
}

function matchesSizeSection(symbol: SizeSymbol, sectionFilter: string): boolean {
  if (!sectionFilter) {
    return true;
  }
  const kind = symbol.kind?.toLowerCase() ?? "";
  const type = symbol.type?.toLowerCase() ?? "";
  return kind === sectionFilter || type === sectionFilter;
}

function matchesSizeSearchText(symbol: SizeSymbol, searchText: string): boolean {
  if (!searchText) {
    return true;
  }
  const nameMatch = symbol.name.toLowerCase().includes(searchText);
  const fileMatch = symbol.file
    ? symbol.file.toLowerCase().includes(searchText)
    : false;
  return nameMatch || fileMatch;
}

function resolveActiveWorkspaceFromPrefs(prefs: UiPrefs): string | undefined {
  const trimmed = prefs.activeWorkspace?.trim();
  if (!trimmed || trimmed === ALL_WORKSPACES_SCOPE) {
    return undefined;
  }
  return trimmed;
}

const workspaceCommandCache = new Map<
  string,
  { fingerprint: string; projectDir: string; commands: Record<string, unknown>[] }
>();

const auxPaneBoundState = new WeakMap<EventTracker, string | null>();

function resolveWorkspacesRegistryPath(): string {
  const baseDir = process.env.PIO_MCP_DATA_DIR?.trim() || SERVER_DATA_DIR;
  return path.join(path.resolve(baseDir), "workspaces.json");
}

function loadCachedWorkspaceCommands(
  projectDir: string,
): Record<string, unknown>[] {
  const trimmedDir = projectDir.trim();
  if (!trimmedDir) {
    return [];
  }

  const resolvedDir = path.resolve(trimmedDir);
  const historyPath = path.join(
    trimmedDir,
    WORKSPACE_METADATA_DIR,
    "registry",
    "command_history.json",
  );

  let stat: fs.Stats;
  try {
    stat = fs.statSync(historyPath);
  } catch {
    workspaceCommandCache.delete(resolvedDir);
    return [];
  }

  const fingerprint = `${Math.trunc(stat.mtimeMs)}:${stat.size}`;
  const cached = workspaceCommandCache.get(resolvedDir);
  if (
    cached &&
    cached.fingerprint === fingerprint &&
    cached.projectDir === trimmedDir
  ) {
    workspaceCommandCache.delete(resolvedDir);
    workspaceCommandCache.set(resolvedDir, cached);
    return cached.commands;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(fs.readFileSync(historyPath, "utf8"));
  } catch {
    return [];
  }

  if (!Array.isArray(parsed)) {
    return [];
  }

  const compacted = (parsed as CommandRecord[]).map((cmd) =>
    compactCommandRecord(cmd, trimmedDir),
  );

  if (workspaceCommandCache.size >= MAX_COMMAND_CACHE_ENTRIES) {
    const oldestKey = workspaceCommandCache.keys().next().value;
    if (oldestKey !== undefined) {
      workspaceCommandCache.delete(oldestKey);
    }
  }
  workspaceCommandCache.set(resolvedDir, {
    fingerprint,
    projectDir: trimmedDir,
    commands: compacted,
  });

  return compacted;
}

function readWorkspaceCompactedCommands(
  projectDir: string,
  limit: number = MAX_SNAPSHOT_COMMANDS,
): Record<string, unknown>[] {
  return loadCachedWorkspaceCommands(projectDir).slice(-limit).reverse();
}

function deduplicateWorkspaceDirs(
  workspaceDirs: readonly string[],
  maxCount: number = MAX_DISK_SYNC_WORKSPACES,
): string[] {
  const unique: string[] = [];
  const seen = new Set<string>();
  for (const rawDir of workspaceDirs) {
    const trimmed = rawDir.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    unique.push(trimmed);
    if (unique.length >= maxCount) break;
  }
  return unique;
}

/**
 * Reads, compacts, and chronologically merges command records across up to
 * 25 workspace directories using the mtime-keyed in-memory command cache.
 *
 * @param workspaceDirs - Candidate workspace directories to aggregate.
 * @param limit - Maximum number of newest command records to return (default 25).
 * @returns Merged compacted command records sorted newest-first.
 */
export function readAggregatedCommands(
  workspaceDirs: readonly string[],
  limit: number = MAX_SNAPSHOT_COMMANDS,
): Record<string, unknown>[] {
  const uniqueDirs = deduplicateWorkspaceDirs(workspaceDirs);
  const merged: Record<string, unknown>[] = [];
  for (const wsDir of uniqueDirs) {
    merged.push(...loadCachedWorkspaceCommands(wsDir));
  }

  merged.sort((a, b) => {
    const tsA = typeof a.timestamp === "number" ? a.timestamp : 0;
    const tsB = typeof b.timestamp === "number" ? b.timestamp : 0;
    if (tsB !== tsA) return tsB - tsA;
    const idA = typeof a.id === "string" ? a.id : "";
    const idB = typeof b.id === "string" ? b.id : "";
    return idB.localeCompare(idA);
  });

  return merged.slice(0, Math.max(0, limit));
}

function resolveAuxPaneCwd(cwdResolver: () => string): string | undefined {
  try {
    const rawCwd = cwdResolver().trim();
    if (!rawCwd) return undefined;
    const resolved = path.resolve(rawCwd);
    if (resolved === path.parse(resolved).root) return undefined;
    if (fs.existsSync(path.join(resolved, "platformio.ini"))) {
      return resolved;
    }
  } catch {
    // Ignore invalid cwd resolution errors.
  }
  return undefined;
}

interface ResolvedSurfaceScope {
  workspaceScope: AgyWorkspaceScope;
  activeProjectDir: string | null;
}

function resolveSurfaceWorkspaceScope(options: {
  surface?: AgyWorkbenchSurface;
  requestedAllWorkspaces: boolean;
  ctxProjectDir?: string;
  prefs: UiPrefs;
  lastWorkspaceDir?: string;
  workspaces: readonly string[];
  cwdResolver: () => string;
}): ResolvedSurfaceScope {
  const {
    surface,
    requestedAllWorkspaces,
    ctxProjectDir,
    prefs,
    lastWorkspaceDir,
    workspaces,
    cwdResolver,
  } = options;

  if (surface === "aux_pane") {
    const bound =
      ctxProjectDir ??
      (lastWorkspaceDir?.trim() ? lastWorkspaceDir.trim() : undefined) ??
      resolveAuxPaneCwd(cwdResolver) ??
      null;
    return bound
      ? { workspaceScope: "workspace", activeProjectDir: bound }
      : { workspaceScope: "unbound", activeProjectDir: null };
  }

  if (surface === "global") {
    if (requestedAllWorkspaces) {
      return { workspaceScope: "all", activeProjectDir: null };
    }
    if (ctxProjectDir) {
      return { workspaceScope: "workspace", activeProjectDir: ctxProjectDir };
    }
    const prefWorkspace = resolveActiveWorkspaceFromPrefs(prefs);
    if (prefWorkspace) {
      return { workspaceScope: "workspace", activeProjectDir: prefWorkspace };
    }
    return { workspaceScope: "all", activeProjectDir: null };
  }

  if (requestedAllWorkspaces) {
    return { workspaceScope: "all", activeProjectDir: null };
  }
  const fallback =
    ctxProjectDir ??
    resolveActiveWorkspaceFromPrefs(prefs) ??
    (lastWorkspaceDir?.trim() ? lastWorkspaceDir.trim() : undefined) ??
    workspaces[0] ??
    null;
  return fallback
    ? { workspaceScope: "workspace", activeProjectDir: fallback }
    : { workspaceScope: "unbound", activeProjectDir: null };
}

function isSameWorkspacePath(left: string, right: string): boolean {
  const resolvedLeft = path.resolve(left);
  const resolvedRight = path.resolve(right);
  if (resolvedLeft === resolvedRight) {
    return true;
  }
  try {
    if (fs.existsSync(resolvedLeft) && fs.existsSync(resolvedRight)) {
      return fs.realpathSync(resolvedLeft) === fs.realpathSync(resolvedRight);
    }
  } catch {
    // Fall back to resolved string comparison when realpath fails.
  }
  return false;
}

function collectLogEntriesInDir(
  dirPath: string,
  category: string,
  projectDir: string,
  projectName: string,
  out: SavedWorkspaceLogEntry[],
): void {
  let dirEntries: string[];
  try {
    const dirStat = fs.lstatSync(dirPath);
    if (dirStat.isSymbolicLink() || !dirStat.isDirectory()) {
      return;
    }
    dirEntries = fs.readdirSync(dirPath);
  } catch {
    return;
  }

  for (const entryName of dirEntries) {
    if (!entryName.toLowerCase().endsWith(".log")) {
      continue;
    }

    const entryPath = path.join(dirPath, entryName);
    try {
      const entryStat = fs.lstatSync(entryPath);
      if (entryStat.isSymbolicLink() || !entryStat.isFile()) {
        continue;
      }
      out.push({
        path: entryPath,
        name: entryName,
        category,
        sizeBytes: entryStat.size,
        mtimeMs: entryStat.mtimeMs,
        projectDir,
        projectName,
      });
    } catch {
      // Skip transient ENOENT/EACCES entries without failing snapshot hydration.
    }
  }
}

/**
 * Lists recent regular `.log` files under `<projectDir>/.pio-mcp-workspace/logs/`
 * and its known subdirectories (`build`, `upload`, `test`, `serial`), skipping
 * symlinks and non-regular files and capping at `MAX_SNAPSHOT_SAVED_LOGS` (30).
 *
 * @param projectDir - Active workspace directory to scan.
 * @returns Saved log entries sorted newest `mtimeMs` first (tie-broken by `path`).
 */
export function listWorkspaceSavedLogs(
  projectDir: string,
): SavedWorkspaceLogEntry[] {
  const trimmedProjectDir = projectDir.trim();
  const projectName = path.basename(trimmedProjectDir) || trimmedProjectDir;
  const logsRoot = path.resolve(trimmedProjectDir, WORKSPACE_METADATA_DIR, "logs");
  const collected: SavedWorkspaceLogEntry[] = [];

  collectLogEntriesInDir(logsRoot, "logs", trimmedProjectDir, projectName, collected);
  for (const subdir of SAVED_LOG_SUBDIRS) {
    collectLogEntriesInDir(
      path.join(logsRoot, subdir),
      subdir,
      trimmedProjectDir,
      projectName,
      collected,
    );
  }

  collected.sort(
    (a, b) => b.mtimeMs - a.mtimeMs || a.path.localeCompare(b.path),
  );
  return collected.slice(0, MAX_SNAPSHOT_SAVED_LOGS);
}

/**
 * Scans up to 25 workspace directories for recent `.log` files under
 * `.pio-mcp-workspace/logs/` and merges them newest-first.
 *
 * @param workspaceDirs - Candidate workspace directories to scan.
 * @param limit - Maximum number of entries to return (default 30).
 * @returns Merged saved log entries sorted newest `mtimeMs` first.
 */
export function listAggregatedSavedLogs(
  workspaceDirs: readonly string[],
  limit: number = MAX_SNAPSHOT_SAVED_LOGS,
): SavedWorkspaceLogEntry[] {
  const uniqueDirs = deduplicateWorkspaceDirs(workspaceDirs);
  const collected: SavedWorkspaceLogEntry[] = [];
  for (const wsDir of uniqueDirs) {
    if (fs.existsSync(wsDir)) {
      collected.push(...listWorkspaceSavedLogs(wsDir));
    }
  }

  collected.sort(
    (a, b) => b.mtimeMs - a.mtimeMs || a.path.localeCompare(b.path),
  );
  return collected.slice(0, Math.max(0, limit));
}

/**
 * Registers the 7 app-only UI plumbing tools (`_meta.ui.visibility: ["app"]`)
 * on an Antigravity McpServer instance.
 *
 * @param server - High-level McpServer instance.
 * @param deps - Shared EventTracker, PrefsStore, optional serialService, and optional device scanner.
 */
export function registerMvpAppTools(
  server: McpServer,
  deps: PioAppOnlyDeps,
): void {
  const cwdResolver = deps.cwdResolver ?? (() => process.cwd());
  const serialDeps: PioSerialDeps = {
    tracker: deps.tracker,
    prefsStore: deps.prefsStore,
    serialService: deps.serialService ?? getAgySerialService(),
    deviceLister: deps.deviceLister,
  };
  // 1. pio_app_snapshot
  registerAppTool(
    server,
    "pio_app_snapshot",
    {
      title: "App Workbench Snapshot",
      description:
        "App-only single-flight snapshot hydrating active workspace, workspaces, devices, recent commands, spoolers, lock state, UI preferences, and tracker revision.",
      inputSchema: PioAppSnapshotInputSchema,
      annotations: {
        title: "App Workbench Snapshot",
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      _meta: {
        ui: { visibility: ["app"] },
      },
    },
    async (args) => {
      const trimmedProjectDir = args?.projectDir?.trim() ?? "";
      const requestedAllWorkspaces = trimmedProjectDir === ALL_WORKSPACES_SCOPE;
      const explicitDir =
        trimmedProjectDir.length > 0 && !requestedAllWorkspaces
          ? trimmedProjectDir
          : undefined;
      const surface = args?.surface;

      return dispatchAgyTool(
        "pio_app_snapshot",
        explicitDir,
        async (ctx) => {
          deps.tracker.markUiPollActive();

          const prefs = deps.prefsStore.get();
          const workspaces = await listWorkspacesBounded();
          const { workspaceScope, activeProjectDir } =
            resolveSurfaceWorkspaceScope({
              surface,
              requestedAllWorkspaces,
              ctxProjectDir: ctx.projectDir,
              prefs,
              lastWorkspaceDir: deps.tracker.getLastWorkspaceDir(),
              workspaces,
              cwdResolver,
            });

          if (surface === "aux_pane") {
            auxPaneBoundState.set(deps.tracker, activeProjectDir);
          }

          const watchedDirs =
            workspaceScope === "all"
              ? workspaces.slice(0, MAX_DISK_SYNC_WORKSPACES)
              : workspaceScope === "workspace" && activeProjectDir
                ? [activeProjectDir]
                : [];

          deps.tracker.syncDiskState({
            workspaceDirs: watchedDirs,
            workspacesRegistryPath: resolveWorkspacesRegistryPath(),
          });

          const commands =
            workspaceScope === "all"
              ? readAggregatedCommands(watchedDirs, MAX_SNAPSHOT_COMMANDS)
              : workspaceScope === "workspace" && activeProjectDir
                ? readWorkspaceCompactedCommands(
                    activeProjectDir,
                    MAX_SNAPSHOT_COMMANDS,
                  )
                : [];

          const devices = await resolveSnapshotDevices(
            deps.tracker,
            deps.deviceLister,
          );
          const spoolers = resolveSpoolerSnapshot(deps.tracker);
          const lockState = hardwareLockManager.getLockStatus();
          const revision = deps.tracker.getRevision();

          let projectContext: ProjectContext | undefined;
          if (
            workspaceScope === "workspace" &&
            activeProjectDir &&
            fs.existsSync(activeProjectDir)
          ) {
            try {
              projectContext = await getProjectContext(activeProjectDir, false);
            } catch {
              projectContext = undefined;
            }
          }

          const savedLogs =
            workspaceScope === "all"
              ? listAggregatedSavedLogs(watchedDirs, MAX_SNAPSHOT_SAVED_LOGS)
              : workspaceScope === "workspace" &&
                  activeProjectDir &&
                  fs.existsSync(activeProjectDir)
                ? listWorkspaceSavedLogs(activeProjectDir)
                : [];

          const payload = enforceStructuredContentCeiling(
            {
              workspaceScope,
              activeProjectDir,
              workspaces,
              devices,
              commands,
              spoolers,
              lockState,
              prefs,
              revision,
              savedLogs,
              ...(projectContext !== undefined ? { projectContext } : {}),
            },
            MAX_APP_SNAPSHOT_BYTES,
          );

          return buildAgyToolResult({
            text: `Snapshot ready (rev ${revision}, scope: ${workspaceScope}, workspace: ${activeProjectDir ?? "none"})`,
            structuredContent: payload,
          });
        },
        { recordCommand: false, emitActivity: false },
      );
    },
  );

  // 2. pio_app_poll_delta
  registerAppTool(
    server,
    "pio_app_poll_delta",
    {
      title: "App Delta Poll",
      description:
        "App-only incremental state delta poller returning unchanged:true when idle or coalesced dirty state and log slices under 128 KB.",
      inputSchema: PioAppPollDeltaInputSchema,
      annotations: {
        title: "App Delta Poll",
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      _meta: {
        ui: { visibility: ["app"] },
      },
    },
    async (args) => {
      const trimmedProjectDir = args.projectDir?.trim() ?? "";
      const requestedAllWorkspaces = trimmedProjectDir === ALL_WORKSPACES_SCOPE;
      const explicitDir =
        trimmedProjectDir.length > 0 && !requestedAllWorkspaces
          ? trimmedProjectDir
          : undefined;
      const surface = args.surface;

      return dispatchAgyTool(
        "pio_app_poll_delta",
        explicitDir,
        async (ctx) => {
          deps.tracker.markUiPollActive();

          const prefs = deps.prefsStore.get();
          const needsWorkspacesBeforeSync =
            surface !== "aux_pane" &&
            (requestedAllWorkspaces ||
              (surface === "global" &&
                !ctx.projectDir &&
                !resolveActiveWorkspaceFromPrefs(prefs)) ||
              (surface === undefined &&
                !ctx.projectDir &&
                !resolveActiveWorkspaceFromPrefs(prefs) &&
                !deps.tracker.getLastWorkspaceDir()));

          let knownWorkspaces = needsWorkspacesBeforeSync
            ? await listWorkspacesBounded()
            : [];

          let resolvedScope = resolveSurfaceWorkspaceScope({
            surface,
            requestedAllWorkspaces,
            ctxProjectDir: ctx.projectDir,
            prefs,
            lastWorkspaceDir: deps.tracker.getLastWorkspaceDir(),
            workspaces: knownWorkspaces,
            cwdResolver,
          });

          let newlyBound = false;
          if (surface === "aux_pane") {
            const prevBoundDir = auxPaneBoundState.get(deps.tracker);
            newlyBound =
              prevBoundDir === null && resolvedScope.activeProjectDir !== null;
            auxPaneBoundState.set(deps.tracker, resolvedScope.activeProjectDir);
          }

          let watchedDirs =
            resolvedScope.workspaceScope === "all"
              ? knownWorkspaces.slice(0, MAX_DISK_SYNC_WORKSPACES)
              : resolvedScope.workspaceScope === "workspace" &&
                  resolvedScope.activeProjectDir
                ? [resolvedScope.activeProjectDir]
                : [];

          const diskSync = deps.tracker.syncDiskState({
            workspaceDirs: watchedDirs,
            workspacesRegistryPath: resolveWorkspacesRegistryPath(),
            activeLogPath: args.activeLogPath,
          });

          const delta = deps.tracker.getDelta(args.sinceRevision);
          const buildLogSlice = args.activeTaskId
            ? deps.tracker.getLogLines(args.activeTaskId, args.logCursor ?? 0)
            : undefined;
          const hasBuildLogChanges =
            buildLogSlice !== undefined &&
            (buildLogSlice.lines.length > 0 || buildLogSlice.truncated);

          const serialLogDeltas: Record<string, LogBufferSlice> = {};
          for (const [portKey, cursor] of Object.entries(
            args.serialCursors ?? {},
          )) {
            const slice = deps.tracker.getLogLines(portKey, cursor);
            if (slice.lines.length > 0 || slice.truncated) {
              serialLogDeltas[portKey] = slice;
            }
          }
          const hasSerialLogChanges = Object.keys(serialLogDeltas).length > 0;

          if (
            delta.unchanged &&
            !hasBuildLogChanges &&
            !hasSerialLogChanges &&
            !diskSync.activeLogChanged &&
            !newlyBound
          ) {
            const idlePayload = enforceStructuredContentCeiling(
              {
                unchanged: true,
                revision: delta.revision,
              },
              MAX_APP_IDLE_DELTA_BYTES,
            );
            return buildAgyToolResult({
              text: `unchanged (rev ${delta.revision})`,
              structuredContent: idlePayload,
            });
          }

          const workspacesDirty =
            delta.dirty.workspaces || diskSync.workspacesChanged;
          const workspaces = workspacesDirty
            ? await listWorkspacesBounded()
            : undefined;
          if (workspaces !== undefined) {
            knownWorkspaces = workspaces;
            resolvedScope = resolveSurfaceWorkspaceScope({
              surface,
              requestedAllWorkspaces,
              ctxProjectDir: ctx.projectDir,
              prefs,
              lastWorkspaceDir:
                delta.lastWorkspaceDir ?? deps.tracker.getLastWorkspaceDir(),
              workspaces: knownWorkspaces,
              cwdResolver,
            });
            watchedDirs =
              resolvedScope.workspaceScope === "all"
                ? knownWorkspaces.slice(0, MAX_DISK_SYNC_WORKSPACES)
                : resolvedScope.workspaceScope === "workspace" &&
                    resolvedScope.activeProjectDir
                  ? [resolvedScope.activeProjectDir]
                  : [];
          }

          const commandsDirty =
            delta.dirty.commands ||
            diskSync.commandsChanged ||
            newlyBound ||
            (resolvedScope.workspaceScope === "all" && workspacesDirty);
          const commands = commandsDirty
            ? resolvedScope.workspaceScope === "all"
              ? readAggregatedCommands(watchedDirs, MAX_SNAPSHOT_COMMANDS)
              : resolvedScope.workspaceScope === "workspace" &&
                  resolvedScope.activeProjectDir
                ? readWorkspaceCompactedCommands(
                    resolvedScope.activeProjectDir,
                    MAX_SNAPSHOT_COMMANDS,
                  )
                : []
            : undefined;

          const savedLogsDirty =
            delta.dirty.logs ||
            diskSync.logsChanged ||
            commandsDirty ||
            newlyBound;
          const savedLogs = savedLogsDirty
            ? resolvedScope.workspaceScope === "all"
              ? listAggregatedSavedLogs(watchedDirs, MAX_SNAPSHOT_SAVED_LOGS)
              : resolvedScope.workspaceScope === "workspace" &&
                  resolvedScope.activeProjectDir &&
                  fs.existsSync(resolvedScope.activeProjectDir)
                ? listWorkspaceSavedLogs(resolvedScope.activeProjectDir)
                : []
            : undefined;

          const devices = delta.dirty.hardware
            ? (delta.devices ?? deps.tracker.getDevices())
            : undefined;

          const spoolers = delta.dirty.spoolers
            ? resolveSpoolerSnapshot(deps.tracker)
            : undefined;

          const lockState = delta.dirty.locks
            ? (delta.lockState ?? hardwareLockManager.getLockStatus())
            : undefined;

          const payload = enforceStructuredContentCeiling(
            {
              unchanged: false,
              revision: delta.revision,
              dirty: delta.dirty,
              workspaceScope: resolvedScope.workspaceScope,
              activeProjectDir: resolvedScope.activeProjectDir,
              ...(commands !== undefined ? { commands } : {}),
              ...(savedLogs !== undefined ? { savedLogs } : {}),
              ...(devices !== undefined ? { devices } : {}),
              ...(spoolers !== undefined ? { spoolers } : {}),
              ...(lockState !== undefined ? { lockState } : {}),
              ...(workspaces !== undefined ? { workspaces } : {}),
              ...(delta.lastWorkspaceDir !== undefined
                ? { lastWorkspaceDir: delta.lastWorkspaceDir }
                : {}),
              ...(delta.recentActivity !== undefined
                ? { recentActivity: delta.recentActivity }
                : {}),
              ...(diskSync.activeLogChanged ? { activeLogChanged: true } : {}),
              ...(hasBuildLogChanges && buildLogSlice !== undefined
                ? {
                    buildLogDelta: buildLogSlice.lines,
                    nextLogCursor: buildLogSlice.nextCursor,
                  }
                : {}),
              ...(hasSerialLogChanges ? { serialLogDeltas } : {}),
            },
            MAX_APP_DELTA_BYTES,
          );

          return buildAgyToolResult({
            text: `Delta updated (rev ${delta.revision})`,
            structuredContent: payload,
          });
        },
        { recordCommand: false, emitActivity: false },
      );
    },
  );

  // 3. pio_app_read_log_tail
  registerAppTool(
    server,
    "pio_app_read_log_tail",
    {
      title: "App Read Log Tail",
      description:
        "App-only bounded log tail reader (<= 128 KB) supporting task/command IDs and workspace/SERVER_DATA_DIR validated log paths with secret redaction.",
      inputSchema: PioAppReadLogTailInputSchema,
      annotations: {
        title: "App Read Log Tail",
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      _meta: {
        ui: { visibility: ["app"] },
      },
    },
    async (args) => {
      const explicitDir =
        args?.projectDir && args.projectDir.trim().length > 0
          ? args.projectDir
          : undefined;

      return dispatchAgyTool(
        "pio_app_read_log_tail",
        explicitDir,
        async (ctx) => {
          const byteLimit = Math.min(
            args?.maxBytes ?? DEFAULT_LOG_TAIL_BYTES,
            MAX_APP_LOG_TAIL_BYTES,
          );
          const explicitLogPath = args?.logPath?.trim();
          const taskId = args?.taskId?.trim();
          const commandId = args?.commandId?.trim();

          if (!explicitLogPath && !taskId && !commandId) {
            throw new PlatformIOError(
              "Provide logPath, taskId, or commandId to read a log tail.",
              "INVALID_LOG_QUERY",
            );
          }

          if (explicitLogPath) {
            const validatedPath = resolveValidatedExplicitLogPath(
              explicitLogPath,
              ctx.projectDir,
            );
            const tail = readAndRedactTail(validatedPath, byteLimit);

            return buildAgyToolResult({
              text: `Read ${tail.bytesReturned} bytes from ${validatedPath}`,
              structuredContent: {
                logPath: validatedPath,
                text: tail.text,
                bytesReturned: tail.bytesReturned,
                truncated: tail.truncated,
              },
            });
          }

          const historyHit = await resolveLogPathFromHistory(
            taskId,
            commandId,
            ctx.projectDir,
          );
          if (historyHit.logPath && fs.existsSync(historyHit.logPath)) {
            const validatedHistoryPath = resolveValidatedExplicitLogPath(
              historyHit.logPath,
              historyHit.resolvedProjectDir ?? ctx.projectDir,
            );
            const tail = readAndRedactTail(validatedHistoryPath, byteLimit);

            return buildAgyToolResult({
              text: `Read ${tail.bytesReturned} bytes from ${validatedHistoryPath}`,
              structuredContent: {
                logPath: validatedHistoryPath,
                text: tail.text,
                bytesReturned: tail.bytesReturned,
                truncated: tail.truncated,
              },
            });
          }

          const bufferKey = taskId ?? commandId ?? "";
          const buffered = deps.tracker.getLogLines(bufferKey, 0);
          const bounded = clampAndRedactText(
            buffered.lines.join("\n"),
            byteLimit,
            buffered.truncated,
          );

          return buildAgyToolResult({
            text: `Read ${bounded.bytesReturned} buffered bytes for ${bufferKey}`,
            structuredContent: {
              logPath: null,
              text: bounded.text,
              bytesReturned: bounded.bytesReturned,
              truncated: bounded.truncated,
            },
          });
        },
        { recordCommand: false, emitActivity: false },
      );
    },
  );

  // 4. pio_app_save_prefs
  registerAppTool(
    server,
    "pio_app_save_prefs",
    {
      title: "App Save UI Preferences",
      description:
        "App-only atomic preferences persistence to --plugin-data/ui-prefs.json across ephemeral iframe reloads.",
      inputSchema: PioAppSavePrefsInputSchema,
      annotations: {
        title: "App Save UI Preferences",
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      _meta: {
        ui: { visibility: ["app"] },
      },
    },
    async (args) => {
      const explicitWorkspace =
        args?.activeWorkspace && args.activeWorkspace.trim().length > 0
          ? args.activeWorkspace
          : undefined;

      return dispatchAgyTool(
        "pio_app_save_prefs",
        undefined,
        async () => {
          const patch: Partial<UiPrefs> = {};

          if (explicitWorkspace !== undefined) {
            patch.activeWorkspace =
              explicitWorkspace.trim() === ALL_WORKSPACES_SCOPE
                ? ALL_WORKSPACES_SCOPE
                : validateNonRootWorkspace(explicitWorkspace);
          }
          if (args?.autoTrack !== undefined) {
            patch.autoTrack = args.autoTrack;
          }
          if (args?.sourceFilter !== undefined) {
            patch.sourceFilter = args.sourceFilter;
          }
          if (args?.hasLogsOnly !== undefined) {
            patch.hasLogsOnly = args.hasLogsOnly;
          }
          if (args?.openTabs !== undefined) {
            patch.openTabs = args.openTabs.map(normalizeOpenTab);
          }
          if (args?.serialFilters !== undefined) {
            patch.serialFilters = args.serialFilters;
          }
          if (args?.selectedEnvs !== undefined) {
            patch.selectedEnvs = args.selectedEnvs;
          }
          if (args?.defaultBootCaptureSeconds !== undefined) {
            patch.defaultBootCaptureSeconds = args.defaultBootCaptureSeconds;
          }

          const saved = deps.prefsStore.save(patch);
          const payload = enforceStructuredContentCeiling(
            {
              saved: true,
              updatedAt: saved.updatedAt ?? new Date().toISOString(),
              prefs: saved,
            },
            MAX_APP_PREFS_BYTES,
          );

          return buildAgyToolResult({
            text: `Saved UI preferences (${saved.updatedAt ?? "now"})`,
            structuredContent: payload,
          });
        },
        { recordCommand: false, emitActivity: false },
      );
    },
  );

  // 5. pio_app_query_size_symbols
  registerAppTool(
    server,
    "pio_app_query_size_symbols",
    {
      title: "App Query ELF Size Symbols",
      description:
        "App-only interactive ELF symbol query supporting section filtering, case-insensitive substring matching, pagination, secret redaction, and a < 128 KB ceiling.",
      inputSchema: PioAppQuerySizeSymbolsInputSchema,
      annotations: {
        title: "App Query ELF Size Symbols",
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      _meta: {
        ui: { visibility: ["app"] },
      },
    },
    async (args) =>
      dispatchAgyTool(
        "pio_app_query_size_symbols",
        args.projectDir,
        async (ctx) => {
          const projectDir = ctx.projectDir!;
          const report = await firmwareSizeReport(
            {
              projectDir,
              environment: args.environment,
              top: 1000,
              ...(args.expectedElfSha256
                ? { expectedElfSha256: args.expectedElfSha256 }
                : {}),
            },
            { actor: "agent" },
          );

          const sectionFilter = normalizeSizeSectionFilter(args.section);
          const searchText = (args.filter ?? args.query ?? "")
            .trim()
            .toLowerCase();
          const allSymbols = Array.isArray(report.topSymbols)
            ? report.topSymbols
            : [];
          const matched = allSymbols.filter(
            (symbol) =>
              matchesSizeSection(symbol, sectionFilter) &&
              matchesSizeSearchText(symbol, searchText),
          );

          const offset = args.offset ?? 0;
          const limit = Math.min(
            args.limit ?? DEFAULT_SIZE_SYMBOLS_LIMIT,
            MAX_SIZE_SYMBOLS_LIMIT,
          );
          const pageSymbols = matched.slice(offset, offset + limit);
          const elfSha256 =
            typeof report.elf?.sha256 === "string" &&
            report.elf.sha256.length > 0
              ? report.elf.sha256
              : undefined;

          const redactedPayload = redactUnknownSecrets({
            widget: "size",
            projectDir,
            environment: args.environment,
            totalMatched: matched.length,
            offset,
            limit,
            symbols: pageSymbols,
            ...(elfSha256 ? { elfSha256 } : {}),
          }) as Record<string, unknown>;

          const boundedPayload = enforceStructuredContentCeiling(
            redactedPayload,
            MAX_APP_SIZE_SYMBOLS_BYTES,
          );

          return buildAgyToolResult({
            widget: "size",
            text: `Matched ${matched.length} symbol(s) for ${args.environment} (showing ${pageSymbols.length} from offset ${offset}).`,
            structuredContent: boundedPayload,
          });
        },
        { recordCommand: false, emitActivity: false },
      ),
  );

  // 6. pio_app_manage_workspaces
  registerAppTool(
    server,
    "pio_app_manage_workspaces",
    {
      title: "App Manage Workspaces",
      description:
        "App-only workspace registry manager supporting list, add, and remove actions without mutating command history or activity revision.",
      inputSchema: PioAppManageWorkspacesInputSchema,
      annotations: {
        title: "App Manage Workspaces",
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      _meta: {
        ui: { visibility: ["app"] },
      },
    },
    async (args) =>
      dispatchAgyTool(
        "pio_app_manage_workspaces",
        undefined,
        async () => {
          if (args.action === "list") {
            const workspaces = await listWorkspacesBounded();
            const prefs = deps.prefsStore.get();
            const activeProjectDir =
              resolveActiveWorkspaceFromPrefs(prefs) ?? workspaces[0] ?? null;
            const payload = enforceStructuredContentCeiling(
              {
                action: "list",
                workspaces,
                activeProjectDir,
                prefs,
              },
              MAX_APP_WORKSPACES_BYTES,
            );
            return buildAgyToolResult({
              text: `Listed ${workspaces.length} registered workspace(s).`,
              structuredContent: payload,
            });
          }

          const rawDir = args.dir?.trim() ?? "";
          if (!rawDir) {
            throw new PlatformIOError(
              `Provide a non-empty 'dir' path when action is '${args.action}'.`,
              "INVALID_PROJECT_DIR",
            );
          }

          const validated = validateNonRootWorkspace(rawDir);

          if (args.action === "add") {
            const validProject = await isValidProject(validated);
            if (!validProject) {
              throw new PlatformIOError(
                "Directory must contain a valid platformio.ini.",
                "INVALID_PLATFORMIO_PROJECT",
                { dir: validated },
              );
            }

            await addWorkspace(validated);
            const workspaces = await listWorkspacesBounded();
            const prefs = deps.prefsStore.save({ activeWorkspace: validated });
            const payload = enforceStructuredContentCeiling(
              {
                action: "add",
                workspaces,
                activeProjectDir: validated,
                prefs,
              },
              MAX_APP_WORKSPACES_BYTES,
            );
            return buildAgyToolResult({
              text: `Added workspace ${validated} (${workspaces.length} total).`,
              structuredContent: payload,
            });
          }

          // action === "remove"
          const existing = await getWorkspaces();
          const remaining = existing
            .filter((ws) => !isSameWorkspacePath(ws, validated))
            .slice(0, MAX_SNAPSHOT_WORKSPACES);
          await rewriteRegistry(remaining);

          let prefs = deps.prefsStore.get();
          const currentActive = resolveActiveWorkspaceFromPrefs(prefs);
          if (currentActive && isSameWorkspacePath(currentActive, validated)) {
            prefs = deps.prefsStore.save({
              activeWorkspace: remaining[0] ?? "",
            });
          }

          const activeProjectDir =
            resolveActiveWorkspaceFromPrefs(prefs) ?? remaining[0] ?? null;
          const payload = enforceStructuredContentCeiling(
            {
              action: "remove",
              workspaces: remaining,
              activeProjectDir,
              prefs,
            },
            MAX_APP_WORKSPACES_BYTES,
          );
          return buildAgyToolResult({
            text: `Removed workspace ${validated} (${remaining.length} remaining).`,
            structuredContent: payload,
          });
        },
        { recordCommand: false, emitActivity: false },
      ),
  );

  // 7. pio_app_serial_poll
  registerAppTool(
    server,
    "pio_app_serial_poll",
    {
      title: "App Serial Poll",
      description:
        "App-only read-only serial monitor status and incremental log reader polling AgySerialService without mutating command history or activity revision.",
      inputSchema: PioAppSerialPollInputSchema,
      annotations: {
        title: "App Serial Poll",
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      _meta: {
        ui: { visibility: ["app"] },
      },
    },
    async (args) => {
      const action = args?.action ?? "status";
      const explicitDir =
        args?.projectDir && args.projectDir.trim().length > 0
          ? args.projectDir
          : undefined;

      return dispatchAgyTool(
        "pio_app_serial_poll",
        explicitDir,
        async (ctx) => {
          if (action === "read") {
            return executeSerialRead(args, serialDeps);
          }
          return executeSerialStatus(args, ctx.projectDir, serialDeps);
        },
        { recordCommand: false, emitActivity: false },
      );
    },
  );
}
