/**
 * Antigravity `pio_app_query_size_symbols` Unit Tests
 * Strictly Node-only Vitest suite validating tool metadata (`visibility: ["app"]`,
 * `readOnlyHint: true`), PR-01 `{ recordCommand: false, emitActivity: false }`
 * invariant, section normalization, case-insensitive `filter`/`query` matching,
 * pagination, `expectedElfSha256` forwarding, secret redaction, and `< 128 KB` ceiling.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const hoistedMocks = vi.hoisted(() => ({
  firmwareSizeReport: vi.fn(),
  decodeBacktrace: vi.fn(),
  getWorkspaces: vi.fn(),
  getCommandHistory: vi.fn(),
  findCommandAcrossWorkspaces: vi.fn(),
  registerCommand: vi.fn(),
  updateCommandStatus: vi.fn(),
  listDevices: vi.fn(),
  getSpoolerStates: vi.fn(),
  getProjectContext: vi.fn(),
}));

vi.mock("../../src/tools/analysis.js", () => ({
  firmwareSizeReport: hoistedMocks.firmwareSizeReport,
  decodeBacktrace: hoistedMocks.decodeBacktrace,
}));

vi.mock("../../src/utils/workspace-registry.js", () => ({
  getWorkspaces: hoistedMocks.getWorkspaces,
  addWorkspace: vi.fn(),
  rewriteRegistry: vi.fn(),
}));

vi.mock("../../src/utils/command-registry.js", () => ({
  getCommandHistory: hoistedMocks.getCommandHistory,
  findCommandAcrossWorkspaces: hoistedMocks.findCommandAcrossWorkspaces,
  registerCommand: hoistedMocks.registerCommand,
  updateCommandStatus: hoistedMocks.updateCommandStatus,
}));

vi.mock("../../src/tools/devices.js", () => ({
  listDevices: hoistedMocks.listDevices,
}));

vi.mock("../../src/tools/monitor.js", () => ({
  getSpoolerStates: hoistedMocks.getSpoolerStates,
}));

vi.mock("../../src/tools/projects.js", () => ({
  getProjectContext: hoistedMocks.getProjectContext,
  getProjectConfig: vi.fn(),
  getSystemInfo: vi.fn(),
  isValidProject: vi.fn().mockResolvedValue(true),
}));

import { portalEvents } from "../../src/api/events.js";
import { createAgyServer, type AgyServerContext } from "../../src/agy/index.js";
import { measureJsonBytes } from "../../src/agy/result.js";
import { disablePolicyBypassMode } from "../../src/core/policy/bypass.js";

const SAMPLE_SHA256 = "b".repeat(64);

const SAMPLE_SYMBOLS = [
  {
    name: "wifi_station_connect",
    size: 4096,
    type: "T",
    address: "0x400d1000",
    kind: "code",
    file: "/workspace/src/wifi_manager.cpp",
    line: 42,
  },
  {
    name: "kRootCaPem",
    size: 2048,
    type: "R",
    address: "0x3f400100",
    kind: "rodata",
    file: "/workspace/src/certs.cpp",
    line: 10,
  },
  {
    name: "g_telemetryConfig",
    size: 512,
    type: "D",
    address: "0x3ffb0200",
    kind: "data",
    file: "/workspace/src/telemetry.cpp",
    line: 18,
  },
  {
    name: "g_rxRingBuffer",
    size: 8192,
    type: "B",
    address: "0x3ffb1000",
    kind: "bss",
    file: "/workspace/src/serial_rx.cpp",
    line: 7,
  },
  {
    name: "operator[0](*(void*)",
    size: 128,
    type: "t",
    address: "0x400d2500",
    kind: "code",
    file: "/workspace/src/wifi_helpers.cpp",
    line: 99,
  },
  {
    name: "weak_default_hook",
    size: 64,
    type: "W",
    address: "0x400d2800",
    kind: "weak",
    file: null,
    line: null,
  },
];

describe("pio_app_query_size_symbols", () => {
  let tempRoot: string;
  let pluginDataDir: string;
  let projectDir: string;
  let ctx: AgyServerContext;
  let client: Client;

  beforeEach(async () => {
    disablePolicyBypassMode();
    vi.clearAllMocks();

    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "pio-agy-size-sym-"));
    pluginDataDir = path.join(tempRoot, "plugin-data");
    projectDir = path.join(tempRoot, "firmware");
    fs.mkdirSync(projectDir, { recursive: true });
    vi.stubEnv("PIO_MCP_DATA_DIR", path.join(tempRoot, "server-data"));

    hoistedMocks.getWorkspaces.mockResolvedValue([projectDir]);
    hoistedMocks.getCommandHistory.mockReturnValue([]);
    hoistedMocks.findCommandAcrossWorkspaces.mockResolvedValue(undefined);
    hoistedMocks.registerCommand.mockResolvedValue(undefined);
    hoistedMocks.updateCommandStatus.mockResolvedValue(undefined);
    hoistedMocks.listDevices.mockResolvedValue([]);
    hoistedMocks.getSpoolerStates.mockReturnValue({});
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
    hoistedMocks.firmwareSizeReport.mockResolvedValue({
      ok: true,
      environment: "esp32s3",
      elf: {
        path: path.join(projectDir, ".pio", "build", "esp32s3", "firmware.elf"),
        sha256: SAMPLE_SHA256,
        size: 512000,
        bits: 32,
        byteOrder: "little",
        machine: 94,
        architecture: "xtensa",
        type: "executable",
      },
      memorySource: "platformio",
      symbolCount: SAMPLE_SYMBOLS.length,
      topSymbols: SAMPLE_SYMBOLS,
      topFiles: [],
    });

    ctx = createAgyServer({ pluginDataDir });
    const [clientTransport, serverTransport] =
      InMemoryTransport.createLinkedPair();
    client = new Client({ name: "size-symbols-test", version: "1.0.0" });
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
    disablePolicyBypassMode();
    vi.unstubAllEnvs();
    fs.rmSync(tempRoot, { recursive: true, force: true });
  });

  it("registers with visibility:['app'], readOnlyHint:true, and leaves revision and command history untouched", async () => {
    const listed = await client.listTools();
    const tool = listed.tools.find(
      (item) => item.name === "pio_app_query_size_symbols",
    );
    expect(tool).toBeDefined();
    expect(tool?._meta?.ui).toEqual({ visibility: ["app"] });
    expect(tool?.annotations).toMatchObject({
      title: "App Query ELF Size Symbols",
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    });

    const activitySpy = vi.fn();
    const workspaceSpy = vi.fn();
    portalEvents.on("agent_activity", activitySpy);
    portalEvents.on("workspace_state", workspaceSpy);

    try {
      const initialRev = ctx.tracker.getRevision();
      const res = await client.callTool({
        name: "pio_app_query_size_symbols",
        arguments: {
          projectDir,
          environment: "esp32s3",
          expectedElfSha256: SAMPLE_SHA256,
        },
      });

      expect(res.isError).toBeUndefined();
      expect(ctx.tracker.getRevision()).toBe(initialRev);
      expect(hoistedMocks.registerCommand).not.toHaveBeenCalled();
      expect(hoistedMocks.updateCommandStatus).not.toHaveBeenCalled();
      expect(activitySpy).not.toHaveBeenCalled();
      expect(workspaceSpy).not.toHaveBeenCalled();

      expect(hoistedMocks.firmwareSizeReport).toHaveBeenCalledWith(
        {
          projectDir,
          environment: "esp32s3",
          top: 1000,
          expectedElfSha256: SAMPLE_SHA256,
        },
        { actor: "agent" },
      );

      expect(res.structuredContent).toMatchObject({
        widget: "size",
        projectDir,
        environment: "esp32s3",
        totalMatched: SAMPLE_SYMBOLS.length,
        offset: 0,
        limit: 50,
        elfSha256: SAMPLE_SHA256,
      });
    } finally {
      portalEvents.off("agent_activity", activitySpy);
      portalEvents.off("workspace_state", workspaceSpy);
    }
  });

  it("normalizes section filters, supports case-insensitive filter/query with regex chars, and paginates", async () => {
    // Section normalization: .text -> code, .rodata -> rodata, .data -> data, .bss -> bss
    const textSection = await client.callTool({
      name: "pio_app_query_size_symbols",
      arguments: {
        projectDir,
        environment: "esp32s3",
        section: ".text",
      },
    });
    const textSc = textSection.structuredContent as {
      totalMatched: number;
      symbols: Array<{ name: string }>;
    };
    expect(textSc.totalMatched).toBe(2);
    expect(textSc.symbols.map((s) => s.name)).toEqual([
      "wifi_station_connect",
      "operator[0](*(void*)",
    ]);

    for (const [rawSection, expectedName] of [
      [".rodata", "kRootCaPem"],
      [".data", "g_telemetryConfig"],
      [".bss", "g_rxRingBuffer"],
      ["weak", "weak_default_hook"],
    ]) {
      const secRes = await client.callTool({
        name: "pio_app_query_size_symbols",
        arguments: {
          projectDir,
          environment: "esp32s3",
          section: rawSection,
        },
      });
      const secSc = secRes.structuredContent as {
        totalMatched: number;
        symbols: Array<{ name: string }>;
      };
      expect(secSc.totalMatched).toBe(1);
      expect(secSc.symbols[0]?.name).toBe(expectedName);
    }

    // `query` alias matches file path or symbol name case-insensitively and safely handles regex metacharacters.
    const queryByFile = await client.callTool({
      name: "pio_app_query_size_symbols",
      arguments: {
        projectDir,
        environment: "esp32s3",
        query: "WIFI",
      },
    });
    expect(
      (
        queryByFile.structuredContent as {
          totalMatched: number;
          symbols: Array<{ name: string }>;
        }
      ).symbols.map((s) => s.name),
    ).toEqual(["wifi_station_connect", "operator[0](*(void*)"]);

    const rawRegexMeta = await client.callTool({
      name: "pio_app_query_size_symbols",
      arguments: {
        projectDir,
        environment: "esp32s3",
        filter: "operator[0](*",
      },
    });
    expect(rawRegexMeta.isError).toBeUndefined();
    expect(
      (
        rawRegexMeta.structuredContent as {
          totalMatched: number;
          symbols: Array<{ name: string }>;
        }
      ).symbols.map((s) => s.name),
    ).toEqual(["operator[0](*(void*)"]);

    // Pagination [offset, offset + limit)
    const page1 = await client.callTool({
      name: "pio_app_query_size_symbols",
      arguments: {
        projectDir,
        environment: "esp32s3",
        offset: 1,
        limit: 2,
      },
    });
    expect(page1.structuredContent).toMatchObject({
      totalMatched: SAMPLE_SYMBOLS.length,
      offset: 1,
      limit: 2,
    });
    expect(
      (page1.structuredContent as { symbols: Array<{ name: string }> }).symbols.map(
        (s) => s.name,
      ),
    ).toEqual(["kRootCaPem", "g_telemetryConfig"]);
  });

  it("redacts secrets in symbol fields and enforces the strict < 128 KB ceiling", async () => {
    const hugeSymbols = Array.from({ length: 200 }, (_, idx) => ({
      name: `sym_${idx}_OPENAI_API_KEY=sk-live-secret999 ${"X".repeat(900)}`,
      size: 1000 - idx,
      type: "T",
      address: `0x400d${idx.toString(16).padStart(4, "0")}`,
      kind: "code",
      file: `/workspace/src/token=mysecretpass_${idx}.cpp`,
      line: idx + 1,
    }));

    hoistedMocks.firmwareSizeReport.mockResolvedValueOnce({
      ok: true,
      environment: "esp32s3",
      elf: { sha256: SAMPLE_SHA256 },
      memorySource: "estimate_from_size",
      symbolCount: hugeSymbols.length,
      topSymbols: hugeSymbols,
      topFiles: [],
    });

    const res = await client.callTool({
      name: "pio_app_query_size_symbols",
      arguments: {
        projectDir,
        environment: "esp32s3",
        limit: 200,
      },
    });

    expect(res.isError).toBeUndefined();
    const sc = res.structuredContent as {
      widget: string;
      truncated?: boolean;
      symbols: Array<{ name: string; file: string | null }>;
    };
    expect(sc.widget).toBe("size");
    expect(sc.truncated).toBe(true);
    expect(measureJsonBytes(sc)).toBeLessThan(128 * 1024);

    const serialized = JSON.stringify(sc);
    expect(serialized).not.toContain("sk-live-secret999");
    expect(serialized).not.toContain("mysecretpass");
    expect(serialized).toContain("[REDACTED_SECRET]");
  });
});
