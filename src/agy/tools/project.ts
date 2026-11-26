/**
 * Antigravity Project Orientation Tool
 * Exposes `pio_project_context`, consolidating project layout inspection,
 * readiness validation, optional resolved PlatformIO configuration, optional
 * host system info, and effective policy status in a single call.
 *
 * Provides:
 * - PioProjectContextInputSchema: Zod raw input shape for pio_project_context.
 * - registerProjectTools: Registers `pio_project_context` on an McpServer instance.
 */

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { getPolicyStatus } from "../../core/policy/status.js";
import { agentValidateProject } from "../../tools/agent.js";
import {
  getProjectConfig,
  getProjectContext,
  getSystemInfo,
} from "../../tools/projects.js";
import { dispatchAgyTool } from "../dispatch.js";
import { buildAgyToolResult } from "../result.js";

/**
 * Zod raw input shape accepted by `pio_project_context`.
 */
export const PioProjectContextInputSchema = {
  projectDir: z.string().min(1),
  includeBuildHistory: z.boolean().optional(),
  includeConfig: z.boolean().optional(),
  includeSystemInfo: z.boolean().optional(),
  validate: z.boolean().optional(),
};

/**
 * Registers the `pio_project_context` tool on `server`.
 *
 * @param server - High-level McpServer instance.
 */
export function registerProjectTools(server: McpServer): void {
  server.registerTool(
    "pio_project_context",
    {
      title: "Project Context",
      description:
        "Inspect a PlatformIO project directory, returning environments, source files, build cache readiness, validation status, policy status, and optional config or system info.",
      inputSchema: PioProjectContextInputSchema,
      annotations: {
        title: "Project Context",
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async (args) =>
      dispatchAgyTool(
        "pio_project_context",
        args.projectDir,
        async (ctx) => {
          const projectDir = ctx.projectDir!;
          const context = await getProjectContext(
            projectDir,
            args.includeBuildHistory,
          );
          const validation =
            args.validate === false
              ? undefined
              : await agentValidateProject(projectDir);
          const config = args.includeConfig
            ? await getProjectConfig(projectDir)
            : undefined;
          const systemInfo = args.includeSystemInfo
            ? await getSystemInfo()
            : undefined;
          const policyStatus = getPolicyStatus(projectDir);

          const envSummary =
            context.environments && context.environments.length > 0
              ? context.environments.join(", ")
              : "none";
          const summaryLines = [
            `Project: ${projectDir}`,
            `platformio.ini: ${context.hasPlatformioIni ? "present" : "missing"} | Environments: ${envSummary} | Cache ready: ${context.cacheReady}`,
            `Validation: ${validation ? (validation.success ? "passed" : `issues (${validation.missingConfigEntries.length})`) : "skipped"} | Policy: ${policyStatus.profile}`,
          ];

          return buildAgyToolResult({
            text: summaryLines.join("\n"),
            structuredContent: {
              projectDir,
              context,
              ...(validation !== undefined ? { validation } : {}),
              ...(config !== undefined ? { config } : {}),
              ...(systemInfo !== undefined ? { systemInfo } : {}),
              policyStatus,
            },
          });
        },
        {
          argsSummary: {
            projectDir: args.projectDir,
            ...(args.includeBuildHistory !== undefined
              ? { includeBuildHistory: args.includeBuildHistory }
              : {}),
            ...(args.includeConfig !== undefined
              ? { includeConfig: args.includeConfig }
              : {}),
            ...(args.includeSystemInfo !== undefined
              ? { includeSystemInfo: args.includeSystemInfo }
              : {}),
            ...(args.validate !== undefined ? { validate: args.validate } : {}),
          },
        },
      ),
  );
}
