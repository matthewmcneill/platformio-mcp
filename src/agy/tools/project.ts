/**
 * Antigravity Project, Discovery & Package Management Tools
 * Exposes `pio_project_context`, `pio_boards`, `pio_libraries`, `pio_project_init`,
 * and `pio_manage_packages` for project orientation, board/library/package discovery,
 * project scaffolding, and dependency management.
 *
 * Provides:
 * - PioProjectContextInputSchema: Zod raw input shape for pio_project_context.
 * - PioBoardsInputSchema: Zod raw input shape for pio_boards.
 * - PioLibrariesInputSchema: Zod raw input shape for pio_libraries.
 * - PioProjectInitInputSchema: Zod raw input shape for pio_project_init.
 * - PioManagePackagesInputSchema: Zod raw input shape for pio_manage_packages.
 * - registerProjectTools: Registers all 5 project and discovery tools on McpServer.
 */

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { portalEvents } from "../../api/events.js";
import { getPolicyStatus } from "../../core/policy/status.js";
import { initProjectCore } from "../../core/project.js";
import { agentValidateProject } from "../../tools/agent.js";
import { getBoardInfo, listBoards, searchBoards } from "../../tools/boards.js";
import { inspectDependencies } from "../../tools/dependency-inspection.js";
import {
  installLibrary,
  listInstalledLibraries,
  searchLibraries,
  uninstallLibrary,
  updateLibrary,
} from "../../tools/libraries.js";
import { executePackageAction } from "../../tools/packages.js";
import {
  getProjectConfig,
  getProjectContext,
  getSystemInfo,
} from "../../tools/projects.js";
import { PlatformIOError } from "../../utils/errors.js";
import { validateEnvironmentName } from "../../utils/validation.js";
import {
  addWorkspace,
  getWorkspaces,
} from "../../utils/workspace-registry.js";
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
 * Zod raw input shape accepted by `pio_boards`.
 */
export const PioBoardsInputSchema = {
  query: z.string().optional(),
  boardId: z.string().optional(),
  platform: z.string().optional(),
  framework: z.string().optional(),
  mcu: z.string().optional(),
  limit: z.number().int().min(1).max(200).optional(),
};

/**
 * Zod raw input shape accepted by `pio_libraries`.
 */
export const PioLibrariesInputSchema = {
  mode: z.enum(["installed", "search", "deps_check", "outdated"]).optional(),
  projectDir: z.string().optional(),
  environment: z.string().optional(),
  query: z.string().optional(),
  kind: z.enum(["library", "platform", "tool"]).optional(),
  page: z.number().int().min(1).max(100000).optional(),
  limit: z.number().int().min(1).max(200).optional(),
};

/**
 * Zod raw input shape accepted by `pio_project_init`.
 */
export const PioProjectInitInputSchema = {
  projectDir: z.string().min(1),
  board: z.string().min(1),
  framework: z.string().optional(),
  platform: z.string().optional(),
  platformOptions: z.record(z.string(), z.string()).optional(),
};

/**
 * Zod raw input shape accepted by `pio_manage_packages`.
 */
export const PioManagePackagesInputSchema = {
  action: z.enum(["install", "update", "uninstall"]),
  projectDir: z.string().min(1),
  library: z.string().min(1),
  version: z.string().optional(),
  environment: z.string().optional(),
};

function assertValidOptionalEnvironment(environment?: string): void {
  if (environment !== undefined && !validateEnvironmentName(environment)) {
    throw new PlatformIOError(
      `Invalid environment name: ${environment}`,
      "INVALID_ENVIRONMENT",
      { environment },
    );
  }
}

