/**
 * Antigravity Server Core Unit Tests
 * Strictly Node-only Vitest suite validating result envelope compaction (<512 KB),
 * isolated tool dispatch (root `/` rejection, secret redaction, mcpContext, and
 * recordCommand/emitActivity suppression), consolidated ui:// resources + live HTML
 * overrides, lazy 15s EventTracker hardware scanning, atomic PrefsStore persistence,
 * and symlink-safe server bootstrap in src/agy/index.ts.
 */

import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { RESOURCE_MIME_TYPE } from "@modelcontextprotocol/ext-apps/server";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { portalEvents } from "../../src/api/events.js";
import {
  APP_ONLY_SILENT_TOOLS,
  dispatchAgyTool,
  isSilentDispatchAllowed,
  normalizeAgyError,
  redactUnknownSecrets,
} from "../../src/agy/dispatch.js";
import {
  createAgyServer,
  parseCliArgs,
  pathsReferToSameFile,
} from "../../src/agy/index.js";
import {
  loadAppHtml,
  registerAgyResources,
  UI_URIS,
} from "../../src/agy/resources.js";
import {
  buildAgyErrorResult,
  buildAgyToolResult,
  enforceStructuredContentCeiling,
  MAX_STRUCTURED_CONTENT_BYTES,
  measureJsonBytes,
} from "../../src/agy/result.js";
import {
  createEventTracker,
  MAX_DISK_SYNC_WORKSPACES,
} from "../../src/agy/state/event-tracker.js";
import {
  ALL_WORKSPACES_SCOPE,
  DEFAULT_BOOT_CAPTURE_SECONDS,
  MAX_BOOT_CAPTURE_SECONDS,
  PrefsStore,
  resolvePluginDataDir,
} from "../../src/agy/state/prefs-store.js";
import {
  disablePolicyBypassMode,
  isPolicyBypassEnabled,
} from "../../src/core/policy/bypass.js";
import type { SerialDevice } from "../../src/types.js";
import { getCommandHistory } from "../../src/utils/command-registry.js";
import { PlatformIOError } from "../../src/utils/errors.js";
import { mcpContext } from "../../src/utils/mcp-context.js";

describe("src/agy/result.ts", () => {
  afterEach(() => {
    disablePolicyBypassMode();
  });

  it("enforces strict < 512 KB structuredContent ceiling via progressive truncation and summary fallback", () => {
    const small = { status: "ok", items: [1, 2, 3] };
    expect(measureJsonBytes(small)).toBeLessThan(MAX_STRUCTURED_CONTENT_BYTES);
    expect(enforceStructuredContentCeiling(small)).toEqual(small);

    const hugeOutput = "x".repeat(650 * 1024);
    const oversized = {
      widget: "pipeline",
      status: "ok",
      output: hugeOutput,
      logs: Array.from({ length: 400 }, (_, i) => `log line ${i}: ${"a".repeat(256)}`),
    };
    const bounded = enforceStructuredContentCeiling(oversized);
    expect(measureJsonBytes(bounded)).toBeLessThan(MAX_STRUCTURED_CONTENT_BYTES);
    expect(bounded.truncated).toBe(true);
    expect(bounded.originalBytes).toBe(measureJsonBytes(oversized));
    expect(bounded.widget).toBe("pipeline");

    // Array-heavy payload with symbols/lines also shrinks cleanly under ceiling.
    const arrayHeavy = {
      widget: "size",
      symbols: Array.from({ length: 400 }, (_, i) => ({
        name: `symbol_${i}_${"s".repeat(64)}`,
        size: 1024,
      })),
    };
    const boundedArray = enforceStructuredContentCeiling(arrayHeavy, 2048);
    expect(measureJsonBytes(boundedArray)).toBeLessThan(2048);
    expect(boundedArray.truncated).toBe(true);
    expect(Array.isArray(boundedArray.symbols)).toBe(true);

    // Non-truncatable giant nested object forces compact envelope fallback strictly < maxBytes.
    const unshrinkable = {
      widget: "size",
      summary: "ELF size overflow",
      nested: { blob: "z".repeat(4000) },
    };
    const compacted = enforceStructuredContentCeiling(unshrinkable, 512);
    expect(measureJsonBytes(compacted)).toBeLessThan(512);
    expect(compacted).toMatchObject({
      widget: "size",
      truncated: true,
      originalBytes: measureJsonBytes(unshrinkable),
      summary: "ELF size overflow",
    });
  });

  it("builds redacted MCP CallToolResult and error envelopes", () => {
    const res = buildAgyToolResult({
      widget: "diagnostics",
      text: "Token OPENAI_API_KEY=sk-live-secret-999",
      structuredContent: {
        message: "wifi_password=mySuperSecretWifi",
      },
      meta: { custom: true },
    });

    expect(res.content[0]).toEqual({
      type: "text",
      text: "Token [REDACTED_SECRET]",
    });
    expect(res.structuredContent).toEqual({
      widget: "diagnostics",
      message: "[REDACTED_SECRET]",
    });
    expect(res._meta).toEqual({ custom: true });

    const errRes = buildAgyErrorResult(
      new PlatformIOError("Auth failed: GITHUB_TOKEN=ghp_123456", "AUTH_ERR"),
    );
    expect(errRes.isError).toBe(true);
    expect(errRes.content[0]).toMatchObject({
      type: "text",
      text: "[AUTH_ERR] Auth failed: [REDACTED_SECRET]",
    });
    expect(errRes.structuredContent).toMatchObject({
      success: false,
      code: "AUTH_ERR",
      message: "Auth failed: [REDACTED_SECRET]",
    });
  });
});

