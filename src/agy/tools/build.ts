/**
 * Antigravity Build, Clean, Check, Test & Task Control Tools
 * Exposes `pio_build`, `pio_clean`, `pio_check`, `pio_test`, `pio_task_status`,
 * and `pio_task_control` for compiling firmware, cleaning build artifacts,
 * running static analysis, executing unit tests, querying task status/history,
 * and cancelling tasks or resetting hardware locks/processes.
 *
 * Provides:
 * - PioBuildInputSchema: Zod raw input shape for pio_build.
 * - PioCleanInputSchema: Zod raw input shape for pio_clean.
 * - PioCheckInputSchema: Zod raw input shape for pio_check.
 * - PioTestInputSchema: Zod raw input shape for pio_test.
 * - PioTaskStatusInputSchema: Zod raw input shape for pio_task_status.
 * - PioTaskControlInputSchema: Zod raw input shape for pio_task_control.
 * - registerBuildTools: Registers all 6 build, quality, and task lifecycle tools on McpServer.
 */

import { registerAppTool } from "@modelcontextprotocol/ext-apps/server";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { DiagnosticResult } from "../../core/diagnostics/types.js";
import {
  cancelTaskCore,
  checkTaskStatusSummaryCore,
  listTaskHistoryCore,
  type TaskHistoryItem,
} from "../../core/tasks.js";
import { agentBuildDiagnose } from "../../tools/agent.js";
import {
  buildProject,
  checkProject,
  cleanProject,
  runTests,
} from "../../tools/build.js";
import type { StructuredBuildErrorJSON } from "../../types.js";
import {
  getCommandHistory,
  type CommandRecord,
} from "../../utils/command-registry.js";
import { PlatformIOError } from "../../utils/errors.js";
import { hardwareLockManager } from "../../utils/lock-manager.js";
import { killAllTrackedProcesses } from "../../utils/process-manager.js";
import { getWorkspaces } from "../../utils/workspace-registry.js";
import { dispatchAgyTool } from "../dispatch.js";
import { UI_URIS } from "../resources.js";
import { buildAgyToolResult } from "../result.js";

// Maximum number of known workspaces queried in zero-arg global task summaries.
const MAX_GLOBAL_WORKSPACES = 10;

// Maximum counts and character budgets for bounded model-facing text summaries.
const MAX_ACTION_ITEMS = 4;
const MAX_EVIDENCE_LINES = 5;
const MAX_FALLBACK_OUTPUT_LINES = 4;
const MAX_EVIDENCE_LINE_CHARS = 240;
const MAX_TASK_OUTPUT_TAIL_LINES = 8;
const MAX_TASK_OUTPUT_TAIL_CHARS = 1200;
const MAX_TASK_HISTORY_ITEMS = 15;
const MAX_HISTORY_ERROR_CHARS = 160;

/**
 * Zod raw input shape accepted by `pio_build`.
 */
export const PioBuildInputSchema = {
  projectDir: z.string().min(1),
  environment: z.string().optional(),
  verbose: z.boolean().optional(),
  background: z.boolean().optional(),
  jobs: z.number().int().min(1).max(1024).optional(),
  forceExecution: z.boolean().optional(),
};

/**
 * Zod raw input shape accepted by `pio_clean`.
 */
export const PioCleanInputSchema = {
  projectDir: z.string().min(1),
  environment: z.string().optional(),
  full: z.boolean().optional(),
  background: z.boolean().optional(),
};

/**
 * Zod raw input shape accepted by `pio_check`.
 */
export const PioCheckInputSchema = {
  projectDir: z.string().min(1),
  environment: z.string().optional(),
  severity: z.enum(["low", "medium", "high"]).optional(),
  pattern: z.string().optional(),
  tool: z.string().optional(),
  skipPackages: z.boolean().optional(),
  jsonOutput: z.boolean().optional(),
  background: z.boolean().optional(),
};

/**
 * Zod raw input shape accepted by `pio_test`.
 */
export const PioTestInputSchema = {
  projectDir: z.string().min(1),
  environment: z.string().optional(),
  filter: z.string().optional(),
  ignore: z.string().optional(),
  compileOnly: z.boolean().optional(),
  withoutBuilding: z.boolean().optional(),
  withoutUploading: z.boolean().optional(),
  port: z.string().optional(),
  verbose: z.boolean().optional(),
  background: z.boolean().optional(),
};

/**
 * Zod raw input shape accepted by `pio_task_status`.
 */
