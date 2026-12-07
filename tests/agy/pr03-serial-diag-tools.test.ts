/**
 * Antigravity PR-03 Unified Serial Service, Serial Tools, Diagnostics/Telemetry & Advanced Gate Unit Tests
 * Strictly Node-only Vitest suite validating:
 * - AgySerialService single-owner PolicySerialSessionService, service.run({ caller: { actor: "agent" } }),
 *   symlink-safe redacted spool log teeing, EventTracker sync, and dispose() cleanup
 * - pio_serial_monitor ({}, start, read, capture, health, stop, UI metadata/entrypoint) and
 *   pio_serial_write (destructiveHint: true, redacted ledger argsSummary)
 * - pio_partition_table (offline readDevice: false), pio_partition_compare (destructiveHint: true, resolveTarget),
 *   pio_pin_audit (esp32BoardProfile fallback), and pio_telemetry_profile (memory + power serial + ppk2 ampere-only)
 * - PIO_AGY_ENABLE_ADVANCED_TOOLS=true gate for pio_debug and pio_run_target + zero adapters/run-target imports
 */

import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const hoistedMocks = vi.hoisted(() => ({
  listDevices: vi.fn(),
  resolveTarget: vi.fn(),
  getSpoolerStates: vi.fn(),
  getWorkspaces: vi.fn(),
  agentMonitorHealth: vi.fn(),
  agentSafePinAudit: vi.fn(),
  agentGenerateBoardReport: vi.fn(),
  executePartitionTable: vi.fn(),
  executeProjectInspection: vi.fn(),
  getProjectContext: vi.fn(),
  resolvePpk2Environment: vi.fn(),
  withPowerSerialDiscovery: vi.fn(),
  selectPpk2Port: vi.fn(),
  bindPowerSerialDevice: vi.fn(),
  ppk2CtorSpy: vi.fn(),
  ppk2Collect: vi.fn(),
  ppk2Cleanup: vi.fn(),
  projectPpk2PowerReport: vi.fn(),
  buildTarget: vi.fn(),
  debugPrepare: vi.fn(),
  debugForget: vi.fn(),
  debugCacheClose: vi.fn(),
  withDebugProbeDiscovery: vi.fn(),
  startLocalPreparedDebugger: vi.fn(),
  startRemotePreparedDebugger: vi.fn(),
  resolveOperatorRemoteDebugBinding: vi.fn(),
  debugSessionsList: vi.fn(),
  debugSessionsCommand: vi.fn(),
  debugSessionsStop: vi.fn(),
  debugSessionsResetRunAndStop: vi.fn(),
  debugSessionsClose: vi.fn(),
}));

vi.mock("../../src/tools/devices.js", () => ({
  listDevices: hoistedMocks.listDevices,
}));

vi.mock("../../src/core/target-resolution.js", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("../../src/core/target-resolution.js")
    >();
  return {
    ...actual,
    resolveTarget: hoistedMocks.resolveTarget,
  };
});

vi.mock("../../src/tools/monitor.js", () => ({
  getSpoolerStates: hoistedMocks.getSpoolerStates,
}));

vi.mock("../../src/utils/workspace-registry.js", () => ({
  getWorkspaces: hoistedMocks.getWorkspaces,
  addWorkspace: vi.fn(),
  rewriteRegistry: vi.fn(),
}));

vi.mock("../../src/tools/agent.js", () => ({
  agentValidateProject: vi.fn(),
  agentBuildDiagnose: vi.fn(),
  agentFlashMonitorVerify: vi.fn(),
  agentMonitorHealth: hoistedMocks.agentMonitorHealth,
  agentSafePinAudit: hoistedMocks.agentSafePinAudit,
  agentGenerateBoardReport: hoistedMocks.agentGenerateBoardReport,
}));

vi.mock("../../src/tools/partition-table.js", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../src/tools/partition-table.js")>();
  return {
    ...actual,
    executePartitionTable: hoistedMocks.executePartitionTable,
  };
});

vi.mock("../../src/tools/project-inspection.js", () => ({
  executeProjectInspection: hoistedMocks.executeProjectInspection,
}));

vi.mock("../../src/tools/projects.js", () => ({
  getProjectContext: hoistedMocks.getProjectContext,
  getProjectConfig: vi.fn(),
  getSystemInfo: vi.fn(),
  isValidProject: vi.fn().mockResolvedValue(true),
}));

vi.mock("../../src/core/power/ppk2-environment.js", () => ({
  resolvePpk2Environment: hoistedMocks.resolvePpk2Environment,
}));

vi.mock("../../src/core/power/power-serial-discovery.js", () => ({
  withPowerSerialDiscovery: hoistedMocks.withPowerSerialDiscovery,
  selectPpk2Port: hoistedMocks.selectPpk2Port,
  bindPowerSerialDevice: hoistedMocks.bindPowerSerialDevice,
}));

vi.mock("../../src/core/power/authorized-ppk2.js", () => ({
  AuthorizedPpk2Operation: class MockAuthorizedPpk2Operation {
    constructor(options: unknown, caller: unknown) {
      hoistedMocks.ppk2CtorSpy(options, caller);
    }
    collect() {
      return hoistedMocks.ppk2Collect();
    }
    cleanupProcess() {
      return hoistedMocks.ppk2Cleanup();
    }
  },
}));

vi.mock("../../src/core/power/ppk2-report.js", () => ({
  projectPpk2PowerReport: hoistedMocks.projectPpk2PowerReport,
}));

vi.mock("../../src/tools/build.js", () => ({
  buildProject: vi.fn(),
  cleanProject: vi.fn(),
  checkProject: vi.fn(),
  runTests: vi.fn(),
  buildTarget: hoistedMocks.buildTarget,
}));

vi.mock("../../src/core/debug/debug-preparation-cache.js", () => ({
  DebugPreparationCache: class MockDebugPreparationCache {
    prepare(input: unknown, caller: unknown) {
      return hoistedMocks.debugPrepare(input, caller);
    }
    forget(input: unknown, caller: unknown) {
      return hoistedMocks.debugForget(input, caller);
    }
    close() {
      hoistedMocks.debugCacheClose();
    }
  },
}));

vi.mock("../../src/core/debug/debug-client-sessions.js", () => ({
  DebugClientSessions: class MockDebugClientSessions {
    list() {
      return hoistedMocks.debugSessionsList();
    }
    command(
      id: string,
      command: string,
      caller: unknown,
      timeoutMs?: number,
    ) {
      return hoistedMocks.debugSessionsCommand(id, command, caller, timeoutMs);
    }
    stop(id: string) {
      return hoistedMocks.debugSessionsStop(id);
    }
    resetRunAndStop(id: string, caller: unknown, timeoutMs?: number) {
      return hoistedMocks.debugSessionsResetRunAndStop(id, caller, timeoutMs);
    }
    close() {
      return hoistedMocks.debugSessionsClose();
    }
  },
}));

vi.mock("../../src/core/devices/debug-probe-discovery.js", () => ({
  withDebugProbeDiscovery: hoistedMocks.withDebugProbeDiscovery,
}));