describe("src/agy/dispatch.ts", () => {
  let tempRoot: string;
  let projectDir: string;

  beforeEach(() => {
    disablePolicyBypassMode();
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "pio-agy-dispatch-"));
    projectDir = path.join(tempRoot, "firmware");
    fs.mkdirSync(projectDir, { recursive: true });
    vi.stubEnv("PIO_MCP_DATA_DIR", path.join(tempRoot, "data"));
  });

  afterEach(() => {
    disablePolicyBypassMode();
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    fs.rmSync(tempRoot, { recursive: true, force: true });
  });

  it("rejects filesystem root '/' with INVALID_PROJECT_DIR without running handler", async () => {
    const fsRoot = path.parse(process.cwd()).root;
    const handler = vi.fn(async () =>
      buildAgyToolResult({ text: "ok", structuredContent: { ok: true } }),
    );

    const res = await dispatchAgyTool("pio_build", fsRoot, handler);
    expect(handler).not.toHaveBeenCalled();
    expect(res.isError).toBe(true);
    expect(res.structuredContent).toMatchObject({
      success: false,
      code: "INVALID_PROJECT_DIR",
    });
  });

  it("wraps execution in mcpContext, records redacted command history, and redacts thrown secrets", async () => {
    const emittedActivities: unknown[] = [];
    const activityListener = (payload: unknown) => emittedActivities.push(payload);
    portalEvents.on("agent_activity", activityListener);

    try {
      let seenStore: { activityId: string; targetProjectDir?: string } | undefined;
      const okResult = await dispatchAgyTool(
        "pio_build",
        projectDir,
        async (ctx) => {
          seenStore = mcpContext.getStore();
          expect(ctx.activityId).toBe(seenStore?.activityId);
          expect(ctx.projectDir).toBe(projectDir);
          return buildAgyToolResult({
            text: "Build complete with OPENAI_API_KEY=sk-test-secret",
            structuredContent: {
              success: true,
              detail: "Bearer abcdefghijklmnop",
            },
          });
        },
        {
          argsSummary: {
            projectDir,
            token: "GITHUB_TOKEN=ghp_secretvalue",
          },
        },
      );

      expect(seenStore?.targetProjectDir).toBe(projectDir);
      expect(okResult.isError).toBeUndefined();
      expect(okResult.content[0]).toEqual({
        type: "text",
        text: "Build complete with [REDACTED_SECRET]",
      });
      expect(okResult.structuredContent).toEqual({
        success: true,
        detail: "[REDACTED_SECRET]",
      });

      const history = getCommandHistory(projectDir);
      expect(history).toHaveLength(1);
      expect(history[0].status).toBe("success");
      expect(history[0].mcpToolName).toBe("pio_build");
      expect(history[0].mcpRequest).toEqual({
        projectDir,
        token: "[REDACTED_SECRET]",
      });

      expect(emittedActivities).toHaveLength(2);

      // Verify thrown errors are normalized and redacted.
      const errResult = await dispatchAgyTool("pio_build", projectDir, async () => {
        throw new Error("Failure due to password=topsecretpass");
      });
      expect(errResult.isError).toBe(true);
      expect(errResult.structuredContent).toMatchObject({
        success: false,
        code: "INTERNAL_ERROR",
        message: "Failure due to [REDACTED_SECRET]",
      });
    } finally {
      portalEvents.off("agent_activity", activityListener);
    }

    const circular: Record<string, unknown> = { secret: "token=abc123" };
    circular.self = circular;
    const redacted = redactUnknownSecrets(circular) as Record<string, unknown>;
    expect(redacted.secret).toBe("[REDACTED_SECRET]");
    expect(redacted.self).toBe("[Circular]");

    const normalized = normalizeAgyError(
      new PlatformIOError("Oops SUPABASE_KEY=secret", "CUSTOM_ERR"),
    );
    expect(normalized).toBeInstanceOf(PlatformIOError);
    expect(normalized.code).toBe("CUSTOM_ERR");
    expect(normalized.message).toBe("Oops [REDACTED_SECRET]");
  });

  it("skips command_history.json, portalEvents, and exits mcpContext for allowlisted app-only tools", async () => {
    expect([...APP_ONLY_SILENT_TOOLS].sort()).toEqual([
      "pio_app_manage_workspaces",
      "pio_app_poll_delta",
      "pio_app_query_size_symbols",
      "pio_app_read_log_tail",
      "pio_app_save_prefs",
      "pio_app_serial_poll",
      "pio_app_snapshot",
    ]);
    for (const allowedTool of APP_ONLY_SILENT_TOOLS) {
      expect(isSilentDispatchAllowed(allowedTool)).toBe(true);
    }

    const activitySpy = vi.fn();
    const workspaceSpy = vi.fn();
    portalEvents.on("agent_activity", activitySpy);
    portalEvents.on("workspace_state", workspaceSpy);

    try {
      for (const toolName of [
        "pio_app_poll_delta",
        "pio_app_snapshot",
        "pio_app_serial_poll",
      ] as const) {
        let observedStore: { activityId: string; targetProjectDir?: string } | undefined =
          { activityId: "sentinel" };

        const result = await mcpContext.run(
          { activityId: "outer-leaked-activity", targetProjectDir: projectDir },
          () =>
            dispatchAgyTool(
              toolName,
              projectDir,
              async () => {
                observedStore = mcpContext.getStore();
                return buildAgyToolResult({
                  text: "ok",
                  structuredContent: { unchanged: true, revision: 0 },
                });
              },
              { recordCommand: false, emitActivity: false },
            ),
        );

        expect(result.isError).toBeUndefined();
        expect(observedStore).toBeUndefined();
      }

      expect(
        fs.existsSync(
          path.join(projectDir, ".pio-mcp-workspace", "registry", "command_history.json"),
        ),
      ).toBe(false);
      expect(activitySpy).not.toHaveBeenCalled();
      expect(workspaceSpy).not.toHaveBeenCalled();
    } finally {
      portalEvents.off("agent_activity", activitySpy);
      portalEvents.off("workspace_state", workspaceSpy);
    }
  });

  it("enforces fail-closed recording, activity emission, and mcpContext.run on non-allowlisted tools even with suppression flags", async () => {
    const nonAllowlistedTools = [
      "pio_build",
      "pio_flash",
      "pio_clean",
      "pio_serial_monitor",
      "pio_serial_write",
      "pio_task_control",
      "pio_devices",
    ] as const;

    const activitySpy = vi.fn();
    const workspaceSpy = vi.fn();
    portalEvents.on("agent_activity", activitySpy);
    portalEvents.on("workspace_state", workspaceSpy);

    try {
      for (const toolName of nonAllowlistedTools) {
        expect(isSilentDispatchAllowed(toolName)).toBe(false);
        let seenActivityId: string | undefined;
        let ctxActivityId = "";

        const result = await dispatchAgyTool(
          toolName,
          projectDir,
          async (ctx) => {
            ctxActivityId = ctx.activityId;
            seenActivityId = mcpContext.getStore()?.activityId;
            return buildAgyToolResult({
              text: `${toolName} ok`,
              structuredContent: { ok: true },
            });
          },
          { recordCommand: false, emitActivity: false },
        );

        expect(result.isError).toBeUndefined();
        expect(seenActivityId).toBe(ctxActivityId);
        expect(seenActivityId).toBeTruthy();
      }

      const history = getCommandHistory(projectDir);
      expect(history).toHaveLength(nonAllowlistedTools.length);
      expect(history.map((entry) => entry.mcpToolName).sort()).toEqual(
        [...nonAllowlistedTools].sort(),
      );
      expect(activitySpy).toHaveBeenCalledTimes(nonAllowlistedTools.length * 2);
      expect(workspaceSpy).toHaveBeenCalledTimes(nonAllowlistedTools.length);
    } finally {
      portalEvents.off("agent_activity", activitySpy);
      portalEvents.off("workspace_state", workspaceSpy);
    }
  });
});

