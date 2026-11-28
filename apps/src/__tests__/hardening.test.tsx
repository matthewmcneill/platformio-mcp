/**
 * Frontend Concurrency, Capability-Gating & XSS Hardening Suite
 * Stress-tests `RpcQueue` (28 mixed tasks, <=4 total / <=2 background concurrency,
 * interactive priority, and error slot recovery), `createDeltaPoller` (single-flight
 * coalescing, 500ms -> 4000ms idle backoff, visibility pause/resume, and stop cleanup),
 * global-surface capability gating and `toggle-aux-pane` fallbacks across `CockpitApp`,
 * `SerialApp`, and all 5 capability-gated `DiagnosticsApp` views, plus XSS injection
 * resistance across Cockpit logs, Serial output streams, and Diagnostics payloads.
 *
 * Provides:
 * - Vitest jsdom hardening suite for `apps/src/**`.
 */

import "@testing-library/jest-dom/vitest";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import type {
  CallToolResult,
  JSONRPCMessage,
} from "@modelcontextprotocol/sdk/types.js";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CockpitApp } from "../cockpit/CockpitApp";
import { DiagnosticsApp } from "../diagnostics/DiagnosticsApp";
import { SerialApp } from "../serial/SerialApp";
import {
  ACTIVE_POLL_INTERVAL_MS,
  IDLE_BACKOFF_THRESHOLD,
  IDLE_POLL_INTERVAL_MS,
  MAX_BACKGROUND_IN_FLIGHT,
  MAX_IN_FLIGHT,
  RpcQueue,
  createDeltaPoller,
  type VisibilityDocumentRef,
} from "../shared/bridge";

const XSS_SCRIPT = "<script>alert(1)</script>";
const XSS_IMG = "<img src=x onerror=alert(1)>";
const XSS_JS_URI = "javascript:alert(1)";

interface RecordedToolCall {
  name: string;
  arguments: Record<string, unknown>;
}

interface RecordedAuxPaneRequest {
  tabType?: string;
  uri?: string;
}

interface MockHostHandlers {
  hostCapabilities?: Record<string, unknown>;
  hostContext?: Record<string, unknown>;
  onToolCall?: (
    name: string,
    args: Record<string, unknown>,
  ) => Promise<Record<string, unknown>> | Record<string, unknown>;
  onToggleAuxPane?: (
    params: RecordedAuxPaneRequest,
  ) =>
    | Promise<{
        result?: Record<string, unknown>;
        error?: { code: number; message: string };
      }>
    | {
        result?: Record<string, unknown>;
        error?: { code: number; message: string };
      };
}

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

class MockVisibilityDocument implements VisibilityDocumentRef {
  visibilityState: DocumentVisibilityState = "visible";
  private readonly listeners = new Set<EventListenerOrEventListenerObject>();

  addEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject | null,
  ): void {
    if (type === "visibilitychange" && listener) {
      this.listeners.add(listener);
    }
  }

  removeEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject | null,
  ): void {
    if (type === "visibilitychange" && listener) {
      this.listeners.delete(listener);
    }
  }

  setVisibility(state: DocumentVisibilityState): void {
    this.visibilityState = state;
    const event = new Event("visibilitychange");
    for (const listener of this.listeners) {
      if (typeof listener === "function") {
        listener(event);
      } else {
        listener.handleEvent(event);
      }
    }
  }

  listenerCount(): number {
    return this.listeners.size;
  }
}

function createMockHostTransport(handlers: MockHostHandlers = {}) {
  const toolCalls: RecordedToolCall[] = [];
  const auxPaneRequests: RecordedAuxPaneRequest[] = [];
  const messageRequests: Record<string, unknown>[] = [];
  const modelContextRequests: Record<string, unknown>[] = [];

  const transport: Transport = {
    async start() {},
    async close() {},
    async send(message: JSONRPCMessage) {
      if (!("id" in message) || !("method" in message)) {
        return;
      }

      if (message.method === "ui/initialize") {
        queueMicrotask(() => {
          transport.onmessage?.({
            jsonrpc: "2.0",
            id: message.id,
            result: {
              protocolVersion: "2026-01-26",
              hostInfo: { name: "antigravity-hardening-test", version: "1.0.0" },
              hostCapabilities: handlers.hostCapabilities ?? {
                serverTools: {},
                message: { text: {} },
                updateModelContext: {},
              },
              hostContext: handlers.hostContext ?? {
                theme: "dark",
                styles: {
                  variables: {
                    "--color-background-primary": "#0d1117",
                  },
                },
              },
            },
          } as JSONRPCMessage);
        });
        return;
      }

      if (message.method === "tools/call") {
        const params = (message.params ?? {}) as {
          name: string;
          arguments?: Record<string, unknown>;
        };
        const args = params.arguments ?? {};
        toolCalls.push({ name: params.name, arguments: args });

        Promise.resolve(
          handlers.onToolCall
            ? handlers.onToolCall(params.name, args)
            : { content: [], structuredContent: {} },
        )
          .then((result) => {
            transport.onmessage?.({
              jsonrpc: "2.0",
              id: message.id,
              result,
            } as JSONRPCMessage);
          })
          .catch((err: unknown) => {
            transport.onmessage?.({
              jsonrpc: "2.0",
              id: message.id,
              error: {
                code: -32000,
                message: err instanceof Error ? err.message : String(err),
              },
            } as JSONRPCMessage);
          });
        return;
      }

      if (message.method === "com.google.antigravity/toggle-aux-pane") {
        const params = (message.params ?? {}) as RecordedAuxPaneRequest;
        auxPaneRequests.push(params);

        Promise.resolve(
          handlers.onToggleAuxPane
            ? handlers.onToggleAuxPane(params)
            : { result: { isError: false } },
        ).then((outcome) => {
          if (outcome.error) {
            transport.onmessage?.({
              jsonrpc: "2.0",
              id: message.id,
              error: outcome.error,
            } as JSONRPCMessage);
          } else {
            transport.onmessage?.({
              jsonrpc: "2.0",
              id: message.id,
              result: outcome.result ?? { isError: false },
            } as JSONRPCMessage);
          }
        });
        return;
      }

      if (message.method === "ui/update-model-context") {
        modelContextRequests.push((message.params ?? {}) as Record<string, unknown>);
        transport.onmessage?.({
          jsonrpc: "2.0",
          id: message.id,
          result: {},
        } as JSONRPCMessage);
        return;
      }

      if (message.method === "ui/message") {
        messageRequests.push((message.params ?? {}) as Record<string, unknown>);
        transport.onmessage?.({
          jsonrpc: "2.0",
          id: message.id,
          result: {},
        } as JSONRPCMessage);
      }
    },
  };

  const emitToolResult = (result: Record<string, unknown>) => {
    transport.onmessage?.({
      jsonrpc: "2.0",
      method: "ui/notifications/tool-result",
      params: result,
    } as JSONRPCMessage);
  };

  return {
    transport,
    toolCalls,
    auxPaneRequests,
    messageRequests,
    modelContextRequests,
    emitToolResult,
  };
}

