/**
 * Antigravity Firmware Diagnostics, Partition, Pin-Audit & Telemetry Tools
 * Exposes `pio_decode_backtrace`, `pio_size_report`, `pio_partition_table`
 * (strictly offline), `pio_partition_compare` (live device diff), `pio_pin_audit`,
 * and `pio_telemetry_profile` (memory & passive power/PPK2 ampere profiling),
 * all anchored to `ui://pio-agy/diagnostics/v1.html`.
 *
 * Provides:
 * - PioDiagnosticsDeps: Optional dependencies injected into registerDiagnosticsTools.
 * - PioDecodeBacktraceInputSchema: Zod raw input shape for pio_decode_backtrace.
 * - PioSizeReportInputSchema: Zod raw input shape for pio_size_report.
 * - PioPartitionTableInputSchema: Zod raw input shape for pio_partition_table.
 * - PioPartitionCompareInputSchema: Zod raw input shape for pio_partition_compare.
 * - PioPinAuditInputSchema: Zod raw input shape for pio_pin_audit.
 * - PioTelemetryProfileInputSchema: Zod raw input shape for pio_telemetry_profile.
 * - registerDiagnosticsTools: Registers all 6 diagnostic and telemetry tools on McpServer.
 */

import fs from "node:fs";
import path from "node:path";
import { registerAppTool } from "@modelcontextprotocol/ext-apps/server";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { esp32BoardProfile } from "../../boards/esp32-profile.js";
import { collectBuildMetadata } from "../../core/analysis/collect-build-context.js";
import {
  analyzeMemoryTelemetry,
  analyzeMemoryTelemetryPattern,
  type MemoryReportOptions,
} from "../../core/memory-report.js";
import { AuthorizedPpk2Operation } from "../../core/power/authorized-ppk2.js";
import {
  analyzePowerObservations,
  type PowerObservation,
} from "../../core/power/power-analysis.js";
import { parsePowerLines } from "../../core/power/power-parser.js";
import {
  bindPowerSerialDevice,
  selectPpk2Port,
  withPowerSerialDiscovery,
} from "../../core/power/power-serial-discovery.js";
import { resolvePpk2Environment } from "../../core/power/ppk2-environment.js";
import { projectPpk2PowerReport } from "../../core/power/ppk2-report.js";
import {
  parseTargetEnvironments,
  resolveTarget,
} from "../../core/target-resolution.js";
import {
  agentGenerateBoardReport,
  agentSafePinAudit,
} from "../../tools/agent.js";
import { decodeBacktrace, firmwareSizeReport } from "../../tools/analysis.js";
import { executeCoredump } from "../../tools/coredump.js";
import { executePartitionTable } from "../../tools/partition-table.js";
import { executeProjectInspection } from "../../tools/project-inspection.js";
import { getProjectContext } from "../../tools/projects.js";
import { findFirmwareArtifact } from "../../utils/build-cache.js";
import { PlatformIOError } from "../../utils/errors.js";
import { validateEnvironmentName } from "../../utils/validation.js";
import { dispatchAgyTool } from "../dispatch.js";
import { UI_URIS } from "../resources.js";
import { buildAgyToolResult } from "../result.js";
import {
  getAgySerialService,
  type AgySerialService,
} from "../state/serial-service.js";

const DEFAULT_BAUD_RATE = 115200;
const DEFAULT_POWER_SECONDS = 10;
const DEFAULT_PPK2_VOLTAGE_MV = 3300;
const DEFAULT_PPK2_CURRENT_LIMIT_MA = 500;

/**
 * Optional dependencies injected into `registerDiagnosticsTools`.
 */
export interface PioDiagnosticsDeps {
  serialService?: AgySerialService; // Unified single-owner serial service for telemetry capture
}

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

/**
 * Zod raw input shape accepted by `pio_partition_table` (strictly offline).
 */
export const PioPartitionTableInputSchema = {
  projectDir: z.string().min(1),
  environment: z.string().optional(),
  tablePath: z.string().optional(),
  format: z.enum(["csv", "binary"]).optional(),
  tableOffset: z.number().int().min(0).max(0xfffff000).optional(),
  sdkconfigPath: z.string().optional(),
  flashSize: z.number().int().positive().max(0x100000000).optional(),
  firmwarePath: z.string().optional(),
  observedTablePath: z.string().optional(),
  buildMetadata: z.boolean().optional(),
};