describe("src/agy/resources.ts", () => {
  let tempRoot: string;

  beforeEach(() => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "pio-agy-resources-"));
  });

  afterEach(() => {
    disablePolicyBypassMode();
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    fs.rmSync(tempRoot, { recursive: true, force: true });
  });

  it("returns CSP-clean placeholder HTML by default and respects PIO_AGY_APP_HTML_DIR live override", () => {
    expect(UI_URIS).toEqual({
      cockpit: "ui://pio-agy/cockpit/v1.html",
      serial: "ui://pio-agy/serial/v1.html",
      diagnostics: "ui://pio-agy/diagnostics/v1.html",
    });

    const originalStatSync = fs.statSync.bind(fs);
    const distSerialPath = path.resolve("apps", "dist", "serial.html");
    const statSpy = vi.spyOn(fs, "statSync").mockImplementation(((
      targetPath: fs.PathLike,
      options?: fs.StatSyncOptions,
    ) => {
      if (path.resolve(String(targetPath)) === distSerialPath) {
        const err = new Error(
          `ENOENT: no such file or directory, stat '${String(targetPath)}'`,
        ) as NodeJS.ErrnoException;
        err.code = "ENOENT";
        throw err;
      }
      return originalStatSync(targetPath, options as never);
    }) as typeof fs.statSync);

    const overrideDir = path.join(tempRoot, "apps-dist");
    try {
      const placeholder = loadAppHtml("serial");
      expect(placeholder.fromBundle).toBe(false);
      expect(placeholder.html).toMatch(/^<!doctype html>/i);
      expect(placeholder.html).not.toMatch(/https?:\/\//i);
      expect(placeholder.html).not.toMatch(/<script/i);

      fs.mkdirSync(overrideDir, { recursive: true });
      vi.stubEnv("PIO_AGY_APP_HTML_DIR", overrideDir);

      // Empty bundle file falls back cleanly to placeholder HTML.
      fs.writeFileSync(path.join(overrideDir, "serial.html"), "   ", "utf8");
      const emptySerial = loadAppHtml("serial");
      expect(emptySerial.fromBundle).toBe(false);
      expect(emptySerial.html).toContain("PIO Serial Monitor Workbench");
    } finally {
      statSpy.mockRestore();
    }

    fs.writeFileSync(
      path.join(overrideDir, "serial.html"),
      "<!doctype html><html><body>Live Serial Bundle</body></html>",
      "utf8",
    );
    const liveSerial = loadAppHtml("serial");
    expect(liveSerial.fromBundle).toBe(true);
    expect(liveSerial.html).toContain("Live Serial Bundle");

    // Prebuilt bundles resolve from disk when present without an active override.
    vi.unstubAllEnvs();
    for (const bundleName of ["cockpit", "diagnostics", "serial"] as const) {
      const distPath = path.resolve("apps", "dist", `${bundleName}.html`);
      const bundleResult = loadAppHtml(bundleName);
      expect(bundleResult.fromBundle).toBe(fs.existsSync(distPath));
      expect(bundleResult.html).toMatch(/^<!doctype html>/i);
    }
  });

  it("registers all 3 UI resources on McpServer with MCP App MIME type and strict CSP metadata", async () => {
    const server = new McpServer(
      { name: "test-agy-resources", version: "1.0.0" },
      { capabilities: { resources: {} } },
    );
    registerAgyResources(server);

    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "test-client", version: "1.0.0" });

    await server.connect(serverTransport);
    await client.connect(clientTransport);

    try {
      const listed = await client.listResources();
      const uris = listed.resources.map((r) => r.uri).sort();
      expect(uris).toEqual([
        UI_URIS.cockpit,
        UI_URIS.diagnostics,
        UI_URIS.serial,
      ]);

      for (const uri of uris) {
        const read = await client.readResource({ uri });
        expect(read.contents).toHaveLength(1);
        expect(read.contents[0]?.mimeType).toBe(RESOURCE_MIME_TYPE);
        expect(read.contents[0]?.text).toMatch(/^<!doctype html>/i);
        expect(read.contents[0]?._meta).toEqual({
          ui: { csp: {}, prefersBorder: false },
        });
      }
    } finally {
      await client.close();
      await server.close();
    }
  });
});