export const PioTaskStatusInputSchema = {
  projectDir: z.string().optional(),
  taskId: z.string().optional(),
  limit: z.number().int().min(1).max(100).optional(),
  status: z.enum(["running", "success", "error", "terminated"]).optional(),
};

/**
 * Zod raw input shape accepted by `pio_task_control`.
 */
export const PioTaskControlInputSchema = {
  action: z.enum(["cancel_task", "release_lock", "reset_server"]),
  projectDir: z.string().optional(),
  taskId: z.string().optional(),
  sessionId: z.string().optional(),
};

/**
 * Normalized build outcome shape accepted by `formatBuildModelText`.
 */
interface BuildModelTextInput {
  success?: boolean; // Whether the build completed without errors
  status?: string; // Execution status token (e.g., "running" for background builds)
  taskId?: string; // Background task identifier when dispatched asynchronously
  environment?: string; // Resolved PlatformIO environment name
  cacheHit?: boolean; // True when served from the content-hash build cache
  ramUsageBytes?: number; // Total RAM usage in bytes
  flashUsageBytes?: number; // Total Flash usage in bytes
  firmwarePath?: string; // Path to the compiled firmware binary
  rawLogPath?: string; // Path to the raw build log file
  logPaths?: string[]; // Additional associated log paths
  nextSteps?: string[]; // Recommended follow-up actions
  errors?: string[]; // Legacy flat error lines
  structuredErrors?: StructuredBuildErrorJSON[]; // Categorized build errors with file/line
  output?: string; // Raw compiler output when available
  diagnostic?: DiagnosticResult; // Structured diagnostic summary and evidence
}

/**
 * Normalized single-task summary shape accepted by `formatTaskDetailModelText`.
 */
interface TaskDetailSummaryInput {
  taskId?: string; // Resolved command or task identifier
  status: string; // Current task status (e.g., "running", "success", "failed")
  type: string; // Task category (e.g., "build", "upload", "monitor", "unknown")
  logPath?: string; // Primary log path for the task
  logPaths?: string[]; // All associated log paths
  output?: string; // Tail of the captured task output or error message
  raw?: {
    diagnostic?: DiagnosticResult; // Optional structured diagnostic attached to the task
  }; // Underlying checkTaskStatus payload
}

/**
 * Deduplicates non-empty trimmed strings while preserving insertion order.
 *
 * @param values - Candidate strings, possibly nullish or duplicated.
 * @returns Unique non-empty trimmed strings in first-seen order.
 */
function collectUniqueStrings(
  values: ReadonlyArray<string | null | undefined>,
): string[] {
  const seen = new Set<string>();
  const unique: string[] = [];
  for (const raw of values) {
    if (typeof raw !== "string") continue;
    const trimmed = raw.trim();
    if (trimmed.length === 0 || seen.has(trimmed)) continue;
    seen.add(trimmed);
    unique.push(trimmed);
  }
  return unique;
}

/**
 * Collapses whitespace runs to single spaces and bounds a line to `maxChars`.
 *
 * @param text - Raw text string to normalize.
 * @param maxChars - Maximum character budget for the resulting line.
 * @returns Single-line string capped at `maxChars` characters.
 */
function truncateLine(
  text: string,
  maxChars: number = MAX_EVIDENCE_LINE_CHARS,
): string {
  const normalized = text.replace(/\s+/g, " ").trim();
  if (normalized.length <= maxChars) {
    return normalized;
  }
  if (maxChars <= 3) {
    return normalized.slice(0, Math.max(0, maxChars));
  }
  return `${normalized.slice(0, maxChars - 3)}...`;
}

/**
 * Collects up to `maxItems` unique non-empty lines, each bounded to `maxChars`.
 *
 * @param items - Optional array of candidate text entries.
 * @param maxItems - Maximum number of entries to keep.
 * @param maxChars - Maximum character length per entry.
 * @returns Deduplicated, bounded list of non-empty lines.
 */
function collectBoundedLines(
  items: ReadonlyArray<string | null | undefined> | undefined,
  maxItems: number,
  maxChars: number,
): string[] {
  if (!items || items.length === 0) {
    return [];
  }
  return collectUniqueStrings(items)
    .slice(0, maxItems)
    .map((line) => truncateLine(line, maxChars));
}

/**
 * Formats deduplicated log paths into a `Log:` or `Logs:` summary line.
 *
 * @param paths - Candidate log file paths.
 * @returns Formatted log line, or `undefined` when no valid paths exist.
 */
