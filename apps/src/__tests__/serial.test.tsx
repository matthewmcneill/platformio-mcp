/**
 * Unit & Integration Tests for PIO Serial Monitor Workbench (`SerialApp`)
 * Exercises `{}` startup hydration (`pio_app_snapshot` + `pio_app_serial_poll` status),
 * `pio_serial_monitor` `ontoolresult` synchronization, monotonic line-cursor streaming
 * (`pio_app_poll_delta` `serialCursors` + incremental `read` + 2,000-line ring cap),
 * per-port regex filtering persisted via `pio_app_save_prefs`, line selection ->
 * `Attach Lines` (`ui/update-model-context`) & `Decode Backtrace` (`pio_decode_backtrace` /
 * `ui/message`), collapsible TX console (`pio_serial_write`), `Open Spool File`
 * (`toggle-aux-pane` + `pio_app_read_log_tail` drawer fallback), and zero `dangerouslySetInnerHTML`.
 *
 * Provides:
 * - Vitest jsdom suite for `apps/src/serial/**`.
 */

import "@testing-library/jest-dom/vitest";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import type { JSONRPCMessage } from "@modelcontextprotocol/sdk/types.js";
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
import { SerialApp } from "../serial/SerialApp";
import {
  MAX_SERIAL_LINES,
  createEmptySerialBuffer,
  mergeSerialStreamBuffer,
  parseSerialMonitorPayload,
} from "../serial/types";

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
  onToolCall: (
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
  onUpdateModelContext?: (
    params: Record<string, unknown>,
  ) => Promise<Record<string, unknown>> | Record<string, unknown>;
  onSendMessage?: (
    params: Record<string, unknown>,
  ) => Promise<Record<string, unknown>> | Record<string, unknown>;
}

function createMockHostTransport(handlers: MockHostHandlers) {
  const toolCalls: RecordedToolCall[] = [];
  const auxPaneRequests: RecordedAuxPaneRequest[] = [];
  const modelContextRequests: Record<string, unknown>[] = [];
  const messageRequests: Record<string, unknown>[] = [];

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
              hostInfo: { name: "antigravity-test", version: "1.0.0" },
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

        Promise.resolve(handlers.onToolCall(params.name, args))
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
        const params = (message.params ?? {}) as Record<string, unknown>;
        modelContextRequests.push(params);
        Promise.resolve(
          handlers.onUpdateModelContext
            ? handlers.onUpdateModelContext(params)
            : {},
        ).then((result) => {
          transport.onmessage?.({
            jsonrpc: "2.0",
            id: message.id,
            result,
          } as JSONRPCMessage);
        });
        return;
      }

      if (message.method === "ui/message") {
        const params = (message.params ?? {}) as Record<string, unknown>;
        messageRequests.push(params);
        Promise.resolve(
          handlers.onSendMessage ? handlers.onSendMessage(params) : {},
        ).then((result) => {
          transport.onmessage?.({
            jsonrpc: "2.0",
            id: message.id,
            result,
          } as JSONRPCMessage);
        });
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
    modelContextRequests,
    messageRequests,
    emitToolResult,
  };
}

const SPOOL_PATH =
  "/Users/dev/esp32-sensor/.pio-mcp-workspace/logs/serial/ser-1.log";

function makeBaseSnapshot(overrides: Record<string, unknown> = {}) {
  return {
    activeProjectDir: "/Users/dev/esp32-sensor",
    workspaces: ["/Users/dev/esp32-sensor"],
    devices: [
      {
        port: "/dev/cu.usbmodem101",
        description: "ESP32-S3 USB JTAG",
        hwid: "USB VID:PID=303A:1001",
        detectedBoard: "esp32-s3-devkitc-1",
      },
      {
        port: "/dev/cu.usbserial-202",
        description: "CP2102 UART",
        hwid: "USB VID:PID=10C4:EA60",
      },
    ],
    spoolers: {},
    lockState: { isLocked: false },
    prefs: {
      activeWorkspace: "/Users/dev/esp32-sensor",
      serialFilters: {
        "/dev/cu.usbmodem101": "ERROR|READY",
        "/dev/cu.usbserial-202": "BOOT",
      },
    },
    revision: 5,
    projectContext: {
      projectDir: "/Users/dev/esp32-sensor",
      hasPlatformioIni: true,
      environments: ["esp32s3", "esp32dev"],
      defaultEnvironment: "esp32s3",
    },
    ...overrides,
  };
}

function makeBaseStatus(overrides: Record<string, unknown> = {}) {
  return {
    widget: "serial",
    action: "status",
    projectDir: "/Users/dev/esp32-sensor",
    sessions: [
      {
        sessionId: "ser-1",
        projectDir: "/Users/dev/esp32-sensor",
        path: "/dev/cu.usbmodem101",
        baudRate: 115200,
        startedAt: "2026-11-26T18:00:00.000Z",
        state: "open",
        spoolLogPath: SPOOL_PATH,
      },
    ],
    activeSession: {
      sessionId: "ser-1",
      projectDir: "/Users/dev/esp32-sensor",
      path: "/dev/cu.usbmodem101",
      baudRate: 115200,
      startedAt: "2026-11-26T18:00:00.000Z",
      state: "open",
      spoolLogPath: SPOOL_PATH,
    },
    sessionId: "ser-1",
    spoolLogPath: SPOOL_PATH,
    devices: [
      {
        port: "/dev/cu.usbmodem101",
        description: "ESP32-S3 USB JTAG",
        hwid: "USB VID:PID=303A:1001",
        detectedBoard: "esp32-s3-devkitc-1",
      },
      {
        port: "/dev/cu.usbserial-202",
        description: "CP2102 UART",
        hwid: "USB VID:PID=10C4:EA60",
      },
    ],
    spoolers: {},
    lockState: { isLocked: false },
    prefs: {
      serialFilters: {
        "/dev/cu.usbmodem101": "ERROR|READY",
        "/dev/cu.usbserial-202": "BOOT",
      },
    },
    ...overrides,
  };
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  document.documentElement.removeAttribute("data-theme");
  document.documentElement.style.cssText = "";
});