/**
 * Registers `pio_project_context`, `pio_boards`, `pio_libraries`,
 * `pio_project_init`, and `pio_manage_packages` on `server`.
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

  server.registerTool(
    "pio_boards",
    {
      title: "Discover PlatformIO Boards",
      description:
        "Discover PlatformIO development boards by exact boardId, filter criteria (platform, framework, mcu), or free-text query.",
      inputSchema: PioBoardsInputSchema,
      annotations: {
        title: "Discover PlatformIO Boards",
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async (args) => {
      const boardId = args?.boardId?.trim() || undefined;
      const query = args?.query?.trim() || undefined;
      const platform = args?.platform?.trim() || undefined;
      const framework = args?.framework?.trim() || undefined;
      const mcu = args?.mcu?.trim() || undefined;
      const limit = args?.limit ?? 50;

      return dispatchAgyTool(
        "pio_boards",
        undefined,
        async () => {
          if (boardId) {
            const board = await getBoardInfo(boardId);
            return buildAgyToolResult({
              text: `Board ${board.id} (${board.name}) — platform=${board.platform}, mcu=${board.mcu}.`,
              structuredContent: {
                mode: "detail",
                board,
                boards: [structuredClone(board)],
                total: 1,
              },
            });
          }

          if (platform || framework || mcu) {
            const matches = await searchBoards({
              platform,
              framework,
              mcu,
              name: query,
            });
            const boards = matches.slice(0, limit);
            return buildAgyToolResult({
              text: `Found ${matches.length} matching board(s) (returning ${boards.length}).`,
              structuredContent: {
                mode: "search",
                total: matches.length,
                returned: boards.length,
                boards,
              },
            });
          }

          const matches = await listBoards(query);
          const boards = matches.slice(0, limit);
          return buildAgyToolResult({
            text: `Listed ${matches.length} board(s)${query ? ` for '${query}'` : ""} (returning ${boards.length}).`,
            structuredContent: {
              mode: "list",
              total: matches.length,
              returned: boards.length,
              boards,
            },
          });
        },
        {
          argsSummary: {
            ...(boardId ? { boardId } : {}),
            ...(query ? { query } : {}),
            ...(platform ? { platform } : {}),
            ...(framework ? { framework } : {}),
            ...(mcu ? { mcu } : {}),
            limit,
          },
        },
      );
    },
  );

  server.registerTool(
    "pio_libraries",
    {
      title: "Inspect & Search Libraries",
      description:
        "Inspect installed libraries, search the PlatformIO registry for libraries/platforms/tools, audit project dependencies, or check for outdated packages.",
      inputSchema: PioLibrariesInputSchema,
      annotations: {
        title: "Inspect & Search Libraries",
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async (args) => {
      const mode = args?.mode ?? "installed";
      const limit = args?.limit ?? 50;
      const explicitDir =
        args?.projectDir && args.projectDir.trim().length > 0
          ? args.projectDir
          : undefined;
      const query = args?.query?.trim() || undefined;

      return dispatchAgyTool(
        "pio_libraries",
        explicitDir,
        async (ctx) => {
          if (mode === "search") {
            if (!query) {
              throw new PlatformIOError(
                "A non-empty 'query' parameter is required when mode is 'search'.",
                "INVALID_LIBRARY_QUERY",
              );
            }
            if (args?.kind === "platform" || args?.kind === "tool") {
              const result = await executePackageAction(
                "pkg_search",
                {
                  query,
                  kind: args.kind,
                  page: args.page ?? 1,
                },
                { actor: "agent" },
              );
              return buildAgyToolResult({
                text: result.summary,
                structuredContent: {
                  mode: "search",
                  ...result,
                },
              });
            }

            const libraries = await searchLibraries(query, limit);
            return buildAgyToolResult({
              text: `Found ${libraries.length} library match(es) for '${query}'.`,
              structuredContent: {
                mode: "search",
                query,
                kind: args?.kind ?? "library",
                total: libraries.length,
                returned: libraries.length,
                libraries,
              },
            });
          }

          if (mode === "deps_check") {
            if (!ctx.projectDir) {
              throw new PlatformIOError(
                "projectDir is required when mode is 'deps_check'.",
                "INVALID_PROJECT_DIR",
              );
            }
            assertValidOptionalEnvironment(args?.environment);
            const result = await inspectDependencies(
              {
                projectDir: ctx.projectDir,
                ...(args?.environment !== undefined
                  ? { environment: args.environment }
                  : {}),
                build: false,
              },
              { actor: "agent" },
            );
            return buildAgyToolResult({
              text: result.summary,
              structuredContent: {
                mode: "deps_check",
                ...result,
              },
            });
          }

          if (mode === "outdated") {
            if (!ctx.projectDir) {
              throw new PlatformIOError(
                "projectDir is required when mode is 'outdated'.",
                "INVALID_PROJECT_DIR",
              );
            }
            assertValidOptionalEnvironment(args?.environment);
            const result = await executePackageAction(
              "pkg_outdated",
              {
                projectDir: ctx.projectDir,
                ...(args?.environment !== undefined
                  ? { environment: args.environment }
                  : {}),
              },
              { actor: "agent" },
            );
            return buildAgyToolResult({
              text: result.summary,
              structuredContent: {
                mode: "outdated",
                ...result,
              },
            });
          }

          assertValidOptionalEnvironment(args?.environment);
          const allLibraries = await listInstalledLibraries(ctx.projectDir);
          const libraries = allLibraries.slice(0, limit);
          return buildAgyToolResult({
            text: `Found ${allLibraries.length} installed library(ies)${ctx.projectDir ? ` in ${ctx.projectDir}` : " globally"} (returning ${libraries.length}).`,
            structuredContent: {
              mode: "installed",
              projectDir: ctx.projectDir ?? null,
              total: allLibraries.length,
              returned: libraries.length,
              libraries,
            },
          });
        },
        {
          argsSummary: {
            mode,
            ...(explicitDir ? { projectDir: explicitDir } : {}),
            ...(args?.environment ? { environment: args.environment } : {}),
            ...(query ? { query } : {}),
            ...(args?.kind ? { kind: args.kind } : {}),
            ...(args?.page !== undefined ? { page: args.page } : {}),
            limit,
          },
        },
      );
    },
  );

  server.registerTool(
    "pio_project_init",
    {
      title: "Initialize PlatformIO Project",
      description:
        "Initialize a new PlatformIO project directory for a given board, optional framework, platform, and platformio.ini options, and register the workspace.",
      inputSchema: PioProjectInitInputSchema,
      annotations: {
        title: "Initialize PlatformIO Project",
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: true,
      },
    },
    async (args) =>
      dispatchAgyTool(
        "pio_project_init",
        args.projectDir,
        async (ctx) => {
          const projectDir = ctx.projectDir!;
          const platform = args.platform?.trim() || undefined;
          const mergedOptions =
            args.platformOptions || platform
              ? {
                  ...(args.platformOptions ?? {}),
                  ...(platform ? { platform } : {}),
                }
              : undefined;

          const result = await initProjectCore({
            projectDir,
            board: args.board,
            framework: args.framework,
            ...(mergedOptions ? { platformOptions: mergedOptions } : {}),
          });

          const workspacePath = result.path || projectDir;
          try {
            await addWorkspace(workspacePath);
          } catch {
            // Workspace registry update is best-effort after project creation.
          }
          portalEvents.emitWorkspaceState(workspacePath);
          try {
            const workspaces = await getWorkspaces();
            portalEvents.emitWorkspacesUpdated(workspaces);
          } catch {
            // Best-effort workspace list broadcast.
          }

          return buildAgyToolResult({
            text:
              result.message ||
              `Initialized PlatformIO project for '${args.board}' at ${workspacePath}.`,
            structuredContent: {
              projectDir: workspacePath,
              board: args.board,
              ...(args.framework ? { framework: args.framework } : {}),
              ...(platform ? { platform } : {}),
              ...result,
            },
          });
        },
        {
          argsSummary: {
            projectDir: args.projectDir,
            board: args.board,
            ...(args.framework ? { framework: args.framework } : {}),
            ...(args.platform ? { platform: args.platform } : {}),
          },
        },
      ),
  );

  server.registerTool(
    "pio_manage_packages",
    {
      title: "Manage Project Packages",
      description:
        "Install, update, or uninstall a PlatformIO library dependency in a project workspace.",
      inputSchema: PioManagePackagesInputSchema,
      annotations: {
        title: "Manage Project Packages",
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: true,
      },
    },
    async (args) =>
      dispatchAgyTool(
        "pio_manage_packages",
        args.projectDir,
        async (ctx) => {
          const projectDir = ctx.projectDir!;
          assertValidOptionalEnvironment(args.environment);

          const library = args.library.trim();
          if (!library) {
            throw new PlatformIOError(
              "A non-empty 'library' parameter is required.",
              "INVALID_LIBRARY_NAME",
            );
          }

          const result =
            args.action === "install"
              ? await installLibrary(library, {
                  projectDir,
                  ...(args.version ? { version: args.version } : {}),
                })
              : args.action === "update"
                ? await updateLibrary(library, projectDir)
                : await uninstallLibrary(library, projectDir);

          return buildAgyToolResult({
            text:
              result.message ||
              `Package action '${args.action}' completed for '${library}'.`,
            structuredContent: {
              action: args.action,
              projectDir,
              library,
              ...(args.version ? { version: args.version } : {}),
              ...(args.environment ? { environment: args.environment } : {}),
              ...result,
            },
          });
        },
        {
          argsSummary: {
            action: args.action,
            projectDir: args.projectDir,
            library: args.library,
            ...(args.version ? { version: args.version } : {}),
            ...(args.environment ? { environment: args.environment } : {}),
          },
        },
      ),
  );
}