function formatLogLine(
  paths: ReadonlyArray<string | null | undefined>,
): string | undefined {
  const unique = collectUniqueStrings(paths);
  if (unique.length === 0) {
    return undefined;
  }
  return unique.length === 1
    ? `Log: ${unique[0]}`
    : `Logs: ${unique.join(", ")}`;
}

/**
 * Appends a labeled section of indented bullets (or a single-line summary when
 * `singleLabel` is provided and exactly one item exists).
 *
 * @param lines - Output line accumulator mutated in place.
 * @param label - Plural section header label (e.g., `"Actions"` or `"Evidence"`).
 * @param items - Pre-normalized items to render.
 * @param singleLabel - Optional singular prefix used when `items.length === 1`.
 */
function appendBulletSection(
  lines: string[],
  label: string,
  items: ReadonlyArray<string>,
  singleLabel?: string,
): void {
  if (items.length === 0) {
    return;
  }
  if (items.length === 1 && singleLabel) {
    lines.push(`${singleLabel}: ${items[0]}`);
    return;
  }
  lines.push(`${label}:`);
  for (const item of items) {
    lines.push(`  - ${item}`);
  }
}

/**
 * Extracts up to `MAX_EVIDENCE_LINES` bounded failure evidence lines using the
 * priority cascade: `diagnostic.evidence` -> `structuredErrors` -> `errors` ->
 * trailing lines of `output`.
 *
 * @param result - Normalized build outcome payload.
 * @returns Ordered list of bounded evidence strings.
 */
function extractBuildEvidence(result: BuildModelTextInput): string[] {
  const fromDiagnostic = collectBoundedLines(
    result.diagnostic?.evidence,
    MAX_EVIDENCE_LINES,
    MAX_EVIDENCE_LINE_CHARS,
  );
  if (fromDiagnostic.length > 0) {
    return fromDiagnostic;
  }

  if (result.structuredErrors && result.structuredErrors.length > 0) {
    const formattedErrors = result.structuredErrors.map((err) => {
      const location = err.file
        ? err.line !== undefined
          ? `${err.file}:${err.line}`
          : err.file
        : "";
      return location ? `${location} ${err.message}` : err.message;
    });
    const fromStructured = collectBoundedLines(
      formattedErrors,
      MAX_EVIDENCE_LINES,
      MAX_EVIDENCE_LINE_CHARS,
    );
    if (fromStructured.length > 0) {
      return fromStructured;
    }
  }

  const fromErrors = collectBoundedLines(
    result.errors,
    MAX_EVIDENCE_LINES,
    MAX_EVIDENCE_LINE_CHARS,
  );
  if (fromErrors.length > 0) {
    return fromErrors;
  }

  if (!result.output) {
    return [];
  }

  return result.output
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .slice(-MAX_FALLBACK_OUTPUT_LINES)
    .map((line) => truncateLine(line, MAX_EVIDENCE_LINE_CHARS));
}

/**
 * Formats model-facing `text` for both background/raw (`buildProject`) and
 * foreground diagnosed (`agentBuildDiagnose`) `pio_build` results.
 *
 * @param result - Build result returned by `buildProject` or `agentBuildDiagnose`.
 * @param requestedEnvironment - Caller-supplied environment fallback.
 * @returns Multi-line summary containing status, artifacts, logs, actions, and evidence.
 */
