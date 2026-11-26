/**
 * Antigravity Workbench Cockpit Tool
 * Exposes the `pio_workbench` model-facing MCP App tool anchored to the
 * `ui://pio-agy/cockpit/v1.html` resource and Antigravity `aux_pane`/`global`
 * entrypoints, returning a bounded snapshot of active workspace, tasks,
 * hardware devices, spoolers, lock custody, and persisted UI preferences.
 *
 * Provides:
 * - PioWorkbenchDeps: Dependencies injected into registerWorkbenchTool.
 * - PioWorkbenchInputSchema: Zod input shape for pio_workbench.
 * - registerWorkbenchTool: Registers `pio_workbench` on an McpServer instance.
 */

import { registerAppTool } from "@modelcontextprotocol/ext-apps/server";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { listDevices } from "../../tools/devices.js";
import { getSpoolerStates } from "../../tools/monitor.js";
import type { SerialDevice } from "../../types.js";
import { getCommandHistory, type CommandRecord } from "../../utils/command-registry.js";
import { hardwareLockManager } from "../../utils/lock-manager.js";
import { getWorkspaces } from "../../utils/workspace-registry.js";
import { dispatchAgyTool } from "../dispatch.js";
import { UI_URIS } from "../resources.js";
import { buildAgyToolResult } from "../result.js";
import type { EventTracker } from "../state/event-tracker.js";
import type { PrefsStore } from "../state/prefs-store.js";

const MAX_WORKBENCH_COMMANDS = 25;
const MAX_WORKBENCH_WORKSPACES = 50;

/**
 * Dependencies required by the `pio_workbench` tool handler.
 */
export interface PioWorkbenchDeps {
  tracker: EventTracker; // Started portalEvents tracker for revision and cached state
  prefsStore: PrefsStore; // Atomic UI preferences store
  deviceLister?: () => Promise<SerialDevice[]>; // Optional device scanner override
}

/**
 * Zod raw input shape accepted by `pio_workbench`.
 * Every field is optional so `{}` opens the workbench seamlessly.
 */
export const PioWorkbenchInputSchema = {
  projectDir: z.string().optional(),
  focus: z.enum(["tasks", "logs", "devices", "config"]).optional(),
  taskId: z.string().optional(),
};

function compactCommandRecord(record: CommandRecord): Record<string, unknown> {
  return {
    id: record.id,
    commandDesc: record.commandDesc,
    timestamp: record.timestamp,
    status: record.status,
    mcpToolName: record.mcpToolName,
    source: record.source,
    ...(record.error ? { error: record.error } : {}),
    tasks: (record.tasks ?? []).map((task) => ({
      taskId: task.taskId,
      type: task.type,
      status: task.status,
      ...(task.port ? { port: task.port } : {}),
      ...(task.exitCode !== undefined ? { exitCode: task.exitCode } : {}),
      ...(task.logPaths ? { logPaths: task.logPaths } : {}),
      ...(task.error ? { error: task.error } : {}),
    })),
  };
}

async function resolveWorkbenchDevices(
  tracker: EventTracker,
  deviceLister?: () => Promise<SerialDevice[]>,
): Promise<SerialDevice[]> {
  try {
    const scan = deviceLister ?? listDevices;
    return await scan();
  } catch {
    return tracker.getDevices();
  }
}

/**
 * Registers the `pio_workbench` MCP App tool on `server`.
 *
 * @param server - High-level McpServer instance.
 * @param deps - Injected tracker, prefsStore, and optional device scanner.
 */
export function registerWorkbenchTool(
  server: McpServer,
  deps: PioWorkbenchDeps,
): void {
  registerAppTool(
    server,
    "pio_workbench",
    {
      title: "PIO Workbench",
      description:
        "Open or inspect the PlatformIO Workbench cockpit snapshot, including active workspace, recent tasks, connected serial devices, active spoolers, and lock status.",
      inputSchema: PioWorkbenchInputSchema,
      annotations: {
        title: "PIO Workbench",
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      _meta: {
        ui: { resourceUri: UI_URIS.cockpit },
        "com.google.antigravity/ui": {
          entrypoints: [
            { type: "aux_pane", title: "PIO Workbench" },
            { type: "global", title: "PIO Workbench" },
          ],
        },
      },
    },
    async (args) => {
      const explicitDir =
        args?.projectDir && args.projectDir.trim().length > 0
          ? args.projectDir
          : undefined;

      return dispatchAgyTool(
        "pio_workbench",
        explicitDir,
        async (ctx) => {
          const prefs = deps.prefsStore.get();
          let workspaces: string[] = [];
          try {
            workspaces = (await getWorkspaces()).slice(
              0,
              MAX_WORKBENCH_WORKSPACES,
            );
          } catch {
            workspaces = [];
          }

          const savedWorkspace = prefs.activeWorkspace?.trim()
            ? prefs.activeWorkspace
            : undefined;
          const activeProjectDir =
            ctx.projectDir ??
            savedWorkspace ??
            deps.tracker.getLastWorkspaceDir() ??
            workspaces[0];

          const rawCommands = getCommandHistory(activeProjectDir);
          const commands = rawCommands
            .slice(-MAX_WORKBENCH_COMMANDS)
            .reverse()
            .map(compactCommandRecord);

          const devices = await resolveWorkbenchDevices(
            deps.tracker,
            deps.deviceLister,
          );
          const liveSpoolers = getSpoolerStates();
          const spoolers =
            Object.keys(liveSpoolers).length > 0
              ? liveSpoolers
              : deps.tracker.getSpoolerStates();
          const lockState = hardwareLockManager.getLockStatus();
          const revision = deps.tracker.getRevision();

          const summaryLines = [
            `PIO Workbench (${activeProjectDir ?? "no active workspace"})`,
            `Devices: ${devices.length} | Recent commands: ${commands.length} | Spoolers: ${Object.keys(spoolers).length} | Lock: ${lockState.isLocked ? `locked (${lockState.sessionId ?? "unknown"})` : "unlocked"}`,
            `Revision: ${revision}${args?.focus ? ` | Focus: ${args.focus}` : ""}${args?.taskId ? ` | Task: ${args.taskId}` : ""}`,
          ];

          return buildAgyToolResult({
            widget: "cockpit",
            text: summaryLines.join("\n"),
            structuredContent: {
              widget: "cockpit",
              activeProjectDir: activeProjectDir ?? null,
              workspaces,
              devices,
              commands,
              spoolers,
              lockState,
              focus: args?.focus ?? null,
              taskId: args?.taskId ?? null,
              revision,
              prefs,
            },
          });
        },
        {
          argsSummary: {
            ...(explicitDir ? { projectDir: explicitDir } : {}),
            ...(args?.focus ? { focus: args.focus } : {}),
            ...(args?.taskId ? { taskId: args.taskId } : {}),
          },
        },
      );
    },
  );
}
