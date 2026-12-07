/**
 * Antigravity MVP Model-Facing Tools Unit Tests
 * Strictly Node-only Vitest suite exercising all 10 MVP model-facing tools
 * registered by createAgyServer() over InMemoryTransport + MCP Client with mocked
 * PlatformIO/hardware executors.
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
  getProjectConfig: vi.fn(),
  getSystemInfo: vi.fn(),
  agentValidateProject: vi.fn(),
  agentBuildDiagnose: vi.fn(),
  agentFlashMonitorVerify: vi.fn(),
  agentSafePinAudit: vi.fn(),
  agentGenerateBoardReport: vi.fn(),
  agentMonitorHealth: vi.fn(),
  listDevices: vi.fn(),
  resolveTarget: vi.fn(),
  getSpoolerStates: vi.fn(),
  inspectPortDiagnostics: vi.fn(),
  buildProject: vi.fn(),
  buildTarget: vi.fn(),
  cleanProject: vi.fn(),
  checkProject: vi.fn(),
  runTests: vi.fn(),
  checkTaskStatusSummaryCore: vi.fn(),
  listTaskHistoryCore: vi.fn(),
  cancelTaskCore: vi.fn(),
  killAllTrackedProcesses: vi.fn(),
  uploadFirmwareCore: vi.fn(),
  uploadFilesystem: vi.fn(),
  executeOtaUpload: vi.fn(),
  decodeBacktrace: vi.fn(),
  firmwareSizeReport: vi.fn(),
  executeCoredump: vi.fn(),
  collectBuildMetadata: vi.fn(),
  getWorkspaces: vi.fn(),
  addWorkspace: vi.fn(),
  getCommandHistory: vi.fn(),
  registerCommand: vi.fn(),
  updateCommandStatus: vi.fn(),
}));

vi.mock("../../src/tools/projects.js", () => ({
  getProjectContext: hoistedMocks.getProjectContext,
  getProjectConfig: hoistedMocks.getProjectConfig,
  getSystemInfo: hoistedMocks.getSystemInfo,
  isValidProject: vi.fn().mockResolvedValue(true),
}));

vi.mock("../../src/tools/agent.js", () => ({
  agentValidateProject: hoistedMocks.agentValidateProject,
  agentBuildDiagnose: hoistedMocks.agentBuildDiagnose,
  agentFlashMonitorVerify: hoistedMocks.agentFlashMonitorVerify,
  agentSafePinAudit: hoistedMocks.agentSafePinAudit,
  agentGenerateBoardReport: hoistedMocks.agentGenerateBoardReport,
  agentMonitorHealth: hoistedMocks.agentMonitorHealth,
}));

vi.mock("../../src/tools/devices.js", () => ({
  listDevices: hoistedMocks.listDevices,
}));

vi.mock("../../src/core/target-resolution.js", () => ({
  resolveTarget: hoistedMocks.resolveTarget,
}));

vi.mock("../../src/tools/monitor.js", () => ({
  getSpoolerStates: hoistedMocks.getSpoolerStates,
}));

vi.mock("../../src/core/devices/port-diagnostics.js", () => ({
  inspectPortDiagnostics: hoistedMocks.inspectPortDiagnostics,
}));

vi.mock("../../src/tools/build.js", () => ({
  buildProject: hoistedMocks.buildProject,
  buildTarget: hoistedMocks.buildTarget,
  cleanProject: hoistedMocks.cleanProject,
  checkProject: hoistedMocks.checkProject,
  runTests: hoistedMocks.runTests,
}));

vi.mock("../../src/core/tasks.js", () => ({
  checkTaskStatusSummaryCore: hoistedMocks.checkTaskStatusSummaryCore,
  listTaskHistoryCore: hoistedMocks.listTaskHistoryCore,
  cancelTaskCore: hoistedMocks.cancelTaskCore,
}));

vi.mock("../../src/utils/process-manager.js", () => ({
  killAllTrackedProcesses: hoistedMocks.killAllTrackedProcesses,
}));

vi.mock("../../src/core/flash.js", () => ({
  uploadFirmwareCore: hoistedMocks.uploadFirmwareCore,
}));

vi.mock("../../src/tools/upload.js", () => ({
  uploadFilesystem: hoistedMocks.uploadFilesystem,
}));

vi.mock("../../src/tools/ota.js", () => ({
  executeOtaUpload: hoistedMocks.executeOtaUpload,
}));

vi.mock("../../src/tools/analysis.js", () => ({
  decodeBacktrace: hoistedMocks.decodeBacktrace,
  firmwareSizeReport: hoistedMocks.firmwareSizeReport,
}));

vi.mock("../../src/tools/coredump.js", () => ({
  executeCoredump: hoistedMocks.executeCoredump,
}));

vi.mock("../../src/core/analysis/collect-build-context.js", () => ({
  collectBuildMetadata: hoistedMocks.collectBuildMetadata,
}));

vi.mock("../../src/utils/workspace-registry.js", () => ({
  getWorkspaces: hoistedMocks.getWorkspaces,
  addWorkspace: hoistedMocks.addWorkspace,
  rewriteRegistry: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("../../src/utils/command-registry.js", () => ({
  getCommandHistory: hoistedMocks.getCommandHistory,
  registerCommand: hoistedMocks.registerCommand,
  updateCommandStatus: hoistedMocks.updateCommandStatus,
}));

import { createAgyServer, type AgyServerContext } from "../../src/agy/index.js";
import { UI_URIS } from "../../src/agy/resources.js";
import { PrefsStore } from "../../src/agy/state/prefs-store.js";
import type { AgySerialService } from "../../src/agy/state/serial-service.js";
import {
  PioFlashInputSchema,
  registerFlashTool,
  resolveEffectiveBootCaptureSeconds,
  resolveMonitorBaudRate,
} from "../../src/agy/tools/flash.js";
import { planAction } from "../../src/core/action-dispatcher.js";
import { disablePolicyBypassMode } from "../../src/core/policy/bypass.js";
import { hardwareLockManager } from "../../src/utils/lock-manager.js";

const EXPECTED_TOOL_NAMES = [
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

describe("Antigravity 22 model-facing tools", () => {
  let tempRoot: string;
  let pluginDataDir: string;
  let projectDir: string;
  let ctx: AgyServerContext;
  let client: Client;

  beforeEach(async () => {
    disablePolicyBypassMode();
    vi.clearAllMocks();

    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "pio-agy-mvp-"));
    pluginDataDir = path.join(tempRoot, "plugin-data");
    projectDir = path.join(tempRoot, "firmware");
    fs.mkdirSync(projectDir, { recursive: true });
    vi.stubEnv("PIO_MCP_DATA_DIR", path.join(tempRoot, "data"));

    // Release any lingering lock from prior tests.
    const existingLock = hardwareLockManager.getLockStatus();
    if (existingLock.isLocked && existingLock.sessionId) {
      hardwareLockManager.releaseLock(existingLock.sessionId);
    }

    // Populate sane default mock returns.
    hoistedMocks.listDevices.mockResolvedValue([
      {
        port: "/dev/cu.usbmodem101",
        description: "ESP32-S3",
        hwid: "USB VID:PID=303A:1001",
        detectedBoard: "esp32-s3-devkitc-1",
      },
    ]);
    hoistedMocks.getSpoolerStates.mockReturnValue({
      "/dev/cu.usbmodem101": {
        baudRate: 115200,
        environment: "esp32s3",
        startedAt: "2026-11-26T00:00:00.000Z",
      },
    });
    hoistedMocks.getWorkspaces.mockResolvedValue([projectDir]);
    hoistedMocks.getCommandHistory.mockReturnValue([]);
    hoistedMocks.registerCommand.mockResolvedValue(undefined);
    hoistedMocks.updateCommandStatus.mockResolvedValue(undefined);

    ctx = createAgyServer({ pluginDataDir });
    const [clientTransport, serverTransport] =
      InMemoryTransport.createLinkedPair();
    client = new Client({ name: "mvp-tools-test", version: "1.0.0" });
    await ctx.server.connect(serverTransport);
    await client.connect(clientTransport);
  });

  afterEach(async () => {
    try {
      await client?.close();
    } catch {
      // Ignore cleanup errors on already-closed transport.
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

  it("advertises all 22 model tools with exact annotations, zero app-only visibility, and workbench/serial/diagnostics UI entrypoints", async () => {
    const listed = await client.listTools();
    const modelTools = listed.tools.filter((t) => {
      const vis = (t._meta?.ui as { visibility?: unknown } | undefined)
        ?.visibility;
      return !Array.isArray(vis) || !vis.includes("app");
    });
    const appOnlyTools = listed.tools.filter((t) => {
      const vis = (t._meta?.ui as { visibility?: unknown } | undefined)
        ?.visibility;
      return Array.isArray(vis) && vis.includes("app");
    });
    expect(appOnlyTools).toHaveLength(7);

    const names = modelTools.map((t) => t.name).sort();
    expect(names).toEqual(EXPECTED_TOOL_NAMES);

    const byName = new Map(modelTools.map((t) => [t.name, t]));

    for (const tool of modelTools) {
      const uiMeta = tool._meta?.ui as { visibility?: unknown } | undefined;
      expect(uiMeta?.visibility).toBeUndefined();
    }

    // Verify read-only tools.
    for (const roName of [
      "pio_workbench",
      "pio_project_context",
      "pio_devices",
      "pio_boards",
      "pio_task_status",
      "pio_decode_backtrace",
      "pio_size_report",
      "pio_partition_table",
      "pio_pin_audit",
    ]) {
      expect(byName.get(roName)?.annotations).toMatchObject({
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      });
    }

    expect(byName.get("pio_libraries")?.annotations).toMatchObject({
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true,
    });
    expect(byName.get("pio_project_init")?.annotations).toMatchObject({
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: true,
    });
    expect(byName.get("pio_manage_packages")?.annotations).toMatchObject({
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: false,
      openWorldHint: true,
    });
    expect(byName.get("pio_check")?.annotations).toMatchObject({
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: true,
    });
    expect(byName.get("pio_test")?.annotations).toMatchObject({
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: false,
      openWorldHint: false,
    });

    // Verify write/destructive annotations.
    expect(byName.get("pio_build")?.annotations).toMatchObject({
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: true,
    });
    expect(byName.get("pio_clean")?.annotations).toMatchObject({
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: true,
      openWorldHint: false,
    });
    expect(byName.get("pio_task_control")?.annotations).toMatchObject({
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: true,
      openWorldHint: false,
    });
    expect(byName.get("pio_flash")?.annotations).toMatchObject({
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: false,
      openWorldHint: false,
    });
    expect(byName.get("pio_serial_monitor")?.annotations).toMatchObject({
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    });
    expect(byName.get("pio_serial_write")?.annotations).toMatchObject({
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: false,
      openWorldHint: false,
    });
    expect(byName.get("pio_partition_compare")?.annotations).toMatchObject({
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: false,
      openWorldHint: false,
    });
    expect(byName.get("pio_telemetry_profile")?.annotations).toMatchObject({
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    });

    // Verify UI _meta on pio_workbench, pio_serial_monitor, and diagnostics tools.
    const workbenchMeta = byName.get("pio_workbench")?._meta as Record<
      string,
      unknown
    >;
    expect(workbenchMeta?.ui).toEqual({ resourceUri: UI_URIS.cockpit });
    expect(workbenchMeta?.["ui/resourceUri"]).toBe(UI_URIS.cockpit);
    expect(workbenchMeta?.["com.google.antigravity/ui"]).toEqual({
      entrypoints: [
        { type: "aux_pane", title: "PIO Workbench" },
        { type: "global", title: "PIO Workbench" },
      ],
    });

    const serialMeta = byName.get("pio_serial_monitor")?._meta as Record<
      string,
      unknown
    >;
    expect(serialMeta?.ui).toEqual({ resourceUri: UI_URIS.serial });
    expect(serialMeta?.["ui/resourceUri"]).toBe(UI_URIS.serial);
    expect(serialMeta?.["com.google.antigravity/ui"]).toEqual({
      entrypoints: [{ type: "aux_pane", title: "PIO Serial" }],
    });

    for (const diagName of [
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
    ]) {
      const diagMeta = byName.get(diagName)?._meta as
        | Record<string, unknown>
        | undefined;
      expect(diagMeta?.ui, `Expected _meta.ui on ${diagName}`).toEqual({
        resourceUri: UI_URIS.diagnostics,
      });
      expect(
        diagMeta?.["ui/resourceUri"],
        `Expected _meta["ui/resourceUri"] on ${diagName}`,
      ).toBe(UI_URIS.diagnostics);
    }
  });

  it("executes pio_workbench({}) with zero arguments and resolves activeProjectDir priority", async () => {
    ctx.prefsStore.save({ activeWorkspace: projectDir, autoTrack: true });
    hoistedMocks.getCommandHistory.mockReturnValue([
      {
        id: "cmd-1",
        commandDesc: "MCP Tool: pio_build",
        timestamp: 1700000000000,
        status: "success",
        tasks: [{ taskId: "task-1", type: "build", status: "success" }],
        mcpToolName: "pio_build",
        source: "agent",
      },
    ]);

    const res = await client.callTool({ name: "pio_workbench", arguments: {} });
    expect(res.isError).toBeUndefined();
    const sc = res.structuredContent as Record<string, unknown>;
    expect(sc.widget).toBe("cockpit");
    expect(sc.activeProjectDir).toBe(projectDir);
    expect(sc.workspaces).toEqual([projectDir]);
    expect(Array.isArray(sc.devices)).toBe(true);
    expect((sc.devices as unknown[]).length).toBe(1);
    expect((sc.commands as unknown[]).length).toBe(1);
    expect((sc.commands as Array<Record<string, unknown>>)[0]).toMatchObject({
      id: "cmd-1",
      projectDir,
      projectName: path.basename(projectDir),
    });
    expect(sc.spoolers).toHaveProperty("/dev/cu.usbmodem101");
    expect(sc.lockState).toMatchObject({ isLocked: false });
    expect(typeof sc.revision).toBe("number");
    expect(sc.prefs).toMatchObject({ activeWorkspace: projectDir });
    expect(sc.focus).toBeNull();
    expect(sc.taskId).toBeNull();
  });

  it("falls back cleanly in pio_workbench({}) when prefs.activeWorkspace is an empty string", async () => {
    const trackerWorkspace = path.join(tempRoot, "tracker-ws");
    fs.mkdirSync(trackerWorkspace, { recursive: true });
    ctx.prefsStore.save({ activeWorkspace: "", autoTrack: true });

    // 1. Falls back to workspaces[0] when tracker.getLastWorkspaceDir() is undefined.
    const fallbackToRegistry = await client.callTool({
      name: "pio_workbench",
      arguments: {},
    });
    expect(fallbackToRegistry.isError).toBeUndefined();
    expect(fallbackToRegistry.structuredContent).toMatchObject({
      widget: "cockpit",
      activeProjectDir: projectDir,
    });

    // 2. Prefers tracker.getLastWorkspaceDir() over workspaces[0] when present.
    vi.spyOn(ctx.tracker, "getLastWorkspaceDir").mockReturnValue(
      trackerWorkspace,
    );
    const fallbackToTracker = await client.callTool({
      name: "pio_workbench",
      arguments: {},
    });
    expect(fallbackToTracker.isError).toBeUndefined();
    expect(fallbackToTracker.structuredContent).toMatchObject({
      widget: "cockpit",
      activeProjectDir: trackerWorkspace,
    });
  });

  it("executes pio_project_context with validation, optional config/systemInfo, and standalone bypass policy", async () => {
    fs.writeFileSync(
      path.join(projectDir, ".pio-mcp-policy.json"),
      JSON.stringify({ profile: "read_only" }),
      "utf8",
    );
    hoistedMocks.getProjectContext.mockResolvedValue({
      projectDir,
      hasPlatformioIni: true,
      environments: ["esp32s3"],
      defaultEnvironment: "esp32s3",
      sourceFiles: ["src/main.cpp"],
      cacheReady: true,
      connectedDevices: [],
      nextSteps: [],
    });
    hoistedMocks.agentValidateProject.mockResolvedValue({
      success: true,
      projectDir,
      hasPlatformioIni: true,
      environments: ["esp32s3"],
      boardIds: ["esp32-s3-devkitc-1"],
      sourceFiles: ["src/main.cpp"],
      missingConfigEntries: [],
      connectedDevices: [],
      nextSteps: [],
    });
    hoistedMocks.getProjectConfig.mockResolvedValue({ esp32s3: { board: "esp32-s3-devkitc-1" } });
    hoistedMocks.getSystemInfo.mockResolvedValue({ core_version: "6.1.16" });

    const res = await client.callTool({
      name: "pio_project_context",
      arguments: {
        projectDir,
        includeBuildHistory: true,
        includeConfig: true,
        includeSystemInfo: true,
      },
    });
    expect(res.isError).toBeUndefined();
    expect(hoistedMocks.getProjectContext).toHaveBeenCalledWith(projectDir, true);
    expect(hoistedMocks.agentValidateProject).toHaveBeenCalledWith(projectDir);
    expect(hoistedMocks.getProjectConfig).toHaveBeenCalledWith(projectDir);
    expect(hoistedMocks.getSystemInfo).toHaveBeenCalledTimes(1);

    const sc = res.structuredContent as Record<string, unknown>;
    expect(sc.projectDir).toBe(projectDir);
    expect(sc.config).toEqual({ esp32s3: { board: "esp32-s3-devkitc-1" } });
    expect(sc.systemInfo).toEqual({ core_version: "6.1.16" });
    expect(sc.policyStatus).toMatchObject({
      valid: true,
      profile: "standalone",
      source: "bypass:standalone",
    });

    // Respect validate: false.
    hoistedMocks.agentValidateProject.mockClear();
    await client.callTool({
      name: "pio_project_context",
      arguments: { projectDir, validate: false },
    });
    expect(hoistedMocks.agentValidateProject).not.toHaveBeenCalled();
  });

  it("executes pio_devices with optional target resolution and port diagnosis", async () => {
    hoistedMocks.resolveTarget.mockResolvedValue({
      success: true,
      status: "resolved",
      confidence: "exact",
      projectDir,
      environment: "esp32s3",
      port: "/dev/cu.usbmodem101",
      candidates: [],
      summary: "Resolved esp32s3 on /dev/cu.usbmodem101.",
      nextSteps: [],
    });
    hoistedMocks.inspectPortDiagnostics.mockResolvedValue({
      exists: true,
      in_device_list: true,
      permission: { readable: true, writable: true },
      held_by_processes: [],
      process_check: "lsof",
      process_check_complete: true,
      platform: "darwin",
    });

    const res = await client.callTool({
      name: "pio_devices",
      arguments: {
        projectDir,
        environment: "esp32s3",
        diagnosePort: "/dev/cu.usbmodem101",
      },
    });
    expect(res.isError).toBeUndefined();
    expect(hoistedMocks.listDevices).toHaveBeenCalledTimes(1);
    expect(hoistedMocks.resolveTarget).toHaveBeenCalledWith({
      projectDir,
      environment: "esp32s3",
    });
    expect(hoistedMocks.inspectPortDiagnostics).toHaveBeenCalledWith(
      "/dev/cu.usbmodem101",
      true,
    );

    const sc = res.structuredContent as Record<string, unknown>;
    expect(sc.widget).toBe("devices");
    expect(sc.projectDir).toBe(projectDir);
    expect(sc.environment).toBe("esp32s3");
    expect(sc.count).toBe(1);
    expect(sc.targetResolution).toMatchObject({ status: "resolved" });
    expect(sc.portDiagnosis).toMatchObject({
      port: "/dev/cu.usbmodem101",
      diagnosis_status: "observed",
      exists: true,
      in_device_list: true,
      hint: "Inspect the retained command log and selected device.",
    });

    // Verify catch fallback produces diagnosis_status: "unavailable".
    hoistedMocks.inspectPortDiagnostics.mockRejectedValueOnce(
      new Error("Invalid port name."),
    );
    const errDiagRes = await client.callTool({
      name: "pio_devices",
      arguments: {
        diagnosePort: "/dev/cu.missing",
      },
    });
    expect(errDiagRes.isError).toBeUndefined();
    expect(hoistedMocks.inspectPortDiagnostics).toHaveBeenLastCalledWith(
      "/dev/cu.missing",
      false,
    );
    expect(
      (errDiagRes.structuredContent as Record<string, unknown>).portDiagnosis,
    ).toMatchObject({
      port: "/dev/cu.missing",
      diagnosis_status: "unavailable",
      hint: "Invalid port name.",
    });
  });

  it("routes pio_build, pio_clean, pio_task_status, and pio_task_control correctly", async () => {
    hoistedMocks.agentBuildDiagnose.mockResolvedValue({
      success: true,
      projectDir,
      environment: "esp32s3",
      diagnostic: { summary: "Build succeeded", recommendedAction: "Flash firmware" },
      nextSteps: ["Flash firmware"],
    });
    hoistedMocks.buildProject.mockResolvedValue({
      status: "running",
      taskId: "bg-build-1",
      environment: "esp32s3",
    });
    hoistedMocks.cleanProject.mockResolvedValue({
      success: true,
      message: "Cleaned",
    });

    // Standard foreground build -> agentBuildDiagnose.
    const fgBuild = await client.callTool({
      name: "pio_build",
      arguments: { projectDir, environment: "esp32s3", verbose: true },
    });
    expect(fgBuild.isError).toBeUndefined();
    expect(fgBuild.structuredContent).toMatchObject({
      widget: "pipeline",
      operation: "build",
    });
    expect(hoistedMocks.agentBuildDiagnose).toHaveBeenCalledWith(
      projectDir,
      "esp32s3",
      true,
      false,
    );
    expect(hoistedMocks.buildProject).not.toHaveBeenCalled();

    // Background/jobs/forceExecution build -> buildProject.
    const bgBuild = await client.callTool({
      name: "pio_build",
      arguments: {
        projectDir,
        environment: "esp32s3",
        background: true,
        jobs: 8,
        forceExecution: true,
      },
    });
    expect(bgBuild.isError).toBeUndefined();
    expect(bgBuild.structuredContent).toMatchObject({
      widget: "pipeline",
      operation: "build",
    });
    expect(hoistedMocks.buildProject).toHaveBeenCalledWith(
      projectDir,
      "esp32s3",
      undefined,
      true,
      { jobs: 8, forceExecution: true },
    );

    // Clean.
    const cleanRes = await client.callTool({
      name: "pio_clean",
      arguments: { projectDir, environment: "esp32s3", full: true },
    });
    expect(cleanRes.isError).toBeUndefined();
    expect(hoistedMocks.cleanProject).toHaveBeenCalledWith(projectDir, undefined, {
      environment: "esp32s3",
      full: true,
    });

    // Task status: taskId -> checkTaskStatusSummaryCore.
    hoistedMocks.checkTaskStatusSummaryCore.mockResolvedValue({
      taskId: "bg-build-1",
      status: "running",
      type: "build",
      logPaths: ["/tmp/build.log"],
      output: "Compiling...",
    });
    const byTask = await client.callTool({
      name: "pio_task_status",
      arguments: { taskId: "bg-build-1", projectDir },
    });
    expect(hoistedMocks.checkTaskStatusSummaryCore).toHaveBeenCalledWith({
      taskId: "bg-build-1",
      projectDir,
    });
    expect((byTask.structuredContent as Record<string, unknown>).mode).toBe(
      "task",
    );

    // Task status: projectDir -> listTaskHistoryCore.
    hoistedMocks.listTaskHistoryCore.mockResolvedValue({
      tasks: [
        {
          commandId: "cmd-2",
          taskId: "task-2",
          type: "build",
          status: "success",
          startedAt: "2026-11-26T00:01:00.000Z",
          logPaths: [],
        },
      ],
      observedAt: "2026-11-26T00:02:00.000Z",
    });
    const byProject = await client.callTool({
      name: "pio_task_status",
      arguments: { projectDir, limit: 5, status: "success" },
    });
    expect(hoistedMocks.listTaskHistoryCore).toHaveBeenCalledWith({
      projectDir,
      limit: 5,
      status: "success",
    });
    expect((byProject.structuredContent as Record<string, unknown>).mode).toBe(
      "history",
    );

    // Task status: {} -> global + workspace summary without failing.
    const globalSummary = await client.callTool({
      name: "pio_task_status",
      arguments: {},
    });
    expect(globalSummary.isError).toBeUndefined();
    expect(
      (globalSummary.structuredContent as Record<string, unknown>).mode,
    ).toBe("global");

    // Task control: cancel_task, release_lock, reset_server.
    hoistedMocks.cancelTaskCore.mockResolvedValue({
      success: true,
      taskId: "bg-build-1",
      status: "cancelled",
      processTerminated: true,
    });
    const cancelRes = await client.callTool({
      name: "pio_task_control",
      arguments: { action: "cancel_task", taskId: "bg-build-1", projectDir },
    });
    expect(hoistedMocks.cancelTaskCore).toHaveBeenCalledWith({
      taskId: "bg-build-1",
      projectDir,
    });
    expect(cancelRes.structuredContent).toMatchObject({
      action: "cancel_task",
      status: "cancelled",
    });

    hardwareLockManager.acquireLock("sess-lock-1", "test");
    const releaseRes = await client.callTool({
      name: "pio_task_control",
      arguments: { action: "release_lock", sessionId: "sess-lock-1" },
    });
    expect(releaseRes.structuredContent).toMatchObject({
      action: "release_lock",
      released: true,
    });
    expect(hardwareLockManager.getLockStatus().isLocked).toBe(false);

    hardwareLockManager.acquireLock("sess-lock-2", "stuck");
    hoistedMocks.killAllTrackedProcesses.mockResolvedValue(undefined);
    const resetRes = await client.callTool({
      name: "pio_task_control",
      arguments: { action: "reset_server", projectDir },
    });
    expect(hoistedMocks.killAllTrackedProcesses).toHaveBeenCalledWith(projectDir);
    expect(resetRes.structuredContent).toMatchObject({
      action: "reset_server",
      reset: true,
    });
    expect(hardwareLockManager.getLockStatus().isLocked).toBe(false);
  });

  it("routes pio_flash across USB, fastDirect, filesystem, OTA, and verify modes", async () => {
    hoistedMocks.uploadFirmwareCore.mockResolvedValue({
      success: true,
      port: "/dev/cu.usbmodem101",
    });
    hoistedMocks.uploadFilesystem.mockResolvedValue({
      success: true,
      port: "/dev/cu.usbmodem101",
    });
    hoistedMocks.executeOtaUpload.mockResolvedValue({
      ok: true,
      target: { address: "192.168.1.50", port: 3232 },
    });
    hoistedMocks.agentFlashMonitorVerify.mockResolvedValue({
      success: true,
      projectDir,
      environment: "esp32s3",
      flashSuccess: true,
      monitorSuccess: true,
      verificationStatus: "passed",
      matchedExpectations: ["READY"],
      unmatchedExpectations: [],
      rejectedPatterns: [],
      detectedRuntimeErrors: [],
      recommendedNextAction: "Done",
    });

    // 1. Default USB firmware (bootCaptureSeconds: 0 skips 3s wait on fake port).
    const usbRes = await client.callTool({
      name: "pio_flash",
      arguments: {
        projectDir,
        environment: "esp32s3",
        port: "/dev/cu.usbmodem101",
        bootCaptureSeconds: 0,
      },
    });
    expect(usbRes.isError).toBeUndefined();
    expect((usbRes.structuredContent as Record<string, unknown>).widget).toBe(
      "pipeline",
    );
    expect(hoistedMocks.uploadFirmwareCore).toHaveBeenCalledWith({
      projectDir,
      port: "/dev/cu.usbmodem101",
      environment: "esp32s3",
      verbose: undefined,
      background: undefined,
      startMonitorAfter: false,
      noBuild: undefined,
      appOnly: undefined,
      beforeReset: undefined,
      bootloopRetryTimeoutMs: undefined,
    });

    // 2. fastDirect USB firmware with esptool options.
    const fastDirectRes = await client.callTool({
      name: "pio_flash",
      arguments: {
        projectDir,
        environment: "esp32s3",
        port: "/dev/cu.usbmodem101",
        fastDirect: true,
        noBuild: true,
        appOnly: true,
        bootloopRetryTimeoutMs: 4000,
        bootCaptureSeconds: 0,
      },
    });
    expect(fastDirectRes.isError).toBeUndefined();
    expect(
      (fastDirectRes.structuredContent as Record<string, unknown>).widget,
    ).toBe("pipeline");
    expect(hoistedMocks.uploadFirmwareCore).toHaveBeenLastCalledWith({
      projectDir,
      port: "/dev/cu.usbmodem101",
      environment: "esp32s3",
      verbose: undefined,
      background: undefined,
      startMonitorAfter: false,
      noBuild: true,
      appOnly: true,
      beforeReset: "default-reset",
      bootloopRetryTimeoutMs: 4000,
    });

    // 3. Filesystem target.
    const fsRes = await client.callTool({
      name: "pio_flash",
      arguments: {
        projectDir,
        target: "filesystem",
        environment: "esp32s3",
        port: "/dev/cu.usbmodem101",
      },
    });
    expect(fsRes.isError).toBeUndefined();
    expect((fsRes.structuredContent as Record<string, unknown>).widget).toBe(
      "pipeline",
    );
    expect(hoistedMocks.uploadFilesystem).toHaveBeenCalledWith(
      projectDir,
      "/dev/cu.usbmodem101",
      "esp32s3",
      undefined,
      undefined,
      false,
    );

    // 4. OTA target (and missing host rejection).
    const otaMissingHost = await client.callTool({
      name: "pio_flash",
      arguments: { projectDir, target: "ota" },
    });
    expect(otaMissingHost.isError).toBe(true);
    expect(otaMissingHost.structuredContent).toMatchObject({
      code: "OTA_HOST_REQUIRED",
    });

    const otaRes = await client.callTool({
      name: "pio_flash",
      arguments: {
        projectDir,
        target: "ota",
        host: "esp32-node.local",
        otaPort: 3232,
        environment: "esp32s3",
        auth: "secret-ota-pass",
        noBuild: true,
      },
    });
    expect(otaRes.isError).toBeUndefined();
    expect((otaRes.structuredContent as Record<string, unknown>).widget).toBe(
      "pipeline",
    );
    expect(hoistedMocks.executeOtaUpload).toHaveBeenCalledWith(
      {
        projectDir,
        host: "esp32-node.local",
        port: 3232,
        environment: "esp32s3",
        auth: "secret-ota-pass",
        filesystem: false,
        build: false,
      },
      { actor: "agent" },
    );

    // 5. Flash + verify.
    const verifyRes = await client.callTool({
      name: "pio_flash",
      arguments: {
        projectDir,
        environment: "esp32s3",
        port: "/dev/cu.usbmodem101",
        verify: {
          expect: ["READY"],
          failOn: ["Guru Meditation"],
          timeoutSeconds: 30,
          stabilityWindowSeconds: 5,
        },
      },
    });
    expect(verifyRes.isError).toBeUndefined();
    expect((verifyRes.structuredContent as Record<string, unknown>).widget).toBe(
      "pipeline",
    );
    expect(hoistedMocks.agentFlashMonitorVerify).toHaveBeenCalledWith({
      projectDir,
      environment: "esp32s3",
      port: "/dev/cu.usbmodem101",
      expectAll: ["READY"],
      rejectPatterns: ["Guru Meditation"],
      timeoutSeconds: 30,
      stabilityWindowSeconds: 5,
      autoBuild: true,
    });
  });

  it("handles pio_decode_backtrace (crash text + offline coredump without POLICY_DENIED) and pio_size_report", async () => {
    const sha = "a".repeat(64);
    hoistedMocks.decodeBacktrace.mockResolvedValue({
      ok: true,
      environment: "esp32s3",
      frames: [{ address: "0x400d1234", function: "app_main", resolved: true }],
    });
    hoistedMocks.executeCoredump.mockResolvedValue({
      ok: true,
      analyzed: true,
      threads: [],
    });
    hoistedMocks.firmwareSizeReport.mockResolvedValue({
      ok: true,
      environment: "esp32s3",
      memorySource: "platformio",
      symbolCount: 42,
      topSymbols: [],
      topFiles: [],
    });

    // Missing both text and coredumpPath -> INVALID_DIAGNOSTIC_INPUT.
    const missingInput = await client.callTool({
      name: "pio_decode_backtrace",
      arguments: { projectDir, environment: "esp32s3" },
    });
    expect(missingInput.isError).toBe(true);
    expect(missingInput.structuredContent).toMatchObject({
      code: "INVALID_DIAGNOSTIC_INPUT",
    });

    // Crash text decoding.
    const textRes = await client.callTool({
      name: "pio_decode_backtrace",
      arguments: {
        projectDir,
        environment: "esp32s3",
        text: "Backtrace: 0x400d1234:0x3ffb1230",
        includeAllHex: true,
        expectedElfSha256: sha,
      },
    });
    expect(textRes.isError).toBeUndefined();
    expect(hoistedMocks.decodeBacktrace).toHaveBeenCalledWith(
      {
        projectDir,
        environment: "esp32s3",
        text: "Backtrace: 0x400d1234:0x3ffb1230",
        includeAllHex: true,
        expectedElfSha256: sha,
      },
      { actor: "agent" },
    );
    expect(textRes.structuredContent).toMatchObject({
      widget: "backtrace",
      mode: "backtrace",
    });

    // Offline coredump with .pio/build/<env>/firmware.elf present and read_only policy file.
    fs.writeFileSync(
      path.join(projectDir, ".pio-mcp-policy.json"),
      JSON.stringify({ profile: "read_only" }),
      "utf8",
    );
    const defaultElfPath = path.join(
      projectDir,
      ".pio",
      "build",
      "esp32s3",
      "firmware.elf",
    );
    fs.mkdirSync(path.dirname(defaultElfPath), { recursive: true });
    fs.writeFileSync(defaultElfPath, "ELF", "utf8");
    const dumpPath = path.join(projectDir, "crash.bin");
    fs.writeFileSync(dumpPath, "DUMP", "utf8");

    const coredumpRes = await client.callTool({
      name: "pio_decode_backtrace",
      arguments: {
        projectDir,
        environment: "esp32s3",
        coredumpPath: dumpPath,
        expectedElfSha256: sha,
      },
    });
    expect(coredumpRes.isError).toBeUndefined();
    expect(hoistedMocks.executeCoredump).toHaveBeenCalledWith(
      {
        projectDir,
        dumpPath,
        elfPath: defaultElfPath,
        analyze: true,
        expectedElfSha256: sha,
      },
      { actor: "agent" },
    );
    expect(coredumpRes.structuredContent).toMatchObject({
      widget: "backtrace",
      mode: "coredump",
      elfPath: defaultElfPath,
    });

    // Confirm Option-2 bypass permits coredump stages cleanly with zero POLICY_DENIED.
    const coredumpPlan = await planAction(
      "coredump_inspect",
      { projectDir, dumpPath, elfPath: defaultElfPath, analyze: true },
      { actor: "agent", workspaceDir: projectDir },
    );
    expect(coredumpPlan.status).toBe("ready");

    // Fallback to collectBuildMetadata when firmware.elf is absent at default path.
    fs.rmSync(defaultElfPath);
    const customElfPath = path.join(projectDir, "custom.elf");
    hoistedMocks.collectBuildMetadata.mockResolvedValue({
      environment: "esp32s3",
      compilerPath: "/usr/bin/xtensa-esp32s3-elf-gcc",
      elfPath: customElfPath,
    });
    await client.callTool({
      name: "pio_decode_backtrace",
      arguments: {
        projectDir,
        environment: "esp32s3",
        coredumpPath: dumpPath,
      },
    });
    expect(hoistedMocks.collectBuildMetadata).toHaveBeenCalledWith(
      { projectDir, environment: "esp32s3" },
      { actor: "agent" },
    );
    expect(hoistedMocks.executeCoredump).toHaveBeenLastCalledWith(
      {
        projectDir,
        dumpPath,
        elfPath: customElfPath,
        analyze: true,
      },
      { actor: "agent" },
    );

    // Size report sets widget: "size".
    const sizeRes = await client.callTool({
      name: "pio_size_report",
      arguments: {
        projectDir,
        environment: "esp32s3",
        top: 10,
        filter: "wifi",
        expectedElfSha256: sha,
      },
    });
    expect(sizeRes.isError).toBeUndefined();
    expect(hoistedMocks.firmwareSizeReport).toHaveBeenCalledWith(
      {
        projectDir,
        environment: "esp32s3",
        top: 10,
        filter: "wifi",
        expectedElfSha256: sha,
      },
      { actor: "agent" },
    );
    expect(sizeRes.structuredContent).toMatchObject({
      widget: "size",
      symbolCount: 42,
    });
  });

  it("rejects filesystem root '/' in dispatchAgyTool across project-scoped tools", async () => {
    const fsRoot = path.parse(process.cwd()).root;
    const res = await client.callTool({
      name: "pio_build",
      arguments: { projectDir: fsRoot },
    });
    expect(res.isError).toBe(true);
    expect(res.structuredContent).toMatchObject({
      success: false,
      code: "INVALID_PROJECT_DIR",
    });
    expect(hoistedMocks.agentBuildDiagnose).not.toHaveBeenCalled();
  });

  it("enriches pio_build model-facing text across foreground, raw, and background modes", async () => {
    const getText = (res: Awaited<ReturnType<typeof client.callTool>>) => {
      const content = res.content as Array<{ type: string; text?: string }>;
      expect(content[0]?.type).toBe("text");
      return content[0]?.text ?? "";
    };

    // 1. Foreground success (agentBuildDiagnose) with cacheHit, memory, firmware, deduplicated logs & actions.
    hoistedMocks.agentBuildDiagnose.mockResolvedValueOnce({
      success: true,
      projectDir,
      environment: "esp32s3",
      cacheHit: true,
      ramUsageBytes: 42112,
      flashUsageBytes: 318464,
      firmwarePath: path.join(projectDir, ".pio/build/esp32s3/firmware.bin"),
      rawLogPath: "/tmp/build-fg-ok.log",
      diagnostic: {
        success: true,
        stage: "build",
        severity: "info",
        summary: "Cached build artifact is up to date",
        evidence: [],
        recommendedAction: "Flash firmware to /dev/cu.usbmodem101",
        safeToAutoRetry: false,
        rawLogPath: "/tmp/build-fg-ok.log",
        timestamp: "2026-11-26T00:00:00.000Z",
      },
      nextSteps: [
        "Flash firmware to /dev/cu.usbmodem101",
        "Run pio_size_report to inspect symbol sizes",
        "Step 3",
        "Step 4",
        "Step 5 should be capped",
      ],
    });

    const fgOkRes = await client.callTool({
      name: "pio_build",
      arguments: { projectDir, environment: "esp32s3" },
    });
    const fgOkText = getText(fgOkRes);
    expect(fgOkText).toContain(
      "Build succeeded (esp32s3, cache hit): Cached build artifact is up to date",
    );
    expect(fgOkText).toContain("RAM: 42112 bytes");
    expect(fgOkText).toContain("Flash: 318464 bytes");
    expect(fgOkText).toContain(
      `Firmware: ${path.join(projectDir, ".pio/build/esp32s3/firmware.bin")}`,
    );
    expect(fgOkText).toContain("Log: /tmp/build-fg-ok.log");
    expect(fgOkText).toContain("Actions:");
    expect(fgOkText).toContain("  - Flash firmware to /dev/cu.usbmodem101");
    expect(fgOkText).toContain("  - Run pio_size_report to inspect symbol sizes");
    expect(fgOkText).not.toContain("Step 5 should be capped");

    // 2. Foreground failure (agentBuildDiagnose) with errorType, bounded evidence, and actions.
    const longEvidenceLine = `fatal error: ${"x".repeat(300)}`;
    hoistedMocks.agentBuildDiagnose.mockResolvedValueOnce({
      success: false,
      projectDir,
      environment: "esp32s3",
      rawLogPath: "/tmp/build-fg-fail.log",
      diagnostic: {
        success: false,
        stage: "build",
        errorType: "MissingHeader",
        severity: "error",
        summary: "Missing header file during compilation",
        evidence: [
          "src/main.cpp:4:10: fatal error: missing_dep.h: No such file or directory",
          longEvidenceLine,
          "line 3",
          "line 4",
          "line 5",
          "line 6 should be truncated",
        ],
        recommendedAction: "Install missing library or fix include path",
        safeToAutoRetry: false,
        rawLogPath: "/tmp/build-fg-fail-diag.log",
        timestamp: "2026-11-26T00:00:00.000Z",
      },
      nextSteps: [],
    });

    const fgFailRes = await client.callTool({
      name: "pio_build",
      arguments: { projectDir, environment: "esp32s3" },
    });
    const fgFailText = getText(fgFailRes);
    expect(fgFailText).toContain(
      "Build failed (esp32s3) [MissingHeader]: Missing header file during compilation",
    );
    expect(fgFailText).toContain(
      "Logs: /tmp/build-fg-fail.log, /tmp/build-fg-fail-diag.log",
    );
    expect(fgFailText).toContain(
      "Action: Install missing library or fix include path",
    );
    expect(fgFailText).toContain("Evidence:");
    expect(fgFailText).toContain(
      "  - src/main.cpp:4:10: fatal error: missing_dep.h: No such file or directory",
    );
    expect(fgFailText).not.toContain("line 6 should be truncated");
    const boundedBullet = fgFailText
      .split("\n")
      .find((l) => l.startsWith("  - fatal error:"));
    expect(boundedBullet).toBeDefined();
    expect(boundedBullet!.length).toBeLessThanOrEqual(244);
    expect(boundedBullet!.endsWith("...")).toBe(true);

    // 3. Raw foreground build (jobs) failure falling back to structuredErrors, plus success.
    hoistedMocks.buildProject.mockResolvedValueOnce({
      success: false,
      environment: "esp32dev",
      rawLogPath: "/tmp/raw-fail.log",
      diagnostic: {
        success: false,
        stage: "build",
        errorType: "SyntaxError",
        severity: "error",
        summary: "SyntaxError: expected ';' before '}'",
        evidence: [],
        recommendedAction: "Fix syntax error in src/app.cpp",
        safeToAutoRetry: false,
        timestamp: "2026-11-26T00:00:00.000Z",
      },
      structuredErrors: [
        {
          category: "syntax",
          file: "src/app.cpp",
          line: 42,
          message: "expected ';' before '}' token",
          raw: "src/app.cpp:42:5: error: expected ';' before '}' token",
        },
      ],
      nextSteps: ["Fix syntax error in src/app.cpp"],
    });

    const rawFailRes = await client.callTool({
      name: "pio_build",
      arguments: { projectDir, environment: "esp32dev", jobs: 4 },
    });
    const rawFailText = getText(rawFailRes);
    // Does not repeat [SyntaxError] because summary already starts with SyntaxError.
    expect(rawFailText).toContain(
      "Build failed (esp32dev): SyntaxError: expected ';' before '}'",
    );
    expect(rawFailText).not.toContain("[SyntaxError]");
    expect(rawFailText).toContain("Log: /tmp/raw-fail.log");
    expect(rawFailText).toContain("Action: Fix syntax error in src/app.cpp");
    expect(rawFailText).toContain(
      "  - src/app.cpp:42 expected ';' before '}' token",
    );

    // Raw foreground build failure falling back to trailing output lines when evidence/errors absent.
    hoistedMocks.buildProject.mockResolvedValueOnce({
      success: false,
      environment: "esp32dev",
      output: "line1\n\nline2\nline3\nline4\nline5\n",
    });
    const rawOutputFallback = await client.callTool({
      name: "pio_build",
      arguments: { projectDir, environment: "esp32dev", forceExecution: true },
    });
    const rawOutputText = getText(rawOutputFallback);
    expect(rawOutputText).toContain("Build failed (esp32dev).");
    expect(rawOutputText).toContain("Evidence:");
    expect(rawOutputText).not.toContain("  - line1");
    expect(rawOutputText).toContain("  - line2");
    expect(rawOutputText).toContain("  - line5");

    // Raw foreground build success.
    hoistedMocks.buildProject.mockResolvedValueOnce({
      success: true,
      environment: "esp32dev",
      ramUsageBytes: 1024,
      flashUsageBytes: 20480,
      firmwarePath: "/tmp/firmware.bin",
      rawLogPath: "/tmp/raw-ok.log",
    });
    const rawOkRes = await client.callTool({
      name: "pio_build",
      arguments: { projectDir, environment: "esp32dev", jobs: 2 },
    });
    const rawOkText = getText(rawOkRes);
    expect(rawOkText).toContain("Build succeeded (esp32dev).");
    expect(rawOkText).toContain("RAM: 1024 bytes | Flash: 20480 bytes");
    expect(rawOkText).toContain("Firmware: /tmp/firmware.bin");
    expect(rawOkText).toContain("Log: /tmp/raw-ok.log");

    // 4. Background build dispatch.
    hoistedMocks.buildProject.mockResolvedValueOnce({
      status: "running",
      taskId: "bg-task-99",
      environment: "esp32s3",
      logPaths: ["/tmp/bg-99.log", "/tmp/bg-99.err.log"],
    });
    const bgRes = await client.callTool({
      name: "pio_build",
      arguments: { projectDir, environment: "esp32s3", background: true },
    });
    const bgText = getText(bgRes);
    expect(bgText).toContain(
      "Build started in background (taskId: bg-task-99, environment: esp32s3).",
    );
    expect(bgText).toContain("Logs: /tmp/bg-99.log, /tmp/bg-99.err.log");
    expect(bgText).toContain(
      'Action: Poll pio_task_status with taskId="bg-task-99" to inspect progress and logs.',
    );
  });

  it("enriches pio_task_status model-facing text across task, history, and global modes", async () => {
    const getText = (res: Awaited<ReturnType<typeof client.callTool>>) => {
      const content = res.content as Array<{ type: string; text?: string }>;
      expect(content[0]?.type).toBe("text");
      return content[0]?.text ?? "";
    };

    // 1a. mode: "task" running without diagnostic action -> log + output tail + poll/cancel hint.
    hoistedMocks.checkTaskStatusSummaryCore.mockResolvedValueOnce({
      taskId: "task-run-1",
      status: "running",
      type: "build",
      logPath: "/tmp/run-1.log",
      logPaths: ["/tmp/run-1.log"],
      output: Array.from({ length: 12 }, (_, i) => `compile step ${i + 1}`).join(
        "\n",
      ),
      raw: {
        status: "success",
        targetStatus: "running",
        taskId: "task-run-1",
        logPaths: ["/tmp/run-1.log"],
        output: "...",
      },
    });

    const runningTaskRes = await client.callTool({
      name: "pio_task_status",
      arguments: { taskId: "task-run-1", projectDir },
    });
    const runningTaskText = getText(runningTaskRes);
    expect(runningTaskText).toContain("Task task-run-1 (build): running");
    expect(runningTaskText).toContain("Log: /tmp/run-1.log");
    expect(runningTaskText).toContain("Output tail:");
    expect(runningTaskText).not.toContain("compile step 4");
    expect(runningTaskText).toContain("compile step 5");
    expect(runningTaskText).toContain("compile step 12");
    expect(runningTaskText).toContain("pio_task_status");
    expect(runningTaskText).toContain("pio_task_control");

    // 1b. mode: "task" failed with diagnostic + single-line "Task ID not found" style output.
    hoistedMocks.checkTaskStatusSummaryCore.mockResolvedValueOnce({
      taskId: "task-fail-2",
      status: "failed",
      type: "upload",
      logPaths: ["/tmp/fail-2.log"],
      output: "esptool fatal error: Failed to connect to ESP32",
      raw: {
        status: "success",
        targetStatus: "failed",
        taskId: "task-fail-2",
        logPaths: ["/tmp/fail-2.log"],
        output: "esptool fatal error: Failed to connect to ESP32",
        diagnostic: {
          success: false,
          stage: "upload",
          errorType: "UploadSyncFailed",
          severity: "error",
          summary: "Bootloader sync timed out",
          evidence: ["A fatal error occurred: Failed to connect to ESP32"],
          recommendedAction: "Hold BOOT button and retry upload",
          safeToAutoRetry: false,
          rawLogPath: "/tmp/fail-2-diag.log",
          timestamp: "2026-11-26T00:00:00.000Z",
        },
      },
    });

    const failedTaskRes = await client.callTool({
      name: "pio_task_status",
      arguments: { taskId: "task-fail-2", projectDir },
    });
    const failedTaskText = getText(failedTaskRes);
    expect(failedTaskText).toContain(
      "Task task-fail-2 (upload): failed [UploadSyncFailed]",
    );
    expect(failedTaskText).toContain(
      "Logs: /tmp/fail-2.log, /tmp/fail-2-diag.log",
    );
    expect(failedTaskText).toContain("Diagnostic: Bootloader sync timed out");
    expect(failedTaskText).toContain(
      "Action: Hold BOOT button and retry upload",
    );
    expect(failedTaskText).toContain("Evidence:");
    expect(failedTaskText).toContain(
      "  - A fatal error occurred: Failed to connect to ESP32",
    );
    expect(failedTaskText).toContain(
      "Output: esptool fatal error: Failed to connect to ESP32",
    );

    // 2. mode: "history" with >15 tasks, metadata fields, status filter, and truncation notice.
    const historyItems = Array.from({ length: 17 }, (_, i) => ({
      commandId: `cmd-${i + 1}`,
      taskId: `task-hist-${i + 1}`,
      type: i === 0 ? "upload" : "build",
      status: "error",
      startedAt: `2026-11-26T00:${String(i).padStart(2, "0")}:00.000Z`,
      port: i === 0 ? "/dev/cu.usbmodem101" : undefined,
      exitCode: 2,
      logPaths: [`/tmp/hist-${i + 1}.log`],
      error: i === 0 ? "Upload failed on port" : undefined,
    }));
    hoistedMocks.listTaskHistoryCore.mockResolvedValueOnce({
      tasks: historyItems,
      observedAt: "2026-11-26T01:00:00.000Z",
    });

    const historyRes = await client.callTool({
      name: "pio_task_status",
      arguments: { projectDir, status: "error" },
    });
    const historyText = getText(historyRes);
    expect(historyText).toContain(
      `Found 17 task(s) in ${projectDir} (status=error).`,
    );
    expect(historyText).toContain(
      '- task-hist-1 (upload): error | exit=2, port=/dev/cu.usbmodem101, startedAt=2026-11-26T00:00:00.000Z, log=/tmp/hist-1.log, error="Upload failed on port"',
    );
    expect(historyText).not.toContain("task-hist-16");
    expect(historyText).toContain("... and 2 more task(s).");

    // 3. mode: "global" summarizing workspaces and shared task summary lines.
    const secondWorkspace = path.join(tempRoot, "firmware-two");
    fs.mkdirSync(secondWorkspace, { recursive: true });
    hoistedMocks.getWorkspaces.mockResolvedValueOnce([
      projectDir,
      secondWorkspace,
    ]);
    hoistedMocks.listTaskHistoryCore
      .mockResolvedValueOnce({
        tasks: [
          {
            commandId: "cmd-g1",
            taskId: "global-task-1",
            type: "build",
            status: "success",
            startedAt: "2026-11-26T02:00:00.000Z",
            exitCode: 0,
            logPaths: ["/tmp/global-1.log"],
          },
        ],
        observedAt: "2026-11-26T02:01:00.000Z",
      })
      .mockResolvedValueOnce({
        tasks: [],
        observedAt: "2026-11-26T02:01:00.000Z",
      });

    const globalRes = await client.callTool({
      name: "pio_task_status",
      arguments: { status: "success" },
    });
    const globalText = getText(globalRes);
    expect(globalText).toContain(
      "Global summary: 1 recent task(s) across 2 known workspace(s) (status=success).",
    );
    expect(globalText).toContain(
      `Workspaces: ${projectDir}, ${secondWorkspace}`,
    );
    expect(globalText).toContain(
      "- global-task-1 (build): success | exit=0, startedAt=2026-11-26T02:00:00.000Z, log=/tmp/global-1.log",
    );
  });

  it("redacts secrets in enriched pio_build and pio_task_status model-facing text", async () => {
    hoistedMocks.agentBuildDiagnose.mockResolvedValueOnce({
      success: false,
      projectDir,
      environment: "esp32s3",
      rawLogPath: "/tmp/secret-build.log",
      diagnostic: {
        success: false,
        stage: "build",
        errorType: "Unknown",
        severity: "error",
        summary: "Build failed with leaked GITHUB_TOKEN=ghp_superSecret12345",
        evidence: [
          "env GITHUB_TOKEN=ghp_superSecret12345 rejected",
          "wifi_password=mySecretWifiPass99",
        ],
        recommendedAction: "Remove token=secretValue123 from build flags",
        safeToAutoRetry: false,
        timestamp: "2026-11-26T00:00:00.000Z",
      },
      nextSteps: [],
    });

    const buildRes = await client.callTool({
      name: "pio_build",
      arguments: { projectDir, environment: "esp32s3" },
    });
    const buildText = (
      buildRes.content as Array<{ type: string; text?: string }>
    )[0]?.text ?? "";
    expect(buildText).toContain("[REDACTED_SECRET]");
    expect(buildText).not.toContain("ghp_superSecret12345");
    expect(buildText).not.toContain("mySecretWifiPass99");
    expect(buildText).not.toContain("secretValue123");

    hoistedMocks.checkTaskStatusSummaryCore.mockResolvedValueOnce({
      taskId: "task-sec-1",
      status: "failed",
      type: "build",
      logPaths: ["/tmp/sec.log"],
      output: "curl -H 'Authorization: Bearer abcdef1234567890' failed",
      raw: {
        status: "success",
        targetStatus: "failed",
        taskId: "task-sec-1",
        logPaths: ["/tmp/sec.log"],
        output: "curl -H 'Authorization: Bearer abcdef1234567890' failed",
      },
    });
    const taskRes = await client.callTool({
      name: "pio_task_status",
      arguments: { taskId: "task-sec-1", projectDir },
    });
    const taskText = (
      taskRes.content as Array<{ type: string; text?: string }>
    )[0]?.text ?? "";
    expect(taskText).toContain("[REDACTED_SECRET]");
    expect(taskText).not.toContain("abcdef1234567890");

    hoistedMocks.listTaskHistoryCore.mockResolvedValueOnce({
      tasks: [
        {
          commandId: "cmd-sec",
          taskId: "task-hist-sec",
          type: "build",
          status: "error",
          startedAt: "2026-11-26T00:00:00.000Z",
          logPaths: [],
          error: "Failed with OPENAI_API_KEY=sk-secret999999",
        },
      ],
      observedAt: "2026-11-26T00:01:00.000Z",
    });
    const histRes = await client.callTool({
      name: "pio_task_status",
      arguments: { projectDir },
    });
    const histText = (
      histRes.content as Array<{ type: string; text?: string }>
    )[0]?.text ?? "";
    expect(histText).toContain("[REDACTED_SECRET]");
    expect(histText).not.toContain("sk-secret999999");
  });

  it("resolves 4-tier bootCaptureSeconds precedence and PioFlashInputSchema descriptions", () => {
    // Tier 1: explicit argSeconds wins over everything and clamps to [0, 60].
    expect(
      resolveEffectiveBootCaptureSeconds({
        argSeconds: 0,
        startMonitorAfter: true,
        prefs: { defaultBootCaptureSeconds: 15 },
        env: { PIO_AGY_BOOT_CAPTURE_SECONDS: "20" },
      }),
    ).toBe(0);
    expect(
      resolveEffectiveBootCaptureSeconds({
        argSeconds: -5,
        prefs: { defaultBootCaptureSeconds: 15 },
      }),
    ).toBe(0);
    expect(
      resolveEffectiveBootCaptureSeconds({
        argSeconds: 120,
      }),
    ).toBe(60);

    // Tier 2: startMonitorAfter: false disables boot capture when argSeconds omitted/NaN.
    expect(
      resolveEffectiveBootCaptureSeconds({
        argSeconds: Number.NaN,
        startMonitorAfter: false,
        prefs: { defaultBootCaptureSeconds: 15 },
        env: { PIO_AGY_BOOT_CAPTURE_SECONDS: "20" },
      }),
    ).toBe(0);

    // Tier 3: prefs.defaultBootCaptureSeconds overrides env & built-in default.
    expect(
      resolveEffectiveBootCaptureSeconds({
        startMonitorAfter: true,
        prefs: { defaultBootCaptureSeconds: 12 },
        env: { PIO_AGY_BOOT_CAPTURE_SECONDS: "20" },
      }),
    ).toBe(12);
    expect(
      resolveEffectiveBootCaptureSeconds({
        prefs: { defaultBootCaptureSeconds: 0 },
        env: { PIO_AGY_BOOT_CAPTURE_SECONDS: "20" },
      }),
    ).toBe(0);

    // Tier 4: PIO_AGY_BOOT_CAPTURE_SECONDS env overrides built-in default when prefs invalid/absent.
    expect(
      resolveEffectiveBootCaptureSeconds({
        prefs: { defaultBootCaptureSeconds: 99 },
        env: { PIO_AGY_BOOT_CAPTURE_SECONDS: " 18 " },
      }),
    ).toBe(18);
    expect(
      resolveEffectiveBootCaptureSeconds({
        env: { PIO_AGY_BOOT_CAPTURE_SECONDS: "0" },
      }),
    ).toBe(0);

    // Tier 5: built-in 5s default when all tiers are absent or invalid.
    expect(
      resolveEffectiveBootCaptureSeconds({
        prefs: { defaultBootCaptureSeconds: -2 },
        env: { PIO_AGY_BOOT_CAPTURE_SECONDS: "" },
      }),
    ).toBe(5);
    expect(
      resolveEffectiveBootCaptureSeconds({
        env: { PIO_AGY_BOOT_CAPTURE_SECONDS: "not-a-number" },
      }),
    ).toBe(5);
    expect(
      resolveEffectiveBootCaptureSeconds({
        env: { PIO_AGY_BOOT_CAPTURE_SECONDS: "61" },
      }),
    ).toBe(5);

    // Every PioFlashInputSchema field has a non-empty Zod .describe(...) annotation.
    const expectedFields = [
      "projectDir",
      "target",
      "environment",
      "port",
      "host",
      "otaPort",
      "auth",
      "fastDirect",
      "noBuild",
      "appOnly",
      "beforeReset",
      "bootloopRetryTimeoutMs",
      "verbose",
      "background",
      "startMonitorAfter",
      "bootCaptureSeconds",
      "verify",
    ] as const;
    for (const field of expectedFields) {
      expect(
        PioFlashInputSchema[field].description,
        `Expected .describe() on PioFlashInputSchema.${field}`,
      ).toBeTruthy();
    }
  });

  it("resolves monitor_speed from platformio.ini with extends inheritance, cycle guard, and [env] fallback", () => {
    const iniRoot = path.join(tempRoot, "ini-cases");
    fs.mkdirSync(iniRoot, { recursive: true });

    // 1. Missing platformio.ini -> 115200.
    expect(resolveMonitorBaudRate(iniRoot)).toBe(115200);

    // 2. [env:<name>], [platformio] default_envs, extends chain (comma/space + env: prefix), inline comments, [env] fallback.
    const projA = path.join(iniRoot, "proj-a");
    fs.mkdirSync(projA, { recursive: true });
    fs.writeFileSync(
      path.join(projA, "platformio.ini"),
      [
        "[platformio]",
        "default_envs = s3_child ; comment",
        "",
        "[common_slow]",
        "monitor_speed = 9600 # inline comment",
        "",
        "[common_fast]",
        "monitor_speed = 921600 ; fast UART",
        "",
        "[env:base_uart]",
        "extends = common_slow",
        "",
        "[env:s3_child]",
        "extends = env:base_uart, common_fast",
        "",
        "[env:direct_env]",
        "monitor_speed = 460800",
        "",
        "[env:fallback_env]",
        "board = esp32dev",
        "",
        "[env]",
        "monitor_speed = 57600",
        "",
        "[env:bad_speed]",
        "monitor_speed = 99999999",
      ].join("\n"),
      "utf8",
    );

    // default_envs picks s3_child, where later extends parent (common_fast = 921600) wins.
    expect(resolveMonitorBaudRate(projA)).toBe(921600);
    expect(resolveMonitorBaudRate(projA, "direct_env")).toBe(460800);
    expect(resolveMonitorBaudRate(projA, "base_uart")).toBe(9600);
    // fallback_env inherits from global [env] section (57600).
    expect(resolveMonitorBaudRate(projA, "fallback_env")).toBe(57600);
    // Out-of-range monitor_speed in bad_speed falls back to [env] (57600) -> or 115200 when no [env].
    expect(resolveMonitorBaudRate(projA, "bad_speed")).toBe(57600);

    // 3. Cycle guard + first [env:*] fallback when default_envs absent + out-of-range fallback 115200.
    const projCycle = path.join(iniRoot, "proj-cycle");
    fs.mkdirSync(projCycle, { recursive: true });
    fs.writeFileSync(
      path.join(projCycle, "platformio.ini"),
      [
        "[env:first_one]",
        "monitor_speed = 230400",
        "",
        "[env:cycle_a]",
        "extends = env:cycle_b",
        "",
        "[env:cycle_b]",
        "extends = env:cycle_a",
        "",
        "[env:too_low]",
        "monitor_speed = 50",
      ].join("\n"),
      "utf8",
    );

    expect(resolveMonitorBaudRate(projCycle)).toBe(230400);
    expect(resolveMonitorBaudRate(projCycle, "cycle_a")).toBe(115200);
    expect(resolveMonitorBaudRate(projCycle, "too_low")).toBe(115200);
  });

  it("captures post-flash boot output via AgySerialService with re-enumeration retry, redaction, keepOpen, skip, non-fatal failure, and verify enrichment", async () => {
    const getText = (res: Awaited<ReturnType<typeof client.callTool>>) => {
      const content = res.content as Array<{ type: string; text?: string }>;
      expect(content[0]?.type).toBe("text");
      return content[0]?.text ?? "";
    };

    const createCustomFlashClient = async (
      customDeps: Parameters<typeof registerFlashTool>[1],
    ) => {
      const customServer = new McpServer(
        { name: "flash-unit", version: "1.0.0" },
        { capabilities: { tools: {} } },
      );
      registerFlashTool(customServer, customDeps);
      const [cTrans, sTrans] = InMemoryTransport.createLinkedPair();
      const customClient = new Client({
        name: "flash-unit-client",
        version: "1.0.0",
      });
      await customServer.connect(sTrans);
      await customClient.connect(cTrans);
      return {
        client: customClient,
        close: async () => {
          await customClient.close().catch(() => {});
          await customServer.close().catch(() => {});
        },
      };
    };

    fs.writeFileSync(
      path.join(projectDir, "platformio.ini"),
      "[env:esp32s3]\nmonitor_speed = 921600\n",
      "utf8",
    );

    const spoolPath1 = path.join(
      projectDir,
      ".pio-mcp-workspace",
      "logs",
      "serial",
      "ser-boot-1.log",
    );
    const spoolPath2 = path.join(
      projectDir,
      ".pio-mcp-workspace",
      "logs",
      "serial",
      "ser-boot-2.log",
    );

    // 1. Default USB firmware boot capture:
    //    - portExists returns false twice before port enumerates
    //    - startSession throws once transiently, opens ser-boot-1, disconnects within 1000ms (USB-CDC reset), retries & opens ser-boot-2
    //    - readSession advances cursor cleanly, redacts secrets, includes trailing partial, and stops session
    let portProbeCount = 0;
    let startAttempt = 0;
    let readCallForSession2 = 0;
    const mockSerialService = {
      startSession: vi.fn(async () => {
        startAttempt += 1;
        if (startAttempt === 1) {
          throw new Error("Resource busy during re-enumeration");
        }
        if (startAttempt === 2) {
          return {
            sessionId: "ser-boot-1",
            projectDir,
            path: "/dev/cu.usbmodem101",
            baudRate: 921600,
            startedAt: new Date().toISOString(),
            state: "open",
            linesBuffered: 0,
            nextCursor: 0,
            bytesReceived: 0,
            cleanupPending: false,
            spoolLogPath: spoolPath1,
          };
        }
        return {
          sessionId: "ser-boot-2",
          projectDir,
          path: "/dev/cu.usbmodem101",
          baudRate: 921600,
          startedAt: new Date().toISOString(),
          state: "open",
          linesBuffered: 0,
          nextCursor: 0,
          bytesReceived: 0,
          cleanupPending: false,
          spoolLogPath: spoolPath2,
        };
      }),
      readSession: vi.fn(async (sessionId: string, opts: { cursor?: number }) => {
        if (sessionId === "ser-boot-1") {
          return {
            lines: ["ESP-ROM:esp32s3-20210327"],
            cursor: 1,
            firstAvailableCursor: 0,
            latestCursor: 1,
            cursorStatus: "current",
            droppedLines: 0,
            moreAvailable: false,
            partial: "",
            partialCursor: 1,
            partialTruncatedBytes: 0,
            state: "disconnected",
            readStatus: "closed",
            matched: false,
            redactionApplied: true,
            redactionOutputMayBeTruncated: false,
            lineTruncatedBytes: [0],
            receivedBytes: 25,
            totalDroppedLines: 0,
            totalDroppedBytes: 0,
            totalTruncatedBytes: 0,
            spoolLogPath: spoolPath1,
          };
        }
        readCallForSession2 += 1;
        if (readCallForSession2 === 1) {
          expect(opts.cursor).toBe(0);
          return {
            lines: ["wifi_password=supersecret123", "BOOT READY"],
            cursor: 2,
            firstAvailableCursor: 0,
            latestCursor: 2,
            cursorStatus: "current",
            droppedLines: 0,
            moreAvailable: false,
            partial: "",
            partialCursor: 2,
            partialTruncatedBytes: 0,
            state: "open",
            readStatus: "ready",
            matched: false,
            redactionApplied: true,
            redactionOutputMayBeTruncated: false,
            lineTruncatedBytes: [0, 0],
            receivedBytes: 40,
            totalDroppedLines: 0,
            totalDroppedBytes: 0,
            totalTruncatedBytes: 0,
            spoolLogPath: spoolPath2,
          };
        }
        expect(opts.cursor).toBe(2);
        return {
          lines: [],
          cursor: 2,
          firstAvailableCursor: 0,
          latestCursor: 2,
          cursorStatus: "current",
          droppedLines: 0,
          moreAvailable: false,
          partial: "prompt> ",
          partialCursor: 2,
          partialTruncatedBytes: 0,
          state: "open",
          readStatus: "empty",
          matched: false,
          redactionApplied: true,
          redactionOutputMayBeTruncated: false,
          lineTruncatedBytes: [],
          receivedBytes: 48,
          totalDroppedLines: 0,
          totalDroppedBytes: 0,
          totalTruncatedBytes: 0,
          spoolLogPath: spoolPath2,
        };
      }),
      stopSession: vi.fn(async (sessionId: string) => ({
        sessionId,
        projectDir,
        path: "/dev/cu.usbmodem101",
        baudRate: 921600,
        startedAt: new Date().toISOString(),
        state: "stopped",
        linesBuffered: 2,
        nextCursor: 2,
        bytesReceived: 48,
        cleanupPending: false,
        spoolLogPath: sessionId === "ser-boot-1" ? spoolPath1 : spoolPath2,
      })),
      stopSessionsForUpload: vi.fn(async () => []),
    } as unknown as AgySerialService;

    const customPrefs = new PrefsStore(path.join(tempRoot, "flash-prefs"));
    customPrefs.save({ defaultBootCaptureSeconds: 0.25 });

    hoistedMocks.uploadFirmwareCore.mockResolvedValueOnce({
      success: true,
      port: "/dev/cu.usbmodem101",
      rawLogPath: path.join(projectDir, ".pio-mcp-workspace", "logs", "upload", "up-1.log"),
    });

    const flashHarness = await createCustomFlashClient({
      prefsStore: customPrefs,
      serialService: mockSerialService,
      bootPortWaitTimeoutMs: 500,
      portPollIntervalMs: 25,
      capturePollIntervalMs: 100,
      sleep: async () => {},
      portExists: () => {
        portProbeCount += 1;
        return portProbeCount >= 3;
      },
    });

    try {
      const bootRes = await flashHarness.client.callTool({
        name: "pio_flash",
        arguments: {
          projectDir,
          environment: "esp32s3",
          port: "/dev/cu.usbmodem101",
        },
      });
      expect(bootRes.isError).toBeUndefined();
      const bootText = getText(bootRes);
      expect(bootText).toContain("Firmware upload succeeded on /dev/cu.usbmodem101.");
      expect(bootText).toContain("Upload log:");
      expect(bootText).toContain(`Boot log (0.25s @ 921600 baud, ${spoolPath2}):`);
      expect(bootText).toContain("ESP-ROM:esp32s3-20210327");
      expect(bootText).toContain("[REDACTED_SECRET]");
      expect(bootText).not.toContain("supersecret123");
      expect(bootText).toContain("BOOT READY");
      expect(bootText).toContain("prompt> ");
      expect(bootText).not.toContain("Serial session left open");

      expect(bootRes.structuredContent).toMatchObject({
        widget: "pipeline",
        target: "firmware",
        success: true,
        serialSessionId: "ser-boot-2",
        bootLogPath: spoolPath2,
        bootCaptureSeconds: 0.25,
        bootBaudRate: 921600,
        monitorLeftOpen: false,
      });
      expect(
        (bootRes.structuredContent as { bootLog?: string }).bootLog,
      ).not.toContain("supersecret123");
      expect(
        mockSerialService.stopSessionsForUpload,
      ).toHaveBeenCalledWith({
        projectDir,
        port: "/dev/cu.usbmodem101",
      });
      expect(mockSerialService.startSession).toHaveBeenCalledWith({
        projectDir,
        path: "/dev/cu.usbmodem101",
        baudRate: 921600,
        autoReconnect: false,
      });
      expect(mockSerialService.stopSession).toHaveBeenCalledWith("ser-boot-1");
      expect(mockSerialService.stopSession).toHaveBeenCalledWith("ser-boot-2");

      // 2. startMonitorAfter: true passes autoReconnect: true, keeps polling across 'reconnecting', and omits stopSession.
      vi.clearAllMocks();
      startAttempt = 2; // Open ser-boot-2 directly on next call.
      readCallForSession2 = 0;
      (
        mockSerialService.readSession as ReturnType<typeof vi.fn>
      ).mockImplementationOnce(async () => ({
        lines: ["--- [pio-serial] USB-CDC disconnected ---"],
        cursor: 1,
        firstAvailableCursor: 0,
        latestCursor: 1,
        cursorStatus: "current",
        droppedLines: 0,
        moreAvailable: false,
        partial: "",
        partialCursor: 1,
        partialTruncatedBytes: 0,
        state: "reconnecting",
        readStatus: "ready",
        matched: false,
        redactionApplied: true,
        redactionOutputMayBeTruncated: false,
        lineTruncatedBytes: [0],
        receivedBytes: 41,
        totalDroppedLines: 0,
        totalDroppedBytes: 0,
        totalTruncatedBytes: 0,
        spoolLogPath: spoolPath2,
      }));
      (
        mockSerialService.readSession as ReturnType<typeof vi.fn>
      ).mockImplementationOnce(async () => ({
        lines: ["BOOT_AFTER_RECONNECT"],
        cursor: 2,
        firstAvailableCursor: 0,
        latestCursor: 2,
        cursorStatus: "current",
        droppedLines: 0,
        moreAvailable: false,
        partial: "",
        partialCursor: 2,
        partialTruncatedBytes: 0,
        state: "open",
        readStatus: "ready",
        matched: false,
        redactionApplied: true,
        redactionOutputMayBeTruncated: false,
        lineTruncatedBytes: [0],
        receivedBytes: 62,
        totalDroppedLines: 0,
        totalDroppedBytes: 0,
        totalTruncatedBytes: 0,
        spoolLogPath: spoolPath2,
      }));
      hoistedMocks.uploadFirmwareCore.mockResolvedValueOnce({
        success: true,
        port: "/dev/cu.usbmodem101",
      });

      const keepOpenRes = await flashHarness.client.callTool({
        name: "pio_flash",
        arguments: {
          projectDir,
          environment: "esp32s3",
          port: "/dev/cu.usbmodem101",
          startMonitorAfter: true,
          bootCaptureSeconds: 0.2,
        },
      });
      expect(keepOpenRes.isError).toBeUndefined();
      const keepOpenText = getText(keepOpenRes);
      expect(keepOpenText).toContain("BOOT_AFTER_RECONNECT");
      expect(keepOpenText).toContain("Serial session left open: ser-boot-2");
      expect(keepOpenRes.structuredContent).toMatchObject({
        serialSessionId: "ser-boot-2",
        monitorLeftOpen: true,
        bootCaptureSeconds: 0.2,
      });
      expect(mockSerialService.startSession).toHaveBeenCalledWith({
        projectDir,
        path: "/dev/cu.usbmodem101",
        baudRate: 921600,
        autoReconnect: true,
      });
      expect(mockSerialService.stopSession).not.toHaveBeenCalled();

      // 3. bootCaptureSeconds: 0 skips startSession while still releasing existing sessions via stopSessionsForUpload;
      //    filesystem and verify call stopSessionsForUpload; OTA does NOT call stopSessionsForUpload.
      vi.clearAllMocks();
      hoistedMocks.uploadFirmwareCore.mockResolvedValueOnce({
        success: true,
        port: "/dev/cu.usbmodem101",
      });
      const skipRes = await flashHarness.client.callTool({
        name: "pio_flash",
        arguments: {
          projectDir,
          environment: "esp32s3",
          port: "/dev/cu.usbmodem101",
          bootCaptureSeconds: 0,
        },
      });
      expect(skipRes.isError).toBeUndefined();
      expect(
        mockSerialService.stopSessionsForUpload,
      ).toHaveBeenCalledTimes(1);
      expect(mockSerialService.startSession).not.toHaveBeenCalled();

      vi.clearAllMocks();
      hoistedMocks.uploadFilesystem.mockResolvedValueOnce({
        success: true,
        port: "/dev/cu.usbmodem101",
      });
      const fsDefaultRes = await flashHarness.client.callTool({
        name: "pio_flash",
        arguments: {
          projectDir,
          target: "filesystem",
          environment: "esp32s3",
          port: "/dev/cu.usbmodem101",
        },
      });
      expect(fsDefaultRes.isError).toBeUndefined();
      expect(
        mockSerialService.stopSessionsForUpload,
      ).toHaveBeenCalledWith({
        projectDir,
        port: "/dev/cu.usbmodem101",
      });
      expect(mockSerialService.startSession).not.toHaveBeenCalled();

      vi.clearAllMocks();
      hoistedMocks.agentFlashMonitorVerify.mockResolvedValueOnce({
        success: true,
        projectDir,
        environment: "esp32s3",
        flashSuccess: true,
        monitorSuccess: true,
        verificationStatus: "passed",
        matchedExpectations: ["BOOT OK"],
        unmatchedExpectations: [],
        rejectedPatterns: [],
        detectedRuntimeErrors: [],
        recommendedNextAction: "Verified",
      });
      const verifyHandoffRes = await flashHarness.client.callTool({
        name: "pio_flash",
        arguments: {
          projectDir,
          environment: "esp32s3",
          port: "/dev/cu.usbmodem101",
          verify: { expect: ["BOOT OK"] },
        },
      });
      expect(verifyHandoffRes.isError).toBeUndefined();
      expect(
        mockSerialService.stopSessionsForUpload,
      ).toHaveBeenCalledWith({
        projectDir,
        port: "/dev/cu.usbmodem101",
      });

      vi.clearAllMocks();
      hoistedMocks.executeOtaUpload.mockResolvedValueOnce({
        ok: true,
        target: { address: "192.168.1.99", port: 3232 },
      });
      const otaNoStopRes = await flashHarness.client.callTool({
        name: "pio_flash",
        arguments: {
          projectDir,
          target: "ota",
          host: "192.168.1.99",
          noBuild: true,
        },
      });
      expect(otaNoStopRes.isError).toBeUndefined();
      expect(
        mockSerialService.stopSessionsForUpload,
      ).not.toHaveBeenCalled();

      // 4. Non-fatal serial attach failure keeps pio_flash success: true with bootCaptureNote.
      vi.clearAllMocks();
      (mockSerialService.startSession as ReturnType<typeof vi.fn>).mockRejectedValue(
        new Error("Port disappeared after reset"),
      );
      hoistedMocks.uploadFirmwareCore.mockResolvedValueOnce({
        success: true,
        port: "/dev/cu.usbmodem101",
      });
      const nonFatalRes = await flashHarness.client.callTool({
        name: "pio_flash",
        arguments: {
          projectDir,
          environment: "esp32s3",
          port: "/dev/cu.usbmodem101",
          bootCaptureSeconds: 0.2,
        },
      });
      expect(nonFatalRes.isError).toBeUndefined();
      expect(nonFatalRes.structuredContent).toMatchObject({
        success: true,
        monitorLeftOpen: false,
      });
      expect(
        (nonFatalRes.structuredContent as { bootCaptureNote?: string })
          .bootCaptureNote,
      ).toContain("Port disappeared after reset");
      expect(getText(nonFatalRes)).toContain("Port disappeared after reset");
    } finally {
      await flashHarness.close();
    }

    // 5. verify mode surfaces redacted, bounded monitorSnippet & rawMonitorLogPath in model text.
    const hugeSnippet = [
      "BOOT OK",
      "OPENAI_API_KEY=sk-live-verifysecret99",
      ...Array.from({ length: 220 }, (_, idx) => `line-${idx}`),
    ].join("\n");
    const monitorLogPath = path.join(
      projectDir,
      ".pio-mcp-workspace",
      "logs",
      "serial",
      "verify-1.log",
    );
    hoistedMocks.agentFlashMonitorVerify.mockResolvedValueOnce({
      success: true,
      projectDir,
      environment: "esp32s3",
      flashSuccess: true,
      monitorSuccess: true,
      verificationStatus: "passed",
      matchedExpectations: ["BOOT OK"],
      unmatchedExpectations: [],
      rejectedPatterns: [],
      detectedRuntimeErrors: [],
      recommendedNextAction: "Verified cleanly",
      rawMonitorLogPath: monitorLogPath,
      monitorSnippet: hugeSnippet,
    });

    const verifyRes = await client.callTool({
      name: "pio_flash",
      arguments: {
        projectDir,
        environment: "esp32s3",
        port: "/dev/cu.usbmodem101",
        verify: { expect: ["BOOT OK"] },
      },
    });
    expect(verifyRes.isError).toBeUndefined();
    const verifyText = getText(verifyRes);
    expect(verifyText).toContain(`Monitor log: ${monitorLogPath}`);
    expect(verifyText).toContain("Monitor snippet:");
    expect(verifyText).toContain("BOOT OK");
    expect(verifyText).toContain("[REDACTED_SECRET]");
    expect(verifyText).not.toContain("sk-live-verifysecret99");
    expect(verifyText).toContain("... [truncated]");
    expect(verifyText).not.toContain("line-215");

    // 6. Confirm createAgyServer wires prefsStore into registerFlashTool (defaultBootCaptureSeconds: 0 skips capture).
    ctx.prefsStore.save({ defaultBootCaptureSeconds: 0 });
    hoistedMocks.uploadFirmwareCore.mockResolvedValueOnce({
      success: true,
      port: "/dev/cu.usbmodem101",
    });
    const wiredRes = await client.callTool({
      name: "pio_flash",
      arguments: {
        projectDir,
        environment: "esp32s3",
        port: "/dev/cu.usbmodem101",
      },
    });
    expect(wiredRes.isError).toBeUndefined();
    expect(
      (wiredRes.structuredContent as { serialSessionId?: string })
        .serialSessionId,
    ).toBeUndefined();
  });
});
