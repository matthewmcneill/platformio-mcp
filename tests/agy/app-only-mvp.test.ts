/**
 * Antigravity MVP App-Only Tools Unit Tests
 * Strictly Node-only Vitest suite exercising all 5 app-only tools
 * (`pio_app_snapshot`, `pio_app_poll_delta`, `pio_app_read_log_tail`,
 * `pio_app_save_prefs`, `pio_app_query_size_symbols`) registered by
 * createAgyServer() over InMemoryTransport.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const hoistedMocks = vi.hoisted(() => ({
  getProjectContext: vi.fn(),
  listDevices: vi.fn(),
  getSpoolerStates: vi.fn(),
  getWorkspaces: vi.fn(),
  addWorkspace: vi.fn(),
  getCommandHistory: vi.fn(),
  findCommandAcrossWorkspaces: vi.fn(),
  registerCommand: vi.fn(),
  updateCommandStatus: vi.fn(),
}));

vi.mock("../../src/tools/projects.js", () => ({
  getProjectContext: hoistedMocks.getProjectContext,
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
import { PrefsStore } from "../../src/agy/state/prefs-store.js";
import { MAX_APP_LOG_TAIL_BYTES } from "../../src/agy/tools/app-only.js";
import { disablePolicyBypassMode } from "../../src/core/policy/bypass.js";
import { hardwareLockManager } from "../../src/utils/lock-manager.js";

const EXPECTED_ALL_TOOL_NAMES = [
  "pio_app_poll_delta",
  "pio_app_query_size_symbols",
  "pio_app_read_log_tail",
  "pio_app_save_prefs",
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
  "pio_app_poll_delta",
  "pio_app_query_size_symbols",
  "pio_app_read_log_tail",
  "pio_app_save_prefs",
  "pio_app_snapshot",
];

describe("Antigravity 5 MVP app-only tools", () => {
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

  it("exposes all 27 tools on raw tools/list with visibility:['app'] strictly on the 5 app-only tools", async () => {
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
      hoistedMocks.getCommandHistory.mockReturnValue([
        {
          id: "cmd-poll-1",
          commandDesc: "pio run",
          timestamp: 1700000001000,
          status: "success",
          tasks: [{ taskId: "task-poll-1", type: "build", status: "success" }],
          mcpToolName: "pio_build",
          source: "agent",
        },
      ]);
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
});