describe("src/agy/state/event-tracker.ts", () => {
  afterEach(() => {
    vi.useRealTimers();
    disablePolicyBypassMode();
  });

  it("maintains monotonic revision, dirty domain deltas, and bounded redacted log buffers", () => {
    const emitter = new EventEmitter();
    const tracker = createEventTracker({
      emitter,
      maxLinesPerTask: 3,
      maxBytesPerTask: 1024,
      autoStart: true,
    });

    try {
      expect(tracker.getRevision()).toBe(0);
      expect(tracker.getDelta(0)).toEqual({
        sinceRevision: 0,
        revision: 0,
        unchanged: true,
        dirty: {
          commands: false,
          hardware: false,
          spoolers: false,
          locks: false,
          workspaces: false,
          logs: false,
          activity: false,
        },
      });

      emitter.emit("build_log", {
        taskId: "task-1",
        logLine: "Connecting with OPENAI_API_KEY=sk-secret-key",
      });
      emitter.emit("build_log", { taskId: "task-1", logLine: "line-2" });
      emitter.emit("build_log", { taskId: "task-1", logLine: "line-3" });
      emitter.emit("build_log", { taskId: "task-1", logLine: "line-4" });
      emitter.emit("lock_state", { isLocked: true, sessionId: "sess-1" });
      emitter.emit("command_history_updated", { projectDir: "/tmp/proj" });

      expect(tracker.getRevision()).toBe(6);

      const logSlice = tracker.getLogLines("task-1");
      expect(logSlice.lines).toEqual(["line-2", "line-3", "line-4"]);
      expect(logSlice.droppedLines).toBe(1);
      expect(logSlice.nextCursor).toBe(4);

      const delta = tracker.getDelta(3);
      expect(delta.unchanged).toBe(false);
      expect(delta.revision).toBe(6);
      expect(delta.dirty).toEqual({
        commands: true,
        hardware: false,
        spoolers: false,
        locks: true,
        workspaces: false,
        logs: true,
        activity: false,
      });
      expect(delta.lockState).toMatchObject({
        isLocked: true,
        sessionId: "sess-1",
      });

      // Secret-redacted line was evicted or redacted if checked before eviction.
      emitter.emit("serial_log", {
        port: "/dev/cu.usbmodem101",
        taskId: "ser-1",
        data: "wifi_password=supersecret\nready\n",
      });
      expect(tracker.getLogLines("ser-1").lines).toEqual([
        "[REDACTED_SECRET]",
        "ready",
      ]);

      emitter.emit("build_clear", { taskId: "task-1" });
      expect(tracker.getLogLines("task-1").lines).toEqual([]);

      // Verify byte-based eviction enforces maxBytesPerTask (1024 bytes here).
      for (let i = 0; i < 10; i++) {
        emitter.emit("build_log", {
          taskId: "byte-task",
          logLine: `${i}:${"b".repeat(200)}`,
        });
      }
      const byteSlice = tracker.getLogLines("byte-task");
      expect(byteSlice.totalBytes).toBeLessThanOrEqual(1024);
      expect(byteSlice.droppedLines).toBeGreaterThan(0);
    } finally {
      tracker.dispose();
    }
  });

  it("runs lazy 15s hardware scan only while UI polling is active and auto-stops after idle", async () => {
    vi.useFakeTimers();
    const emitter = new EventEmitter();
    const mockDevices: SerialDevice[] = [
      {
        port: "/dev/cu.usbmodem101",
        description: "ESP32-S3",
        hwid: "USB VID:PID=303A:1001",
      },
    ];
    const deviceLister = vi.fn(async () => mockDevices);

    const tracker = createEventTracker({
      emitter,
      deviceLister,
      pollIntervalMs: 5_000,
      idleTimeoutMs: 15_000,
      autoStart: true,
    });

    try {
      // Idle before markUiPollActive() -> 0 scans.
      await vi.advanceTimersByTimeAsync(20_000);
      expect(deviceLister).not.toHaveBeenCalled();
      expect(tracker.isHardwareScanActive()).toBe(false);

      // UI starts polling at t = 0.
      tracker.markUiPollActive();
      expect(tracker.isHardwareScanActive()).toBe(true);

      await vi.advanceTimersByTimeAsync(5_000);
      expect(deviceLister).toHaveBeenCalledTimes(1);
      expect(tracker.getDevices()).toEqual(mockDevices);
      expect(tracker.getRevision()).toBe(1);

      await vi.advanceTimersByTimeAsync(5_000);
      expect(deviceLister).toHaveBeenCalledTimes(2);

      // At t = 15_000 ms (idle >= 15s), interval stops itself without polling again.
      await vi.advanceTimersByTimeAsync(5_000);
      expect(deviceLister).toHaveBeenCalledTimes(2);
      expect(tracker.isHardwareScanActive()).toBe(false);

      // Further time passes -> stays stopped.
      await vi.advanceTimersByTimeAsync(30_000);
      expect(deviceLister).toHaveBeenCalledTimes(2);
    } finally {
      tracker.dispose();
    }
  });

  it("isolates EventTracker markUiPollActive() and deviceLister from caller mcpContext and keeps revision steady on unchanged devices", async () => {
    vi.useFakeTimers();
    const emitter = new EventEmitter();
    const stableDevices: SerialDevice[] = [
      {
        port: "/dev/cu.usbmodem101",
        description: "ESP32-S3",
        hwid: "USB VID:PID=303A:1001",
      },
    ];
    const seenStores: Array<ReturnType<typeof mcpContext.getStore>> = [];
    const deviceLister = vi.fn(async () => {
      seenStores.push(mcpContext.getStore());
      return stableDevices;
    });

    const tracker = createEventTracker({
      emitter,
      deviceLister,
      autoStart: true,
    });

    try {
      mcpContext.run(
        { activityId: "leaked-id", targetProjectDir: "/tmp/leaked-proj" },
        () => {
          tracker.markUiPollActive();
        },
      );

      // Default pollIntervalMs is 15,000 ms; scan #1 updates devices -> rev 1.
      await vi.advanceTimersByTimeAsync(15_000);
      expect(deviceLister).toHaveBeenCalledTimes(1);
      expect(seenStores).toEqual([undefined]);
      expect(tracker.getRevision()).toBe(1);

      // Scan #2 at t = 30,000 ms runs before 30,000 ms idle cutoff only if UI renewed;
      // renew at t = 15s so scan #2 runs at t = 30s with unchanged devices -> revision stays 1.
      mcpContext.run(
        { activityId: "leaked-id-2", targetProjectDir: "/tmp/leaked-proj" },
        () => {
          tracker.markUiPollActive();
        },
      );
      await vi.advanceTimersByTimeAsync(15_000);
      expect(deviceLister).toHaveBeenCalledTimes(2);
      expect(seenStores).toEqual([undefined, undefined]);
      expect(tracker.getRevision()).toBe(1);

      // Without further renewal, default idleTimeoutMs = 30_000 stops scanning at t = 45s.
      await vi.advanceTimersByTimeAsync(15_000);
      expect(deviceLister).toHaveBeenCalledTimes(2);
      expect(tracker.isHardwareScanActive()).toBe(false);
    } finally {
      tracker.dispose();
    }
  });

  it("syncDiskState seeds baselines silently, detects cross-process changes, respects activeLogPath, and caps at 25 workspaces", () => {
    const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "pio-agy-sync-"));
    const tracker = createEventTracker();

    try {
      const registryPath = path.join(tempRoot, "workspaces.json");
      const wsA = path.join(tempRoot, "ws-a");
      const wsB = path.join(tempRoot, "ws-b");
      fs.mkdirSync(path.join(wsA, ".pio-mcp-workspace", "registry"), {
        recursive: true,
      });
      fs.mkdirSync(path.join(wsA, ".pio-mcp-workspace", "logs", "build"), {
        recursive: true,
      });
      fs.mkdirSync(path.join(wsB, ".pio-mcp-workspace", "registry"), {
        recursive: true,
      });

      const historyA = path.join(
        wsA,
        ".pio-mcp-workspace",
        "registry",
        "command_history.json",
      );
      const historyB = path.join(
        wsB,
        ".pio-mcp-workspace",
        "registry",
        "command_history.json",
      );
      const buildLogA = path.join(
        wsA,
        ".pio-mcp-workspace",
        "logs",
        "build",
        "run-1.log",
      );
      const otherLogA = path.join(
        wsA,
        ".pio-mcp-workspace",
        "logs",
        "build",
        "run-2.log",
      );

      fs.writeFileSync(registryPath, JSON.stringify([{ dir: wsA, timestamp: 1 }]), "utf8");
      fs.writeFileSync(historyA, "[]", "utf8");
      fs.writeFileSync(buildLogA, "init\n", "utf8");
      fs.writeFileSync(otherLogA, "other\n", "utf8");

      // 1. First observation seeds baselines without bumping revision.
      const seed = tracker.syncDiskState({
        workspaceDirs: [wsA],
        workspacesRegistryPath: registryPath,
        activeLogPath: buildLogA,
      });
      expect(seed).toEqual({
        commandsChanged: false,
        workspacesChanged: false,
        logsChanged: false,
        activeLogChanged: false,
        changedWorkspaceDirs: [],
      });
      expect(tracker.getRevision()).toBe(0);

      // 2. Idle repeat poll leaves revision at 0.
      const idle = tracker.syncDiskState({
        workspaceDirs: [wsA],
        workspacesRegistryPath: registryPath,
        activeLogPath: buildLogA,
      });
      expect(idle).toEqual({
        commandsChanged: false,
        workspacesChanged: false,
        logsChanged: false,
        activeLogChanged: false,
        changedWorkspaceDirs: [],
      });
      expect(tracker.getRevision()).toBe(0);

      // 3. Modifying command_history.json bumps revision with dirty.commands = true.
      fs.writeFileSync(
        historyA,
        JSON.stringify([{ id: "cmd-1", commandDesc: "pio run", timestamp: 100, status: "success", tasks: [] }]),
        "utf8",
      );
      const cmdRes = tracker.syncDiskState({
        workspaceDirs: [wsA],
        workspacesRegistryPath: registryPath,
        activeLogPath: buildLogA,
      });
      expect(cmdRes).toEqual({
        commandsChanged: true,
        workspacesChanged: false,
        logsChanged: false,
        activeLogChanged: false,
        changedWorkspaceDirs: [wsA],
      });
      expect(tracker.getRevision()).toBe(1);
      expect(tracker.getDelta(0).dirty).toMatchObject({
        commands: true,
        workspaces: false,
        logs: false,
      });

      // 4. Modifying .pio-mcp-workspace/logs/build/ bumps revision with dirty.logs = true.
      const logDirBuild = path.join(wsA, ".pio-mcp-workspace", "logs", "build");
      const newLogInBuild = path.join(logDirBuild, "run-3.log");
      fs.writeFileSync(newLogInBuild, "new log file\n", "utf8");
      const prevBuildDirStat = fs.statSync(logDirBuild);
      const bumpedMtime = new Date(prevBuildDirStat.mtimeMs + 2_000);
      fs.utimesSync(logDirBuild, bumpedMtime, bumpedMtime);

      const logsRes = tracker.syncDiskState({
        workspaceDirs: [wsA],
        workspacesRegistryPath: registryPath,
        activeLogPath: buildLogA,
      });
      expect(logsRes).toEqual({
        commandsChanged: false,
        workspacesChanged: false,
        logsChanged: true,
        activeLogChanged: false,
        changedWorkspaceDirs: [wsA],
      });
      expect(tracker.getRevision()).toBe(2);
      expect(tracker.getDelta(1).dirty.logs).toBe(true);

      // 5. Modifying workspaces.json + newly seen workspace with pre-existing command_history.json.
      fs.writeFileSync(
        historyB,
        JSON.stringify([{ id: "cmd-b1", commandDesc: "pio test", timestamp: 200, status: "success", tasks: [] }]),
        "utf8",
      );
      fs.writeFileSync(
        registryPath,
        JSON.stringify([
          { dir: wsA, timestamp: 1 },
          { dir: wsB, timestamp: 2 },
        ]),
        "utf8",
      );
      const wsRes = tracker.syncDiskState({
        workspaceDirs: [wsA, wsB],
        workspacesRegistryPath: registryPath,
        activeLogPath: buildLogA,
      });
      expect(wsRes).toEqual({
        commandsChanged: true,
        workspacesChanged: true,
        logsChanged: false,
        activeLogChanged: false,
        changedWorkspaceDirs: [wsB],
      });
      expect(tracker.getRevision()).toBe(3);
      expect(tracker.getDelta(2).dirty).toMatchObject({
        commands: true,
        workspaces: true,
      });

      // 6. Active log file appends set activeLogChanged = true without bumping revision;
      //    switching activeLogPath to a different file seeds baseline without spurious true.
      fs.appendFileSync(buildLogA, "appended line from cross process\n", "utf8");
      const activeChanged = tracker.syncDiskState({
        workspaceDirs: [wsA, wsB],
        workspacesRegistryPath: registryPath,
        activeLogPath: buildLogA,
      });
      expect(activeChanged).toEqual({
        commandsChanged: false,
        workspacesChanged: false,
        logsChanged: false,
        activeLogChanged: true,
        changedWorkspaceDirs: [],
      });
      expect(tracker.getRevision()).toBe(3);

      const switchedLog = tracker.syncDiskState({
        workspaceDirs: [wsA, wsB],
        workspacesRegistryPath: registryPath,
        activeLogPath: otherLogA,
      });
      expect(switchedLog.activeLogChanged).toBe(false);
      expect(tracker.getRevision()).toBe(3);

      // 7. Workspace cap (25): workspaces beyond index 24 are not stat-checked.
      expect(MAX_DISK_SYNC_WORKSPACES).toBe(25);
      const manyDirs: string[] = [];
      for (let i = 0; i < 28; i++) {
        const dir = path.join(tempRoot, `cap-ws-${i}`);
        fs.mkdirSync(path.join(dir, ".pio-mcp-workspace", "registry"), {
          recursive: true,
        });
        manyDirs.push(dir);
      }
      tracker.syncDiskState({ workspaceDirs: manyDirs });
      const revBeforeCapEdit = tracker.getRevision();
      fs.writeFileSync(
        path.join(
          manyDirs[26],
          ".pio-mcp-workspace",
          "registry",
          "command_history.json",
        ),
        JSON.stringify([{ id: "ignored-26" }]),
        "utf8",
      );
      const capEditRes = tracker.syncDiskState({ workspaceDirs: manyDirs });
      expect(capEditRes.commandsChanged).toBe(false);
      expect(tracker.getRevision()).toBe(revBeforeCapEdit);
    } finally {
      tracker.dispose();
      fs.rmSync(tempRoot, { recursive: true, force: true });
    }
  });
});

