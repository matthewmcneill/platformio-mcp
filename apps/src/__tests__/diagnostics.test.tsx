/**
 * Unit & Integration Tests for Unified Inline PIO Firmware Diagnostics (`DiagnosticsApp`)
 * Exercises multi-view widget routing (`backtrace`, `size`, `partition`, `pin-audit`,
 * unknown placeholder), `backtrace` & `coredump` mode rendering, host capability gates,
 * `toggle-aux-pane` file jumps with copyable fallback, `SizeView` gauges & live search,
 * `PartitionView` offline SVG map/table/fit/issues and compare-mode device diffs, and
 * `PinAuditView` GPIO safety matrix (`boardReport` & `esp32Profile` fallback) and swap actions.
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
});