vi.mock("../../src/core/debug/debug-local-startup.js", () => ({
  startLocalPreparedDebugger: hoistedMocks.startLocalPreparedDebugger,
}));

vi.mock("../../src/core/debug/debug-remote-startup.js", () => ({
  startRemotePreparedDebugger: hoistedMocks.startRemotePreparedDebugger,
}));

vi.mock("../../src/core/debug/debug-operator-binding.js", () => ({
  resolveOperatorRemoteDebugBinding:
    hoistedMocks.resolveOperatorRemoteDebugBinding,
}));

import { createAgyServer, type AgyServerContext } from "../../src/agy/index.js";
import { UI_URIS } from "../../src/agy/resources.js";
import { AgySerialService } from "../../src/agy/state/serial-service.js";
import { PioSerialMonitorInputSchema } from "../../src/agy/tools/serial.js";
import { esp32BoardProfile } from "../../src/boards/esp32-profile.js";
import { resolveSerialEndpoint } from "../../src/core/devices/serial-endpoint.js";
import { disablePolicyBypassMode } from "../../src/core/policy/bypass.js";
import {
  DirectSerialTransport,
  type SerialPortHandle,
} from "../../src/core/serial/serial-transport.js";
import { PolicySerialSessionService } from "../../src/core/serial/session-policy.js";
import { getCommandHistory } from "../../src/utils/command-registry.js";

class FakeSerialPortHandle extends EventEmitter implements SerialPortHandle {
  isOpen = false;
  opening = false;
  closing = false;
  readonly writtenChunks: Buffer[] = [];
  private readonly initialData?: string;

  constructor(initialData?: string) {
    super();
    this.initialData = initialData;
  }

  open(callback: (error: Error | null) => void): void {
    this.isOpen = true;
    queueMicrotask(() => {
      callback(null);
      if (this.initialData) {
        queueMicrotask(() => this.emitIncoming(this.initialData!));
      }
    });
  }

  close(callback: (error: Error | null) => void): void {
    this.isOpen = false;
    queueMicrotask(() => {
      this.emit("close");
      callback(null);
    });
  }

  write(bytes: Buffer, callback: (error?: Error | null) => void): boolean {
    this.writtenChunks.push(Buffer.from(bytes));
    queueMicrotask(() => callback(null));
    return true;
  }

  drain(callback: (error?: Error | null) => void): void {
    queueMicrotask(() => callback(null));
  }

  emitIncoming(text: string): void {
    this.emit("data", Buffer.from(text, "utf8"));
  }

  simulateUnexpectedDisconnect(): void {
    this.isOpen = false;
    this.emit("close");
  }
}

function createFakeSerialServiceHarness(portPath = "/dev/cu.usbmodem101") {
  const handles: FakeSerialPortHandle[] = [];
  const nextInitialData: string[] = [];
  const service = new PolicySerialSessionService({
    discoveryLoad: async () => ({
      list: async () => [
        {
          path: portPath,
          vendorId: "303A",
          productId: "1001",
          serialNumber: "SER101",
        },
      ],
    }),
    resolveEndpoint: (targetPort) =>
      resolveSerialEndpoint(targetPort, {
        platform: "darwin",
        realpath: (p) => p,
        stat: () => ({ characterDevice: true, deviceNumber: 42n }),
      }),
    transport: async (options, onData) => {
      const handle = new FakeSerialPortHandle(nextInitialData.shift());
      handles.push(handle);
      return new DirectSerialTransport(handle, options, onData);
    },
  });
  const agySerial = new AgySerialService({
    service,
    spoolIntervalMs: 25,
  });
  return {
    service,
    agySerial,
    handles,
    latestHandle: () => handles[handles.length - 1],
    queueOpenData: (text: string) => {
      nextInitialData.push(text);
    },
  };
}