function assertNoDomXss(container: HTMLElement): void {
  expect(container.querySelectorAll("script")).toHaveLength(0);
  expect(container.querySelectorAll("img")).toHaveLength(0);
  expect(container.querySelectorAll("[onerror]")).toHaveLength(0);
  expect(container.querySelectorAll("a[href^='javascript:']")).toHaveLength(0);
  expect(container.querySelectorAll("iframe, object, embed")).toHaveLength(0);
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  document.documentElement.removeAttribute("data-theme");
  document.documentElement.style.cssText = "";
});

describe("RpcQueue & createDeltaPoller concurrency stress", () => {
  it("enforces <=4 total and <=2 background concurrency across 28 mixed tasks with interactive priority and error slot recovery", async () => {
    expect(MAX_IN_FLIGHT).toBe(4);
    expect(MAX_BACKGROUND_IN_FLIGHT).toBe(2);

    const queue = new RpcQueue();
    let inFlight = 0;
    let backgroundInFlight = 0;
    let peakInFlight = 0;
    let peakBackgroundInFlight = 0;
    const startedOrder: string[] = [];

    const bgGates = Array.from({ length: 14 }, () => createDeferred<string>());
    const intGates = Array.from({ length: 12 }, () => createDeferred<string>());

    const promises: Promise<unknown>[] = [];

    // 1. Enqueue 6 initial background tasks (only 2 may start immediately).
    for (let i = 0; i < 6; i += 1) {
      const idx = i;
      promises.push(
        queue.enqueueBackground(async () => {
          inFlight += 1;
          backgroundInFlight += 1;
          peakInFlight = Math.max(peakInFlight, inFlight);
          peakBackgroundInFlight = Math.max(
            peakBackgroundInFlight,
            backgroundInFlight,
          );
          expect(inFlight).toBeLessThanOrEqual(4);
          expect(backgroundInFlight).toBeLessThanOrEqual(2);
          startedOrder.push(`bg-${idx}`);
          try {
            return await bgGates[idx].promise;
          } finally {
            backgroundInFlight -= 1;
            inFlight -= 1;
          }
        }),
      );
    }

    // 2. Enqueue a synchronous-throwing background task and async-rejecting interactive task.
    promises.push(
      queue.enqueueBackground(() => {
        startedOrder.push("bg-sync-throw");
        throw new Error("sync-bg-boom");
      }),
    );

    // 3. Enqueue 12 interactive tasks + 8 more background tasks (total 28 tasks).
    for (let i = 0; i < 12; i += 1) {
      const idx = i;
      promises.push(
        queue.enqueueInteractive(async () => {
          inFlight += 1;
          peakInFlight = Math.max(peakInFlight, inFlight);
          expect(inFlight).toBeLessThanOrEqual(4);
          startedOrder.push(`int-${idx}`);
          try {
            return await intGates[idx].promise;
          } finally {
            inFlight -= 1;
          }
        }),
      );
    }

    for (let i = 6; i < 14; i += 1) {
      const idx = i;
      promises.push(
        queue.enqueueBackground(async () => {
          inFlight += 1;
          backgroundInFlight += 1;
          peakInFlight = Math.max(peakInFlight, inFlight);
          peakBackgroundInFlight = Math.max(
            peakBackgroundInFlight,
            backgroundInFlight,
          );
          expect(inFlight).toBeLessThanOrEqual(4);
          expect(backgroundInFlight).toBeLessThanOrEqual(2);
          startedOrder.push(`bg-${idx}`);
          try {
            return await bgGates[idx].promise;
          } finally {
            backgroundInFlight -= 1;
            inFlight -= 1;
          }
        }),
      );
    }

    promises.push(
      queue.enqueueBackground(async () => {
        startedOrder.push("bg-async-reject");
        return Promise.reject(new Error("async-bg-boom"));
      }),
    );

    // At launch: bg-0, bg-1, int-0, int-1 are running (4 total, 2 background).
    expect(startedOrder).toEqual(["bg-0", "bg-1", "int-0", "int-1"]);
    expect(queue.getStats()).toEqual({
      inFlight: 4,
      backgroundInFlight: 2,
      queuedInteractive: 10,
      queuedBackground: 14,
    });

    // Resolve all interactive tasks (with int-3 rejecting to test interactive slot recovery).
    for (let i = 0; i < 12; i += 1) {
      if (i === 3) {
        intGates[i].reject(new Error("async-int-boom"));
      } else {
        intGates[i].resolve(`int-ok-${i}`);
      }
      await Promise.resolve();
      await Promise.resolve();
    }

    // All 12 interactive tasks MUST have started BEFORE bg-2..bg-13 drain!
    const lastInteractiveIdx = startedOrder.indexOf("int-11");
    expect(lastInteractiveIdx).toBeGreaterThan(-1);
    const firstQueuedBgIdx = startedOrder.indexOf("bg-2");
    if (firstQueuedBgIdx !== -1) {
      expect(lastInteractiveIdx).toBeLessThan(firstQueuedBgIdx);
    }

    // Resolve remaining background gates while observing concurrency ceilings.
    for (let i = 0; i < 14; i += 1) {
      bgGates[i].resolve(`bg-ok-${i}`);
      await Promise.resolve();
      await Promise.resolve();
    }

    const settled = await Promise.allSettled(promises);
    expect(settled).toHaveLength(28);
    expect(
      settled.filter((entry) => entry.status === "rejected"),
    ).toHaveLength(3);
    expect(
      settled.filter((entry) => entry.status === "fulfilled"),
    ).toHaveLength(25);

    expect(peakInFlight).toBe(4);
    expect(peakBackgroundInFlight).toBe(2);
    expect(startedOrder).toHaveLength(28);
    expect(queue.getStats()).toEqual({
      inFlight: 0,
      backgroundInFlight: 0,
      queuedInteractive: 0,
      queuedBackground: 0,
    });
  });

  it("enforces createDeltaPoller single-flight coalescing, 500ms -> 4000ms idle backoff, hidden pause + visible catch-up, and stop cleanup", async () => {
    vi.useFakeTimers();
    const queue = new RpcQueue();
    const doc = new MockVisibilityDocument();

    let activeGate: ReturnType<typeof createDeferred<CallToolResult>> | null =
      null;
    const observedDeltas: Array<{ unchanged: boolean; revision: number }> = [];

    const callServerTool = vi.fn((): Promise<CallToolResult> => {
      if (activeGate) {
        const g = activeGate;
        activeGate = null;
        return g.promise;
      }
      return Promise.resolve({
        content: [{ type: "text", text: "poll" }],
        structuredContent: { unchanged: true, revision: 1 },
      });
    });

    const poller = createDeltaPoller({
      app: { callServerTool },
      queue,
      documentRef: doc,
      getParams: () => ({ sinceRevision: 1 }),
      onDelta: (delta) => {
        observedDeltas.push({ unchanged: delta.unchanged, revision: delta.revision });
      },
    });

    poller.start();
    expect(doc.listenerCount()).toBe(1);
    expect(poller.getState().intervalMs).toBe(ACTIVE_POLL_INTERVAL_MS);

    // 6 consecutive unchanged polls -> 4,000 ms idle backoff.
    for (let i = 0; i < IDLE_BACKOFF_THRESHOLD; i += 1) {
      await vi.advanceTimersByTimeAsync(ACTIVE_POLL_INTERVAL_MS);
    }
    expect(callServerTool).toHaveBeenCalledTimes(6);
    expect(poller.getState().intervalMs).toBe(IDLE_POLL_INTERVAL_MS);

    // Start poll #7 with an open deferred gate, then flood triggerNow() 3 times -> single coalesced follow-up.
    const gate7 = createDeferred<CallToolResult>();
    activeGate = gate7;
    await vi.advanceTimersByTimeAsync(IDLE_POLL_INTERVAL_MS);
    expect(callServerTool).toHaveBeenCalledTimes(7);
    expect(poller.getState().inFlight).toBe(true);

    const coalescedGate = createDeferred<CallToolResult>();
    const t1 = poller.triggerNow();
    const t2 = poller.triggerNow();
    const t3 = poller.triggerNow();
    expect(callServerTool).toHaveBeenCalledTimes(7);

    activeGate = coalescedGate;
    gate7.resolve({
      content: [{ type: "text", text: "idle" }],
      structuredContent: { unchanged: true, revision: 1 },
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(callServerTool).toHaveBeenCalledTimes(8);

    // Returning unchanged: false resets interval back to 500 ms.
    coalescedGate.resolve({
      content: [{ type: "text", text: "delta" }],
      structuredContent: { unchanged: false, revision: 2 },
    });
    await Promise.all([t1, t2, t3]);
    expect(poller.getState().intervalMs).toBe(ACTIVE_POLL_INTERVAL_MS);
    expect(observedDeltas.some((d) => !d.unchanged && d.revision === 2)).toBe(
      true,
    );

    // Hidden document pauses polling completely across 30s.
    doc.setVisibility("hidden");
    await vi.advanceTimersByTimeAsync(30_000);
    expect(callServerTool).toHaveBeenCalledTimes(8);

    // Visible transition fires immediate catch-up poll without waiting 500 ms.
    doc.setVisibility("visible");
    await vi.advanceTimersByTimeAsync(0);
    expect(callServerTool).toHaveBeenCalledTimes(9);

    // stop() removes visibilitychange listener and prevents future polls.
    poller.stop();
    expect(doc.listenerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(callServerTool).toHaveBeenCalledTimes(9);
  });
});

describe("Global surface capability gating & toggle-aux-pane fallbacks across all 3 apps", () => {
  it("CockpitApp enforces global surface and falls back to pio_app_read_log_tail on isError and -32601", async () => {
    let auxMode: "isError" | "methodNotFound" = "isError";
    const host = createMockHostTransport({
      hostCapabilities: { serverTools: {} },
      onToggleAuxPane: () =>
        auxMode === "isError"
          ? { result: { isError: true } }
          : { error: { code: -32601, message: "Method not found" } },
      onToolCall: (name) => {
        if (name === "pio_app_snapshot") {
          return {
            content: [{ type: "text", text: "Snapshot ready" }],
            structuredContent: {
              activeProjectDir: "/Users/dev/esp32-sensor",
              workspaces: ["/Users/dev/esp32-sensor"],
              devices: [
                {
                  port: "/dev/cu.usbmodem101",
                  description: "ESP32-S3",
                  hwid: "USB VID:PID=303A:1001",
                },
              ],
              commands: [
                {
                  id: "cmd-1",
                  commandDesc: "MCP Tool: pio_build",
                  timestamp: 1700000000000,
                  status: "success",
                  source: "agent",
                  tasks: [
                    {
                      taskId: "task-1",
                      type: "build",
                      status: "success",
                      logPaths: [
                        "/Users/dev/esp32-sensor/.pio-mcp-workspace/logs/build-99.log",
                      ],
                    },
                  ],
                },
              ],
              spoolers: {
                "/dev/cu.usbmodem101": {
                  baudRate: 115200,
                  environment: "esp32s3",
                  spoolLogPath:
                    "/Users/dev/esp32-sensor/.pio-mcp-workspace/logs/spool-99.log",
                },
              },
              lockState: { isLocked: false },
              prefs: { activeWorkspace: "/Users/dev/esp32-sensor", autoTrack: true },
              revision: 1,
            },
          };
        }
        if (name === "pio_app_serial_poll") {
          return {
            content: [{ type: "text", text: "Status" }],
            structuredContent: {
              action: "status",
              sessions: [
                {
                  sessionId: "ser-99",
                  projectDir: "/Users/dev/esp32-sensor",
                  path: "/dev/cu.usbmodem101",
                  baudRate: 115200,
                  startedAt: "2026-11-26T00:00:00.000Z",
                  state: "stopped",
                  spoolLogPath:
                    "/Users/dev/esp32-sensor/.pio-mcp-workspace/logs/spool-99.log",
                },
              ],
            },
          };
        }
        if (name === "pio_app_read_log_tail") {
          return {
            content: [{ type: "text", text: "Tail ready" }],
            structuredContent: {
              logPath:
                auxMode === "isError"
                  ? "/Users/dev/esp32-sensor/.pio-mcp-workspace/logs/build-99.log"
                  : "/Users/dev/esp32-sensor/.pio-mcp-workspace/logs/spool-99.log",
              text:
                auxMode === "isError"
                  ? "Build tail line 1"
                  : "Spool tail line 1",
              bytesReturned: 17,
              truncated: false,
            },
          };
        }
        return {
          content: [{ type: "text", text: "unchanged" }],
          structuredContent: { unchanged: true, revision: 1 },
        };
      },
    });

    const { container } = render(
      <CockpitApp
        transport={host.transport}
        autoResize={false}
        pollActiveIntervalMs={60_000}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText("Global")).toBeInTheDocument();
      const tasksPanel = document.getElementById("cockpit-panel-tasks")!;
      expect(within(tasksPanel).getByText("MCP Tool: pio_build")).toBeInTheDocument();
      const logsPanel = document.getElementById("cockpit-panel-logs");
      expect(logsPanel?.textContent).toContain("Build tail line 1");
    });

    expect(container.querySelector("main")).toHaveAttribute(
      "data-surface",
      "global",
    );
    expect(
      screen.queryByRole("button", { name: /Attach|Ask Agent|Investigate|Bind Target/i }),
    ).toBeNull();
    expect(
      host.toolCalls.filter((c) => c.name === "pio_app_read_log_tail"),
    ).toHaveLength(1);

    // 1. Open Full Log when toggle-aux-pane returns isError: true -> drawer fallback.
    fireEvent.click(screen.getByRole("button", { name: "Open Full Log" }));
    await waitFor(() => {
      const drawer = screen.getByLabelText("Full Log Tail Drawer");
      expect(within(drawer).getByText("Build tail line 1")).toBeInTheDocument();
    });
    expect(host.auxPaneRequests).toHaveLength(1);
    expect(
      host.toolCalls.filter((c) => c.name === "pio_app_read_log_tail"),
    ).toHaveLength(2);

    fireEvent.click(screen.getByRole("button", { name: "Close" }));

    // 2. Inspect Spool Log when toggle-aux-pane rejects with -32601 -> drawer fallback.
    auxMode = "methodNotFound";
    fireEvent.click(screen.getByRole("button", { name: "Inspect Spool Log" }));
    await waitFor(() => {
      const drawer = screen.getByLabelText("Full Log Tail Drawer");
      expect(within(drawer).getByText("Spool tail line 1")).toBeInTheDocument();
    });
    expect(host.auxPaneRequests).toHaveLength(2);
    expect(
      host.toolCalls.filter((c) => c.name === "pio_app_read_log_tail"),
    ).toHaveLength(3);
    expect(host.messageRequests).toHaveLength(0);
    expect(host.modelContextRequests).toHaveLength(0);
  });

  it("SerialApp hides Attach Lines / Ask Agent on global surface and falls back to pio_app_read_log_tail spool drawer", async () => {
    let auxMode: "isError" | "methodNotFound" = "isError";
    const spoolPath =
      "/Users/dev/esp32-sensor/.pio-mcp-workspace/logs/serial-ser-1.log";

    const host = createMockHostTransport({
      hostCapabilities: { serverTools: {} },
      onToggleAuxPane: () =>
        auxMode === "isError"
          ? { result: { isError: true } }
          : { error: { code: -32601, message: "Method not found" } },
      onToolCall: (name, args) => {
        if (name === "pio_app_snapshot") {
          return {
            content: [{ type: "text", text: "Snapshot" }],
            structuredContent: {
              activeProjectDir: "/Users/dev/esp32-sensor",
              devices: [
                {
                  port: "/dev/cu.usbmodem101",
                  description: "ESP32-S3",
                  hwid: "USB VID:PID=303A:1001",
                },
              ],
              spoolers: {},
              prefs: { serialFilters: {} },
              revision: 1,
            },
          };
        }
        if (name === "pio_app_serial_poll") {
          if (args.action === "status") {
            return {
              content: [{ type: "text", text: "Status" }],
              structuredContent: {
                action: "status",
                sessions: [
                  {
                    sessionId: "ser-1",
                    projectDir: "/Users/dev/esp32-sensor",
                    path: "/dev/cu.usbmodem101",
                    baudRate: 115200,
                    startedAt: "2026-11-26T00:00:00.000Z",
                    state: "open",
                    spoolLogPath: spoolPath,
                  },
                ],
              },
            };
          }
          return {
            content: [{ type: "text", text: "Read" }],
            structuredContent: {
              action: "read",
              sessionId: "ser-1",
              lines: ["BOOT_READY"],
              nextCursor: 1,
            },
          };
        }
        if (name === "pio_app_read_log_tail") {
          return {
            content: [{ type: "text", text: "Spool tail" }],
            structuredContent: {
              logPath: spoolPath,
              text: "Spool line A\nSpool line B",
              bytesReturned: 25,
              truncated: false,
            },
          };
        }
        return {
          content: [{ type: "text", text: "unchanged" }],
          structuredContent: { unchanged: true, revision: 1 },
        };
      },
    });

    const { container } = render(
      <SerialApp
        transport={host.transport}
        autoResize={false}
        pollActiveIntervalMs={60_000}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText("BOOT_READY")).toBeInTheDocument();
    });

    expect(container.querySelector("main")).toHaveAttribute(
      "data-surface",
      "global",
    );
    expect(screen.queryByRole("button", { name: "Attach Lines" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Ask Agent" })).toBeNull();
    expect(
      screen.getByRole("button", { name: "Decode Backtrace" }),
    ).toBeInTheDocument();

    // Open Spool File -> toggle-aux-pane isError: true -> pio_app_read_log_tail drawer.
    fireEvent.click(screen.getByRole("button", { name: "Open Spool File" }));
    await waitFor(() => {
      const drawer = screen.getByLabelText("Spool Log Tail Drawer");
      expect(within(drawer).getByText(spoolPath)).toBeInTheDocument();
      expect(within(drawer).getByText("Spool line A")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    auxMode = "methodNotFound";

    fireEvent.click(screen.getByRole("button", { name: "Open Spool File" }));
    await waitFor(() => {
      expect(screen.getByLabelText("Spool Log Tail Drawer")).toBeInTheDocument();
    });
    expect(
      host.toolCalls.filter((c) => c.name === "pio_app_read_log_tail"),
    ).toHaveLength(2);
    expect(host.messageRequests).toHaveLength(0);
    expect(host.modelContextRequests).toHaveLength(0);
  });

  it("DiagnosticsApp hides message/context actions on global surface and shows copyable path fallback across backtrace, partition, pin-audit, pipeline, and devices", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });

    let toggleIndex = 0;
    const host = createMockHostTransport({
      hostCapabilities: { serverTools: {} },
      onToggleAuxPane: () => {
        toggleIndex += 1;
        return toggleIndex % 2 === 1
          ? { result: { isError: true } }
          : { error: { code: -32601, message: "Method not found" } };
      },
    });

    render(<DiagnosticsApp transport={host.transport} autoResize={false} />);

    // 1. Backtrace view
    act(() => {
      host.emitToolResult({
        content: [{ type: "text", text: "Backtrace" }],
        structuredContent: {
          widget: "backtrace",
          mode: "backtrace",
          ok: true,
          projectDir: "/Users/dev/esp32-sensor",
          environment: "esp32s3",
          causes: ["LoadProhibited"],
          resetReasons: [],
          frames: [
            {
              address: "0x400d1234",
              role: "backtrace",
              frame: 0,
              function: "sensor_read",
              file: "/Users/dev/esp32-sensor/src/sensor.cpp",
              line: 88,
              resolved: true,
              inlined: [],
            },
          ],
        },
      });
    });

    await waitFor(() => {
      expect(screen.getByTestId("backtrace-view")).toBeInTheDocument();
    });
    expect(screen.getByText("Global Surface")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Attach Frame" })).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Investigate in Background" }),
    ).toBeNull();

    fireEvent.click(
      screen.getByRole("button", {
        name: "/Users/dev/esp32-sensor/src/sensor.cpp:88",
      }),
    );
    await waitFor(() => {
      const fb = screen.getByLabelText("Copyable File Location Fallback");
      expect(
        within(fb).getByText("/Users/dev/esp32-sensor/src/sensor.cpp:88"),
      ).toBeInTheDocument();
    });

    // 2. Partition view
    act(() => {
      host.emitToolResult({
        content: [{ type: "text", text: "Partition" }],
        structuredContent: {
          widget: "partition",
          mode: "offline",
          ok: false,
          projectDir: "/Users/dev/esp32-sensor",
          environment: "esp32s3",
          error_count: 1,
          warning_count: 0,
          partitions: [],
          issues: [
            {
              severity: "error",
              code: "app_too_big",
              message: "App too big",
              fix: "Shrink binary",
            },
          ],
          artifacts: {
            table: { path: "/Users/dev/esp32-sensor/partitions.csv", size: 256 },
          },
        },
      });
    });

    await waitFor(() => {
      expect(screen.getByTestId("partition-view")).toBeInTheDocument();
    });
    expect(screen.getByText("Global Surface")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Ask Agent to Fix Partition" }),
    ).toBeNull();

    fireEvent.click(
      screen.getByRole("button", {
        name: "/Users/dev/esp32-sensor/partitions.csv",
      }),
    );
    await waitFor(() => {
      const fb = screen.getByLabelText("Copyable File Location Fallback");
      expect(
        within(fb).getByText("/Users/dev/esp32-sensor/partitions.csv"),
      ).toBeInTheDocument();
    });

    // 3. Pin Audit view
    act(() => {
      host.emitToolResult({
        content: [{ type: "text", text: "Pin audit" }],
        structuredContent: {
          widget: "pin-audit",
          projectDir: "/Users/dev/esp32-sensor",
          environment: "esp32dev",
          boardId: "esp32dev",
          findingCount: 1,
          findings: [
            {
              pin: 6,
              severity: "high",
              reason: "Flash SPI pin",
              recommendation: "Use GPIO25",
              saferAlternatives: [25],
              file: "src/pins.cpp",
              line: 14,
            },
          ],
        },
      });
    });

    await waitFor(() => {
      expect(screen.getByTestId("pin-audit-view")).toBeInTheDocument();
    });
    expect(screen.getByText("Global Surface")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Swap to Safe GPIO" }),
    ).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "src/pins.cpp:14" }));
    await waitFor(() => {
      const fb = screen.getByLabelText("Copyable File Location Fallback");
      expect(
        within(fb).getByText("/Users/dev/esp32-sensor/src/pins.cpp:14"),
      ).toBeInTheDocument();
    });

    // 4. Pipeline view
    act(() => {
      host.emitToolResult({
        content: [{ type: "text", text: "Build failed" }],
        structuredContent: {
          widget: "pipeline",
          operation: "build",
          projectDir: "/Users/dev/esp32-sensor",
          environment: "esp32s3",
          success: false,
          structuredErrors: [
            {
              category: "syntax",
              message: "missing semicolon",
              file: "src/main.cpp",
              line: 42,
              raw: "src/main.cpp:42: error",
            },
          ],
          diagnostic: {
            stage: "build",
            severity: "error",
            summary: "Compilation failed",
            recommendedAction: "Fix syntax",
          },
        },
      });
    });

    await waitFor(() => {
      expect(screen.getByTestId("pipeline-view")).toBeInTheDocument();
    });
    expect(screen.getByText("Global Surface")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Attach Diagnostic" }),
    ).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Ask Agent to Fix" }),
    ).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "src/main.cpp:42" }));
    await waitFor(() => {
      const fb = screen.getByLabelText("Copyable File Location Fallback");
      expect(
        within(fb).getByText("/Users/dev/esp32-sensor/src/main.cpp:42"),
      ).toBeInTheDocument();
    });

    // 5. Devices view
    act(() => {
      host.emitToolResult({
        content: [{ type: "text", text: "Devices" }],
        structuredContent: {
          widget: "devices",
          count: 1,
          projectDir: "/Users/dev/esp32-sensor",
          devices: [
            {
              port: "/dev/cu.usbmodem101",
              description: "ESP32-S3",
              hwid: "USB VID:PID=303A:1001",
            },
          ],
          spoolers: {
            "/dev/cu.usbmodem101": {
              baudRate: 115200,
              logFile: "/Users/dev/esp32-sensor/.pio-mcp-workspace/logs/monitor.log",
            },
          },
          lockState: { isLocked: false },
        },
      });
    });

    await waitFor(() => {
      expect(screen.getByTestId("devices-view")).toBeInTheDocument();
    });
    expect(screen.getByText("Global Surface")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Bind Target to Chat" }),
    ).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Investigate Port" }),
    ).toBeNull();

    fireEvent.click(
      screen.getByRole("button", {
        name: "/Users/dev/esp32-sensor/.pio-mcp-workspace/logs/monitor.log",
      }),
    );
    await waitFor(() => {
      const fb = screen.getByLabelText("Copyable File Location Fallback");
      expect(
        within(fb).getByText(
          "/Users/dev/esp32-sensor/.pio-mcp-workspace/logs/monitor.log",
        ),
      ).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: "Copy Path" }));
    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith(
        "/Users/dev/esp32-sensor/.pio-mcp-workspace/logs/monitor.log",
      );
      expect(screen.getByRole("button", { name: "Copied" })).toBeInTheDocument();
    });

    expect(host.messageRequests).toHaveLength(0);
    expect(host.modelContextRequests).toHaveLength(0);
  });
});

