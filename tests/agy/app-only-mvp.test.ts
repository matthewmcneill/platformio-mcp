/**
 * Antigravity MVP App-Only Tools Unit Tests
 * Strictly Node-only Vitest suite exercising all 7 app-only tools
 * (`pio_app_snapshot`, `pio_app_poll_delta`, `pio_app_read_log_tail`,
 * `pio_app_save_prefs`, `pio_app_query_size_symbols`,
 * `pio_app_manage_workspaces`, `pio_app_serial_poll`) registered by
 * createAgyServer() over InMemoryTransport.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const hoistedMocks = vi.hoisted(() => ({
  getProjectContext: vi.fn(),
  isValidProject: vi.fn(),
  listDevices: vi.fn(),
  getSpoolerStates: vi.fn(),
  getWorkspaces: vi.fn(),
  addWorkspace: vi.fn(),
  rewriteRegistry: vi.fn(),
  getCommandHistory: vi.fn(),
  findCommandAcrossWorkspaces: vi.fn(),
  registerCommand: vi.fn(),
  updateCommandStatus: vi.fn(),
}));

vi.mock("../../src/tools/projects.js", () => ({
  getProjectContext: hoistedMocks.getProjectContext,
  isValidProject: hoistedMocks.isValidProject,
  getProjectConfig: vi.fn(),
  getSystemInfo: vi.fn(),
}));

vi.mock("../../src/tools/devices.js", () => ({
  listDevices: hoistedMocks.listDevices,
}));

vi.mock("../../src/tools/monitor.js", () => ({
  getSpoolerStates: hoistedMocks.getSpoolerStates,
}));

vi.mock("../../src/utils/workspace-registry.js", () => ({
  getWorkspaces: hoistedMocks.getWorkspaces,
  addWorkspace: hoistedMocks.addWorkspace,
  rewriteRegistry: hoistedMocks.rewriteRegistry,
}));

vi.mock("../../src/utils/command-registry.js", () => ({
  getCommandHistory: hoistedMocks.getCommandHistory,
  findCommandAcrossWorkspaces: hoistedMocks.findCommandAcrossWorkspaces,
  registerCommand: hoistedMocks.registerCommand,
  updateCommandStatus: hoistedMocks.updateCommandStatus,
}));

import { portalEvents } from "../../src/api/events.js";
import { createAgyServer, type AgyServerContext } from "../../src/agy/index.js";
import { measureJsonBytes } from "../../src/agy/result.js";
import { createEventTracker } from "../../src/agy/state/event-tracker.js";
import {
  ALL_WORKSPACES_SCOPE,
  PrefsStore,
} from "../../src/agy/state/prefs-store.js";
import {
  MAX_APP_LOG_TAIL_BYTES,
  MAX_COMMAND_PAYLOAD_BYTES,
  compactCommandRecord,
  registerMvpAppTools,
} from "../../src/agy/tools/app-only.js";
import { disablePolicyBypassMode } from "../../src/core/policy/bypass.js";
import { hardwareLockManager } from "../../src/utils/lock-manager.js";

function writeDiskCommandHistory(
  wsDir: string,
  records: Array<Record<string, unknown>>,
): string {
  const historyPath = path.join(
    wsDir,
    ".pio-mcp-workspace",
    "registry",
    "command_history.json",
  );
  fs.mkdirSync(path.dirname(historyPath), { recursive: true });
  fs.writeFileSync(historyPath, JSON.stringify(records, null, 2), "utf8");
  return historyPath;
}

const EXPECTED_ALL_TOOL_NAMES = [
  "pio_app_manage_workspaces",
  "pio_app_poll_delta",
  "pio_app_query_size_symbols",
  "pio_app_read_log_tail",
  "pio_app_save_prefs",
  "pio_app_serial_poll",
  "pio_app_snapshot",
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

const EXPECTED_APP_ONLY_NAMES = [
  "pio_app_manage_workspaces",
  "pio_app_poll_delta",
  "pio_app_query_size_symbols",
  "pio_app_read_log_tail",
  "pio_app_save_prefs",
  "pio_app_serial_poll",
  "pio_app_snapshot",
];

describe("Antigravity 7 app-only tools", () => {
  let tempRoot: string;
  let pluginDataDir: string;
  let dataDir: string;
  let projectDir: string;
  let ctx: AgyServerContext;
  let client: Client;

  beforeEach(async () => {
    disablePolicyBypassMode();
    vi.clearAllMocks();

    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "pio-agy-app-only-"));
    pluginDataDir = path.join(tempRoot, "plugin-data");
    dataDir = path.join(tempRoot, "server-data");
    projectDir = path.join(tempRoot, "firmware");
    fs.mkdirSync(dataDir, { recursive: true });
    fs.mkdirSync(projectDir, { recursive: true });
    vi.stubEnv("PIO_MCP_DATA_DIR", dataDir);

    const existingLock = hardwareLockManager.getLockStatus();
    if (existingLock.isLocked && existingLock.sessionId) {
      hardwareLockManager.releaseLock(existingLock.sessionId);
    }

    hoistedMocks.listDevices.mockResolvedValue([
      {
        port: "/dev/cu.usbmodem201",
        description: "ESP32-C3",
        hwid: "USB VID:PID=303A:1001",
        detectedBoard: "esp32-c3-devkitm-1",
      },
    ]);
    hoistedMocks.getSpoolerStates.mockReturnValue({
      "/dev/cu.usbmodem201": {
        baudRate: 115200,
        environment: "esp32c3",
        startedAt: "2026-11-26T00:00:00.000Z",
      },
    });
    hoistedMocks.getWorkspaces.mockResolvedValue([projectDir]);
    hoistedMocks.addWorkspace.mockResolvedValue(undefined);
    hoistedMocks.rewriteRegistry.mockResolvedValue(undefined);
    hoistedMocks.isValidProject.mockResolvedValue(true);
    hoistedMocks.getCommandHistory.mockReturnValue([]);
    hoistedMocks.findCommandAcrossWorkspaces.mockResolvedValue(undefined);
    hoistedMocks.registerCommand.mockResolvedValue(undefined);
    hoistedMocks.updateCommandStatus.mockResolvedValue(undefined);
    hoistedMocks.getProjectContext.mockResolvedValue({
      projectDir,
      hasPlatformioIni: true,
      environments: ["esp32c3"],
      defaultEnvironment: "esp32c3",
      sourceFiles: ["src/main.cpp"],
      cacheReady: true,
      connectedDevices: [],
      nextSteps: [],
    });

    ctx = createAgyServer({ pluginDataDir });
    const [clientTransport, serverTransport] =
      InMemoryTransport.createLinkedPair();
    client = new Client({ name: "app-only-mvp-test", version: "1.0.0" });
    await ctx.server.connect(serverTransport);
    await client.connect(clientTransport);
  });

  afterEach(async () => {
    try {
      await client?.close();
    } catch {
      // Ignore cleanup errors on closed transport.
    }
    try {
      await ctx?.dispose();
    } catch {
      // Ignore disposal errors.
    }
    const existingLock = hardwareLockManager.getLockStatus();
    if (existingLock.isLocked && existingLock.sessionId) {
      hardwareLockManager.releaseLock(existingLock.sessionId);
    }
    disablePolicyBypassMode();
    vi.unstubAllEnvs();
    fs.rmSync(tempRoot, { recursive: true, force: true });
  });

  it("exposes all 29 tools on raw tools/list with visibility:['app'] strictly on the 7 app-only tools", async () => {
    const listed = await client.listTools();
    expect(listed.tools.map((t) => t.name).sort()).toEqual(
      EXPECTED_ALL_TOOL_NAMES,
    );

    const byName = new Map(listed.tools.map((t) => [t.name, t]));
    for (const appName of EXPECTED_APP_ONLY_NAMES) {
      const tool = byName.get(appName);
      expect(tool, `Missing ${appName}`).toBeDefined();
      expect(tool?._meta?.ui).toEqual({ visibility: ["app"] });
    }

    for (const tool of listed.tools) {
      if (!EXPECTED_APP_ONLY_NAMES.includes(tool.name)) {
        const uiMeta = tool._meta?.ui as { visibility?: unknown } | undefined;
        expect(uiMeta?.visibility).toBeUndefined();
      }
    }

    for (const roAppTool of [
      "pio_app_snapshot",
      "pio_app_poll_delta",
      "pio_app_read_log_tail",
      "pio_app_query_size_symbols",
      "pio_app_serial_poll",
    ]) {
      expect(byName.get(roAppTool)?.annotations).toMatchObject({
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
      });
    }

    expect(byName.get("pio_app_save_prefs")?.annotations).toMatchObject({
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
    });
    expect(byName.get("pio_app_manage_workspaces")?.annotations).toMatchObject({
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
    });
  });

  it("keeps revision and command history untouched when polling pio_app_snapshot and idle pio_app_poll_delta", async () => {
    const activitySpy = vi.fn();
    const workspaceSpy = vi.fn();
    portalEvents.on("agent_activity", activitySpy);
    portalEvents.on("workspace_state", workspaceSpy);

    try {
      const initialRev = ctx.tracker.getRevision();

      const snapRes = await client.callTool({
        name: "pio_app_snapshot",
        arguments: {},
      });
      expect(snapRes.isError).toBeUndefined();
      expect(ctx.tracker.isHardwareScanActive()).toBe(true);
      expect(ctx.tracker.getRevision()).toBe(initialRev);
      expect(hoistedMocks.registerCommand).not.toHaveBeenCalled();
      expect(hoistedMocks.updateCommandStatus).not.toHaveBeenCalled();
      expect(activitySpy).not.toHaveBeenCalled();
      expect(workspaceSpy).not.toHaveBeenCalled();

      const snap = snapRes.structuredContent as Record<string, unknown>;
      expect(snap.activeProjectDir).toBe(projectDir);
      expect(snap.workspaces).toEqual([projectDir]);
      expect(Array.isArray(snap.devices)).toBe(true);
      expect(snap.spoolers).toHaveProperty("/dev/cu.usbmodem201");
      expect(snap.lockState).toMatchObject({ isLocked: false });
      expect(snap.revision).toBe(initialRev);
      expect(snap.projectContext).toMatchObject({
        projectDir,
        hasPlatformioIni: true,
      });
      expect(
        fs.existsSync(path.join(projectDir, ".pio-mcp-workspace", "registry")),
      ).toBe(false);
      expect(measureJsonBytes(snap)).toBeLessThan(256 * 1024);

      // Idle poll returns { unchanged: true, revision } and leaves revision unchanged.
      const idlePollRes = await client.callTool({
        name: "pio_app_poll_delta",
        arguments: { sinceRevision: initialRev },
      });
      expect(idlePollRes.isError).toBeUndefined();
      expect(idlePollRes.structuredContent).toEqual({
        unchanged: true,
        revision: initialRev,
      });
      expect(measureJsonBytes(idlePollRes.structuredContent)).toBeLessThan(
        2 * 1024,
      );
      expect(ctx.tracker.getRevision()).toBe(initialRev);
      expect(hoistedMocks.registerCommand).not.toHaveBeenCalled();
      expect(activitySpy).not.toHaveBeenCalled();

      // Emit portalEvents changes and verify coalesced delta + log cursor advancement.
      const pollCommands = [
        {
          id: "cmd-poll-1",
          commandDesc: "pio run",
          timestamp: 1700000001000,
          status: "success",
          tasks: [{ taskId: "task-poll-1", type: "build", status: "success" }],
          mcpToolName: "pio_build",
          source: "agent",
        },
      ];
      hoistedMocks.getCommandHistory.mockReturnValue(pollCommands);
      writeDiskCommandHistory(projectDir, pollCommands);
      portalEvents.emitTaskLog(
        projectDir,
        "task-poll-1",
        "Compiling main.cpp token=secret123\n",
      );
      portalEvents.emitSerialLog("/dev/cu.usbmodem201", "BOOT OK\nREADY\n", "task-mon-1");
      portalEvents.emitCommandHistoryUpdated(projectDir);

      const activePollRes = await client.callTool({
        name: "pio_app_poll_delta",
        arguments: {
          projectDir,
          sinceRevision: initialRev,
          activeTaskId: "task-poll-1",
          logCursor: 0,
          serialCursors: { "task-mon-1": 0 },
        },
      });
      expect(activePollRes.isError).toBeUndefined();
      const delta = activePollRes.structuredContent as Record<string, unknown>;
      expect(delta.unchanged).toBe(false);
      expect(typeof delta.revision).toBe("number");
      expect(Number(delta.revision)).toBeGreaterThan(initialRev);
      expect(delta.dirty).toMatchObject({ commands: true, logs: true });
      expect((delta.commands as unknown[]).length).toBe(1);
      expect(delta.buildLogDelta).toEqual(["Compiling main.cpp [REDACTED_SECRET]"]);
      expect(delta.nextLogCursor).toBe(1);
      expect(delta.serialLogDeltas).toMatchObject({
        "task-mon-1": {
          lines: ["BOOT OK", "READY"],
          nextCursor: 2,
        },
      });
      expect(measureJsonBytes(delta)).toBeLessThan(128 * 1024);

      // Polling again at the returned revision with updated cursors is idle.
      const nextPollRes = await client.callTool({
        name: "pio_app_poll_delta",
        arguments: {
          projectDir,
          sinceRevision: Number(delta.revision),
          activeTaskId: "task-poll-1",
          logCursor: Number(delta.nextLogCursor),
          serialCursors: { "task-mon-1": 2 },
        },
      });
      expect(nextPollRes.structuredContent).toEqual({
        unchanged: true,
        revision: delta.revision,
      });
    } finally {
      portalEvents.off("agent_activity", activitySpy);
      portalEvents.off("workspace_state", workspaceSpy);
    }
  });

  it("skips getProjectContext when no active workspace exists", async () => {
    hoistedMocks.getWorkspaces.mockResolvedValue([]);

    const res = await client.callTool({
      name: "pio_app_snapshot",
      arguments: {},
    });
    expect(res.isError).toBeUndefined();
    expect(hoistedMocks.getProjectContext).not.toHaveBeenCalled();
    const sc = res.structuredContent as Record<string, unknown>;
    expect(sc.activeProjectDir).toBeNull();
    expect(sc.projectContext).toBeUndefined();
  });

  it("enforces 128 KB ceiling, redacts secrets, resolves history/buffers, and rejects path traversal in pio_app_read_log_tail", async () => {
    const wsLogsDir = path.join(projectDir, ".pio-mcp-workspace", "logs");
    fs.mkdirSync(wsLogsDir, { recursive: true });

    // 1. Oversized log file (> 200 KB) with embedded secret in the tail.
    const bigLogPath = path.join(wsLogsDir, "build-big.log");
    const prefix = "A".repeat(200 * 1024);
    const tailLine = "\n[INFO] OPENAI_API_KEY=sk-live-supersecret999\n";
    fs.writeFileSync(bigLogPath, `${prefix}${tailLine}`, "utf8");

    const bigRes = await client.callTool({
      name: "pio_app_read_log_tail",
      arguments: {
        projectDir,
        logPath: bigLogPath,
        maxBytes: MAX_APP_LOG_TAIL_BYTES,
      },
    });
    expect(bigRes.isError).toBeUndefined();
    const bigSc = bigRes.structuredContent as {
      logPath: string;
      text: string;
      bytesReturned: number;
      truncated: boolean;
    };
    expect(bigSc.logPath).toBe(fs.realpathSync(bigLogPath));
    expect(bigSc.truncated).toBe(true);
    expect(bigSc.bytesReturned).toBeLessThanOrEqual(MAX_APP_LOG_TAIL_BYTES);
    expect(Buffer.byteLength(bigSc.text, "utf8")).toBe(bigSc.bytesReturned);
    expect(bigSc.text).toContain("[REDACTED_SECRET]");
    expect(bigSc.text).not.toContain("sk-live-supersecret999");

    // 2. Log file inside SERVER_DATA_DIR (PIO_MCP_DATA_DIR) without projectDir.
    const globalLogPath = path.join(dataDir, "logs", "global.log");
    fs.mkdirSync(path.dirname(globalLogPath), { recursive: true });
    fs.writeFileSync(globalLogPath, "wifi_password=mysecretpass\nREADY\n", "utf8");

    const globalRes = await client.callTool({
      name: "pio_app_read_log_tail",
      arguments: { logPath: globalLogPath },
    });
    expect(globalRes.isError).toBeUndefined();
    const globalSc = globalRes.structuredContent as {
      text: string;
      truncated: boolean;
    };
    expect(globalSc.truncated).toBe(false);
    expect(globalSc.text).toContain("[REDACTED_SECRET]");
    expect(globalSc.text).not.toContain("mysecretpass");

    // 3. Task ID lookup via command history & in-memory EventTracker buffer fallback.
    hoistedMocks.getCommandHistory.mockReturnValue([
      {
        id: "cmd-log-1",
        commandDesc: "pio run",
        timestamp: 1700000002000,
        status: "success",
        tasks: [
          {
            taskId: "task-log-1",
            type: "build",
            status: "success",
            logPaths: [bigLogPath],
          },
        ],
      },
    ]);
    const byTaskRes = await client.callTool({
      name: "pio_app_read_log_tail",
      arguments: { projectDir, taskId: "task-log-1", maxBytes: 4096 },
    });
    expect(byTaskRes.isError).toBeUndefined();
    expect((byTaskRes.structuredContent as { bytesReturned: number }).bytesReturned).toBeLessThanOrEqual(4096);

    portalEvents.emitTaskLog(
      projectDir,
      "task-mem-1",
      "Line 1 GITHUB_TOKEN=ghp_abc123\n",
    );
    const memRes = await client.callTool({
      name: "pio_app_read_log_tail",
      arguments: { taskId: "task-mem-1" },
    });
    expect(memRes.isError).toBeUndefined();
    expect((memRes.structuredContent as { logPath: null; text: string })).toMatchObject({
      logPath: null,
      text: "Line 1 [REDACTED_SECRET]",
    });

    // 4. Reject out-of-workspace traversal, source files outside .pio-mcp-workspace, and symlinks.
    const outsideFile = path.join(tempRoot, "secret.txt");
    fs.writeFileSync(outsideFile, "TOP_SECRET", "utf8");
    const projectSourceFile = path.join(projectDir, "src", "main.cpp");
    fs.mkdirSync(path.dirname(projectSourceFile), { recursive: true });
    fs.writeFileSync(projectSourceFile, "// main", "utf8");
    const symlinkEscape = path.join(wsLogsDir, "escape.log");
    fs.symlinkSync(outsideFile, symlinkEscape);

    for (const badPath of [
      "/etc/passwd",
      path.join(wsLogsDir, "..", "..", "..", "etc", "passwd"),
      outsideFile,
      projectSourceFile,
      symlinkEscape,
    ]) {
      const badRes = await client.callTool({
        name: "pio_app_read_log_tail",
        arguments: { projectDir, logPath: badPath },
      });
      expect(badRes.isError, `Expected rejection for ${badPath}`).toBe(true);
      expect(badRes.structuredContent).toMatchObject({
        success: false,
        code: "INVALID_LOG_PATH",
      });
    }
  });

  it("atomically persists and reloads UI prefs via pio_app_save_prefs in --plugin-data", async () => {
    const saveRes = await client.callTool({
      name: "pio_app_save_prefs",
      arguments: {
        activeWorkspace: projectDir,
        autoTrack: false,
        sourceFilter: "agent",
        openTabs: [
          { id: "tab-1", title: "Build Log", type: "log", taskId: "task-1" },
          { id: "tab-2", title: "UART0", kind: "serial", port: "/dev/cu.usbmodem201" },
        ],
        serialFilters: { "/dev/cu.usbmodem201": "ERROR|Guru" },
      },
    });

    expect(saveRes.isError).toBeUndefined();
    const sc = saveRes.structuredContent as Record<string, unknown>;
    expect(sc.saved).toBe(true);
    expect(typeof sc.updatedAt).toBe("string");
    expect(measureJsonBytes(sc)).toBeLessThan(4 * 1024);

    const reloadedStore = new PrefsStore(pluginDataDir);
    expect(reloadedStore.get()).toMatchObject({
      activeWorkspace: path.resolve(projectDir),
      autoTrack: false,
      sourceFilter: "agent",
      openTabs: [
        { id: "tab-1", kind: "log", title: "Build Log", taskId: "task-1" },
        { id: "tab-2", kind: "serial", title: "UART0", port: "/dev/cu.usbmodem201" },
      ],
      serialFilters: { "/dev/cu.usbmodem201": "ERROR|Guru" },
    });
    expect(fs.readdirSync(pluginDataDir)).toEqual(["ui-prefs.json"]);

    // Reject filesystem root '/' as activeWorkspace.
    const fsRoot = path.parse(process.cwd()).root;
    const rootRes = await client.callTool({
      name: "pio_app_save_prefs",
      arguments: { activeWorkspace: fsRoot },
    });
    expect(rootRes.isError).toBe(true);
    expect(rootRes.structuredContent).toMatchObject({
      success: false,
      code: "INVALID_PROJECT_DIR",
    });
  });

  it("manages workspaces (list, add, remove) without mutating command history or tracker revision", async () => {
    const secondProjectDir = path.join(tempRoot, "second-firmware");
    fs.mkdirSync(secondProjectDir, { recursive: true });

    const activitySpy = vi.fn();
    const workspaceSpy = vi.fn();
    portalEvents.on("agent_activity", activitySpy);
    portalEvents.on("workspace_state", workspaceSpy);

    try {
      const initialRev = ctx.tracker.getRevision();

      // 1. list
      const listRes = await client.callTool({
        name: "pio_app_manage_workspaces",
        arguments: { action: "list" },
      });
      expect(listRes.isError).toBeUndefined();
      expect(listRes.structuredContent).toMatchObject({
        action: "list",
        workspaces: [projectDir],
        activeProjectDir: projectDir,
      });
      expect(measureJsonBytes(listRes.structuredContent)).toBeLessThan(
        32 * 1024,
      );

      // 2. Reject filesystem root '/' and empty dir
      const fsRoot = path.parse(process.cwd()).root;
      for (const badDir of [fsRoot, "   "]) {
        const badRes = await client.callTool({
          name: "pio_app_manage_workspaces",
          arguments: { action: "add", dir: badDir },
        });
        expect(badRes.isError).toBe(true);
        expect(badRes.structuredContent).toMatchObject({
          success: false,
          code: "INVALID_PROJECT_DIR",
        });
      }

      // 3. Reject non-PlatformIO directory (isValidProject === false)
      hoistedMocks.isValidProject.mockResolvedValueOnce(false);
      const invalidRes = await client.callTool({
        name: "pio_app_manage_workspaces",
        arguments: { action: "add", dir: secondProjectDir },
      });
      expect(invalidRes.isError).toBe(true);
      expect(invalidRes.structuredContent).toMatchObject({
        success: false,
        code: "INVALID_PLATFORMIO_PROJECT",
      });
      expect(hoistedMocks.addWorkspace).not.toHaveBeenCalled();

      // 4. Add valid workspace
      let registered = [projectDir];
      hoistedMocks.addWorkspace.mockImplementation(async (dir: string) => {
        if (!registered.includes(dir)) {
          registered = [dir, ...registered];
        }
      });
      hoistedMocks.getWorkspaces.mockImplementation(async () => registered);

      const addRes = await client.callTool({
        name: "pio_app_manage_workspaces",
        arguments: { action: "add", dir: secondProjectDir },
      });
      expect(addRes.isError).toBeUndefined();
      expect(hoistedMocks.addWorkspace).toHaveBeenCalledWith(
        path.resolve(secondProjectDir),
      );
      expect(addRes.structuredContent).toMatchObject({
        action: "add",
        workspaces: [path.resolve(secondProjectDir), projectDir],
        activeProjectDir: path.resolve(secondProjectDir),
        prefs: { activeWorkspace: path.resolve(secondProjectDir) },
      });
      expect(measureJsonBytes(addRes.structuredContent)).toBeLessThan(
        32 * 1024,
      );

      // 5. Remove active workspace -> falls back to remaining workspace
      hoistedMocks.rewriteRegistry.mockImplementation(async (dirs: string[]) => {
        registered = [...dirs];
      });
      const removeFirstRes = await client.callTool({
        name: "pio_app_manage_workspaces",
        arguments: { action: "remove", dir: secondProjectDir },
      });
      expect(removeFirstRes.isError).toBeUndefined();
      expect(hoistedMocks.rewriteRegistry).toHaveBeenCalledWith([projectDir]);
      expect(removeFirstRes.structuredContent).toMatchObject({
        action: "remove",
        workspaces: [projectDir],
        activeProjectDir: projectDir,
        prefs: { activeWorkspace: projectDir },
      });

      // 6. Remove last workspace -> clears activeWorkspace cleanly and snapshot returns null
      const removeLastRes = await client.callTool({
        name: "pio_app_manage_workspaces",
        arguments: { action: "remove", dir: projectDir },
      });
      expect(removeLastRes.isError).toBeUndefined();
      expect(hoistedMocks.rewriteRegistry).toHaveBeenLastCalledWith([]);
      expect(removeLastRes.structuredContent).toMatchObject({
        action: "remove",
        workspaces: [],
        activeProjectDir: null,
        prefs: { activeWorkspace: "" },
      });

      const snapAfterRemove = await client.callTool({
        name: "pio_app_snapshot",
        arguments: {},
      });
      expect(snapAfterRemove.isError).toBeUndefined();
      expect(snapAfterRemove.structuredContent).toMatchObject({
        activeProjectDir: null,
        workspaces: [],
      });

      // Strict { recordCommand: false, emitActivity: false } invariant
      expect(ctx.tracker.getRevision()).toBe(initialRev);
      expect(hoistedMocks.registerCommand).not.toHaveBeenCalled();
      expect(hoistedMocks.updateCommandStatus).not.toHaveBeenCalled();
      expect(activitySpy).not.toHaveBeenCalled();
      expect(workspaceSpy).not.toHaveBeenCalled();
    } finally {
      portalEvents.off("agent_activity", activitySpy);
      portalEvents.off("workspace_state", workspaceSpy);
    }
  });

  it("persists hasLogsOnly round-trip via pio_app_save_prefs and pio_app_snapshot", async () => {
    const enableRes = await client.callTool({
      name: "pio_app_save_prefs",
      arguments: { hasLogsOnly: true },
    });
    expect(enableRes.isError).toBeUndefined();
    expect(enableRes.structuredContent).toMatchObject({
      saved: true,
      prefs: { hasLogsOnly: true },
    });

    const snapTrue = await client.callTool({
      name: "pio_app_snapshot",
      arguments: {},
    });
    expect(snapTrue.isError).toBeUndefined();
    expect(snapTrue.structuredContent).toMatchObject({
      prefs: { hasLogsOnly: true },
    });

    const disableRes = await client.callTool({
      name: "pio_app_save_prefs",
      arguments: { hasLogsOnly: false },
    });
    expect(disableRes.isError).toBeUndefined();
    expect(disableRes.structuredContent).toMatchObject({
      saved: true,
      prefs: { hasLogsOnly: false },
    });

    const snapFalse = await client.callTool({
      name: "pio_app_snapshot",
      arguments: {},
    });
    expect(snapFalse.isError).toBeUndefined();
    expect(snapFalse.structuredContent).toMatchObject({
      prefs: { hasLogsOnly: false },
    });
    expect(new PrefsStore(pluginDataDir).get().hasLogsOnly).toBe(false);
  });

  it("persists and merges per-workspace selectedEnvs across workspaces via pio_app_save_prefs and pio_app_snapshot", async () => {
    const firstSaveRes = await client.callTool({
      name: "pio_app_save_prefs",
      arguments: {
        selectedEnvs: { "/tmp/ws-a": "esp32s3" },
      },
    });
    expect(firstSaveRes.isError).toBeUndefined();
    expect(firstSaveRes.structuredContent).toMatchObject({
      saved: true,
      prefs: {
        selectedEnvs: { "/tmp/ws-a": "esp32s3" },
      },
    });

    const secondSaveRes = await client.callTool({
      name: "pio_app_save_prefs",
      arguments: {
        selectedEnvs: { "/tmp/ws-b": "nucleo_f401re" },
      },
    });
    expect(secondSaveRes.isError).toBeUndefined();
    expect(secondSaveRes.structuredContent).toMatchObject({
      saved: true,
      prefs: {
        selectedEnvs: {
          "/tmp/ws-a": "esp32s3",
          "/tmp/ws-b": "nucleo_f401re",
        },
      },
    });

    const snapRes = await client.callTool({
      name: "pio_app_snapshot",
      arguments: {},
    });
    expect(snapRes.isError).toBeUndefined();
    expect(snapRes.structuredContent).toMatchObject({
      prefs: {
        selectedEnvs: {
          "/tmp/ws-a": "esp32s3",
          "/tmp/ws-b": "nucleo_f401re",
        },
      },
    });
    expect(new PrefsStore(pluginDataDir).get().selectedEnvs).toEqual({
      "/tmp/ws-a": "esp32s3",
      "/tmp/ws-b": "nucleo_f401re",
    });
  });

  it("discovers savedLogs newest-first, skips symlinks and non-regular/non-.log entries, caps at 30, and returns [] when absent", async () => {
    // 1. Returns [] when .pio-mcp-workspace/logs/ does not exist.
    const missingLogsSnap = await client.callTool({
      name: "pio_app_snapshot",
      arguments: {},
    });
    expect(missingLogsSnap.isError).toBeUndefined();
    expect(
      (missingLogsSnap.structuredContent as { savedLogs?: unknown[] }).savedLogs,
    ).toEqual([]);

    // 2. Populate root logs/ and all 4 subdirs plus symlink, non-.log file, and directory ending in .log.
    const logsRoot = path.join(projectDir, ".pio-mcp-workspace", "logs");
    const subdirs = ["build", "upload", "test", "serial"] as const;
    for (const sub of subdirs) {
      fs.mkdirSync(path.join(logsRoot, sub), { recursive: true });
    }

    const rootLog = path.join(logsRoot, "root-session.log");
    const buildLogA = path.join(logsRoot, "build", "build-a.log");
    const buildLogB = path.join(logsRoot, "build", "build-b.log");
    const uploadLog = path.join(logsRoot, "upload", "upload-1.log");
    const testLog = path.join(logsRoot, "test", "test-1.log");
    const serialLog = path.join(logsRoot, "serial", "serial-1.log");

    fs.writeFileSync(rootLog, "root", "utf8");
    fs.writeFileSync(buildLogA, "buildA", "utf8");
    fs.writeFileSync(buildLogB, "buildB", "utf8");
    fs.writeFileSync(uploadLog, "upload", "utf8");
    fs.writeFileSync(testLog, "test", "utf8");
    fs.writeFileSync(serialLog, "serial", "utf8");

    // Non-regular and non-.log entries that must be excluded.
    fs.writeFileSync(path.join(logsRoot, "notes.txt"), "ignore", "utf8");
    fs.mkdirSync(path.join(logsRoot, "dir-entry.log"), { recursive: true });
    fs.mkdirSync(path.join(logsRoot, "other"), { recursive: true });
    fs.writeFileSync(
      path.join(logsRoot, "other", "ignored-subdir.log"),
      "ignore",
      "utf8",
    );
    fs.symlinkSync(buildLogA, path.join(logsRoot, "latest-build.log"));
    fs.symlinkSync(
      uploadLog,
      path.join(logsRoot, "upload", "latest-upload.log"),
    );

    // Deterministic mtimes (with tie between buildLogA and buildLogB to test path tie-breaker).
    const baseMs = 1_700_000_000_000;
    fs.utimesSync(rootLog, new Date(baseMs + 1000), new Date(baseMs + 1000));
    fs.utimesSync(testLog, new Date(baseMs + 2000), new Date(baseMs + 2000));
    fs.utimesSync(uploadLog, new Date(baseMs + 3000), new Date(baseMs + 3000));
    fs.utimesSync(buildLogB, new Date(baseMs + 4000), new Date(baseMs + 4000));
    fs.utimesSync(buildLogA, new Date(baseMs + 4000), new Date(baseMs + 4000));
    fs.utimesSync(serialLog, new Date(baseMs + 5000), new Date(baseMs + 5000));

    const snap = await client.callTool({
      name: "pio_app_snapshot",
      arguments: {},
    });
    expect(snap.isError).toBeUndefined();
    const savedLogs = (
      snap.structuredContent as {
        savedLogs: Array<{
          path: string;
          name: string;
          category: string;
          sizeBytes: number;
          mtimeMs: number;
        }>;
      }
    ).savedLogs;

    expect(savedLogs.map((entry) => [entry.name, entry.category])).toEqual([
      ["serial-1.log", "serial"],
      ["build-a.log", "build"],
      ["build-b.log", "build"],
      ["upload-1.log", "upload"],
      ["test-1.log", "test"],
      ["root-session.log", "logs"],
    ]);

    for (const entry of savedLogs) {
      expect(typeof entry.path).toBe("string");
      expect(entry.sizeBytes).toBeGreaterThan(0);
      expect(typeof entry.mtimeMs).toBe("number");
    }

    // 3. Verify 30-entry cap when > 30 .log files exist.
    for (let i = 0; i < 32; i++) {
      const extraPath = path.join(
        logsRoot,
        "build",
        `extra-${String(i).padStart(2, "0")}.log`,
      );
      fs.writeFileSync(extraPath, `extra ${i}`, "utf8");
      const ts = baseMs + 10_000 + i * 1000;
      fs.utimesSync(extraPath, new Date(ts), new Date(ts));
    }

    const cappedSnap = await client.callTool({
      name: "pio_app_snapshot",
      arguments: {},
    });
    expect(cappedSnap.isError).toBeUndefined();
    const cappedSc = cappedSnap.structuredContent as {
      savedLogs: Array<{ name: string; mtimeMs: number }>;
    };
    expect(cappedSc.savedLogs).toHaveLength(30);
    expect(cappedSc.savedLogs[0]?.name).toBe("extra-31.log");
    expect(cappedSc.savedLogs[29]?.name).toBe("extra-02.log");
    expect(measureJsonBytes(cappedSc)).toBeLessThan(256 * 1024);
  });

  it("exposes secret-redacted, byte-bounded mcpRequest, mcpResponse, task.commandDesc, and task.pid across snapshot, delta, and workbench", async () => {
    const initialRev = ctx.tracker.getRevision();
    const oversizedResponse = {
      status: "success",
      secret: "Authorization: Bearer super_secret_bearer_token_123456",
      apiKey: "OPENAI_API_KEY=sk-live-supersecret999",
      hugeOutput: "X".repeat(6000),
    };

    const detailCommands = [
      {
        id: "cmd-detail-1",
        commandDesc: "pio run -e esp32c3",
        timestamp: 1700000002000,
        status: "success",
        mcpToolName: "pio_build",
        source: "agent",
        mcpRequest: {
          projectDir,
          environment: "esp32c3",
          authHeader: "Authorization: Bearer my_secret_token_abcdefghij",
          envOverride: "PASSWORD=my_db_password_123",
        },
        mcpResponse: oversizedResponse,
        tasks: [
          {
            taskId: "task-detail-1",
            type: "build",
            status: "success",
            commandDesc:
              "pio run -e esp32c3 --build-flag=-DAPI_KEY=sk_test_secret_12345 -DPASSWORD=topsecret",
            pid: 42424,
            exitCode: 0,
            logPaths: [path.join(projectDir, ".pio-mcp-workspace", "logs", "build.log")],
          },
        ],
      },
    ];
    hoistedMocks.getCommandHistory.mockReturnValue(detailCommands);
    writeDiskCommandHistory(projectDir, detailCommands);

    const snapRes = await client.callTool({
      name: "pio_app_snapshot",
      arguments: {},
    });
    expect(snapRes.isError).toBeUndefined();
    const snapSc = snapRes.structuredContent as {
      commands: Array<Record<string, unknown>>;
    };
    expect(measureJsonBytes(snapSc)).toBeLessThan(256 * 1024);
    expect(snapSc.commands).toHaveLength(1);

    const snapCmd = snapSc.commands[0] as {
      mcpRequest: {
        projectDir: string;
        environment: string;
        authHeader: string;
        envOverride: string;
      };
      mcpResponse: { truncated: boolean; preview: string };
      tasks: Array<{
        taskId: string;
        commandDesc?: string;
        pid?: number;
        exitCode?: number;
      }>;
    };

    expect(snapCmd.mcpRequest.projectDir).toBe(projectDir);
    expect(snapCmd.mcpRequest.environment).toBe("esp32c3");
    expect(snapCmd.mcpRequest.authHeader).toContain("[REDACTED_SECRET]");
    expect(snapCmd.mcpRequest.authHeader).not.toContain("my_secret_token_abcdefghij");
    expect(snapCmd.mcpRequest.envOverride).toContain("[REDACTED_SECRET]");
    expect(snapCmd.mcpRequest.envOverride).not.toContain("my_db_password_123");

    expect(snapCmd.mcpResponse.truncated).toBe(true);
    expect(typeof snapCmd.mcpResponse.preview).toBe("string");
    expect(measureJsonBytes(snapCmd.mcpResponse)).toBeLessThanOrEqual(
      MAX_COMMAND_PAYLOAD_BYTES,
    );
    expect(snapCmd.mcpResponse.preview).toContain("[REDACTED_SECRET]");
    expect(snapCmd.mcpResponse.preview).not.toContain("super_secret_bearer_token_123456");
    expect(snapCmd.mcpResponse.preview).not.toContain("sk-live-supersecret999");

    expect(snapCmd.tasks[0]?.pid).toBe(42424);
    expect(snapCmd.tasks[0]?.commandDesc).toContain("[REDACTED_SECRET]");
    expect(snapCmd.tasks[0]?.commandDesc).not.toContain("sk_test_secret_12345");
    expect(snapCmd.tasks[0]?.commandDesc).not.toContain("topsecret");

    // Verify pio_app_poll_delta returns the same bounded & redacted command shape.
    portalEvents.emitCommandHistoryUpdated(projectDir);
    const deltaRes = await client.callTool({
      name: "pio_app_poll_delta",
      arguments: {
        projectDir,
        sinceRevision: initialRev,
      },
    });
    expect(deltaRes.isError).toBeUndefined();
    const deltaSc = deltaRes.structuredContent as {
      unchanged: boolean;
      commands: Array<Record<string, unknown>>;
    };
    expect(deltaSc.unchanged).toBe(false);
    expect(measureJsonBytes(deltaSc)).toBeLessThan(128 * 1024);
    expect(deltaSc.commands).toEqual(snapSc.commands);

    // Verify pio_workbench shares the exact same compactCommandRecord contract.
    const workbenchRes = await client.callTool({
      name: "pio_workbench",
      arguments: { projectDir },
    });
    expect(workbenchRes.isError).toBeUndefined();
    const workbenchSc = workbenchRes.structuredContent as {
      commands: Array<Record<string, unknown>>;
    };
    expect(workbenchSc.commands).toEqual(snapSc.commands);
  });

  it("bounds oversized string and surrogate-pair payloads cleanly in compactCommandRecord", () => {
    const emojiString = `${"🚀".repeat(1200)} token=secret123`;
    const compacted = compactCommandRecord({
      id: "cmd-surrogate-1",
      commandDesc: "pio test PASSWORD=inlinepass",
      timestamp: 1700000003000,
      status: "error",
      mcpToolName: "pio_test",
      source: "agent",
      mcpRequest: emojiString,
      mcpResponse: {
        items: Array.from({ length: 400 }, (_, i) => `item-${i}-🚀-"quoted"`),
        toJSON() {
          throw new Error("should not crash");
        },
      },
      tasks: [
        {
          taskId: "task-surrogate-1",
          type: "test",
          status: "error",
          commandDesc: "pio test --token=abc",
          pid: 0,
        },
      ],
    });

    expect(compacted.commandDesc).toBe("pio test [REDACTED_SECRET]");
    expect(typeof compacted.mcpRequest).toBe("string");
    const reqStr = compacted.mcpRequest as string;
    expect(reqStr.endsWith("... [truncated]")).toBe(true);
    expect(measureJsonBytes(reqStr)).toBeLessThanOrEqual(MAX_COMMAND_PAYLOAD_BYTES);
    // Ensure no lone high/low UTF-16 surrogates remain after truncation.
    expect(reqStr).toBe(Buffer.from(reqStr, "utf8").toString("utf8"));

    // Unserializable object with throwing toJSON falls back to String(redacted) cleanly.
    expect(typeof compacted.mcpResponse).toBe("string");
    expect(measureJsonBytes(compacted.mcpResponse)).toBeLessThanOrEqual(
      MAX_COMMAND_PAYLOAD_BYTES,
    );

    // Numeric pid 0 is preserved.
    const tasks = compacted.tasks as Array<{ pid?: number; commandDesc?: string }>;
    expect(tasks[0]?.pid).toBe(0);
    expect(tasks[0]?.commandDesc).toBe("pio test --[REDACTED_SECRET]");

    // Now test a valid large JSON object with surrogate pairs and quotes.
    const largeObjCompacted = compactCommandRecord({
      id: "cmd-surrogate-2",
      commandDesc: "pio run",
      timestamp: 1700000004000,
      status: "success",
      mcpToolName: "pio_build",
      source: "agent",
      mcpResponse: {
        lines: Array.from({ length: 300 }, (_, i) => `line-${i}-🚀-"ok"`),
      },
    });
    const largeResp = largeObjCompacted.mcpResponse as {
      truncated: boolean;
      preview: string;
    };
    expect(largeResp.truncated).toBe(true);
    expect(measureJsonBytes(largeResp)).toBeLessThanOrEqual(
      MAX_COMMAND_PAYLOAD_BYTES,
    );
    expect(largeResp.preview).toBe(
      Buffer.from(largeResp.preview, "utf8").toString("utf8"),
    );
  });

  it("polls serial status and incremental lines via pio_app_serial_poll without mutating command history or tracker revision", async () => {
    const activitySpy = vi.fn();
    const workspaceSpy = vi.fn();
    portalEvents.on("agent_activity", activitySpy);
    portalEvents.on("workspace_state", workspaceSpy);

    const sessionId = "ser-app-poll-1";
    const spoolLogPath = path.join(
      projectDir,
      ".pio-mcp-workspace",
      "logs",
      "serial",
      `${sessionId}.log`,
    );
    const listSpy = vi
      .spyOn(ctx.serialService, "listSessions")
      .mockResolvedValue([
        {
          sessionId,
          projectDir,
          path: "/dev/cu.usbmodem201",
          baudRate: 115200,
          state: "open",
          startedAt: Date.now(),
          spoolLogPath,
          lastCursor: 2,
          bufferedLines: 2,
          totalDroppedLines: 0,
          totalTruncatedBytes: 0,
          cleanupPending: false,
        },
      ]);
    const readSpy = vi
      .spyOn(ctx.serialService, "readSession")
      .mockResolvedValue({
        sessionId,
        lines: ["BOOT OK", "READY"],
        cursor: 2,
        firstAvailableCursor: 0,
        latestCursor: 2,
        cursorStatus: "ok",
        droppedLines: 0,
        totalTruncatedBytes: 0,
        partial: false,
        moreAvailable: false,
        state: "open",
        readStatus: "ok",
        matched: false,
        spoolLogPath,
      });

    try {
      const initialRev = ctx.tracker.getRevision();

      const statusRes = await client.callTool({
        name: "pio_app_serial_poll",
        arguments: { projectDir },
      });
      expect(statusRes.isError).toBeUndefined();
      expect(listSpy).toHaveBeenCalledWith(projectDir);
      expect(statusRes.structuredContent).toMatchObject({
        widget: "serial",
        action: "status",
        projectDir,
        sessionId,
        spoolLogPath,
      });

      const readRes = await client.callTool({
        name: "pio_app_serial_poll",
        arguments: {
          action: "read",
          sessionId,
          cursor: 0,
          maxLines: 50,
        },
      });
      expect(readRes.isError).toBeUndefined();
      expect(readSpy).toHaveBeenCalledWith(sessionId, {
        cursor: 0,
        maxLines: 50,
        timeoutMs: 0,
      });
      expect(readRes.structuredContent).toMatchObject({
        widget: "serial",
        action: "read",
        sessionId,
        lines: ["BOOT OK", "READY"],
        nextCursor: 2,
        state: "open",
        spoolLogPath,
      });

      expect(ctx.tracker.getRevision()).toBe(initialRev);
      expect(hoistedMocks.registerCommand).not.toHaveBeenCalled();
      expect(hoistedMocks.updateCommandStatus).not.toHaveBeenCalled();
      expect(activitySpy).not.toHaveBeenCalled();
      expect(workspaceSpy).not.toHaveBeenCalled();
    } finally {
      listSpy.mockRestore();
      readSpy.mockRestore();
      portalEvents.off("agent_activity", activitySpy);
      portalEvents.off("workspace_state", workspaceSpy);
    }
  });

  it("supports Global All Workspaces aggregation, __all__ preference persistence, and cross-process disk/log poll deltas", async () => {
    const wsTwo = path.join(tempRoot, "sensor-node");
    fs.mkdirSync(wsTwo, { recursive: true });
    hoistedMocks.getWorkspaces.mockResolvedValue([projectDir, wsTwo]);

    writeDiskCommandHistory(projectDir, [
      {
        id: "cmd-ws1-old",
        commandDesc: "pio run",
        timestamp: 1700000010000,
        status: "success",
        mcpToolName: "pio_build",
        source: "agent",
        tasks: [{ taskId: "task-ws1-old", type: "build", status: "success" }],
      },
    ]);
    writeDiskCommandHistory(wsTwo, [
      {
        id: "cmd-ws2-new",
        commandDesc: "pio test",
        timestamp: 1700000020000,
        status: "success",
        mcpToolName: "pio_test",
        source: "agent",
        tasks: [{ taskId: "task-ws2-new", type: "test", status: "success" }],
      },
    ]);

    const logOneDir = path.join(projectDir, ".pio-mcp-workspace", "logs", "build");
    const logTwoDir = path.join(wsTwo, ".pio-mcp-workspace", "logs", "test");
    fs.mkdirSync(logOneDir, { recursive: true });
    fs.mkdirSync(logTwoDir, { recursive: true });
    const logOne = path.join(logOneDir, "ws1.log");
    const logTwo = path.join(logTwoDir, "ws2.log");
    fs.writeFileSync(logOne, "ws1 build\n", "utf8");
    fs.writeFileSync(logTwo, "ws2 test\n", "utf8");
    fs.utimesSync(logOne, new Date(1_700_000_010_000), new Date(1_700_000_010_000));
    fs.utimesSync(logTwo, new Date(1_700_000_020_000), new Date(1_700_000_020_000));

    // Save __all__ without triggering validateNonRootWorkspace / INVALID_PROJECT_DIR.
    const saveAllRes = await client.callTool({
      name: "pio_app_save_prefs",
      arguments: { activeWorkspace: ALL_WORKSPACES_SCOPE },
    });
    expect(saveAllRes.isError).toBeUndefined();
    expect(saveAllRes.structuredContent).toMatchObject({
      saved: true,
      prefs: { activeWorkspace: ALL_WORKSPACES_SCOPE },
    });

    // Global surface defaults to workspaceScope: "all" and merges chronologically.
    const globalSnapRes = await client.callTool({
      name: "pio_app_snapshot",
      arguments: { surface: "global" },
    });
    expect(globalSnapRes.isError).toBeUndefined();
    const globalSnap = globalSnapRes.structuredContent as {
      workspaceScope: string;
      activeProjectDir: string | null;
      projectContext?: unknown;
      revision: number;
      commands: Array<{ id: string; projectDir: string; projectName: string }>;
      savedLogs: Array<{ name: string; projectDir: string; projectName: string }>;
    };
    expect(globalSnap.workspaceScope).toBe("all");
    expect(globalSnap.activeProjectDir).toBeNull();
    expect(globalSnap.projectContext).toBeUndefined();
    expect(globalSnap.commands.map((c) => [c.id, c.projectDir, c.projectName])).toEqual([
      ["cmd-ws2-new", wsTwo, "sensor-node"],
      ["cmd-ws1-old", projectDir, "firmware"],
    ]);
    expect(globalSnap.savedLogs.map((l) => [l.name, l.projectDir, l.projectName])).toEqual([
      ["ws2.log", wsTwo, "sensor-node"],
      ["ws1.log", projectDir, "firmware"],
    ]);

    // Explicit projectDir: "__all__" is intercepted cleanly before validateProjectPath.
    const explicitAllSnap = await client.callTool({
      name: "pio_app_snapshot",
      arguments: { surface: "global", projectDir: ALL_WORKSPACES_SCOPE },
    });
    expect(explicitAllSnap.isError).toBeUndefined();
    expect(explicitAllSnap.structuredContent).toMatchObject({
      workspaceScope: "all",
      activeProjectDir: null,
    });

    // Idle poll with activeLogPath seeds baseline and returns compact { unchanged: true }.
    const seedPollRes = await client.callTool({
      name: "pio_app_poll_delta",
      arguments: {
        surface: "global",
        projectDir: ALL_WORKSPACES_SCOPE,
        sinceRevision: globalSnap.revision,
        activeLogPath: logTwo,
      },
    });
    expect(seedPollRes.isError).toBeUndefined();
    expect(seedPollRes.structuredContent).toEqual({
      unchanged: true,
      revision: globalSnap.revision,
    });

    // Cross-process write to wsTwo command_history.json (no portalEvents emitted) is detected.
    writeDiskCommandHistory(wsTwo, [
      {
        id: "cmd-ws2-new",
        commandDesc: "pio test",
        timestamp: 1700000020000,
        status: "success",
        mcpToolName: "pio_test",
        source: "agent",
        tasks: [{ taskId: "task-ws2-new", type: "test", status: "success" }],
      },
      {
        id: "cmd-ws2-latest",
        commandDesc: "pio run -t upload",
        timestamp: 1700000030000,
        status: "running",
        mcpToolName: "pio_flash",
        source: "agent",
        tasks: [{ taskId: "task-ws2-latest", type: "upload", status: "running" }],
      },
    ]);

    const crossCmdPoll = await client.callTool({
      name: "pio_app_poll_delta",
      arguments: {
        surface: "global",
        projectDir: ALL_WORKSPACES_SCOPE,
        sinceRevision: globalSnap.revision,
        activeLogPath: logTwo,
      },
    });
    expect(crossCmdPoll.isError).toBeUndefined();
    const crossCmdDelta = crossCmdPoll.structuredContent as {
      unchanged: boolean;
      revision: number;
      workspaceScope: string;
      activeProjectDir: string | null;
      dirty: Record<string, boolean>;
      commands: Array<{ id: string; projectName: string }>;
    };
    expect(crossCmdDelta.unchanged).toBe(false);
    expect(crossCmdDelta.revision).toBeGreaterThan(globalSnap.revision);
    expect(crossCmdDelta.workspaceScope).toBe("all");
    expect(crossCmdDelta.activeProjectDir).toBeNull();
    expect(crossCmdDelta.dirty.commands).toBe(true);
    expect(crossCmdDelta.commands[0]).toMatchObject({
      id: "cmd-ws2-latest",
      projectName: "sensor-node",
    });

    // Appending to activeLogPath sets activeLogChanged: true without bumping revision.
    fs.appendFileSync(logTwo, "cross-process log output\n", "utf8");
    const logAppendPoll = await client.callTool({
      name: "pio_app_poll_delta",
      arguments: {
        surface: "global",
        projectDir: ALL_WORKSPACES_SCOPE,
        sinceRevision: crossCmdDelta.revision,
        activeLogPath: logTwo,
      },
    });
    expect(logAppendPoll.isError).toBeUndefined();
    expect(logAppendPoll.structuredContent).toMatchObject({
      unchanged: false,
      revision: crossCmdDelta.revision,
      activeLogChanged: true,
    });

    // Subsequent idle poll returns compact unchanged: true.
    const postAppendIdle = await client.callTool({
      name: "pio_app_poll_delta",
      arguments: {
        surface: "global",
        projectDir: ALL_WORKSPACES_SCOPE,
        sinceRevision: crossCmdDelta.revision,
        activeLogPath: logTwo,
      },
    });
    expect(postAppendIdle.structuredContent).toEqual({
      unchanged: true,
      revision: crossCmdDelta.revision,
    });
  });

  it("isolates surface:'aux_pane' from Global prefs and workspaces[0], binding cwd only when platformio.ini exists", async () => {
    const auxTemp = fs.mkdtempSync(path.join(os.tmpdir(), "pio-agy-aux-"));
    const globalSavedWs = path.join(auxTemp, "global-saved");
    const registryFirstWs = path.join(auxTemp, "registry-first");
    const cwdDir = path.join(auxTemp, "conversation-cwd");
    fs.mkdirSync(globalSavedWs, { recursive: true });
    fs.mkdirSync(registryFirstWs, { recursive: true });
    fs.mkdirSync(cwdDir, { recursive: true });

    const auxPrefsStore = new PrefsStore(path.join(auxTemp, "plugin-data"));
    auxPrefsStore.save({ activeWorkspace: globalSavedWs, autoTrack: true });
    hoistedMocks.getWorkspaces.mockResolvedValue([registryFirstWs]);

    const tracker = createEventTracker({ autoStart: false });
    const auxServer = new McpServer(
      { name: "aux-scope-test", version: "1.0.0" },
      { capabilities: { tools: {} } },
    );
    registerMvpAppTools(auxServer, {
      tracker,
      prefsStore: auxPrefsStore,
      deviceLister: async () => [],
      cwdResolver: () => cwdDir,
    });

    const [cTransport, sTransport] = InMemoryTransport.createLinkedPair();
    const auxClient = new Client({ name: "aux-client", version: "1.0.0" });
    await auxServer.connect(sTransport);
    await auxClient.connect(cTransport);

    try {
      // 1. Without projectDir, lastWorkspaceDir, or cwd/platformio.ini -> unbound.
      const unboundSnap = await auxClient.callTool({
        name: "pio_app_snapshot",
        arguments: { surface: "aux_pane" },
      });
      expect(unboundSnap.isError).toBeUndefined();
      expect(unboundSnap.structuredContent).toMatchObject({
        workspaceScope: "unbound",
        activeProjectDir: null,
        commands: [],
        savedLogs: [],
      });
      expect(
        (unboundSnap.structuredContent as { projectContext?: unknown }).projectContext,
      ).toBeUndefined();
      expect(hoistedMocks.getProjectContext).not.toHaveBeenCalled();

      // Idle poll while unbound remains compact.
      const unboundIdle = await auxClient.callTool({
        name: "pio_app_poll_delta",
        arguments: { surface: "aux_pane", sinceRevision: 0 },
      });
      expect(unboundIdle.structuredContent).toEqual({
        unchanged: true,
        revision: 0,
      });

      // 2. Creating platformio.ini in cwd binds aux_pane cleanly on poll_delta & snapshot.
      fs.writeFileSync(path.join(cwdDir, "platformio.ini"), "[env:esp32]\n", "utf8");
      writeDiskCommandHistory(cwdDir, [
        {
          id: "cmd-cwd-1",
          commandDesc: "pio run",
          timestamp: 1700000040000,
          status: "success",
          mcpToolName: "pio_build",
          source: "agent",
          tasks: [],
        },
      ]);

      const lateBindDelta = await auxClient.callTool({
        name: "pio_app_poll_delta",
        arguments: { surface: "aux_pane", sinceRevision: 0 },
      });
      expect(lateBindDelta.isError).toBeUndefined();
      expect(lateBindDelta.structuredContent).toMatchObject({
        unchanged: false,
        workspaceScope: "workspace",
        activeProjectDir: path.resolve(cwdDir),
        commands: [{ id: "cmd-cwd-1", projectDir: path.resolve(cwdDir) }],
      });

      hoistedMocks.getProjectContext.mockResolvedValueOnce({
        projectDir: path.resolve(cwdDir),
        hasPlatformioIni: true,
        environments: ["esp32"],
        defaultEnvironment: "esp32",
        sourceFiles: [],
        cacheReady: true,
        connectedDevices: [],
        nextSteps: [],
      });
      const boundSnap = await auxClient.callTool({
        name: "pio_app_snapshot",
        arguments: { surface: "aux_pane" },
      });
      expect(boundSnap.isError).toBeUndefined();
      expect(boundSnap.structuredContent).toMatchObject({
        workspaceScope: "workspace",
        activeProjectDir: path.resolve(cwdDir),
        projectContext: { projectDir: path.resolve(cwdDir) },
      });
    } finally {
      await auxClient.close().catch(() => {});
      await auxServer.close().catch(() => {});
      tracker.dispose();
      fs.rmSync(auxTemp, { recursive: true, force: true });
    }
  });

  it("persists and validates defaultBootCaptureSeconds (0..60) via pio_app_save_prefs and pio_app_snapshot", async () => {
    for (const value of [0, 12, 60]) {
      const saveRes = await client.callTool({
        name: "pio_app_save_prefs",
        arguments: { defaultBootCaptureSeconds: value },
      });
      expect(saveRes.isError).toBeUndefined();
      expect(saveRes.structuredContent).toMatchObject({
        saved: true,
        prefs: { defaultBootCaptureSeconds: value },
      });

      const snapRes = await client.callTool({
        name: "pio_app_snapshot",
        arguments: {},
      });
      expect(snapRes.isError).toBeUndefined();
      expect(snapRes.structuredContent).toMatchObject({
        prefs: { defaultBootCaptureSeconds: value },
      });
      expect(new PrefsStore(pluginDataDir).get().defaultBootCaptureSeconds).toBe(
        value,
      );
    }

    for (const invalidValue of [-1, 61]) {
      const invalidRes = await client.callTool({
        name: "pio_app_save_prefs",
        arguments: { defaultBootCaptureSeconds: invalidValue },
      });
      expect(invalidRes.isError).toBe(true);
    }
  });
});
