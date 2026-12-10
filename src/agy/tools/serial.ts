/**
 * Antigravity Serial Monitor & UART Write Tools
 * Exposes `pio_serial_monitor` (anchored to `ui://pio-agy/serial/v1.html` with
 * an Antigravity `aux_pane` entrypoint `"PIO Serial"`) and `pio_serial_write`
 * (`destructiveHint: true`), both backed by the unified single-owner
 * `AgySerialService`.
 *
 * Provides:
 * - PioSerialDeps: Dependencies injected into registerSerialTools.
 * - PioSerialMonitorInputSchema: Zod raw input shape for pio_serial_monitor.
 * - PioSerialWriteInputSchema: Zod raw input shape for pio_serial_write.
 * - executeSerialStatus: Read-only serial monitor status snapshot shared with pio_app_serial_poll.
 * - executeSerialRead: Read-only incremental serial log reader shared with pio_app_serial_poll.
 * - registerSerialTools: Registers `pio_serial_monitor` and `pio_serial_write`.
 */

import fs from "node:fs";
import path from "node:path";
import { registerAppTool } from "@modelcontextprotocol/ext-apps/server";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import {
  compileBoundedPattern,
  evaluateMonitorHealth,
} from "../../core/monitor-health.js";
import { redactSecretsInText } from "../../core/policy/redact.js";
import { resolveTarget } from "../../core/target-resolution.js";
import { agentMonitorHealth } from "../../tools/agent.js";
import { listDevices } from "../../tools/devices.js";
import { getSpoolerStates } from "../../tools/monitor.js";
import type { SerialDevice } from "../../types.js";
import { registerCommand } from "../../utils/command-registry.js";
import { PlatformIOError } from "../../utils/errors.js";
import { hardwareLockManager } from "../../utils/lock-manager.js";
import { normalizeSerialPort } from "../../utils/serial-port.js";
import { validateProjectPath } from "../../utils/validation.js";
import { getWorkspaces } from "../../utils/workspace-registry.js";
import { dispatchAgyTool } from "../dispatch.js";
import { UI_URIS } from "../resources.js";
import { buildAgyToolResult } from "../result.js";
import type { EventTracker } from "../state/event-tracker.js";
import type { PrefsStore } from "../state/prefs-store.js";
import type {
  AgySerialSessionInfo,
  AgySerialService,
} from "../state/serial-service.js";

const DEFAULT_BAUD_RATE = 115200;
const DEFAULT_CAPTURE_SECONDS = 5;
const DEFAULT_MAX_LINES = 500;
const MAX_WRITE_PREVIEW_CHARS = 120;

/**
 * Dependencies injected into `registerSerialTools`.
 */
export interface PioSerialDeps {
  tracker: EventTracker; // Started portalEvents tracker for workspace and device fallback
  prefsStore: PrefsStore; // Atomic UI preferences store holding serialFilters and activeWorkspace
  serialService: AgySerialService; // Unified single-owner PolicySerialSessionService wrapper
  deviceLister?: () => Promise<SerialDevice[]>; // Optional device scanner override
}

/**
 * Zod raw input shape accepted by `pio_serial_monitor`.
 * Every field is optional so Antigravity's `aux_pane` entrypoint `{}` launches cleanly.
 */
export const PioSerialMonitorInputSchema = {
  action: z
    .enum(["status", "start", "stop", "read", "capture", "health"])
    .optional(),
  projectDir: z.string().optional(),
  environment: z.string().optional(),
  port: z.string().optional(),
  sessionId: z.string().optional(),
  baudRate: z.number().int().min(300).max(4000000).optional(),
  cursor: z.number().int().min(0).optional(),
  durationSeconds: z.number().finite().min(0).max(120).optional(),
  expect: z.array(z.string()).optional(),
  failOn: z.array(z.string()).optional(),
  maxLines: z.number().int().min(1).max(5000).optional(),
  autoReconnect: z
    .boolean()
    .optional()
    .describe(
      "Automatically reconnect across mid-soak USB-CDC resets and macOS port re-enumeration when USB VID:PID+SER identity is available (default true on start).",
    ),
};

/**
 * Zod raw input shape accepted by `pio_serial_write`.
 */
export const PioSerialWriteInputSchema = {
  sessionId: z.string().min(1),
  data: z.string().max(65536),
  appendNewline: z.boolean().optional(),
};

