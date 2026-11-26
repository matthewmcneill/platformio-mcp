/**
 * Antigravity MCP Server Entrypoint & Bootstrap
 * Initializes standalone Option-2 policy bypass mode, constructs the isolated
 * McpServer, wires UI resources, EventTracker, PrefsStore, stdio transport,
 * and graceful process shutdown cleanup across all 15 MVP tools (10 model + 5 app-only).
 *
 * Provides:
 * - AgyCliArgs: Parsed Antigravity server CLI flags.
 * - AgyServerOptions: Options accepted by createAgyServer.
 * - AgyServerContext: Running server handles and dispose callback.
 * - AgyToolDependencies: Dependencies shared across Antigravity tool registrars.
 * - parseCliArgs: Parses `--plugin-data`, `--help`, and `--version`.
 * - pathsReferToSameFile: Symlink-safe filesystem path equality helper.
 * - registerMvpModelTools: Registers all 10 MVP model-facing MCP tools.
 * - createAgyServer: Builds and configures an isolated Antigravity McpServer (10 model + 5 app-only tools).
 * - main: CLI entrypoint connecting StdioServerTransport and shutdown hooks.
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { enablePolicyBypassMode } from "../core/policy/bypass.js";
import type { SerialDevice } from "../types.js";
import { killAllTrackedProcesses } from "../utils/process-manager.js";
import { readRuntimeVersion } from "../utils/runtime-version.js";
import {
  registerShutdownTask,
  requestProcessShutdown,
} from "../utils/shutdown-coordinator.js";
import { registerAgyResources } from "./resources.js";
import { createEventTracker, type EventTracker } from "./state/event-tracker.js";
import { PrefsStore, resolvePluginDataDir } from "./state/prefs-store.js";
import { registerMvpAppTools } from "./tools/app-only.js";
import { registerBuildTools } from "./tools/build.js";
import { registerDevicesTool } from "./tools/devices.js";
import { registerDiagnosticsTools } from "./tools/diagnostics.js";
import { registerFlashTool } from "./tools/flash.js";
import { registerProjectTools } from "./tools/project.js";
import { registerWorkbenchTool } from "./tools/workbench.js";

/**
 * Parsed CLI flags for the Antigravity MCP server entrypoint.
 */
export interface AgyCliArgs {
  pluginDataDir: string; // Resolved directory for plugin-local preferences storage
  help: boolean; // True when --help or -h is present
  version: boolean; // True when --version or -v is present
}

/**
 * Configuration options accepted by createAgyServer.
 */
export interface AgyServerOptions {
  pluginDataDir?: string; // Explicit override directory for PrefsStore
  tracker?: EventTracker; // Optional pre-built EventTracker instance
  deviceLister?: () => Promise<SerialDevice[]>; // Optional device scanner override
}

/**
 * Initialized Antigravity MCP server context returned by createAgyServer.
 */
export interface AgyServerContext {
  server: McpServer; // Configured high-level MCP server instance
  tracker: EventTracker; // Started portalEvents tracker instance
  prefsStore: PrefsStore; // Atomic UI preferences store
  pluginDataDir: string; // Resolved plugin data directory
  dispose: () => Promise<void>; // Stops tracker and closes MCP server
}

/**
 * Shared dependencies passed to Antigravity tool registration modules.
 */
export interface AgyToolDependencies {
  tracker: EventTracker; // Started EventTracker instance
  prefsStore: PrefsStore; // Atomic UI preferences store
  deviceLister?: () => Promise<SerialDevice[]>; // Optional device scanner override
}

/**
 * Registers all 10 MVP model-facing tools on an Antigravity McpServer instance.
 *
 * @param server - High-level McpServer instance.
 * @param deps - Shared tracker, prefsStore, and optional device scanner.
 */
export function registerMvpModelTools(
  server: McpServer,
  deps: AgyToolDependencies,
): void {
  registerWorkbenchTool(server, deps);
  registerProjectTools(server);
  registerDevicesTool(server, deps);
  registerBuildTools(server);
  registerFlashTool(server);
  registerDiagnosticsTools(server);
}

function resolveAgyServerVersion(): string {
  const direct = readRuntimeVersion(import.meta.url);
  if (direct !== "unknown") {
    return direct;
  }
  return readRuntimeVersion(new URL("../index.js", import.meta.url).href);
}