function formatBuildModelText(
  result: BuildModelTextInput,
  requestedEnvironment?: string,
): string {
  const resolvedEnv =
    result.environment?.trim() || requestedEnvironment?.trim();

  if (result.status === "running") {
    const taskId = result.taskId?.trim() || "unknown";
    const lines: string[] = [
      `Build started in background (taskId: ${taskId}${resolvedEnv ? `, environment: ${resolvedEnv}` : ""}).`,
    ];
    const logLine = formatLogLine([
      result.rawLogPath,
      result.diagnostic?.rawLogPath,
      ...(result.logPaths ?? []),
    ]);
    if (logLine) {
      lines.push(logLine);
    }
    lines.push(
      result.taskId?.trim()
        ? `Action: Poll pio_task_status with taskId="${result.taskId.trim()}" to inspect progress and logs.`
        : "Action: Poll pio_task_status to inspect progress and logs.",
    );
    return lines.join("\n");
  }

  const succeeded = Boolean(result.success);
  const envName = resolvedEnv || "default";
  const envLabel =
    result.cacheHit === true ? `${envName}, cache hit` : envName;
  const diagSummary = result.diagnostic?.summary?.trim();
  const errorType = !succeeded
    ? result.diagnostic?.errorType?.trim()
    : undefined;

  let headline = `Build ${succeeded ? "succeeded" : "failed"} (${envLabel})`;
  if (diagSummary) {
    const typeTag =
      errorType && !diagSummary.includes(errorType) ? ` [${errorType}]` : "";
    headline = `${headline}${typeTag}: ${diagSummary}`;
  } else if (errorType) {
    headline = `${headline} [${errorType}].`;
  } else {
    headline = `${headline}.`;
  }

  const lines: string[] = [headline];

  const usageParts: string[] = [];
  if (result.ramUsageBytes !== undefined) {
    usageParts.push(`RAM: ${result.ramUsageBytes} bytes`);
  }
  if (result.flashUsageBytes !== undefined) {
    usageParts.push(`Flash: ${result.flashUsageBytes} bytes`);
  }
  if (usageParts.length > 0) {
    lines.push(usageParts.join(" | "));
  }

  if (result.firmwarePath?.trim()) {
    lines.push(`Firmware: ${result.firmwarePath.trim()}`);
  }

  const logLine = formatLogLine([
    result.rawLogPath,
    result.diagnostic?.rawLogPath,
    ...(result.logPaths ?? []),
  ]);
  if (logLine) {
    lines.push(logLine);
  }

  const actions = collectBoundedLines(
    [result.diagnostic?.recommendedAction, ...(result.nextSteps ?? [])],
    MAX_ACTION_ITEMS,
    MAX_EVIDENCE_LINE_CHARS,
  );
  appendBulletSection(lines, "Actions", actions, "Action");

  if (!succeeded) {
    const evidence = extractBuildEvidence(result);
    appendBulletSection(lines, "Evidence", evidence);
  }

  return lines.join("\n");
}

/**
 * Extracts a bounded tail of non-empty lines from raw task output, preserving the
 * newest lines within both line-count and character budgets.
 *
 * @param output - Raw task stdout/stderr or error string.
 * @param maxLines - Maximum number of trailing lines to keep.
 * @param maxChars - Maximum total character budget across kept lines.
 * @returns Chronologically ordered trailing non-empty lines.
 */
function extractBoundedOutputTail(
  output: string | undefined,
  maxLines: number = MAX_TASK_OUTPUT_TAIL_LINES,
  maxChars: number = MAX_TASK_OUTPUT_TAIL_CHARS,
): string[] {
  if (!output) {
    return [];
  }
  const nonEmpty = output
    .split(/\r?\n/)
    .map((line) => line.trimEnd())
    .filter((line) => line.trim().length > 0);
  if (nonEmpty.length === 0) {
    return [];
  }

  const recent = nonEmpty.slice(-maxLines);
  const kept: string[] = [];
  let usedChars = 0;

  for (let i = recent.length - 1; i >= 0; i--) {
    const line = recent[i]!;
    const separatorCost = kept.length > 0 ? 1 : 0;
    if (usedChars + separatorCost + line.length <= maxChars) {
      kept.unshift(line);
      usedChars += separatorCost + line.length;
      continue;
    }
    if (kept.length === 0) {
      const budget = Math.max(1, maxChars - 3);
      kept.unshift(
        maxChars > 3 ? `...${line.slice(-budget)}` : line.slice(-maxChars),
      );
    }
    break;
  }

  return kept;
}

/**
 * Formats model-facing `text` for `pio_task_status` `mode: "task"` responses.
 *
 * @param summary - Single-task status summary returned by `checkTaskStatusSummaryCore`.
 * @param fallbackTaskId - Explicit taskId requested by the caller.
 * @returns Multi-line task summary with logs, diagnostics, output tail, and hints.
 */
