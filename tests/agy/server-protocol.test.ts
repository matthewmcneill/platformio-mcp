/**
 * Antigravity Server Protocol, Plugin Manifest & Symlink Launcher Integration Tests
 * Strictly Node-only Vitest suite validating:
 * - plugins/pio-antigravity manifest, mcp_config.json, rules, skill, and SVG contracts
 * - buildAugmentedPath, resolveLauncherPaths, and missing-build error handling
 * - install-dev-symlink.mjs (--dry-run and real temp symlink install)
 * - End-to-end stdio MCP protocol via StdioClientTransport for BOTH direct
 *   build/agy/index.js and symlinked plugins/pio-antigravity/scripts/launch-pio-agy.mjs
 */

import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { RESOURCE_MIME_TYPE } from "@modelcontextprotocol/ext-apps/server";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { afterEach, describe, expect, it } from "vitest";
import { installDevSymlink } from "../../plugins/pio-antigravity/scripts/install-dev-symlink.mjs";
import {
  buildAugmentedPath,
  resolveLauncherPaths,
} from "../../plugins/pio-antigravity/scripts/launch-pio-agy.mjs";

const REPO_ROOT = path.resolve(import.meta.dirname, "..", "..");
const PLUGIN_ROOT = path.join(REPO_ROOT, "plugins", "pio-antigravity");
const BUILT_SERVER_ENTRY = path.join(REPO_ROOT, "build", "agy", "index.js");
const LAUNCHER_SCRIPT = path.join(PLUGIN_ROOT, "scripts", "launch-pio-agy.mjs");
const INSTALLER_SCRIPT = path.join(
  PLUGIN_ROOT,
  "scripts",
  "install-dev-symlink.mjs",
);

const EXPECTED_MODEL_TOOLS = [
  "pio_boards",
  "pio_build",
  "pio_check",
  "pio_clean",
  "pio_decode_backtrace",
  "pio_devices",
  "pio_flash",
  "pio_libraries",
  "pio_manage_packages",
  "pio_partition_compare",
  "pio_partition_table",
  "pio_pin_audit",
  "pio_project_context",
  "pio_project_init",
  "pio_serial_monitor",
  "pio_serial_write",
  "pio_size_report",
  "pio_task_control",
  "pio_task_status",
  "pio_telemetry_profile",
  "pio_test",
  "pio_workbench",
];

const EXPECTED_APP_ONLY_TOOLS = [
  "pio_app_manage_workspaces",
  "pio_app_poll_delta",
  "pio_app_query_size_symbols",
  "pio_app_read_log_tail",
  "pio_app_save_prefs",
  "pio_app_serial_poll",
  "pio_app_snapshot",
];

const EXPECTED_UI_URIS = [
  "ui://pio-agy/cockpit/v1.html",
  "ui://pio-agy/diagnostics/v1.html",
  "ui://pio-agy/serial/v1.html",
];

const EXPECTED_DIAGNOSTICS_BOUND_TOOLS = [
  "pio_decode_backtrace",
  "pio_size_report",
  "pio_partition_table",
  "pio_partition_compare",
  "pio_pin_audit",
  "pio_telemetry_profile",
  "pio_build",
  "pio_test",
  "pio_flash",
  "pio_devices",
];

const ALLOWED_PLUGIN_JSON_KEYS = new Set([
  "name",
  "displayName",
  "version",
  "description",
  "logo",
  "suggestedPrompts",
  "author",
  "repository",
]);

const tempDirs: string[] = [];

function createTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function buildIsolatedEnv(serverDataDir: string): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined) {
      env[key] = value;
    }
  }
  env.PIO_MCP_DATA_DIR = serverDataDir;
  env.PIO_MCP_DISABLE_DASHBOARD = "true";
  env.PIO_MCP_NO_BROWSER = "true";
  return env;
}