/**
 * Zod raw input shape accepted by `pio_partition_compare` (live flash read diff).
 */
export const PioPartitionCompareInputSchema = {
  projectDir: z.string().min(1),
  environment: z.string().optional(),
  port: z.string().optional(),
  tablePath: z.string().optional(),
  format: z.enum(["csv", "binary"]).optional(),
  tableOffset: z.number().int().min(0).max(0xfffff000).optional(),
  sdkconfigPath: z.string().optional(),
  flashSize: z.number().int().positive().max(0x100000000).optional(),
  buildMetadata: z.boolean().optional(),
};

/**
 * Zod raw input shape accepted by `pio_pin_audit`.
 */
export const PioPinAuditInputSchema = {
  projectDir: z.string().min(1),
  environment: z.string().optional(),
  boardId: z.string().optional(),
  includeBoardReport: z.boolean().optional(),
};

/**
 * Zod raw input shape accepted by `pio_telemetry_profile`.
 */
export const PioTelemetryProfileInputSchema = {
  mode: z.enum(["memory", "power"]),
  projectDir: z.string().min(1),
  environment: z.string().optional(),
  sessionId: z.string().optional(),
  port: z.string().optional(),
  baudRate: z.number().int().min(300).max(4000000).optional(),
  seconds: z.number().finite().positive().max(600).optional(),
  maxLines: z.number().int().min(1).max(10000).optional(),
  source: z.enum(["serial", "ppk2"]).optional(),
  pattern: z.string().max(4096).optional(),
  stackUnit: z.enum(["bytes", "words"]).optional(),
  stackWordBytes: z.number().int().min(1).max(16).optional(),
  stackWarnBytes: z
    .number()
    .int()
    .nonnegative()
    .max(1024 * 1024 * 1024)
    .optional(),
  voltageMv: z.number().finite().positive().max(1e9).optional(),
  currentLimitMa: z.number().finite().positive().max(1000).optional(),
  buckets: z.number().int().min(0).max(1000).optional(),
  sleepThresholdMa: z.number().finite().min(-1e9).max(1e9).optional(),
  provenance: z
    .enum(["firmware_estimate", "external_meter", "unspecified_serial"])
    .optional(),
  lines: z.array(z.string()).max(10000).optional(),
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

function buildOptionalPartitionParams(args: {
  environment?: string;
  tablePath?: string;
  format?: "csv" | "binary";
  tableOffset?: number;
  sdkconfigPath?: string;
  flashSize?: number;
  firmwarePath?: string;
  observedTablePath?: string;
  buildMetadata?: boolean;
}): Record<string, unknown> {
  return {
    ...(args.environment !== undefined ? { environment: args.environment } : {}),
    ...(args.tablePath !== undefined ? { tablePath: args.tablePath } : {}),
    ...(args.format !== undefined ? { format: args.format } : {}),
    ...(args.tableOffset !== undefined ? { tableOffset: args.tableOffset } : {}),
    ...(args.sdkconfigPath !== undefined
      ? { sdkconfigPath: args.sdkconfigPath }
      : {}),
    ...(args.flashSize !== undefined ? { flashSize: args.flashSize } : {}),
    ...(args.firmwarePath !== undefined
      ? { firmwarePath: args.firmwarePath }
      : {}),
    ...(args.observedTablePath !== undefined
      ? { observedTablePath: args.observedTablePath }
      : {}),
    ...(args.buildMetadata !== undefined
      ? { buildMetadata: args.buildMetadata }
      : {}),
  };
}

async function resolvePinAuditTarget(
  projectDir: string,
  requestedEnvironment?: string,
  explicitBoardId?: string,
): Promise<{
  boardId: string;
  environment?: string;
  platform?: string;
}> {
  let environment = requestedEnvironment?.trim() || undefined;
  let boardId = explicitBoardId?.trim() || undefined;
  let platform: string | undefined;

  const iniPath = path.join(projectDir, "platformio.ini");
  if (!boardId && fs.existsSync(iniPath)) {
    try {
      const iniText = fs.readFileSync(iniPath, "utf8");
      const parsed = parseTargetEnvironments(iniText);
      const selectedEnvName =
        environment ?? parsed.defaults[0] ?? parsed.environments[0]?.name;
      const envEntry = parsed.environments.find(
        (item) => item.name === selectedEnvName,
      );
      if (envEntry) {
        environment = environment ?? envEntry.name;
        boardId = envEntry.board || boardId;
        platform = envEntry.platform || platform;
      }
    } catch {
      // Fall back to PlatformIO inspection or project context below.
    }
  }

  if (!boardId) {
    try {
      const inspected = await executeProjectInspection(
        "project_envs",
        { projectDir },
        { actor: "agent" },
      );
      if (inspected.ok && "envs" in inspected && Array.isArray(inspected.envs)) {
        const defaultEnvs =
          "defaultEnvironments" in inspected &&
          Array.isArray(inspected.defaultEnvironments)
            ? inspected.defaultEnvironments
            : [];
        const selectedName =
          environment ??
          (typeof defaultEnvs[0] === "string" ? defaultEnvs[0] : undefined) ??
          inspected.envs[0]?.name;
        const matchedEnv = inspected.envs.find(
          (entry) => entry.name === selectedName,
        );
        if (matchedEnv) {
          environment = environment ?? matchedEnv.name;
          if (typeof matchedEnv.board === "string" && matchedEnv.board.trim()) {
            boardId = matchedEnv.board.trim();
          }
          if (
            typeof matchedEnv.platform === "string" &&
            matchedEnv.platform.trim()
          ) {
            platform = matchedEnv.platform.trim();
          }
        }
      }
    } catch {
      // Offline or unconfigured environments degrade cleanly below.
    }
  }

  if (!environment || !boardId) {
    try {
      const ctx = await getProjectContext(projectDir, false);
      environment =
        environment ?? ctx.defaultEnvironment ?? ctx.environments?.[0];
    } catch {
      // Missing project context falls back cleanly.
    }
  }

  if (!boardId) {
    const looksEsp32 =
      Boolean(platform && esp32BoardProfile.platformPattern?.test(platform)) ||
      Boolean(environment && esp32BoardProfile.mcuPattern?.test(environment));
    boardId = looksEsp32 ? "esp32" : "unknown";
  }

  return { boardId, environment, platform };
}

async function resolveTelemetryPort(
  projectDir: string,
  explicitPort: string | undefined,
  environment: string | undefined,
  sessionId: string | undefined,
  serialService: AgySerialService,
): Promise<string> {
  const trimmed = explicitPort?.trim();
  if (trimmed) {
    return trimmed;
  }

  if (sessionId?.trim()) {
    const sessions = await serialService.listSessions();
    const matched = sessions.find((s) => s.sessionId === sessionId.trim());
    if (matched?.path) {
      return matched.path;
    }
  }

  const target = await resolveTarget({ projectDir, environment });
  if (target.success && target.port) {
    return target.port;
  }

  throw new PlatformIOError(
    "Provide an explicit 'port' or ensure a unique target device is connected.",
    "PORT_REQUIRED",
    { projectDir, targetResolution: target },
  );
}

/**
 * Registers all 6 diagnostic and telemetry tools (`pio_decode_backtrace`,
 * `pio_size_report`, `pio_partition_table`, `pio_partition_compare`,
 * `pio_pin_audit`, `pio_telemetry_profile`) on `server`.
 *
 * @param server - High-level McpServer instance.
 * @param deps - Optional unified serial service dependency for telemetry profiling.
 */
export function registerDiagnosticsTools(
  server: McpServer,
  deps?: PioDiagnosticsDeps,
): void {
  const serialService = deps?.serialService ?? getAgySerialService();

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

  registerAppTool(
    server,
    "pio_partition_table",
    {
      title: "Inspect Partition Table (Offline)",
      description:
        "Inspect an ESP partition CSV or binary table offline without touching connected flash memory.",
      inputSchema: PioPartitionTableInputSchema,
      annotations: {
        title: "Inspect Partition Table (Offline)",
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
        "pio_partition_table",
        args.projectDir,
        async (ctx) => {
          const projectDir = ctx.projectDir!;
          const optionalParams = buildOptionalPartitionParams(args);
          const report = await executePartitionTable(
            {
              ...optionalParams,
              projectDir,
              readDevice: false,
            },
            { actor: "agent" },
          );

          return buildAgyToolResult({
            widget: "partition",
            text: report.summary,
            structuredContent: {
              widget: "partition",
              mode: "offline",
              projectDir,
              ...report,
            },
          });
        },
        {
          argsSummary: {
            projectDir: args.projectDir,
            ...buildOptionalPartitionParams(args),
            readDevice: false,
          },
        },
      ),
  );

  registerAppTool(
    server,
    "pio_partition_compare",
    {
      title: "Compare Partition Table with Device",
      description:
        "Read the partition sector directly from a connected ESP device and diff it against the project partition layout.",
      inputSchema: PioPartitionCompareInputSchema,
      annotations: {
        title: "Compare Partition Table with Device",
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
        "pio_partition_compare",
        args.projectDir,
        async (ctx) => {
          const projectDir = ctx.projectDir!;
          let resolvedPort = args.port?.trim();
          let resolvedEnv = args.environment;

          if (!resolvedPort) {
            const target = await resolveTarget({
              projectDir,
              environment: args.environment,
              port: args.port,
            });
            if (!target.success || !target.port) {
              throw new PlatformIOError(
                "A serial port is required to compare the live device partition table.",
                "PORT_REQUIRED",
                { projectDir, targetResolution: target },
              );
            }
            resolvedPort = target.port;
            resolvedEnv = resolvedEnv ?? target.environment;
          }

          const optionalParams = buildOptionalPartitionParams({
            ...args,
            environment: resolvedEnv,
          });
          const report = await executePartitionTable(
            {
              ...optionalParams,
              projectDir,
              readDevice: true,
              port: resolvedPort,
            },
            { actor: "agent" },
          );

          return buildAgyToolResult({
            widget: "partition",
            text: `${report.summary} (device port: ${resolvedPort})`,
            structuredContent: {
              widget: "partition",
              mode: "compare",
              projectDir,
              port: resolvedPort,
              ...report,
            },
          });
        },
        {
          argsSummary: {
            projectDir: args.projectDir,
            ...buildOptionalPartitionParams(args),
            ...(args.port ? { port: args.port } : {}),
            readDevice: true,
          },
        },
      ),
  );

  registerAppTool(
    server,
    "pio_pin_audit",
    {
      title: "Audit GPIO Pin Safety",
      description:
        "Perform a heuristic GPIO safety scan against board strapping, flash SPI, and input-only pin rules with optional board intelligence.",
      inputSchema: PioPinAuditInputSchema,
      annotations: {
        title: "Audit GPIO Pin Safety",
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
        "pio_pin_audit",
        args.projectDir,
        async (ctx) => {
          const projectDir = ctx.projectDir!;
          const resolved = await resolvePinAuditTarget(
            projectDir,
            args.environment,
            args.boardId,
          );
          const findings = await agentSafePinAudit(
            projectDir,
            resolved.boardId,
          );

          const includeBoardReport = args.includeBoardReport !== false;
          let boardReport: unknown = null;
          if (includeBoardReport) {
            try {
              boardReport = await agentGenerateBoardReport(
                projectDir,
                resolved.boardId,
              );
            } catch {
              boardReport = null;
            }
          }

          const matchesEsp32 =
            Boolean(esp32BoardProfile.boardIdPattern?.test(resolved.boardId)) ||
            Boolean(
              resolved.platform &&
                esp32BoardProfile.platformPattern?.test(resolved.platform),
            ) ||
            Boolean(esp32BoardProfile.mcuPattern?.test(resolved.boardId));
          const esp32Profile =
            includeBoardReport && boardReport === null && matchesEsp32
              ? esp32BoardProfile
              : undefined;

          return buildAgyToolResult({
            widget: "pin-audit",
            text: `GPIO pin audit for board '${resolved.boardId}': ${findings.length} finding(s).`,
            structuredContent: {
              widget: "pin-audit",
              projectDir,
              environment: resolved.environment ?? null,
              boardId: resolved.boardId,
              findings,
              findingCount: findings.length,
              boardReport,
              ...(esp32Profile ? { esp32Profile } : {}),
            },
          });
        },
        {
          argsSummary: {
            projectDir: args.projectDir,
            ...(args.environment ? { environment: args.environment } : {}),
            ...(args.boardId ? { boardId: args.boardId } : {}),
            ...(args.includeBoardReport !== undefined
              ? { includeBoardReport: args.includeBoardReport }
              : {}),
          },
        },
      ),
  );

  registerAppTool(
    server,
    "pio_telemetry_profile",
    {
      title: "Profile Memory & Power Telemetry",
      description:
        "Analyze heap/stack memory telemetry or passive current/power telemetry from offline lines, an active serial session, one-shot serial capture, or a PPK2 meter in strictly passive ampere mode.",
      inputSchema: PioTelemetryProfileInputSchema,
      annotations: {
        title: "Profile Memory & Power Telemetry",
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
      _meta: {
        ui: { resourceUri: UI_URIS.diagnostics },
      },
    },
    async (args) =>
      dispatchAgyTool(
        "pio_telemetry_profile",
        args.projectDir,
        async (ctx) => {
          const projectDir = ctx.projectDir!;

          if (args.mode === "memory") {
            const memoryOptions: MemoryReportOptions = {
              ...(args.stackUnit !== undefined
                ? { stackUnit: args.stackUnit }
                : {}),
              ...(args.stackWordBytes !== undefined
                ? { stackWordBytes: args.stackWordBytes }
                : {}),
              ...(args.stackWarnBytes !== undefined
                ? { stackWarnBytes: args.stackWarnBytes }
                : {}),
            };

            if (args.lines !== undefined) {
              const report =
                args.pattern !== undefined
                  ? await analyzeMemoryTelemetryPattern(
                      args.lines,
                      args.pattern,
                      memoryOptions,
                    )
                  : analyzeMemoryTelemetry(args.lines, memoryOptions);

              return buildAgyToolResult({
                widget: "telemetry",
                text: report.summary,
                structuredContent: {
                  widget: "telemetry",
                  mode: "memory",
                  source: "lines",
                  projectDir,
                  ...report,
                },
              });
            }

            const captureInput = {
              ...(args.seconds !== undefined ? { seconds: args.seconds } : {}),
              ...(args.maxLines !== undefined
                ? { maxLines: args.maxLines }
                : {}),
              ...(args.pattern !== undefined ? { pattern: args.pattern } : {}),
              ...memoryOptions,
            };

            const sessionId = args.sessionId?.trim();
            if (sessionId) {
              const report = await serialService.captureMemory(
                sessionId,
                captureInput,
              );
              return buildAgyToolResult({
                widget: "telemetry",
                text: report.summary,
                structuredContent: {
                  widget: "telemetry",
                  mode: "memory",
                  source: "session",
                  projectDir,
                  ...report,
                },
              });
            }

            const port = await resolveTelemetryPort(
              projectDir,
              args.port,
              args.environment,
              undefined,
              serialService,
            );
            const report = await serialService.captureMemoryOnce(
              {
                projectDir,
                path: port,
                baudRate: args.baudRate ?? DEFAULT_BAUD_RATE,
              },
              captureInput,
            );

            return buildAgyToolResult({
              widget: "telemetry",
              text: report.summary,
              structuredContent: {
                ...report,
                widget: "telemetry",
                mode: "memory",
                source: "serial",
                projectDir,
                port: report.port ?? port,
              },
            });
          }

          // mode === "power"
          const powerSource = args.source ?? "serial";
          if (powerSource === "ppk2") {
            const dutPort = await resolveTelemetryPort(
              projectDir,
              args.port,
              args.environment,
              args.sessionId,
              serialService,
            );
            const runtime = await resolvePpk2Environment(projectDir);
            const report = await withPowerSerialDiscovery(
              { projectDir, dutPort },
              { actor: "agent" },
              async (read) => {
                const records = await read();
                const meterPort = selectPpk2Port(records);
                const meter = bindPowerSerialDevice(meterPort, records, read);
                const dut = bindPowerSerialDevice(dutPort, records, read);
                // Enforce strictly passive ampere measurement mode only (zero power_source actuation).
                const request = {
                  port: meter.port,
                  mode: "ampere" as const,
                  voltageMv: args.voltageMv ?? DEFAULT_PPK2_VOLTAGE_MV,
                  currentLimitMa:
                    args.currentLimitMa ?? DEFAULT_PPK2_CURRENT_LIMIT_MA,
                  seconds: args.seconds ?? DEFAULT_POWER_SECONDS,
                };
                const operation = new AuthorizedPpk2Operation(
                  {
                    projectDir,
                    pythonExecutable: runtime.pythonExecutable,
                    request,
                    meter: meter.custody,
                    dut: dut.custody,
                  },
                  { actor: "agent" },
                );
                try {
                  const raw = await operation.collect();
                  return {
                    ...projectPpk2PowerReport(raw, request, {
                      ...(args.buckets !== undefined
                        ? { buckets: args.buckets }
                        : {}),
                      ...(args.sleepThresholdMa !== undefined
                        ? { sleepThresholdMa: args.sleepThresholdMa }
                        : {}),
                    }),
                    dutPort: dut.port,
                  };
                } finally {
                  await operation.cleanupProcess().catch(() => {});
                }
              },
            );

            return buildAgyToolResult({
              widget: "telemetry",
              text: report.summary,
              structuredContent: {
                ...report,
                widget: "telemetry",
                mode: "power",
                ppk2Mode: report.mode,
                projectDir,
              },
            });
          }

          if (args.lines !== undefined) {
            const parsed = await parsePowerLines(args.lines, args.pattern);
            if (parsed.samples.length === 0) {
              const summary =
                "No current readings captured; check meter output, baud and pattern.";
              return buildAgyToolResult({
                widget: "telemetry",
                text: summary,
                structuredContent: {
                  widget: "telemetry",
                  mode: "power",
                  source: "lines",
                  ok: false,
                  projectDir,
                  lineCount: args.lines.length,
                  unparsedLines: parsed.unparsedLines,
                  analysis: null,
                  summary,
                },
              });
            }

            const observations: PowerObservation[] = parsed.samples.map(
              (sample) => ({
                currentMa: sample.currentMa,
                elapsedSeconds: 0,
              }),
            );
            const voltages = parsed.samples
              .map((sample) => sample.voltageMv)
              .filter((value): value is number => value !== null);
            const resolvedVoltageMv =
              args.voltageMv ??
              (voltages.length > 0
                ? voltages.reduce(
                    (sum, value) => sum + value / voltages.length,
                    0,
                  )
                : null);
            const analysis = analyzePowerObservations(observations, {
              voltageMv: resolvedVoltageMv,
              buckets: args.buckets ?? 20,
              ...(args.sleepThresholdMa !== undefined
                ? { sleepThresholdMa: args.sleepThresholdMa }
                : {}),
              provenance: args.provenance ?? "unspecified_serial",
            });
            const summary = `${parsed.samples.length} serial current observations analyzed from ${args.lines.length} supplied lines.`;

            return buildAgyToolResult({
              widget: "telemetry",
              text: summary,
              structuredContent: {
                widget: "telemetry",
                mode: "power",
                source: "lines",
                ok: true,
                projectDir,
                lineCount: args.lines.length,
                unparsedLines: parsed.unparsedLines,
                analysis,
                summary,
              },
            });
          }

          const powerInput = {
            ...(args.seconds !== undefined ? { seconds: args.seconds } : {}),
            ...(args.maxLines !== undefined ? { maxLines: args.maxLines } : {}),
            ...(args.pattern !== undefined ? { pattern: args.pattern } : {}),
            ...(args.voltageMv !== undefined
              ? { voltageMv: args.voltageMv }
              : {}),
            ...(args.buckets !== undefined ? { buckets: args.buckets } : {}),
            ...(args.sleepThresholdMa !== undefined
              ? { sleepThresholdMa: args.sleepThresholdMa }
              : {}),
            ...(args.provenance !== undefined
              ? { provenance: args.provenance }
              : {}),
          };

          const sessionId = args.sessionId?.trim();
          if (sessionId) {
            const report = await serialService.capturePower(
              sessionId,
              powerInput,
            );
            return buildAgyToolResult({
              widget: "telemetry",
              text: report.summary,
              structuredContent: {
                widget: "telemetry",
                mode: "power",
                source: "session",
                projectDir,
                ...report,
              },
            });
          }

          const port = await resolveTelemetryPort(
            projectDir,
            args.port,
            args.environment,
            undefined,
            serialService,
          );
          const report = await serialService.capturePowerOnce(
            {
              projectDir,
              path: port,
              baudRate: args.baudRate ?? DEFAULT_BAUD_RATE,
            },
            powerInput,
          );

          return buildAgyToolResult({
            widget: "telemetry",
            text: report.summary,
            structuredContent: {
              ...report,
              widget: "telemetry",
              mode: "power",
              source: "serial",
              projectDir,
              port: report.port ?? port,
            },
          });
        },
        {
          argsSummary: {
            mode: args.mode,
            projectDir: args.projectDir,
            ...(args.environment ? { environment: args.environment } : {}),
            ...(args.sessionId ? { sessionId: args.sessionId } : {}),
            ...(args.port ? { port: args.port } : {}),
            ...(args.source ? { source: args.source } : {}),
            ...(args.seconds !== undefined ? { seconds: args.seconds } : {}),
            ...(args.lines !== undefined ? { lineCount: args.lines.length } : {}),
          },
        },
      ),
  );
}