describe("src/agy/state/prefs-store.ts", () => {
  let tempRoot: string;

  beforeEach(() => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "pio-agy-prefs-"));
  });

  afterEach(() => {
    disablePolicyBypassMode();
    vi.unstubAllEnvs();
    fs.rmSync(tempRoot, { recursive: true, force: true });
  });

  it("resolves --plugin-data flags and atomically saves/reloads ui-prefs.json", () => {
    expect(resolvePluginDataDir(["--plugin-data=/tmp/custom-a"])).toBe(
      path.resolve("/tmp/custom-a"),
    );
    expect(resolvePluginDataDir(["--plugin-data", "/tmp/custom-b"])).toBe(
      path.resolve("/tmp/custom-b"),
    );

    vi.stubEnv("PIO_AGY_PLUGIN_DATA", "/tmp/custom-env");
    expect(resolvePluginDataDir([])).toBe(path.resolve("/tmp/custom-env"));

    const pluginDataDir = path.join(tempRoot, "plugin-data");
    const store1 = new PrefsStore(pluginDataDir);
    expect(store1.get()).toEqual({});

    const saved = store1.save({
      activeWorkspace: ALL_WORKSPACES_SCOPE,
      autoTrack: false,
      serialFilters: { "/dev/cu.usbmodem101": "ERROR|panic" },
    });
    expect(saved.activeWorkspace).toBe(ALL_WORKSPACES_SCOPE);
    expect(saved.autoTrack).toBe(false);
    expect(typeof saved.updatedAt).toBe("string");

    // Reload from fresh PrefsStore instance and verify no leftover temp files.
    const store2 = new PrefsStore(pluginDataDir);
    expect(store2.get()).toMatchObject({
      activeWorkspace: ALL_WORKSPACES_SCOPE,
      autoTrack: false,
      serialFilters: { "/dev/cu.usbmodem101": "ERROR|panic" },
    });
    const files = fs.readdirSync(pluginDataDir);
    expect(files).toEqual(["ui-prefs.json"]);
  });

  it("exports boot capture constants, persists defaultBootCaptureSeconds, and drops invalid out-of-range values gracefully on get()", () => {
    expect(DEFAULT_BOOT_CAPTURE_SECONDS).toBe(5);
    expect(MAX_BOOT_CAPTURE_SECONDS).toBe(60);

    const pluginDataDir = path.join(tempRoot, "boot-prefs");
    const store = new PrefsStore(pluginDataDir);

    for (const validValue of [0, 15, 60]) {
      const saved = store.save({ defaultBootCaptureSeconds: validValue });
      expect(saved.defaultBootCaptureSeconds).toBe(validValue);
      expect(new PrefsStore(pluginDataDir).get().defaultBootCaptureSeconds).toBe(
        validValue,
      );
    }

    for (const invalidValue of [-1, 61, "fast", null]) {
      fs.writeFileSync(
        store.filePath,
        JSON.stringify({
          activeWorkspace: ALL_WORKSPACES_SCOPE,
          defaultBootCaptureSeconds: invalidValue,
        }),
        "utf8",
      );
      const loaded = store.get();
      expect(loaded).toEqual({});
      expect(loaded.defaultBootCaptureSeconds).toBeUndefined();
    }
  });
});

