/**
 * Unit & Integration Tests for Unified Inline PIO Firmware Diagnostics (`DiagnosticsApp`)
 * Exercises multi-view widget routing (`backtrace`, `size`, `partition`, `pin-audit`,
 * `telemetry`, `pipeline`, `devices`, unknown placeholder), `backtrace` & `coredump` mode rendering, host
 * capability gates, `toggle-aux-pane` file jumps with copyable fallback, `SizeView`
 * gauges & live search, `PartitionView` offline SVG map/table/fit/issues and
 * compare-mode device diffs, `PinAuditView` GPIO safety matrix, `TelemetryView`
 * power (PPK2/serial/empty + client-side sliders) & memory (sparklines/fragmentation/stacks),
 * `PipelineView` (build cache/errors/running/HIL verify/OTA/unit tests), and
 * `DevicesView` (USB VID/PID, spoolers/locks, macOS drift, targetResolution, portDiagnosis).
 *
 * Provides:
 * - Vitest jsdom suite for `apps/src/diagnostics/**`.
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
import { DiagnosticsApp } from "../diagnostics/DiagnosticsApp";
import { parsePipelineWidgetPayload } from "../diagnostics/types";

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
  onSendMessage?: (
    params: Record<string, unknown>,
  ) => Promise<Record<string, unknown>> | Record<string, unknown>;
  onUpdateModelContext?: (
    params: Record<string, unknown>,
  ) => Promise<Record<string, unknown>> | Record<string, unknown>;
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

  const emitToolInput = (args: Record<string, unknown>) => {
    transport.onmessage?.({
      jsonrpc: "2.0",
      method: "ui/notifications/tool-input",
      params: { arguments: args },
    } as JSONRPCMessage);
  };

  const emitToolResult = (result: Record<string, unknown>) => {
    transport.onmessage?.({
      jsonrpc: "2.0",
      method: "ui/notifications/tool-result",
      params: result,
    } as JSONRPCMessage);
  };

  const emitToolCancelled = (reason: string) => {
    transport.onmessage?.({
      jsonrpc: "2.0",
      method: "ui/notifications/tool-cancelled",
      params: { reason },
    } as JSONRPCMessage);
  };

  return {
    transport,
    toolCalls,
    auxPaneRequests,
    messageRequests,
    modelContextRequests,
    emitToolInput,
    emitToolResult,
    emitToolCancelled,
  };
}

const SAMPLE_ELF_SHA = "c".repeat(64);
const SAMPLE_CORE_SHA = "d".repeat(64);

function makeBacktracePayload(overrides: Record<string, unknown> = {}) {
  return {
    widget: "backtrace",
    mode: "backtrace",
    ok: true,
    projectDir: "/Users/dev/esp32-sensor",
    environment: "esp32s3",
    elf: {
      sha256: SAMPLE_ELF_SHA,
      path: "/Users/dev/esp32-sensor/.pio/build/esp32s3/firmware.elf",
      architecture: "xtensa",
      bits: 32,
      size: 420000,
    },
    artifactIdentity: "matched_expected_elf",
    flashedFirmwareVerified: false,
    causes: ["Guru Meditation Error: Core  1 panic'ed (LoadProhibited)."],
    resetReasons: ["POWERON"],
    backtraceCorrupted: true,
    frames: [
      {
        address: "0x400d1234",
        role: "backtrace",
        frame: 0,
        register: null,
        function: "sensor_read_i2c",
        file: "/Users/dev/esp32-sensor/src/sensor.cpp",
        line: 88,
        resolved: true,
        inlined: [
          {
            function: "i2c_wait_bus",
            file: "/Users/dev/esp32-sensor/src/i2c_bus.hpp",
            line: 24,
          },
        ],
      },
      {
        address: "0x40089abc",
        role: "backtrace",
        frame: 1,
        register: null,
        function: null,
        file: null,
        line: null,
        resolved: false,
        inlined: [],
      },
    ],
    ...overrides,
  };
}

function makeSizePayload(overrides: Record<string, unknown> = {}) {
  return {
    widget: "size",
    ok: true,
    projectDir: "/Users/dev/esp32-sensor",
    environment: "esp32s3",
    elf: {
      sha256: SAMPLE_ELF_SHA,
      path: "/Users/dev/esp32-sensor/.pio/build/esp32s3/firmware.elf",
    },
    memorySource: "platformio",
    memory: {
      ram: { usedBytes: 42000, totalBytes: 327680, percent: 12.8 },
      flash: { usedBytes: 512000, totalBytes: 1048576, percent: 48.8 },
    },
    memoryUnavailableReason: null,
    totals: {
      text: 480000,
      data: 32000,
      bss: 10000,
      flashEstimate: 512000,
      ramEstimate: 42000,
    },
    sections: [
      { section: ".flash.text", size: 420000, address: "0x42000020", region: "flash" },
      { section: ".dram0.bss", size: 10000, address: "0x3fca0000", region: "ram" },
    ],
    symbolCount: 3,
    filter: null,
    topSymbols: [
      {
        name: "wifi_init_task",
        size: 8192,
        type: "T",
        address: "0x42001000",
        kind: "code",
        file: "/Users/dev/esp32-sensor/src/wifi.cpp",
        line: 55,
      },
      {
        name: "kCertBundle",
        size: 4096,
        type: "R",
        address: "0x3c020000",
        kind: "rodata",
        file: "/Users/dev/esp32-sensor/src/certs.cpp",
        line: 12,
      },
      {
        name: "g_rxBuffer",
        size: 2048,
        type: "B",
        address: "0x3fca0400",
        kind: "bss",
        file: "/Users/dev/esp32-sensor/src/serial.cpp",
        line: 19,
      },
    ],
    topFiles: [
      {
        file: "src/wifi.cpp",
        size: 8192,
        symbols: 1,
        code: 8192,
        data: 0,
        bss: 0,
        rodata: 0,
      },
    ],
    notes: ["Static RAM excludes runtime stack and heap consumption."],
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

describe("DiagnosticsApp", () => {
  it("shows loading card on toolInput and renders cancellation/error states cleanly", async () => {
    const host = createMockHostTransport();
    render(<DiagnosticsApp transport={host.transport} autoResize={false} />);

    await waitFor(() => {
      expect(
        screen.getByText("Awaiting diagnostic tool result..."),
      ).toBeInTheDocument();
    });

    act(() => {
      host.emitToolInput({ environment: "esp32s3" });
    });
    await waitFor(() => {
      expect(
        screen.getByText("Running firmware diagnostics for esp32s3..."),
      ).toBeInTheDocument();
    });

    act(() => {
      host.emitToolCancelled("User aborted");
    });
    await waitFor(() => {
      expect(
        screen.getByText("Diagnostic execution cancelled: User aborted"),
      ).toBeInTheDocument();
    });

    act(() => {
      host.emitToolResult({
        isError: true,
        content: [{ type: "text", text: "ELF missing" }],
        structuredContent: {
          success: false,
          code: "ANALYSIS_ELF_INVALID",
          message: "Expected firmware.elf was not found.",
        },
      });
    });
    await waitFor(() => {
      expect(
        screen.getByText("Expected firmware.elf was not found."),
      ).toBeInTheDocument();
    });
  });

  it("renders backtrace mode with resolved/unresolved/inlined frames, capability-gated actions, and toggle-aux-pane fallback", async () => {
    let auxOutcome:
      | {
          result?: Record<string, unknown>;
          error?: { code: number; message: string };
        }
      | undefined = { result: { isError: false } };

    const host = createMockHostTransport({
      onToggleAuxPane: () => auxOutcome ?? { result: { isError: false } },
      onSendMessage: () => ({
        _meta: {
          "com.google.antigravity/message": { conversationId: "conv-bg-42" },
        },
      }),
    });

    render(<DiagnosticsApp transport={host.transport} autoResize={false} />);

    act(() => {
      host.emitToolResult({
        content: [{ type: "text", text: "Decoded 2 frames" }],
        structuredContent: makeBacktracePayload(),
      });
    });

    await waitFor(() => {
      expect(screen.getByTestId("backtrace-view")).toBeInTheDocument();
    });

    expect(
      screen.getByText("Guru Meditation Error: Core 1 panic'ed (LoadProhibited)."),
    ).toBeInTheDocument();
    expect(screen.getByText("Reset: POWERON")).toBeInTheDocument();
    expect(screen.getByText("Backtrace Corrupted")).toBeInTheDocument();
    expect(screen.getByText("matched_expected_elf")).toBeInTheDocument();
    expect(screen.getByText(`ELF ${SAMPLE_ELF_SHA.slice(0, 12)}`)).toBeInTheDocument();

    // Resolved frame + inlined call + unresolved frame
    expect(screen.getByText("sensor_read_i2c")).toBeInTheDocument();
    expect(screen.getByText("i2c_wait_bus")).toBeInTheDocument();
    expect(screen.getByText("resolved")).toBeInTheDocument();
    expect(screen.getAllByText("??").length).toBeGreaterThanOrEqual(2);

    // Clickable file:line jump succeeds via toggle-aux-pane
    fireEvent.click(
      screen.getByRole("button", {
        name: "/Users/dev/esp32-sensor/src/sensor.cpp:88",
      }),
    );
    await waitFor(() => {
      expect(host.auxPaneRequests).toEqual([
        {
          tabType: "fileView",
          uri: "file:///Users/dev/esp32-sensor/src/sensor.cpp",
        },
      ]);
    });
    expect(
      screen.queryByLabelText("Copyable File Location Fallback"),
    ).toBeNull();

    // When toggle-aux-pane returns isError: true, shows copyable path fallback
    auxOutcome = { result: { isError: true } };
    fireEvent.click(
      screen.getByRole("button", {
        name: "/Users/dev/esp32-sensor/src/i2c_bus.hpp:24",
      }),
    );
    await waitFor(() => {
      const fallback = screen.getByLabelText("Copyable File Location Fallback");
      expect(
        within(fallback).getByText(
          "/Users/dev/esp32-sensor/src/i2c_bus.hpp:24",
        ),
      ).toBeInTheDocument();
    });

    // Attach Frame -> ui/update-model-context
    const attachBtns = screen.getAllByRole("button", { name: "Attach Frame" });
    expect(attachBtns.length).toBe(2);
    fireEvent.click(attachBtns[0]);
    await waitFor(() => {
      expect(host.modelContextRequests).toHaveLength(1);
      expect(screen.getByRole("button", { name: "Attached" })).toBeInTheDocument();
    });

    // Investigate in Background -> ui/message with target: "new"
    fireEvent.click(
      screen.getByRole("button", { name: "Investigate in Background" }),
    );
    await waitFor(() => {
      expect(host.messageRequests).toHaveLength(1);
      expect(host.messageRequests[0]).toMatchObject({
        role: "user",
        _meta: { "com.google.antigravity/message": { target: "new" } },
      });
      expect(
        screen.getByText("Background investigation started (conv-bg-42)"),
      ).toBeInTheDocument();
    });
  });

  it("hides Attach Frame and Investigate in Background on global surfaces lacking capabilities", async () => {
    const host = createMockHostTransport({
      hostCapabilities: { serverTools: {} },
    });

    render(<DiagnosticsApp transport={host.transport} autoResize={false} />);

    act(() => {
      host.emitToolResult({
        content: [{ type: "text", text: "Decoded" }],
        structuredContent: makeBacktracePayload({
          artifactIdentity: "current_elf_only",
        }),
      });
    });

    await waitFor(() => {
      expect(screen.getByText("Global Surface")).toBeInTheDocument();
      expect(screen.getByText("current_elf_only")).toBeInTheDocument();
    });

    expect(
      screen.queryByRole("button", { name: "Attach Frame" }),
    ).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Investigate in Background" }),
    ).toBeNull();
  });

  it("renders coredump mode with crashed_task, reason, registers, stack lines, and XSS-safe output", async () => {
    const host = createMockHostTransport();
    render(<DiagnosticsApp transport={host.transport} autoResize={false} />);

    act(() => {
      host.emitToolResult({
        content: [{ type: "text", text: "Coredump analyzed" }],
        structuredContent: {
          widget: "backtrace",
          mode: "coredump",
          ok: true,
          analyzed: true,
          projectDir: "/Users/dev/esp32-sensor",
          environment: "esp32s3",
          elfPath: "/Users/dev/esp32-sensor/.pio/build/esp32s3/firmware.elf",
          elf: { sha256: SAMPLE_ELF_SHA },
          core_sha256: SAMPLE_CORE_SHA,
          crashed_task: "loopTask",
          reason: "Guru Meditation Error: Core 0 panic'ed (InstrFetchProhibited)",
          backtrace: [
            "#0  0x400d5500 in app_main () at src/main.cpp:40",
            "#1  0x40081234 in main_task ()",
          ],
          registers: {
            PC: "0x400d5500",
            SP: "0x3ffb8000",
          },
          output: "\x1b[31mCRASH\x1b[0m\n<script>alert(1)</script>",
          truncated: true,
        },
      });
    });

    await waitFor(() => {
      expect(screen.getByText("Offline Coredump Analysis")).toBeInTheDocument();
    });

    expect(screen.getByText("loopTask")).toBeInTheDocument();
    expect(
      screen.getByText(
        "Guru Meditation Error: Core 0 panic'ed (InstrFetchProhibited)",
      ),
    ).toBeInTheDocument();
    expect(screen.getByText(`Core ${SAMPLE_CORE_SHA.slice(0, 12)}`)).toBeInTheDocument();
    expect(
      screen.getByText("#0 0x400d5500 in app_main () at src/main.cpp:40"),
    ).toBeInTheDocument();
    expect(screen.getByText("0x3ffb8000")).toBeInTheDocument();

    const outputSection = screen.getByLabelText("Coredump Analyzer Output");
    expect(within(outputSection).getByText("CRASH")).toBeInTheDocument();
    expect(
      within(outputSection).getByText("<script>alert(1)</script>"),
    ).toBeInTheDocument();
    expect(outputSection.querySelector("script")).toBeNull();
  });

  it("renders size mode gauges, section bars, topFiles, and queries pio_app_query_size_symbols on search/section/paging", async () => {
    const host = createMockHostTransport({
      onToggleAuxPane: () => ({ result: { isError: true } }),
      onToolCall: (name, args) => {
        if (name === "pio_app_query_size_symbols") {
          const offset = typeof args.offset === "number" ? args.offset : 0;
          if (args.section === "rodata") {
            return {
              content: [{ type: "text", text: "1 matched" }],
              structuredContent: {
                widget: "size",
                projectDir: args.projectDir,
                environment: args.environment,
                totalMatched: 1,
                offset: 0,
                limit: 50,
                symbols: [
                  {
                    name: "kCertBundle",
                    size: 4096,
                    type: "R",
                    address: "0x3c020000",
                    kind: "rodata",
                    file: "/Users/dev/esp32-sensor/src/certs.cpp",
                    line: 12,
                  },
                ],
                elfSha256: SAMPLE_ELF_SHA,
              },
            };
          }

          if (offset >= 50) {
            return {
              content: [{ type: "text", text: "page 2" }],
              structuredContent: {
                widget: "size",
                projectDir: args.projectDir,
                environment: args.environment,
                totalMatched: 75,
                offset: 50,
                limit: 50,
                symbols: [
                  {
                    name: "wifi_page2_symbol",
                    size: 512,
                    type: "T",
                    address: "0x42009900",
                    kind: "code",
                    file: "/Users/dev/esp32-sensor/src/wifi.cpp",
                    line: 200,
                  },
                ],
                elfSha256: SAMPLE_ELF_SHA,
              },
            };
          }

          return {
            content: [{ type: "text", text: "75 matched" }],
            structuredContent: {
              widget: "size",
              projectDir: args.projectDir,
              environment: args.environment,
              totalMatched: 75,
              offset: 0,
              limit: 50,
              symbols: Array.from({ length: 50 }, (_, idx) => ({
                name: `wifi_sym_${idx}`,
                size: 1000 - idx,
                type: "T",
                address: `0x4200${idx.toString(16).padStart(4, "0")}`,
                kind: "code",
                file: "/Users/dev/esp32-sensor/src/wifi.cpp",
                line: idx + 1,
              })),
              elfSha256: SAMPLE_ELF_SHA,
            },
          };
        }
        return { content: [], structuredContent: {} };
      },
    });

    render(
      <DiagnosticsApp
        transport={host.transport}
        autoResize={false}
        searchDebounceMs={10}
      />,
    );

    act(() => {
      host.emitToolResult({
        content: [{ type: "text", text: "Size report ready" }],
        structuredContent: makeSizePayload(),
      });
    });

    await waitFor(() => {
      expect(screen.getByTestId("size-view")).toBeInTheDocument();
    });

    // Gauges, sections, topFiles, and initial symbols
    expect(screen.getByRole("progressbar", { name: "Flash usage" })).toHaveAttribute(
      "aria-valuenow",
      "48.8",
    );
    expect(screen.getByRole("progressbar", { name: "RAM usage" })).toHaveAttribute(
      "aria-valuenow",
      "12.8",
    );
    expect(screen.getByText(".flash.text")).toBeInTheDocument();
    expect(screen.getByText(".dram0.bss")).toBeInTheDocument();
    expect(screen.getByText("src/wifi.cpp")).toBeInTheDocument();
    expect(screen.getByText("wifi_init_task")).toBeInTheDocument();

    // Debounced live search invokes pio_app_query_size_symbols with query & expectedElfSha256
    fireEvent.change(screen.getByLabelText("Filter symbols"), {
      target: { value: "wifi" },
    });

    await waitFor(() => {
      expect(host.toolCalls).toContainEqual({
        name: "pio_app_query_size_symbols",
        arguments: {
          projectDir: "/Users/dev/esp32-sensor",
          environment: "esp32s3",
          query: "wifi",
          offset: 0,
          limit: 50,
          expectedElfSha256: SAMPLE_ELF_SHA,
        },
      });
      expect(screen.getByText("Showing 1–50 of 75")).toBeInTheDocument();
    });

    // Next page pagination
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    await waitFor(() => {
      expect(screen.getByText("wifi_page2_symbol")).toBeInTheDocument();
      expect(screen.getByText("Showing 51–51 of 75")).toBeInTheDocument();
    });

    // Section filter
    fireEvent.change(screen.getByLabelText("Filter by section"), {
      target: { value: "rodata" },
    });
    await waitFor(() => {
      expect(host.toolCalls).toContainEqual({
        name: "pio_app_query_size_symbols",
        arguments: {
          projectDir: "/Users/dev/esp32-sensor",
          environment: "esp32s3",
          query: "wifi",
          section: "rodata",
          offset: 0,
          limit: 50,
          expectedElfSha256: SAMPLE_ELF_SHA,
        },
      });
      expect(screen.getByText("kCertBundle")).toBeInTheDocument();
    });

    // Clickable symbol file path falls back to copyable banner when toggle-aux-pane returns isError: true
    fireEvent.click(
      screen.getByRole("button", {
        name: "/Users/dev/esp32-sensor/src/certs.cpp:12",
      }),
    );
    await waitFor(() => {
      const fallback = screen.getByLabelText("Copyable File Location Fallback");
      expect(
        within(fallback).getByText("/Users/dev/esp32-sensor/src/certs.cpp:12"),
      ).toBeInTheDocument();
    });
  });

  it("renders clean placeholder card for unknown future diagnostic widgets", async () => {
    const host = createMockHostTransport();
    render(<DiagnosticsApp transport={host.transport} autoResize={false} />);

    act(() => {
      host.emitToolResult({
        content: [{ type: "text", text: "Future diagnostic" }],
        structuredContent: {
          widget: "future-widget",
        },
      });
    });

    await waitFor(() => {
      const placeholder = screen.getByTestId("unknown-widget-placeholder");
      expect(placeholder).toBeInTheDocument();
      expect(
        within(placeholder).getByText(
          "Diagnostic view 'future-widget' is not yet enabled in this bundle.",
        ),
      ).toBeInTheDocument();
    });
  });

  it("renders partition offline mode with SVG flash map, table, application_fit, issues, artifact jumps, and Ask Agent to Fix Partition", async () => {
    let auxOutcome:
      | { result?: Record<string, unknown> }
      | undefined = { result: { isError: false } };

    const host = createMockHostTransport({
      onToggleAuxPane: () => auxOutcome ?? { result: { isError: false } },
    });

    render(<DiagnosticsApp transport={host.transport} autoResize={false} />);

    act(() => {
      host.emitToolResult({
        content: [{ type: "text", text: "3 partition(s) inspected" }],
        structuredContent: {
          widget: "partition",
          mode: "offline",
          ok: false,
          summary: "3 partition(s) inspected from offline artifacts. 1 layout error(s), 1 warning(s).",
          projectDir: "/Users/dev/esp32-sensor",
          environment: "esp32s3",
          board: "esp32-s3-devkitc-1",
          mcu: "esp32s3",
          table_offset: 0x8000,
          table_end: 0x310000,
          flash_size: 4194304,
          firmware_size: 1050000,
          table_source: "board_build.partitions",
          error_count: 1,
          warning_count: 1,
          partitions: [
            {
              name: "nvs",
              type: "data",
              subtype: "nvs",
              offset: 0x9000,
              size: 0x5000,
              flags: ["encrypted"],
              offset_hex: "0x9000",
              size_hex: "0x5000",
              end_hex: "0xe000",
            },
            {
              name: "app0",
              type: "app",
              subtype: "ota_0",
              offset: 0x10000,
              size: 0x100000,
              flags: ["readonly"],
              offset_hex: "0x10000",
              size_hex: "0x100000",
              end_hex: "0x110000",
            },
            {
              name: "spiffs",
              type: "data",
              subtype: "spiffs",
              offset: 0x110000,
              size: 0x200000,
              flags: [],
              offset_hex: "0x110000",
              size_hex: "0x200000",
              end_hex: "0x310000",
            },
          ],
          application_fit: [
            {
              name: "app0",
              size: 1048576,
              firmware_size: 1050000,
              fits: false,
              used_percent: 100.1,
            },
          ],
          issues: [
            {
              severity: "error",
              code: "app_too_big",
              message: "Firmware exceeds app partition app0.",
              fix: "Increase app0 size in partitions.csv or reduce firmware size.",
            },
            {
              severity: "warning",
              code: "single_ota_slot",
              message: "Only one OTA application slot is available.",
              fix: "Add an ota_1 slot for rollback safety.",
            },
          ],
          artifacts: {
            table: {
              path: "/Users/dev/esp32-sensor/partitions.csv",
              size: 420,
              sha256: "a".repeat(64),
            },
            firmware: {
              path: "/Users/dev/esp32-sensor/.pio/build/esp32s3/firmware.bin",
              size: 1050000,
              sha256: "b".repeat(64),
            },
            observed_table: null,
          },
        },
      });
    });

    await waitFor(() => {
      expect(screen.getByTestId("partition-view")).toBeInTheDocument();
    });

    // Proportional SVG map + axis ticks
    const svg = screen.getByRole("img", { name: "Flash Partition Map" });
    expect(svg).toBeInTheDocument();
    expect(svg.querySelectorAll("rect.agy-diag-part-rect")).toHaveLength(3);
    expect(svg.getAttribute("xmlns")).toBeNull();

    // Table entries + flags
    const tableSection = screen.getByLabelText("Partition Table Entries");
    expect(within(tableSection).getAllByText("nvs").length).toBeGreaterThanOrEqual(2);
    expect(within(tableSection).getByText("app0")).toBeInTheDocument();
    expect(within(tableSection).getByText("encrypted")).toBeInTheDocument();
    expect(within(tableSection).getByText("readonly")).toBeInTheDocument();
    expect(within(tableSection).getByText("0x10000")).toBeInTheDocument();

    // Application fit gauge
    expect(
      screen.getByRole("progressbar", { name: "app0 application fit" }),
    ).toHaveAttribute("aria-valuenow", "100.1");
    expect(screen.getByText("Exceeds (100.1%)")).toBeInTheDocument();

    // Issues
    expect(screen.getByText("app_too_big")).toBeInTheDocument();
    expect(
      screen.getByText("Firmware exceeds app partition app0."),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "Fix: Increase app0 size in partitions.csv or reduce firmware size.",
      ),
    ).toBeInTheDocument();

    // Clickable artifact jump -> toggle-aux-pane
    fireEvent.click(
      screen.getByRole("button", {
        name: "/Users/dev/esp32-sensor/partitions.csv",
      }),
    );
    await waitFor(() => {
      expect(host.auxPaneRequests).toEqual([
        {
          tabType: "fileView",
          uri: "file:///Users/dev/esp32-sensor/partitions.csv",
        },
      ]);
    });

    // Copyable fallback when toggle-aux-pane returns isError: true
    auxOutcome = { result: { isError: true } };
    fireEvent.click(
      screen.getByRole("button", {
        name: "/Users/dev/esp32-sensor/.pio/build/esp32s3/firmware.bin",
      }),
    );
    await waitFor(() => {
      const fallback = screen.getByLabelText("Copyable File Location Fallback");
      expect(
        within(fallback).getByText(
          "/Users/dev/esp32-sensor/.pio/build/esp32s3/firmware.bin",
        ),
      ).toBeInTheDocument();
    });

    // Capability-gated Ask Agent to Fix Partition -> ui/message
    fireEvent.click(
      screen.getByRole("button", { name: "Ask Agent to Fix Partition" }),
    );
    await waitFor(() => {
      expect(host.messageRequests).toHaveLength(1);
      expect(host.messageRequests[0]).toMatchObject({ role: "user" });
      expect(
        JSON.stringify(host.messageRequests[0]),
      ).toContain("app_too_big");
      expect(
        screen.getByText("Sent partition fix request to chat"),
      ).toBeInTheDocument();
    });
  });

  it("renders partition compare mode diffs, erased-sector alert, and hides chat action on global surface", async () => {
    const host = createMockHostTransport({
      hostCapabilities: { serverTools: {} },
    });
    render(<DiagnosticsApp transport={host.transport} autoResize={false} />);

    act(() => {
      host.emitToolResult({
        content: [{ type: "text", text: "Compare diff" }],
        structuredContent: {
          widget: "partition",
          mode: "compare",
          ok: false,
          port: "/dev/cu.usbmodem14101",
          partitions: [],
          device: {
            port: "/dev/cu.usbmodem14101",
            erased: false,
            sha256: "f".repeat(64),
            offset: 0x8000,
            partitions: [],
            diff: [
              {
                name: "otadata",
                kind: "missing_on_device",
                expected: {
                  name: "otadata",
                  type: "data",
                  subtype: "ota",
                  offset: 0xe000,
                  size: 0x2000,
                  flags: [],
                  offset_hex: "0xe000",
                  size_hex: "0x2000",
                  end_hex: "0x10000",
                },
              },
              {
                name: "app0",
                kind: "changed",
                fields: ["size", "flags"],
                expected: {
                  name: "app0",
                  type: "app",
                  subtype: "ota_0",
                  offset: 0x10000,
                  size: 0x140000,
                  flags: ["encrypted"],
                },
                device: {
                  name: "app0",
                  type: "app",
                  subtype: "ota_0",
                  offset: 0x10000,
                  size: 0x100000,
                  flags: [],
                },
              },
              {
                name: "factory",
                kind: "extra_on_device",
                device: {
                  name: "factory",
                  type: "app",
                  subtype: "factory",
                  offset: 0x110000,
                  size: 0x100000,
                  flags: [],
                },
              },
            ],
          },
        },
      });
    });

    await waitFor(() => {
      expect(
        screen.getByLabelText("Device Partition Comparison"),
      ).toBeInTheDocument();
    });

    expect(screen.getByText("/dev/cu.usbmodem14101")).toBeInTheDocument();
    expect(screen.getByText(`SHA ${"f".repeat(12)}`)).toBeInTheDocument();
    expect(screen.getByText("missing_on_device")).toBeInTheDocument();
    expect(screen.getByText("changed")).toBeInTheDocument();
    expect(screen.getByText("extra_on_device")).toBeInTheDocument();
    expect(screen.getByText("Global Surface")).toBeInTheDocument();
    expect(
      screen.getByText("No partitions available to render on the flash map."),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Ask Agent to Fix Partition" }),
    ).toBeNull();

    // Erased device alert
    act(() => {
      host.emitToolResult({
        content: [{ type: "text", text: "Device erased" }],
        structuredContent: {
          widget: "partition",
          mode: "compare",
          ok: false,
          partitions: [],
          device: {
            port: "/dev/cu.usbmodem14101",
            erased: true,
            partitions: [],
            diff: [],
          },
        },
      });
    });

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(
        "Device partition sector is erased",
      );
    });

    // In-sync state
    act(() => {
      host.emitToolResult({
        content: [{ type: "text", text: "In sync" }],
        structuredContent: {
          widget: "partition",
          mode: "compare",
          ok: true,
          partitions: [],
          device: {
            port: "/dev/cu.usbmodem14101",
            erased: false,
            partitions: [],
            diff: [],
          },
        },
      });
    });

    await waitFor(() => {
      expect(screen.getByText("In Sync")).toBeInTheDocument();
    });
  });

  it("renders pin-audit view with boardReport matrix, relative file jump fallback, and Swap to Safe GPIO", async () => {
    const host = createMockHostTransport({
      onToggleAuxPane: () => ({ result: { isError: true } }),
    });

    render(<DiagnosticsApp transport={host.transport} autoResize={false} />);

    act(() => {
      host.emitToolResult({
        content: [{ type: "text", text: "2 finding(s)" }],
        structuredContent: {
          widget: "pin-audit",
          projectDir: "/Users/dev/esp32-sensor",
          environment: "esp32dev",
          boardId: "esp32dev",
          findingCount: 2,
          findings: [
            {
              pin: 6,
              severity: "high",
              reason: "GPIO6 is connected to integrated SPI flash.",
              recommendation: "Move SPI peripheral CS/SCK to GPIO25 or GPIO26.",
              saferAlternatives: [25, 26],
              file: "src/main.cpp",
              line: 18,
            },
            {
              pin: 12,
              severity: "medium",
              reason: "GPIO12 is a boot strapping pin selecting flash voltage.",
              recommendation: "Avoid external pull-ups or use GPIO27.",
              saferAlternatives: [27],
            },
          ],
          boardReport: {
            boardId: "esp32dev",
            platform: "espressif32",
            mcu: "ESP32",
            frameworks: ["arduino"],
            flashBytes: 4194304,
            ramBytes: 327680,
            dangerousPins: [0, 2, 4, 5, 12, 15],
            inputOnlyPins: [34, 35, 36, 37, 38, 39],
            flashSpiPins: [6, 7, 8, 9, 10, 11],
            recommendedMonitorBaudRate: 115200,
          },
        },
      });
    });

    await waitFor(() => {
      expect(screen.getByTestId("pin-audit-view")).toBeInTheDocument();
    });

    expect(screen.getAllByText("esp32dev").length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText("2 finding(s)")).toBeInTheDocument();
    expect(screen.getByText("115200 baud")).toBeInTheDocument();

    // Matrix categories
    const matrix = screen.getByLabelText("ESP32 GPIO Safety Matrix");
    expect(matrix.querySelector('[data-pin="6"]')).toHaveAttribute(
      "data-pin-role",
      "flagged",
    );
    expect(matrix.querySelector('[data-pin="7"]')).toHaveAttribute(
      "data-pin-role",
      "flash-spi",
    );
    expect(matrix.querySelector('[data-pin="0"]')).toHaveAttribute(
      "data-pin-role",
      "strapping",
    );
    expect(matrix.querySelector('[data-pin="34"]')).toHaveAttribute(
      "data-pin-role",
      "input-only",
    );
    expect(matrix.querySelector('[data-pin="25"]')).toHaveAttribute(
      "data-pin-role",
      "safe",
    );

    // Clickable relative finding file:line resolves against projectDir and falls back cleanly
    fireEvent.click(
      screen.getByRole("button", { name: "src/main.cpp:18" }),
    );
    await waitFor(() => {
      expect(host.auxPaneRequests).toEqual([
        {
          tabType: "fileView",
          uri: "file:///Users/dev/esp32-sensor/src/main.cpp",
        },
      ]);
      const fallback = screen.getByLabelText("Copyable File Location Fallback");
      expect(
        within(fallback).getByText("/Users/dev/esp32-sensor/src/main.cpp:18"),
      ).toBeInTheDocument();
    });

    // Capability-gated Swap to Safe GPIO -> ui/message
    fireEvent.click(
      screen.getByRole("button", { name: "Swap to Safe GPIO" }),
    );
    await waitFor(() => {
      expect(host.messageRequests).toHaveLength(1);
      expect(host.messageRequests[0]).toMatchObject({ role: "user" });
      expect(JSON.stringify(host.messageRequests[0])).toContain("GPIO6");
      expect(JSON.stringify(host.messageRequests[0])).toContain("GPIO25");
      expect(
        screen.getByText("Sent safe GPIO swap request to chat"),
      ).toBeInTheDocument();
    });
  });

  it("falls back to esp32Profile when boardReport is null and hides Swap to Safe GPIO on global surface", async () => {
    const host = createMockHostTransport({
      hostCapabilities: { serverTools: {} },
    });

    render(<DiagnosticsApp transport={host.transport} autoResize={false} />);

    act(() => {
      host.emitToolResult({
        content: [{ type: "text", text: "1 finding(s)" }],
        structuredContent: {
          widget: "pin-audit",
          projectDir: "/Users/dev/esp32-sensor",
          boardId: "esp32",
          findingCount: 1,
          findings: [
            {
              pin: 0,
              severity: "medium",
              reason: "GPIO0 controls bootloader mode.",
              recommendation: "Prefer GPIO25.",
              saferAlternatives: [25],
            },
          ],
          boardReport: null,
          esp32Profile: {
            key: "esp32",
            title: "ESP32 Family",
            defaultMonitorBaudRate: 115200,
            pinProfile: {
              dangerousPins: [0, 2, 4, 5, 12, 15],
              inputOnlyPins: [34, 35, 36, 37, 38, 39],
              flashSpiPins: [6, 7, 8, 9, 10, 11],
              saferAlternatives: [25, 26, 27],
            },
          },
        },
      });
    });

    await waitFor(() => {
      expect(screen.getByTestId("pin-audit-view")).toBeInTheDocument();
    });

    expect(screen.getByText("Profile Fallback: esp32")).toBeInTheDocument();
    expect(screen.getByText("Global Surface")).toBeInTheDocument();
    const matrix = screen.getByLabelText("ESP32 GPIO Safety Matrix");
    expect(matrix.querySelector('[data-pin="0"]')).toHaveAttribute(
      "data-pin-role",
      "flagged",
    );
    expect(matrix.querySelector('[data-pin="26"]')).toHaveAttribute(
      "data-pin-role",
      "safe",
    );
    expect(
      screen.queryByRole("button", { name: "Swap to Safe GPIO" }),
    ).toBeNull();
  });

  it("renders telemetry power mode (ppk2 passive ampere), handles SVG gaps & client-side sliders with zero toolCalls", async () => {
    const host = createMockHostTransport();
    render(<DiagnosticsApp transport={host.transport} autoResize={false} />);

    act(() => {
      host.emitToolResult({
        content: [{ type: "text", text: "1000 complete PPK2 windows" }],
        structuredContent: {
          widget: "telemetry",
          mode: "power",
          ppk2Mode: "ampere",
          source: "ppk2",
          ok: true,
          projectDir: "/Users/dev/esp32-sensor",
          port: "/dev/cu.usbmodemPPK2",
          dutPort: "/dev/cu.usbmodemDUT1",
          seconds: 10,
          sample_count: 1000,
          raw_sample_count: 1000000,
          collection_complete: true,
          output_off_written: true,
          current_limit_ma: 500,
          voltage_mv: 3300,
          provenance: "external_meter",
          average_ma: 20,
          min_ma: 1.5,
          max_ma: 80,
          p95_ma: 68,
          duration_s: 10,
          charge_uah: 55.556,
          energy_mwh: 0.1833,
          threshold_ma: 10,
          threshold_source: "auto_bimodal",
          sleep_fraction: 0.5,
          sleep_avg_ma: 2,
          active_avg_ma: 45,
          battery_1000mah_hours: 50,
          battery_estimate_basis:
            "ideal_capacity_at_observed_average_excludes_losses",
          timeline: [
            { t_s: 0, avg_ma: 2 },
            { t_s: 2.5, avg_ma: 4 },
            { t_s: 5, avg_ma: null },
            { t_s: 7.5, avg_ma: 35 },
            { t_s: 10, avg_ma: 65 },
          ],
          summary: "1000 complete PPK2 current windows collected.",
        },
      });
    });

    await waitFor(() => {
      expect(screen.getByTestId("telemetry-view")).toBeInTheDocument();
    });

    expect(screen.getByText("ppk2")).toBeInTheDocument();
    expect(screen.getByText("ampere (passive)")).toBeInTheDocument();
    expect(screen.getByText("external_meter")).toBeInTheDocument();
    expect(screen.getByText("Port: /dev/cu.usbmodemPPK2")).toBeInTheDocument();
    expect(screen.getByText("DUT: /dev/cu.usbmodemDUT1")).toBeInTheDocument();
    expect(screen.getByText("Output Off: written")).toBeInTheDocument();

    // SVG chart has no xmlns and no NaN coordinates across null gaps
    const svg = screen.getByRole("img", { name: "Current Waveform Chart" });
    expect(svg).toBeInTheDocument();
    expect(svg.getAttribute("xmlns")).toBeNull();
    expect(svg.innerHTML).not.toContain("NaN");

    // Initial projected runtime at 1000 mAh / 20 mA = 50.0 h (2.1 days)
    expect(
      screen.getByText("Projected Runtime: 50.0 h (2.1 days)"),
    ).toBeInTheDocument();
    expect(screen.getByText(/Sleep Share: 50.0%/)).toBeInTheDocument();

    const thresholdLineBefore = screen.getByTestId("sleep-threshold-line");
    const yBefore = thresholdLineBefore.getAttribute("y1");

    // Move Sleep Threshold slider to 40 mA (covers t=0, 2.5, 7.5 => 3/4 buckets = 75.0%)
    const thresholdSlider = screen.getByLabelText("Sleep Threshold (mA)");
    fireEvent.change(thresholdSlider, { target: { value: "40" } });

    await waitFor(() => {
      expect(screen.getByTestId("sleep-threshold-line")).toHaveAttribute(
        "data-threshold-ma",
        "40",
      );
      expect(
        screen.getByTestId("sleep-threshold-line").getAttribute("y1"),
      ).not.toBe(yBefore);
      expect(
        screen.getByText("Sleep Share: 75.0% (3/4 buckets)"),
      ).toBeInTheDocument();
    });

    // Move Battery Capacity slider to 2000 mAh => 2000 / 20 = 100.0 h (4.2 days)
    const capacitySlider = screen.getByLabelText("Battery Capacity (mAh)");
    fireEvent.change(capacitySlider, { target: { value: "2000" } });

    await waitFor(() => {
      expect(
        screen.getByText("Projected Runtime: 100.0 h (4.2 days)"),
      ).toBeInTheDocument();
    });

    // Strict guarantee: ZERO server tool RPCs from interactive sliders
    expect(host.toolCalls).toHaveLength(0);

    // Capability-gated Attach Telemetry Summary & Analyze Telemetry actions
    fireEvent.click(
      screen.getByRole("button", { name: "Attach Telemetry Summary" }),
    );
    await waitFor(() => {
      expect(host.modelContextRequests).toHaveLength(1);
      expect(JSON.stringify(host.modelContextRequests[0])).toContain(
        "2000 mAh",
      );
      expect(
        screen.getByRole("button", { name: "Summary Attached" }),
      ).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: "Analyze Telemetry" }));
    await waitFor(() => {
      expect(host.messageRequests).toHaveLength(1);
      expect(host.messageRequests[0]).toMatchObject({ role: "user" });
      expect(
        screen.getByText("Sent telemetry analysis request to chat"),
      ).toBeInTheDocument();
    });
  });

  it("handles nested serial/lines power analysis, constant min==max series, and analysis: null empty state", async () => {
    const host = createMockHostTransport();
    render(<DiagnosticsApp transport={host.transport} autoResize={false} />);

    // Constant min==max nested analysis
    act(() => {
      host.emitToolResult({
        content: [{ type: "text", text: "5 observations analyzed" }],
        structuredContent: {
          widget: "telemetry",
          mode: "power",
          source: "lines",
          ok: true,
          projectDir: "/Users/dev/esp32-sensor",
          lineCount: 5,
          unparsedLines: 0,
          analysis: {
            average_ma: 12.5,
            min_ma: 12.5,
            max_ma: 12.5,
            p95_ma: 12.5,
            sample_count: 5,
            duration_s: 0,
            voltage_mv: null,
            charge_uah: 0,
            energy_mwh: null,
            threshold_ma: 12.5,
            threshold_source: "auto_median",
            sleep_fraction: 1,
            sleep_avg_ma: 12.5,
            active_avg_ma: null,
            timeline: [{ t_s: 0, avg_ma: 12.5 }],
            battery_1000mah_hours: 80,
            provenance: "unspecified_serial",
          },
          summary: "5 serial current observations analyzed from 5 supplied lines.",
        },
      });
    });

    await waitFor(() => {
      expect(screen.getByTestId("telemetry-view")).toBeInTheDocument();
    });

    const svg = screen.getByRole("img", { name: "Current Waveform Chart" });
    expect(svg.innerHTML).not.toContain("NaN");
    expect(screen.getByText("12.50 mA", { selector: ".agy-diag-tel-slider-val" })).toBeInTheDocument();

    // Empty readings (analysis: null)
    act(() => {
      host.emitToolResult({
        content: [{ type: "text", text: "No readings" }],
        structuredContent: {
          widget: "telemetry",
          mode: "power",
          source: "lines",
          ok: false,
          projectDir: "/Users/dev/esp32-sensor",
          lineCount: 12,
          unparsedLines: 12,
          analysis: null,
          summary: "No current readings captured; check meter output, baud and pattern.",
        },
      });
    });

    await waitFor(() => {
      expect(screen.getByTestId("power-empty-state")).toBeInTheDocument();
    });
    expect(
      screen.getByText("Inspected 12 line(s) (12 unparsed)."),
    ).toBeInTheDocument();
  });

  it("renders telemetry memory mode sparklines, fragmentation, per-task stack bars with unknown-unit clarity, and hides actions on global surface", async () => {
    const host = createMockHostTransport({
      hostCapabilities: { serverTools: {} },
    });

    render(<DiagnosticsApp transport={host.transport} autoResize={false} />);

    act(() => {
      host.emitToolResult({
        content: [{ type: "text", text: "Memory profile ready" }],
        structuredContent: {
          widget: "telemetry",
          mode: "memory",
          source: "serial",
          ok: true,
          recognized: true,
          formats: ["esp_idf_heap_info", "freertos_task_table"],
          sampleCount: 8,
          lineCount: 14,
          unknownUnitSamples: 2,
          samplesTruncated: false,
          projectDir: "/Users/dev/esp32-sensor",
          port: "/dev/cu.usbserial-0001",
          durationSeconds: 5.2,
          collectionComplete: true,
          summary:
            "8 memory observations in 14 lines; trends describe this sample window and do not confirm a leak.",
          metrics: {
            free_heap: {
              metric: "free_heap",
              unit: "bytes",
              samples: 3,
              first: 180000,
              last: 150000,
              min: 150000,
              max: 180000,
              fittedChange: -30000,
              bytesPerSample: -15000,
              bytesPerSecond: -6000,
              verdict: "shrinking",
              leakSuspected: true,
            },
            largest_free_block: {
              metric: "largest_free_block",
              unit: "bytes",
              samples: 3,
              first: 110000,
              last: 60000,
              min: 60000,
              max: 110000,
              fittedChange: -50000,
              bytesPerSample: -25000,
              bytesPerSecond: null,
              verdict: "shrinking",
              leakSuspected: true,
            },
          },
          fragmentation: {
            line: 10,
            available: true,
            ratio: 0.4,
            fragmented: true,
            freeHeap: 150000,
            largestFreeBlock: 60000,
          },
          stacks: [
            {
              task: "sensorTask",
              samples: 2,
              knownByteSamples: 2,
              unknownUnitSamples: 0,
              stackFreeBytes: 384,
              warning: true,
              lastBytes: 384,
            },
            {
              task: "wifiTask",
              samples: 2,
              knownByteSamples: 0,
              unknownUnitSamples: 2,
              stackFreeBytes: null,
              warning: null,
              lastBytes: null,
            },
          ],
          samples: [
            { line: 1, metric: "free_heap", value: 180000, unit: "bytes" },
            { line: 2, metric: "largest_free_block", value: 110000, unit: "bytes" },
            { line: 5, metric: "free_heap", value: 165000, unit: "bytes" },
            { line: 6, metric: "largest_free_block", value: 80000, unit: "bytes" },
            { line: 9, metric: "free_heap", value: 150000, unit: "bytes" },
            { line: 10, metric: "largest_free_block", value: 60000, unit: "bytes" },
          ],
        },
      });
    });

    await waitFor(() => {
      expect(screen.getByTestId("telemetry-view")).toBeInTheDocument();
    });

    expect(screen.getByText("Heap & Stack Memory Telemetry")).toBeInTheDocument();
    expect(screen.getByText("esp_idf_heap_info")).toBeInTheDocument();
    expect(screen.getByText("2 unknown-unit sample(s)")).toBeInTheDocument();
    expect(screen.getByText("Global Surface")).toBeInTheDocument();

    // SVG sparklines without xmlns or NaN
    const freeHeapSvg = screen.getByRole("img", {
      name: "free_heap sparkline",
    });
    const blockSvg = screen.getByRole("img", {
      name: "largest_free_block sparkline",
    });
    expect(freeHeapSvg.getAttribute("xmlns")).toBeNull();
    expect(freeHeapSvg.innerHTML).not.toContain("NaN");
    expect(blockSvg.getAttribute("xmlns")).toBeNull();
    expect(blockSvg.innerHTML).not.toContain("NaN");
    expect(screen.getAllByText("Leak suspected")).toHaveLength(2);

    // Fragmentation bar & badge
    expect(screen.getByText("Fragmented (40.0%)")).toBeInTheDocument();
    expect(
      screen.getByRole("progressbar", { name: "Largest free block ratio" }),
    ).toHaveAttribute("aria-valuenow", "40");

    // Per-task stacks: low-stack warning + unknown unit clarity
    const stacksSection = screen.getByLabelText("Task Stack High-Water Marks");
    expect(within(stacksSection).getByText("sensorTask")).toBeInTheDocument();
    expect(
      within(stacksSection).getByText("Low Stack Warning"),
    ).toBeInTheDocument();
    expect(within(stacksSection).getByText("wifiTask")).toBeInTheDocument();
    expect(
      within(stacksSection).getByText("Unknown unit (bytes vs words)"),
    ).toBeInTheDocument();
    expect(
      within(stacksSection).getByText("Unit unverified"),
    ).toBeInTheDocument();

    // Capability-gated actions hidden on global surface
    expect(
      screen.queryByRole("button", { name: "Attach Telemetry Summary" }),
    ).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Analyze Telemetry" }),
    ).toBeNull();
  });

  it("handles empty power timeline threshold comparison and 1-point/summary-only memory edge cases", async () => {
    const host = createMockHostTransport();
    render(<DiagnosticsApp transport={host.transport} autoResize={false} />);

    // Power with analysis present but empty timeline: []
    act(() => {
      host.emitToolResult({
        content: [{ type: "text", text: "Power summary" }],
        structuredContent: {
          widget: "telemetry",
          mode: "power",
          source: "session",
          ok: true,
          analysis: {
            average_ma: 25,
            min_ma: 5,
            max_ma: 60,
            sample_count: 10,
            duration_s: 2,
            threshold_ma: 15,
            timeline: [],
          },
        },
      });
    });

    await waitFor(() => {
      expect(screen.getByTestId("power-empty-state")).toBeInTheDocument();
      expect(screen.getByText("Between Min and Avg")).toBeInTheDocument();
    });

    fireEvent.change(screen.getByLabelText("Sleep Threshold (mA)"), {
      target: { value: "40" },
    });
    await waitFor(() => {
      expect(screen.getByText("Between Avg and Max")).toBeInTheDocument();
    });

    // Memory with 1-point sample, summary-only metric, and unavailable fragmentation
    act(() => {
      host.emitToolResult({
        content: [{ type: "text", text: "Single memory sample" }],
        structuredContent: {
          widget: "telemetry",
          mode: "memory",
          source: "lines",
          recognized: true,
          sampleCount: 1,
          lineCount: 2,
          metrics: {
            free_heap: {
              metric: "free_heap",
              unit: "bytes",
              samples: 1,
              first: 120000,
              last: 120000,
              min: 120000,
              max: 120000,
              verdict: "insufficient_samples",
              leakSuspected: false,
            },
            largest_free_block: {
              metric: "largest_free_block",
              unit: "bytes",
              samples: 1,
              first: 64000,
              last: 64000,
              min: 64000,
              max: 64000,
              verdict: "insufficient_samples",
              leakSuspected: false,
            },
          },
          fragmentation: {
            available: false,
            reason: "inconsistent_or_zero_free_heap",
          },
          stacks: [],
          samples: [
            { line: 0, metric: "free_heap", value: 120000, unit: "bytes" },
          ],
        },
      });
    });

    await waitFor(() => {
      expect(
        screen.getByText("Fragmentation unavailable: inconsistent_or_zero_free_heap"),
      ).toBeInTheDocument();
    });
    expect(
      screen.getByRole("img", { name: "free_heap sparkline" }).innerHTML,
    ).not.toContain("NaN");
    expect(screen.getByText("Summary metrics only")).toBeInTheDocument();
  });

  it("renders pipeline build cache hit, RAM/Flash usage, clickable compiler error with fallback, background running state, and capability actions", async () => {
    let auxOutcome:
      | { result?: Record<string, unknown> }
      | undefined = { result: { isError: false } };

    const host = createMockHostTransport({
      onToggleAuxPane: () => auxOutcome ?? { result: { isError: false } },
      onSendMessage: () => ({}),
      onUpdateModelContext: () => ({}),
    });

    render(<DiagnosticsApp transport={host.transport} autoResize={false} />);

    // 1. Build cache hit + RAM/Flash byte usage + clickable compiler error
    act(() => {
      host.emitToolResult({
        content: [{ type: "text", text: "Build summary" }],
        structuredContent: {
          widget: "pipeline",
          projectDir: "/Users/dev/esp32-sensor",
          environment: "esp32s3",
          success: false,
          cacheHit: true,
          ramUsageBytes: 42000,
          flashUsageBytes: 512000,
          rawLogPath: ".pio-mcp-workspace/logs/build-123.log",
          structuredErrors: [
            {
              category: "syntax",
              message: "expected ';' before '}' token",
              file: "src/main.cpp",
              line: 42,
              raw: "src/main.cpp:42:1: error: expected ';' before '}' token",
            },
          ],
          diagnostic: {
            stage: "build",
            errorType: "SyntaxError",
            severity: "error",
            summary: "Compilation failed due to syntax error in src/main.cpp.",
            evidence: ["src/main.cpp:42:1: error: expected ';'"],
            recommendedAction: "Fix the missing semicolon on line 42.",
            safeToAutoRetry: false,
          },
          nextSteps: ["Fix src/main.cpp:42 and rebuild."],
        },
      });
    });

    await waitFor(() => {
      expect(screen.getByTestId("pipeline-view")).toBeInTheDocument();
    });

    expect(screen.getByText("Firmware Build Pipeline")).toBeInTheDocument();
    expect(screen.getByText("SHA-256 Build Cache Hit")).toBeInTheDocument();
    expect(
      screen.getByRole("progressbar", { name: "RAM usage" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("progressbar", { name: "Flash usage" }),
    ).toBeInTheDocument();

    const stepper = screen.getByLabelText("Pipeline Stages");
    expect(within(stepper).getByText("Validate / Cache")).toBeInTheDocument();
    expect(within(stepper).getByText("Compile")).toBeInTheDocument();
    expect(within(stepper).getByText("failed")).toBeInTheDocument();

    // Relative compiler file resolves against projectDir and opens via toggle-aux-pane
    fireEvent.click(screen.getByRole("button", { name: "src/main.cpp:42" }));
    await waitFor(() => {
      expect(host.auxPaneRequests).toContainEqual({
        tabType: "fileView",
        uri: "file:///Users/dev/esp32-sensor/src/main.cpp",
      });
    });

    // Fallback banner appears when toggle-aux-pane returns isError: true
    auxOutcome = { result: { isError: true } };
    fireEvent.click(
      screen.getByRole("button", {
        name: ".pio-mcp-workspace/logs/build-123.log",
      }),
    );
    await waitFor(() => {
      const fallback = screen.getByLabelText("Copyable File Location Fallback");
      expect(
        within(fallback).getByText(
          "/Users/dev/esp32-sensor/.pio-mcp-workspace/logs/build-123.log",
        ),
      ).toBeInTheDocument();
    });

    // Attach Diagnostic & Ask Agent to Fix
    fireEvent.click(screen.getByRole("button", { name: "Attach Diagnostic" }));
    await waitFor(() => {
      expect(host.modelContextRequests).toHaveLength(1);
      expect(
        screen.getByRole("button", { name: "Diagnostic Attached" }),
      ).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: "Ask Agent to Fix" }));
    await waitFor(() => {
      expect(host.messageRequests).toHaveLength(1);
      expect(
        screen.getByText("Sent diagnostic fix request to chat"),
      ).toBeInTheDocument();
    });

    // 2. Background running state
    act(() => {
      host.emitToolResult({
        content: [{ type: "text", text: "Running in background" }],
        structuredContent: {
          widget: "pipeline",
          projectDir: "/Users/dev/esp32-sensor",
          environment: "esp32s3",
          target: "firmware",
          status: "running",
          taskId: "task-upload-77",
        },
      });
    });

    await waitFor(() => {
      expect(screen.getByText("Running")).toBeInTheDocument();
      expect(screen.getByText("Task task-upload-77")).toBeInTheDocument();
      expect(
        within(screen.getByLabelText("Pipeline Stages")).getByText("active"),
      ).toBeInTheDocument();
    });
  });

  it("renders pipeline HIL verify checklist with SafeAnsiLog XSS protection, OTA transfer summary, and pio_test suites", async () => {
    const host = createMockHostTransport({
      hostCapabilities: { serverTools: {} },
    });

    render(<DiagnosticsApp transport={host.transport} autoResize={false} />);

    // 1. HIL verify with ANSI + XSS payload in monitorSnippet
    act(() => {
      host.emitToolResult({
        content: [{ type: "text", text: "HIL verify failed" }],
        structuredContent: {
          widget: "pipeline",
          target: "firmware",
          verified: true,
          success: false,
          projectDir: "/Users/dev/esp32-sensor",
          environment: "esp32s3",
          flashSuccess: true,
          monitorSuccess: true,
          verificationStatus: "failed",
          matchedExpectations: ["BOOT_OK"],
          unmatchedExpectations: ["WIFI_READY"],
          rejectedPatterns: ["Guru Meditation"],
          detectedRuntimeErrors: ["PanicTrace"],
          targetBindingDigest: "a".repeat(64),
          monitorSnippet:
            "\x1b[32mBOOT_OK\x1b[0m\n<img src=x onerror=alert(1)> Guru Meditation",
          recommendedNextAction: "Inspect crash trace.",
        },
      });
    });

    await waitFor(() => {
      expect(screen.getByText("HIL Flash & Verify Pipeline")).toBeInTheDocument();
    });

    expect(screen.getByText("PASS")).toBeInTheDocument();
    expect(screen.getByText("MISSING")).toBeInTheDocument();
    expect(screen.getByText("REJECTED")).toBeInTheDocument();
    expect(screen.getByText("RUNTIME ERROR")).toBeInTheDocument();
    expect(screen.getByText(`Binding ${"a".repeat(12)}`)).toBeInTheDocument();

    // XSS protection: SafeAnsiLog renders literal text node, no <img> element injected
    const hilLog = screen.getByRole("log");
    expect(hilLog.querySelector("img")).toBeNull();
    expect(hilLog).toHaveTextContent("<img src=x onerror=alert(1)> Guru Meditation");

    // Capability-gated actions hidden on global surface
    expect(
      screen.queryByRole("button", { name: "Attach Diagnostic" }),
    ).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Ask Agent to Fix" }),
    ).toBeNull();

    // 2. OTA transfer summary
    act(() => {
      host.emitToolResult({
        content: [{ type: "text", text: "OTA succeeded" }],
        structuredContent: {
          widget: "pipeline",
          target: "ota",
          ok: true,
          projectDir: "/Users/dev/esp32-sensor",
          env: "esp32s3",
          host: "sensor-node.local",
          target_host: "192.168.1.42",
          port: 3232,
          reachable: true,
          reachability_status: "reachable",
          firmware_path: "/Users/dev/esp32-sensor/.pio/build/esp32s3/firmware.bin",
          firmware_bytes: 614400,
          firmware_sha256: "b".repeat(64),
          elf_correspondence: "embedded_hash_match",
          duration_s: 4.35,
          summary: "OTA image transfer completed; runtime health requires separate observation.",
        },
      });
    });

    await waitFor(() => {
      expect(screen.getByText("OTA Network Flash Pipeline")).toBeInTheDocument();
    });
    expect(screen.getByText("Host 192.168.1.42")).toBeInTheDocument();
    expect(screen.getByText("Port 3232")).toBeInTheDocument();
    expect(screen.getByText("Reachability: reachable")).toBeInTheDocument();
    expect(screen.getByText(`FW ${"b".repeat(12)}`)).toBeInTheDocument();
    expect(screen.getByText("ELF: embedded_hash_match")).toBeInTheDocument();

    // 3. pio_test unit test suites & testReportError
    act(() => {
      host.emitToolResult({
        content: [{ type: "text", text: "Tests completed" }],
        structuredContent: {
          widget: "pipeline",
          projectDir: "/Users/dev/esp32-sensor",
          environment: "native",
          success: false,
          testReportError: "Partial suite warnings detected.",
          testReport: {
            total: 2,
            failed: 1,
            errored: 0,
            skipped: 0,
            warned: 1,
            duration_s: 1.25,
            suites: [
              {
                env: "native",
                test: "test_sensor_calibration",
                status: "FAILED",
                duration_s: 1.25,
                cases: [
                  {
                    name: "test_zero_offset",
                    status: "PASSED",
                    file: "test/test_cal.cpp",
                    line: 14,
                  },
                  {
                    name: "test_gain_bounds",
                    status: "FAILED",
                    message: "Expected 1.0 was 1.4",
                    file: "test/test_cal.cpp",
                    line: 29,
                  },
                ],
              },
            ],
          },
        },
      });
    });

    await waitFor(() => {
      expect(screen.getByText("Firmware Unit Test Pipeline")).toBeInTheDocument();
    });
    expect(screen.getByText("Partial suite warnings detected.")).toBeInTheDocument();
    expect(screen.getByText("2 total")).toBeInTheDocument();
    expect(screen.getByText("1 failed")).toBeInTheDocument();
    expect(screen.getByText("test_sensor_calibration")).toBeInTheDocument();
    expect(screen.getByText("test_gain_bounds")).toBeInTheDocument();
    expect(screen.getByText("Expected 1.0 was 1.4")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "test/test_cal.cpp:29" }),
    ).toBeInTheDocument();
  });

  it("renders devices matrix with VID/PID cards, spooler/lock custody, macOS /dev/cu.* drift, portDiagnosis, targetResolution, and capability gates", async () => {
    const host = createMockHostTransport({
      onSendMessage: () => ({}),
      onUpdateModelContext: () => ({}),
    });

    render(<DiagnosticsApp transport={host.transport} autoResize={false} />);

    act(() => {
      host.emitToolResult({
        content: [{ type: "text", text: "Connected devices: 2" }],
        structuredContent: {
          widget: "devices",
          count: 2,
          projectDir: "/Users/dev/esp32-sensor",
          environment: "esp32s3",
          devices: [
            {
              port: "/dev/cu.usbmodem14201",
              description: "USB JTAG/serial debug unit",
              hwid: "USB VID:PID=303A:1001 SER=34:85:18:AB:CD:EF LOCATION=20-2",
              detectedBoard: "esp32-s3-devkitc-1",
            },
            {
              port: "/dev/tty.usbserial-0001",
              description: "CP2102 USB to UART Bridge",
              hwid: "USB VID:PID=10C4:EA60 SER=0001",
            },
          ],
          targetResolution: {
            success: false,
            status: "ambiguous",
            confidence: "none",
            projectDir: "/Users/dev/esp32-sensor",
            environment: "esp32s3",
            board: "esp32-s3-devkitc-1",
            candidates: [
              {
                port: "/dev/cu.usbmodem14201",
                board: "esp32-s3-devkitc-1",
                description: "USB JTAG/serial debug unit",
              },
            ],
            summary: "Multiple physical devices match the selected target.",
            nextSteps: ["Choose one exact port and resolve again."],
          },
          spoolers: {
            "/dev/cu.usbmodem14201": {
              baudRate: 115200,
              environment: "esp32s3",
              logFile: "/Users/dev/esp32-sensor/.pio-mcp-workspace/logs/monitor.log",
              taskId: "mon-task-9",
            },
          },
          lockState: {
            isLocked: true,
            sessionId: "sess-flash-01",
            reason: "Firmware verification pipeline",
            pid: 4242,
          },
          portDiagnosis: {
            port: "/dev/tty.usbserial-0001",
            diagnosis_status: "observed",
            exists: true,
            in_device_list: true,
            permission: { readable: true, writable: false },
            held_by_processes: [{ pid: 8812, command: "screen" }],
            process_check: "lsof",
            process_check_complete: true,
            platform: "darwin",
            hint: "Close the serial connection holding the selected port, then retry.",
          },
        },
      });
    });

    await waitFor(() => {
      expect(screen.getByTestId("devices-view")).toBeInTheDocument();
    });

    // USB cards with VID:PID, SER, detectedBoard, macOS /dev/tty.* warning
    expect(screen.getByText("VID:PID 303A:1001")).toBeInTheDocument();
    expect(screen.getByText("SER 34:85:18:AB:CD:EF")).toBeInTheDocument();
    expect(screen.getByText("esp32-s3-devkitc-1")).toBeInTheDocument();
    expect(screen.getByText("VID:PID 10C4:EA60")).toBeInTheDocument();
    expect(screen.getByText("Use /dev/cu.*")).toBeInTheDocument();
    expect(screen.getByText("/dev/tty.* Detected")).toBeInTheDocument();

    // Target resolution card
    const resolutionCard = screen.getByLabelText("Target Resolution");
    expect(within(resolutionCard).getByText("ambiguous")).toBeInTheDocument();
    expect(
      within(resolutionCard).getByText("Choose one exact port and resolve again."),
    ).toBeInTheDocument();

    // Spooler & lock custody + clickable log file jump
    const custodyCard = screen.getByLabelText("Spooler and Lock Custody");
    expect(within(custodyCard).getByText("Locked (sess-flash-01)")).toBeInTheDocument();
    expect(within(custodyCard).getByText("115200 baud")).toBeInTheDocument();
    expect(within(custodyCard).getByText("PID 4242")).toBeInTheDocument();
    fireEvent.click(
      within(custodyCard).getByRole("button", {
        name: "/Users/dev/esp32-sensor/.pio-mcp-workspace/logs/monitor.log",
      }),
    );
    await waitFor(() => {
      expect(host.auxPaneRequests).toContainEqual({
        tabType: "fileView",
        uri: "file:///Users/dev/esp32-sensor/.pio-mcp-workspace/logs/monitor.log",
      });
    });

    // portDiagnosis panel
    const diagCard = screen.getByLabelText("Port Diagnosis");
    expect(within(diagCard).getByText("observed")).toBeInTheDocument();
    expect(within(diagCard).getByText("Exists: Yes")).toBeInTheDocument();
    expect(within(diagCard).getByText("Perm: R-")).toBeInTheDocument();
    expect(within(diagCard).getByText("Held by PID 8812 (screen)")).toBeInTheDocument();
    expect(
      within(diagCard).getByText(
        "Close the serial connection holding the selected port, then retry.",
      ),
    ).toBeInTheDocument();

    // Capability-gated Bind Target to Chat & Investigate Port
    fireEvent.click(screen.getByRole("button", { name: "Bind Target to Chat" }));
    await waitFor(() => {
      expect(host.modelContextRequests).toHaveLength(1);
      expect(
        screen.getByRole("button", { name: "Target Bound to Chat" }),
      ).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: "Investigate Port" }));
    await waitFor(() => {
      expect(host.messageRequests).toHaveLength(1);
      expect(
        screen.getByText("Sent port investigation request to chat"),
      ).toBeInTheDocument();
    });
  });

  it("hides Bind Target to Chat and Investigate Port on global surface in devices view", async () => {
    const host = createMockHostTransport({
      hostCapabilities: { serverTools: {} },
    });

    render(<DiagnosticsApp transport={host.transport} autoResize={false} />);

    act(() => {
      host.emitToolResult({
        content: [{ type: "text", text: "Connected devices: 0" }],
        structuredContent: {
          widget: "devices",
          count: 0,
          devices: [],
          spoolers: {},
          lockState: { isLocked: false },
        },
      });
    });

    await waitFor(() => {
      expect(screen.getByTestId("devices-view")).toBeInTheDocument();
    });
    expect(screen.getByText("Global Surface")).toBeInTheDocument();
    expect(screen.getAllByText("Unlocked")).toHaveLength(2);
    expect(
      screen.queryByRole("button", { name: "Bind Target to Chat" }),
    ).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Investigate Port" }),
    ).toBeNull();
  });

  it("infers explicit operation='test' (and 'build') in parsePipelineWidgetPayload without testReport and renders test pipeline", async () => {
    const parsedTest = parsePipelineWidgetPayload({
      widget: "pipeline",
      operation: "test",
      port: "/dev/cu.usbmodem101",
      success: true,
    });
    expect(parsedTest.operation).toBe("test");
    expect(parsedTest.port).toBe("/dev/cu.usbmodem101");
    expect(parsedTest.success).toBe(true);

    const parsedBuild = parsePipelineWidgetPayload({
      widget: "pipeline",
      operation: "build",
      port: "/dev/cu.usbmodem101",
      success: true,
    });
    expect(parsedBuild.operation).toBe("build");

    const host = createMockHostTransport();
    render(<DiagnosticsApp transport={host.transport} autoResize={false} />);

    act(() => {
      host.emitToolResult({
        content: [{ type: "text", text: "Tests passed" }],
        structuredContent: {
          widget: "pipeline",
          operation: "test",
          port: "/dev/cu.usbmodem101",
          success: true,
        },
      });
    });

    await waitFor(() => {
      expect(screen.getByText("Firmware Unit Test Pipeline")).toBeInTheDocument();
    });
  });
});