async function assertServerProtocolSurface(
  client: Client,
  expectedPluginDataDir: string,
  serverDataDir: string,
): Promise<void> {
  const toolsResult = await client.listTools();
  expect(toolsResult.tools).toHaveLength(29);

  const toolNames = toolsResult.tools.map((tool) => tool.name).sort();
  expect(toolNames).toEqual(
    [...EXPECTED_MODEL_TOOLS, ...EXPECTED_APP_ONLY_TOOLS].sort(),
  );

  for (const modelName of EXPECTED_MODEL_TOOLS) {
    const tool = toolsResult.tools.find((item) => item.name === modelName);
    expect(tool).toBeDefined();
    const uiMeta = tool?._meta?.ui as { visibility?: unknown } | undefined;
    expect(uiMeta?.visibility).toBeUndefined();
  }

  for (const appToolName of EXPECTED_APP_ONLY_TOOLS) {
    const tool = toolsResult.tools.find((item) => item.name === appToolName);
    expect(tool).toBeDefined();
    expect(tool?._meta?.ui).toEqual({ visibility: ["app"] });
  }

  const workbenchTool = toolsResult.tools.find(
    (item) => item.name === "pio_workbench",
  );
  expect(workbenchTool?._meta?.ui).toEqual({
    resourceUri: "ui://pio-agy/cockpit/v1.html",
  });
  expect(workbenchTool?._meta?.["com.google.antigravity/ui"]).toEqual({
    entrypoints: [
      { type: "aux_pane", title: "PIO Workbench" },
      { type: "global", title: "PIO Workbench" },
    ],
  });

  const workbenchResult = await client.callTool({
    name: "pio_workbench",
    arguments: {},
  });
  expect(workbenchResult.isError).not.toBe(true);
  expect(workbenchResult.structuredContent).toMatchObject({
    widget: "cockpit",
  });

  const serialMonitorTool = toolsResult.tools.find(
    (item) => item.name === "pio_serial_monitor",
  );
  expect(serialMonitorTool?._meta?.ui).toEqual({
    resourceUri: "ui://pio-agy/serial/v1.html",
  });
  expect(serialMonitorTool?._meta?.["com.google.antigravity/ui"]).toEqual({
    entrypoints: [{ type: "aux_pane", title: "PIO Serial" }],
  });

  const serialMonitorResult = await client.callTool({
    name: "pio_serial_monitor",
    arguments: {},
  });
  expect(serialMonitorResult.isError).not.toBe(true);
  expect(serialMonitorResult.structuredContent).toMatchObject({
    widget: "serial",
    action: "status",
  });

  for (const diagToolName of EXPECTED_DIAGNOSTICS_BOUND_TOOLS) {
    const diagTool = toolsResult.tools.find(
      (item) => item.name === diagToolName,
    );
    expect(diagTool, `Missing diagnostic tool ${diagToolName}`).toBeDefined();
    expect(diagTool?._meta?.ui).toEqual({
      resourceUri: "ui://pio-agy/diagnostics/v1.html",
    });
    expect(diagTool?._meta?.["ui/resourceUri"]).toBe(
      "ui://pio-agy/diagnostics/v1.html",
    );
  }

  const devicesResult = await client.callTool({
    name: "pio_devices",
    arguments: {},
  });
  expect(devicesResult.isError).not.toBe(true);
  expect(devicesResult.structuredContent).toMatchObject({
    widget: "devices",
  });

  const savePrefsResult = await client.callTool({
    name: "pio_app_save_prefs",
    arguments: { autoTrack: false },
  });
  expect(savePrefsResult.isError).not.toBe(true);
  expect(fs.existsSync(path.join(expectedPluginDataDir, "ui-prefs.json"))).toBe(
    true,
  );
  expect(fs.existsSync(path.join(serverDataDir, "ui-prefs.json"))).toBe(false);

  const resourcesResult = await client.listResources();
  const uris = resourcesResult.resources.map((item) => item.uri).sort();
  expect(uris).toEqual([...EXPECTED_UI_URIS].sort());

  for (const uri of EXPECTED_UI_URIS) {
    const resourceMeta = resourcesResult.resources.find(
      (item) => item.uri === uri,
    )?._meta as { ui?: { csp?: unknown; prefersBorder?: boolean } } | undefined;
    expect(resourceMeta?.ui).toEqual({
      csp: {},
      prefersBorder: false,
    });

    const readResult = await client.readResource({ uri });
    const entry = readResult.contents[0];
    expect(entry?.uri).toBe(uri);
    expect(entry?.mimeType).toBe(RESOURCE_MIME_TYPE);
    expect(entry?.mimeType).toBe("text/html;profile=mcp-app");
    const entryMeta = entry?._meta as
      | { ui?: { csp?: unknown; prefersBorder?: boolean } }
      | undefined;
    expect(entryMeta?.ui).toEqual({
      csp: {},
      prefersBorder: false,
    });
    expect(typeof entry?.text).toBe("string");
    expect(entry?.text).toContain("<!doctype html>");
    expect(entry?.text).toContain("</html>");

    const bundleSlug = uri.split("/")[3];
    const bundlePath = path.join(
      REPO_ROOT,
      "apps",
      "dist",
      `${bundleSlug}.html`,
    );
    if (process.env.PIO_AGY_REQUIRE_BUNDLES === "1" || fs.existsSync(bundlePath)) {
      expect(fs.existsSync(bundlePath)).toBe(true);
      expect(entry?.text).not.toContain("Bundle pending");
      expect(entry?.text).toContain("<script");
    }
  }
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("plugins/pio-antigravity manifest & package scripts", () => {
  it("enforces plugin.json, mcp_config.json, rules, skill, logo, and additive npm scripts", () => {
    const manifest = JSON.parse(
      fs.readFileSync(path.join(PLUGIN_ROOT, "plugin.json"), "utf8"),
    ) as Record<string, unknown>;

    for (const key of Object.keys(manifest)) {
      expect(ALLOWED_PLUGIN_JSON_KEYS.has(key)).toBe(true);
    }
    expect(manifest.name).toBe("pio-antigravity");
    expect(manifest.displayName).toBe("PIO Antigravity");
    expect(manifest.version).toBe("0.1.0");
    expect(typeof manifest.description).toBe("string");
    expect(manifest.logo).toBe("assets/logo.svg");
    expect(Array.isArray(manifest.suggestedPrompts)).toBe(true);
    expect(manifest.suggestedPrompts).toHaveLength(3);
    expect(manifest.author).toEqual({ name: "PIO Agent Contributors" });
    expect(manifest.repository).toEqual({
      type: "git",
      url: "https://github.com/jl-codes/platformio-mcp",
    });

    const mcpConfig = JSON.parse(
      fs.readFileSync(path.join(PLUGIN_ROOT, "mcp_config.json"), "utf8"),
    ) as {
      mcpServers: {
        pio: {
          command: string;
          args: string[];
          env: Record<string, string>;
        };
      };
    };
    expect(mcpConfig.mcpServers.pio.command).toBe("node");
    expect(mcpConfig.mcpServers.pio.args).toEqual([
      "${PLUGIN_ROOT}/scripts/launch-pio-agy.mjs",
      "--plugin-data=${PLUGIN_DATA}",
    ]);
    expect(mcpConfig.mcpServers.pio.args[0]).not.toContain("..");
    expect(mcpConfig.mcpServers.pio.env).toEqual({
      PIO_MCP_DISABLE_DASHBOARD: "true",
      PIO_MCP_NO_BROWSER: "true",
    });

    const logoPath = path.join(PLUGIN_ROOT, String(manifest.logo));
    const logoSvg = fs.readFileSync(logoPath, "utf8");
    expect(Buffer.byteLength(logoSvg, "utf8")).toBeLessThan(4 * 1024);
    expect(logoSvg).toContain('viewBox="0 0 128 128"');
    expect(
      logoSvg.replace('xmlns="http://www.w3.org/2000/svg"', ""),
    ).not.toMatch(/https?:\/\//i);
    expect(logoSvg).not.toMatch(/\b(?:xlink:href|href|src)\s*=/i);

    const rulesPath = path.join(PLUGIN_ROOT, "rules", "AGENTS.md");
    const rulesText = fs.readFileSync(rulesPath, "utf8");
    expect(Buffer.byteLength(rulesText, "utf8")).toBeLessThan(4 * 1024);
    expect(rulesText.startsWith("---")).toBe(false);
    for (const keyword of [
      "pio_serial_monitor",
      "pio_partition_compare",
      "pio_pin_audit",
      "pio_telemetry_profile",
      "pio_app_read_log_tail",
      "PIO_AGY_ENABLE_ADVANCED_TOOLS",
      "pio-antigravity_pio",
    ]) {
      expect(rulesText, `AGENTS.md missing ${keyword}`).toContain(keyword);
    }

    const skillPath = path.join(
      PLUGIN_ROOT,
      "skills",
      "pio-antigravity",
      "SKILL.md",
    );
    const skillText = fs.readFileSync(skillPath, "utf8");
    expect(skillText.startsWith("---\n")).toBe(true);
    expect(skillText).toContain("name: pio-antigravity");
    expect(skillText).toContain("description:");
    // Note: pio_app_serial_poll is an internal UI polling shim and plugins/** is outside PR-11 scope.
    for (const toolName of [
      ...EXPECTED_MODEL_TOOLS,
      ...EXPECTED_APP_ONLY_TOOLS.filter(
        (name) => name !== "pio_app_serial_poll",
      ),
      "pio_debug",
      "pio_run_target",
    ]) {
      expect(skillText, `SKILL.md missing tool ${toolName}`).toContain(
        `\`${toolName}\``,
      );
    }
    for (const uiUri of EXPECTED_UI_URIS) {
      expect(skillText, `SKILL.md missing UI URI ${uiUri}`).toContain(uiUri);
    }

    expect(
      fs.existsSync(path.join(PLUGIN_ROOT, "config", "default-policy.yaml")),
    ).toBe(false);

    const pkg = JSON.parse(
      fs.readFileSync(path.join(REPO_ROOT, "package.json"), "utf8"),
    ) as { scripts: Record<string, string> };
    expect(pkg.scripts["agy:build:apps"]).toBe("npm --prefix apps run build");
    expect(pkg.scripts["agy:build"]).toBe("tsc && npm run agy:build:apps");
    expect(pkg.scripts["agy:test"]).toBe(
      "PIO_AGY_REQUIRE_BUNDLES=1 vitest run tests/agy && npm --prefix apps test",
    );
    expect(pkg.scripts["agy:install:dev"]).toBe(
      "node plugins/pio-antigravity/scripts/install-dev-symlink.mjs",
    );
  });
});

describe("launch-pio-agy.mjs & install-dev-symlink.mjs", () => {
  it("augments PATH with existing PlatformIO/Homebrew bin dirs without duplicates", () => {
    const fakeHome = "/tmp/fake-home";
    const penvBin = path.join(fakeHome, ".platformio", "penv", "bin");
    const existingDirs = new Set([penvBin, "/opt/homebrew/bin"]);

    const augmented = buildAugmentedPath("/opt/homebrew/bin:/usr/bin:/bin", {
      homeDir: fakeHome,
      delimiter: ":",
      platform: "darwin",
      dirExists: (dir) => existingDirs.has(dir),
    });

    expect(augmented).toBe(`/opt/homebrew/bin:/usr/bin:/bin:${penvBin}`);
  });

  it("preserves caller PATH precedence when appending all existing fallback dirs", () => {
    const fakeHome = "/tmp/fake-home";
    const penvBin = path.join(fakeHome, ".platformio", "penv", "bin");
    const existingDirs = new Set([
      "/opt/homebrew/bin",
      "/usr/local/bin",
      penvBin,
    ]);

    const augmented = buildAugmentedPath("/custom/venv/bin:/usr/bin:/bin", {
      homeDir: fakeHome,
      delimiter: ":",
      platform: "darwin",
      dirExists: (dir) => existingDirs.has(dir),
    });

    expect(augmented).toBe(
      `/custom/venv/bin:/usr/bin:/bin:/opt/homebrew/bin:/usr/local/bin:${penvBin}`,
    );
  });

  it("skips non-existent fallback directories on disk", () => {
    const fakeHome = "/tmp/fake-home";
    const existingDirs = new Set(["/usr/local/bin"]);

    const augmented = buildAugmentedPath("/custom/bin:/usr/bin", {
      homeDir: fakeHome,
      delimiter: ":",
      platform: "darwin",
      dirExists: (dir) => existingDirs.has(dir),
    });

    expect(augmented).toBe("/custom/bin:/usr/bin:/usr/local/bin");
  });

  it("handles empty existingPath and deduplicates case-insensitively on win32", () => {
    const fakeHome = "/tmp/fake-home";
    const penvBin = path.join(fakeHome, ".platformio", "penv", "bin");
    const existingDirs = new Set([
      "/opt/homebrew/bin",
      "/usr/local/bin",
      penvBin,
    ]);

    const fromEmpty = buildAugmentedPath("", {
      homeDir: fakeHome,
      delimiter: ":",
      platform: "darwin",
      dirExists: (dir) => existingDirs.has(dir),
    });
    expect(fromEmpty).toBe(
      `/opt/homebrew/bin:/usr/local/bin:${penvBin}`,
    );

    const winAugmented = buildAugmentedPath(
      `/OPT/HOMEBREW/BIN;${penvBin.toUpperCase()};C:\\Windows\\System32`,
      {
        homeDir: fakeHome,
        delimiter: ";",
        platform: "win32",
        dirExists: (dir) => existingDirs.has(dir),
      },
    );
    expect(winAugmented).toBe(
      `/OPT/HOMEBREW/BIN;${penvBin.toUpperCase()};C:\\Windows\\System32;/usr/local/bin`,
    );
  });

  it("resolves symlinked plugin path via realpathSync to repo build/agy/index.js", () => {
    const tmpPluginsDir = createTempDir("pio-agy-symlink-resolve-");
    const linkedPlugin = path.join(tmpPluginsDir, "pio-antigravity");
    fs.symlinkSync(PLUGIN_ROOT, linkedPlugin, "dir");

    const resolved = resolveLauncherPaths({
      scriptPath: path.join(linkedPlugin, "scripts", "launch-pio-agy.mjs"),
    });

    expect(resolved.realScriptPath).toBe(fs.realpathSync(LAUNCHER_SCRIPT));
    expect(resolved.repoRoot).toBe(fs.realpathSync(REPO_ROOT));
    expect(resolved.targetEntry).toBe(
      path.join(fs.realpathSync(REPO_ROOT), "build", "agy", "index.js"),
    );
  });

  it("exits with code 1 and actionable message when build/agy/index.js is missing", () => {
    const unbuiltRoot = createTempDir("pio-agy-unbuilt-");
    const fakeScriptsDir = path.join(
      unbuiltRoot,
      "plugins",
      "pio-antigravity",
      "scripts",
    );
    fs.mkdirSync(fakeScriptsDir, { recursive: true });
    const copiedLauncher = path.join(fakeScriptsDir, "launch-pio-agy.mjs");
    fs.copyFileSync(LAUNCHER_SCRIPT, copiedLauncher);

    const run = spawnSync(process.execPath, [copiedLauncher], {
      encoding: "utf8",
    });

    expect(run.status).toBe(1);
    expect(run.stderr).toContain("Run npm run agy:build first");
  });

  it("supports install-dev-symlink.mjs --dry-run without mutating disk and idempotent install", () => {
    const tmpRoot = createTempDir("pio-agy-install-dryrun-");
    const targetPluginsDir = path.join(tmpRoot, "plugins");

    const dryRunOutput = execFileSync(
      process.execPath,
      [INSTALLER_SCRIPT, "--dry-run"],
      {
        encoding: "utf8",
        env: {
          ...process.env,
          PIO_AGY_PLUGINS_DIR: targetPluginsDir,
        },
      },
    );

    expect(dryRunOutput).toContain("[dry-run]");
    expect(dryRunOutput).toContain("pio-antigravity");
    expect(fs.existsSync(targetPluginsDir)).toBe(false);

    const firstInstall = installDevSymlink({ pluginsDir: targetPluginsDir });
    expect(firstInstall.action).toBe("created");
    expect(fs.lstatSync(firstInstall.linkPath).isSymbolicLink()).toBe(true);
    expect(fs.realpathSync(firstInstall.linkPath)).toBe(
      fs.realpathSync(PLUGIN_ROOT),
    );

    const secondInstall = installDevSymlink({ pluginsDir: targetPluginsDir });
    expect(secondInstall.action).toBe("unchanged");
  });
});

describe("Stdio MCP protocol integration", () => {
  it("serves 29 tools, pio_workbench({}), pio_serial_monitor({}), and all 3 ui:// resources from build/agy/index.js directly", async () => {
    expect(fs.existsSync(BUILT_SERVER_ENTRY)).toBe(true);

    const pluginDataDir = createTempDir("pio-agy-direct-pdata-");
    const serverDataDir = createTempDir("pio-agy-direct-sdata-");

    const client = new Client({
      name: "pio-agy-direct-protocol-test",
      version: "1.0.0",
    });
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [BUILT_SERVER_ENTRY, `--plugin-data=${pluginDataDir}`],
      cwd: REPO_ROOT,
      env: buildIsolatedEnv(serverDataDir),
    });

    try {
      await client.connect(transport);
      await assertServerProtocolSurface(client, pluginDataDir, serverDataDir);
    } finally {
      await client.close();
    }
  }, 30_000);

  it("serves the identical MCP protocol surface when launched via symlinked launch-pio-agy.mjs", async () => {
    expect(fs.existsSync(BUILT_SERVER_ENTRY)).toBe(true);

    const pluginsDir = createTempDir("pio-agy-sym-plugins-");
    const pluginDataDir = createTempDir("pio-agy-sym-pdata-");
    const serverDataDir = createTempDir("pio-agy-sym-sdata-");

    const { linkPath } = installDevSymlink({ pluginsDir });
    const symlinkedLauncher = path.join(
      linkPath,
      "scripts",
      "launch-pio-agy.mjs",
    );

    const client = new Client({
      name: "pio-agy-symlink-protocol-test",
      version: "1.0.0",
    });
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [symlinkedLauncher, `--plugin-data=${pluginDataDir}`],
      cwd: linkPath,
      env: buildIsolatedEnv(serverDataDir),
    });

    try {
      await client.connect(transport);
      await assertServerProtocolSurface(client, pluginDataDir, serverDataDir);
    } finally {
      await client.close();
    }
  }, 30_000);
});