describe("PR-03 unified serial service, serial/diagnostics/telemetry tools, and advanced gate", () => {
  let tempRoot: string;
  let pluginDataDir: string;
  let projectDir: string;
  let harness: ReturnType<typeof createFakeSerialServiceHarness>;
  let ctx: AgyServerContext;
  let client: Client;

  beforeEach(async () => {
    disablePolicyBypassMode();
    vi.clearAllMocks();

    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "pio-agy-pr03-wo2-"));
    pluginDataDir = path.join(tempRoot, "plugin-data");
    projectDir = fs.mkdtempSync(path.join(tempRoot, "firmware-"));
    vi.stubEnv("PIO_MCP_DATA_DIR", path.join(tempRoot, "data"));

    hoistedMocks.listDevices.mockResolvedValue([
      {
        port: "/dev/cu.usbmodem101",
        description: "ESP32-S3",
        hwid: "USB VID:PID=303A:1001 SER=SER101",
        detectedBoard: "esp32-s3-devkitc-1",
      },
    ]);
    hoistedMocks.getSpoolerStates.mockReturnValue({});
    hoistedMocks.getWorkspaces.mockResolvedValue([projectDir]);

    harness = createFakeSerialServiceHarness();
    ctx = createAgyServer({
      pluginDataDir,
      serialService: harness.agySerial,
      deviceLister: hoistedMocks.listDevices,
    });
    const [clientTransport, serverTransport] =
      InMemoryTransport.createLinkedPair();
    client = new Client({ name: "pr03-wo2-test", version: "1.0.0" });
    await ctx.server.connect(serverTransport);
    await client.connect(clientTransport);
  });

  afterEach(async () => {
    try {
      await client?.close();
    } catch {
      // Ignore already-closed transport.
    }
    try {
      await ctx?.dispose();
    } catch {
      // Ignore cleanup errors.
    }
    disablePolicyBypassMode();
    vi.unstubAllEnvs();
    fs.rmSync(tempRoot, { recursive: true, force: true });
  });

  it("wraps all PolicySerialSessionService calls in service.run({ caller: { actor: 'agent' } }), tees redacted spool logs, and cleans up on dispose()", async () => {
    const runSpy = vi.spyOn(harness.service, "run");

    const started = await harness.agySerial.startSession({
      projectDir,
      path: "/dev/cu.usbmodem101",
      baudRate: 115200,
    });
    expect(started.state).toBe("open");
    expect(started.spoolLogPath).toBe(
      path.join(
        fs.realpathSync(projectDir),
        ".pio-mcp-workspace",
        "logs",
        "serial",
        `${started.sessionId}.log`,
      ),
    );
    expect(fs.existsSync(started.spoolLogPath!)).toBe(true);

    const handle = harness.latestHandle()!;
    handle.emitIncoming(
      "BOOT OK\nOPENAI_API_KEY=sk-live-secret-123\nREADY\nTRAILING_PARTIAL",
    );

    // Wait briefly for the periodic tee timer to flush lines while open.
    await new Promise((resolve) => setTimeout(resolve, 60));

    const logDiskText = fs.readFileSync(started.spoolLogPath!, "utf8");
    expect(logDiskText).toContain("BOOT OK");
    expect(logDiskText).toContain("[REDACTED_SECRET]");
    expect(logDiskText).toContain("READY");
    expect(logDiskText).not.toContain("sk-live-secret-123");

    // Verify EventTracker received the redacted serial_log delta under sessionId.
    const trackerSlice = ctx.tracker.getLogLines(started.sessionId);
    expect(trackerSlice.lines).toEqual([
      "BOOT OK",
      "[REDACTED_SECRET]",
      "READY",
    ]);

    // Caller read cursor starts at 0 independently of teeCursor.
    const callerRead = await harness.agySerial.readSession(started.sessionId, {
      cursor: 0,
      maxLines: 2,
      timeoutMs: 0,
    });
    expect(callerRead.lines).toEqual(["BOOT OK", "[REDACTED_SECRET]"]);
    expect(callerRead.cursor).toBe(2);

    // dispose() stops all active sessions, flushes trailing partial line, and keeps owner active for future use.
    await ctx.dispose();
    const afterDisposeDisk = fs.readFileSync(started.spoolLogPath!, "utf8");
    expect(afterDisposeDisk).toContain("TRAILING_PARTIAL");
    expect(handle.isOpen).toBe(false);

    // Verify every run call passed { caller: { actor: "agent" } }.
    expect(runSpy).toHaveBeenCalled();
    for (const [contextArg] of runSpy.mock.calls) {
      expect(contextArg).toEqual({ caller: { actor: "agent" } });
    }

    // Subsequent session with the same singleton owner succeeds (stopAll, NOT disconnectOwner).
    const second = await harness.agySerial.startSession({
      projectDir,
      path: "/dev/cu.usbmodem101",
      baudRate: 115200,
    });
    expect(second.state).toBe("open");
    await harness.agySerial.stopAllSessions();
  });

  it("rejects symlink escape for serial spool log directory without leaking sessions and stops on post-start spool failure", async () => {
    const startWithDiscoverySpy = vi.spyOn(
      harness.service,
      "startWithDiscovery",
    );
    const outsideDir = path.join(tempRoot, "outside");
    fs.mkdirSync(outsideDir, { recursive: true });
    const symlinkProject = path.join(tempRoot, "symlink-proj");
    fs.mkdirSync(path.join(symlinkProject, ".pio-mcp-workspace", "logs"), {
      recursive: true,
    });
    fs.symlinkSync(
      outsideDir,
      path.join(symlinkProject, ".pio-mcp-workspace", "logs", "serial"),
    );

    await expect(
      harness.agySerial.startSession({
        projectDir: symlinkProject,
        path: "/dev/cu.usbmodem101",
        baudRate: 115200,
      }),
    ).rejects.toMatchObject({ code: "INVALID_LOG_PATH" });

    expect(startWithDiscoverySpy).not.toHaveBeenCalled();
    expect(await harness.agySerial.listSessions()).toEqual([]);

    // Also verify post-start failure cleans up the opened session and port lease.
    const stopSpy = vi.spyOn(harness.service.sessions, "stop");
    vi.spyOn(harness.agySerial, "syncSpoolLog").mockRejectedValueOnce(
      new Error("spool sync failed"),
    );
    await expect(
      harness.agySerial.startSession({
        projectDir,
        path: "/dev/cu.usbmodem101",
        baudRate: 115200,
      }),
    ).rejects.toThrow("spool sync failed");

    expect(stopSpy).toHaveBeenCalledTimes(1);
    expect(harness.latestHandle()?.isOpen).toBe(false);
    const remaining = await harness.agySerial.listSessions();
    expect(remaining.filter((session) => session.state === "open")).toEqual(
      [],
    );
  });

  it("exercises pio_serial_monitor ({}, start, read, capture, health, stop) and pio_serial_write with secret redaction", async () => {
    ctx.prefsStore.save({
      activeWorkspace: projectDir,
      serialFilters: { "/dev/cu.usbmodem101": "ERROR|READY" },
    });

    // 1. Default {} -> status action with aux_pane UI metadata IS recorded and bumps revision.
    const revBeforeEmptyStatus = ctx.tracker.getRevision();
    const globalHistoryBeforeEmptyStatus = getCommandHistory();
    const statusRes = await client.callTool({
      name: "pio_serial_monitor",
      arguments: {},
    });
    expect(statusRes.isError).toBeUndefined();
    expect(statusRes.structuredContent).toMatchObject({
      widget: "serial",
      action: "status",
      projectDir,
      activeSession: null,
      prefs: {
        serialFilters: { "/dev/cu.usbmodem101": "ERROR|READY" },
      },
    });
    await new Promise((resolve) => setTimeout(resolve, 15));
    expect(ctx.tracker.getRevision()).toBeGreaterThan(revBeforeEmptyStatus);
    const globalHistoryAfterEmptyStatus = getCommandHistory();
    expect(globalHistoryAfterEmptyStatus.length).toBeGreaterThan(
      globalHistoryBeforeEmptyStatus.length,
    );
    expect(
      globalHistoryAfterEmptyStatus[globalHistoryAfterEmptyStatus.length - 1]
        ?.mcpToolName,
    ).toBe("pio_serial_monitor");
    expect(
      globalHistoryAfterEmptyStatus[globalHistoryAfterEmptyStatus.length - 1]
        ?.tasks,
    ).toEqual([]);

    // 2. Start session -> records command history and bumps revision.
    const revBeforeStart = ctx.tracker.getRevision();
    const historyBeforeStart = getCommandHistory(projectDir);
    const startRes = await client.callTool({
      name: "pio_serial_monitor",
      arguments: { action: "start", projectDir, baudRate: 115200 },
    });
    expect(startRes.isError).toBeUndefined();
    const startSc = startRes.structuredContent as {
      widget: string;
      action: string;
      sessionId: string;
      spoolLogPath: string;
      port: string;
      autoReconnect: boolean;
      reconnectCount: number;
    };
    expect(startSc.widget).toBe("serial");
    expect(startSc.action).toBe("start");
    expect(startSc.port).toBe("/dev/cu.usbmodem101");
    expect(startSc.autoReconnect).toBe(true);
    expect(startSc.reconnectCount).toBe(0);
    expect(fs.existsSync(startSc.spoolLogPath)).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 15));
    expect(ctx.tracker.getRevision()).toBeGreaterThan(revBeforeStart);
    const historyAfterStart = getCommandHistory(projectDir);
    expect(historyAfterStart.length).toBeGreaterThan(
      historyBeforeStart.length,
    );
    const startHistoryEntry = historyAfterStart[historyAfterStart.length - 1];
    expect(startHistoryEntry?.mcpToolName).toBe("pio_serial_monitor");
    expect(startHistoryEntry?.tasks).toEqual([
      expect.objectContaining({
        taskId: `${startHistoryEntry?.id}:monitor`,
        type: "monitor",
        status: "success",
        port: "/dev/cu.usbmodem101",
        logPaths: [startSc.spoolLogPath],
      }),
    ]);

    // 2b. Status while session is active -> activeSession is cloned (not "[Circular]") and records command history + revision.
    const revBeforeActiveStatus = ctx.tracker.getRevision();
    const historyBeforeActiveStatus = getCommandHistory(projectDir);
    const activeStatusRes = await client.callTool({
      name: "pio_serial_monitor",
      arguments: { action: "status", projectDir },
    });
    expect(activeStatusRes.isError).toBeUndefined();
    const activeStatusSc = activeStatusRes.structuredContent as {
      sessions: Array<Record<string, unknown>>;
      activeSession: unknown;
      sessionId: string | null;
    };
    expect(activeStatusSc.sessions).toHaveLength(1);
    expect(activeStatusSc.activeSession).not.toBe("[Circular]");
    expect(typeof activeStatusSc.activeSession).toBe("object");
    expect(activeStatusSc.activeSession).not.toBeNull();
    expect(activeStatusSc.activeSession).toEqual(activeStatusSc.sessions[0]);
    expect(
      (activeStatusSc.activeSession as { sessionId: string }).sessionId,
    ).toBe(startSc.sessionId);
    expect(activeStatusSc.sessionId).toBe(startSc.sessionId);
    await new Promise((resolve) => setTimeout(resolve, 15));
    expect(ctx.tracker.getRevision()).toBeGreaterThan(revBeforeActiveStatus);
    const historyAfterActiveStatus = getCommandHistory(projectDir);
    expect(historyAfterActiveStatus.length).toBeGreaterThan(
      historyBeforeActiveStatus.length,
    );
    expect(
      historyAfterActiveStatus[historyAfterActiveStatus.length - 1]?.tasks,
    ).toEqual([]);

    // Emit device boot output and flush spool tee before verifying read.
    const handle = harness.latestHandle()!;
    handle.emitIncoming("ESP-ROM:esp32s3\nWIFI_READY\n");
    await harness.agySerial.syncSpoolLog(startSc.sessionId);

    // 3. Incremental read -> records command_history.json and bumps revision.
    const revBeforeRead = ctx.tracker.getRevision();
    const globalHistoryBeforeRead = getCommandHistory();
    const readRes = await client.callTool({
      name: "pio_serial_monitor",
      arguments: {
        action: "read",
        sessionId: startSc.sessionId,
        cursor: 0,
        maxLines: 100,
      },
    });
    expect(readRes.isError).toBeUndefined();
    expect(readRes.structuredContent).toMatchObject({
      widget: "serial",
      action: "read",
      sessionId: startSc.sessionId,
      lines: ["ESP-ROM:esp32s3", "WIFI_READY"],
      nextCursor: 2,
      droppedLines: 0,
      truncated: false,
      state: "open",
      autoReconnect: true,
      reconnectCount: 0,
      spoolLogPath: startSc.spoolLogPath,
    });
    await new Promise((resolve) => setTimeout(resolve, 15));
    expect(ctx.tracker.getRevision()).toBeGreaterThan(revBeforeRead);
    const globalHistoryAfterRead = getCommandHistory();
    expect(globalHistoryAfterRead.length).toBeGreaterThan(
      globalHistoryBeforeRead.length,
    );
    const readHistoryEntry =
      globalHistoryAfterRead[globalHistoryAfterRead.length - 1];
    expect(readHistoryEntry?.mcpToolName).toBe("pio_serial_monitor");
    expect(readHistoryEntry?.tasks).toEqual([
      expect.objectContaining({
        taskId: `${readHistoryEntry?.id}:monitor`,
        type: "monitor",
        status: "success",
        port: "/dev/cu.usbmodem101",
        logPaths: [startSc.spoolLogPath],
      }),
    ]);

    // 3b. pio_app_read_log_tail can read the serial spool log via taskId and logPath.
    const startTaskId = `${startHistoryEntry?.id}:monitor`;
    const tailByTaskRes = await client.callTool({
      name: "pio_app_read_log_tail",
      arguments: { projectDir, taskId: startTaskId },
    });
    expect(tailByTaskRes.isError).toBeUndefined();
    expect(tailByTaskRes.structuredContent).toMatchObject({
      logPath: startSc.spoolLogPath,
      text: expect.stringContaining("WIFI_READY"),
    });
    const tailByPathRes = await client.callTool({
      name: "pio_app_read_log_tail",
      arguments: { projectDir, logPath: startSc.spoolLogPath },
    });
    expect(tailByPathRes.isError).toBeUndefined();
    expect(tailByPathRes.structuredContent).toMatchObject({
      logPath: startSc.spoolLogPath,
      text: expect.stringContaining("ESP-ROM:esp32s3"),
    });

    // 4. Write over UART with embedded secret -> redacts in command_history.json and bumps revision.
    const revBeforeWrite = ctx.tracker.getRevision();
    const historyBeforeWrite = getCommandHistory(projectDir);
    const writeRes = await client.callTool({
      name: "pio_serial_write",
      arguments: {
        sessionId: startSc.sessionId,
        data: "set_token GITHUB_TOKEN=ghp_supersecret999",
      },
    });
    expect(writeRes.isError).toBeUndefined();
    expect(writeRes.structuredContent).toMatchObject({
      sessionId: startSc.sessionId,
      drained: true,
      appendNewline: true,
    });
    expect(
      Buffer.concat(handle.writtenChunks).toString("utf8"),
    ).toBe("set_token GITHUB_TOKEN=ghp_supersecret999\n");

    const history = getCommandHistory(projectDir);
    expect(history.length).toBeGreaterThan(historyBeforeWrite.length);
    await new Promise((resolve) => setTimeout(resolve, 15));
    expect(ctx.tracker.getRevision()).toBeGreaterThan(revBeforeWrite);
    const writeHistory = history.find(
      (item) => item.mcpToolName === "pio_serial_write",
    );
    expect(writeHistory?.mcpRequest).toMatchObject({
      sessionId: startSc.sessionId,
      appendNewline: true,
      preview: "set_token [REDACTED_SECRET]",
    });
    expect(JSON.stringify(writeHistory)).not.toContain("ghp_supersecret999");

    // 5. Health with sessionId -> uses evaluateMonitorHealth directly.
    const sessionHealthRes = await client.callTool({
      name: "pio_serial_monitor",
      arguments: {
        action: "health",
        sessionId: startSc.sessionId,
        expect: ["WIFI_READY"],
        failOn: ["Guru Meditation"],
      },
    });
    expect(sessionHealthRes.isError).toBeUndefined();
    expect(sessionHealthRes.structuredContent).toMatchObject({
      widget: "serial",
      action: "health",
      success: true,
      reconnectCount: 0,
      health: {
        status: "healthy",
        matchedExpectations: ["WIFI_READY"],
      },
    });
    const globalHistoryAfterHealth = getCommandHistory();
    const healthHistoryEntry =
      globalHistoryAfterHealth[globalHistoryAfterHealth.length - 1];
    expect(healthHistoryEntry?.mcpToolName).toBe("pio_serial_monitor");
    expect(healthHistoryEntry?.tasks).toEqual([
      expect.objectContaining({
        taskId: `${healthHistoryEntry?.id}:monitor`,
        type: "monitor",
        status: "success",
        port: "/dev/cu.usbmodem101",
        logPaths: [startSc.spoolLogPath],
      }),
    ]);

    // 6. Stop session -> records command history and bumps revision.
    const revBeforeStop = ctx.tracker.getRevision();
    const globalHistoryBeforeStop = getCommandHistory();
    const stopRes = await client.callTool({
      name: "pio_serial_monitor",
      arguments: { action: "stop", sessionId: startSc.sessionId },
    });
    expect(stopRes.isError).toBeUndefined();
    expect(stopRes.structuredContent).toMatchObject({
      widget: "serial",
      action: "stop",
      sessionId: startSc.sessionId,
      state: "stopped",
      cleanupPending: false,
    });
    await new Promise((resolve) => setTimeout(resolve, 15));
    expect(ctx.tracker.getRevision()).toBeGreaterThan(revBeforeStop);
    const globalHistoryAfterStop = getCommandHistory();
    expect(globalHistoryAfterStop.length).toBeGreaterThan(
      globalHistoryBeforeStop.length,
    );
    const stopHistoryEntry =
      globalHistoryAfterStop[globalHistoryAfterStop.length - 1];
    expect(stopHistoryEntry?.mcpToolName).toBe("pio_serial_monitor");
    expect(stopHistoryEntry?.tasks).toEqual([
      expect.objectContaining({
        taskId: `${stopHistoryEntry?.id}:monitor`,
        type: "monitor",
        status: "success",
        port: "/dev/cu.usbmodem101",
        logPaths: [startSc.spoolLogPath],
      }),
    ]);

    // 7. One-shot capture after session closed.
    harness.queueOpenData("BOOT_LINE_1\nREADY_MARKER\n");
    const captureRes = await client.callTool({
      name: "pio_serial_monitor",
      arguments: {
        action: "capture",
        projectDir,
        port: "/dev/cu.usbmodem101",
        durationSeconds: 2,
        expect: ["READY_MARKER"],
      },
    });
    expect(captureRes.isError).toBeUndefined();
    const capSc = captureRes.structuredContent as {
      widget: string;
      action: string;
      lines: string[];
      matched: boolean;
      spoolLogPath: string;
    };
    expect(capSc.widget).toBe("serial");
    expect(capSc.action).toBe("capture");
    expect(capSc.matched).toBe(true);
    expect(capSc.lines).toContain("READY_MARKER");
    expect(fs.existsSync(capSc.spoolLogPath)).toBe(true);
    const historyAfterCapture = getCommandHistory(projectDir);
    const captureHistoryEntry =
      historyAfterCapture[historyAfterCapture.length - 1];
    expect(captureHistoryEntry?.mcpToolName).toBe("pio_serial_monitor");
    expect(captureHistoryEntry?.tasks).toEqual([
      expect.objectContaining({
        taskId: `${captureHistoryEntry?.id}:monitor`,
        type: "monitor",
        status: "success",
        port: "/dev/cu.usbmodem101",
        logPaths: [capSc.spoolLogPath],
      }),
    ]);
    const captureTailRes = await client.callTool({
      name: "pio_app_read_log_tail",
      arguments: {
        projectDir,
        taskId: `${captureHistoryEntry?.id}:monitor`,
      },
    });
    expect(captureTailRes.isError).toBeUndefined();
    expect(captureTailRes.structuredContent).toMatchObject({
      logPath: capSc.spoolLogPath,
      text: expect.stringContaining("READY_MARKER"),
    });

    // 8. Health without sessionId -> delegates to agentMonitorHealth.
    hoistedMocks.agentMonitorHealth.mockResolvedValue({
      success: true,
      target: {
        success: true,
        status: "resolved",
        confidence: "exact",
        projectDir,
        port: "/dev/cu.usbmodem101",
        candidates: [],
        summary: "Resolved",
        nextSteps: [],
      },
      health: {
        status: "healthy",
        changed: true,
        recovered: false,
        digest: "abc",
        matchedExpectations: ["READY"],
        unmatchedExpectations: [],
        matchedRejectedPatterns: [],
        evidence: "READY",
        consecutiveFailures: 0,
        recommendedAction: "No action required.",
        observedAt: new Date().toISOString(),
      },
      targetChanged: false,
      shouldNotify: true,
    });
    const offlineHealthRes = await client.callTool({
      name: "pio_serial_monitor",
      arguments: {
        action: "health",
        projectDir,
        expect: ["READY"],
      },
    });
    expect(offlineHealthRes.isError).toBeUndefined();
    expect(hoistedMocks.agentMonitorHealth).toHaveBeenCalledWith(
      expect.objectContaining({
        projectDir,
        expectedMarkers: ["READY"],
      }),
    );
  });

  it("handles pio_partition_table (offline), pio_partition_compare (live), and pio_pin_audit (with ESP32 profile fallback)", async () => {
    hoistedMocks.executePartitionTable.mockResolvedValue({
      ok: true,
      summary: "4 partition(s) inspected from offline artifacts.",
      partitions: [{ name: "nvs", type: "data", size: 20480 }],
      issues: [],
      error_count: 0,
      warning_count: 0,
    });

    // 1. Offline partition table strictly sets readDevice: false.
    const tableRes = await client.callTool({
      name: "pio_partition_table",
      arguments: { projectDir, environment: "esp32s3", format: "csv" },
    });
    expect(tableRes.isError).toBeUndefined();
    expect(hoistedMocks.executePartitionTable).toHaveBeenCalledWith(
      {
        projectDir,
        environment: "esp32s3",
        format: "csv",
        readDevice: false,
      },
      { actor: "agent" },
    );
    expect(tableRes.structuredContent).toMatchObject({
      widget: "partition",
      mode: "offline",
      ok: true,
    });

    // 2. Partition compare resolves missing port and throws PORT_REQUIRED when unresolved.
    hoistedMocks.resolveTarget.mockResolvedValueOnce({
      success: false,
      status: "unavailable",
      confidence: "none",
      projectDir,
      candidates: [],
      summary: "No devices",
      nextSteps: [],
    });
    const missingPortCompare = await client.callTool({
      name: "pio_partition_compare",
      arguments: { projectDir, environment: "esp32s3" },
    });
    expect(missingPortCompare.isError).toBe(true);
    expect(missingPortCompare.structuredContent).toMatchObject({
      code: "PORT_REQUIRED",
    });

    hoistedMocks.resolveTarget.mockResolvedValueOnce({
      success: true,
      status: "resolved",
      confidence: "exact",
      projectDir,
      environment: "esp32s3",
      port: "/dev/cu.usbmodem101",
      candidates: [],
      summary: "Resolved",
      nextSteps: [],
    });
    const compareRes = await client.callTool({
      name: "pio_partition_compare",
      arguments: { projectDir, environment: "esp32s3" },
    });
    expect(compareRes.isError).toBeUndefined();
    expect(hoistedMocks.executePartitionTable).toHaveBeenLastCalledWith(
      {
        projectDir,
        environment: "esp32s3",
        readDevice: true,
        port: "/dev/cu.usbmodem101",
      },
      { actor: "agent" },
    );
    expect(compareRes.structuredContent).toMatchObject({
      widget: "partition",
      mode: "compare",
      port: "/dev/cu.usbmodem101",
    });

    // 3. Pin audit resolves boardId from project_envs and falls back to esp32BoardProfile when offline.
    hoistedMocks.executeProjectInspection.mockResolvedValue({
      ok: true,
      envs: [
        {
          name: "esp32s3",
          board: "esp32-s3-devkitc-1",
          platform: "espressif32",
        },
      ],
      defaultEnvironments: ["esp32s3"],
    });
    hoistedMocks.agentSafePinAudit.mockResolvedValue([
      {
        pin: 0,
        severity: "high",
        reason: "GPIO0 is an ESP32 strapping/boot pin.",
        recommendation: "Move to GPIO25.",
        saferAlternatives: [25, 26, 27],
      },
    ]);
    hoistedMocks.agentGenerateBoardReport.mockRejectedValue(
      new Error("Offline board lookup failed"),
    );

    const auditRes = await client.callTool({
      name: "pio_pin_audit",
      arguments: { projectDir, environment: "esp32s3" },
    });
    expect(auditRes.isError).toBeUndefined();
    expect(hoistedMocks.agentSafePinAudit).toHaveBeenCalledWith(
      projectDir,
      "esp32-s3-devkitc-1",
    );
    expect(auditRes.structuredContent).toMatchObject({
      widget: "pin-audit",
      projectDir,
      environment: "esp32s3",
      boardId: "esp32-s3-devkitc-1",
      findingCount: 1,
      boardReport: null,
      esp32Profile: esp32BoardProfile,
    });

    // Live board report succeeds when online -> esp32Profile fallback omitted.
    hoistedMocks.agentGenerateBoardReport.mockResolvedValueOnce({
      boardId: "esp32-s3-devkitc-1",
      platform: "espressif32",
      frameworks: ["arduino"],
      mcu: "ESP32S3",
      flashBytes: 8388608,
      ramBytes: 327680,
      dangerousPins: [0],
      inputOnlyPins: [],
      flashSpiPins: [],
      recommendedMonitorBaudRate: 115200,
      generatedAt: new Date().toISOString(),
    });
    const onlineAuditRes = await client.callTool({
      name: "pio_pin_audit",
      arguments: { projectDir, boardId: "esp32-s3-devkitc-1" },
    });
    expect(onlineAuditRes.isError).toBeUndefined();
    const onlineSc = onlineAuditRes.structuredContent as Record<string, unknown>;
    expect(onlineSc.boardReport).toMatchObject({
      boardId: "esp32-s3-devkitc-1",
    });
    expect(onlineSc.esp32Profile).toBeUndefined();
  });

  it("handles pio_telemetry_profile across memory (lines/session/once) and power (serial + strictly passive PPK2 ampere mode)", async () => {
    // 1. Offline memory lines.
    const memLinesRes = await client.callTool({
      name: "pio_telemetry_profile",
      arguments: {
        mode: "memory",
        projectDir,
        lines: [
          "free_heap=120000 bytes",
          "largest_free_block=80000 bytes",
          "free_heap=118000 bytes",
        ],
      },
    });
    expect(memLinesRes.isError).toBeUndefined();
    expect(memLinesRes.structuredContent).toMatchObject({
      widget: "telemetry",
      mode: "memory",
      source: "lines",
      recognized: true,
    });

    // 1b. Offline memory lines with custom regex pattern.
    const memPatternRes = await client.callTool({
      name: "pio_telemetry_profile",
      arguments: {
        mode: "memory",
        projectDir,
        pattern: "(?P<name>custom_pool)=(?P<value>\\d+)\\s*(?P<unit>bytes)",
        lines: ["custom_pool=4096 bytes"],
      },
    });
    expect(memPatternRes.isError).toBeUndefined();
    expect(memPatternRes.structuredContent).toMatchObject({
      widget: "telemetry",
      mode: "memory",
      source: "lines",
      recognized: true,
    });

    // 2. Active session memory capture (inside service.run).
    const started = await harness.agySerial.startSession({
      projectDir,
      path: "/dev/cu.usbmodem101",
      baudRate: 115200,
    });
    harness.latestHandle()!.emitIncoming("free_heap=95000 bytes\n");
    const memSessRes = await client.callTool({
      name: "pio_telemetry_profile",
      arguments: {
        mode: "memory",
        projectDir,
        sessionId: started.sessionId,
        seconds: 0.05,
      },
    });
    expect(memSessRes.isError).toBeUndefined();
    expect(memSessRes.structuredContent).toMatchObject({
      widget: "telemetry",
      mode: "memory",
      source: "session",
      sessionId: started.sessionId,
      recognized: true,
    });

    // 2b. Active session serial power capture (inside service.run).
    harness.latestHandle()!.emitIncoming("18.5 mA 3.30 V\n");
    const powerSessRes = await client.callTool({
      name: "pio_telemetry_profile",
      arguments: {
        mode: "power",
        source: "serial",
        projectDir,
        sessionId: started.sessionId,
        seconds: 0.05,
      },
    });
    expect(powerSessRes.isError).toBeUndefined();
    expect(powerSessRes.structuredContent).toMatchObject({
      widget: "telemetry",
      mode: "power",
      source: "session",
      ok: true,
    });
    await harness.agySerial.stopSession(started.sessionId);

    // 2c. One-shot serial memory & power capture (inside service.run).
    harness.queueOpenData("free_heap=88000 bytes\n");
    const memOnceRes = await client.callTool({
      name: "pio_telemetry_profile",
      arguments: {
        mode: "memory",
        projectDir,
        port: "/dev/cu.usbmodem101",
        seconds: 0.12,
      },
    });
    expect(memOnceRes.isError).toBeUndefined();
    expect(memOnceRes.structuredContent).toMatchObject({
      widget: "telemetry",
      mode: "memory",
      source: "serial",
      port: "/dev/cu.usbmodem101",
      recognized: true,
    });

    harness.queueOpenData("22.0 mA 3.30 V\n");
    const powerOnceRes = await client.callTool({
      name: "pio_telemetry_profile",
      arguments: {
        mode: "power",
        source: "serial",
        projectDir,
        port: "/dev/cu.usbmodem101",
        seconds: 0.12,
      },
    });
    expect(powerOnceRes.isError).toBeUndefined();
    expect(powerOnceRes.structuredContent).toMatchObject({
      widget: "telemetry",
      mode: "power",
      source: "serial",
      port: "/dev/cu.usbmodem101",
      ok: true,
    });

    // 3. Offline serial power lines.
    const powerLinesRes = await client.callTool({
      name: "pio_telemetry_profile",
      arguments: {
        mode: "power",
        source: "serial",
        projectDir,
        voltageMv: 3300,
        lines: ["45.2 mA 3.30 V", "12.8 mA 3.30 V", "0.4 mA 3.30 V"],
      },
    });
    expect(powerLinesRes.isError).toBeUndefined();
    expect(powerLinesRes.structuredContent).toMatchObject({
      widget: "telemetry",
      mode: "power",
      source: "lines",
      ok: true,
      analysis: {
        sample_count: 3,
        provenance: "unspecified_serial",
      },
    });

    // 4. PPK2 power mode strictly enforces mode: "ampere" ONLY (zero power_source actuation).
    hoistedMocks.resolvePpk2Environment.mockResolvedValue({
      environmentRoot: "/opt/ppk2-venv",
      pythonExecutable: "/opt/ppk2-venv/bin/python",
    });
    const fakeRecords = [
      { path: "/dev/cu.ppk2", vendorId: "1915", productId: "c00a" },
      { path: "/dev/cu.usbmodem101", vendorId: "303A", productId: "1001" },
    ];
    hoistedMocks.withPowerSerialDiscovery.mockImplementation(
      async (_input, _caller, fn) => fn(async () => fakeRecords),
    );
    hoistedMocks.selectPpk2Port.mockReturnValue("/dev/cu.ppk2");
    hoistedMocks.bindPowerSerialDevice.mockImplementation((port: string) => ({
      port,
      identityBasis: "usb-serial",
      custody: {
        resources: [{ kind: "serial", identity: `usb:${port}` }],
        revalidate: async () => {},
      },
    }));
    hoistedMocks.ppk2Collect.mockResolvedValue({
      started: true,
      ended: true,
      failed: false,
      terminal: true,
      unavailable: null,
      cleanupReported: true,
      finished: {
        event: "finished",
        outcome: "complete",
        sampleCount: 1000,
        partialWindowSamples: 0,
        emittedWindows: 1,
        unreportedWindows: 0,
        durationSeconds: 0.01,
        partialRawBytes: 0,
        deviceTouched: true,
        outputOffWritten: true,
        outputOffPhysicallyVerified: false,
        powerMayBeOn: false,
        measurementStopped: true,
        serialClosed: true,
      },
      currentMa: [24.5],
    });
    hoistedMocks.ppk2Cleanup.mockResolvedValue(undefined);
    hoistedMocks.projectPpk2PowerReport.mockReturnValue({
      ok: true,
      source: "ppk2",
      mode: "ampere",
      port: "/dev/cu.ppk2",
      seconds: 5,
      sample_count: 1,
      average_ma: 24.5,
      summary: "1 complete PPK2 current windows collected.",
    });

    const ppk2Res = await client.callTool({
      name: "pio_telemetry_profile",
      arguments: {
        mode: "power",
        source: "ppk2",
        projectDir,
        port: "/dev/cu.usbmodem101",
        seconds: 5,
      },
    });
    expect(ppk2Res.isError).toBeUndefined();
    expect(hoistedMocks.ppk2CtorSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        projectDir,
        pythonExecutable: "/opt/ppk2-venv/bin/python",
        request: expect.objectContaining({
          port: "/dev/cu.ppk2",
          mode: "ampere",
        }),
      }),
      { actor: "agent" },
    );
    expect(hoistedMocks.ppk2Cleanup).toHaveBeenCalledTimes(1);
    expect(ppk2Res.structuredContent).toMatchObject({
      widget: "telemetry",
      mode: "power",
      source: "ppk2",
      ppk2Mode: "ampere",
      ok: true,
    });
  });

  it("gates pio_debug and pio_run_target behind PIO_AGY_ENABLE_ADVANCED_TOOLS === 'true' and shuts down debug sessions on dispose()", async () => {
    const defaultTools = await client.listTools();
    expect(defaultTools.tools).toHaveLength(29);
    expect(
      defaultTools.tools.some(
        (tool) => tool.name === "pio_debug" || tool.name === "pio_run_target",
      ),
    ).toBe(false);

    // Enable optional advanced tools gate on a fresh server instance.
    vi.stubEnv("PIO_AGY_ENABLE_ADVANCED_TOOLS", "true");
    hoistedMocks.debugSessionsList.mockReturnValue([
      {
        session_id: "dbg-1",
        project_dir: projectDir,
        env: "esp32s3",
        debug_tool: "esp-builtin",
        uptime_s: 1.2,
        closed: false,
      },
    ]);
    hoistedMocks.debugPrepare.mockResolvedValue({
      projectDir,
      environment: "esp32s3",
      configuration: { debugTool: "esp-builtin", server: {} },
    });
    hoistedMocks.debugForget.mockResolvedValue(undefined);
    hoistedMocks.withDebugProbeDiscovery.mockImplementation(
      async (_dir, _approval, _caller, fn) =>
        fn(async () => ({ devices: [{ port: "/dev/cu.usbmodem101" }] })),
    );
    hoistedMocks.startLocalPreparedDebugger.mockResolvedValue("dbg-1");
    hoistedMocks.debugSessionsCommand.mockResolvedValue({
      result: { class: "done", fields: [] },
      timedOut: false,
      closed: false,
    });
    hoistedMocks.debugSessionsResetRunAndStop.mockResolvedValue(undefined);
    hoistedMocks.debugSessionsClose.mockResolvedValue({
      cleanupPending: false,
      failed: 0,
    });
    hoistedMocks.buildTarget.mockResolvedValue({
      success: true,
      environment: "esp32s3",
      output: "Target size completed",
    });

    const advCtx = createAgyServer({
      pluginDataDir: path.join(tempRoot, "adv-plugin-data"),
      serialService: harness.agySerial,
      deviceLister: hoistedMocks.listDevices,
    });
    const [advClientTransport, advServerTransport] =
      InMemoryTransport.createLinkedPair();
    const advClient = new Client({ name: "pr03-adv-test", version: "1.0.0" });
    await advCtx.server.connect(advServerTransport);
    await advClient.connect(advClientTransport);

    try {
      const advTools = await advClient.listTools();
      expect(advTools.tools).toHaveLength(defaultTools.tools.length + 2);
      const runTargetMeta = advTools.tools.find(
        (tool) => tool.name === "pio_run_target",
      );
      const debugMeta = advTools.tools.find(
        (tool) => tool.name === "pio_debug",
      );
      expect(runTargetMeta).toBeDefined();
      expect(debugMeta).toBeDefined();
      expect(runTargetMeta?.annotations).toMatchObject({
        destructiveHint: true,
      });
      expect(debugMeta?.annotations).toMatchObject({
        destructiveHint: true,
      });

      const targetRes = await advClient.callTool({
        name: "pio_run_target",
        arguments: {
          projectDir,
          target: "size",
          environment: "esp32s3",
        },
      });
      expect(targetRes.isError).toBeUndefined();
      expect(hoistedMocks.buildTarget).toHaveBeenCalledWith(
        projectDir,
        "size",
        "esp32s3",
        undefined,
        {},
      );
      expect(targetRes.structuredContent).toMatchObject({
        target: "size",
        effect: "build",
        success: true,
      });

      const debugListRes = await advClient.callTool({
        name: "pio_debug",
        arguments: { action: "list" },
      });
      expect(debugListRes.isError).toBeUndefined();
      expect(debugListRes.structuredContent).toMatchObject({
        action: "list",
        count: 1,
      });

      const debugStartRes = await advClient.callTool({
        name: "pio_debug",
        arguments: { action: "start", projectDir, environment: "esp32s3" },
      });
      expect(debugStartRes.isError).toBeUndefined();
      expect(debugStartRes.structuredContent).toMatchObject({
        action: "start",
        sessionId: "dbg-1",
      });

      const debugCmdRes = await advClient.callTool({
        name: "pio_debug",
        arguments: {
          action: "cmd",
          sessionId: "dbg-1",
          command: "-exec-continue",
        },
      });
      expect(debugCmdRes.isError).toBeUndefined();
      expect(hoistedMocks.debugSessionsCommand).toHaveBeenCalledWith(
        "dbg-1",
        "-exec-continue",
        { actor: "agent" },
        30_000,
      );

      const debugStopRes = await advClient.callTool({
        name: "pio_debug",
        arguments: { action: "stop", sessionId: "dbg-1" },
      });
      expect(debugStopRes.isError).toBeUndefined();
      expect(hoistedMocks.debugSessionsResetRunAndStop).toHaveBeenCalledWith(
        "dbg-1",
        { actor: "agent" },
        30_000,
      );

      await advClient.callTool({
        name: "pio_debug",
        arguments: { action: "stop", sessionId: "dbg-1", processOnly: true },
      });
      expect(hoistedMocks.debugSessionsStop).toHaveBeenCalledWith("dbg-1");
    } finally {
      await advClient.close();
      await advCtx.dispose();
    }

    expect(hoistedMocks.debugCacheClose).toHaveBeenCalledTimes(1);
    expect(hoistedMocks.debugSessionsClose).toHaveBeenCalledTimes(1);
  });

  it("exposes autoReconnect schema/response fields and treats 'reconnecting' sessions as active and non-fatal in health", async () => {
    expect(PioSerialMonitorInputSchema.autoReconnect.description).toContain(
      "Automatically reconnect",
    );

    // Build an isolated service where discovery goes empty after disconnect so the session stays in 'reconnecting'.
    let deviceAvailable = true;
    const handles: FakeSerialPortHandle[] = [];
    const customPolicyService = new PolicySerialSessionService({
      discoveryLoad: async () => ({
        list: async () =>
          deviceAvailable
            ? [
                {
                  path: "/dev/cu.usbmodem101",
                  vendorId: "303A",
                  productId: "1001",
                  serialNumber: "SER101",
                },
              ]
            : [],
      }),
      resolveEndpoint: (targetPort) =>
        resolveSerialEndpoint(targetPort, {
          platform: "darwin",
          realpath: (p) => p,
          stat: () => ({ characterDevice: true, deviceNumber: 42n }),
        }),
      transport: async (options, onData) => {
        const handle = new FakeSerialPortHandle();
        handles.push(handle);
        return new DirectSerialTransport(handle, options, onData);
      },
    });
    const customAgySerial = new AgySerialService({
      service: customPolicyService,
      spoolIntervalMs: 25,
      reconnectFastPollMs: 40,
      reconnectTimeoutMs: 5000,
    });

    const localCtx = createAgyServer({
      pluginDataDir: path.join(tempRoot, "plugin-data-reconn"),
      serialService: customAgySerial,
      deviceLister: hoistedMocks.listDevices,
    });
    const [cTrans, sTrans] = InMemoryTransport.createLinkedPair();
    const localClient = new Client({ name: "reconn-tool-test", version: "1.0.0" });
    await localCtx.server.connect(sTrans);
    await localClient.connect(cTrans);

    try {
      // 1. Start and stop an initial session (autoReconnect: false) so a historical stopped session exists.
      const firstStart = await localClient.callTool({
        name: "pio_serial_monitor",
        arguments: {
          action: "start",
          projectDir,
          baudRate: 115200,
          autoReconnect: false,
        },
      });
      expect(firstStart.structuredContent).toMatchObject({
        autoReconnect: false,
        reconnectCount: 0,
      });
      const firstId = (firstStart.structuredContent as { sessionId: string })
        .sessionId;
      await localClient.callTool({
        name: "pio_serial_monitor",
        arguments: { action: "stop", sessionId: firstId },
      });

      // 2. Start a second session (default autoReconnect: true), emit healthy marker, then disconnect while device vanishes.
      const secondStart = await localClient.callTool({
        name: "pio_serial_monitor",
        arguments: { action: "start", projectDir, baudRate: 115200 },
      });
      const secondId = (secondStart.structuredContent as { sessionId: string })
        .sessionId;
      expect(secondStart.structuredContent).toMatchObject({
        autoReconnect: true,
        reconnectCount: 0,
      });

      handles[handles.length - 1]!.emitIncoming("SOAK_HEARTBEAT_OK\n");
      await customAgySerial.syncSpoolLog(secondId);

      deviceAvailable = false;
      handles[handles.length - 1]!.simulateUnexpectedDisconnect();
      await new Promise((resolve) => setTimeout(resolve, 10));

      // 3. Status picks the 'reconnecting' session over the older stopped session.
      const statusRes = await localClient.callTool({
        name: "pio_serial_monitor",
        arguments: { action: "status", projectDir },
      });
      expect(statusRes.structuredContent).toMatchObject({
        sessionId: secondId,
        activeSession: expect.objectContaining({
          sessionId: secondId,
          state: "reconnecting",
          autoReconnect: true,
          reconnectCount: 0,
        }),
      });

      // 4. Read WITHOUT sessionId disambiguates the 'reconnecting' session cleanly against the stopped session.
      const readRes = await localClient.callTool({
        name: "pio_serial_monitor",
        arguments: { action: "read", cursor: 0 },
      });
      expect(readRes.isError).toBeUndefined();
      expect(readRes.structuredContent).toMatchObject({
        sessionId: secondId,
        state: "reconnecting",
        autoReconnect: true,
        reconnectCount: 0,
      });

      // 5. Health while 'reconnecting' evaluates as non-fatal (not disconnected) when expected marker is present.
      const healthRes = await localClient.callTool({
        name: "pio_serial_monitor",
        arguments: {
          action: "health",
          sessionId: secondId,
          expect: ["SOAK_HEARTBEAT_OK"],
        },
      });
      expect(healthRes.isError).toBeUndefined();
      expect(healthRes.structuredContent).toMatchObject({
        sessionId: secondId,
        state: "reconnecting",
        success: true,
        reconnectCount: 0,
        health: {
          status: "healthy",
          matchedExpectations: ["SOAK_HEARTBEAT_OK"],
        },
      });

      // 6. Stop WITHOUT sessionId resolves and aborts the 'reconnecting' session cleanly.
      const stopRes = await localClient.callTool({
        name: "pio_serial_monitor",
        arguments: { action: "stop" },
      });
      expect(stopRes.isError).toBeUndefined();
      expect(stopRes.structuredContent).toMatchObject({
        sessionId: secondId,
        state: "stopped",
      });
    } finally {
      await localClient.close().catch(() => {});
      await localCtx.dispose().catch(() => {});
    }
  });
});
