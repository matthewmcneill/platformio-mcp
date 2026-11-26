/**
 * Antigravity Optional Advanced Hardware & Debug Tools
 * Conditionally exposes `pio_debug` (backed directly by `src/core/debug/*`)
 * and `pio_run_target` (backed directly by `src/core/target-effects.ts` and
 * `buildTarget` in `src/tools/build.ts`) strictly when
 * `PIO_AGY_ENABLE_ADVANCED_TOOLS === "true"`.
 *
 * Never imports `src/tools/run-target.ts` or `src/adapters/*`.
 *
 * Provides:
 * - PioDebugInputSchema: Zod raw input shape for pio_debug.
 * - PioRunTargetInputSchema: Zod raw input shape for pio_run_target.
 * - AdvancedToolsHandle: Lifecycle handle returned by registerAdvancedTools.
 * - isAdvancedToolsEnabled: Checks `PIO_AGY_ENABLE_ADVANCED_TOOLS === "true"`.
 * - registerAdvancedTools: Registers `pio_debug` and `pio_run_target` on McpServer.
 */

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { DebugClientSessions } from "../../core/debug/debug-client-sessions.js";
import { startLocalPreparedDebugger } from "../../core/debug/debug-local-startup.js";
import { resolveOperatorRemoteDebugBinding } from "../../core/debug/debug-operator-binding.js";
import { DebugPreparationCache } from "../../core/debug/debug-preparation-cache.js";
import { startRemotePreparedDebugger } from "../../core/debug/debug-remote-startup.js";
import { withDebugProbeDiscovery } from "../../core/devices/debug-probe-discovery.js";
import {
  classifyTargetEffects,
  dispatchAuthorizedTarget,
} from "../../core/target-effects.js";
import { resolveTarget } from "../../core/target-resolution.js";
import { buildTarget } from "../../tools/build.js";
import { PlatformIOError } from "../../utils/errors.js";
import { hardwareLockManager } from "../../utils/lock-manager.js";
import { dispatchAgyTool } from "../dispatch.js";
import { buildAgyToolResult } from "../result.js";

const DEFAULT_DEBUG_START_TIMEOUT_MS = 90_000;
const DEFAULT_DEBUG_CMD_TIMEOUT_MS = 30_000;

/**
 * Zod raw input shape accepted by `pio_debug`.
 */
export const PioDebugInputSchema = {
  action: z.enum(["start", "cmd", "list", "stop"]),
  projectDir: z.string().optional(),
  environment: z.string().optional(),
  sessionId: z.string().optional(),
  command: z.string().optional(),
  load: z.boolean().optional(),
  timeoutMs: z.number().int().min(1).max(600000).optional(),
  processOnly: z.boolean().optional(),
};

/**
 * Zod raw input shape accepted by `pio_run_target`.
 */
export const PioRunTargetInputSchema = {
  projectDir: z.string().min(1),
  target: z.string().min(1),
  environment: z.string().optional(),
  port: z.string().optional(),
  verbose: z.boolean().optional(),
};

/**
 * Cleanup handle returned by `registerAdvancedTools` for server shutdown.
 */
export interface AdvancedToolsHandle {
  dispose: () => Promise<void>; // Closes preparation cache and active debugger sessions
}

/**
 * Returns true when optional advanced tools (`pio_debug`, `pio_run_target`) are enabled.
 *
 * @returns True strictly when `process.env.PIO_AGY_ENABLE_ADVANCED_TOOLS === "true"`.
 */
export function isAdvancedToolsEnabled(): boolean {
  return process.env.PIO_AGY_ENABLE_ADVANCED_TOOLS === "true";
}

/**
 * Registers the optional `pio_debug` and `pio_run_target` tools on `server`
 * and returns a `dispose` handle closing all owned debugger sessions on shutdown.
 *
 * @param server - High-level McpServer instance.
 * @returns Handle whose `dispose()` shuts down preparation checkpoints and debug sessions.
 */