describe("src/agy/index.ts", () => {
  let tempRoot: string;

  beforeEach(() => {
    disablePolicyBypassMode();
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "pio-agy-index-"));
  });

  afterEach(() => {
    disablePolicyBypassMode();
    fs.rmSync(tempRoot, { recursive: true, force: true });
  });

  it("does not enable policy bypass on import, resolves symlinked entrypoints, and boots cleanly", async () => {
    expect(isPolicyBypassEnabled()).toBe(false);

    const parsed = parseCliArgs(["--plugin-data=" + tempRoot, "--version"]);
    expect(parsed.pluginDataDir).toBe(path.resolve(tempRoot));
    expect(parsed.version).toBe(true);
    expect(parsed.help).toBe(false);

    const targetFile = path.join(tempRoot, "target.mjs");
    const linkFile = path.join(tempRoot, "symlink.mjs");
    fs.writeFileSync(targetFile, "// target", "utf8");
    fs.symlinkSync(targetFile, linkFile);
    expect(pathsReferToSameFile(linkFile, targetFile)).toBe(true);
    expect(pathsReferToSameFile(undefined, targetFile)).toBe(false);

    const ctx = createAgyServer({ pluginDataDir: tempRoot });
    try {
      expect(isPolicyBypassEnabled()).toBe(true);
      expect(ctx.pluginDataDir).toBe(path.resolve(tempRoot));

      const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
      const client = new Client({ name: "agy-boot-test", version: "1.0.0" });
      await ctx.server.connect(serverTransport);
      await client.connect(clientTransport);

      try {
        const serverVersion = client.getServerVersion();
        expect(serverVersion?.name).toBe("pio-antigravity");
        expect(serverVersion?.version).not.toBe("unknown");

        const resources = await client.listResources();
        expect(resources.resources).toHaveLength(3);
      } finally {
        await client.close();
      }
    } finally {
      await ctx.dispose();
    }
  });

  it("enforces strict isolation rule (no imports of dashboard.ts, api/server.ts, index.ts, or adapters)", () => {
    const agyRoot = path.resolve("src/agy");
    const collectTsFiles = (dir: string): string[] => {
      const entries = fs.readdirSync(dir, { withFileTypes: true });
      const files: string[] = [];
      for (const entry of entries) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          files.push(...collectTsFiles(full));
        } else if (entry.name.endsWith(".ts")) {
          files.push(full);
        }
      }
      return files;
    };

    const tsFiles = collectTsFiles(agyRoot);
    expect(tsFiles.length).toBeGreaterThanOrEqual(6);

    const forbiddenImportPattern =
      /from\s+["'][^"']*(?:core\/dashboard|api\/server|\/adapters\/|\.\.\/index\.js|\.\.\/\.\.\/index\.js)["']/;

    for (const file of tsFiles) {
      const content = fs.readFileSync(file, "utf8");
      expect(content, `Forbidden import in ${file}`).not.toMatch(
        forbiddenImportPattern,
      );
      if (file.endsWith(path.join("tools", "advanced.ts"))) {
        expect(content, `Forbidden run-target import in ${file}`).not.toMatch(
          /from\s+["'][^"']*tools\/run-target(?:\.js|\.ts)?["']/,
        );
      }
    }
  });
});
