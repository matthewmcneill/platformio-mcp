/**
 * PIO Workbench Cockpit Application
 * Interactive Antigravity MCP App rendering the PlatformIO Cockpit surface across
 * both compact `aux_pane` (`< 720px` tabbed layout) and wide `global` sidebar
 * (`>= 720px` split-pane layout) form factors.
 *
 * Provides:
 * - resolveDefaultEnv: Smart default PlatformIO environment selector skipping abstract base envs.
 * - CockpitApp: Connected React 18 Cockpit shell managing snapshot hydration,
 *   `pio_workbench` `ontoolresult` sync, coalesced `pio_app_poll_delta` updates,
 *   eager `pio_app_save_prefs` persistence, 30-line live ANSI log tailing,
 *   `openWorkspaceFile` + `pio_app_read_log_tail` drawer fallback, and device/lock rack.
 */

import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
  type JSX,
} from "react";
import {
  ACTIVE_POLL_INTERVAL_MS,
  IDLE_POLL_INTERVAL_MS,
  MAX_BACKGROUND_IN_FLIGHT,
  MAX_IN_FLIGHT,
  RpcQueue,
  createDeltaPoller,
  openWorkspaceFile,
  type DeltaPollParams,
  type DeltaPollResult,
  type DeltaPoller,
} from "../shared/bridge";
import { SafeAnsiLog } from "../shared/safe-ansi";
import { useAgyHostContext } from "../shared/theme";
import {
  ALL_WORKSPACES_SCOPE,
  isCockpitFocusTab,
  normalizeCockpitFocusTab,
  normalizeCommands,
  normalizeDevices,
  normalizeLockState,
  normalizeSavedLogs,
  normalizeSourceFilter,
  normalizeSpoolers,
  parseCockpitPayload,
  parseDepsCheckResult,
  parseInstalledLibsResult,
  parseLogTailResult,
  parseManageWorkspacesResult,
  parseProjectContextResult,
  parseSavePrefsResult,
  parseSerialActionSession,
  parseSerialStatusSessions,
  type CockpitAppProps,
  type CockpitCommandRecord,
  type CockpitDepsCheckResult,
  type CockpitInstalledLibsResult,
  type CockpitLockState,
  type CockpitLogDrawerState,
  type CockpitPrefs,
  type CockpitProjectContext,
  type CockpitProjectContextResult,
  type CockpitSavedLogFile,
  type CockpitSerialDevice,
  type CockpitSerialSession,
  type CockpitSourceFilter,
  type CockpitSpoolerState,
  type CockpitTaskRecord,
  type CockpitViewTab,
  type CockpitWorkspaceScope,
} from "./types";

const MAX_BUFFERED_LOG_LINES = 500;
const LIVE_TAIL_MAX_LINES = 30;
const DEFAULT_BOOT_CAPTURE_SECONDS = 5;
const MAX_BOOT_CAPTURE_SECONDS = 60;
const BOOT_CAPTURE_PRESETS: ReadonlyArray<{ value: number; label: string }> = [
  { value: 0, label: "Off (0s — clean upload)" },
  { value: 3, label: "3s" },
  { value: 5, label: "5s (Default)" },
  { value: 10, label: "10s" },
  { value: 15, label: "15s" },
  { value: 30, label: "30s" },
];
const APP_INFO = { name: "PIO Workbench", version: "1.0.0" } as const;

interface TaskLogBuffer {
  lines: string[];
  cursor: number;
}

interface SelectableTaskTarget {
  command: CockpitCommandRecord;
  task: CockpitTaskRecord | null;
  targetId: string;
}

const INITIAL_DRAWER_STATE: CockpitLogDrawerState = {
  open: false,
  loading: false,
  logPath: null,
  text: "",
  bytesReturned: 0,
  truncated: false,
  error: null,
};