export function registerAdvancedTools(server: McpServer): AdvancedToolsHandle {
  const debugSessions = new DebugClientSessions();
  const preparationCache = new DebugPreparationCache();

  server.registerTool(
    "pio_debug",
    {
      title: "Hardware Debugger (Advanced)",
      description:
        "Manage supervised PlatformIO GDB hardware debugging sessions (start, cmd, list, stop).",
      inputSchema: PioDebugInputSchema,
      annotations: {
        title: "Hardware Debugger (Advanced)",
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    async (args) => {
      const explicitDir =
        args.projectDir && args.projectDir.trim().length > 0
          ? args.projectDir
          : undefined;
      const sessionProjectDir =
        !explicitDir && args.sessionId
          ? debugSessions
              .list()
              .find((row) => row.session_id === args.sessionId?.trim())
              ?.project_dir
          : undefined;

      return dispatchAgyTool(
        "pio_debug",
        explicitDir ?? sessionProjectDir,
        async (ctx) => {
          if (args.action === "list") {
            const sessions = debugSessions.list();
            return buildAgyToolResult({
              text: `${sessions.length} active debugger session(s).`,
              structuredContent: {
                action: "list",
                count: sessions.length,
                sessions,
              },
            });
          }

          if (args.action === "start") {
            const projectDir = ctx.projectDir;
            if (!projectDir) {
              throw new PlatformIOError(
                "Provide a valid 'projectDir' to start a debugger session.",
                "DEBUG_PROJECT_REQUIRED",
              );
            }

            const caller = { actor: "agent" as const };
            const load = args.load ?? true;
            const timeoutMs = args.timeoutMs ?? DEFAULT_DEBUG_START_TIMEOUT_MS;
            const deadline = performance.now() + timeoutMs;
            const prepInput = {
              projectDir,
              ...(args.environment ? { environment: args.environment } : {}),
              load,
              timeoutMs,
            };

            const prepared = await preparationCache.prepare(prepInput, caller);
            const isRemote = prepared.configuration?.server === null;
            const sessionId = isRemote
              ? await startRemotePreparedDebugger(
                  debugSessions,
                  {
                    prepared,
                    binding: await resolveOperatorRemoteDebugBinding({
                      projectDir: prepared.projectDir,
                      environment: prepared.environment,
                      endpoint: prepared.configuration.port,
                    }),
                    timeoutMs,
                    deadline,
                  },
                  caller,
                )
              : await withDebugProbeDiscovery(
                  prepared.projectDir,
                  undefined,
                  caller,
                  (readInventory) =>
                    startLocalPreparedDebugger(
                      debugSessions,
                      {
                        prepared,
                        readInventory: async () =>
                          (await readInventory()).devices,
                        timeoutMs,
                        deadline,
                      },
                      caller,
                    ),
                );

            await preparationCache.forget(prepInput, caller).catch(() => {});
            const session = debugSessions
              .list()
              .find((row) => row.session_id === sessionId);

            return buildAgyToolResult({
              text: `Started debugger session ${sessionId} (${prepared.environment}).`,
              structuredContent: {
                action: "start",
                sessionId,
                projectDir: prepared.projectDir,
                environment: prepared.environment,
                load,
                session: session ?? null,
              },
            });
          }

          const sessionId = args.sessionId?.trim();
          if (!sessionId) {
            throw new PlatformIOError(
              "Provide 'sessionId' for debugger 'cmd' or 'stop' actions.",
              "DEBUG_SESSION_REQUIRED",
            );
          }

          if (args.action === "cmd") {
            const command = args.command?.trim();
            if (!command) {
              throw new PlatformIOError(
                "Provide a non-empty 'command' for debugger 'cmd' action.",
                "DEBUG_COMMAND_REQUIRED",
              );
            }
            const result = await debugSessions.command(
              sessionId,
              command,
              { actor: "agent" },
              args.timeoutMs ?? DEFAULT_DEBUG_CMD_TIMEOUT_MS,
            );
            return buildAgyToolResult({
              text: `Debugger command '${command}' completed for session ${sessionId} (result=${result.result?.class ?? "none"}).`,
              structuredContent: {
                action: "cmd",
                sessionId,
                command,
                result,
              },
            });
          }

          // action === "stop"
          const existing = debugSessions
            .list()
            .find((row) => row.session_id === sessionId);
          const processOnly = Boolean(
            args.processOnly || existing?.closed === true,
          );
          if (processOnly) {
            await debugSessions.stop(sessionId);
          } else {
            await debugSessions.resetRunAndStop(
              sessionId,
              { actor: "agent" },
              args.timeoutMs ?? DEFAULT_DEBUG_CMD_TIMEOUT_MS,
            );
          }

          return buildAgyToolResult({
            text: `Stopped debugger session ${sessionId} (processOnly=${processOnly}).`,
            structuredContent: {
              action: "stop",
              sessionId,
              processOnly,
              stopped: true,
            },
          });
        },
        {
          argsSummary: {
            action: args.action,
            ...(explicitDir ? { projectDir: explicitDir } : {}),
            ...(args.environment ? { environment: args.environment } : {}),
            ...(args.sessionId ? { sessionId: args.sessionId } : {}),
            ...(args.command ? { command: args.command } : {}),
            ...(args.load !== undefined ? { load: args.load } : {}),
            ...(args.processOnly !== undefined
              ? { processOnly: args.processOnly }
              : {}),
          },
        },
      );
    },
  );

  server.registerTool(
    "pio_run_target",
    {
      title: "Run Named PlatformIO Target",
      description:
        "Execute a named PlatformIO target (e.g. buildprog, buildfs, size, erase, upload, or custom target) with effect classification.",
      inputSchema: PioRunTargetInputSchema,
      annotations: {
        title: "Run Named PlatformIO Target",
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    async (args) =>
      dispatchAgyTool(
        "pio_run_target",
        args.projectDir,
        async (ctx) => {
          const projectDir = ctx.projectDir!;
          const classified = classifyTargetEffects(args.target);
          let resolvedEnv = args.environment?.trim() || undefined;
          let resolvedPort = args.port?.trim() || undefined;

          if (classified.deviceAccess === "write" && !resolvedPort) {
            try {
              const target = await resolveTarget({
                projectDir,
                environment: resolvedEnv,
              });
              if (target.port) {
                resolvedPort = target.port;
              }
              if (!resolvedEnv && target.environment) {
                resolvedEnv = target.environment;
              }
            } catch {
              // Allow targets that can resolve upload_port from platformio.ini natively.
            }
          }

          const result = await dispatchAuthorizedTarget(
            args.target,
            {
              projectDir,
              ...(resolvedEnv ? { environment: resolvedEnv } : {}),
              ...(resolvedPort ? { uploadPort: resolvedPort } : {}),
            },
            { actor: "agent", workspaceDir: projectDir },
            async (effects) => {
              const run = () =>
                buildTarget(
                  projectDir,
                  args.target,
                  resolvedEnv,
                  args.verbose,
                  resolvedPort ? { uploadPort: resolvedPort } : {},
                );
              if (effects.deviceAccess !== "none") {
                return hardwareLockManager.withImplicitLock(run);
              }
              return run();
            },
          );

          const isAsync =
            "status" in result &&
            (result as { status?: string }).status === "running";
          const summary = isAsync
            ? `Target '${args.target}' dispatched in background.`
            : `Target '${args.target}' (${classified.effect}) ${result.success ? "succeeded" : "failed"}.`;

          return buildAgyToolResult({
            text: summary,
            structuredContent: {
              target: args.target,
              effect: classified.effect,
              operation: classified.operation,
              projectDir,
              ...(resolvedEnv ? { environment: resolvedEnv } : {}),
              ...(resolvedPort ? { port: resolvedPort } : {}),
              ...result,
            },
          });
        },
        {
          argsSummary: {
            projectDir: args.projectDir,
            target: args.target,
            ...(args.environment ? { environment: args.environment } : {}),
            ...(args.port ? { port: args.port } : {}),
            ...(args.verbose !== undefined ? { verbose: args.verbose } : {}),
          },
        },
      ),
  );

  return {
    dispose: async () => {
      preparationCache.close();
      await debugSessions.close();
    },
  };
}