function formatTaskDetailModelText(
  summary: TaskDetailSummaryInput,
  fallbackTaskId: string,
): string {
  const taskId = summary.taskId?.trim() || fallbackTaskId;
  const diagnostic = summary.raw?.diagnostic;
  const normalizedStatus = summary.status.toLowerCase();
  const isFailure = diagnostic
    ? !diagnostic.success
    : normalizedStatus === "error" ||
      normalizedStatus === "failed" ||
      normalizedStatus === "terminated";
  const diagSummary = diagnostic?.summary?.trim();
  const errorType = isFailure ? diagnostic?.errorType?.trim() : undefined;
  const errorTypeSuffix =
    errorType && (!diagSummary || !diagSummary.includes(errorType))
      ? ` [${errorType}]`
      : "";

  const lines: string[] = [
    `Task ${taskId} (${summary.type}): ${summary.status}${errorTypeSuffix}`,
  ];

  const logLine = formatLogLine([
    summary.logPath,
    ...(summary.logPaths ?? []),
    diagnostic?.rawLogPath,
  ]);
  if (logLine) {
    lines.push(logLine);
  }

  if (diagSummary) {
    lines.push(
      `Diagnostic: ${truncateLine(diagSummary, MAX_EVIDENCE_LINE_CHARS)}`,
    );
  }

  const diagAction = diagnostic?.recommendedAction?.trim();
  if (diagAction) {
    lines.push(`Action: ${truncateLine(diagAction, MAX_EVIDENCE_LINE_CHARS)}`);
  }

  const evidence = collectBoundedLines(
    diagnostic?.evidence,
    MAX_EVIDENCE_LINES,
    MAX_EVIDENCE_LINE_CHARS,
  );
  appendBulletSection(lines, "Evidence", evidence);

  const tailLines = extractBoundedOutputTail(summary.output);
  if (tailLines.length === 1) {
    lines.push(`Output: ${tailLines[0]}`);
  } else if (tailLines.length > 1) {
    lines.push("Output tail:");
    for (const line of tailLines) {
      lines.push(`  ${line}`);
    }
  }

  if (normalizedStatus === "running" && !diagAction) {
    lines.push(
      `Action: Poll pio_task_status with taskId="${taskId}" for updates or cancel via pio_task_control (action="cancel_task", taskId="${taskId}").`,
    );
  }

  return lines.join("\n");
}

/**
 * Formats up to `maxItems` compact task history lines shared by `pio_task_status`
 * `mode: "history"` and `mode: "global"`.
 *
 * @param tasks - Ordered list of task history items.
 * @param maxItems - Maximum number of task entries rendered before truncation notice.
 * @returns Formatted bullet lines and optional overflow notice.
 */
function formatTaskHistoryLines(
  tasks: ReadonlyArray<TaskHistoryItem>,
  maxItems: number = MAX_TASK_HISTORY_ITEMS,
): string[] {
  const lines: string[] = [];
  const visible = tasks.slice(0, maxItems);

  for (const task of visible) {
    const metaParts: string[] = [];
    if (task.exitCode !== undefined) {
      metaParts.push(`exit=${task.exitCode}`);
    }
    if (task.port) {
      metaParts.push(`port=${task.port}`);
    }
    if (task.startedAt) {
      metaParts.push(`startedAt=${task.startedAt}`);
    }
    if (task.logPaths?.[0]) {
      metaParts.push(`log=${task.logPaths[0]}`);
    }
    if (task.error?.trim()) {
      metaParts.push(
        `error=${JSON.stringify(truncateLine(task.error, MAX_HISTORY_ERROR_CHARS))}`,
      );
    }
    const suffix = metaParts.length > 0 ? ` | ${metaParts.join(", ")}` : "";
    lines.push(`- ${task.taskId} (${task.type}): ${task.status}${suffix}`);
  }

  if (tasks.length > maxItems) {
    lines.push(`... and ${tasks.length - maxItems} more task(s).`);
  }

  return lines;
}

function commandsToHistoryItems(
  commands: CommandRecord[],
  statusFilter?: "running" | "success" | "error" | "terminated",
): TaskHistoryItem[] {
  return commands
    .flatMap((command) =>
      (command.tasks ?? []).map((task) => ({
        commandId: command.id,
        taskId: task.taskId,
        type: task.type,
        status: task.status,
        startedAt: new Date(command.timestamp).toISOString(),
        port: task.port,
        exitCode: task.exitCode,
        logPaths: task.logPaths ?? [],
        error: task.error,
      })),
    )
    .filter((item) => !statusFilter || item.status === statusFilter);
}

/**
 * Registers `pio_build`, `pio_clean`, `pio_check`, `pio_test`,
 * `pio_task_status`, and `pio_task_control`.
 *
 * @param server - High-level McpServer instance.
 */
