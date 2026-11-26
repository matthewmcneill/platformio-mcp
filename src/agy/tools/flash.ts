/**
 * Antigravity Unified Firmware Flash Tool
 * Exposes `pio_flash`, unifying USB firmware upload (with ESP32 direct/bootloop
 * fast-catch options), filesystem (`uploadfs`) flashing, OTA network upload,
 * and post-flash serial runtime verification behind a single tool surface.
 *
 * Provides:
 * - PioFlashInputSchema: Zod raw input shape for pio_flash.
 * - registerFlashTool: Registers `pio_flash` on an McpServer instance.
 */

import { registerAppTool } from "@modelcontextprotocol/ext-apps/server";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { uploadFirmwareCore } from "../../core/flash.js";
import { agentFlashMonitorVerify } from "../../tools/agent.js";
import { executeOtaUpload } from "../../tools/ota.js";
import { uploadFilesystem } from "../../tools/upload.js";
import { PlatformIOError } from "../../utils/errors.js";
import { hardwareLockManager } from "../../utils/lock-manager.js";
import { dispatchAgyTool } from "../dispatch.js";
import { UI_URIS } from "../resources.js";
import { buildAgyToolResult } from "../result.js";

/**
 * Zod raw input shape accepted by `pio_flash`.
 */
export const PioFlashInputSchema = {
  projectDir: z.string().min(1),
  target: z.enum(["firmware", "filesystem", "ota"]).optional(),
  environment: z.string().optional(),
  port: z.string().optional(),
  host: z.string().optional(),
  otaPort: z.number().int().min(1).max(65535).optional(),
  auth: z.string().optional(),
  fastDirect: z.boolean().optional(),
  noBuild: z.boolean().optional(),
  appOnly: z.boolean().optional(),
  beforeReset: z
    .enum([
      "default_reset",
      "usb_reset",
      "no_reset",
      "no_reset_no_sync",
      "default-reset",
      "usb-reset",
      "no-reset",
      "no-reset-no-sync",
    ])
    .optional(),
  bootloopRetryTimeoutMs: z.number().int().min(500).max(120000).optional(),
  verbose: z.boolean().optional(),
  background: z.boolean().optional(),
  startMonitorAfter: z.boolean().optional(),
  verify: z
    .object({
      expect: z.array(z.string()).optional(),
      failOn: z.array(z.string()).optional(),
      timeoutSeconds: z.number().positive().max(600).optional(),
      stabilityWindowSeconds: z.number().positive().max(120).optional(),
      autoBuild: z.boolean().optional(),
    })
    .optional(),
};

/**
 * Registers the `pio_flash` tool on `server`.
 *
 * @param server - High-level McpServer instance.
 */
export function registerFlashTool(server: McpServer): void {
  registerAppTool(
    server,
    "pio_flash",
    {
      title: "Flash Firmware / Filesystem / OTA",
      description:
        "Flash firmware or filesystem images over USB (including direct esptool/bootloop options), perform OTA network upload, or run flash-and-verify serial assertions.",
      inputSchema: PioFlashInputSchema,
      annotations: {
        title: "Flash Firmware / Filesystem / OTA",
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
        "pio_flash",
        args.projectDir,
        async (ctx) => {
          const projectDir = ctx.projectDir!;
          const target = args.target ?? "firmware";

          if (target === "ota") {
            const host = args.host?.trim();
            if (!host) {
              throw new PlatformIOError(
                "OTA upload requires a non-empty 'host' parameter.",
                "OTA_HOST_REQUIRED",
              );
            }
            const result = await executeOtaUpload(
              {
                projectDir,
                host,
                port: args.otaPort,
                environment: args.environment,
                auth: args.auth,
                filesystem: false,
                build: !(args.noBuild === true),
              },
              { actor: "agent" },
            );
            return buildAgyToolResult({
              widget: "pipeline",
              text: `OTA flash to ${host} ${result.ok ? "succeeded" : "failed"}.`,
              structuredContent: {
                widget: "pipeline",
                target: "ota",
                projectDir,
                ...result,
              },
            });
          }

          if (target === "filesystem") {
            const result = await hardwareLockManager.withImplicitLock(() =>
              uploadFilesystem(
                projectDir,
                args.port,
                args.environment,
                args.verbose,
                args.background,
                args.startMonitorAfter,
              ),
            );
            const summary =
              result.status === "running"
                ? `Filesystem upload started in background (taskId: ${result.taskId ?? "unknown"}).`
                : `Filesystem upload ${result.success ? "succeeded" : "failed"}${result.port ? ` on ${result.port}` : ""}.`;
            return buildAgyToolResult({
              widget: "pipeline",
              text: summary,
              structuredContent: {
                widget: "pipeline",
                target: "filesystem",
                projectDir,
                ...result,
              },
            });
          }

          if (args.verify) {
            const result = await agentFlashMonitorVerify({
              projectDir,
              environment: args.environment,
              port: args.port,
              expectAll: args.verify.expect,
              rejectPatterns: args.verify.failOn,
              timeoutSeconds: args.verify.timeoutSeconds,
              stabilityWindowSeconds: args.verify.stabilityWindowSeconds,
              autoBuild: args.verify.autoBuild ?? !(args.noBuild === true),
            });
            return buildAgyToolResult({
              widget: "pipeline",
              text: `Flash & verify ${result.verificationStatus} (${result.environment}${args.port ? ` on ${args.port}` : ""}): ${result.recommendedNextAction}`,
              structuredContent: {
                widget: "pipeline",
                target: "firmware",
                verified: true,
                ...result,
              },
            });
          }

          const result = await uploadFirmwareCore({
            projectDir,
            port: args.port,
            environment: args.environment,
            verbose: args.verbose,
            background: args.background,
            startMonitorAfter: args.startMonitorAfter,
            noBuild: args.noBuild,
            appOnly: args.appOnly,
            beforeReset:
              args.beforeReset ??
              (args.fastDirect ? "default-reset" : undefined),
            bootloopRetryTimeoutMs: args.bootloopRetryTimeoutMs,
          });
          const summary =
            result.status === "running"
              ? `Firmware upload started in background (taskId: ${result.taskId ?? "unknown"}).`
              : `Firmware upload ${result.success ? "succeeded" : "failed"}${result.port ? ` on ${result.port}` : ""}.`;

          return buildAgyToolResult({
            widget: "pipeline",
            text: summary,
            structuredContent: {
              widget: "pipeline",
              target: "firmware",
              projectDir,
              ...result,
            },
          });
        },
        {
          argsSummary: {
            projectDir: args.projectDir,
            target: args.target ?? "firmware",
            ...(args.environment ? { environment: args.environment } : {}),
            ...(args.port ? { port: args.port } : {}),
            ...(args.host ? { host: args.host } : {}),
            ...(args.otaPort !== undefined ? { otaPort: args.otaPort } : {}),
            ...(args.auth !== undefined ? { auth: "[REDACTED]" } : {}),
            ...(args.fastDirect !== undefined
              ? { fastDirect: args.fastDirect }
              : {}),
            ...(args.noBuild !== undefined ? { noBuild: args.noBuild } : {}),
            ...(args.appOnly !== undefined ? { appOnly: args.appOnly } : {}),
            ...(args.beforeReset ? { beforeReset: args.beforeReset } : {}),
            ...(args.verify ? { verify: args.verify } : {}),
          },
        },
      ),
  );
}
