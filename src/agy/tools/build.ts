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

const MAX_GLOBAL_WORKSPACES = 10;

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
            const summary =
              result.status === "running"
                ? `Build started in background (taskId: ${result.taskId ?? "unknown"}).`
                : `Build ${result.success ? "succeeded" : "failed"} (${result.environment ?? args.environment ?? "default"}).`;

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
            text: `Build ${result.success ? "succeeded" : "failed"} (${result.environment}): ${result.diagnostic.summary}`,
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
              text: `Task ${summary.taskId ?? explicitTaskId} (${summary.type}): ${summary.status}`,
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
            return buildAgyToolResult({
              text: `Found ${history.tasks.length} task(s) in ${ctx.projectDir}.`,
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

          return buildAgyToolResult({
            text: `Global summary: ${tasks.length} recent task(s) across ${workspaces.length} known workspace(s).`,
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