export function registerBuildTools(server: McpServer): void {
  registerAppTool(
    server,
    "pio_build",
    {
      title: "Build Project",
      description:
        "Compile a PlatformIO firmware project. Standard foreground builds return structured diagnostics; background, jobs, or forceExecution runs delegate to buildProject.",
      inputSchema: PioBuildInputSchema,
      annotations: {
        title: "Build Project",
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: true,
      },
      _meta: {
        ui: { resourceUri: UI_URIS.diagnostics },
      },
    },
    async (args) =>
      dispatchAgyTool(
        "pio_build",
        args.projectDir,
        async (ctx) => {
          const projectDir = ctx.projectDir!;
          const useRawBuild =
            args.background === true ||
            args.jobs !== undefined ||
            args.forceExecution === true;

          if (useRawBuild) {
            const result = await buildProject(
              projectDir,
              args.environment,
              args.verbose,
              args.background,
              {
                jobs: args.jobs,
                forceExecution: args.forceExecution,
              },
            );
            const summary = formatBuildModelText(result, args.environment);

            return buildAgyToolResult({
              widget: "pipeline",
              text: summary,
              structuredContent: {
                widget: "pipeline",
                projectDir,
                ...result,
                operation: "build",
              },
            });
          }

          const result = await agentBuildDiagnose(
            projectDir,
            args.environment,
            args.verbose,
            false,
          );
          return buildAgyToolResult({
            widget: "pipeline",
            text: formatBuildModelText(result, args.environment),
            structuredContent: {
              widget: "pipeline",
              ...result,
              operation: "build",
            },
          });
        },
        {
          argsSummary: {
            projectDir: args.projectDir,
            ...(args.environment ? { environment: args.environment } : {}),
            ...(args.verbose !== undefined ? { verbose: args.verbose } : {}),
            ...(args.background !== undefined
              ? { background: args.background }
              : {}),
            ...(args.jobs !== undefined ? { jobs: args.jobs } : {}),
            ...(args.forceExecution !== undefined
              ? { forceExecution: args.forceExecution }
              : {}),
          },
        },
      ),
  );

  server.registerTool(
    "pio_clean",
    {
      title: "Clean Build Artifacts",
      description:
        "Clean PlatformIO build artifacts and invalidate the content-hash build cache for a project.",
      inputSchema: PioCleanInputSchema,
      annotations: {
        title: "Clean Build Artifacts",
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async (args) =>
      dispatchAgyTool(
        "pio_clean",
        args.projectDir,
        async (ctx) => {
          const projectDir = ctx.projectDir!;
          const result = await cleanProject(projectDir, args.background, {
            environment: args.environment,
            full: args.full,
          });
          const summary =
            result.status === "running"
              ? `Clean started in background (taskId: ${result.taskId ?? "unknown"}).`
              : (result.message ??
                `Clean ${result.success ? "succeeded" : "failed"} for ${projectDir}.`);

          return buildAgyToolResult({
            text: summary,
            structuredContent: {
              projectDir,
              ...result,
            },
          });
        },
        {
          argsSummary: {
            projectDir: args.projectDir,
            ...(args.environment ? { environment: args.environment } : {}),
            ...(args.full !== undefined ? { full: args.full } : {}),
            ...(args.background !== undefined
              ? { background: args.background }
              : {}),
          },
        },
      ),
  );

  server.registerTool(
    "pio_task_status",
    {
      title: "Task Status & History",
      description:
        "Inspect background task progress/logs by taskId, list project task history by projectDir, or summarize global and workspace task histories when called with {}.",
      inputSchema: PioTaskStatusInputSchema,
      annotations: {
        title: "Task Status & History",
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async (args) => {
      const explicitDir =
        args?.projectDir && args.projectDir.trim().length > 0
          ? args.projectDir
          : undefined;
      const explicitTaskId =
        args?.taskId && args.taskId.trim().length > 0
          ? args.taskId.trim()
          : undefined;

      return dispatchAgyTool(
        "pio_task_status",
        explicitDir,
        async (ctx) => {
          if (explicitTaskId) {
            const summary = await checkTaskStatusSummaryCore({
              taskId: explicitTaskId,
              projectDir: ctx.projectDir,
            });
            return buildAgyToolResult({
              text: formatTaskDetailModelText(summary, explicitTaskId),
              structuredContent: {
                mode: "task",
                ...summary,
              },
            });
          }

          if (ctx.projectDir) {
            const history = await listTaskHistoryCore({
              projectDir: ctx.projectDir,
              limit: args?.limit,
              status: args?.status,
            });
            const filterSuffix = args?.status
              ? ` (status=${args.status})`
              : "";
            const textLines = [
              `Found ${history.tasks.length} task(s) in ${ctx.projectDir}${filterSuffix}.`,
              ...formatTaskHistoryLines(history.tasks),
            ];
            return buildAgyToolResult({
              text: textLines.join("\n"),
              structuredContent: {
                mode: "history",
                projectDir: ctx.projectDir,
                ...history,
              },
            });
          }

          const limit = Math.min(100, Math.max(1, args?.limit ?? 20));
          const merged = new Map<string, TaskHistoryItem>();

          try {
            for (const item of commandsToHistoryItems(
              getCommandHistory(),
              args?.status,
            )) {
              merged.set(`${item.commandId}:${item.taskId}`, item);
            }
          } catch {
            // Global history read is best-effort for zero-arg summaries.
          }

          let workspaces: string[] = [];
          try {
            workspaces = (await getWorkspaces()).slice(0, MAX_GLOBAL_WORKSPACES);
          } catch {
            workspaces = [];
          }

          for (const ws of workspaces) {
            try {
              const wsHistory = await listTaskHistoryCore({
                projectDir: ws,
                limit,
                status: args?.status,
              });
              for (const item of wsHistory.tasks) {
                merged.set(`${item.commandId}:${item.taskId}`, item);
              }
            } catch {
              // Skip unreadable workspace registries without failing summary.
            }
          }

          const tasks = Array.from(merged.values())
            .sort(
              (left, right) =>
                new Date(right.startedAt).getTime() -
                new Date(left.startedAt).getTime(),
            )
            .slice(0, limit);

          const filterSuffix = args?.status ? ` (status=${args.status})` : "";
          const textLines = [
            `Global summary: ${tasks.length} recent task(s) across ${workspaces.length} known workspace(s)${filterSuffix}.`,
          ];
          if (workspaces.length > 0) {
            textLines.push(`Workspaces: ${workspaces.join(", ")}`);
          }
          textLines.push(...formatTaskHistoryLines(tasks));

          return buildAgyToolResult({
            text: textLines.join("\n"),
            structuredContent: {
              mode: "global",
              tasks,
              workspaces,
              observedAt: new Date().toISOString(),
            },
          });
        },
        {
          argsSummary: {
            ...(explicitDir ? { projectDir: explicitDir } : {}),
            ...(explicitTaskId ? { taskId: explicitTaskId } : {}),
            ...(args?.limit !== undefined ? { limit: args.limit } : {}),
            ...(args?.status ? { status: args.status } : {}),
          },
        },
      );
    },
  );

  server.registerTool(
    "pio_task_control",
    {
      title: "Control Tasks & Hardware Locks",
      description:
        "Cancel a running background task, release a hardware lock session, or perform emergency server/process reset.",
      inputSchema: PioTaskControlInputSchema,
      annotations: {
        title: "Control Tasks & Hardware Locks",
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async (args) => {
      const explicitDir =
        args.projectDir && args.projectDir.trim().length > 0
          ? args.projectDir
          : undefined;

      return dispatchAgyTool(
        "pio_task_control",
        explicitDir,
        async (ctx) => {
          if (args.action === "cancel_task") {
            const taskId = args.taskId?.trim();
            if (!taskId) {
              throw new PlatformIOError(
                "taskId is required when action is 'cancel_task'.",
                "TASK_ID_REQUIRED",
              );
            }
            const result = await cancelTaskCore({
              taskId,
              projectDir: ctx.projectDir,
            });
            return buildAgyToolResult({
              text: `Task ${result.taskId}: ${result.status} (processTerminated=${result.processTerminated}).`,
              structuredContent: {
                action: args.action,
                ...result,
              },
            });
          }

          if (args.action === "release_lock") {
            const previousLockState = hardwareLockManager.getLockStatus();
            const targetSession =
              args.sessionId?.trim() || previousLockState.sessionId;
            if (targetSession) {
              hardwareLockManager.releaseLock(targetSession);
            }
            const lockState = hardwareLockManager.getLockStatus();
            const released = previousLockState.isLocked && !lockState.isLocked;
            return buildAgyToolResult({
              text: released
                ? `Released hardware lock (${previousLockState.sessionId ?? "unknown"}).`
                : lockState.isLocked
                  ? `Hardware lock remains held by ${lockState.sessionId ?? "unknown"}.`
                  : "Hardware lock was already unlocked.",
              structuredContent: {
                action: args.action,
                previousLockState,
                lockState,
                released,
              },
            });
          }

          await killAllTrackedProcesses(ctx.projectDir);
          const previousLockState = hardwareLockManager.getLockStatus();
          if (previousLockState.isLocked && previousLockState.sessionId) {
            hardwareLockManager.releaseLock(previousLockState.sessionId);
          }
          const lockState = hardwareLockManager.getLockStatus();

          return buildAgyToolResult({
            text: `Reset tracked processes${ctx.projectDir ? ` for ${ctx.projectDir}` : ""} and cleared active lock.`,
            structuredContent: {
              action: args.action,
              projectDir: ctx.projectDir ?? null,
              previousLockState,
              lockState,
              reset: true,
            },
          });
        },
        {
          argsSummary: {
            action: args.action,
            ...(explicitDir ? { projectDir: explicitDir } : {}),
            ...(args.taskId ? { taskId: args.taskId } : {}),
            ...(args.sessionId ? { sessionId: args.sessionId } : {}),
          },
        },
      );
    },
  );

  server.registerTool(
    "pio_check",
    {
      title: "Static Code Analysis",
      description:
        "Run PlatformIO static code analysis (cppcheck/clang-tidy) on a project and return structured defect reports.",
      inputSchema: PioCheckInputSchema,
      annotations: {
        title: "Static Code Analysis",
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: true,
      },
    },
    async (args) =>
      dispatchAgyTool(
        "pio_check",
        args.projectDir,
        async (ctx) => {
          const projectDir = ctx.projectDir!;
          const result = await checkProject(
            projectDir,
            args.environment,
            args.background,
            {
              severity: args.severity,
              pattern: args.pattern,
              tool: args.tool,
              skipPackages: args.skipPackages,
              jsonOutput: args.jsonOutput ?? true,
            },
          );

          const summary =
            result.status === "running"
              ? `Static analysis started in background (taskId: ${result.taskId ?? "unknown"}).`
              : `Static check ${result.success ? "passed" : "found issues"} (${result.environment ?? args.environment ?? "default"}).`;

          return buildAgyToolResult({
            text: summary,
            structuredContent: {
              projectDir,
              ...result,
            },
          });
        },
        {
          argsSummary: {
            projectDir: args.projectDir,
            ...(args.environment ? { environment: args.environment } : {}),
            ...(args.severity ? { severity: args.severity } : {}),
            ...(args.pattern ? { pattern: args.pattern } : {}),
            ...(args.tool ? { tool: args.tool } : {}),
            ...(args.skipPackages !== undefined
              ? { skipPackages: args.skipPackages }
              : {}),
            ...(args.jsonOutput !== undefined
              ? { jsonOutput: args.jsonOutput }
              : {}),
            ...(args.background !== undefined
              ? { background: args.background }
              : {}),
          },
        },
      ),
  );

  registerAppTool(
    server,
    "pio_test",
    {
      title: "Run Firmware Unit Tests",
      description:
        "Compile and run PlatformIO native or on-device unit tests, with optional compile-only, filter, ignore, and port controls.",
      inputSchema: PioTestInputSchema,
      annotations: {
        title: "Run Firmware Unit Tests",
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: false,
      },
      _meta: {
        ui: { resourceUri: UI_URIS.diagnostics },
      },
    },
    async (args) =>
      dispatchAgyTool(
        "pio_test",
        args.projectDir,
        async (ctx) => {
          const projectDir = ctx.projectDir!;
          const result = await runTests(
            projectDir,
            args.environment,
            args.background,
            args.compileOnly,
            {
              filter: args.filter,
              ignore: args.ignore,
              withoutUploading: args.withoutUploading,
              withoutBuilding: args.withoutBuilding,
              uploadPort: args.port,
              verbose: args.verbose,
            },
          );

          const summary =
            result.status === "running"
              ? `Unit tests started in background (taskId: ${result.taskId ?? "unknown"}).`
              : `Tests ${result.success ? "passed" : "failed"} (${result.environment ?? args.environment ?? "default"}).`;

          return buildAgyToolResult({
            widget: "pipeline",
            text: summary,
            structuredContent: {
              widget: "pipeline",
              projectDir,
              ...result,
              operation: "test",
            },
          });
        },
        {
          argsSummary: {
            projectDir: args.projectDir,
            ...(args.environment ? { environment: args.environment } : {}),
            ...(args.filter ? { filter: args.filter } : {}),
            ...(args.ignore ? { ignore: args.ignore } : {}),
            ...(args.compileOnly !== undefined
              ? { compileOnly: args.compileOnly }
              : {}),
            ...(args.withoutBuilding !== undefined
              ? { withoutBuilding: args.withoutBuilding }
              : {}),
            ...(args.withoutUploading !== undefined
              ? { withoutUploading: args.withoutUploading }
              : {}),
            ...(args.port ? { port: args.port } : {}),
            ...(args.verbose !== undefined ? { verbose: args.verbose } : {}),
            ...(args.background !== undefined
              ? { background: args.background }
              : {}),
          },
        },
      ),
  );
}