function extractToolErrorMessage(
  result: CallToolResult | undefined,
  fallback: string,
): string {
  if (!result) {
    return fallback;
  }
  const structured = result.structuredContent as
    | { message?: unknown }
    | undefined;
  if (
    structured &&
    typeof structured.message === "string" &&
    structured.message.trim().length > 0
  ) {
    return structured.message;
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

function getStatusBadgeClass(status: string): string {
  switch (status) {
    case "success":
      return "agy-badge--success";
    case "error":
    case "failed":
      return "agy-badge--danger";
    case "running":
      return "agy-badge--info";
    case "terminated":
      return "agy-badge--warning";
    default:
      return "";
  }
}

function getStatusTone(
  status: string,
): "running" | "success" | "error" | "warning" | "idle" {
  switch (status) {
    case "running":
      return "running";
    case "success":
      return "success";
    case "error":
    case "failed":
      return "error";
    case "terminated":
      return "warning";
    default:
      return "idle";
  }
}

/**
 * Formats a compact status badge label for Task Stream cards and step rows,
 * returning `null` for nominal `success` (`exitCode` undefined or `0`) so only
 * non-nominal states or non-zero exit codes render a pill badge.
 *
 * @param status - Task or command status string.
 * @param exitCode - Optional process exit code.
 * @returns Compact badge label or `null` when nominal.
 */
function formatCompactStatusBadge(
  status: string,
  exitCode?: number,
): string | null {
  const normalizedStatus = status.trim().toLowerCase();
  if (
    normalizedStatus === "success" &&
    (exitCode === undefined || exitCode === 0)
  ) {
    return null;
  }
  if (exitCode !== undefined && exitCode !== 0) {
    return normalizedStatus === "success"
      ? `exit ${exitCode}`
      : `${normalizedStatus || status} · exit ${exitCode}`;
  }
  return normalizedStatus || status;
}

/**
 * Joins optional metadata parts into a compact middot-separated string,
 * trimming values and omitting empty entries.
 *
 * @param parts - Candidate metadata segments (e.g., port, MCP tool name).
 * @returns Joined metadata string, or empty string when all parts are blank.
 */
function buildQuietMetaParts(parts: Array<string | undefined>): string {
  return parts
    .map((part) => (part ?? "").trim())
    .filter((part) => part.length > 0)
    .join(" · ");
}

function formatCompactBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) {
    return "0 B";
  }
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function splitLogLines(text: string): string[] {
  if (!text) {
    return [];
  }
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  if (lines.length > 1 && lines[lines.length - 1] === "") {
    lines.pop();
  }
  return lines;
}

function taskHasLogSource(
  task: CockpitTaskRecord,
  taskLogs: Record<string, TaskLogBuffer>,
): boolean {
  return (
    Boolean(task.logPaths && task.logPaths.length > 0) ||
    Boolean(taskLogs[task.taskId]?.lines.length) ||
    task.status === "running"
  );
}

function commandHasLogSource(
  cmd: CockpitCommandRecord,
  taskLogs: Record<string, TaskLogBuffer>,
): boolean {
  if (cmd.tasks.length === 0) {
    return (taskLogs[cmd.id]?.lines.length ?? 0) > 0 || cmd.status === "running";
  }
  return cmd.tasks.some((task) => taskHasLogSource(task, taskLogs));
}

function commandHasLogsOrRunning(
  cmd: CockpitCommandRecord,
  taskLogs: Record<string, TaskLogBuffer>,
): boolean {
  return (
    cmd.status === "running" ||
    (cmd.tasks.length === 0 && (taskLogs[cmd.id]?.lines.length ?? 0) > 0) ||
    cmd.tasks.some((task) => taskHasLogSource(task, taskLogs))
  );
}

type CockpitTaskIconKind =
  | "build"
  | "upload"
  | "test"
  | "check"
  | "clean"
  | "new-task"
  | "monitor"
  | "device"
  | "project"
  | "package"
  | "diagnostics"
  | "status"
  | "command"
  | "copy"
  | "copied";

type CockpitLauncherAction = "build" | "check" | "test" | "flash" | "clean";

interface LauncherActionConfig {
  id: CockpitLauncherAction;
  label: string;
  tool: "pio_build" | "pio_check" | "pio_test" | "pio_flash" | "pio_clean";
  icon: CockpitTaskIconKind;
  tone: "neutral" | "warning" | "danger";
  badge?: string;
  submitLabel: string;
  riskCallout?: string;
}

const LAUNCHER_ACTIONS: readonly LauncherActionConfig[] = [
  {
    id: "build",
    label: "Build",
    tool: "pio_build",
    icon: "build",
    tone: "neutral",
    submitLabel: "Run Build",
  },
  {
    id: "check",
    label: "Check",
    tool: "pio_check",
    icon: "check",
    tone: "neutral",
    submitLabel: "Run Check",
  },
  {
    id: "test",
    label: "Test",
    tool: "pio_test",
    icon: "test",
    tone: "neutral",
    submitLabel: "Run Test",
  },
  {
    id: "flash",
    label: "Flash",
    tool: "pio_flash",
    icon: "upload",
    tone: "warning",
    badge: "Hardware",
    submitLabel: "Flash Firmware",
    riskCallout:
      "Hardware write: flashes firmware to the selected serial port and acquires the device lock.",
  },
  {
    id: "clean",
    label: "Clean",
    tool: "pio_clean",
    icon: "clean",
    tone: "danger",
    badge: "Destructive",
    submitLabel: "Clean Build",
    riskCallout:
      "Destructive operation: removes compiled build artifacts for the selected environment.",
  },
] as const;

const ABSTRACT_ENV_PATTERN = /^(base|common)([_-]|$)/i;

/**
 * Resolves the effective default PlatformIO environment for a workspace,
 * honoring a remembered per-workspace selection first and skipping abstract
 * `base*` / `common*` inheritance sections unless every declared env is abstract.
 *
 * @param availableEnvs - Declared environment names from `platformio.ini`.
 * @param savedEnv - Optional remembered environment from `prefs.selectedEnvs`.
 * @param defaultEnvironment - Optional default environment reported by project context.
 * @returns Resolved environment name, or empty string when none are available.
 */
export function resolveDefaultEnv(
  availableEnvs: string[],
  savedEnv?: string,
  defaultEnvironment?: string,
): string {
  if (availableEnvs.length === 0) {
    return "";
  }
  if (savedEnv && savedEnv.trim().length > 0 && availableEnvs.includes(savedEnv)) {
    return savedEnv;
  }
  const allAbstract = availableEnvs.every((env) =>
    ABSTRACT_ENV_PATTERN.test(env),
  );
  if (
    defaultEnvironment &&
    defaultEnvironment.trim().length > 0 &&
    availableEnvs.includes(defaultEnvironment) &&
    (!ABSTRACT_ENV_PATTERN.test(defaultEnvironment) || allAbstract)
  ) {
    return defaultEnvironment;
  }
  const concreteEnv = availableEnvs.find(
    (env) => !ABSTRACT_ENV_PATTERN.test(env),
  );
  return concreteEnv ?? availableEnvs[0] ?? "";
}

function resolveCommandIconKind(
  toolName?: string,
  commandDesc?: string,
  taskType?: string,
): CockpitTaskIconKind {
  const tool = (toolName ?? "").toLowerCase();
  const type = (taskType ?? "").toLowerCase();
  const desc = (commandDesc ?? "").toLowerCase();

  // Check explicit tool name / task type identifiers first.
  const primary = tool || type;
  if (primary) {
    if (
      primary === "pio_flash" ||
      primary === "upload" ||
      primary === "flash"
    ) {
      return "upload";
    }
    if (
      primary === "pio_serial_monitor" ||
      primary === "pio_serial_write" ||
      primary === "start_monitor" ||
      primary === "stop_monitor" ||
      primary === "monitor" ||
      primary === "serial"
    ) {
      return "monitor";
    }
    if (primary === "pio_test" || primary === "test") {
      return "test";
    }
    if (primary === "pio_check" || primary === "check") {
      return "check";
    }
    if (primary === "pio_clean" || primary === "clean") {
      return "clean";
    }
    if (primary === "pio_build" || primary === "build") {
      return "build";
    }
    if (primary === "pio_devices" || primary === "device") {
      return "device";
    }
    if (
      primary === "pio_boards" ||
      primary === "pio_project_context" ||
      primary === "pio_project_init" ||
      primary === "project"
    ) {
      return "project";
    }
    if (
      primary === "pio_libraries" ||
      primary === "pio_manage_packages" ||
      primary === "package"
    ) {
      return "package";
    }
    if (
      primary === "pio_decode_backtrace" ||
      primary === "pio_size_report" ||
      primary === "pio_partition_table" ||
      primary === "pio_partition_compare" ||
      primary === "pio_pin_audit" ||
      primary === "pio_telemetry_profile" ||
      primary === "pio_debug" ||
      primary === "debug" ||
      primary === "diagnostics"
    ) {
      return "diagnostics";
    }
    if (
      primary === "pio_task_status" ||
      primary === "pio_task_control" ||
      primary === "status"
    ) {
      return "status";
    }
  }

  // Fall back to keyword matching across toolName, taskType, and commandDesc.
  const combined = `${tool} ${type} ${desc}`;
  if (/\b(upload|flash)\b|-t\s+upload/.test(combined)) {
    return "upload";
  }
  if (/\b(monitor|serial)\b/.test(combined)) {
    return "monitor";
  }
  if (/\b(test)\b/.test(combined)) {
    return "test";
  }
  if (/\b(check)\b/.test(combined)) {
    return "check";
  }
  if (/\b(clean)\b/.test(combined)) {
    return "clean";
  }
  if (/\b(build|run)\b/.test(combined)) {
    return "build";
  }
  if (/\b(device|devices)\b/.test(combined)) {
    return "device";
  }
  if (/\b(board|boards|project|init)\b/.test(combined)) {
    return "project";
  }
  if (/\b(librar|package)\b/.test(combined)) {
    return "package";
  }
  if (/\b(backtrace|size|partition|pin|telemetry|debug|diag)\b/.test(combined)) {
    return "diagnostics";
  }
  if (/\b(status|lock)\b/.test(combined)) {
    return "status";
  }
  return "command";
}

function TaskIcon({
  kind,
  className,
}: {
  kind: CockpitTaskIconKind;
  className?: string;
}): JSX.Element {
  const cls = className ? `agy-task-icon ${className}` : "agy-task-icon";
  const shared = {
    width: 14,
    height: 14,
    viewBox: "0 0 16 16",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.6,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    "aria-hidden": true as const,
    "data-icon": kind,
    className: cls,
  };

  switch (kind) {
    case "build":
      return (
        <svg {...shared}>
          <path d="M10.2 2.5a3 3 0 0 0-3.7 3.7L2.6 10.1a1.2 1.2 0 0 0 1.7 1.7l3.9-3.9a3 3 0 0 0 3.7-3.7l-1.8 1.8-1.7-1.7z" />
        </svg>
      );
    case "upload":
      return (
        <svg {...shared}>
          <path d="M8 11V3" />
          <path d="M4.8 6.2 8 3l3.2 3.2" />
          <path d="M3 13h10" />
        </svg>
      );
    case "test":
      return (
        <svg {...shared}>
          <path d="M6 2.5h4" />
          <path d="M6.8 2.5v3.3L3.6 11.4a1.4 1.4 0 0 0 1.2 2.1h6.4a1.4 1.4 0 0 0 1.2-2.1L9.2 5.8V2.5" />
          <path d="M5.2 9.8h5.6" />
        </svg>
      );
    case "check":
      return (
        <svg {...shared}>
          <rect x="2.5" y="2.5" width="11" height="11" rx="2" />
          <path d="m5.2 8.2 2 2 3.6-4" />
        </svg>
      );
    case "clean":
      return (
        <svg {...shared}>
          <path d="M3 13h10" />
          <path d="M5 10.5 11.5 4a1.4 1.4 0 0 1 2 2L7 12.5H4.5z" />
        </svg>
      );
    case "new-task":
      return (
        <svg {...shared}>
          <path d="M8 3.2v9.6" />
          <path d="M3.2 8h9.6" />
        </svg>
      );
    case "monitor":
      return (
        <svg {...shared}>
          <rect x="2" y="2.5" width="12" height="9.5" rx="1.6" />
          <path d="m5 6 2 1.5L5 9" />
          <path d="M8.5 9H11" />
          <path d="M5.5 14h5" />
        </svg>
      );
    case "device":
      return (
        <svg {...shared}>
          <path d="M8 13.5V5" />
          <path d="M8 9.5 5.2 7V5.5" />
          <path d="M8 8.2 10.8 6V4.5" />
          <path d="M6.5 4.2 8 2.5l1.5 1.7" />
          <circle cx="8" cy="13" r="1.1" />
        </svg>
      );
    case "project":
      return (
        <svg {...shared}>
          <path d="M2.5 4.2a1.2 1.2 0 0 1 1.2-1.2h3l1.3 1.5h4.3a1.2 1.2 0 0 1 1.2 1.2v6.1a1.2 1.2 0 0 1-1.2 1.2H3.7a1.2 1.2 0 0 1-1.2-1.2z" />
        </svg>
      );
    case "package":
      return (
        <svg {...shared}>
          <path d="M8 2.2 13 4.8v6.4L8 13.8 3 11.2V4.8z" />
          <path d="M3 4.8 8 7.4l5-2.6" />
          <path d="M8 7.4v6.4" />
        </svg>
      );
    case "diagnostics":
      return (
        <svg {...shared}>
          <path d="M2 8.5h2.6l1.7-4 2.5 7 1.8-3H14" />
        </svg>
      );
    case "status":
      return (
        <svg {...shared}>
          <circle cx="8" cy="8" r="5.5" />
          <path d="M8 5v3.2l2.2 1.4" />
        </svg>
      );
    case "copy":
      return (
        <svg {...shared}>
          <rect x="5.5" y="5.5" width="8" height="8" rx="1.5" />
          <path d="M3.5 10.5H3A1.5 1.5 0 0 1 1.5 9V3A1.5 1.5 0 0 1 3 1.5h6A1.5 1.5 0 0 1 10.5 3v.5" />
        </svg>
      );
    case "copied":
      return (
        <svg {...shared}>
          <path d="m3.5 8.5 3 3 6-6.5" />
        </svg>
      );
    default:
      return (
        <svg {...shared}>
          <circle cx="8" cy="8" r="2.2" />
          <path d="M8 2.2v1.6M8 12.2v1.6M2.2 8h1.6M12.2 8h1.6M3.9 3.9l1.1 1.1M11 11l1.1 1.1M12.1 3.9 11 5M5 11l-1.1 1.1" />
        </svg>
      );
  }
}

function SourceIcon({
  source,
  className,
}: {
  source?: string;
  className?: string;
}): JSX.Element {
  const kind = source === "dashboard" ? "dashboard" : "agent";
  const cls = className ? `agy-source-icon ${className}` : "agy-source-icon";
  const shared = {
    width: 14,
    height: 14,
    viewBox: "0 0 16 16",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.6,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    "aria-hidden": true as const,
    "data-icon": kind,
    className: cls,
  };

  if (kind === "dashboard") {
    return (
      <svg {...shared}>
        <rect x="2" y="2.5" width="12" height="9" rx="1.5" />
        <path d="M5.5 14h5" />
        <path d="M8 11.5V14" />
      </svg>
    );
  }

  return (
    <svg {...shared}>
      <rect x="3" y="4.5" width="10" height="8" rx="2" />
      <path d="M8 2.2v2.3" />
      <path d="M6 8.2h.2M10 8.2h.2" />
      <path d="M6 10.5h4" />
    </svg>
  );
}

function SourceGlyph({ source }: { source: string }): JSX.Element {
  return (
    <span
      className="agy-source-glyph"
      title={`Triggered by ${source}`}
      aria-label={`Triggered by ${source}`}
    >
      <SourceIcon
        source={source}
        className={
          source === "dashboard"
            ? "agy-source-icon--dashboard"
            : "agy-source-icon--agent"
        }
      />
    </span>
  );
}

function CopyTaskIdButton({
  taskId,
  copied,
  onCopy,
}: {
  taskId: string;
  copied: boolean;
  onCopy: (taskId: string) => void;
}): JSX.Element {
  return (
    <button
      type="button"
      className="agy-btn agy-btn--xs agy-btn--icon agy-copy-id-btn"
      data-copied={copied ? "true" : "false"}
      aria-label={
        copied ? `Copied task ID ${taskId}` : `Copy task ID ${taskId}`
      }
      title={copied ? `Copied ${taskId}` : `Copy task ID: ${taskId}`}
      onClick={() => onCopy(taskId)}
    >
      <TaskIcon kind={copied ? "copied" : "copy"} />
    </button>
  );
}

function formatShortTime(timestamp: number): string {
  if (!Number.isFinite(timestamp) || timestamp <= 0) {
    return "";
  }
  try {
    return new Date(timestamp).toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
  } catch {
    return "";
  }
}

function formatCliCommand(raw?: string): string | undefined {
  if (typeof raw !== "string") {
    return undefined;
  }
  const trimmed = raw.replace(/^PIO Task:\s*/, "").trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function formatDetailTimestamp(epochMs?: number): string | undefined {
  if (typeof epochMs !== "number" || !Number.isFinite(epochMs) || epochMs <= 0) {
    return undefined;
  }
  try {
    return new Date(epochMs).toLocaleString();
  } catch {
    return undefined;
  }
}

function formatDetailPayload(
  value: unknown,
): { text: string; truncated: boolean } | null {
  if (value === undefined) {
    return null;
  }
  if (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    (value as Record<string, unknown>).truncated === true &&
    typeof (value as Record<string, unknown>).preview === "string"
  ) {
    return {
      text: (value as Record<string, unknown>).preview as string,
      truncated: true,
    };
  }
  if (typeof value === "string") {
    return value.length > 0
      ? { text: value, truncated: value.endsWith("... [truncated]") }
      : null;
  }
  try {
    const serialized = JSON.stringify(value, null, 2);
    return {
      text: serialized !== undefined ? serialized : String(value),
      truncated: false,
    };
  } catch {
    return { text: String(value), truncated: false };
  }
}

function collectCommandLogPaths(
  selectedTask: CockpitTaskRecord | null,
  selectedCommand: CockpitCommandRecord | null,
): string[] {
  const seen = new Set<string>();
  const paths: string[] = [];
  const pushPath = (candidate: unknown) => {
    if (typeof candidate !== "string" || candidate.trim().length === 0) {
      return;
    }
    if (!seen.has(candidate)) {
      seen.add(candidate);
      paths.push(candidate);
    }
  };
  if (selectedTask?.logPaths) {
    for (const logPath of selectedTask.logPaths) {
      pushPath(logPath);
    }
  }
  if (selectedCommand?.tasks) {
    for (const task of selectedCommand.tasks) {
      if (task.logPaths) {
        for (const logPath of task.logPaths) {
          pushPath(logPath);
        }
      }
    }
  }
  return paths;
}

function getLogBasename(filePath: string): string {
  return filePath.split(/[\\/]/).pop() || filePath;
}

function DetailPayloadBlock({
  title,
  payload,
}: {
  title: string;
  payload: { text: string; truncated: boolean };
}): JSX.Element {
  return (
    <div className="agy-detail-block">
      <div className="agy-detail-block-header">
        <span className="agy-detail-label">{title}</span>
        {payload.truncated ? (
          <span className="agy-badge agy-badge--warning">Truncated</span>
        ) : null}
      </div>
      <pre className="agy-detail-pre">{payload.text}</pre>
    </div>
  );
}

function collectTaskTargets(
  commands: CockpitCommandRecord[],
): SelectableTaskTarget[] {
  const targets: SelectableTaskTarget[] = [];
  for (const command of commands) {
    if (command.tasks.length > 0) {
      for (const task of command.tasks) {
        targets.push({ command, task, targetId: task.taskId });
      }
    } else {
      targets.push({ command, task: null, targetId: command.id });
    }
  }
  return targets;
}

function targetHasLogsOrRunning(
  target: SelectableTaskTarget,
  taskLogs: Record<string, TaskLogBuffer>,
): boolean {
  return target.task
    ? taskHasLogSource(target.task, taskLogs)
    : (taskLogs[target.command.id]?.lines.length ?? 0) > 0 ||
        target.command.status === "running";
}

function resolveTaskSelection(
  commands: CockpitCommandRecord[],
  currentSelectedId: string | null,
  explicitTaskId: string | undefined,
  autoTrack: boolean,
  prevTopCommandId: string | null,
  taskLogs: Record<string, TaskLogBuffer>,
): string | null {
  if (explicitTaskId && explicitTaskId.trim().length > 0) {
    return explicitTaskId;
  }

  const targets = collectTaskTargets(commands);
  if (targets.length === 0) {
    return currentSelectedId;
  }

  const topCommand = commands[0];
  const nextTopCommandId = topCommand?.id ?? null;
  if (
    autoTrack &&
    nextTopCommandId !== null &&
    prevTopCommandId !== null &&
    nextTopCommandId !== prevTopCommandId
  ) {
    if (topCommand && commandHasLogsOrRunning(topCommand, taskLogs)) {
      const topTargets = collectTaskTargets([topCommand]);
      const preferredTop =
        topTargets.find((target) =>
          targetHasLogsOrRunning(target, taskLogs),
        ) ?? topTargets[0];
      if (preferredTop) {
        return preferredTop.targetId;
      }
    } else if (
      currentSelectedId &&
      targets.some((target) => target.targetId === currentSelectedId)
    ) {
      return currentSelectedId;
    }
  }

  if (
    currentSelectedId &&
    targets.some((target) => target.targetId === currentSelectedId)
  ) {
    return currentSelectedId;
  }

  const preferred = targets.find((target) =>
    targetHasLogsOrRunning(target, taskLogs),
  );
  return (preferred ?? targets[0]).targetId;
}

function resolveAuxPaneTaskSelection(
  commands: CockpitCommandRecord[],
  currentSelectedId: string | null,
  prevTopCommand: CockpitCommandRecord | null,
  taskLogs: Record<string, TaskLogBuffer>,
): string | null {
  const targets = collectTaskTargets(commands);
  if (targets.length === 0) {
    return currentSelectedId;
  }

  const topCommand = commands[0];
  const topTargets = collectTaskTargets([topCommand]);
  const preferredTop =
    topTargets.find((target) => targetHasLogsOrRunning(target, taskLogs)) ??
    topTargets[0];

  if (!currentSelectedId) {
    const preferred = targets.find((target) =>
      targetHasLogsOrRunning(target, taskLogs),
    );
    return (preferred ?? targets[0]).targetId;
  }

  const prevTopTargetIds = prevTopCommand
    ? new Set([
        prevTopCommand.id,
        ...prevTopCommand.tasks.map((task) => task.taskId),
      ])
    : null;

  if (
    prevTopCommand &&
    topCommand.id !== prevTopCommand.id &&
    prevTopTargetIds?.has(currentSelectedId)
  ) {
    return preferredTop?.targetId ?? targets[0].targetId;
  }

  if (targets.some((target) => target.targetId === currentSelectedId)) {
    return currentSelectedId;
  }

  return preferredTop?.targetId ?? targets[0].targetId;
}

function findTaskSnapshotInfo(
  commands: CockpitCommandRecord[],
  targetId: string | null,
): { status: string; logPathsKey: string } | null {
  if (!targetId) {
    return null;
  }
  for (const cmd of commands) {
    if (cmd.id === targetId && cmd.tasks.length === 0) {
      return { status: cmd.status, logPathsKey: "" };
    }
    for (const task of cmd.tasks) {
      if (task.taskId === targetId) {
        return {
          status: task.status,
          logPathsKey: (task.logPaths ?? []).join("\0"),
        };
      }
    }
  }
  return null;
}

function formatWorkspaceLabel(dir: string): string {
  const normalized = dir.replace(/\\/g, "/").replace(/\/+$/, "");
  const parts = normalized.split("/");
  const base = parts[parts.length - 1];
  return base && base.length > 0 ? `${base} (${dir})` : dir;
}

/**
 * Interactive PIO Workbench Cockpit MVP component.
 *
 * @param props - Optional transport, resize, and polling cadence overrides for tests.
 * @returns Responsive Antigravity Cockpit application shell.
 */
export function CockpitApp(props: CockpitAppProps = {}): JSX.Element {
  const {
    app,
    isConnected,
    error: hostError,
    toolInput,
    toolResult,
    toolCancelledReason,
    isGlobalSurface,
  } = useAgyHostContext({
    appInfo: APP_INFO,
    capabilities: {},
    autoResize: props.autoResize,
    transport: props.transport,
  });

  const queue = useMemo(
    () =>
      new RpcQueue({
        maxInFlight: MAX_IN_FLIGHT,
        maxBackground: MAX_BACKGROUND_IN_FLIGHT,
      }),
    [],
  );

  const surfaceMode: "global" | "aux_pane" = isGlobalSurface
    ? "global"
    : "aux_pane";

  const [activeTab, setActiveTab] = useState<CockpitViewTab>("tasks");
  const [workspaceScope, setWorkspaceScope] =
    useState<CockpitWorkspaceScope>("workspace");
  const [hasHydrated, setHasHydrated] = useState<boolean>(false);
  const [activeProjectDir, setActiveProjectDir] = useState<string | null>(null);
  const [workspaces, setWorkspaces] = useState<string[]>([]);
  const [devices, setDevices] = useState<CockpitSerialDevice[]>([]);
  const [commands, setCommands] = useState<CockpitCommandRecord[]>([]);
  const [spoolers, setSpoolers] = useState<Record<string, CockpitSpoolerState>>(
    {},
  );
  const [lockState, setLockState] = useState<CockpitLockState>({
    isLocked: false,
  });
  const [prefs, setPrefs] = useState<CockpitPrefs>({});
  const [savedLogs, setSavedLogs] = useState<CockpitSavedLogFile[]>([]);
  const [selectedSavedLogPath, setSelectedSavedLogPath] = useState<string>("");
  const [savedLogContents, setSavedLogContents] = useState<
    Record<string, string[]>
  >({});
  const [projectContext, setProjectContext] = useState<
    CockpitProjectContext | undefined
  >(undefined);
  const [revision, setRevision] = useState<number>(0);
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const [taskLogs, setTaskLogs] = useState<Record<string, TaskLogBuffer>>({});
  const [revealLogTrigger, setRevealLogTrigger] = useState<number>(0);
  const [drawer, setDrawer] =
    useState<CockpitLogDrawerState>(INITIAL_DRAWER_STATE);
  const [isHydrating, setIsHydrating] = useState<boolean>(false);
  const [isRefreshing, setIsRefreshing] = useState<boolean>(false);
  const [isSavingPrefs, setIsSavingPrefs] = useState<boolean>(false);
  const [isOpeningLog, setIsOpeningLog] = useState<boolean>(false);
  const [logOpenNotice, setLogOpenNotice] = useState<string | null>(null);
  const [copiedTaskId, setCopiedTaskId] = useState<string | null>(null);
  const [detailsExpanded, setDetailsExpanded] = useState<boolean>(true);
  const [actionError, setActionError] = useState<string | null>(null);

  // Full Cockpit controls state (workspaces, command launcher, serial sessions, config/deps).
  const [showAddWorkspace, setShowAddWorkspace] = useState<boolean>(false);
  const [newWorkspacePath, setNewWorkspacePath] = useState<string>("");
  const [isManagingWorkspace, setIsManagingWorkspace] = useState<boolean>(false);
  const [selectedEnv, setSelectedEnv] = useState<string>("");
  const [selectedPort, setSelectedPort] = useState<string>("");
  const [drawerWorkspace, setDrawerWorkspace] = useState<string>("");
  const [showTaskDrawer, setShowTaskDrawer] = useState<boolean>(false);
  const [liveTailRefreshTick, setLiveTailRefreshTick] = useState<number>(0);
  const [launcherAction, setLauncherAction] =
    useState<CockpitLauncherAction>("build");
  const [launcherVerbose, setLauncherVerbose] = useState<boolean>(false);
  const [launcherCompileOnly, setLauncherCompileOnly] = useState<boolean>(false);
  const [launcherFullClean, setLauncherFullClean] = useState<boolean>(false);
  const [runningLauncherAction, setRunningLauncherAction] = useState<string | null>(null);
  const [launcherNotice, setLauncherNotice] = useState<string | null>(null);
  const [isReleasingLock, setIsReleasingLock] = useState<boolean>(false);
  const [serialSessions, setSerialSessions] = useState<CockpitSerialSession[]>([]);
  const [serialBusyKey, setSerialBusyKey] = useState<string | null>(null);
  const [configBusyAction, setConfigBusyAction] = useState<string | null>(null);
  const [projectContextDetails, setProjectContextDetails] = useState<
    CockpitProjectContextResult | undefined
  >(undefined);
  const [depsCheckResult, setDepsCheckResult] = useState<
    CockpitDepsCheckResult | undefined
  >(undefined);
  const [installedLibsResult, setInstalledLibsResult] = useState<
    CockpitInstalledLibsResult | undefined
  >(undefined);

  // Refs for race-free async callbacks, poller closures, and StrictMode idempotency.
  const isMountedRef = useRef<boolean>(false);
  const initialHydrationStartedRef = useRef<boolean>(false);
  const pollerRef = useRef<DeltaPoller | null>(null);
  const surfaceModeRef = useRef<"global" | "aux_pane">(surfaceMode);
  const workspaceScopeRef = useRef<CockpitWorkspaceScope>(workspaceScope);
  const revisionRef = useRef<number>(-1);
  const activeProjectDirRef = useRef<string | null>(null);
  const workspacesRef = useRef<string[]>([]);
  const selectedTaskIdRef = useRef<string | null>(null);
  const commandsRef = useRef<CockpitCommandRecord[]>([]);
  const prefsRef = useRef<CockpitPrefs>({});
  const projectContextRef = useRef<CockpitProjectContext | undefined>(
    undefined,
  );
  const lastWorkspaceDirRef = useRef<string | undefined>(undefined);
  const taskLogsRef = useRef<Record<string, TaskLogBuffer>>({});
  const currentTaskLogPathRef = useRef<string | undefined>(undefined);
  const isViewingSavedLogRef = useRef<boolean>(false);
  const inFlightPolledTaskIdRef = useRef<string | undefined>(undefined);
  const lastProcessedToolResultRef = useRef<unknown>(undefined);
  const lastProcessedToolInputRef = useRef<unknown>(undefined);
  const logsPanelRef = useRef<HTMLElement | null>(null);
  const pendingRevealLogPanelRef = useRef<boolean>(false);
  const inFlightTailKeysRef = useRef<Set<string>>(new Set());
  const loadedTailKeysRef = useRef<Set<string>>(new Set());
  const forceReloadTailTaskIdsRef = useRef<Set<string>>(new Set());
  const copyResetTimerRef = useRef<number | null>(null);

  surfaceModeRef.current = surfaceMode;
  workspaceScopeRef.current = workspaceScope;
  activeProjectDirRef.current = activeProjectDir;
  workspacesRef.current = workspaces;
  selectedTaskIdRef.current = selectedTaskId;
  commandsRef.current = commands;
  prefsRef.current = prefs;
  projectContextRef.current = projectContext;
  taskLogsRef.current = taskLogs;

  const autoTrack = prefs.autoTrack ?? true;
  const hasLogsOnly = prefs.hasLogsOnly ?? false;
  const sourceFilter: CockpitSourceFilter = normalizeSourceFilter(
    prefs.sourceFilter,
  );

  const revealTaskLogPanel = useCallback(() => {
    setActiveTab("tasks");
    pendingRevealLogPanelRef.current = true;
    setRevealLogTrigger((count) => count + 1);
  }, []);

  useEffect(() => {
    if (!pendingRevealLogPanelRef.current || activeTab !== "tasks") {
      return;
    }
    pendingRevealLogPanelRef.current = false;
    const panelEl = logsPanelRef.current;
    if (!panelEl) {
      return;
    }
    if (typeof panelEl.scrollIntoView === "function") {
      panelEl.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
    if (typeof panelEl.focus === "function") {
      panelEl.focus({ preventScroll: true });
    }
  }, [activeTab, revealLogTrigger]);

  const applyHydrationPayload = useCallback(
    (
      raw: unknown,
      options: {
        source: "snapshot" | "toolResult";
        forceApply?: boolean;
      },
    ) => {
      const payload = parseCockpitPayload(raw);
      if (!payload) {
        return;
      }

      const incomingRev = payload.revision ?? 0;
      const prevRev = revisionRef.current;
      const shouldApplyCoreState =
        options.source === "toolResult" ||
        options.forceApply === true ||
        prevRev < 0 ||
        incomingRev > prevRev;

      if (payload.projectContext !== undefined) {
        if (
          shouldApplyCoreState ||
          payload.projectContext.projectDir === activeProjectDirRef.current
        ) {
          projectContextRef.current = payload.projectContext;
          setProjectContext(payload.projectContext);
        }
      } else if (options.forceApply && options.source === "snapshot") {
        projectContextRef.current = undefined;
        setProjectContext(undefined);
      } else if (
        shouldApplyCoreState &&
        payload.hasActiveProjectDir &&
        payload.activeProjectDir !== projectContextRef.current?.projectDir
      ) {
        projectContextRef.current = undefined;
        setProjectContext(undefined);
      }

      if (!shouldApplyCoreState) {
        return;
      }

      revisionRef.current = incomingRev;
      setRevision(incomingRev);

      const nextWorkspaces = payload.workspaces ?? workspacesRef.current;
      if (payload.workspaces !== undefined) {
        workspacesRef.current = payload.workspaces;
        setWorkspaces(payload.workspaces);
      }

      const prevScope = workspaceScopeRef.current;
      let nextScope: CockpitWorkspaceScope = prevScope;
      if (payload.workspaceScope !== undefined) {
        nextScope = payload.workspaceScope;
      } else if (payload.hasActiveProjectDir) {
        if (payload.activeProjectDir) {
          nextScope = "workspace";
        } else if (
          surfaceModeRef.current === "global" &&
          nextWorkspaces.length > 0
        ) {
          nextScope = "all";
        } else {
          nextScope = "unbound";
        }
      }
      workspaceScopeRef.current = nextScope;
      setWorkspaceScope(nextScope);
      setHasHydrated(true);

      let changedDir = false;
      if (payload.hasActiveProjectDir) {
        changedDir = payload.activeProjectDir !== activeProjectDirRef.current;
        activeProjectDirRef.current = payload.activeProjectDir;
        setActiveProjectDir(payload.activeProjectDir);
        if (changedDir || nextScope !== prevScope) {
          setDrawerWorkspace("");
        }
        if (changedDir) {
          setSelectedEnv("");
          setProjectContextDetails(undefined);
          setDepsCheckResult(undefined);
          setInstalledLibsResult(undefined);
          setSelectedSavedLogPath("");
          setSavedLogContents({});
          loadedTailKeysRef.current.clear();
          forceReloadTailTaskIdsRef.current.clear();
        }
      } else if (nextScope !== prevScope) {
        setDrawerWorkspace("");
      }

      if (payload.savedLogs !== undefined) {
        setSavedLogs(payload.savedLogs);
      } else if (
        (options.forceApply && options.source === "snapshot") ||
        changedDir
      ) {
        setSavedLogs([]);
      }

      if (payload.devices !== undefined) {
        setDevices(payload.devices);
      }
      if (payload.spoolers !== undefined) {
        setSpoolers(payload.spoolers);
      }
      if (payload.lockState !== undefined) {
        setLockState(payload.lockState);
      }

      const nextPrefs = payload.prefs ?? prefsRef.current;
      if (payload.prefs !== undefined) {
        prefsRef.current = payload.prefs;
        setPrefs(payload.prefs);
      }

      const nextAutoTrack = nextPrefs.autoTrack ?? true;
      if (payload.commands !== undefined) {
        const prevTopCommand = commandsRef.current[0] ?? null;
        commandsRef.current = payload.commands;
        setCommands(payload.commands);

        const nextSelected =
          payload.taskId && payload.taskId.trim().length > 0
            ? payload.taskId
            : surfaceModeRef.current === "aux_pane"
              ? resolveAuxPaneTaskSelection(
                  payload.commands,
                  options.forceApply ? null : selectedTaskIdRef.current,
                  prevTopCommand,
                  taskLogsRef.current,
                )
              : resolveTaskSelection(
                  payload.commands,
                  options.forceApply ? null : selectedTaskIdRef.current,
                  payload.taskId,
                  nextAutoTrack,
                  prevTopCommand?.id ?? null,
                  taskLogsRef.current,
                );
        selectedTaskIdRef.current = nextSelected;
        setSelectedTaskId(nextSelected);
        if (payload.taskId) {
          setSelectedSavedLogPath("");
        }
      } else if (payload.taskId) {
        selectedTaskIdRef.current = payload.taskId;
        setSelectedTaskId(payload.taskId);
        setSelectedSavedLogPath("");
      }

      if (payload.focus) {
        const normalizedFocus = normalizeCockpitFocusTab(payload.focus);
        if (payload.focus === "logs") {
          revealTaskLogPanel();
        } else if (normalizedFocus) {
          setActiveTab(normalizedFocus);
        }
      }
    },
    [revealTaskLogPanel],
  );

  const fetchSerialStatus = useCallback(
    async (
      projectDir?: string | null,
      options: { interactive?: boolean } = {},
    ): Promise<void> => {
      if (!app) {
        return;
      }
      const args: Record<string, unknown> = { action: "status" };
      if (
        projectDir &&
        projectDir.trim().length > 0 &&
        projectDir !== ALL_WORKSPACES_SCOPE
      ) {
        args.projectDir = projectDir;
      }
      try {
        const invoke = () =>
          app.callServerTool({
            name: "pio_app_serial_poll",
            arguments: args,
          });
        const res = options.interactive
          ? await queue.enqueueInteractive(invoke)
          : await queue.enqueueBackground(invoke);
        if (!isMountedRef.current || res.isError) {
          return;
        }
        const parsed = parseSerialStatusSessions(res.structuredContent);
        if (parsed !== null) {
          setSerialSessions(parsed);
        }
      } catch {
        // Non-fatal background refresh; leave existing sessions intact.
      }
    },
    [app, queue],
  );

  const fetchSnapshot = useCallback(
    async (
      args: { projectDir?: string },
      options: {
        isInitial?: boolean;
        forceApply?: boolean;
        preserveActionError?: boolean;
      } = {},
    ): Promise<void> => {
      if (!app) {
        return;
      }
      if (options.isInitial) {
        setIsHydrating(true);
      } else {
        setIsRefreshing(true);
      }
      try {
        const snapshotArgs: {
          projectDir?: string;
          surface: "global" | "aux_pane";
        } = {
          ...args,
          surface: surfaceModeRef.current,
        };
        const res = await queue.enqueueInteractive(() =>
          app.callServerTool({
            name: "pio_app_snapshot",
            arguments: snapshotArgs,
          }),
        );
        if (!isMountedRef.current) {
          return;
        }
        if (res.isError) {
          if (!options.preserveActionError) {
            setActionError(
              extractToolErrorMessage(
                res,
                "Failed to load workbench snapshot.",
              ),
            );
          }
          return;
        }
        if (!options.preserveActionError) {
          setActionError(null);
        }
        applyHydrationPayload(res.structuredContent, {
          source: "snapshot",
          forceApply: options.forceApply,
        });
        const parsed = parseCockpitPayload(res.structuredContent);
        const explicitNonAll =
          args.projectDir && args.projectDir !== ALL_WORKSPACES_SCOPE
            ? args.projectDir
            : undefined;
        const targetDir =
          parsed?.activeProjectDir ??
          explicitNonAll ??
          activeProjectDirRef.current;
        void fetchSerialStatus(targetDir, { interactive: false });
        pollerRef.current?.notifyActivity();
      } catch (err) {
        if (!isMountedRef.current) {
          return;
        }
        if (!options.preserveActionError) {
          setActionError(
            err instanceof Error
              ? err.message
              : "Failed to load workbench snapshot.",
          );
        }
      } finally {
        if (isMountedRef.current) {
          if (options.isInitial) {
            setIsHydrating(false);
          } else {
            setIsRefreshing(false);
          }
        }
      }
    },
    [app, applyHydrationPayload, fetchSerialStatus, queue],
  );

  const handleDelta = useCallback((delta: DeltaPollResult) => {
    if (!isMountedRef.current) {
      return;
    }

    const polledTaskId = inFlightPolledTaskIdRef.current;

    if (delta.revision > revisionRef.current) {
      revisionRef.current = delta.revision;
      setRevision(delta.revision);
    }

    if (delta.unchanged) {
      return;
    }

    const currentAutoTrack = prefsRef.current.autoTrack ?? true;

    if (Array.isArray(delta.workspaces)) {
      workspacesRef.current = delta.workspaces;
      setWorkspaces(delta.workspaces);
    }

    if (
      delta.workspaceScope === "all" ||
      delta.workspaceScope === "workspace" ||
      delta.workspaceScope === "unbound"
    ) {
      if (delta.workspaceScope !== workspaceScopeRef.current) {
        setDrawerWorkspace("");
      }
      workspaceScopeRef.current = delta.workspaceScope;
      setWorkspaceScope(delta.workspaceScope);
      setHasHydrated(true);
    }

    if (delta.activeProjectDir !== undefined) {
      const nextActiveDir =
        typeof delta.activeProjectDir === "string" &&
        delta.activeProjectDir.trim().length > 0
          ? delta.activeProjectDir
          : null;
      if (nextActiveDir !== activeProjectDirRef.current) {
        activeProjectDirRef.current = nextActiveDir;
        setActiveProjectDir(nextActiveDir);
        setSelectedEnv("");
        setDrawerWorkspace("");
        setProjectContextDetails(undefined);
        setDepsCheckResult(undefined);
        setInstalledLibsResult(undefined);
        setSelectedSavedLogPath("");
        setSavedLogContents({});
        loadedTailKeysRef.current.clear();
        forceReloadTailTaskIdsRef.current.clear();
        if (nextActiveDir !== projectContextRef.current?.projectDir) {
          projectContextRef.current = undefined;
          setProjectContext(undefined);
        }
      }
    }

    if (
      surfaceModeRef.current === "global" &&
      workspaceScopeRef.current !== "all" &&
      typeof delta.lastWorkspaceDir === "string" &&
      delta.lastWorkspaceDir.trim().length > 0
    ) {
      const nextLastWs = delta.lastWorkspaceDir;
      const prevLastWs = lastWorkspaceDirRef.current;
      lastWorkspaceDirRef.current = nextLastWs;
      if (
        currentAutoTrack &&
        (delta.dirty?.workspaces || nextLastWs !== prevLastWs) &&
        nextLastWs !== activeProjectDirRef.current
      ) {
        workspaceScopeRef.current = "workspace";
        setWorkspaceScope("workspace");
        activeProjectDirRef.current = nextLastWs;
        setActiveProjectDir(nextLastWs);
        setSelectedEnv("");
        setDrawerWorkspace("");
        if (nextLastWs !== projectContextRef.current?.projectDir) {
          projectContextRef.current = undefined;
          setProjectContext(undefined);
        }
      }
    }

    if (Array.isArray(delta.savedLogs)) {
      setSavedLogs(normalizeSavedLogs(delta.savedLogs));
    }

    if (Array.isArray(delta.devices)) {
      setDevices(normalizeDevices(delta.devices));
    }

    if (delta.spoolers && typeof delta.spoolers === "object") {
      setSpoolers(normalizeSpoolers(delta.spoolers));
    }

    if (delta.lockState && typeof delta.lockState === "object") {
      const normalizedLock = normalizeLockState(delta.lockState);
      if (normalizedLock) {
        setLockState(normalizedLock);
      }
    }

    const prevCommands = commandsRef.current;
    if (Array.isArray(delta.commands)) {
      const normalizedCommands = normalizeCommands(delta.commands);
      const prevTopCommand = prevCommands[0] ?? null;
      commandsRef.current = normalizedCommands;
      setCommands(normalizedCommands);

      const nextSelected =
        surfaceModeRef.current === "aux_pane"
          ? resolveAuxPaneTaskSelection(
              normalizedCommands,
              selectedTaskIdRef.current,
              prevTopCommand,
              taskLogsRef.current,
            )
          : resolveTaskSelection(
              normalizedCommands,
              selectedTaskIdRef.current,
              undefined,
              currentAutoTrack,
              prevTopCommand?.id ?? null,
              taskLogsRef.current,
            );
      if (nextSelected !== selectedTaskIdRef.current) {
        selectedTaskIdRef.current = nextSelected;
        setSelectedTaskId(nextSelected);
      }
    }

    if (
      polledTaskId &&
      (Array.isArray(delta.buildLogDelta) ||
        typeof delta.nextLogCursor === "number")
    ) {
      const appended = Array.isArray(delta.buildLogDelta)
        ? delta.buildLogDelta.filter(
            (line): line is string => typeof line === "string",
          )
        : [];
      const nextCursor =
        typeof delta.nextLogCursor === "number" ? delta.nextLogCursor : undefined;

      setTaskLogs((prev) => {
        const existing = prev[polledTaskId] ?? { lines: [], cursor: 0 };
        const combined =
          appended.length > 0
            ? [...existing.lines, ...appended].slice(-MAX_BUFFERED_LOG_LINES)
            : existing.lines;
        return {
          ...prev,
          [polledTaskId]: {
            lines: combined,
            cursor: nextCursor ?? existing.cursor,
          },
        };
      });
    }

    const targetTaskIdForRefresh = selectedTaskIdRef.current;
    if (targetTaskIdForRefresh) {
      const prevInfo = findTaskSnapshotInfo(prevCommands, targetTaskIdForRefresh);
      const nextInfo = findTaskSnapshotInfo(
        commandsRef.current,
        targetTaskIdForRefresh,
      );
      const hasBuiltInLogDelta =
        Array.isArray(delta.buildLogDelta) && delta.buildLogDelta.length > 0;
      const statusOrLogsChanged =
        Array.isArray(delta.commands) &&
        nextInfo !== null &&
        (prevInfo === null ||
          prevInfo.status !== nextInfo.status ||
          prevInfo.logPathsKey !== nextInfo.logPathsKey);
      const isSelectedRunningOnDisk =
        nextInfo?.status === "running" &&
        nextInfo.logPathsKey.length > 0 &&
        !hasBuiltInLogDelta;

      if (
        delta.activeLogChanged === true ||
        statusOrLogsChanged ||
        isSelectedRunningOnDisk
      ) {
        const taskKeyFragment = `:${targetTaskIdForRefresh}:`;
        for (const key of Array.from(loadedTailKeysRef.current)) {
          if (key.includes(taskKeyFragment)) {
            loadedTailKeysRef.current.delete(key);
          }
        }
        forceReloadTailTaskIdsRef.current.add(targetTaskIdForRefresh);
        setLiveTailRefreshTick((tick) => tick + 1);
      }
    }
  }, []);

  // React to streaming `toolInput` focus hints before `toolResult` arrives.
  useEffect(() => {
    if (!toolInput || toolInput === lastProcessedToolInputRef.current) {
      return;
    }
    lastProcessedToolInputRef.current = toolInput;
    const args = toolInput.arguments as Record<string, unknown> | undefined;
    if (args && isCockpitFocusTab(args.focus)) {
      if (args.focus === "logs") {
        revealTaskLogPanel();
      } else {
        const normalizedFocus = normalizeCockpitFocusTab(args.focus);
        if (normalizedFocus) {
          setActiveTab(normalizedFocus);
        }
      }
    }
    if (
      args &&
      typeof args.taskId === "string" &&
      args.taskId.trim().length > 0
    ) {
      selectedTaskIdRef.current = args.taskId;
      setSelectedTaskId(args.taskId);
      setSelectedSavedLogPath("");
    }
  }, [revealTaskLogPanel, toolInput]);

  // React to `ontoolresult` pushes from `pio_workbench({ projectDir, focus, taskId })`.
  useEffect(() => {
    if (!toolResult || toolResult === lastProcessedToolResultRef.current) {
      return;
    }
    lastProcessedToolResultRef.current = toolResult;

    if (toolResult.isError) {
      setActionError(
        extractToolErrorMessage(toolResult, "Workbench tool returned an error."),
      );
      return;
    }

    setActionError(null);
    applyHydrationPayload(toolResult.structuredContent, {
      source: "toolResult",
    });
    pollerRef.current?.notifyActivity();
  }, [applyHydrationPayload, toolResult]);

  // Initialize single-flight hydration and background delta polling upon connection.
  useEffect(() => {
    isMountedRef.current = true;

    if (!app || !isConnected) {
      return () => {
        isMountedRef.current = false;
      };
    }

    if (!pollerRef.current) {
      const poller = createDeltaPoller({
        app,
        queue,
        activeIntervalMs:
          props.pollActiveIntervalMs ?? ACTIVE_POLL_INTERVAL_MS,
        idleIntervalMs: props.pollIdleIntervalMs ?? IDLE_POLL_INTERVAL_MS,
        getParams: (): DeltaPollParams => {
          const taskId = selectedTaskIdRef.current ?? undefined;
          const cursor = taskId
            ? (taskLogsRef.current[taskId]?.cursor ?? 0)
            : undefined;
          let activeLogPathParam = !isViewingSavedLogRef.current
            ? currentTaskLogPathRef.current
            : undefined;
          if (!isViewingSavedLogRef.current && taskId) {
            for (const cmd of commandsRef.current) {
              const matchedTask = cmd.tasks.find((t) => t.taskId === taskId);
              if (matchedTask) {
                activeLogPathParam = matchedTask.logPaths?.[0];
                break;
              }
            }
          }
          inFlightPolledTaskIdRef.current = taskId;
          return {
            ...(workspaceScopeRef.current === "all"
              ? { projectDir: ALL_WORKSPACES_SCOPE }
              : activeProjectDirRef.current
                ? { projectDir: activeProjectDirRef.current }
                : {}),
            surface: surfaceModeRef.current,
            sinceRevision: Math.max(0, revisionRef.current),
            ...(taskId ? { activeTaskId: taskId } : {}),
            ...(taskId ? { logCursor: cursor } : {}),
            ...(activeLogPathParam ? { activeLogPath: activeLogPathParam } : {}),
          };
        },
        onDelta: handleDelta,
      });
      pollerRef.current = poller;
    }

    if (!initialHydrationStartedRef.current) {
      initialHydrationStartedRef.current = true;
      void fetchSnapshot({}, { isInitial: true }).finally(() => {
        if (isMountedRef.current) {
          pollerRef.current?.start();
        }
      });
    } else {
      pollerRef.current.start();
    }

    return () => {
      isMountedRef.current = false;
      pollerRef.current?.stop();
    };
  }, [
    app,
    fetchSnapshot,
    handleDelta,
    isConnected,
    props.pollActiveIntervalMs,
    props.pollIdleIntervalMs,
    queue,
  ]);

  const workspaceOptions = useMemo(() => {
    const unique = new Set<string>(workspaces);
    if (activeProjectDir && activeProjectDir.trim().length > 0) {
      unique.add(activeProjectDir);
    }
    return Array.from(unique);
  }, [activeProjectDir, workspaces]);

  const filteredCommands = useMemo(() => {
    const bySource =
      sourceFilter === "all"
        ? commands
        : commands.filter((cmd) => cmd.source === sourceFilter);
    if (!hasLogsOnly) {
      return bySource;
    }
    const filtered: CockpitCommandRecord[] = [];
    for (const cmd of bySource) {
      if (!commandHasLogsOrRunning(cmd, taskLogs)) {
        continue;
      }
      if (cmd.tasks.length > 0) {
        const matchingTasks = cmd.tasks.filter((task) =>
          taskHasLogSource(task, taskLogs),
        );
        if (matchingTasks.length > 0) {
          filtered.push({ ...cmd, tasks: matchingTasks });
        } else if (cmd.status === "running") {
          filtered.push(cmd);
        }
      } else {
        filtered.push(cmd);
      }
    }
    return filtered;
  }, [commands, hasLogsOnly, sourceFilter, taskLogs]);

  const activeSelection = useMemo(() => {
    const filteredTargets = collectTaskTargets(filteredCommands);
    const allTargets = collectTaskTargets(commands);
    const isFiltered = hasLogsOnly || sourceFilter !== "all";
    if (selectedTaskId) {
      const filteredMatch = filteredTargets.find(
        (target) => target.targetId === selectedTaskId,
      );
      if (filteredMatch) {
        return filteredMatch;
      }
      if (!isFiltered) {
        const allMatch = allTargets.find(
          (target) => target.targetId === selectedTaskId,
        );
        if (allMatch) {
          return allMatch;
        }
      }
    }
    return filteredTargets[0] ?? (isFiltered ? null : (allTargets[0] ?? null));
  }, [commands, filteredCommands, hasLogsOnly, selectedTaskId, sourceFilter]);

  const selectedCommand = activeSelection?.command ?? null;
  const selectedTask = activeSelection?.task ?? null;
  const effectiveTaskId =
    selectedTask?.taskId ??
    selectedCommand?.id ??
    (hasLogsOnly || sourceFilter !== "all" ? null : selectedTaskId);
  const selectedLogPath = selectedTask?.logPaths?.[0];

  const isAllWorkspacesMode = isGlobalSurface && workspaceScope === "all";
  const isUnbound =
    !isAllWorkspacesMode &&
    (workspaceScope === "unbound" || (hasHydrated && !activeProjectDir));
  const snapshotProjectArg = isAllWorkspacesMode
    ? ALL_WORKSPACES_SCOPE
    : (activeProjectDir ?? undefined);

  const isViewingSavedLog = selectedSavedLogPath.trim().length > 0;
  currentTaskLogPathRef.current = !isViewingSavedLog
    ? selectedLogPath
    : undefined;
  isViewingSavedLogRef.current = isViewingSavedLog;

  const activeSavedLogEntry = isViewingSavedLog
    ? savedLogs.find((entry) => entry.path === selectedSavedLogPath)
    : undefined;
  const effectiveTaskProjectDir =
    selectedCommand?.projectDir ?? activeProjectDir;
  const effectivePanel2ProjectDir =
    (isViewingSavedLog
      ? activeSavedLogEntry?.projectDir
      : selectedCommand?.projectDir) ?? activeProjectDir;

  const activeLogPath = isViewingSavedLog
    ? selectedSavedLogPath
    : selectedLogPath;
  const activeLogLines = isViewingSavedLog
    ? (savedLogContents[selectedSavedLogPath] ?? [])
    : effectiveTaskId
      ? (taskLogs[effectiveTaskId]?.lines ?? [])
      : [];
  const activeLogText = activeLogLines.join("\n");
  const hasActiveLog = Boolean(activeLogPath || activeLogLines.length > 0);
  const attachedLogPaths = useMemo(
    () => collectCommandLogPaths(selectedTask, selectedCommand),
    [selectedTask, selectedCommand],
  );
  const formattedRequest = useMemo(
    () => formatDetailPayload(selectedCommand?.mcpRequest),
    [selectedCommand?.mcpRequest],
  );
  const formattedResponse = useMemo(
    () => formatDetailPayload(selectedCommand?.mcpResponse),
    [selectedCommand?.mcpResponse],
  );
  const detailMetaItems = useMemo(() => {
    if (!selectedCommand) {
      return [];
    }
    const candidates: Array<{ label: string; value?: string; mono?: boolean }> =
      [
        { label: "Command", value: selectedCommand.commandDesc },
        ...(isAllWorkspacesMode
          ? [
              {
                label: "Workspace",
                value:
                  selectedCommand.projectName ?? selectedCommand.projectDir,
                mono: true,
              },
            ]
          : []),
        { label: "Tool", value: selectedCommand.mcpToolName, mono: true },
        { label: "Source", value: selectedCommand.source },
        {
          label: "Started",
          value: formatDetailTimestamp(selectedCommand.timestamp),
        },
        {
          label: "CLI Command",
          value: formatCliCommand(selectedTask?.commandDesc),
          mono: true,
        },
        { label: "Port", value: selectedTask?.port, mono: true },
        {
          label: "PID",
          value:
            selectedTask?.pid !== undefined
              ? String(selectedTask.pid)
              : undefined,
          mono: true,
        },
        {
          label: "Exit Code",
          value:
            selectedTask?.exitCode !== undefined
              ? String(selectedTask.exitCode)
              : undefined,
          mono: true,
        },
        {
          label: "Command ID",
          value:
            selectedTask && selectedCommand.id !== selectedTask.taskId
              ? selectedCommand.id
              : undefined,
          mono: true,
        },
      ];
    return candidates.filter(
      (item): item is { label: string; value: string; mono?: boolean } =>
        typeof item.value === "string" && item.value.trim().length > 0,
    );
  }, [isAllWorkspacesMode, selectedCommand, selectedTask]);

  // Automatically load saved and live task log tails inline (deduped across renders/polls).
  useEffect(() => {
    if (!app || !isConnected) {
      return;
    }

    if (isViewingSavedLog) {
      if (savedLogContents[selectedSavedLogPath] !== undefined) {
        return;
      }
      const savedLogProjectDir =
        activeSavedLogEntry?.projectDir ?? activeProjectDir;
      const tailKey = `saved:${savedLogProjectDir ?? ""}:${selectedSavedLogPath}`;
      if (
        inFlightTailKeysRef.current.has(tailKey) ||
        loadedTailKeysRef.current.has(tailKey)
      ) {
        return;
      }
      inFlightTailKeysRef.current.add(tailKey);
      const args: Record<string, unknown> = { logPath: selectedSavedLogPath };
      if (savedLogProjectDir) {
        args.projectDir = savedLogProjectDir;
      }
      void queue
        .enqueueInteractive(() =>
          app.callServerTool({
            name: "pio_app_read_log_tail",
            arguments: args,
          }),
        )
        .then((res) => {
          loadedTailKeysRef.current.add(tailKey);
          if (!isMountedRef.current || res.isError) {
            return;
          }
          const parsed = parseLogTailResult(res.structuredContent);
          if (!parsed) {
            return;
          }
          const lines = splitLogLines(parsed.text);
          setSavedLogContents((prev) => ({
            ...prev,
            [selectedSavedLogPath]: lines.slice(-MAX_BUFFERED_LOG_LINES),
          }));
        })
        .catch(() => {
          loadedTailKeysRef.current.add(tailKey);
        })
        .finally(() => {
          inFlightTailKeysRef.current.delete(tailKey);
        });
      return;
    }

    if (!effectiveTaskId || !selectedLogPath) {
      return;
    }
    const forceReload = forceReloadTailTaskIdsRef.current.has(effectiveTaskId);
    if (!forceReload && (taskLogs[effectiveTaskId]?.lines.length ?? 0) > 0) {
      return;
    }
    const tailKey = `task:${effectiveTaskProjectDir ?? ""}:${effectiveTaskId}:${selectedLogPath}`;
    if (
      inFlightTailKeysRef.current.has(tailKey) ||
      (!forceReload && loadedTailKeysRef.current.has(tailKey))
    ) {
      return;
    }
    if (forceReload) {
      forceReloadTailTaskIdsRef.current.delete(effectiveTaskId);
    }
    inFlightTailKeysRef.current.add(tailKey);
    const args: Record<string, unknown> = {
      logPath: selectedLogPath,
    };
    if (selectedTask?.taskId) args.taskId = selectedTask.taskId;
    if (selectedCommand?.id) args.commandId = selectedCommand.id;
    if (effectiveTaskProjectDir) args.projectDir = effectiveTaskProjectDir;

    const shouldReplaceExisting = forceReload;
    void queue
      .enqueueInteractive(() =>
        app.callServerTool({
          name: "pio_app_read_log_tail",
          arguments: args,
        }),
      )
      .then((res) => {
        loadedTailKeysRef.current.add(tailKey);
        if (!isMountedRef.current || res.isError) {
          return;
        }
        const parsed = parseLogTailResult(res.structuredContent);
        if (!parsed) {
          return;
        }
        const loadedLines = splitLogLines(parsed.text);
        setTaskLogs((prev) => {
          const existing = prev[effectiveTaskId];
          if (!shouldReplaceExisting && existing && existing.lines.length > 0) {
            return prev;
          }
          return {
            ...prev,
            [effectiveTaskId]: {
              lines: loadedLines.slice(-MAX_BUFFERED_LOG_LINES),
              cursor: existing?.cursor ?? 0,
            },
          };
        });
      })
      .catch(() => {
        loadedTailKeysRef.current.add(tailKey);
      })
      .finally(() => {
        inFlightTailKeysRef.current.delete(tailKey);
      });
  }, [
    activeProjectDir,
    activeSavedLogEntry?.projectDir,
    app,
    effectiveTaskId,
    effectiveTaskProjectDir,
    isConnected,
    isViewingSavedLog,
    liveTailRefreshTick,
    queue,
    savedLogContents,
    selectedCommand?.id,
    selectedLogPath,
    selectedSavedLogPath,
    selectedTask?.taskId,
    taskLogs,
  ]);

  const persistPrefsAndRefresh = useCallback(
    async (
      patch: {
        activeWorkspace?: string;
        autoTrack?: boolean;
        hasLogsOnly?: boolean;
        sourceFilter?: CockpitSourceFilter;
        selectedEnvs?: Record<string, string>;
        defaultBootCaptureSeconds?: number;
      },
      targetProjectDir: string | null,
    ) => {
      if (!app) {
        return;
      }
      const effectivePatch =
        surfaceModeRef.current === "aux_pane"
          ? {
              ...(patch.hasLogsOnly !== undefined
                ? { hasLogsOnly: patch.hasLogsOnly }
                : {}),
              ...(patch.sourceFilter !== undefined
                ? { sourceFilter: patch.sourceFilter }
                : {}),
              ...(patch.selectedEnvs !== undefined
                ? { selectedEnvs: patch.selectedEnvs }
                : {}),
            }
          : patch;
      if (Object.keys(effectivePatch).length === 0) {
        return;
      }

      setIsSavingPrefs(true);
      setActionError(null);
      try {
        const saveRes = await queue.enqueueInteractive(() =>
          app.callServerTool({
            name: "pio_app_save_prefs",
            arguments: effectivePatch,
          }),
        );
        if (!isMountedRef.current) {
          return;
        }
        if (saveRes.isError) {
          setActionError(
            extractToolErrorMessage(saveRes, "Failed to save UI preferences."),
          );
          return;
        }

        const parsed = parseSavePrefsResult(saveRes.structuredContent);
        if (parsed) {
          prefsRef.current = parsed.prefs;
          setPrefs(parsed.prefs);
        } else {
          const merged: CockpitPrefs = {
            ...prefsRef.current,
            ...effectivePatch,
            ...(effectivePatch.selectedEnvs
              ? {
                  selectedEnvs: {
                    ...(prefsRef.current.selectedEnvs ?? {}),
                    ...effectivePatch.selectedEnvs,
                  },
                }
              : {}),
          };
          prefsRef.current = merged;
          setPrefs(merged);
        }

        if (effectivePatch.activeWorkspace !== undefined) {
          const isAllScope =
            effectivePatch.activeWorkspace === ALL_WORKSPACES_SCOPE;
          const nextDir = isAllScope ? null : effectivePatch.activeWorkspace;
          const nextScope: CockpitWorkspaceScope = isAllScope
            ? "all"
            : "workspace";
          workspaceScopeRef.current = nextScope;
          setWorkspaceScope(nextScope);
          activeProjectDirRef.current = nextDir;
          setActiveProjectDir(nextDir);
          setSelectedEnv("");
          setDrawerWorkspace("");
          selectedTaskIdRef.current = null;
          setSelectedTaskId(null);
          setSelectedSavedLogPath("");
          setSavedLogContents({});
          loadedTailKeysRef.current.clear();
          forceReloadTailTaskIdsRef.current.clear();
          setDrawer(INITIAL_DRAWER_STATE);
          setLogOpenNotice(null);
        }

        await fetchSnapshot(
          targetProjectDir ? { projectDir: targetProjectDir } : {},
          { forceApply: effectivePatch.activeWorkspace !== undefined },
        );
      } catch (err) {
        if (!isMountedRef.current) {
          return;
        }
        setActionError(
          err instanceof Error ? err.message : "Failed to save UI preferences.",
        );
      } finally {
        if (isMountedRef.current) {
          setIsSavingPrefs(false);
        }
      }
    },
    [app, fetchSnapshot, queue],
  );

  const handleWorkspaceChange = (event: ChangeEvent<HTMLSelectElement>) => {
    if (!isGlobalSurface) {
      return;
    }
    const nextWorkspace = event.target.value;
    if (!nextWorkspace) {
      return;
    }
    setSelectedEnv("");
    setDrawerWorkspace("");
    void persistPrefsAndRefresh(
      { activeWorkspace: nextWorkspace },
      nextWorkspace,
    );
  };

  const handleAutoTrackToggle = (event: ChangeEvent<HTMLInputElement>) => {
    if (!isGlobalSurface) {
      return;
    }
    const nextAutoTrack = event.target.checked;
    setPrefs((prev) => ({ ...prev, autoTrack: nextAutoTrack }));
    void persistPrefsAndRefresh(
      { autoTrack: nextAutoTrack },
      snapshotProjectArg ?? null,
    );
  };

  const handleBootCaptureDefaultChange = (
    event: ChangeEvent<HTMLSelectElement>,
  ) => {
    if (!isGlobalSurface) {
      return;
    }
    const nextSeconds = Number(event.target.value);
    if (
      !Number.isFinite(nextSeconds) ||
      nextSeconds < 0 ||
      nextSeconds > MAX_BOOT_CAPTURE_SECONDS
    ) {
      return;
    }
    prefsRef.current = {
      ...prefsRef.current,
      defaultBootCaptureSeconds: nextSeconds,
    };
    setPrefs((prev) => ({ ...prev, defaultBootCaptureSeconds: nextSeconds }));
    void persistPrefsAndRefresh(
      { defaultBootCaptureSeconds: nextSeconds },
      snapshotProjectArg ?? null,
    );
  };

  const handleHasLogsOnlyToggle = (event: ChangeEvent<HTMLInputElement>) => {
    const nextHasLogsOnly = event.target.checked;
    setPrefs((prev) => ({ ...prev, hasLogsOnly: nextHasLogsOnly }));
    void persistPrefsAndRefresh(
      { hasLogsOnly: nextHasLogsOnly },
      snapshotProjectArg ?? null,
    );
  };

  const handleSourceFilterChange = (event: ChangeEvent<HTMLSelectElement>) => {
    const nextFilter = normalizeSourceFilter(event.target.value);
    setPrefs((prev) => ({ ...prev, sourceFilter: nextFilter }));
    void persistPrefsAndRefresh(
      { sourceFilter: nextFilter },
      snapshotProjectArg ?? null,
    );
  };

  const handleRefresh = () => {
    void fetchSnapshot(
      snapshotProjectArg ? { projectDir: snapshotProjectArg } : {},
      { forceApply: true },
    );
  };

  const handleSelectTask = (taskTargetId: string) => {
    selectedTaskIdRef.current = taskTargetId;
    setSelectedTaskId(taskTargetId);
    setSelectedSavedLogPath("");
    setLogOpenNotice(null);
    pollerRef.current?.notifyActivity();
  };

  useEffect(() => {
    return () => {
      if (copyResetTimerRef.current !== null) {
        window.clearTimeout(copyResetTimerRef.current);
        copyResetTimerRef.current = null;
      }
    };
  }, []);

  const handleCopyTaskId = useCallback(async (taskId: string) => {
    let copied = false;
    if (
      typeof navigator !== "undefined" &&
      navigator.clipboard &&
      typeof navigator.clipboard.writeText === "function"
    ) {
      try {
        await navigator.clipboard.writeText(taskId);
        copied = true;
      } catch {
        copied = false;
      }
    }

    if (
      !copied &&
      typeof document !== "undefined" &&
      document.body &&
      typeof document.execCommand === "function"
    ) {
      const previousFocus =
        document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null;
      const textarea = document.createElement("textarea");
      textarea.value = taskId;
      textarea.readOnly = true;
      textarea.style.position = "fixed";
      textarea.style.opacity = "0";
      textarea.style.left = "-9999px";
      document.body.appendChild(textarea);
      try {
        textarea.select();
        copied = Boolean(document.execCommand("copy"));
      } catch {
        copied = false;
      } finally {
        textarea.remove();
        if (previousFocus && typeof previousFocus.focus === "function") {
          previousFocus.focus({ preventScroll: true });
        }
      }
    }

    if (!copied) {
      return;
    }

    if (copyResetTimerRef.current !== null) {
      window.clearTimeout(copyResetTimerRef.current);
      copyResetTimerRef.current = null;
    }

    if (isMountedRef.current) {
      setCopiedTaskId(taskId);
    }
    copyResetTimerRef.current = window.setTimeout(() => {
      copyResetTimerRef.current = null;
      if (isMountedRef.current) {
        setCopiedTaskId(null);
      }
    }, 1800);
  }, []);

  const readTailIntoDrawer = useCallback(
    async (params: {
      taskId?: string;
      commandId?: string;
      projectDir?: string;
      logPath?: string;
    }) => {
      if (!app) {
        return;
      }
      setDrawer({
        open: true,
        loading: true,
        taskId: params.taskId,
        commandId: params.commandId,
        projectDir: params.projectDir,
        requestedLogPath: params.logPath,
        logPath: params.logPath ?? null,
        text: "",
        bytesReturned: 0,
        truncated: false,
        error: null,
      });

      const args: Record<string, unknown> = {};
      if (params.taskId) args.taskId = params.taskId;
      if (params.commandId) args.commandId = params.commandId;
      if (params.projectDir) args.projectDir = params.projectDir;
      if (params.logPath) args.logPath = params.logPath;

      try {
        const res = await queue.enqueueInteractive(() =>
          app.callServerTool({
            name: "pio_app_read_log_tail",
            arguments: args,
          }),
        );
        if (!isMountedRef.current) {
          return;
        }
        if (res.isError) {
          setDrawer((prev) => ({
            ...prev,
            loading: false,
            error: extractToolErrorMessage(
              res,
              "Unable to read log tail from server.",
            ),
          }));
          return;
        }
        const parsed = parseLogTailResult(res.structuredContent);
        if (!parsed) {
          setDrawer((prev) => ({
            ...prev,
            loading: false,
            error: "Unexpected log tail payload from server.",
          }));
          return;
        }
        setDrawer((prev) => ({
          ...prev,
          open: true,
          loading: false,
          logPath: parsed.logPath,
          text: parsed.text,
          bytesReturned: parsed.bytesReturned,
          truncated: parsed.truncated,
          error: null,
        }));
      } catch (err) {
        if (!isMountedRef.current) {
          return;
        }
        setDrawer((prev) => ({
          ...prev,
          loading: false,
          error:
            err instanceof Error
              ? err.message
              : "Unable to read log tail from server.",
        }));
      }
    },
    [app, queue],
  );

  const openLogWithFallback = async (targetLogPath?: string) => {
    if (!app) {
      return;
    }
    setIsOpeningLog(true);
    setLogOpenNotice(null);
    setActionError(null);
    try {
      if (targetLogPath) {
        const opened = await openWorkspaceFile(app, targetLogPath);
        if (!isMountedRef.current) {
          return;
        }
        if (opened) {
          setLogOpenNotice("Opened log in side pane.");
          return;
        }
      }

      await readTailIntoDrawer({
        taskId: isViewingSavedLog ? undefined : selectedTask?.taskId,
        commandId: isViewingSavedLog ? undefined : selectedCommand?.id,
        projectDir: effectivePanel2ProjectDir ?? undefined,
        logPath: targetLogPath,
      });
    } finally {
      if (isMountedRef.current) {
        setIsOpeningLog(false);
      }
    }
  };

  const handleOpenFullLog = async () => {
    if (!app || !hasActiveLog) {
      return;
    }
    await openLogWithFallback(activeLogPath);
  };

  const handleOpenSpecificLog = async (logPath: string) => {
    if (!app || !logPath) {
      return;
    }
    await openLogWithFallback(logPath);
  };

  const spoolerEntries = Object.entries(spoolers);

  const defaultDrawerWorkspace =
    selectedCommand?.projectDir &&
    workspaceOptions.includes(selectedCommand.projectDir)
      ? selectedCommand.projectDir
      : (selectedCommand?.projectDir ?? workspaces[0] ?? "");
  const drawerEffectiveProjectDir = isAllWorkspacesMode
    ? drawerWorkspace && workspaceOptions.includes(drawerWorkspace)
      ? drawerWorkspace
      : defaultDrawerWorkspace
    : (activeProjectDir ?? "");
  const canLaunchTask =
    isConnected &&
    (Boolean(activeProjectDir) ||
      (isAllWorkspacesMode && workspaces.length > 0));

  const availableEnvs = useMemo(
    () => projectContext?.environments ?? [],
    [projectContext?.environments],
  );
  const envWorkspaceKey = drawerEffectiveProjectDir || activeProjectDir || "";
  const savedWorkspaceEnv = envWorkspaceKey
    ? prefs.selectedEnvs?.[envWorkspaceKey]
    : undefined;
  const effectiveEnv =
    selectedEnv && availableEnvs.includes(selectedEnv)
      ? selectedEnv
      : resolveDefaultEnv(
          availableEnvs,
          savedWorkspaceEnv,
          projectContext?.defaultEnvironment,
        );
  const effectivePort =
    selectedPort && devices.some((d) => d.port === selectedPort)
      ? selectedPort
      : (devices[0]?.port ?? "");

  const handleEnvironmentChange = (event: ChangeEvent<HTMLSelectElement>) => {
    const nextEnv = event.target.value;
    setSelectedEnv(nextEnv);
    if (!envWorkspaceKey || !nextEnv) {
      return;
    }
    setPrefs((prev) => ({
      ...prev,
      selectedEnvs: {
        ...(prev.selectedEnvs ?? {}),
        [envWorkspaceKey]: nextEnv,
      },
    }));
    void persistPrefsAndRefresh(
      { selectedEnvs: { [envWorkspaceKey]: nextEnv } },
      snapshotProjectArg ?? null,
    );
  };

  const selectedTaskStatus = selectedTask?.status ?? selectedCommand?.status;
  const isSelectedTaskRunning =
    Boolean(effectiveTaskId) && selectedTaskStatus === "running";

  const handleAddWorkspaceSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const dir = newWorkspacePath.trim();
    if (!app || !dir) {
      return;
    }
    setIsManagingWorkspace(true);
    setActionError(null);
    try {
      const res = await queue.enqueueInteractive(() =>
        app.callServerTool({
          name: "pio_app_manage_workspaces",
          arguments: { action: "add", dir },
        }),
      );
      if (!isMountedRef.current) {
        return;
      }
      if (res.isError) {
        setActionError(
          extractToolErrorMessage(res, "Failed to add workspace."),
        );
        return;
      }

      const parsed = parseManageWorkspacesResult(res.structuredContent);
      const nextDir = parsed?.activeProjectDir ?? dir;
      if (parsed) {
        workspacesRef.current = parsed.workspaces;
        setWorkspaces(parsed.workspaces);
        if (parsed.prefs) {
          prefsRef.current = parsed.prefs;
          setPrefs(parsed.prefs);
        }
      }
      workspaceScopeRef.current = "workspace";
      setWorkspaceScope("workspace");
      activeProjectDirRef.current = nextDir;
      setActiveProjectDir(nextDir);
      setSelectedEnv("");
      setDrawerWorkspace("");
      selectedTaskIdRef.current = null;
      setSelectedTaskId(null);
      setSelectedSavedLogPath("");
      setSavedLogContents({});
      loadedTailKeysRef.current.clear();
      forceReloadTailTaskIdsRef.current.clear();
      setDrawer(INITIAL_DRAWER_STATE);
      setLogOpenNotice(null);
      setProjectContextDetails(undefined);
      setDepsCheckResult(undefined);
      setInstalledLibsResult(undefined);
      setNewWorkspacePath("");
      setShowAddWorkspace(false);

      await fetchSnapshot(nextDir ? { projectDir: nextDir } : {}, {
        forceApply: true,
      });
      pollerRef.current?.notifyActivity();
    } catch (err) {
      if (!isMountedRef.current) {
        return;
      }
      setActionError(
        err instanceof Error ? err.message : "Failed to add workspace.",
      );
    } finally {
      if (isMountedRef.current) {
        setIsManagingWorkspace(false);
      }
    }
  };

  const handleRemoveWorkspace = async () => {
    if (!app || !activeProjectDir || workspaceScope === "all") {
      return;
    }
    setIsManagingWorkspace(true);
    setActionError(null);
    try {
      const res = await queue.enqueueInteractive(() =>
        app.callServerTool({
          name: "pio_app_manage_workspaces",
          arguments: { action: "remove", dir: activeProjectDir },
        }),
      );
      if (!isMountedRef.current) {
        return;
      }
      if (res.isError) {
        setActionError(
          extractToolErrorMessage(res, "Failed to remove workspace."),
        );
        return;
      }

      const parsed = parseManageWorkspacesResult(res.structuredContent);
      const nextDir = parsed ? parsed.activeProjectDir : null;
      if (parsed) {
        workspacesRef.current = parsed.workspaces;
        setWorkspaces(parsed.workspaces);
        if (parsed.prefs) {
          prefsRef.current = parsed.prefs;
          setPrefs(parsed.prefs);
        }
      }
      const nextScope: CockpitWorkspaceScope = nextDir
        ? "workspace"
        : isGlobalSurface && (parsed?.workspaces.length ?? 0) > 0
          ? "all"
          : "unbound";
      workspaceScopeRef.current = nextScope;
      setWorkspaceScope(nextScope);
      activeProjectDirRef.current = nextDir;
      setActiveProjectDir(nextDir);
      setSelectedEnv("");
      setDrawerWorkspace("");
      selectedTaskIdRef.current = null;
      setSelectedTaskId(null);
      setSelectedSavedLogPath("");
      setSavedLogContents({});
      loadedTailKeysRef.current.clear();
      forceReloadTailTaskIdsRef.current.clear();
      setDrawer(INITIAL_DRAWER_STATE);
      setLogOpenNotice(null);
      setProjectContextDetails(undefined);
      setDepsCheckResult(undefined);
      setInstalledLibsResult(undefined);

      await fetchSnapshot(
        nextDir
          ? { projectDir: nextDir }
          : nextScope === "all"
            ? { projectDir: ALL_WORKSPACES_SCOPE }
            : {},
        { forceApply: true },
      );
      pollerRef.current?.notifyActivity();
    } catch (err) {
      if (!isMountedRef.current) {
        return;
      }
      setActionError(
        err instanceof Error ? err.message : "Failed to remove workspace.",
      );
    } finally {
      if (isMountedRef.current) {
        setIsManagingWorkspace(false);
      }
    }
  };

  const runLauncherCommand = async (actionConfig: LauncherActionConfig) => {
    const targetProjectDir = drawerEffectiveProjectDir;
    if (!app || !targetProjectDir) {
      return;
    }
    const { tool: toolName, label } = actionConfig;
    setRunningLauncherAction(label);
    setLauncherNotice(null);
    setActionError(null);
    let hadError = false;
    const args: Record<string, unknown> = {
      projectDir: targetProjectDir,
      ...(effectiveEnv ? { environment: effectiveEnv } : {}),
    };
    if (
      (toolName === "pio_flash" ||
        (toolName === "pio_test" && !launcherCompileOnly)) &&
      effectivePort
    ) {
      args.port = effectivePort;
    }
    if (
      (toolName === "pio_build" ||
        toolName === "pio_flash" ||
        toolName === "pio_test") &&
      launcherVerbose
    ) {
      args.verbose = true;
    }
    if (toolName === "pio_test" && launcherCompileOnly) {
      args.compileOnly = true;
    }
    if (toolName === "pio_clean" && launcherFullClean) {
      args.full = true;
    }

    try {
      const res = await queue.enqueueInteractive(() =>
        app.callServerTool({
          name: toolName,
          arguments: args,
        }),
      );
      if (!isMountedRef.current) {
        return;
      }
      if (res.isError) {
        hadError = true;
        setActionError(
          extractToolErrorMessage(res, `${label} command failed.`),
        );
      } else {
        setLauncherNotice(`${label} finished.`);
        setShowTaskDrawer(false);
      }
      await fetchSnapshot(
        snapshotProjectArg ? { projectDir: snapshotProjectArg } : {},
        { forceApply: true, preserveActionError: hadError },
      );
      pollerRef.current?.notifyActivity();
    } catch (err) {
      if (!isMountedRef.current) {
        return;
      }
      setActionError(
        err instanceof Error ? err.message : `${label} command failed.`,
      );
    } finally {
      if (isMountedRef.current) {
        setRunningLauncherAction(null);
      }
    }
  };

  const handleCancelRunningTask = async () => {
    if (!app || !effectiveTaskId) {
      return;
    }
    setRunningLauncherAction("Cancel");
    setActionError(null);
    let hadError = false;
    try {
      const res = await queue.enqueueInteractive(() =>
        app.callServerTool({
          name: "pio_task_control",
          arguments: {
            action: "cancel_task",
            taskId: effectiveTaskId,
            ...(effectiveTaskProjectDir
              ? { projectDir: effectiveTaskProjectDir }
              : {}),
          },
        }),
      );
      if (!isMountedRef.current) {
        return;
      }
      if (res.isError) {
        hadError = true;
        setActionError(
          extractToolErrorMessage(res, "Failed to cancel running task."),
        );
      } else {
        setLauncherNotice(`Cancelled ${effectiveTaskId}.`);
      }
      await fetchSnapshot(
        snapshotProjectArg ? { projectDir: snapshotProjectArg } : {},
        { forceApply: true, preserveActionError: hadError },
      );
      pollerRef.current?.notifyActivity();
    } catch (err) {
      if (!isMountedRef.current) {
        return;
      }
      setActionError(
        err instanceof Error ? err.message : "Failed to cancel running task.",
      );
    } finally {
      if (isMountedRef.current) {
        setRunningLauncherAction(null);
      }
    }
  };

  const handleReleaseLock = async () => {
    if (!app || !lockState.isLocked) {
      return;
    }
    setIsReleasingLock(true);
    setActionError(null);
    let hadError = false;
    try {
      const res = await queue.enqueueInteractive(() =>
        app.callServerTool({
          name: "pio_task_control",
          arguments: {
            action: "release_lock",
            ...(lockState.sessionId ? { sessionId: lockState.sessionId } : {}),
            ...(activeProjectDir ? { projectDir: activeProjectDir } : {}),
          },
        }),
      );
      if (!isMountedRef.current) {
        return;
      }
      if (res.isError) {
        hadError = true;
        setActionError(
          extractToolErrorMessage(res, "Failed to release hardware lock."),
        );
      }
      await fetchSnapshot(
        snapshotProjectArg ? { projectDir: snapshotProjectArg } : {},
        { forceApply: true, preserveActionError: hadError },
      );
      pollerRef.current?.notifyActivity();
    } catch (err) {
      if (!isMountedRef.current) {
        return;
      }
      setActionError(
        err instanceof Error ? err.message : "Failed to release hardware lock.",
      );
    } finally {
      if (isMountedRef.current) {
        setIsReleasingLock(false);
      }
    }
  };

  const handleStartSerial = async (port: string) => {
    if (!app || !activeProjectDir) {
      return;
    }
    setSerialBusyKey(port);
    setActionError(null);
    try {
      const res = await queue.enqueueInteractive(() =>
        app.callServerTool({
          name: "pio_serial_monitor",
          arguments: {
            action: "start",
            projectDir: activeProjectDir,
            port,
          },
        }),
      );
      if (!isMountedRef.current) {
        return;
      }
      if (res.isError) {
        setActionError(
          extractToolErrorMessage(
            res,
            `Failed to start serial monitor on ${port}.`,
          ),
        );
        return;
      }
      const started = parseSerialActionSession(res.structuredContent);
      if (started) {
        setSerialSessions((prev) => [
          started,
          ...prev.filter((item) => item.sessionId !== started.sessionId),
        ]);
      }
      await fetchSerialStatus(activeProjectDir, { interactive: true });
      await fetchSnapshot({ projectDir: activeProjectDir }, { forceApply: true });
      pollerRef.current?.notifyActivity();
    } catch (err) {
      if (!isMountedRef.current) {
        return;
      }
      setActionError(
        err instanceof Error
          ? err.message
          : `Failed to start serial monitor on ${port}.`,
      );
    } finally {
      if (isMountedRef.current) {
        setSerialBusyKey(null);
      }
    }
  };

  const handleStopSerial = async (sessionId: string) => {
    if (!app || !sessionId) {
      return;
    }
    setSerialBusyKey(sessionId);
    setActionError(null);
    try {
      const res = await queue.enqueueInteractive(() =>
        app.callServerTool({
          name: "pio_serial_monitor",
          arguments: {
            action: "stop",
            sessionId,
          },
        }),
      );
      if (!isMountedRef.current) {
        return;
      }
      if (res.isError) {
        setActionError(
          extractToolErrorMessage(
            res,
            `Failed to stop serial session ${sessionId}.`,
          ),
        );
        return;
      }
      const stopped = parseSerialActionSession(res.structuredContent);
      if (stopped) {
        setSerialSessions((prev) =>
          prev.map((item) =>
            item.sessionId === stopped.sessionId ? stopped : item,
          ),
        );
      }
      await fetchSerialStatus(activeProjectDir, { interactive: true });
      await fetchSnapshot(
        activeProjectDir ? { projectDir: activeProjectDir } : {},
        { forceApply: true },
      );
      pollerRef.current?.notifyActivity();
    } catch (err) {
      if (!isMountedRef.current) {
        return;
      }
      setActionError(
        err instanceof Error
          ? err.message
          : `Failed to stop serial session ${sessionId}.`,
      );
    } finally {
      if (isMountedRef.current) {
        setSerialBusyKey(null);
      }
    }
  };

  const handleInspectSpoolLog = async (
    spoolLogPath: string,
    projectDir?: string,
  ) => {
    if (!app || !spoolLogPath) {
      return;
    }
    setIsOpeningLog(true);
    setLogOpenNotice(null);
    setActionError(null);
    try {
      const opened = await openWorkspaceFile(app, spoolLogPath);
      if (!isMountedRef.current) {
        return;
      }
      if (opened) {
        setLogOpenNotice("Opened spool log in side pane.");
        return;
      }
      await readTailIntoDrawer({
        logPath: spoolLogPath,
        projectDir: projectDir ?? effectivePanel2ProjectDir ?? undefined,
      });
    } finally {
      if (isMountedRef.current) {
        setIsOpeningLog(false);
      }
    }
  };

  const handleRefreshConfig = async () => {
    if (!app || !activeProjectDir) {
      return;
    }
    setConfigBusyAction("config");
    setActionError(null);
    try {
      const res = await queue.enqueueInteractive(() =>
        app.callServerTool({
          name: "pio_project_context",
          arguments: {
            projectDir: activeProjectDir,
            includeConfig: true,
            validate: true,
          },
        }),
      );
      if (!isMountedRef.current) {
        return;
      }
      if (res.isError) {
        setActionError(
          extractToolErrorMessage(res, "Failed to refresh project config."),
        );
        return;
      }
      const parsed = parseProjectContextResult(res.structuredContent);
      if (parsed) {
        setProjectContextDetails(parsed);
        if (parsed.context) {
          projectContextRef.current = parsed.context;
          setProjectContext(parsed.context);
        }
      }
    } catch (err) {
      if (!isMountedRef.current) {
        return;
      }
      setActionError(
        err instanceof Error ? err.message : "Failed to refresh project config.",
      );
    } finally {
      if (isMountedRef.current) {
        setConfigBusyAction(null);
      }
    }
  };

  const handleCheckDeps = async () => {
    if (!app || !activeProjectDir) {
      return;
    }
    setConfigBusyAction("deps");
    setActionError(null);
    try {
      const res = await queue.enqueueInteractive(() =>
        app.callServerTool({
          name: "pio_libraries",
          arguments: {
            mode: "deps_check",
            projectDir: activeProjectDir,
          },
        }),
      );
      if (!isMountedRef.current) {
        return;
      }
      if (res.isError) {
        setActionError(
          extractToolErrorMessage(res, "Failed to check dependencies."),
        );
        return;
      }
      const parsed = parseDepsCheckResult(res.structuredContent);
      if (parsed) {
        setDepsCheckResult(parsed);
      }
    } catch (err) {
      if (!isMountedRef.current) {
        return;
      }
      setActionError(
        err instanceof Error ? err.message : "Failed to check dependencies.",
      );
    } finally {
      if (isMountedRef.current) {
        setConfigBusyAction(null);
      }
    }
  };

  const handleListInstalledLibs = async () => {
    if (!app || !activeProjectDir) {
      return;
    }
    setConfigBusyAction("libs");
    setActionError(null);
    try {
      const res = await queue.enqueueInteractive(() =>
        app.callServerTool({
          name: "pio_libraries",
          arguments: {
            mode: "installed",
            projectDir: activeProjectDir,
          },
        }),
      );
      if (!isMountedRef.current) {
        return;
      }
      if (res.isError) {
        setActionError(
          extractToolErrorMessage(res, "Failed to list installed libraries."),
        );
        return;
      }
      const parsed = parseInstalledLibsResult(res.structuredContent);
      if (parsed) {
        setInstalledLibsResult(parsed);
      }
    } catch (err) {
      if (!isMountedRef.current) {
        return;
      }
      setActionError(
        err instanceof Error
          ? err.message
          : "Failed to list installed libraries.",
      );
    } finally {
      if (isMountedRef.current) {
        setConfigBusyAction(null);
      }
    }
  };

  return (
    <main
      className="agy-cockpit"
      data-surface={isGlobalSurface ? "global" : "aux_pane"}
      data-active-tab={activeTab}
    >
      <header className="agy-card agy-cockpit-topbar">
        <div className="agy-cockpit-title-row">
          <div className="agy-cockpit-brand">
            <h1 className="agy-title">PIO Workbench</h1>
            <span
              className={`agy-badge ${
                hostError
                  ? "agy-badge--danger"
                  : isConnected
                    ? "agy-badge--success"
                    : "agy-badge--info"
              }`}
            >
              {hostError
                ? "Connection Error"
                : isConnected
                  ? "Connected"
                  : "Connecting"}
            </span>
            <span className="agy-badge">
              {isGlobalSurface ? "Global" : "Side Pane"}
            </span>
            <span className="agy-badge agy-mono">rev {revision}</span>
          </div>

          <button
            type="button"
            className="agy-btn"
            onClick={handleRefresh}
            disabled={!isConnected || isRefreshing || isHydrating}
          >
            {isRefreshing || isHydrating ? "Refreshing..." : "Refresh"}
          </button>
        </div>

        {isGlobalSurface ? (
          <div className="agy-cockpit-controls">
            <label className="agy-field">
              <span className="agy-field-label">Workspace</span>
              <select
                aria-label="Active workspace"
                className="agy-select agy-cockpit-ws-select"
                value={
                  workspaceScope === "all"
                    ? ALL_WORKSPACES_SCOPE
                    : (activeProjectDir ?? "")
                }
                onChange={handleWorkspaceChange}
                disabled={
                  !isConnected ||
                  isSavingPrefs ||
                  isManagingWorkspace ||
                  workspaceOptions.length === 0
                }
              >
                <option value={ALL_WORKSPACES_SCOPE}>All Workspaces</option>
                {workspaceOptions.map((dir) => (
                  <option key={dir} value={dir}>
                    {formatWorkspaceLabel(dir)}
                  </option>
                ))}
              </select>
            </label>

            <button
              type="button"
              className="agy-btn agy-btn--xs"
              onClick={() => setShowAddWorkspace((prev) => !prev)}
              disabled={!isConnected || isManagingWorkspace}
            >
              + Add Workspace
            </button>

            <button
              type="button"
              className="agy-btn agy-btn--xs"
              onClick={() => void handleRemoveWorkspace()}
              disabled={
                !isConnected ||
                workspaceScope === "all" ||
                !activeProjectDir ||
                isManagingWorkspace ||
                isSavingPrefs
              }
            >
              Remove
            </button>
          </div>
        ) : null}

        {isGlobalSurface && showAddWorkspace && (
          <form
            className="agy-cockpit-ws-add-form"
            aria-label="Add workspace form"
            onSubmit={(event) => void handleAddWorkspaceSubmit(event)}
          >
            <input
              type="text"
              aria-label="Workspace path"
              className="agy-input agy-cockpit-ws-input"
              placeholder="/path/to/platformio-project"
              value={newWorkspacePath}
              onChange={(event) => setNewWorkspacePath(event.target.value)}
              disabled={isManagingWorkspace}
            />
            <button
              type="submit"
              className="agy-btn agy-btn--xs"
              disabled={
                !isConnected ||
                isManagingWorkspace ||
                newWorkspacePath.trim().length === 0
              }
            >
              {isManagingWorkspace ? "Adding..." : "Submit"}
            </button>
            <button
              type="button"
              className="agy-btn agy-btn--xs"
              aria-label="Dismiss add workspace"
              disabled={isManagingWorkspace}
              onClick={() => {
                setShowAddWorkspace(false);
                setNewWorkspacePath("");
              }}
            >
              Dismiss
            </button>
          </form>
        )}

        {(isAllWorkspacesMode || activeProjectDir || projectContext) && (
          <div className="agy-cockpit-context-bar">
            {isAllWorkspacesMode ? (
              <span className="agy-badge agy-badge--info">
                All Workspaces · {workspaces.length}{" "}
                {workspaces.length === 1 ? "workspace" : "workspaces"}
              </span>
            ) : (
              <>
                {activeProjectDir ? (
                  <span
                    className="agy-mono agy-cockpit-path"
                    title={activeProjectDir}
                  >
                    {activeProjectDir}
                  </span>
                ) : null}
                {projectContext?.defaultEnvironment ? (
                  <span className="agy-badge agy-badge--info">
                    Default: {projectContext.defaultEnvironment}
                  </span>
                ) : null}
                {projectContext?.environments &&
                projectContext.environments.length > 0 ? (
                  <span className="agy-badge">
                    Envs: {projectContext.environments.join(", ")}
                  </span>
                ) : null}
                {projectContext?.board ? (
                  <span className="agy-badge">
                    Board: {projectContext.board}
                  </span>
                ) : null}
                {projectContext?.sourceFiles ? (
                  <span className="agy-badge">
                    Sources: {projectContext.sourceFiles.length}
                  </span>
                ) : null}
                {projectContext?.cacheReady ? (
                  <span className="agy-badge agy-badge--success">
                    Cache ready
                  </span>
                ) : null}
                {projectContext && !projectContext.hasPlatformioIni ? (
                  <span className="agy-badge agy-badge--warning">
                    Missing platformio.ini
                  </span>
                ) : null}
              </>
            )}
            <button
              type="button"
              className={`agy-btn agy-btn--xs agy-config-pill ${
                activeTab === "config" ? "agy-btn--active" : ""
              }`}
              onClick={() =>
                setActiveTab((prev) => (prev === "config" ? "tasks" : "config"))
              }
            >
              {activeTab === "config" ? "Hide Config" : "Config"}
            </button>
          </div>
        )}
      </header>

      {(hostError || actionError || toolCancelledReason) && (
        <div
          role="alert"
          className="agy-card agy-cockpit-alert"
        >
          <span className="agy-badge agy-badge--danger">
            {hostError ? "Host Error" : toolCancelledReason ? "Cancelled" : "Error"}
          </span>
          <span className="agy-cockpit-alert-text">
            {hostError?.message ?? actionError ?? toolCancelledReason}
          </span>
          {actionError ? (
            <button
              type="button"
              className="agy-btn agy-btn--xs"
              onClick={() => setActionError(null)}
            >
              Dismiss
            </button>
          ) : null}
        </div>
      )}

      <nav className="agy-cockpit-tabs" role="tablist" aria-label="Cockpit views">
        {(
          [
            { id: "tasks", label: `Tasks (${filteredCommands.length})` },
            { id: "devices", label: `Devices (${devices.length})` },
            { id: "config", label: "Config" },
          ] as const
        ).map((tab) => {
          const isSelected = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              id={`cockpit-tab-${tab.id}`}
              type="button"
              role="tab"
              aria-selected={isSelected}
              aria-controls={`cockpit-panel-${tab.id}`}
              className={`agy-tab-btn ${isSelected ? "agy-tab-btn--active" : ""}`}
              onClick={() => setActiveTab(tab.id)}
            >
              {tab.label}
            </button>
          );
        })}
      </nav>

      <div className="agy-cockpit-grid">
        {/* Panel 1: Task Stream */}
        <section
          id="cockpit-panel-tasks"
          role="tabpanel"
          aria-labelledby="cockpit-tab-tasks"
          data-panel="tasks"
          data-active={activeTab === "tasks" ? "true" : "false"}
          className={`agy-card agy-cockpit-panel agy-cockpit-panel--tasks ${
            activeTab === "tasks" ? "agy-cockpit-panel--active" : ""
          }`}
        >
          <div className="agy-panel-header">
            <div className="agy-panel-title-group">
              <h2 className="agy-panel-title">Task Stream</h2>
              <span className="agy-badge">{filteredCommands.length}</span>
              {runningLauncherAction ? (
                <span className="agy-badge agy-badge--info" role="status">
                  Running {runningLauncherAction}...
                </span>
              ) : launcherNotice ? (
                <span className="agy-badge agy-badge--success">
                  {launcherNotice}
                </span>
              ) : null}
            </div>
            <div className="agy-task-stream-actions">
              {isSelectedTaskRunning && effectiveTaskId ? (
                <button
                  type="button"
                  className="agy-btn agy-btn--xs agy-btn--danger"
                  disabled={!isConnected || runningLauncherAction !== null}
                  onClick={() => void handleCancelRunningTask()}
                >
                  {runningLauncherAction === "Cancel"
                    ? "Cancelling..."
                    : "Cancel"}
                </button>
              ) : null}
              <button
                type="button"
                className="agy-btn agy-btn--xs agy-btn--primary"
                aria-expanded={showTaskDrawer}
                aria-controls="cockpit-new-task-drawer"
                disabled={!canLaunchTask}
                onClick={() => setShowTaskDrawer((prev) => !prev)}
              >
                <TaskIcon kind="new-task" />
                <span>New Task</span>
              </button>
            </div>
          </div>

          {showTaskDrawer &&
            (() => {
              const activeActionConfig =
                LAUNCHER_ACTIONS.find((item) => item.id === launcherAction) ??
                LAUNCHER_ACTIONS[0];
              const requiresPort =
                launcherAction === "flash" ||
                (launcherAction === "test" && !launcherCompileOnly);
              const showVerboseOption =
                launcherAction === "build" ||
                launcherAction === "flash" ||
                launcherAction === "test";
              const showCompileOnlyOption = launcherAction === "test";
              const showFullCleanOption = launcherAction === "clean";
              const isSubmitDisabled =
                !isConnected ||
                !drawerEffectiveProjectDir ||
                runningLauncherAction !== null ||
                (launcherAction === "flash" && devices.length === 0);
              const summaryParts = [
                activeActionConfig.label,
                ...(isAllWorkspacesMode && drawerEffectiveProjectDir
                  ? [`Workspace: ${getLogBasename(drawerEffectiveProjectDir)}`]
                  : []),
                `Env: ${effectiveEnv || "Default"}`,
              ];
              if (requiresPort) {
                summaryParts.push(
                  effectivePort ? `Port: ${effectivePort}` : "Port: none",
                );
              }
              if (showVerboseOption && launcherVerbose) {
                summaryParts.push("Verbose");
              }
              if (showCompileOnlyOption && launcherCompileOnly) {
                summaryParts.push("Compile only");
              }
              if (showFullCleanOption && launcherFullClean) {
                summaryParts.push("Full clean");
              }

              return (
                <section
                  id="cockpit-new-task-drawer"
                  role="region"
                  aria-label="New Task Drawer"
                  className={`agy-task-drawer ${
                    activeActionConfig.tone === "warning"
                      ? "agy-task-drawer--warning"
                      : activeActionConfig.tone === "danger"
                        ? "agy-task-drawer--danger"
                        : ""
                  }`.trim()}
                >
                  <div
                    className="agy-task-action-grid"
                    role="radiogroup"
                    aria-label="Task action"
                  >
                    {LAUNCHER_ACTIONS.map((item) => {
                      const isSelected = launcherAction === item.id;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          role="radio"
                          aria-checked={isSelected}
                          disabled={runningLauncherAction !== null}
                          className={`agy-task-action-btn ${
                            isSelected ? "agy-task-action-btn--selected" : ""
                          } ${
                            item.tone === "warning"
                              ? "agy-task-action-btn--warning"
                              : item.tone === "danger"
                                ? "agy-task-action-btn--danger"
                                : ""
                          }`.trim()}
                          onClick={() => setLauncherAction(item.id)}
                        >
                          <TaskIcon
                            kind={item.icon}
                            className={`agy-task-icon--${item.icon}`}
                          />
                          <span>{item.label}</span>
                          {item.badge ? (
                            <span
                              className={`agy-badge ${
                                item.tone === "warning"
                                  ? "agy-badge--warning"
                                  : "agy-badge--danger"
                              }`}
                            >
                              {item.badge}
                            </span>
                          ) : null}
                        </button>
                      );
                    })}
                  </div>

                  <div className="agy-task-drawer-fields">
                    {isAllWorkspacesMode ? (
                      <label className="agy-field agy-field--inline">
                        <span className="agy-field-label">Workspace</span>
                        <select
                          aria-label="Target workspace"
                          className="agy-select"
                          value={drawerEffectiveProjectDir}
                          onChange={(event) => {
                            setDrawerWorkspace(event.target.value);
                            setSelectedEnv("");
                          }}
                          disabled={
                            !isConnected ||
                            runningLauncherAction !== null ||
                            workspaceOptions.length === 0
                          }
                        >
                          {workspaceOptions.length === 0 ? (
                            <option value="">No workspaces registered</option>
                          ) : (
                            workspaceOptions.map((dir) => (
                              <option key={dir} value={dir}>
                                {formatWorkspaceLabel(dir)}
                              </option>
                            ))
                          )}
                        </select>
                      </label>
                    ) : null}

                    <label className="agy-field agy-field--inline">
                      <span className="agy-field-label">Environment</span>
                      <select
                        aria-label="Target environment"
                        className="agy-select"
                        value={effectiveEnv}
                        onChange={handleEnvironmentChange}
                        disabled={
                          !isConnected ||
                          runningLauncherAction !== null ||
                          availableEnvs.length === 0
                        }
                      >
                        {availableEnvs.length === 0 ? (
                          <option value="">Default</option>
                        ) : (
                          availableEnvs.map((envName) => (
                            <option key={envName} value={envName}>
                              {envName}
                            </option>
                          ))
                        )}
                      </select>
                    </label>

                    {requiresPort &&
                      (devices.length > 0 ? (
                        <label className="agy-field agy-field--inline">
                          <span className="agy-field-label">Port</span>
                          <select
                            aria-label="Target port"
                            className="agy-select"
                            value={effectivePort}
                            onChange={(event) =>
                              setSelectedPort(event.target.value)
                            }
                            disabled={
                              !isConnected || runningLauncherAction !== null
                            }
                          >
                            {devices.map((device) => (
                              <option key={device.port} value={device.port}>
                                {device.detectedBoard
                                  ? `${device.port} (${device.detectedBoard})`
                                  : `${device.port} (${device.description})`}
                              </option>
                            ))}
                          </select>
                        </label>
                      ) : (
                        <span
                          className="agy-task-drawer-port-notice"
                          role="status"
                        >
                          {launcherAction === "flash"
                            ? "No serial devices detected. Connect a board before flashing."
                            : "No serial port detected for device test."}
                        </span>
                      ))}
                  </div>

                  {(showVerboseOption ||
                    showCompileOnlyOption ||
                    showFullCleanOption) && (
                    <div className="agy-task-drawer-options">
                      {showVerboseOption && (
                        <label className="agy-checkbox-label">
                          <input
                            type="checkbox"
                            aria-label="Verbose output"
                            checked={launcherVerbose}
                            disabled={runningLauncherAction !== null}
                            onChange={(event) =>
                              setLauncherVerbose(event.target.checked)
                            }
                          />
                          <span>Verbose output</span>
                        </label>
                      )}
                      {showCompileOnlyOption && (
                        <label className="agy-checkbox-label">
                          <input
                            type="checkbox"
                            aria-label="Compile only"
                            checked={launcherCompileOnly}
                            disabled={runningLauncherAction !== null}
                            onChange={(event) =>
                              setLauncherCompileOnly(event.target.checked)
                            }
                          />
                          <span>Compile only (no upload)</span>
                        </label>
                      )}
                      {showFullCleanOption && (
                        <label className="agy-checkbox-label">
                          <input
                            type="checkbox"
                            aria-label="Full clean"
                            checked={launcherFullClean}
                            disabled={runningLauncherAction !== null}
                            onChange={(event) =>
                              setLauncherFullClean(event.target.checked)
                            }
                          />
                          <span>Full clean (remove downloaded deps)</span>
                        </label>
                      )}
                    </div>
                  )}

                  {activeActionConfig.riskCallout ? (
                    <div
                      className={`agy-task-drawer-risk ${
                        activeActionConfig.tone === "warning"
                          ? "agy-task-drawer-risk--warning"
                          : "agy-task-drawer-risk--danger"
                      }`}
                    >
                      {activeActionConfig.riskCallout}
                    </div>
                  ) : null}

                  <div className="agy-task-drawer-footer">
                    <span className="agy-task-drawer-summary agy-mono">
                      {summaryParts.join(" · ")}
                    </span>
                    <div className="agy-drawer-actions">
                      <button
                        type="button"
                        className="agy-btn agy-btn--xs"
                        aria-label="Close new task drawer"
                        onClick={() => setShowTaskDrawer(false)}
                      >
                        Close
                      </button>
                      <button
                        type="button"
                        className={`agy-btn agy-btn--xs ${
                          activeActionConfig.tone === "warning"
                            ? "agy-btn--warning"
                            : activeActionConfig.tone === "danger"
                              ? "agy-btn--danger"
                              : "agy-btn--primary"
                        }`}
                        disabled={isSubmitDisabled}
                        onClick={() =>
                          void runLauncherCommand(activeActionConfig)
                        }
                      >
                        {runningLauncherAction !== null
                          ? `Running ${activeActionConfig.label}...`
                          : activeActionConfig.submitLabel}
                      </button>
                    </div>
                  </div>
                </section>
              );
            })()}

          <div
            className="agy-task-filter-bar"
            role="group"
            aria-label="Task stream filters"
          >
            <span className="agy-filter-bar-label">Filter:</span>
            <label className="agy-field agy-field--inline">
              <span className="agy-field-label">Source</span>
              <select
                aria-label="Source filter"
                className="agy-select"
                value={sourceFilter}
                onChange={handleSourceFilterChange}
                disabled={!isConnected || isSavingPrefs}
              >
                <option value="all">All</option>
                <option value="agent">Agent</option>
                <option value="dashboard">Dashboard</option>
              </select>
            </label>

            <label className="agy-checkbox-label">
              <input
                type="checkbox"
                aria-label="Only show tasks with logs"
                checked={hasLogsOnly}
                onChange={handleHasLogsOnlyToggle}
                disabled={!isConnected || isSavingPrefs}
              />
              <span>Has logs</span>
            </label>

            {isGlobalSurface ? (
              <label className="agy-checkbox-label">
                <input
                  type="checkbox"
                  aria-label="Auto-track active workspace and task"
                  checked={autoTrack}
                  onChange={handleAutoTrackToggle}
                  disabled={!isConnected || isSavingPrefs}
                />
                <span>Auto-track</span>
              </label>
            ) : null}
          </div>

          {isUnbound ? (
            <div className="agy-unbound-state" role="status">
              <p className="agy-unbound-state-title">No activity available</p>
              <p className="agy-unbound-state-note">
                This side pane binds automatically when a PlatformIO tool runs
                in this conversation.
              </p>
            </div>
          ) : filteredCommands.length === 0 ? (
            <p className="agy-empty-note">
              No tasks match the current workspace and source filter.
            </p>
          ) : (
            <ul className="agy-task-list">
              {filteredCommands.map((cmd) => {
                const timestampLabel = formatShortTime(cmd.timestamp);
                const commandIconKind = resolveCommandIconKind(
                  cmd.mcpToolName,
                  cmd.commandDesc,
                  cmd.tasks[0]?.type,
                );
                const workspacePillLabel = isAllWorkspacesMode
                  ? (cmd.projectName ??
                      (cmd.projectDir
                        ? formatWorkspaceLabel(cmd.projectDir)
                        : undefined))
                  : undefined;

                if (cmd.tasks.length <= 1) {
                  const singleTask = cmd.tasks.length === 1 ? cmd.tasks[0] : null;
                  const targetId = singleTask?.taskId ?? cmd.id;
                  const isSelected = effectiveTaskId === targetId;
                  const cardStatus = singleTask?.status ?? cmd.status;
                  const cardTone = getStatusTone(cardStatus);
                  const statusBadgeLabel = formatCompactStatusBadge(
                    cardStatus,
                    singleTask?.exitCode,
                  );
                  const hasLog = singleTask
                    ? taskHasLogSource(singleTask, taskLogs)
                    : commandHasLogSource(cmd, taskLogs);
                  const submeta = buildQuietMetaParts([
                    singleTask?.port,
                    cmd.mcpToolName,
                  ]);

                  return (
                    <li
                      key={cmd.id}
                      className={`agy-command-group agy-command-group--flat ${
                        isSelected ? "agy-command-group--selected" : ""
                      }`}
                      data-task-id={targetId}
                    >
                      <button
                        type="button"
                        className="agy-task-select-btn agy-task-card-main"
                        aria-current={isSelected ? "true" : undefined}
                        data-task-id={targetId}
                        title={`Task ID: ${targetId}`}
                        onClick={() => handleSelectTask(targetId)}
                      >
                        <span className="agy-command-heading">
                          <span
                            className={`agy-status-dot agy-status-dot--${cardTone}`}
                            title={cardStatus}
                            aria-hidden="true"
                          />
                          <TaskIcon
                            kind={commandIconKind}
                            className={`agy-task-icon--${commandIconKind}`}
                          />
                          <span className="agy-command-desc">
                            {cmd.commandDesc}
                          </span>
                        </span>
                        {submeta ? (
                          <span className="agy-command-submeta">{submeta}</span>
                        ) : null}
                      </button>
                      <div className="agy-command-trailing">
                        {workspacePillLabel ? (
                          <span
                            className="agy-workspace-pill"
                            title={cmd.projectDir ?? workspacePillLabel}
                          >
                            {workspacePillLabel}
                          </span>
                        ) : null}
                        {statusBadgeLabel !== null ? (
                          <span
                            className={`agy-badge ${getStatusBadgeClass(cardStatus)}`}
                          >
                            {statusBadgeLabel}
                          </span>
                        ) : null}
                        {cmd.source ? (
                          <SourceGlyph source={cmd.source} />
                        ) : null}
                        {timestampLabel ? (
                          <span className="agy-muted-time">
                            {timestampLabel}
                          </span>
                        ) : null}
                        <CopyTaskIdButton
                          taskId={targetId}
                          copied={copiedTaskId === targetId}
                          onCopy={(id) => void handleCopyTaskId(id)}
                        />
                        {hasLog ? (
                          <button
                            type="button"
                            className="agy-btn agy-btn--xs"
                            aria-label={`Inspect log for ${targetId}`}
                            onClick={() => {
                              handleSelectTask(targetId);
                              revealTaskLogPanel();
                            }}
                          >
                            Log
                          </button>
                        ) : null}
                      </div>
                    </li>
                  );
                }

                const cmdTone = getStatusTone(cmd.status);
                const parentSubmeta = buildQuietMetaParts([cmd.mcpToolName]);
                const parentStatusBadgeLabel = formatCompactStatusBadge(
                  cmd.status,
                );

                return (
                  <li key={cmd.id} className="agy-command-group">
                    <div className="agy-command-meta">
                      <div className="agy-command-header-left">
                        <div className="agy-command-heading">
                          <span
                            className={`agy-status-dot agy-status-dot--${cmdTone}`}
                            title={cmd.status}
                            aria-hidden="true"
                          />
                          <TaskIcon
                            kind={commandIconKind}
                            className={`agy-task-icon--${commandIconKind}`}
                          />
                          <span className="agy-command-desc">
                            {cmd.commandDesc}
                          </span>
                        </div>
                        {parentSubmeta ? (
                          <span className="agy-command-submeta">
                            {parentSubmeta}
                          </span>
                        ) : null}
                      </div>
                      <div className="agy-command-trailing">
                        {workspacePillLabel ? (
                          <span
                            className="agy-workspace-pill"
                            title={cmd.projectDir ?? workspacePillLabel}
                          >
                            {workspacePillLabel}
                          </span>
                        ) : null}
                        {parentStatusBadgeLabel !== null ? (
                          <span
                            className={`agy-badge ${getStatusBadgeClass(cmd.status)}`}
                          >
                            {parentStatusBadgeLabel}
                          </span>
                        ) : null}
                        {cmd.source ? (
                          <SourceGlyph source={cmd.source} />
                        ) : null}
                        {timestampLabel ? (
                          <span className="agy-muted-time">
                            {timestampLabel}
                          </span>
                        ) : null}
                      </div>
                    </div>

                    <ul className="agy-subtask-list">
                      {cmd.tasks.map((task) => {
                        const isSelected = effectiveTaskId === task.taskId;
                        const taskTone = getStatusTone(task.status);
                        const stepStatusBadgeLabel = formatCompactStatusBadge(
                          task.status,
                          task.exitCode,
                        );
                        const hasLog = taskHasLogSource(task, taskLogs);
                        return (
                          <li
                            key={task.taskId}
                            className={`agy-task-row agy-task-row--step ${
                              isSelected ? "agy-task-row--selected" : ""
                            }`}
                            data-task-id={task.taskId}
                          >
                            <button
                              type="button"
                              className="agy-task-select-btn"
                              aria-current={isSelected ? "true" : undefined}
                              data-task-id={task.taskId}
                              title={`Task ID: ${task.taskId}`}
                              onClick={() => handleSelectTask(task.taskId)}
                            >
                              <span
                                className={`agy-status-dot agy-status-dot--${taskTone}`}
                                title={task.status}
                                aria-hidden="true"
                              />
                              <span className="agy-step-type">{task.type}</span>
                              {task.port?.trim() ? (
                                <span className="agy-step-meta">
                                  {task.port.trim()}
                                </span>
                              ) : null}
                              {stepStatusBadgeLabel !== null ? (
                                <span
                                  className={`agy-badge ${getStatusBadgeClass(
                                    task.status,
                                  )}`}
                                >
                                  {stepStatusBadgeLabel}
                                </span>
                              ) : null}
                            </button>
                            <CopyTaskIdButton
                              taskId={task.taskId}
                              copied={copiedTaskId === task.taskId}
                              onCopy={(id) => void handleCopyTaskId(id)}
                            />
                            {hasLog ? (
                              <button
                                type="button"
                                className="agy-btn agy-btn--xs"
                                aria-label={`Inspect log for ${task.taskId}`}
                                onClick={() => {
                                  handleSelectTask(task.taskId);
                                  revealTaskLogPanel();
                                }}
                              >
                                Log
                              </button>
                            ) : null}
                          </li>
                        );
                      })}
                    </ul>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        {/* Panel 2: Task Details + Log Output Inspector */}
        <section
          id="cockpit-panel-logs"
          ref={logsPanelRef}
          tabIndex={-1}
          role="region"
          aria-label="Task Log"
          data-panel="logs"
          data-active={activeTab === "tasks" ? "true" : "false"}
          className={`agy-card agy-cockpit-panel agy-cockpit-panel--logs ${
            activeTab === "tasks" ? "agy-cockpit-panel--active" : ""
          }`}
        >
          <div className="agy-panel-header">
            <div className="agy-panel-title-group">
              <h2 className="agy-panel-title">
                {isViewingSavedLog ? "Saved Log" : "Task Details"}
              </h2>
              {isViewingSavedLog ? (
                <>
                  {activeSavedLogEntry ? (
                    <span className="agy-badge agy-badge--info">
                      {activeSavedLogEntry.category}
                    </span>
                  ) : null}
                  <span className="agy-badge agy-mono">
                    {activeSavedLogEntry?.name ?? selectedSavedLogPath}
                  </span>
                </>
              ) : (
                <>
                  {effectiveTaskId ? (
                    <>
                      <span className="agy-badge agy-mono">
                        {effectiveTaskId}
                      </span>
                      <CopyTaskIdButton
                        taskId={effectiveTaskId}
                        copied={copiedTaskId === effectiveTaskId}
                        onCopy={(id) => void handleCopyTaskId(id)}
                      />
                    </>
                  ) : null}
                  {selectedTaskStatus ? (
                    <span
                      className={`agy-badge ${getStatusBadgeClass(selectedTaskStatus)}`}
                    >
                      {selectedTaskStatus}
                    </span>
                  ) : null}
                </>
              )}
            </div>
            <div className="agy-log-header-actions">
              {savedLogs.length > 0 && (
                <label className="agy-field agy-field--inline agy-log-browser-field">
                  <span className="agy-field-label">Saved logs</span>
                  <select
                    aria-label="Saved workspace logs"
                    className="agy-select agy-log-browser-select"
                    value={selectedSavedLogPath}
                    onChange={(event) => {
                      setSelectedSavedLogPath(event.target.value);
                      setLogOpenNotice(null);
                    }}
                    disabled={!isConnected}
                  >
                    <option value="">Follow selected task</option>
                    {savedLogs.map((entry) => (
                      <option key={entry.path} value={entry.path}>
                        {isAllWorkspacesMode && entry.projectName
                          ? `[${entry.projectName} · ${entry.category}] `
                          : `[${entry.category}] `}
                        {entry.name} ({formatCompactBytes(entry.sizeBytes)})
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {hasActiveLog ? (
                <button
                  type="button"
                  className="agy-btn"
                  onClick={() => void handleOpenFullLog()}
                  disabled={!isConnected || isOpeningLog}
                >
                  {isOpeningLog ? "Opening..." : "Open Full Log"}
                </button>
              ) : null}
            </div>
          </div>

          {!isViewingSavedLog && selectedCommand ? (
            <div
              className="agy-task-details"
              role="region"
              aria-label="Task Details"
            >
              <div className="agy-detail-header">
                <span className="agy-detail-title">Execution Metadata</span>
                <button
                  type="button"
                  className="agy-btn agy-btn--xs"
                  aria-expanded={detailsExpanded}
                  onClick={() => setDetailsExpanded((prev) => !prev)}
                >
                  {detailsExpanded ? "Hide details" : "Show details"}
                </button>
              </div>
              {detailsExpanded ? (
                <>
                  {detailMetaItems.length > 0 ? (
                    <dl className="agy-detail-grid">
                      {detailMetaItems.map((item) => (
                        <div key={item.label} className="agy-detail-item">
                          <dt className="agy-detail-label">{item.label}</dt>
                          <dd
                            className={`agy-detail-value${
                              item.mono ? " agy-mono" : ""
                            }`}
                          >
                            {item.value}
                          </dd>
                        </div>
                      ))}
                    </dl>
                  ) : null}

                  {selectedTask?.error || selectedCommand?.error ? (
                    <p className="agy-error-note">
                      {selectedTask?.error ?? selectedCommand?.error}
                    </p>
                  ) : null}

                  {attachedLogPaths.length > 0 ? (
                    <div className="agy-detail-logs">
                      <span className="agy-detail-label">Log Files</span>
                      <div className="agy-detail-log-chips">
                        {attachedLogPaths.map((logPath) => {
                          const basename = getLogBasename(logPath);
                          return (
                            <button
                              key={logPath}
                              type="button"
                              className="agy-btn agy-btn--xs agy-detail-log-chip"
                              title={logPath}
                              aria-label={`Open log file ${basename}`}
                              disabled={!isConnected || isOpeningLog}
                              onClick={() => void handleOpenSpecificLog(logPath)}
                            >
                              {basename}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ) : null}

                  {formattedRequest ? (
                    <DetailPayloadBlock
                      title="Parameters Sent"
                      payload={formattedRequest}
                    />
                  ) : null}

                  {formattedResponse ? (
                    <DetailPayloadBlock
                      title="Response Received"
                      payload={formattedResponse}
                    />
                  ) : null}
                </>
              ) : null}
            </div>
          ) : null}

          <div className="agy-detail-log-section">
            <div className="agy-detail-log-subheader">
              <h3 className="agy-detail-log-title">Log Output</h3>
              <span className="agy-badge">Last {LIVE_TAIL_MAX_LINES} lines</span>
            </div>

            {activeLogPath ? (
              <div className="agy-log-meta-row">
                <span className="agy-mono agy-cockpit-path" title={activeLogPath}>
                  {activeLogPath}
                </span>
              </div>
            ) : null}

            {!isViewingSavedLog &&
            !selectedCommand &&
            selectedTask?.error ? (
              <p className="agy-error-note">{selectedTask.error}</p>
            ) : null}

            <SafeAnsiLog
              text={activeLogText}
              maxLines={LIVE_TAIL_MAX_LINES}
              className="agy-cockpit-live-log"
              emptyLabel={
                hasActiveLog
                  ? "Loading saved log output..."
                  : effectiveTaskId
                    ? "No logs recorded for this task."
                    : "Select a task or saved log to inspect output."
              }
            />
          </div>
        </section>

        {/* Panel 3: Hardware & Port Lock Status Rack */}
        <section
          id="cockpit-panel-devices"
          role="tabpanel"
          aria-labelledby="cockpit-tab-devices"
          data-panel="devices"
          data-active={activeTab === "devices" ? "true" : "false"}
          className={`agy-card agy-cockpit-panel agy-cockpit-panel--devices ${
            activeTab === "devices" ? "agy-cockpit-panel--active" : ""
          }`}
        >
          <div className="agy-panel-header">
            <h2 className="agy-panel-title">Hardware &amp; Lock Custody</h2>
            <div className="agy-command-badges">
              <span
                className={`agy-badge ${
                  lockState.isLocked ? "agy-badge--warning" : "agy-badge--success"
                }`}
              >
                {lockState.isLocked ? "Locked" : "Unlocked"}
              </span>
              {lockState.isLocked ? (
                <button
                  type="button"
                  className="agy-btn agy-btn--xs"
                  disabled={!isConnected || isReleasingLock}
                  onClick={() => void handleReleaseLock()}
                >
                  {isReleasingLock ? "Releasing..." : "Release Lock"}
                </button>
              ) : null}
            </div>
          </div>

          <div className="agy-lock-summary">
            {lockState.isLocked ? (
              <>
                <span className="agy-mono">
                  Session: {lockState.sessionId ?? "unknown"}
                </span>
                {lockState.reason ? (
                  <span className="agy-subtitle">
                    Reason: {lockState.reason}
                  </span>
                ) : null}
              </>
            ) : (
              <span className="agy-subtitle">
                Hardware port lock is currently idle.
              </span>
            )}
          </div>

          <div className="agy-rack-section">
            <h3 className="agy-rack-heading">
              Connected Devices ({devices.length})
            </h3>
            {devices.length === 0 ? (
              <p className="agy-empty-note">No serial devices detected.</p>
            ) : (
              <ul className="agy-rack-list">
                {devices.map((device) => (
                  <li key={device.port} className="agy-rack-item">
                    <div className="agy-rack-item-top">
                      <span className="agy-mono agy-rack-port">
                        {device.port}
                      </span>
                      {device.detectedBoard ? (
                        <span className="agy-badge agy-badge--info">
                          {device.detectedBoard}
                        </span>
                      ) : null}
                      <div className="agy-rack-actions">
                        <button
                          type="button"
                          className="agy-btn agy-btn--xs"
                          disabled={
                            !isConnected ||
                            !activeProjectDir ||
                            serialBusyKey !== null
                          }
                          onClick={() => void handleStartSerial(device.port)}
                        >
                          {serialBusyKey === device.port
                            ? "Starting..."
                            : "Start Serial"}
                        </button>
                      </div>
                    </div>
                    <div className="agy-subtitle">{device.description}</div>
                    {device.hwid ? (
                      <div className="agy-mono agy-rack-hwid">{device.hwid}</div>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="agy-rack-section">
            <h3 className="agy-rack-heading">
              Serial Sessions ({serialSessions.length})
            </h3>
            {serialSessions.length === 0 ? (
              <p className="agy-empty-note">No direct serial sessions.</p>
            ) : (
              <ul className="agy-rack-list">
                {serialSessions.map((session) => {
                  const isActive =
                    session.state === "open" ||
                    session.state === "authorizing" ||
                    session.state === "reconnecting";
                  return (
                    <li key={session.sessionId} className="agy-rack-item">
                      <div className="agy-rack-item-top">
                        <span className="agy-mono agy-rack-port">
                          {session.path}
                        </span>
                        <span
                          className={`agy-badge ${
                            session.state === "reconnecting"
                              ? "agy-badge--warning"
                              : isActive
                                ? "agy-badge--success"
                                : ""
                          }`}
                        >
                          {session.state}
                        </span>
                        <span className="agy-badge">
                          {session.baudRate} baud
                        </span>
                        <div className="agy-rack-actions">
                          {isActive ? (
                            <button
                              type="button"
                              className="agy-btn agy-btn--xs"
                              disabled={!isConnected || serialBusyKey !== null}
                              onClick={() =>
                                void handleStopSerial(session.sessionId)
                              }
                            >
                              {serialBusyKey === session.sessionId
                                ? "Stopping..."
                                : "Stop Serial"}
                            </button>
                          ) : null}
                          {session.spoolLogPath ? (
                            <button
                              type="button"
                              className="agy-btn agy-btn--xs"
                              disabled={!isConnected || isOpeningLog}
                              onClick={() =>
                                void handleInspectSpoolLog(
                                  session.spoolLogPath!,
                                  session.projectDir,
                                )
                              }
                            >
                              Inspect Spool Log
                            </button>
                          ) : null}
                        </div>
                      </div>
                      <div className="agy-mono agy-rack-hwid">
                        Session: {session.sessionId}
                      </div>
                      {session.spoolLogPath ? (
                        <div className="agy-mono agy-rack-hwid">
                          Spool: {session.spoolLogPath}
                        </div>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          <div className="agy-rack-section">
            <h3 className="agy-rack-heading">
              Active Spoolers ({spoolerEntries.length})
            </h3>
            {spoolerEntries.length === 0 ? (
              <p className="agy-empty-note">No active monitor spoolers.</p>
            ) : (
              <ul className="agy-rack-list">
                {spoolerEntries.map(([port, spooler]) => {
                  const matchedSession =
                    serialSessions.find(
                      (s) =>
                        s.path === port &&
                        (s.state === "open" ||
                          s.state === "authorizing" ||
                          s.state === "reconnecting"),
                    ) ?? serialSessions.find((s) => s.path === port);
                  const spoolerSessionId =
                    typeof spooler.sessionId === "string" &&
                    spooler.sessionId.trim().length > 0
                      ? spooler.sessionId
                      : matchedSession?.sessionId;
                  const spoolLogPath =
                    (typeof spooler.spoolLogPath === "string" &&
                    spooler.spoolLogPath.trim().length > 0
                      ? spooler.spoolLogPath
                      : undefined) ??
                    (typeof spooler.logFile === "string" &&
                    spooler.logFile.trim().length > 0
                      ? spooler.logFile
                      : undefined) ??
                    matchedSession?.spoolLogPath;

                  return (
                    <li key={port} className="agy-rack-item">
                      <div className="agy-rack-item-top">
                        <span className="agy-mono agy-rack-port">{port}</span>
                        {spooler.baudRate ? (
                          <span className="agy-badge">
                            {spooler.baudRate} baud
                          </span>
                        ) : null}
                        {spooler.environment ? (
                          <span className="agy-badge agy-badge--info">
                            {spooler.environment}
                          </span>
                        ) : null}
                        <div className="agy-rack-actions">
                          {spoolerSessionId && !matchedSession ? (
                            <button
                              type="button"
                              className="agy-btn agy-btn--xs"
                              disabled={!isConnected || serialBusyKey !== null}
                              onClick={() =>
                                void handleStopSerial(spoolerSessionId)
                              }
                            >
                              {serialBusyKey === spoolerSessionId
                                ? "Stopping..."
                                : "Stop Serial"}
                            </button>
                          ) : null}
                          {spoolLogPath && !matchedSession?.spoolLogPath ? (
                            <button
                              type="button"
                              className="agy-btn agy-btn--xs"
                              disabled={!isConnected || isOpeningLog}
                              onClick={() =>
                                void handleInspectSpoolLog(
                                  spoolLogPath,
                                  typeof spooler.projectDir === "string"
                                    ? spooler.projectDir
                                    : undefined,
                                )
                              }
                            >
                              Inspect Spool Log
                            </button>
                          ) : null}
                        </div>
                      </div>
                      {spooler.taskId ? (
                        <div className="agy-mono agy-rack-hwid">
                          Task: {spooler.taskId}
                        </div>
                      ) : null}
                      {spoolLogPath ? (
                        <div className="agy-mono agy-rack-hwid">
                          Spool: {spoolLogPath}
                        </div>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </section>

        {/* Panel 4: Config & Deps */}
        <section
          id="cockpit-panel-config"
          role="tabpanel"
          aria-labelledby="cockpit-tab-config"
          data-panel="config"
          data-active={activeTab === "config" ? "true" : "false"}
          className={`agy-card agy-cockpit-panel agy-cockpit-panel--config ${
            activeTab === "config" ? "agy-cockpit-panel--active" : ""
          }`}
        >
          <div className="agy-panel-header">
            <div className="agy-panel-title-group">
              <h2 className="agy-panel-title">Config &amp; Deps</h2>
              {projectContext?.defaultEnvironment ? (
                <span className="agy-badge agy-badge--info">
                  {projectContext.defaultEnvironment}
                </span>
              ) : null}
            </div>
            <div className="agy-config-actions">
              <button
                type="button"
                className="agy-btn agy-btn--xs"
                disabled={
                  !isConnected || !activeProjectDir || configBusyAction !== null
                }
                onClick={() => void handleRefreshConfig()}
              >
                {configBusyAction === "config"
                  ? "Refreshing..."
                  : "Refresh Config"}
              </button>
              <button
                type="button"
                className="agy-btn agy-btn--xs"
                disabled={
                  !isConnected || !activeProjectDir || configBusyAction !== null
                }
                onClick={() => void handleCheckDeps()}
              >
                {configBusyAction === "deps" ? "Checking..." : "Check Deps"}
              </button>
              <button
                type="button"
                className="agy-btn agy-btn--xs"
                disabled={
                  !isConnected || !activeProjectDir || configBusyAction !== null
                }
                onClick={() => void handleListInstalledLibs()}
              >
                {configBusyAction === "libs"
                  ? "Listing..."
                  : "List Installed Libs"}
              </button>
            </div>
          </div>

          {!projectContext ? (
            <p className="agy-empty-note">
              {activeProjectDir
                ? "Project context details unavailable for the active workspace."
                : "Select a PlatformIO workspace to inspect project configuration."}
            </p>
          ) : (
            <dl className="agy-config-grid">
              <dt>Directory</dt>
              <dd className="agy-mono">{projectContext.projectDir}</dd>

              <dt>platformio.ini</dt>
              <dd>{projectContext.hasPlatformioIni ? "Present" : "Missing"}</dd>

              <dt>Environments</dt>
              <dd>
                {projectContext.environments?.length
                  ? projectContext.environments.join(", ")
                  : "None declared"}
              </dd>

              {projectContext.board ? (
                <>
                  <dt>Board</dt>
                  <dd className="agy-mono">{projectContext.board}</dd>
                </>
              ) : null}

              <dt>Source files</dt>
              <dd>{projectContext.sourceFiles?.length ?? 0}</dd>

              {projectContext.libDeps && projectContext.libDeps.length > 0 ? (
                <>
                  <dt>Libraries</dt>
                  <dd>{projectContext.libDeps.join(", ")}</dd>
                </>
              ) : null}

              {projectContext.firmwarePath ? (
                <>
                  <dt>Firmware ELF/bin</dt>
                  <dd className="agy-mono">{projectContext.firmwarePath}</dd>
                </>
              ) : null}

              <dt>Preferences saved</dt>
              <dd>{prefs.updatedAt ?? "Not saved yet"}</dd>
            </dl>
          )}

          {isGlobalSurface ? (() => {
            const effectiveBootCaptureSeconds =
              typeof prefs.defaultBootCaptureSeconds === "number" &&
              Number.isFinite(prefs.defaultBootCaptureSeconds) &&
              prefs.defaultBootCaptureSeconds >= 0 &&
              prefs.defaultBootCaptureSeconds <= MAX_BOOT_CAPTURE_SECONDS
                ? prefs.defaultBootCaptureSeconds
                : DEFAULT_BOOT_CAPTURE_SECONDS;
            const hasCustomBootCapture = !BOOT_CAPTURE_PRESETS.some(
              (option) => option.value === effectiveBootCaptureSeconds,
            );
            return (
              <div className="agy-rack-section agy-workbench-defaults">
                <div className="agy-panel-title-group">
                  <h3 className="agy-rack-heading">Workbench Defaults</h3>
                </div>
                <div className="agy-workbench-default-row">
                  <label
                    htmlFor="cockpit-default-boot-capture"
                    className="agy-workbench-default-label"
                  >
                    Default post-flash boot capture
                  </label>
                  <select
                    id="cockpit-default-boot-capture"
                    aria-label="Default post-flash boot capture"
                    className="agy-select agy-workbench-default-select"
                    value={String(effectiveBootCaptureSeconds)}
                    disabled={!isConnected || isSavingPrefs}
                    onChange={handleBootCaptureDefaultChange}
                  >
                    {BOOT_CAPTURE_PRESETS.map((option) => (
                      <option key={option.value} value={String(option.value)}>
                        {option.label}
                      </option>
                    ))}
                    {hasCustomBootCapture ? (
                      <option value={String(effectiveBootCaptureSeconds)}>
                        {effectiveBootCaptureSeconds}s (Custom)
                      </option>
                    ) : null}
                  </select>
                </div>
                <p className="agy-subtitle agy-workbench-default-hint">
                  Captures post-flash serial output into{" "}
                  <span className="agy-mono">
                    .pio-mcp-workspace/logs/serial/&lt;sessionId&gt;.log
                  </span>{" "}
                  while keeping upload logs clean; per-call{" "}
                  <span className="agy-mono">pio_flash</span> arguments override
                  this default.
                </p>
              </div>
            );
          })() : null}

          {projectContextDetails ? (
            <div className="agy-rack-section">
              <div className="agy-panel-title-group">
                <h3 className="agy-rack-heading">Resolved Config &amp; Validation</h3>
                {projectContextDetails.validation ? (
                  <span
                    className={`agy-badge ${
                      projectContextDetails.validation.success
                        ? "agy-badge--success"
                        : "agy-badge--warning"
                    }`}
                  >
                    {projectContextDetails.validation.success
                      ? "Validation Passed"
                      : "Validation Issues"}
                  </span>
                ) : null}
              </div>
              {projectContextDetails.validation?.missingConfigEntries.length ? (
                <p className="agy-error-note">
                  Missing config:{" "}
                  {projectContextDetails.validation.missingConfigEntries.join(
                    ", ",
                  )}
                </p>
              ) : null}
              {projectContextDetails.configSections.length === 0 ? (
                <p className="agy-empty-note">No resolved config sections returned.</p>
              ) : (
                <ul className="agy-rack-list">
                  {projectContextDetails.configSections.map((sec) => (
                    <li key={sec.section} className="agy-rack-item">
                      <div className="agy-mono agy-rack-port">
                        [{sec.section}]
                      </div>
                      {sec.entries.map((entry) => (
                        <div key={entry.key} className="agy-mono agy-rack-hwid">
                          {entry.key} = {entry.value}
                        </div>
                      ))}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ) : null}

          {depsCheckResult ? (
            <div className="agy-rack-section">
              <div className="agy-panel-title-group">
                <h3 className="agy-rack-heading">Dependency Check</h3>
                <span
                  className={`agy-badge ${
                    depsCheckResult.ok
                      ? "agy-badge--success"
                      : "agy-badge--danger"
                  }`}
                >
                  {depsCheckResult.ok ? "Deps OK" : "Deps Issues"}
                </span>
                {depsCheckResult.environment ? (
                  <span className="agy-badge agy-mono">
                    {depsCheckResult.environment}
                  </span>
                ) : null}
                <span className="agy-badge">
                  {depsCheckResult.counts.error} err /{" "}
                  {depsCheckResult.counts.warning} warn /{" "}
                  {depsCheckResult.counts.info} info
                </span>
              </div>
              <p className="agy-subtitle">{depsCheckResult.summary}</p>
              {depsCheckResult.issues.length > 0 ? (
                <ul className="agy-rack-list">
                  {depsCheckResult.issues.map((issue, idx) => (
                    <li key={`${issue.severity}-${idx}`} className="agy-rack-item">
                      <div className="agy-rack-item-top">
                        <span
                          className={`agy-badge ${
                            issue.severity === "error"
                              ? "agy-badge--danger"
                              : issue.severity === "warning"
                                ? "agy-badge--warning"
                                : "agy-badge--info"
                          }`}
                        >
                          {issue.severity}
                        </span>
                        {issue.library ? (
                          <span className="agy-mono">{issue.library}</span>
                        ) : null}
                      </div>
                      <div className="agy-subtitle">{issue.message}</div>
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          ) : null}

          {installedLibsResult ? (
            <div className="agy-rack-section">
              <div className="agy-panel-title-group">
                <h3 className="agy-rack-heading">
                  Installed Libraries ({installedLibsResult.total})
                </h3>
              </div>
              {installedLibsResult.libraries.length === 0 ? (
                <p className="agy-empty-note">No installed libraries found.</p>
              ) : (
                <ul className="agy-rack-list">
                  {installedLibsResult.libraries.map((lib) => (
                    <li
                      key={`${lib.name}-${lib.version ?? "any"}`}
                      className="agy-rack-item"
                    >
                      <div className="agy-rack-item-top">
                        <span className="agy-mono agy-rack-port">{lib.name}</span>
                        {lib.version ? (
                          <span className="agy-badge agy-mono">
                            {lib.version}
                          </span>
                        ) : null}
                      </div>
                      {lib.description ? (
                        <div className="agy-subtitle">{lib.description}</div>
                      ) : null}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ) : null}
        </section>
      </div>

      {logOpenNotice ? (
        <div className="agy-card agy-cockpit-notice" role="status">
          <span className="agy-badge agy-badge--success">{logOpenNotice}</span>
        </div>
      ) : null}

      {drawer.open && (
        <aside className="agy-log-drawer" aria-label="Full Log Tail Drawer">
          <div className="agy-log-drawer-header">
            <div className="agy-panel-title-group">
              <h3 className="agy-drawer-title">Full Log Tail</h3>
              <span className="agy-badge">{drawer.bytesReturned} bytes</span>
              {drawer.truncated ? (
                <span className="agy-badge agy-badge--warning">Truncated</span>
              ) : null}
            </div>
            <div className="agy-drawer-actions">
              <button
                type="button"
                className="agy-btn agy-btn--xs"
                disabled={drawer.loading}
                onClick={() =>
                  void readTailIntoDrawer({
                    taskId: drawer.taskId,
                    commandId: drawer.commandId,
                    projectDir:
                      drawer.projectDir ?? effectivePanel2ProjectDir ?? undefined,
                    logPath: drawer.requestedLogPath,
                  })
                }
              >
                {drawer.loading ? "Loading..." : "Reload"}
              </button>
              <button
                type="button"
                className="agy-btn agy-btn--xs"
                onClick={() => setDrawer(INITIAL_DRAWER_STATE)}
              >
                Close
              </button>
            </div>
          </div>

          <div className="agy-log-meta-row">
            <span className="agy-mono agy-cockpit-path">
              {drawer.logPath ?? "In-memory tracker buffer"}
            </span>
          </div>

          {drawer.loading ? (
            <p className="agy-empty-note">Loading redacted log tail...</p>
          ) : drawer.error ? (
            <p role="alert" className="agy-error-note">
              {drawer.error}
            </p>
          ) : (
            <SafeAnsiLog
              text={drawer.text}
              className="agy-log-drawer-viewer"
              emptyLabel="Log file is empty."
            />
          )}
        </aside>
      )}
    </main>
  );
}
