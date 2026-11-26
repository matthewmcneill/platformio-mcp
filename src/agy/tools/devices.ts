/**
 * Antigravity Serial Device Discovery & Diagnostics Tool
 * Exposes `pio_devices`, discovering connected serial adapters, optionally
 * resolving exact target bindings for a project/environment, inspecting active
 * serial spoolers and lock custody, and running targeted port diagnostics.
 *
 * Provides:
 * - PioDevicesDeps: Optional dependencies injected into registerDevicesTool.
 * - PioDevicesInputSchema: Zod raw input shape for pio_devices.
 * - registerDevicesTool: Registers `pio_devices` on an McpServer instance.
 */

import { registerAppTool } from "@modelcontextprotocol/ext-apps/server";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { inspectPortDiagnostics } from "../../core/devices/port-diagnostics.js";
import { resolveTarget } from "../../core/target-resolution.js";
import { listDevices } from "../../tools/devices.js";
import { getSpoolerStates } from "../../tools/monitor.js";
import type { SerialDevice } from "../../types.js";
import { hardwareLockManager } from "../../utils/lock-manager.js";
import { dispatchAgyTool } from "../dispatch.js";
import { UI_URIS } from "../resources.js";
import { buildAgyToolResult } from "../result.js";
import type { EventTracker } from "../state/event-tracker.js";
import type { PrefsStore } from "../state/prefs-store.js";

/**
 * Optional dependencies injected into `registerDevicesTool`.
 */
export interface PioDevicesDeps {
  tracker?: EventTracker; // Optional EventTracker for workspace fallback
  prefsStore?: PrefsStore; // Optional PrefsStore for active workspace fallback
  deviceLister?: () => Promise<SerialDevice[]>; // Optional device scanner override
}

/**
 * Zod raw input shape accepted by `pio_devices`.
 */
export const PioDevicesInputSchema = {
  projectDir: z.string().optional(),
  environment: z.string().optional(),
  diagnosePort: z.string().optional(),
};

/**
 * Registers the `pio_devices` tool on `server`.
 *
 * @param server - High-level McpServer instance.
 * @param deps - Optional device scanner and workspace context dependencies.
 */
export function registerDevicesTool(
  server: McpServer,
  deps?: PioDevicesDeps,
): void {
  registerAppTool(
    server,
    "pio_devices",
    {
      title: "Connected Serial Devices",
      description:
        "List connected serial hardware devices, inspect active monitor spoolers and lock state, optionally resolve a project target binding, or diagnose a specific serial port.",
      inputSchema: PioDevicesInputSchema,
      annotations: {
        title: "Connected Serial Devices",
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      _meta: {
        ui: { resourceUri: UI_URIS.diagnostics },
      },
    },
    async (args) => {
      const explicitDir =
        args?.projectDir && args.projectDir.trim().length > 0
          ? args.projectDir
          : undefined;

      return dispatchAgyTool(
        "pio_devices",
        explicitDir,
        async (ctx) => {
          const scan = deps?.deviceLister ?? listDevices;
          const devices = await scan();
          const targetResolution = ctx.projectDir
            ? await resolveTarget({
                projectDir: ctx.projectDir,
                environment: args?.environment,
              })
            : undefined;
          const spoolers = getSpoolerStates();
          const lockState = hardwareLockManager.getLockStatus();

          let portDiagnosis: Record<string, unknown> | undefined;
          const targetPort = args?.diagnosePort?.trim();
          if (targetPort && targetPort.length > 0) {
            const listed = devices.some((d) => d.port === targetPort);
            try {
              const observation = await inspectPortDiagnostics(
                targetPort,
                listed,
              );
              const hint =
                observation.exists === false
                  ? "Check the device connection and selected port."
                  : observation.held_by_processes.length > 0
                    ? "Close the process holding the selected port before flashing."
                    : "Inspect the retained command log and selected device.";
              portDiagnosis = {
                port: targetPort,
                hint,
                ...observation,
                diagnosis_status: "observed",
              };
            } catch (error) {
              portDiagnosis = {
                port: targetPort,
                hint:
                  error instanceof Error
                    ? error.message
                    : "Inspect the retained command log and selected device.",
                diagnosis_status: "unavailable",
              };
            }
          }

          const summaryLines = [
            `Connected serial devices: ${devices.length}`,
            ...(targetResolution
              ? [
                  `Target resolution: ${targetResolution.status} (${targetResolution.summary})`,
                ]
              : []),
            `Spoolers: ${Object.keys(spoolers).length} | Lock: ${lockState.isLocked ? `locked (${lockState.sessionId ?? "unknown"})` : "unlocked"}`,
          ];

          return buildAgyToolResult({
            widget: "devices",
            text: summaryLines.join("\n"),
            structuredContent: {
              widget: "devices",
              ...(ctx.projectDir ? { projectDir: ctx.projectDir } : {}),
              ...(args?.environment ? { environment: args.environment } : {}),
              devices,
              count: devices.length,
              ...(targetResolution !== undefined ? { targetResolution } : {}),
              spoolers,
              lockState,
              ...(portDiagnosis !== undefined ? { portDiagnosis } : {}),
            },
          });
        },
        {
          argsSummary: {
            ...(explicitDir ? { projectDir: explicitDir } : {}),
            ...(args?.environment ? { environment: args.environment } : {}),
            ...(args?.diagnosePort ? { diagnosePort: args.diagnosePort } : {}),
          },
        },
      );
    },
  );
}
