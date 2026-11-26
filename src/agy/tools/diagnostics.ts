/**
 * Antigravity Firmware Diagnostics Tools
 * Exposes `pio_decode_backtrace` (crash backtrace decoding and offline coredump
 * analysis) and `pio_size_report` (ELF section and symbol footprint breakdown),
 * both anchored to `ui://pio-agy/diagnostics/v1.html`.
 *
 * Provides:
 * - PioDecodeBacktraceInputSchema: Zod raw input shape for pio_decode_backtrace.
 * - PioSizeReportInputSchema: Zod raw input shape for pio_size_report.
 * - registerDiagnosticsTools: Registers both diagnostic tools on McpServer.
 */

import fs from "node:fs";
import path from "node:path";
import { registerAppTool } from "@modelcontextprotocol/ext-apps/server";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { collectBuildMetadata } from "../../core/analysis/collect-build-context.js";
import { decodeBacktrace, firmwareSizeReport } from "../../tools/analysis.js";
import { executeCoredump } from "../../tools/coredump.js";
import { findFirmwareArtifact } from "../../utils/build-cache.js";
import { PlatformIOError } from "../../utils/errors.js";
import { validateEnvironmentName } from "../../utils/validation.js";
import { dispatchAgyTool } from "../dispatch.js";
import { UI_URIS } from "../resources.js";
import { buildAgyToolResult } from "../result.js";

/**
 * Zod raw input shape accepted by `pio_decode_backtrace`.
 */
export const PioDecodeBacktraceInputSchema = {
  projectDir: z.string().min(1),
  environment: z.string().min(1).max(50),
  text: z.string().optional(),
  coredumpPath: z.string().optional(),
  includeAllHex: z.boolean().optional(),
  expectedElfSha256: z
    .string()
    .regex(/^[a-fA-F0-9]{64}$/)
    .optional(),
};

/**
 * Zod raw input shape accepted by `pio_size_report`.
 */
export const PioSizeReportInputSchema = {
  projectDir: z.string().min(1),
  environment: z.string().min(1).max(50),
  top: z.number().int().min(1).max(1000).optional(),
  filter: z.string().max(4096).optional(),
  expectedElfSha256: z
    .string()
    .regex(/^[a-fA-F0-9]{64}$/)
    .optional(),
};

async function resolveElfPathForCoredump(
  projectDir: string,
  environment: string,
): Promise<string> {
  if (!validateEnvironmentName(environment) || environment.startsWith("-")) {
    throw new PlatformIOError(
      "Select a valid explicit build environment.",
      "ANALYSIS_ENVIRONMENT_REQUIRED",
    );
  }

  const defaultElf = path.join(
    projectDir,
    ".pio",
    "build",
    environment,
    "firmware.elf",
  );
  if (fs.existsSync(defaultElf)) {
    return defaultElf;
  }

  const artifact = findFirmwareArtifact(projectDir, environment);
  if (artifact && artifact.endsWith(".elf") && fs.existsSync(artifact)) {
    return artifact;
  }

  const metadata = await collectBuildMetadata(
    { projectDir, environment },
    { actor: "agent" },
  );
  return metadata.elfPath;
}

/**
 * Registers `pio_decode_backtrace` and `pio_size_report` on `server`.
 *
 * @param server - High-level McpServer instance.
 */
export function registerDiagnosticsTools(server: McpServer): void {
  registerAppTool(
    server,
    "pio_decode_backtrace",
    {
      title: "Decode Crash Backtrace",
      description:
        "Decode an ESP/embedded crash backtrace log or analyze an offline coredump file against the environment ELF.",
      inputSchema: PioDecodeBacktraceInputSchema,
      annotations: {
        title: "Decode Crash Backtrace",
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
      const coredumpPath = args.coredumpPath?.trim();
      const crashText = args.text;

      return dispatchAgyTool(
        "pio_decode_backtrace",
        args.projectDir,
        async (ctx) => {
          const projectDir = ctx.projectDir!;
          if (!coredumpPath && (!crashText || crashText.trim().length === 0)) {
            throw new PlatformIOError(
              "Provide either crash 'text' or 'coredumpPath'.",
              "INVALID_DIAGNOSTIC_INPUT",
            );
          }

          if (coredumpPath) {
            const elfPath = await resolveElfPathForCoredump(
              projectDir,
              args.environment,
            );
            const coredumpResult = await executeCoredump(
              {
                projectDir,
                dumpPath: coredumpPath,
                elfPath,
                analyze: true,
                ...(args.expectedElfSha256
                  ? { expectedElfSha256: args.expectedElfSha256 }
                  : {}),
              },
              { actor: "agent" },
            );
            return buildAgyToolResult({
              widget: "backtrace",
              text: `Coredump analysis completed for ${args.environment} (${coredumpPath}).`,
              structuredContent: {
                widget: "backtrace",
                mode: "coredump",
                projectDir,
                environment: args.environment,
                elfPath,
                ...coredumpResult,
              },
            });
          }

          const decoded = await decodeBacktrace(
            {
              projectDir,
              environment: args.environment,
              text: crashText,
              ...(args.includeAllHex !== undefined
                ? { includeAllHex: args.includeAllHex }
                : {}),
              ...(args.expectedElfSha256
                ? { expectedElfSha256: args.expectedElfSha256 }
                : {}),
            },
            { actor: "agent" },
          );
          const frameCount = Array.isArray(decoded.frames)
            ? decoded.frames.length
            : 0;
          return buildAgyToolResult({
            widget: "backtrace",
            text: `Decoded ${frameCount} backtrace frame(s) for ${args.environment} (ok=${decoded.ok}).`,
            structuredContent: {
              widget: "backtrace",
              mode: "backtrace",
              projectDir,
              ...decoded,
            },
          });
        },
        {
          argsSummary: {
            projectDir: args.projectDir,
            environment: args.environment,
            ...(coredumpPath ? { coredumpPath } : {}),
            ...(crashText !== undefined ? { textLength: crashText.length } : {}),
            ...(args.includeAllHex !== undefined
              ? { includeAllHex: args.includeAllHex }
              : {}),
          },
        },
      );
    },
  );

  registerAppTool(
    server,
    "pio_size_report",
    {
      title: "Firmware Size Report",
      description:
        "Inspect ELF section totals, top symbols, and source-file flash/RAM footprint for a built PlatformIO environment.",
      inputSchema: PioSizeReportInputSchema,
      annotations: {
        title: "Firmware Size Report",
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      _meta: {
        ui: { resourceUri: UI_URIS.diagnostics },
      },
    },
    async (args) =>
      dispatchAgyTool(
        "pio_size_report",
        args.projectDir,
        async (ctx) => {
          const projectDir = ctx.projectDir!;
          const report = await firmwareSizeReport(
            {
              projectDir,
              environment: args.environment,
              ...(args.top !== undefined ? { top: args.top } : {}),
              ...(args.filter !== undefined ? { filter: args.filter } : {}),
              ...(args.expectedElfSha256 !== undefined
                ? { expectedElfSha256: args.expectedElfSha256 }
                : {}),
            },
            { actor: "agent" },
          );

          return buildAgyToolResult({
            widget: "size",
            text: `Size report for ${args.environment}: ${report.symbolCount} symbol(s), memory source=${report.memorySource}.`,
            structuredContent: {
              widget: "size",
              projectDir,
              ...report,
            },
          });
        },
        {
          argsSummary: {
            projectDir: args.projectDir,
            environment: args.environment,
            ...(args.top !== undefined ? { top: args.top } : {}),
            ...(args.filter !== undefined ? { filter: args.filter } : {}),
          },
        },
      ),
  );
}