describe("SerialApp", () => {
  it("hydrates on {} via pio_app_snapshot + pio_app_serial_poll status and supports Start/Stop/Refresh controls", async () => {
    let sessions: Array<Record<string, unknown>> = [];

    const host = createMockHostTransport({
      onToolCall: (name, args) => {
        if (name === "pio_app_snapshot") {
          return {
            content: [{ type: "text", text: "Snapshot ready" }],
            structuredContent: makeBaseSnapshot({ prefs: { serialFilters: {} } }),
          };
        }
        if (name === "pio_app_serial_poll") {
          if (args.action === "status") {
            return {
              content: [{ type: "text", text: "Status ready" }],
              structuredContent: makeBaseStatus({
                sessions,
                activeSession: sessions[0] ?? null,
                sessionId: (sessions[0]?.sessionId as string) ?? null,
                spoolLogPath: (sessions[0]?.spoolLogPath as string) ?? null,
                prefs: { serialFilters: {} },
              }),
            };
          }
          if (args.action === "read") {
            return {
              content: [{ type: "text", text: "Read 0 lines" }],
              structuredContent: {
                widget: "serial",
                action: "read",
                sessionId: args.sessionId,
                lines: ["ESP-ROM:esp32s3"],
                cursor: 1,
                nextCursor: 1,
                droppedLines: 0,
                truncated: false,
                state: "open",
              },
            };
          }
        }
        if (name === "pio_serial_monitor") {
          if (args.action === "start") {
            const started = {
              sessionId: "ser-new",
              projectDir: String(args.projectDir),
              path: String(args.port),
              baudRate: Number(args.baudRate),
              startedAt: "2026-11-26T18:10:00.000Z",
              state: "open",
              spoolLogPath:
                "/Users/dev/esp32-sensor/.pio-mcp-workspace/logs/serial/ser-new.log",
            };
            sessions = [started];
            return {
              content: [{ type: "text", text: "Started" }],
              structuredContent: {
                widget: "serial",
                action: "start",
                projectDir: started.projectDir,
                sessionId: started.sessionId,
                port: started.path,
                baudRate: started.baudRate,
                state: "open",
                spoolLogPath: started.spoolLogPath,
                session: started,
              },
            };
          }
          if (args.action === "stop") {
            sessions = sessions.map((s) =>
              s.sessionId === args.sessionId ? { ...s, state: "stopped" } : s,
            );
            return {
              content: [{ type: "text", text: "Stopped" }],
              structuredContent: {
                widget: "serial",
                action: "stop",
                sessionId: args.sessionId,
                port: "/dev/cu.usbserial-202",
                state: "stopped",
                session: sessions[0],
              },
            };
          }
        }
        return {
          content: [{ type: "text", text: "unchanged" }],
          structuredContent: { unchanged: true, revision: 5 },
        };
      },
    });

    render(
      <SerialApp
        transport={host.transport}
        autoResize={false}
        pollActiveIntervalMs={60_000}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText("Connected")).toBeInTheDocument();
      expect(screen.getByLabelText("Serial port")).toBeEnabled();
      expect(
        screen.getByRole("option", { name: /\/dev\/cu\.usbserial-202/ }),
      ).toBeInTheDocument();
    });

    expect(host.toolCalls).toContainEqual({
      name: "pio_app_snapshot",
      arguments: {},
    });
    expect(host.toolCalls).toContainEqual({
      name: "pio_app_serial_poll",
      arguments: { action: "status" },
    });

    // Change port and baud rate, then click Start.
    fireEvent.change(screen.getByLabelText("Serial port"), {
      target: { value: "/dev/cu.usbserial-202" },
    });
    fireEvent.change(screen.getByLabelText("Baud rate"), {
      target: { value: "921600" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Start" }));

    await waitFor(() => {
      expect(host.toolCalls).toContainEqual({
        name: "pio_serial_monitor",
        arguments: {
          action: "start",
          projectDir: "/Users/dev/esp32-sensor",
          port: "/dev/cu.usbserial-202",
          baudRate: 921600,
        },
      });
      expect(screen.getByText("ser-new (open)")).toBeInTheDocument();
      expect(screen.getByText("ESP-ROM:esp32s3")).toBeInTheDocument();
    });

    // Stop session.
    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    await waitFor(() => {
      expect(host.toolCalls).toContainEqual({
        name: "pio_serial_monitor",
        arguments: { action: "stop", sessionId: "ser-new" },
      });
      expect(screen.getByText("ser-new (stopped)")).toBeInTheDocument();
    });

    // Refresh calls action: "status" via pio_app_serial_poll.
    const statusCallsBefore = host.toolCalls.filter(
      (c) => c.name === "pio_app_serial_poll" && c.arguments.action === "status",
    ).length;
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await waitFor(() => {
      const statusCallsAfter = host.toolCalls.filter(
        (c) =>
          c.name === "pio_app_serial_poll" && c.arguments.action === "status",
      ).length;
      expect(statusCallsAfter).toBe(statusCallsBefore + 1);
    });
  });

  it("streams lines monotonically via pio_app_poll_delta serialCursors, rejects backward/duplicate updates, renders safe ANSI spans, and shows Dropped badge", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let pollCount = 0;

    const host = createMockHostTransport({
      onToolCall: (name, args) => {
        if (name === "pio_app_snapshot") {
          return {
            content: [{ type: "text", text: "Snapshot ready" }],
            structuredContent: makeBaseSnapshot({
              prefs: { serialFilters: {} },
            }),
          };
        }
        if (name === "pio_app_serial_poll") {
          if (args.action === "status") {
            return {
              content: [{ type: "text", text: "Status ready" }],
              structuredContent: makeBaseStatus({
                prefs: { serialFilters: {} },
              }),
            };
          }
          if (args.action === "read") {
            return {
              content: [{ type: "text", text: "Read 2 lines" }],
              structuredContent: {
                widget: "serial",
                action: "read",
                sessionId: "ser-1",
                lines: [
                  "\x1b[32mBOOT OK\x1b[0m",
                  "<script>xss()</script> WIFI_READY",
                ],
                cursor: 2,
                nextCursor: 2,
                droppedLines: 0,
                truncated: false,
                state: "open",
              },
            };
          }
        }
        if (name === "pio_app_poll_delta") {
          pollCount += 1;
          expect(args.serialCursors).toEqual({ "ser-1": pollCount === 1 ? 2 : 5 });
          if (pollCount === 1) {
            return {
              content: [{ type: "text", text: "Delta" }],
              structuredContent: {
                unchanged: false,
                revision: 6,
                dirty: { logs: true },
                serialLogDeltas: {
                  "ser-1": {
                    // Includes overlapping line at cursor 1 + 3 new lines up to cursor 5.
                    lines: [
                      "<script>xss()</script> WIFI_READY",
                      "\x1b[31mERROR: sensor timeout\x1b[0m",
                      "RETRY_1",
                      "READY",
                    ],
                    nextCursor: 5,
                    droppedLines: 3,
                    truncated: true,
                  },
                },
              },
            };
          }
          return {
            content: [{ type: "text", text: "unchanged" }],
            structuredContent: { unchanged: true, revision: 6 },
          };
        }
        return { content: [], structuredContent: {} };
      },
    });

    const { container } = render(
      <SerialApp
        transport={host.transport}
        autoResize={false}
        pollActiveIntervalMs={100}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText("BOOT OK")).toBeInTheDocument();
      expect(
        screen.getByText("<script>xss()</script> WIFI_READY"),
      ).toBeInTheDocument();
    });
    expect(container.querySelector("script")).toBeNull();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(150);
    });

    await waitFor(() => {
      expect(pollCount).toBeGreaterThanOrEqual(1);
      expect(screen.getByText("ERROR: sensor timeout")).toBeInTheDocument();
      expect(screen.getByText("Dropped 3 old line(s)")).toBeInTheDocument();
    });

    // Overlapping line "<script>xss()</script> WIFI_READY" was deduplicated cleanly.
    expect(
      screen.getAllByText("<script>xss()</script> WIFI_READY"),
    ).toHaveLength(1);
    expect(screen.getByText(/cursor 5/i)).toBeInTheDocument();

    // Also push an older ontoolresult read with backward cursor=1 -> ignored without duplicating.
    act(() => {
      host.emitToolResult({
        content: [{ type: "text", text: "Stale read" }],
        structuredContent: {
          widget: "serial",
          action: "read",
          sessionId: "ser-1",
          lines: ["STALE_LINE"],
          cursor: 1,
          nextCursor: 1,
          state: "open",
        },
      });
    });
    expect(screen.queryByText("STALE_LINE")).not.toBeInTheDocument();
    expect(screen.getByText(/cursor 5/i)).toBeInTheDocument();

    // Direct unit check on MAX_SERIAL_LINES (2000) monotonic ring eviction.
    let ring = createEmptySerialBuffer();
    const bulk = Array.from({ length: 2050 }, (_, idx) => `line-${idx}`);
    ring = mergeSerialStreamBuffer(ring, {
      lines: bulk,
      nextCursor: 2050,
    });
    expect(ring.lines).toHaveLength(MAX_SERIAL_LINES);
    expect(ring.lines[0]?.plain).toBe("line-50");
    expect(ring.lines[ring.lines.length - 1]?.plain).toBe("line-2049");
    expect(ring.uiDroppedLines).toBe(50);
    expect(ring.cursor).toBe(2050);
    expect(ring.truncated).toBe(true);
  });

  it("filters ANSI-stripped output by case-insensitive regex, handles invalid regex safely, and persists per-port via pio_app_save_prefs", async () => {
    const host = createMockHostTransport({
      onToolCall: (name, args) => {
        if (name === "pio_app_snapshot") {
          return {
            content: [{ type: "text", text: "Snapshot ready" }],
            structuredContent: makeBaseSnapshot(),
          };
        }
        if (name === "pio_app_serial_poll") {
          if (args.action === "status") {
            return {
              content: [{ type: "text", text: "Status ready" }],
              structuredContent: makeBaseStatus({
                sessions: [
                  {
                    sessionId: "ser-1",
                    projectDir: "/Users/dev/esp32-sensor",
                    path: "/dev/cu.usbmodem101",
                    baudRate: 115200,
                    startedAt: "2026-11-26T18:00:00.000Z",
                    state: "open",
                  },
                  {
                    sessionId: "ser-2",
                    projectDir: "/Users/dev/esp32-sensor",
                    path: "/dev/cu.usbserial-202",
                    baudRate: 9600,
                    startedAt: "2026-11-26T17:55:00.000Z",
                    state: "stopped",
                  },
                ],
              }),
            };
          }
          if (args.action === "read") {
            return {
              content: [{ type: "text", text: "Lines" }],
              structuredContent: {
                widget: "serial",
                action: "read",
                sessionId: args.sessionId,
                lines: [
                  "\x1b[32mINFO: boot\x1b[0m",
                  "\x1b[31mERROR: crc mismatch\x1b[0m",
                  "READY: online",
                ],
                cursor: 3,
                nextCursor: 3,
                state: "open",
              },
            };
          }
        }
        if (name === "pio_app_save_prefs") {
          return {
            content: [{ type: "text", text: "Saved" }],
            structuredContent: {
              saved: true,
              updatedAt: "2026-11-26T18:20:00.000Z",
              prefs: {
                serialFilters: args.serialFilters,
              },
            },
          };
        }
        return {
          content: [{ type: "text", text: "unchanged" }],
          structuredContent: { unchanged: true, revision: 5 },
        };
      },
    });

    render(
      <SerialApp
        transport={host.transport}
        autoResize={false}
        pollActiveIntervalMs={60_000}
        filterSaveDebounceMs={0}
      />,
    );

    const filterInput = screen.getByLabelText("Regex filter");
    await waitFor(() => {
      // Loaded persisted per-port filter "ERROR|READY" for /dev/cu.usbmodem101.
      expect(filterInput).toHaveValue("ERROR|READY");
      expect(screen.getByText("ERROR: crc mismatch")).toBeInTheDocument();
      expect(screen.getByText("READY: online")).toBeInTheDocument();
      expect(screen.queryByText("INFO: boot")).not.toBeInTheDocument();
    });

    // Invalid regex displays inline warning without crashing or calling pio_app_save_prefs.
    const savesBeforeInvalid = host.toolCalls.filter(
      (c) => c.name === "pio_app_save_prefs",
    ).length;
    fireEvent.change(filterInput, { target: { value: "[unclosed" } });
    expect(screen.getByText(/Invalid regex filter:/i)).toBeInTheDocument();
    expect(
      host.toolCalls.filter((c) => c.name === "pio_app_save_prefs"),
    ).toHaveLength(savesBeforeInvalid);

    // Valid case-insensitive regex filters ANSI-stripped lines and persists via pio_app_save_prefs.
    fireEvent.change(filterInput, { target: { value: "error" } });
    await waitFor(() => {
      expect(screen.getByText("ERROR: crc mismatch")).toBeInTheDocument();
      expect(screen.queryByText("READY: online")).not.toBeInTheDocument();
      expect(host.toolCalls).toContainEqual({
        name: "pio_app_save_prefs",
        arguments: {
          serialFilters: {
            "/dev/cu.usbmodem101": "error",
            "/dev/cu.usbserial-202": "BOOT",
          },
        },
      });
    });

    // Switch port to /dev/cu.usbserial-202 -> loads saved "BOOT" filter for that port.
    fireEvent.change(screen.getByLabelText("Serial port"), {
      target: { value: "/dev/cu.usbserial-202" },
    });
    await waitFor(() => {
      expect(filterInput).toHaveValue("BOOT");
    });
  });

  it("supports line selection -> Attach Lines (updateModelContext) & Decode Backtrace (pio_decode_backtrace / Ask Agent)", async () => {
    const host = createMockHostTransport({
      onToolCall: (name, args) => {
        if (name === "pio_app_snapshot") {
          return {
            content: [{ type: "text", text: "Snapshot ready" }],
            structuredContent: makeBaseSnapshot({
              prefs: { serialFilters: {} },
            }),
          };
        }
        if (name === "pio_app_serial_poll") {
          if (args.action === "status") {
            return {
              content: [{ type: "text", text: "Status ready" }],
              structuredContent: makeBaseStatus({
                prefs: { serialFilters: {} },
              }),
            };
          }
          if (args.action === "read") {
            return {
              content: [{ type: "text", text: "Crash lines" }],
              structuredContent: {
                widget: "serial",
                action: "read",
                sessionId: "ser-1",
                lines: [
                  "Guru Meditation Error: Core 1 panic'ed (LoadProhibited)",
                  "Backtrace: 0x400d1234:0x3ffb2200 0x400d5678:0x3ffb2220",
                ],
                cursor: 2,
                nextCursor: 2,
                state: "open",
              },
            };
          }
        }
        if (name === "pio_decode_backtrace") {
          return {
            content: [{ type: "text", text: "Decoded 2 frames" }],
            structuredContent: {
              widget: "backtrace",
              mode: "backtrace",
              ok: true,
              projectDir: "/Users/dev/esp32-sensor",
              environment: "esp32s3",
              causes: ["Guru Meditation Error: Core 1 panic'ed (LoadProhibited)"],
              resetReasons: ["PANIC"],
              backtraceCorrupted: false,
              frames: [
                {
                  address: "0x400d1234",
                  role: "backtrace",
                  frame: 0,
                  register: null,
                  function: "sensor_read()",
                  file: "/Users/dev/esp32-sensor/src/main.cpp",
                  line: 42,
                  resolved: true,
                },
              ],
            },
          };
        }
        return {
          content: [{ type: "text", text: "unchanged" }],
          structuredContent: { unchanged: true, revision: 5 },
        };
      },
    });

    render(
      <SerialApp
        transport={host.transport}
        autoResize={false}
        pollActiveIntervalMs={60_000}
      />,
    );

    await waitFor(() => {
      expect(
        screen.getByText(
          "Guru Meditation Error: Core 1 panic'ed (LoadProhibited)",
        ),
      ).toBeInTheDocument();
    });

    // Select all visible lines -> Attach Lines + Decode Backtrace + Ask Agent.
    fireEvent.click(screen.getByRole("button", { name: "Select Visible" }));
    expect(screen.getByText("2 selected")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Attach Lines" }));
    await waitFor(() => {
      expect(host.modelContextRequests).toHaveLength(1);
      const text = (
        host.modelContextRequests[0].content as Array<{ text: string }>
      )[0].text;
      expect(text).toContain("port=/dev/cu.usbmodem101");
      expect(text).toContain("Guru Meditation Error");
      expect(text).toContain("Backtrace: 0x400d1234:0x3ffb2200");
    });

    fireEvent.click(screen.getByRole("button", { name: "Decode Backtrace" }));
    await waitFor(() => {
      expect(host.toolCalls).toContainEqual({
        name: "pio_decode_backtrace",
        arguments: {
          projectDir: "/Users/dev/esp32-sensor",
          environment: "esp32s3",
          text:
            "Guru Meditation Error: Core 1 panic'ed (LoadProhibited)\n" +
            "Backtrace: 0x400d1234:0x3ffb2200 0x400d5678:0x3ffb2220",
        },
      });
      const btPanel = screen.getByLabelText("Decoded Backtrace Summary");
      expect(within(btPanel).getByText("Resolved")).toBeInTheDocument();
      expect(within(btPanel).getByText("sensor_read()")).toBeInTheDocument();
      expect(
        within(btPanel).getByText("/Users/dev/esp32-sensor/src/main.cpp:42"),
      ).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: "Ask Agent" }));
    await waitFor(() => {
      expect(host.messageRequests).toHaveLength(1);
      const sentText = (
        host.messageRequests[0].content as Array<{ text: string }>
      )[0].text;
      expect(sentText).toContain("sensor_read()");
    });

    // Clear Selection resets selection count.
    fireEvent.click(screen.getByRole("button", { name: "Clear Selection" }));
    expect(screen.queryByText("2 selected")).not.toBeInTheDocument();
  });

  it("hides Attach Lines and Ask Agent on global surfaces without message/updateModelContext capabilities", async () => {
    const host = createMockHostTransport({
      hostCapabilities: { serverTools: {} },
      onToolCall: (name) => {
        if (name === "pio_app_snapshot") {
          return {
            content: [{ type: "text", text: "Snapshot ready" }],
            structuredContent: makeBaseSnapshot({
              projectContext: undefined,
              prefs: { serialFilters: {} },
            }),
          };
        }
        if (name === "pio_app_serial_poll") {
          return {
            content: [{ type: "text", text: "Status ready" }],
            structuredContent: makeBaseStatus({
              prefs: { serialFilters: {} },
            }),
          };
        }
        return {
          content: [{ type: "text", text: "unchanged" }],
          structuredContent: { unchanged: true, revision: 5 },
        };
      },
    });

    render(
      <SerialApp
        transport={host.transport}
        autoResize={false}
        pollActiveIntervalMs={60_000}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText("Connected")).toBeInTheDocument();
      expect(screen.getByLabelText("Serial port")).toBeEnabled();
      expect(
        screen.getByRole("option", { name: /\/dev\/cu\.usbserial-202/ }),
      ).toBeInTheDocument();
    });

    expect(
      screen.queryByRole("button", { name: "Attach Lines" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Ask Agent" }),
    ).not.toBeInTheDocument();
  });

  it("supports collapsible TX Console (pio_serial_write) and Open Spool File (toggle-aux-pane + pio_app_read_log_tail fallback)", async () => {
    let auxPaneOutcome:
      | {
          result?: Record<string, unknown>;
          error?: { code: number; message: string };
        }
      | undefined = { result: { isError: false } };
    let sessionState = "stopped";

    const host = createMockHostTransport({
      onToggleAuxPane: () => auxPaneOutcome ?? { result: { isError: false } },
      onToolCall: (name, args) => {
        if (name === "pio_app_snapshot") {
          return {
            content: [{ type: "text", text: "Snapshot ready" }],
            structuredContent: makeBaseSnapshot({
              prefs: { serialFilters: {} },
            }),
          };
        }
        if (name === "pio_app_serial_poll") {
          if (args.action === "status") {
            return {
              content: [{ type: "text", text: "Status ready" }],
              structuredContent: makeBaseStatus({
                sessions: [
                  {
                    sessionId: "ser-1",
                    projectDir: "/Users/dev/esp32-sensor",
                    path: "/dev/cu.usbmodem101",
                    baudRate: 115200,
                    startedAt: "2026-11-26T18:00:00.000Z",
                    state: sessionState,
                    spoolLogPath: SPOOL_PATH,
                  },
                ],
                prefs: { serialFilters: {} },
              }),
            };
          }
          if (args.action === "read") {
            return {
              content: [{ type: "text", text: "Read 0" }],
              structuredContent: {
                widget: "serial",
                action: "read",
                sessionId: "ser-1",
                lines: [],
                cursor: 0,
                nextCursor: 0,
                state: sessionState,
              },
            };
          }
        }
        if (name === "pio_serial_write") {
          return {
            content: [{ type: "text", text: "Wrote bytes" }],
            structuredContent: {
              sessionId: args.sessionId,
              bytesWritten: 7,
              drained: true,
              appendNewline: args.appendNewline,
            },
          };
        }
        if (name === "pio_app_read_log_tail") {
          return {
            content: [{ type: "text", text: "Tail ready" }],
            structuredContent: {
              logPath: SPOOL_PATH,
              text: "BOOT_SPOOL\nTOKEN=[REDACTED_SECRET]\n<script>xss()</script>",
              bytesReturned: 52,
              truncated: true,
            },
          };
        }
        return {
          content: [{ type: "text", text: "unchanged" }],
          structuredContent: { unchanged: true, revision: 5 },
        };
      },
    });

    render(
      <SerialApp
        transport={host.transport}
        autoResize={false}
        pollActiveIntervalMs={60_000}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText("ser-1 (stopped)")).toBeInTheDocument();
    });

    // Expand TX Console while session is stopped -> Send button is disabled.
    const txToggle = screen.getByRole("button", { name: "TX Console" });
    expect(txToggle).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(txToggle);
    expect(txToggle).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();

    // Push open session via ontoolresult -> Send becomes enabled and invokes pio_serial_write.
    sessionState = "open";
    act(() => {
      host.emitToolResult({
        content: [{ type: "text", text: "Session open" }],
        structuredContent: {
          widget: "serial",
          action: "start",
          projectDir: "/Users/dev/esp32-sensor",
          sessionId: "ser-1",
          port: "/dev/cu.usbmodem101",
          baudRate: 115200,
          state: "open",
          spoolLogPath: SPOOL_PATH,
        },
      });
    });

    await waitFor(() => {
      expect(screen.getByText("ser-1 (open)")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Send" })).toBeEnabled();
    });

    fireEvent.change(screen.getByLabelText("TX command input"), {
      target: { value: "status" },
    });
    expect(screen.getByLabelText("Append newline")).toBeChecked();
    fireEvent.click(screen.getByRole("button", { name: "Send" }));

    await waitFor(() => {
      expect(host.toolCalls).toContainEqual({
        name: "pio_serial_write",
        arguments: {
          sessionId: "ser-1",
          data: "status",
          appendNewline: true,
        },
      });
    });

    // Open Spool File: succeeds via toggle-aux-pane when host supports fileView.
    fireEvent.click(screen.getByRole("button", { name: "Open Spool File" }));
    await waitFor(() => {
      expect(host.auxPaneRequests).toEqual([
        { tabType: "fileView", uri: `file://${SPOOL_PATH}` },
      ]);
      expect(
        screen.getByText("Opened spool file in side pane."),
      ).toBeInTheDocument();
    });
    expect(
      host.toolCalls.filter((c) => c.name === "pio_app_read_log_tail"),
    ).toHaveLength(0);

    // Open Spool File fallback when toggle-aux-pane returns isError: true -> inline Spool Drawer.
    auxPaneOutcome = { result: { isError: true } };
    fireEvent.click(screen.getByRole("button", { name: "Open Spool File" }));
    await waitFor(() => {
      const drawer = screen.getByLabelText("Spool Log Tail Drawer");
      expect(within(drawer).getByText("52 bytes")).toBeInTheDocument();
      expect(within(drawer).getByText("Truncated")).toBeInTheDocument();
      expect(within(drawer).getByText("BOOT_SPOOL")).toBeInTheDocument();
      expect(
        within(drawer).getByText("TOKEN=[REDACTED_SECRET]"),
      ).toBeInTheDocument();
      expect(within(drawer).getByText("<script>xss()</script>")).toBeInTheDocument();
      expect(drawer.querySelector("script")).toBeNull();
    });

    expect(host.toolCalls).toContainEqual({
      name: "pio_app_read_log_tail",
      arguments: {
        projectDir: "/Users/dev/esp32-sensor",
        logPath: SPOOL_PATH,
      },
    });

    // Close drawer, then test JSON-RPC -32601 rejection fallback + Reload.
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByLabelText("Spool Log Tail Drawer")).toBeNull();

    auxPaneOutcome = {
      error: { code: -32601, message: "Method not found" },
    };
    fireEvent.click(screen.getByRole("button", { name: "Open Spool File" }));
    await waitFor(() => {
      expect(screen.getByLabelText("Spool Log Tail Drawer")).toBeInTheDocument();
    });
    expect(
      host.toolCalls.filter((c) => c.name === "pio_app_read_log_tail"),
    ).toHaveLength(2);
  });

  it("degrades Decode Backtrace gracefully when environment is unavailable and supports Ask Agent", async () => {
    const host = createMockHostTransport({
      onToolCall: (name, args) => {
        if (name === "pio_app_snapshot") {
          return {
            content: [{ type: "text", text: "Snapshot ready" }],
            structuredContent: makeBaseSnapshot({
              projectContext: undefined,
              prefs: { serialFilters: {} },
            }),
          };
        }
        if (name === "pio_app_serial_poll") {
          if (args.action === "status") {
            return {
              content: [{ type: "text", text: "Status ready" }],
              structuredContent: makeBaseStatus({
                prefs: { serialFilters: {} },
              }),
            };
          }
          if (args.action === "read") {
            return {
              content: [{ type: "text", text: "Read 1 line" }],
              structuredContent: {
                widget: "serial",
                action: "read",
                sessionId: "ser-1",
                lines: ["Backtrace: 0x400d1234:0x3ffb2200"],
                cursor: 1,
                nextCursor: 1,
                state: "open",
              },
            };
          }
        }
        return {
          content: [{ type: "text", text: "unchanged" }],
          structuredContent: { unchanged: true, revision: 5 },
        };
      },
    });

    render(
      <SerialApp
        transport={host.transport}
        autoResize={false}
        pollActiveIntervalMs={60_000}
      />,
    );

    await waitFor(() => {
      expect(
        screen.getByText("Backtrace: 0x400d1234:0x3ffb2200"),
      ).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: "Select Visible" }));
    fireEvent.click(screen.getByRole("button", { name: "Decode Backtrace" }));

    await waitFor(() => {
      expect(
        screen.getByText(
          "Project directory or environment is unavailable for offline ELF decoding.",
        ),
      ).toBeInTheDocument();
    });
    expect(
      host.toolCalls.filter((c) => c.name === "pio_decode_backtrace"),
    ).toHaveLength(0);

    fireEvent.click(screen.getByRole("button", { name: "Ask Agent" }));
    await waitFor(() => {
      expect(host.messageRequests).toHaveLength(1);
      const sentText = (
        host.messageRequests[0].content as Array<{ text: string }>
      )[0].text;
      expect(sentText).toContain("Backtrace: 0x400d1234:0x3ffb2200");
    });
  });

  it("renders warning badges for state: reconnecting, keeps Stop enabled while gating Start/Baud/TX Console until open resumes", async () => {
    const parsedRead = parseSerialMonitorPayload({
      widget: "serial",
      action: "read",
      sessionId: "ser-1",
      state: "reconnecting",
      autoReconnect: true,
      reconnectCount: 2,
      lastDisconnectedAt: "2026-12-07T14:00:00.000Z",
      lines: ["--- [pio-serial] USB-CDC disconnected ---"],
      cursor: 1,
      nextCursor: 1,
    });
    expect(parsedRead).toMatchObject({
      action: "read",
      sessionId: "ser-1",
      state: "reconnecting",
      autoReconnect: true,
      reconnectCount: 2,
      lastDisconnectedAt: "2026-12-07T14:00:00.000Z",
    });

    let currentSessionState = "reconnecting";
    const host = createMockHostTransport({
      onToolCall: (name, args) => {
        if (name === "pio_app_snapshot") {
          return {
            content: [{ type: "text", text: "Snapshot ready" }],
            structuredContent: makeBaseSnapshot({
              prefs: { serialFilters: {} },
            }),
          };
        }
        if (name === "pio_app_serial_poll") {
          if (args.action === "status") {
            return {
              content: [{ type: "text", text: "Status ready" }],
              structuredContent: makeBaseStatus({
                sessions: [
                  {
                    sessionId: "ser-old",
                    projectDir: "/Users/dev/esp32-sensor",
                    path: "/dev/cu.usbserial-202",
                    baudRate: 9600,
                    startedAt: "2026-12-07T13:50:00.000Z",
                    state: "stopped",
                  },
                  {
                    sessionId: "ser-1",
                    projectDir: "/Users/dev/esp32-sensor",
                    path: "/dev/cu.usbmodem101",
                    baudRate: 115200,
                    startedAt: "2026-12-07T14:00:00.000Z",
                    state: currentSessionState,
                    autoReconnect: true,
                    reconnectCount: 1,
                    lastDisconnectedAt: "2026-12-07T14:01:00.000Z",
                    spoolLogPath: SPOOL_PATH,
                  },
                ],
                activeSession: null,
                sessionId: null,
                prefs: { serialFilters: {} },
              }),
            };
          }
          if (args.action === "read") {
            return {
              content: [{ type: "text", text: "Read 1" }],
              structuredContent: {
                widget: "serial",
                action: "read",
                sessionId: "ser-1",
                lines: ["--- [pio-serial] USB-CDC disconnected ---"],
                cursor: 1,
                nextCursor: 1,
                state: currentSessionState,
                autoReconnect: true,
                reconnectCount: 1,
              },
            };
          }
        }
        if (name === "pio_serial_monitor" && args.action === "stop") {
          currentSessionState = "stopped";
          return {
            content: [{ type: "text", text: "Stopped" }],
            structuredContent: {
              widget: "serial",
              action: "stop",
              sessionId: "ser-1",
              port: "/dev/cu.usbmodem101",
              state: "stopped",
              session: {
                sessionId: "ser-1",
                projectDir: "/Users/dev/esp32-sensor",
                path: "/dev/cu.usbmodem101",
                baudRate: 115200,
                startedAt: "2026-12-07T14:00:00.000Z",
                state: "stopped",
                spoolLogPath: SPOOL_PATH,
              },
            },
          };
        }
        return {
          content: [{ type: "text", text: "unchanged" }],
          structuredContent: { unchanged: true, revision: 5 },
        };
      },
    });

    render(
      <SerialApp
        transport={host.transport}
        autoResize={false}
        pollActiveIntervalMs={60_000}
      />,
    );

    // Prefers reconnecting session over stopped session and renders warning badges.
    await waitFor(() => {
      const sessionBadge = screen.getByText("ser-1 (reconnecting)");
      expect(sessionBadge).toHaveClass("agy-badge--warning");
    });

    const txBadge = screen.getByText("Reconnecting...");
    expect(txBadge).toHaveClass("agy-badge--warning");

    // Stop stays enabled while Start and Baud stay disabled during reconnecting.
    expect(screen.getByRole("button", { name: "Stop" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Start" })).toBeDisabled();
    expect(screen.getByLabelText("Baud rate")).toBeDisabled();

    // Expand TX Console -> TX input, newline checkbox, and Send remain disabled until open resumes.
    fireEvent.click(screen.getByRole("button", { name: "TX Console" }));
    expect(screen.getByLabelText("TX command input")).toBeDisabled();
    expect(screen.getByLabelText("Append newline")).toBeDisabled();
    expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();

    // Resume state: "open" -> TX controls unlock, badges turn success.
    currentSessionState = "open";
    act(() => {
      host.emitToolResult({
        content: [{ type: "text", text: "Reconnected" }],
        structuredContent: {
          widget: "serial",
          action: "read",
          sessionId: "ser-1",
          lines: ["--- [pio-serial] Reconnected on /dev/cu.usbmodem101 (+85ms, attempt #1) ---"],
          cursor: 2,
          nextCursor: 2,
          state: "open",
          autoReconnect: true,
          reconnectCount: 1,
        },
      });
    });

    await waitFor(() => {
      expect(screen.getByText("ser-1 (open)")).toHaveClass("agy-badge--success");
      expect(screen.getByText("Session Open")).toHaveClass("agy-badge--success");
      expect(screen.getByLabelText("TX command input")).toBeEnabled();
      expect(screen.getByLabelText("Append newline")).toBeEnabled();
      expect(screen.getByRole("button", { name: "Send" })).toBeEnabled();
    });

    // Transition back to reconnecting and cancel via Stop.
    currentSessionState = "reconnecting";
    act(() => {
      host.emitToolResult({
        content: [{ type: "text", text: "Reconnecting again" }],
        structuredContent: {
          widget: "serial",
          action: "read",
          sessionId: "ser-1",
          lines: [],
          cursor: 2,
          nextCursor: 2,
          state: "reconnecting",
        },
      });
    });

    await waitFor(() => {
      expect(screen.getByText("ser-1 (reconnecting)")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
      expect(screen.getByRole("button", { name: "Stop" })).toBeEnabled();
    });

    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    await waitFor(() => {
      expect(host.toolCalls).toContainEqual({
        name: "pio_serial_monitor",
        arguments: { action: "stop", sessionId: "ser-1" },
      });
      expect(screen.getByText("ser-1 (stopped)")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Start" })).toBeEnabled();
      expect(screen.getByLabelText("Baud rate")).toBeEnabled();
    });
  });

  it("updates displayed active port path seamlessly across macOS suffix drift (/dev/cu.usbmodem101 -> /dev/cu.usbmodem102) while preserving buffered lines and monotonic cursor", async () => {
    let activePath = "/dev/cu.usbmodem101";
    let sessionState = "open";
    let readStage = 0;

    const host = createMockHostTransport({
      onToolCall: (name, args) => {
        if (name === "pio_app_snapshot") {
          return {
            content: [{ type: "text", text: "Snapshot ready" }],
            structuredContent: makeBaseSnapshot({
              prefs: { serialFilters: {} },
            }),
          };
        }
        if (name === "pio_app_serial_poll") {
          if (args.action === "status") {
            return {
              content: [{ type: "text", text: "Status ready" }],
              structuredContent: makeBaseStatus({
                sessions: [
                  {
                    sessionId: "ser-1",
                    projectDir: "/Users/dev/esp32-sensor",
                    path: activePath,
                    baudRate: 921600,
                    startedAt: "2026-12-07T14:00:00.000Z",
                    state: sessionState,
                    autoReconnect: true,
                    reconnectCount: activePath.endsWith("102") ? 1 : 0,
                    spoolLogPath: SPOOL_PATH,
                  },
                ],
                activeSession: {
                  sessionId: "ser-1",
                  projectDir: "/Users/dev/esp32-sensor",
                  path: activePath,
                  baudRate: 921600,
                  startedAt: "2026-12-07T14:00:00.000Z",
                  state: sessionState,
                  autoReconnect: true,
                  reconnectCount: activePath.endsWith("102") ? 1 : 0,
                  spoolLogPath: SPOOL_PATH,
                },
                devices: [
                  {
                    port: activePath,
                    description: "ESP32-S3 USB JTAG",
                    hwid: "USB VID:PID=303A:1001 SER=A1B2C3",
                    detectedBoard: "esp32-s3-devkitc-1",
                  },
                ],
                prefs: { serialFilters: {} },
              }),
            };
          }
          if (args.action === "read") {
            readStage += 1;
            if (readStage === 1) {
              return {
                content: [{ type: "text", text: "Initial lines" }],
                structuredContent: {
                  widget: "serial",
                  action: "read",
                  sessionId: "ser-1",
                  lines: ["BOOT_1", "SOAK_TICK_1"],
                  cursor: 2,
                  nextCursor: 2,
                  state: "open",
                },
              };
            }
            return {
              content: [{ type: "text", text: "Drifted read" }],
              structuredContent: {
                widget: "serial",
                action: "read",
                sessionId: "ser-1",
                port: activePath,
                lines: [
                  "--- [pio-serial] USB-CDC disconnected ---",
                  "--- [pio-serial] Reconnected on /dev/cu.usbmodem102 (+110ms, attempt #1) ---",
                  "SOAK_TICK_2",
                ],
                cursor: 5,
                nextCursor: 5,
                state: "open",
                autoReconnect: true,
                reconnectCount: 1,
              },
            };
          }
        }
        return {
          content: [{ type: "text", text: "unchanged" }],
          structuredContent: { unchanged: true, revision: 5 },
        };
      },
    });

    render(
      <SerialApp
        transport={host.transport}
        autoResize={false}
        pollActiveIntervalMs={60_000}
      />,
    );

    const portSelect = screen.getByLabelText("Serial port") as HTMLSelectElement;
    await waitFor(() => {
      expect(portSelect.value).toBe("/dev/cu.usbmodem101");
      expect(screen.getByText("BOOT_1")).toBeInTheDocument();
      expect(screen.getByText("SOAK_TICK_1")).toBeInTheDocument();
      expect(screen.getByText(/cursor 2/i)).toBeInTheDocument();
    });

    // Simulate macOS /dev/cu.usbmodem101 -> /dev/cu.usbmodem102 re-enumeration on Refresh + Read.
    activePath = "/dev/cu.usbmodem102";
    sessionState = "open";
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));

    await waitFor(() => {
      expect(portSelect.value).toBe("/dev/cu.usbmodem102");
      expect(
        screen.queryByRole("option", { name: /\/dev\/cu\.usbmodem101/ }),
      ).not.toBeInTheDocument();
      expect(screen.getByText("/dev/cu.usbmodem102")).toBeInTheDocument();
      expect(screen.getByText("921600 baud")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: "Read" }));

    await waitFor(() => {
      // Pre-disconnect lines and post-reconnect lines coexist with monotonic cursor 5.
      expect(screen.getByText("BOOT_1")).toBeInTheDocument();
      expect(screen.getByText("SOAK_TICK_1")).toBeInTheDocument();
      expect(
        screen.getByText(
          "--- [pio-serial] Reconnected on /dev/cu.usbmodem102 (+110ms, attempt #1) ---",
        ),
      ).toBeInTheDocument();
      expect(screen.getByText("SOAK_TICK_2")).toBeInTheDocument();
      expect(screen.getByText(/Showing 5 of 5 line\(s\) · cursor 5/i)).toBeInTheDocument();
      expect(portSelect.value).toBe("/dev/cu.usbmodem102");
    });
  });
});
