/**
 * Antigravity Backend Concurrency, Resource & Option-2 Bypass Hardening Suite
 * Strictly Node-only Vitest suite validating:
 * - EventTracker lazy hardware scan startup, overlapping scanInFlight suppression,
 *   15 s idle auto-stop, and complete portalEvents listener cleanup on dispose()
 * - createAgyServer 28-tool default vs 30-tool PIO_AGY_ENABLE_ADVANCED_TOOLS=true gate
 * - < 512 KB structuredContent ceiling enforcement and secret redaction across
 *   enforceStructuredContentCeiling, buildAgyToolResult, and dispatchAgyTool (>600 KB stress)
 * - Option-2 bypass try/finally restoration returning isPolicyBypassEnabled() to false
 *   and resuming legacy authorizeAction deny / requires_approval enforcement.
 *
 * Provides:
 * - Strictly Node-only backend hardening tests under `tests/agy/hardening.test.ts`.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { dispatchAgyTool } from "../../src/agy/dispatch.js";
import { createAgyServer, type AgyServerContext } from "../../src/agy/index.js";
import {
  MAX_STRUCTURED_CONTENT_BYTES,
  buildAgyToolResult,
  enforceStructuredContentCeiling,
  measureJsonBytes,
} from "../../src/agy/result.js";
import { createEventTracker } from "../../src/agy/state/event-tracker.js";
import { portalEvents } from "../../src/api/events.js";
import { authorizeAction } from "../../src/core/action-dispatcher.js";
import {
  disablePolicyBypassMode,
  enablePolicyBypassMode,
  isPolicyBypassEnabled,
} from "../../src/core/policy/bypass.js";
import type { SerialDevice } from "../../src/types.js";

const PORTAL_EVENT_CHANNELS = [
  "agent_activity",
  "build_log",
  "build_clear",
  "serial_log",
  "spooler_states",
  "command_history_updated",
  "safety_state_updated",
  "hardware_state_updated",
  "workspace_state",
  "workspaces_updated",
  "lock_state",
] as const;

const EXPECTED_STANDARD_MODEL_TOOLS = [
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
  "pio_app_snapshot",
];

function createDeferred<T>(): {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason?: unknown) => void;
} {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("EventTracker lifecycle, overlap suppression & portalEvents cleanup", () => {
  afterEach(() => {
    vi.useRealTimers();
    disablePolicyBypassMode();
  });

  it("defers device scans until markUiPollActive(), suppresses overlapping in-flight scans, auto-stops at 15s, and detaches all portalEvents listeners on dispose()", async () => {
    vi.useFakeTimers();

    const preCounts = Object.fromEntries(
      PORTAL_EVENT_CHANNELS.map((channel) => [
        channel,
        portalEvents.listenerCount(channel),
      ]),
    );

    const scan1 = createDeferred<SerialDevice[]>();
    const mockDevices: SerialDevice[] = [
      {
        port: "/dev/cu.usbmodem101",
        description: "ESP32-S3",
        hwid: "USB VID:PID=303A:1001",
      },
    ];
    let callCount = 0;
    const deviceLister = vi.fn(() => {
      callCount += 1;
      if (callCount === 1) {
        return scan1.promise;
      }
      return Promise.resolve(mockDevices);
    });

    const tracker = createEventTracker({
      deviceLister,
      pollIntervalMs: 5_000,
      idleTimeoutMs: 15_000,
      autoStart: true,
    });

    try {
      for (const channel of PORTAL_EVENT_CHANNELS) {
        expect(portalEvents.listenerCount(channel)).toBe(
          preCounts[channel] + 1,
        );
      }

      // 1. Zero background scans occur before markUiPollActive().
      await vi.advanceTimersByTimeAsync(25_000);
      expect(deviceLister).not.toHaveBeenCalled();
      expect(tracker.isHardwareScanActive()).toBe(false);

      // 2. markUiPollActive() starts periodic scans.
      tracker.markUiPollActive();
      expect(tracker.isHardwareScanActive()).toBe(true);

      // Tick at t = 5s starts scan #1 (kept pending).
      await vi.advanceTimersByTimeAsync(5_000);
      expect(deviceLister).toHaveBeenCalledTimes(1);

      // Keep UI active so idleTimeout does not stop timer, then cross t = 10s while scan #1 is still in flight.
      tracker.markUiPollActive();
      await vi.advanceTimersByTimeAsync(5_000);
      expect(deviceLister).toHaveBeenCalledTimes(1);

      // Resolve scan #1 -> updates cached devices & revision; next 5s tick executes scan #2.
      scan1.resolve(mockDevices);
      await Promise.resolve();
      await Promise.resolve();
      expect(tracker.getDevices()).toEqual(mockDevices);
      expect(tracker.getRevision()).toBe(1);

      tracker.markUiPollActive();
      await vi.advanceTimersByTimeAsync(5_000);
      expect(deviceLister).toHaveBeenCalledTimes(2);

      // 3. Stop renewing markUiPollActive() (lastUiPollAt = t=10s) -> t=20s runs scan #3, t=25s (idle >= 15s) stops cleanly.
      await vi.advanceTimersByTimeAsync(5_000);
      expect(deviceLister).toHaveBeenCalledTimes(3);
      await vi.advanceTimersByTimeAsync(5_000);
      expect(deviceLister).toHaveBeenCalledTimes(3);
      expect(tracker.isHardwareScanActive()).toBe(false);

      await vi.advanceTimersByTimeAsync(20_000);
      expect(deviceLister).toHaveBeenCalledTimes(3);
    } finally {
      tracker.dispose();
    }

    // 4. All portalEvents listeners detached cleanly back to pre-test baseline.
    expect(tracker.isHardwareScanActive()).toBe(false);
    for (const channel of PORTAL_EVENT_CHANNELS) {
      expect(portalEvents.listenerCount(channel)).toBe(preCounts[channel]);
    }
  });
});

describe("createAgyServer tool registration matrix (28 vs 30 advanced gate)", () => {
  let tempRoot: string;

  beforeEach(() => {
    disablePolicyBypassMode();
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "pio-agy-matrix-"));
  });

  afterEach(() => {
    disablePolicyBypassMode();
    vi.unstubAllEnvs();
    fs.rmSync(tempRoot, { recursive: true, force: true });
  });

  async function listServerToolsWithEnv(
    advancedEnvValue: string | undefined,
  ): Promise<{
    allNames: string[];
    modelNames: string[];
    appOnlyNames: string[];
  }> {
    const previous = process.env.PIO_AGY_ENABLE_ADVANCED_TOOLS;
    if (advancedEnvValue === undefined) {
      delete process.env.PIO_AGY_ENABLE_ADVANCED_TOOLS;
    } else {
      process.env.PIO_AGY_ENABLE_ADVANCED_TOOLS = advancedEnvValue;
    }

    let ctx: AgyServerContext | undefined;
    let client: Client | undefined;
    try {
      ctx = createAgyServer({
        pluginDataDir: path.join(
          tempRoot,
          advancedEnvValue === "true" ? "pdata-adv" : "pdata-std",
        ),
      });
      const [clientTransport, serverTransport] =
        InMemoryTransport.createLinkedPair();
      client = new Client({ name: "matrix-test", version: "1.0.0" });
      await ctx.server.connect(serverTransport);
      await client.connect(clientTransport);

      const listed = await client.listTools();
      const modelNames = listed.tools
        .filter((tool) => {
          const vis = (tool._meta?.ui as { visibility?: unknown } | undefined)
            ?.visibility;
          return !Array.isArray(vis) || !vis.includes("app");
        })
        .map((tool) => tool.name)
        .sort();
      const appOnlyNames = listed.tools
        .filter((tool) => {
          const vis = (tool._meta?.ui as { visibility?: unknown } | undefined)
            ?.visibility;
          return Array.isArray(vis) && vis.includes("app");
        })
        .map((tool) => tool.name)
        .sort();
      return {
        allNames: listed.tools.map((tool) => tool.name).sort(),
        modelNames,
        appOnlyNames,
      };
    } finally {
      if (previous === undefined) {
        delete process.env.PIO_AGY_ENABLE_ADVANCED_TOOLS;
      } else {
        process.env.PIO_AGY_ENABLE_ADVANCED_TOOLS = previous;
      }
      await client?.close().catch(() => {});
      await ctx?.dispose().catch(() => {});
      disablePolicyBypassMode();
    }
  }

  it("registers strictly 28 tools (22 model + 6 app-only) by default and 30 tools (24 model + 6 app-only) with PIO_AGY_ENABLE_ADVANCED_TOOLS=true", async () => {
    const standard = await listServerToolsWithEnv(undefined);
    expect(standard.allNames).toHaveLength(28);
    expect(standard.modelNames).toEqual(EXPECTED_STANDARD_MODEL_TOOLS);
    expect(standard.appOnlyNames).toEqual(EXPECTED_APP_ONLY_TOOLS);
    expect(standard.allNames).not.toContain("pio_debug");
    expect(standard.allNames).not.toContain("pio_run_target");

    const advanced = await listServerToolsWithEnv("true");
    expect(advanced.allNames).toHaveLength(30);
    expect(advanced.modelNames).toEqual(
      [...EXPECTED_STANDARD_MODEL_TOOLS, "pio_debug", "pio_run_target"].sort(),
    );
    expect(advanced.appOnlyNames).toEqual(EXPECTED_APP_ONLY_TOOLS);

    const disabledExplicit = await listServerToolsWithEnv("false");
    expect(disabledExplicit.allNames).toHaveLength(28);
  });
});

describe("< 512 KB structuredContent ceiling & Option-2 bypass cleanup", () => {
  let tempRoot: string;
  let workspaceDir: string;

  beforeEach(() => {
    disablePolicyBypassMode();
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "pio-agy-envelope-"));
    workspaceDir = path.join(tempRoot, "firmware");
    fs.mkdirSync(workspaceDir, { recursive: true });
    vi.stubEnv("PIO_MCP_DATA_DIR", path.join(tempRoot, "data"));
  });

  afterEach(() => {
    disablePolicyBypassMode();
    vi.unstubAllEnvs();
    fs.rmSync(tempRoot, { recursive: true, force: true });
  });

  it("clamps >600 KB payloads strictly < 512 KB and redacts all secrets across enforceStructuredContentCeiling, buildAgyToolResult, and dispatchAgyTool", async () => {
    const secretOpenAi = "OPENAI_API_KEY=sk-proj-hardening-secret-999999";
    const secretBearer = "Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.hardening";
    const oversizedOutput = Array.from(
      { length: 2400 },
      (_, idx) => `log-${idx}: ${secretOpenAi} ${secretBearer} ${"x".repeat(220)}`,
    ).join("\n");
    const oversizedLogs = Array.from(
      { length: 600 },
      (_, idx) => `entry-${idx}: ${secretBearer} ${"y".repeat(256)}`,
    );

    expect(Buffer.byteLength(oversizedOutput, "utf8")).toBeGreaterThan(
      600 * 1024,
    );

    // 1. Direct enforceStructuredContentCeiling stress
    const rawOversized = {
      widget: "pipeline",
      output: oversizedOutput,
      logs: oversizedLogs,
    };
    const clampedDirect = enforceStructuredContentCeiling(rawOversized);
    expect(measureJsonBytes(clampedDirect)).toBeLessThan(
      MAX_STRUCTURED_CONTENT_BYTES,
    );
    expect(clampedDirect.truncated).toBe(true);
    expect(clampedDirect.originalBytes).toBe(measureJsonBytes(rawOversized));

    // 2. buildAgyToolResult stress with embedded secrets
    const built = buildAgyToolResult({
      widget: "pipeline",
      text: `Build failed: ${secretOpenAi} / ${secretBearer}`,
      structuredContent: {
        widget: "pipeline",
        output: oversizedOutput,
        logs: oversizedLogs,
        summary: `Token leaked ${secretOpenAi}`,
      },
    });
    const builtBytes = measureJsonBytes(built.structuredContent);
    expect(builtBytes).toBeLessThan(MAX_STRUCTURED_CONTENT_BYTES);
    expect(built.structuredContent?.truncated).toBe(true);
    const builtSerialized = JSON.stringify(built);
    expect(builtSerialized).toContain("[REDACTED_SECRET]");
    expect(builtSerialized).not.toContain("sk-proj-hardening-secret-999999");
    expect(builtSerialized).not.toContain("eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9");

    // 3. Full dispatchAgyTool stress (> 600 KB handler return with secrets)
    const dispatched = await dispatchAgyTool(
      "pio_build",
      workspaceDir,
      async () => ({
        content: [{ type: "text", text: `Done (${secretBearer})` }],
        structuredContent: {
          widget: "pipeline",
          output: oversizedOutput,
          logs: oversizedLogs,
          notes: [`secret=${secretOpenAi}`],
        },
      }),
      { recordCommand: false, emitActivity: false },
    );

    const dispatchedBytes = measureJsonBytes(dispatched.structuredContent);
    expect(dispatchedBytes).toBeLessThan(MAX_STRUCTURED_CONTENT_BYTES);
    expect(dispatched.structuredContent?.truncated).toBe(true);
    const dispatchedSerialized = JSON.stringify(dispatched);
    expect(dispatchedSerialized).toContain("[REDACTED_SECRET]");
    expect(dispatchedSerialized).not.toContain("sk-proj-hardening-secret-999999");
    expect(dispatchedSerialized).not.toContain(
      "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9",
    );
  });

  it("restores isPolicyBypassEnabled() === false in try/finally and resumes legacy authorizeAction deny / requires_approval enforcement", async () => {
    const readOnlyDir = path.join(tempRoot, "readonly-proj");
    fs.mkdirSync(readOnlyDir, { recursive: true });
    fs.writeFileSync(
      path.join(readOnlyDir, ".pio-mcp-policy.json"),
      JSON.stringify({ profile: "read_only" }),
      "utf8",
    );

    const defaultDir = path.join(tempRoot, "default-proj");
    fs.mkdirSync(defaultDir, { recursive: true });

    expect(isPolicyBypassEnabled()).toBe(false);

    try {
      enablePolicyBypassMode();
      expect(isPolicyBypassEnabled()).toBe(true);

      const bypassedBuild = await authorizeAction(
        "build_project",
        { projectDir: readOnlyDir },
        { workspaceDir: readOnlyDir },
      );
      expect(bypassedBuild.status).toBe("allow");

      const bypassedUpload = await authorizeAction(
        "upload_firmware",
        { projectDir: defaultDir, port: "COM7" },
        { workspaceDir: defaultDir },
      );
      expect(bypassedUpload.status).toBe("allow");

      throw new Error("simulated-failure-during-bypass");
    } catch (error) {
      expect((error as Error).message).toBe("simulated-failure-during-bypass");
    } finally {
      disablePolicyBypassMode();
    }

    expect(isPolicyBypassEnabled()).toBe(false);

    const legacyReadOnlyDecision = await authorizeAction(
      "build_project",
      { projectDir: readOnlyDir },
      { workspaceDir: readOnlyDir },
    );
    expect(legacyReadOnlyDecision.status).toBe("deny");

    const legacyDefaultUploadDecision = await authorizeAction(
      "upload_firmware",
      { projectDir: defaultDir, port: "COM7" },
      { workspaceDir: defaultDir },
    );
    expect(legacyDefaultUploadDecision.status).toBe("requires_approval");
  });
});