describe("XSS injection resistance across Cockpit, Serial, and Diagnostics", () => {
  it("renders script, img onerror, and javascript: URIs strictly as literal text in CockpitApp SafeAnsiLog", async () => {
    const xssPayloadLines = [
      `\x1b[31m${XSS_SCRIPT}\x1b[0m`,
      XSS_IMG,
      XSS_JS_URI,
    ];

    const host = createMockHostTransport({
      onToggleAuxPane: () => ({ result: { isError: true } }),
      onToolCall: (name) => {
        if (name === "pio_app_snapshot") {
          return {
            content: [{ type: "text", text: "Snapshot" }],
            structuredContent: {
              activeProjectDir: "/Users/dev/esp32-sensor",
              workspaces: ["/Users/dev/esp32-sensor"],
              devices: [],
              commands: [
                {
                  id: "cmd-xss",
                  commandDesc: `Build ${XSS_SCRIPT}`,
                  timestamp: 1700000000000,
                  status: "error",
                  source: "agent",
                  tasks: [
                    {
                      taskId: "task-xss",
                      type: "build",
                      status: "error",
                      error: XSS_IMG,
                      logPaths: [
                        "/Users/dev/esp32-sensor/.pio-mcp-workspace/logs/xss.log",
                      ],
                    },
                  ],
                },
              ],
              spoolers: {},
              lockState: { isLocked: false },
              prefs: { activeWorkspace: "/Users/dev/esp32-sensor", autoTrack: true },
              revision: 1,
            },
          };
        }
        if (name === "pio_app_read_log_tail") {
          return {
            content: [{ type: "text", text: "Tail" }],
            structuredContent: {
              logPath: "/Users/dev/esp32-sensor/.pio-mcp-workspace/logs/xss.log",
              text: xssPayloadLines.join("\n"),
              bytesReturned: 80,
              truncated: false,
            },
          };
        }
        if (name === "pio_app_poll_delta") {
          return {
            content: [{ type: "text", text: "Delta" }],
            structuredContent: {
              unchanged: false,
              revision: 2,
              dirty: { logs: true },
              buildLogDelta: xssPayloadLines,
              nextLogCursor: 3,
            },
          };
        }
        return { content: [], structuredContent: {} };
      },
    });

    const { container } = render(
      <CockpitApp
        transport={host.transport}
        autoResize={false}
        pollActiveIntervalMs={50}
      />,
    );

    await waitFor(() => {
      const logsPanel = document.getElementById("cockpit-panel-logs");
      expect(logsPanel?.textContent).toContain(XSS_SCRIPT);
      expect(logsPanel?.textContent).toContain(XSS_IMG);
      expect(logsPanel?.textContent).toContain(XSS_JS_URI);
    });

    fireEvent.click(screen.getByRole("button", { name: "Open Full Log" }));
    await waitFor(() => {
      const drawer = screen.getByLabelText("Full Log Tail Drawer");
      expect(drawer.textContent).toContain(XSS_SCRIPT);
      expect(drawer.textContent).toContain(XSS_IMG);
      expect(drawer.textContent).toContain(XSS_JS_URI);
    });

    assertNoDomXss(container);
  });

  it("renders saved workspace logs and inline SVG task/source icons without DOM XSS", async () => {
    const savedXssPath =
      "/Users/dev/esp32-sensor/.pio-mcp-workspace/logs/build/xss-saved.log";
    const host = createMockHostTransport({
      onToolCall: (name, args) => {
        if (name === "pio_app_snapshot") {
          return {
            content: [{ type: "text", text: "Snapshot" }],
            structuredContent: {
              activeProjectDir: "/Users/dev/esp32-sensor",
              workspaces: ["/Users/dev/esp32-sensor"],
              devices: [],
              commands: [
                {
                  id: "cmd-build-xss",
                  commandDesc: `Build ${XSS_SCRIPT}`,
                  timestamp: 1700000000000,
                  status: "success",
                  mcpToolName: "pio_build",
                  source: "agent",
                  tasks: [
                    {
                      taskId: "task-build-xss",
                      type: "build",
                      status: "success",
                    },
                  ],
                },
              ],
              savedLogs: [
                {
                  path: savedXssPath,
                  name: `${XSS_SCRIPT}-saved.log`,
                  category: XSS_IMG,
                  sizeBytes: 256,
                  mtimeMs: 1700000000000,
                },
              ],
              spoolers: {},
              lockState: { isLocked: false },
              prefs: { activeWorkspace: "/Users/dev/esp32-sensor", autoTrack: true },
              revision: 1,
            },
          };
        }
        if (name === "pio_app_read_log_tail" && args.logPath === savedXssPath) {
          return {
            content: [{ type: "text", text: "Saved tail" }],
            structuredContent: {
              logPath: savedXssPath,
              text: `${XSS_SCRIPT}\n${XSS_IMG}\n${XSS_JS_URI}`,
              bytesReturned: 64,
              truncated: false,
            },
          };
        }
        return {
          content: [{ type: "text", text: "unchanged" }],
          structuredContent: { unchanged: true, revision: 1 },
        };
      },
    });

    const { container } = render(
      <CockpitApp
        transport={host.transport}
        autoResize={false}
        pollActiveIntervalMs={60_000}
      />,
    );

    await waitFor(() => {
      expect(screen.getByLabelText("Saved workspace logs")).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole("button", { name: "New Task" }));
    expect(
      screen.getByRole("region", { name: "New Task Drawer" }),
    ).toBeInTheDocument();
    expect(container.querySelector('svg[data-icon="new-task"]')).not.toBeNull();
    expect(container.querySelector('svg[data-icon="build"]')).not.toBeNull();
    expect(container.querySelector('svg[data-icon="agent"]')).not.toBeNull();
    expect(container.querySelector('svg[data-icon="copy"]')).not.toBeNull();
    expect(
      container.querySelector('button[data-task-id="task-build-xss"]'),
    ).not.toBeNull();

    fireEvent.change(screen.getByLabelText("Saved workspace logs"), {
      target: { value: savedXssPath },
    });

    await waitFor(() => {
      const logsPanel = document.getElementById("cockpit-panel-logs");
      expect(logsPanel?.textContent).toContain(XSS_SCRIPT);
      expect(logsPanel?.textContent).toContain(XSS_IMG);
      expect(logsPanel?.textContent).toContain(XSS_JS_URI);
    });

    assertNoDomXss(container);
  });

  it("renders script, img onerror, and javascript: URIs strictly as literal text in CockpitApp Task Details payloads and commandDesc", async () => {
    const host = createMockHostTransport({
      onToolCall: (name) => {
        if (name === "pio_app_snapshot") {
          return {
            content: [{ type: "text", text: "Snapshot" }],
            structuredContent: {
              activeProjectDir: "/Users/dev/esp32-sensor",
              workspaces: ["/Users/dev/esp32-sensor"],
              devices: [],
              commands: [
                {
                  id: "cmd-detail-xss",
                  commandDesc: `Build ${XSS_SCRIPT}`,
                  timestamp: 1700000000000,
                  status: "error",
                  mcpToolName: "pio_build",
                  source: "agent",
                  mcpRequest: {
                    projectDir: "/Users/dev/esp32-sensor",
                    note: XSS_SCRIPT,
                    link: XSS_JS_URI,
                  },
                  mcpResponse: {
                    truncated: true,
                    preview: `${XSS_IMG} ${XSS_JS_URI}`,
                  },
                  tasks: [
                    {
                      taskId: "task-detail-xss",
                      type: "build",
                      status: "error",
                      commandDesc: `PIO Task: pio run ${XSS_IMG} ${XSS_JS_URI}`,
                      pid: 4321,
                      exitCode: 1,
                      error: XSS_SCRIPT,
                    },
                  ],
                },
              ],
              spoolers: {},
              lockState: { isLocked: false },
              prefs: { activeWorkspace: "/Users/dev/esp32-sensor", autoTrack: true },
              revision: 1,
            },
          };
        }
        return {
          content: [{ type: "text", text: "unchanged" }],
          structuredContent: { unchanged: true, revision: 1 },
        };
      },
    });

    const { container } = render(
      <CockpitApp
        transport={host.transport}
        autoResize={false}
        pollActiveIntervalMs={60_000}
      />,
    );

    await waitFor(() => {
      const detailsRegion = screen.getByRole("region", { name: "Task Details" });
      expect(detailsRegion.textContent).toContain(XSS_SCRIPT);
      expect(detailsRegion.textContent).toContain(XSS_IMG);
      expect(detailsRegion.textContent).toContain(XSS_JS_URI);
      expect(within(detailsRegion).getByText("Parameters Sent")).toBeInTheDocument();
      expect(within(detailsRegion).getByText("Response Received")).toBeInTheDocument();
      expect(within(detailsRegion).getByText("Truncated")).toBeInTheDocument();
    });

    assertNoDomXss(container);
  });

  it("renders script, img onerror, and javascript: URIs strictly as literal text in SerialApp stream", async () => {
    const host = createMockHostTransport({
      onToolCall: (name, args) => {
        if (name === "pio_app_snapshot") {
          return {
            content: [{ type: "text", text: "Snapshot" }],
            structuredContent: {
              activeProjectDir: "/Users/dev/esp32-sensor",
              devices: [],
              spoolers: {},
              prefs: { serialFilters: {} },
              revision: 1,
            },
          };
        }
        if (name === "pio_app_serial_poll") {
          if (args.action === "status") {
            return {
              content: [{ type: "text", text: "Status" }],
              structuredContent: {
                action: "status",
                sessions: [
                  {
                    sessionId: "ser-xss",
                    projectDir: "/Users/dev/esp32-sensor",
                    path: "/dev/cu.usbmodem101",
                    baudRate: 115200,
                    startedAt: "2026-11-26T00:00:00.000Z",
                    state: "open",
                  },
                ],
              },
            };
          }
          return {
            content: [{ type: "text", text: "Read" }],
            structuredContent: {
              action: "read",
              sessionId: "ser-xss",
              lines: [
                `\x1b[32m${XSS_SCRIPT}\x1b[0m`,
                XSS_IMG,
                XSS_JS_URI,
              ],
              nextCursor: 3,
            },
          };
        }
        return {
          content: [{ type: "text", text: "unchanged" }],
          structuredContent: { unchanged: true, revision: 1 },
        };
      },
    });

    const { container } = render(
      <SerialApp
        transport={host.transport}
        autoResize={false}
        pollActiveIntervalMs={60_000}
      />,
    );

    await waitFor(() => {
      const stream = screen.getByRole("log", { name: "Serial Output Stream" });
      expect(stream.textContent).toContain(XSS_SCRIPT);
      expect(stream.textContent).toContain(XSS_IMG);
      expect(stream.textContent).toContain(XSS_JS_URI);
    });

    assertNoDomXss(container);
  });

  it("renders script, img onerror, and javascript: URIs safely across BacktraceView, SizeView, PartitionView, PinAuditView, and DevicesView", async () => {
    const host = createMockHostTransport();
    const { container } = render(
      <DiagnosticsApp transport={host.transport} autoResize={false} />,
    );

    // 1. BacktraceView
    act(() => {
      host.emitToolResult({
        content: [{ type: "text", text: "Backtrace XSS" }],
        structuredContent: {
          widget: "backtrace",
          mode: "backtrace",
          ok: true,
          projectDir: "/Users/dev/esp32-sensor",
          environment: "esp32s3",
          causes: [XSS_SCRIPT, XSS_IMG, XSS_JS_URI],
          resetReasons: [],
          frames: [
            {
              address: "0x400d1234",
              role: "backtrace",
              frame: 0,
              function: `${XSS_SCRIPT} ${XSS_IMG}`,
              file: XSS_JS_URI,
              line: 10,
              resolved: true,
              inlined: [],
            },
          ],
        },
      });
    });

    await waitFor(() => {
      expect(screen.getByTestId("backtrace-view")).toBeInTheDocument();
    });
    expect(container.textContent).toContain(XSS_SCRIPT);
    expect(container.textContent).toContain(XSS_IMG);
    expect(container.textContent).toContain(XSS_JS_URI);
    assertNoDomXss(container);

    // 2. SizeView
    act(() => {
      host.emitToolResult({
        content: [{ type: "text", text: "Size XSS" }],
        structuredContent: {
          widget: "size",
          projectDir: "/Users/dev/esp32-sensor",
          environment: "esp32s3",
          memorySource: "platformio",
          symbolCount: 1,
          topSymbols: [
            {
              name: `${XSS_SCRIPT} ${XSS_IMG} ${XSS_JS_URI}`,
              size: 1024,
              type: "T",
              address: "0x42001000",
              kind: "code",
              file: XSS_JS_URI,
              line: 5,
            },
          ],
          topFiles: [],
          sections: [],
          notes: [],
        },
      });
    });

    await waitFor(() => {
      expect(screen.getByTestId("size-view")).toBeInTheDocument();
    });
    expect(container.textContent).toContain(XSS_SCRIPT);
    expect(container.textContent).toContain(XSS_IMG);
    expect(container.textContent).toContain(XSS_JS_URI);
    assertNoDomXss(container);

    // 3. PartitionView
    act(() => {
      host.emitToolResult({
        content: [{ type: "text", text: "Partition XSS" }],
        structuredContent: {
          widget: "partition",
          mode: "offline",
          ok: false,
          projectDir: "/Users/dev/esp32-sensor",
          partitions: [
            {
              name: `${XSS_SCRIPT}`,
              type: "data",
              subtype: "nvs",
              offset: 0x9000,
              size: 0x5000,
              flags: [],
            },
          ],
          issues: [
            {
              severity: "error",
              code: "xss_issue",
              message: `${XSS_IMG}`,
              fix: `${XSS_JS_URI}`,
            },
          ],
        },
      });
    });

    await waitFor(() => {
      expect(screen.getByTestId("partition-view")).toBeInTheDocument();
    });
    expect(container.textContent).toContain(XSS_SCRIPT);
    expect(container.textContent).toContain(XSS_IMG);
    expect(container.textContent).toContain(XSS_JS_URI);
    assertNoDomXss(container);

    // 4. PinAuditView
    act(() => {
      host.emitToolResult({
        content: [{ type: "text", text: "PinAudit XSS" }],
        structuredContent: {
          widget: "pin-audit",
          projectDir: "/Users/dev/esp32-sensor",
          boardId: "esp32dev",
          findingCount: 1,
          findings: [
            {
              pin: 6,
              severity: "high",
              reason: `${XSS_SCRIPT} ${XSS_IMG}`,
              recommendation: `${XSS_JS_URI}`,
              saferAlternatives: [25],
            },
          ],
        },
      });
    });

    await waitFor(() => {
      expect(screen.getByTestId("pin-audit-view")).toBeInTheDocument();
    });
    expect(container.textContent).toContain(XSS_SCRIPT);
    expect(container.textContent).toContain(XSS_IMG);
    expect(container.textContent).toContain(XSS_JS_URI);
    assertNoDomXss(container);

    // 5. DevicesView
    act(() => {
      host.emitToolResult({
        content: [{ type: "text", text: "Devices XSS" }],
        structuredContent: {
          widget: "devices",
          count: 2,
          devices: [
            {
              port: `/dev/cu.${XSS_SCRIPT}`,
              description: XSS_IMG,
              hwid: XSS_JS_URI,
            },
            {
              port: XSS_JS_URI,
              description: XSS_SCRIPT,
              hwid: XSS_IMG,
            },
          ],
          spoolers: {},
          lockState: { isLocked: false },
        },
      });
    });

    await waitFor(() => {
      expect(screen.getByTestId("devices-view")).toBeInTheDocument();
    });
    expect(container.textContent).toContain(XSS_SCRIPT);
    expect(container.textContent).toContain(XSS_IMG);
    expect(container.textContent).toContain(XSS_JS_URI);
    assertNoDomXss(container);
  });
});