function assertNonRootProjectDir(candidate: string): string {
  let validated: string;
  try {
    validated = validateProjectPath(candidate);
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Invalid project directory.";
    throw new PlatformIOError(message, "INVALID_PROJECT_DIR", {
      projectDir: candidate,
    });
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

async function resolveOptionalProjectDir(
  explicitProjectDir: string | undefined,
  deps: PioSerialDeps,
): Promise<string | undefined> {
  if (explicitProjectDir) {
    return assertNonRootProjectDir(explicitProjectDir);
  }
  const fromPrefs = deps.prefsStore.get().activeWorkspace;
  if (fromPrefs?.trim()) {
    return assertNonRootProjectDir(fromPrefs);
  }
  const fromTracker = deps.tracker.getLastWorkspaceDir();
  if (fromTracker) {
    return assertNonRootProjectDir(fromTracker);
  }
  try {
    const workspaces = await getWorkspaces();
    if (workspaces[0]) {
      return assertNonRootProjectDir(workspaces[0]);
    }
  } catch {
    // Workspace registry errors do not block status calls.
  }
  return undefined;
}

async function resolveRequiredProjectDir(
  explicitProjectDir: string | undefined,
  deps: PioSerialDeps,
): Promise<string> {
  const resolved = await resolveOptionalProjectDir(explicitProjectDir, deps);
  if (!resolved) {
    throw new PlatformIOError(
      "Provide 'projectDir' or select an active workspace first.",
      "SERIAL_PROJECT_REQUIRED",
    );
  }
  return resolved;
}

async function scanConnectedDevices(
  deps: PioSerialDeps,
): Promise<SerialDevice[]> {
  try {
    const scan = deps.deviceLister ?? listDevices;
    return await scan();
  } catch {
    return deps.tracker.getDevices();
  }
}

async function resolveSerialPort(
  projectDir: string,
  explicitPort: string | undefined,
  environment: string | undefined,
  deps: PioSerialDeps,
): Promise<string> {
  const trimmed = explicitPort?.trim();
  if (trimmed) {
    return trimmed;
  }

  try {
    const resolved = await resolveTarget({ projectDir, environment });
    if (resolved.port) {
      return resolved.port;
    }
  } catch {
    // Fall back to direct device discovery when target resolution cannot run offline.
  }

  const devices = await scanConnectedDevices(deps);
  if (devices[0]?.port) {
    return devices[0].port;
  }

  throw new PlatformIOError(
    "No serial port specified or discovered for serial monitor.",
    "PORT_REQUIRED",
    { projectDir },
  );
}

function isActiveSerialSessionState(
  state: AgySerialSessionInfo["state"],
): boolean {
  return state === "open" || state === "reconnecting";
}

async function resolveReadSessionId(
  explicitSessionId: string | undefined,
  explicitPort: string | undefined,
  deps: PioSerialDeps,
): Promise<string> {
  const trimmedId = explicitSessionId?.trim();
  if (trimmedId) {
    return trimmedId;
  }

  const sessions = await deps.serialService.listSessions();
  const normalizedPort = explicitPort?.trim()
    ? normalizeSerialPort(explicitPort.trim())
    : undefined;

  const filtered = normalizedPort
    ? sessions.filter(
        (session) =>
          normalizeSerialPort(session.path) === normalizedPort ||
          session.path === explicitPort?.trim(),
      )
    : sessions;

  const activeMatches = filtered.filter((session) =>
    isActiveSerialSessionState(session.state),
  );
  if (activeMatches.length === 1) {
    return activeMatches[0].sessionId;
  }
  if (filtered.length === 1 && !explicitPort) {
    return filtered[0].sessionId;
  }
  if (activeMatches.length === 0 && filtered.length === 1) {
    return filtered[0].sessionId;
  }

  throw new PlatformIOError(
    "Provide 'sessionId' (no single unambiguous serial session is active).",
    "SERIAL_SESSION_REQUIRED",
    { activeSessionCount: activeMatches.length, totalSessions: filtered.length },
  );
}

function buildUntilPattern(
  expect: readonly string[] | undefined,
  failOn: readonly string[] | undefined,
): string | undefined {
  if (!expect || expect.length !== 1 || (failOn && failOn.length > 0)) {
    return undefined;
  }
  const raw = expect[0];
  if (!raw) return undefined;
  if (raw.startsWith("re:")) {
    return raw.slice(3) || undefined;
  }
  return raw.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
}

function evaluateCaptureAssertions(
  lines: readonly string[],
  expect: readonly string[] | undefined,
  failOn: readonly string[] | undefined,
  defaultMatched: boolean,
): {
  matched: boolean;
  matchedExpectations: string[];
  unmatchedExpectations: string[];
  matchedRejectedPatterns: string[];
} {
  const text = lines.join("\n");
  const expectedList = expect ?? [];
  const rejectedList = failOn ?? [];

  const matchedExpectations = expectedList.filter((pattern) =>
    compileBoundedPattern(pattern).test(text),
  );
  const unmatchedExpectations = expectedList.filter(
    (pattern) => !matchedExpectations.includes(pattern),
  );
  const matchedRejectedPatterns = rejectedList.filter((pattern) =>
    compileBoundedPattern(pattern).test(text),
  );

  const hasAssertions = expectedList.length > 0 || rejectedList.length > 0;
  const matched = hasAssertions
    ? unmatchedExpectations.length === 0 && matchedRejectedPatterns.length === 0
    : defaultMatched;

  return {
    matched,
    matchedExpectations,
    unmatchedExpectations,
    matchedRejectedPatterns,
  };
}

function pickActiveStatusSession(
  sessions: readonly AgySerialSessionInfo[],
  requestedSessionId?: string,
): AgySerialSessionInfo | undefined {
  const trimmed = requestedSessionId?.trim();
  if (trimmed) {
    const exact = sessions.find((session) => session.sessionId === trimmed);
    if (exact) return exact;
  }
  return (
    sessions.find((session) => isActiveSerialSessionState(session.state)) ??
    sessions[0]
  );
}

async function attachSerialMonitorTask(params: {
  activityId: string;
  ledgerDir: string | undefined;
  action: "start" | "stop" | "read" | "capture" | "health";
  port?: string;
  spoolLogPath?: string | null;
  status?: "success" | "error";
  commandDesc?: string;
}): Promise<void> {
  const trimmedSpoolLogPath = params.spoolLogPath?.trim();
  if (!trimmedSpoolLogPath) {
    return;
  }

  const effectiveLedgerDir =
    params.ledgerDir && fs.existsSync(params.ledgerDir)
      ? params.ledgerDir
      : undefined;
  const resolvedCommandDesc =
    params.commandDesc ??
    `PIO Serial Monitor (${params.action})${params.port ? `: ${params.port}` : ""}`;
  const resolvedTaskDesc =
    params.commandDesc ??
    `pio_serial_monitor ${params.action}${params.port ? ` ${params.port}` : ""}`;

  try {
    await registerCommand(
      {
        id: params.activityId,
        commandDesc: resolvedCommandDesc,
        timestamp: Date.now(),
        status: "running",
        tasks: [
          {
            taskId: `${params.activityId}:monitor`,
            type: "monitor",
            status: params.status ?? "success",
            ...(params.port ? { port: params.port } : {}),
            logPaths: [trimmedSpoolLogPath],
            commandDesc: resolvedTaskDesc,
          },
        ],
      },
      effectiveLedgerDir,
    );
  } catch {
    // Best-effort ledger attachment must not fail tool execution.
  }
}

/**
 * Executes the read-only serial monitor status query returning sessions,
 * activeSession, connected devices, spooler states, hardware lock status,
 * and serial filter preferences.
 *
 * @param args - Optional projectDir and sessionId filters.
 * @param ctxProjectDir - Validated workspace path from AgyExecutionContext.
 * @param deps - Shared tracker, prefsStore, serialService, and optional device scanner.
 * @returns Sanitized CallToolResult with `widget: "serial"` and `action: "status"`.
 */
export async function executeSerialStatus(
  args: { projectDir?: string; sessionId?: string } | undefined,
  ctxProjectDir: string | undefined,
  deps: PioSerialDeps,
): Promise<CallToolResult> {
  const candidateDir =
    ctxProjectDir ??
    (args?.projectDir && args.projectDir.trim().length > 0
      ? args.projectDir
      : undefined);
  const resolvedDir = await resolveOptionalProjectDir(candidateDir, deps);
  const canScopeToDir =
    resolvedDir !== undefined && fs.existsSync(resolvedDir);
  const sessions = await deps.serialService.listSessions(
    canScopeToDir ? resolvedDir : undefined,
  );
  const devices = await scanConnectedDevices(deps);
  const prefs = deps.prefsStore.get();
  const lockState = hardwareLockManager.getLockStatus();
  const liveSpoolers = getSpoolerStates();
  const spoolers =
    Object.keys(liveSpoolers).length > 0
      ? liveSpoolers
      : deps.tracker.getSpoolerStates();
  const activeSession = pickActiveStatusSession(sessions, args?.sessionId);
  const clonedSessions = sessions.map((session) => structuredClone(session));
  const clonedActiveSession = activeSession
    ? structuredClone(activeSession)
    : null;

  return buildAgyToolResult({
    widget: "serial",
    text: `Serial monitor status: ${clonedSessions.length} session(s), ${devices.length} device(s), lock=${lockState.isLocked ? "locked" : "unlocked"}.`,
    structuredContent: {
      widget: "serial",
      action: "status",
      projectDir: resolvedDir ?? null,
      sessions: clonedSessions,
      activeSession: clonedActiveSession,
      sessionId: clonedActiveSession?.sessionId ?? null,
      spoolLogPath: clonedActiveSession?.spoolLogPath ?? null,
      devices: devices.map((device) => structuredClone(device)),
      spoolers: structuredClone(spoolers),
      lockState: structuredClone(lockState),
      prefs: {
        serialFilters: structuredClone(prefs.serialFilters ?? {}),
      },
    },
  });
}

/**
 * Executes an incremental read-only serial log read against an existing session
 * resolved by `sessionId` or unambiguous `port`.
 *
 * @param args - Optional sessionId, port, cursor, maxLines, and durationSeconds bounds.
 * @param deps - Shared serialService and serial dependencies.
 * @returns Sanitized CallToolResult with `widget: "serial"` and `action: "read"`.
 */
export async function executeSerialRead(
  args:
    | {
        sessionId?: string;
        port?: string;
        cursor?: number;
        maxLines?: number;
        durationSeconds?: number;
      }
    | undefined,
  deps: PioSerialDeps,
): Promise<CallToolResult> {
  const sessionId = await resolveReadSessionId(
    args?.sessionId,
    args?.port,
    deps,
  );
  const timeoutMs =
    args?.durationSeconds !== undefined
      ? Math.round(Math.max(0, Math.min(args.durationSeconds, 120)) * 1000)
      : 0;
  const read = await deps.serialService.readSession(sessionId, {
    cursor: args?.cursor ?? 0,
    maxLines: args?.maxLines ?? DEFAULT_MAX_LINES,
    timeoutMs,
  });
  const truncated =
    read.cursorStatus === "stale" ||
    read.droppedLines > 0 ||
    read.totalTruncatedBytes > 0;

  return buildAgyToolResult({
    widget: "serial",
    text: `Read ${read.lines.length} serial line(s) from ${sessionId} (nextCursor=${read.cursor}, state=${read.state}).`,
    structuredContent: {
      widget: "serial",
      action: "read",
      sessionId,
      lines: read.lines,
      requestedCursor: args?.cursor ?? 0,
      cursor: read.cursor,
      nextCursor: read.cursor,
      firstAvailableCursor: read.firstAvailableCursor,
      latestCursor: read.latestCursor,
      cursorStatus: read.cursorStatus,
      droppedLines: read.droppedLines,
      truncated,
      partial: read.partial,
      moreAvailable: read.moreAvailable,
      state: read.state,
      readStatus: read.readStatus,
      error: read.error ?? null,
      autoReconnect: read.autoReconnect,
      reconnectCount: read.reconnectCount ?? 0,
      ...(read.lastDisconnectedAt
        ? { lastDisconnectedAt: read.lastDisconnectedAt }
        : {}),
      spoolLogPath: read.spoolLogPath ?? null,
    },
  });
}

/**
 * Registers `pio_serial_monitor` and `pio_serial_write` on `server`.
 *
 * @param server - High-level McpServer instance.
 * @param deps - Shared EventTracker, PrefsStore, unified serial service, and optional scanner.
 */
export function registerSerialTools(
  server: McpServer,
  deps: PioSerialDeps,
): void {
  registerAppTool(
    server,
    "pio_serial_monitor",
    {
      title: "Serial Monitor Workbench",
      description:
        "Inspect serial monitor sessions and devices, start/stop direct serial sessions, read incremental lines, run bounded one-shot captures, or evaluate serial boot health.",
      inputSchema: PioSerialMonitorInputSchema,
      annotations: {
        title: "Serial Monitor Workbench",
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
      _meta: {
        ui: { resourceUri: UI_URIS.serial },
        "com.google.antigravity/ui": {
          entrypoints: [{ type: "aux_pane", title: "PIO Serial" }],
        },
      },
    },
    async (args) => {
      const action = args?.action ?? "status";
      const explicitDir =
        args?.projectDir && args.projectDir.trim().length > 0
          ? args.projectDir
          : undefined;

      return dispatchAgyTool(
        "pio_serial_monitor",
        explicitDir,
        async (ctx) => {
          if (action === "status") {
            return executeSerialStatus(args, ctx.projectDir, deps);
          }

          if (action === "start") {
            const projectDir = await resolveRequiredProjectDir(
              ctx.projectDir,
              deps,
            );
            const port = await resolveSerialPort(
              projectDir,
              args?.port,
              args?.environment,
              deps,
            );
            const baudRate = args?.baudRate ?? DEFAULT_BAUD_RATE;
            const session = await deps.serialService.startSession({
              projectDir,
              path: port,
              baudRate,
              ...(args?.autoReconnect !== undefined
                ? { autoReconnect: args.autoReconnect }
                : {}),
            });
            await attachSerialMonitorTask({
              activityId: ctx.activityId,
              ledgerDir: ctx.projectDir,
              action: "start",
              port: session.path,
              spoolLogPath: session.spoolLogPath,
              commandDesc: `pio_serial_monitor start ${session.path}`,
            });

            return buildAgyToolResult({
              widget: "serial",
              text: `Started serial session ${session.sessionId} on ${session.path} @ ${session.baudRate} baud.`,
              structuredContent: {
                widget: "serial",
                action: "start",
                projectDir: session.projectDir,
                sessionId: session.sessionId,
                port: session.path,
                baudRate: session.baudRate,
                state: session.state,
                autoReconnect: session.autoReconnect ?? true,
                reconnectCount: session.reconnectCount ?? 0,
                spoolLogPath: session.spoolLogPath ?? null,
                session: structuredClone(session),
              },
            });
          }

          if (action === "read") {
            const readResult = await executeSerialRead(args, deps);
            const readSc = readResult.structuredContent as
              | { sessionId?: unknown; spoolLogPath?: unknown }
              | undefined;
            const readSessionId =
              typeof readSc?.sessionId === "string"
                ? readSc.sessionId
                : undefined;
            const readSpoolLogPath =
              typeof readSc?.spoolLogPath === "string"
                ? readSc.spoolLogPath
                : undefined;
            const port =
              args?.port?.trim() ||
              (readSessionId
                ? deps.serialService.getSessionPort?.(readSessionId)
                : undefined);
            await attachSerialMonitorTask({
              activityId: ctx.activityId,
              ledgerDir: ctx.projectDir,
              action: "read",
              port,
              spoolLogPath: readSpoolLogPath,
            });
            return readResult;
          }

          if (action === "stop") {
            const sessionId = await resolveReadSessionId(
              args?.sessionId,
              args?.port,
              deps,
            );
            const stopped = await deps.serialService.stopSession(sessionId);
            await attachSerialMonitorTask({
              activityId: ctx.activityId,
              ledgerDir: ctx.projectDir,
              action: "stop",
              port: stopped.path,
              spoolLogPath: stopped.spoolLogPath,
              commandDesc: `pio_serial_monitor stop ${stopped.path}`,
            });

            return buildAgyToolResult({
              widget: "serial",
              text: `Stopped serial session ${stopped.sessionId} (${stopped.path}, state=${stopped.state}).`,
              structuredContent: {
                widget: "serial",
                action: "stop",
                sessionId: stopped.sessionId,
                port: stopped.path,
                state: stopped.state,
                cleanupPending: stopped.cleanupPending,
                cleanupError: stopped.cleanupError ?? null,
                spoolLogPath: stopped.spoolLogPath ?? null,
                session: structuredClone(stopped),
              },
            });
          }

          if (action === "capture") {
            const durationSeconds =
              args?.durationSeconds ?? DEFAULT_CAPTURE_SECONDS;
            const maxLines = args?.maxLines ?? DEFAULT_MAX_LINES;
            const until = buildUntilPattern(args?.expect, args?.failOn);
            const explicitSessionId = args?.sessionId?.trim();

            if (explicitSessionId) {
              const read = await deps.serialService.readSession(
                explicitSessionId,
                {
                  cursor: args?.cursor ?? 0,
                  maxLines,
                  timeoutMs: Math.round(
                    Math.max(0, Math.min(durationSeconds, 120)) * 1000,
                  ),
                  ...(until
                    ? {
                        waitFor: until,
                        patternOptions: {
                          mode: "regex" as const,
                          pythonNamedGroups: true,
                        },
                      }
                    : {}),
                },
              );
              const assertions = evaluateCaptureAssertions(
                read.lines,
                args?.expect,
                args?.failOn,
                read.matched,
              );
              const port =
                args?.port?.trim() ||
                deps.serialService.getSessionPort?.(explicitSessionId);
              await attachSerialMonitorTask({
                activityId: ctx.activityId,
                ledgerDir: ctx.projectDir,
                action: "capture",
                port,
                spoolLogPath: read.spoolLogPath,
              });

              return buildAgyToolResult({
                widget: "serial",
                text: `Captured ${read.lines.length} serial line(s) from ${explicitSessionId} (matched=${assertions.matched}).`,
                structuredContent: {
                  widget: "serial",
                  action: "capture",
                  sessionId: explicitSessionId,
                  lines: read.lines,
                  cursor: read.cursor,
                  nextCursor: read.cursor,
                  state: read.state,
                  readStatus: read.readStatus,
                  spoolLogPath: read.spoolLogPath ?? null,
                  ...assertions,
                },
              });
            }

            const projectDir = await resolveRequiredProjectDir(
              ctx.projectDir,
              deps,
            );
            const port = await resolveSerialPort(
              projectDir,
              args?.port,
              args?.environment,
              deps,
            );
            const baudRate = args?.baudRate ?? DEFAULT_BAUD_RATE;
            const capture = await deps.serialService.captureOnce(
              { projectDir, path: port, baudRate },
              {
                seconds: durationSeconds,
                ...(until ? { until } : {}),
                max_lines: maxLines,
              },
            );
            const assertions = evaluateCaptureAssertions(
              capture.result.lines,
              args?.expect,
              args?.failOn,
              capture.result.matched,
            );
            await attachSerialMonitorTask({
              activityId: ctx.activityId,
              ledgerDir: ctx.projectDir,
              action: "capture",
              port: capture.session.path,
              spoolLogPath: capture.spoolLogPath,
            });

            return buildAgyToolResult({
              widget: "serial",
              text: `Captured ${capture.result.lines.length} serial line(s) on ${capture.session.path} (matched=${assertions.matched}).`,
              structuredContent: {
                widget: "serial",
                action: "capture",
                projectDir,
                port: capture.session.path,
                baudRate: capture.session.baudRate,
                sessionId: capture.session.sessionId,
                lines: capture.result.lines,
                cursor: capture.result.cursor,
                nextCursor: capture.result.cursor,
                state: capture.session.state,
                readStatus: capture.result.readStatus,
                spoolLogPath: capture.spoolLogPath,
                ...assertions,
              },
            });
          }

          // action === "health"
          const explicitSessionId = args?.sessionId?.trim();
          if (explicitSessionId) {
            const timeoutMs =
              args?.durationSeconds !== undefined
                ? Math.round(
                    Math.max(0, Math.min(args.durationSeconds, 120)) * 1000,
                  )
                : 0;
            const read = await deps.serialService.readSession(
              explicitSessionId,
              {
                cursor: args?.cursor ?? 0,
                maxLines: args?.maxLines ?? DEFAULT_MAX_LINES,
                timeoutMs,
              },
            );
            const health = evaluateMonitorHealth({
              serialOutput: read.lines.join("\n"),
              expectedMarkers: args?.expect,
              rejectedPatterns: args?.failOn,
              disconnected:
                read.state === "disconnected" || read.state === "error",
              cursor: String(read.cursor),
            });
            const port =
              args?.port?.trim() ||
              deps.serialService.getSessionPort?.(explicitSessionId);
            await attachSerialMonitorTask({
              activityId: ctx.activityId,
              ledgerDir: ctx.projectDir,
              action: "health",
              port,
              spoolLogPath: read.spoolLogPath,
            });

            return buildAgyToolResult({
              widget: "serial",
              text: `Serial health for session ${explicitSessionId}: ${health.status} — ${health.recommendedAction}`,
              structuredContent: {
                widget: "serial",
                action: "health",
                sessionId: explicitSessionId,
                success: health.status === "healthy",
                state: read.state,
                cursor: read.cursor,
                nextCursor: read.cursor,
                reconnectCount: read.reconnectCount ?? 0,
                ...(read.autoReconnect !== undefined
                  ? { autoReconnect: read.autoReconnect }
                  : {}),
                ...(read.lastDisconnectedAt
                  ? { lastDisconnectedAt: read.lastDisconnectedAt }
                  : {}),
                spoolLogPath: read.spoolLogPath ?? null,
                health,
              },
            });
          }

          const projectDir = await resolveRequiredProjectDir(
            ctx.projectDir,
            deps,
          );
          const healthReport = await agentMonitorHealth({
            projectDir,
            environment: args?.environment,
            port: args?.port,
            baudRate: args?.baudRate,
            captureDurationSeconds: args?.durationSeconds,
            expectedMarkers: args?.expect,
            rejectedPatterns: args?.failOn,
            cursor: args?.cursor !== undefined ? String(args.cursor) : undefined,
          });

          return buildAgyToolResult({
            widget: "serial",
            text: `Serial health (${healthReport.target.port ?? args?.port ?? "target"}): ${healthReport.health.status} — ${healthReport.health.recommendedAction}`,
            structuredContent: {
              widget: "serial",
              action: "health",
              projectDir,
              ...structuredClone(healthReport),
            },
          });
        },
        {
          argsSummary: {
            action,
            ...(explicitDir ? { projectDir: explicitDir } : {}),
            ...(args?.environment ? { environment: args.environment } : {}),
            ...(args?.port ? { port: args.port } : {}),
            ...(args?.sessionId ? { sessionId: args.sessionId } : {}),
            ...(args?.baudRate !== undefined ? { baudRate: args.baudRate } : {}),
            ...(args?.cursor !== undefined ? { cursor: args.cursor } : {}),
            ...(args?.durationSeconds !== undefined
              ? { durationSeconds: args.durationSeconds }
              : {}),
            ...(args?.maxLines !== undefined ? { maxLines: args.maxLines } : {}),
            ...(args?.autoReconnect !== undefined
              ? { autoReconnect: args.autoReconnect }
              : {}),
          },
        },
      );
    },
  );

  server.registerTool(
    "pio_serial_write",
    {
      title: "Write to Serial Port",
      description:
        "Send UTF-8 text or command bytes to an active owned serial monitor session.",
      inputSchema: PioSerialWriteInputSchema,
      annotations: {
        title: "Write to Serial Port",
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    async (args) => {
      const appendNewline = args.appendNewline !== false;
      const payload =
        appendNewline && !args.data.endsWith("\n")
          ? `${args.data}\n`
          : args.data;
      const dataBytes = Buffer.byteLength(payload, "utf8");
      const preview = redactSecretsInText(args.data).slice(
        0,
        MAX_WRITE_PREVIEW_CHARS,
      );
      const sessionProjectDir = deps.serialService.getSessionProjectDir(
        args.sessionId,
      );

      return dispatchAgyTool(
        "pio_serial_write",
        sessionProjectDir,
        async () => {
          const writeResult = await deps.serialService.writeSession(
            args.sessionId,
            payload,
          );
          return buildAgyToolResult({
            text: `Wrote ${writeResult.bytesWritten} byte(s) to serial session ${args.sessionId}.`,
            structuredContent: {
              sessionId: args.sessionId,
              bytesWritten: writeResult.bytesWritten,
              drained: writeResult.drained,
              appendNewline,
              dataBytes,
            },
          });
        },
        {
          argsSummary: {
            sessionId: args.sessionId,
            dataBytes,
            appendNewline,
            preview,
          },
        },
      );
    },
  );
}