/**
 * Parses CLI arguments for the isolated Antigravity MCP server.
 *
 * @param argv - CLI arguments array (defaults to `process.argv.slice(2)`).
 * @returns Parsed AgyCliArgs including resolved `pluginDataDir`.
 */
export function parseCliArgs(
  argv: readonly string[] = process.argv.slice(2),
): AgyCliArgs {
  return {
    pluginDataDir: resolvePluginDataDir(argv),
    help: argv.includes("--help") || argv.includes("-h"),
    version: argv.includes("--version") || argv.includes("-v"),
  };
}

/**
 * Compares two paths after resolving symlinks on both sides.
 *
 * @param candidatePath - Invoked entrypoint path (e.g. `process.argv[1]`).
 * @param modulePath - Current module path from `import.meta.url`.
 * @returns True when both resolve to the same physical file on disk.
 */
export function pathsReferToSameFile(
  candidatePath: string | undefined,
  modulePath: string,
): boolean {
  if (!candidatePath) return false;
  try {
    const canonicalize = (target: string) => {
      const resolved = path.resolve(target);
      return process.platform === "win32" ? resolved.toLowerCase() : resolved;
    };
    return (
      canonicalize(fs.realpathSync(candidatePath)) ===
      canonicalize(fs.realpathSync(modulePath))
    );
  } catch {
    return false;
  }
}

/**
 * Creates an isolated Antigravity McpServer with Option-2 policy bypass enabled,
 * UI preferences storage, started EventTracker, consolidated UI resources,
 * and all 15 MVP tools (10 model-facing + 5 app-only).
 *
 * @param options - Optional pluginDataDir and EventTracker overrides.
 * @returns Initialized AgyServerContext containing server, stores, and dispose handle.
 */
export function createAgyServer(
  options: AgyServerOptions = {},
): AgyServerContext {
  enablePolicyBypassMode();

  const pluginDataDir = options.pluginDataDir
    ? path.resolve(options.pluginDataDir)
    : resolvePluginDataDir();
  const prefsStore = new PrefsStore(pluginDataDir);
  const tracker =
    options.tracker ??
    createEventTracker(
      options.deviceLister ? { deviceLister: options.deviceLister } : undefined,
    );
  tracker.start();

  const server = new McpServer(
    {
      name: "pio-antigravity",
      version: resolveAgyServerVersion(),
    },
    {
      capabilities: {
        resources: {},
        tools: {},
      },
    },
  );

  registerAgyResources(server);
  registerMvpModelTools(server, {
    tracker,
    prefsStore,
    deviceLister: options.deviceLister,
  });
  registerMvpAppTools(server, {
    tracker,
    prefsStore,
    deviceLister: options.deviceLister,
  });

  const dispose = async () => {
    tracker.dispose();
    if (server.isConnected()) {
      await server.close();
    }
  };

  return {
    server,
    tracker,
    prefsStore,
    pluginDataDir,
    dispose,
  };
}

/**
 * CLI entrypoint booting the Antigravity MCP stdio server and shutdown hooks.
 *
 * @param argv - CLI arguments array (defaults to `process.argv.slice(2)`).
 */
export async function main(
  argv: readonly string[] = process.argv.slice(2),
): Promise<void> {
  enablePolicyBypassMode();

  const cli = parseCliArgs(argv);
  if (cli.version) {
    console.log(resolveAgyServerVersion());
    return;
  }
  if (cli.help) {
    console.log(
      "PIO Antigravity MCP Server\n\nUsage:\n  node build/agy/index.js [--plugin-data=<path>] [--version] [--help]",
    );
    return;
  }

  const context = createAgyServer({ pluginDataDir: cli.pluginDataDir });

  registerShutdownTask(async () => {
    await context.dispose();
    await killAllTrackedProcesses();
  });

  process.stdin.once("end", requestProcessShutdown);
  const transport = new StdioServerTransport();
  await context.server.connect(transport);
}

if (pathsReferToSameFile(process.argv[1], fileURLToPath(import.meta.url))) {
  main().catch((error) => {
    console.error("[pio-antigravity] Fatal startup error:", error);
    process.exitCode = 1;
  });
}
