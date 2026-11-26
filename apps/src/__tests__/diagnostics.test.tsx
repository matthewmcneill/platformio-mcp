/**
 * Unit & Integration Tests for Unified Inline PIO Firmware Diagnostics (`DiagnosticsApp`)
 * Exercises multi-view widget routing (`backtrace`, `size`, unknown placeholder),
 * `backtrace` & `coredump` mode rendering, host capability gates for `Attach Frame`
 * (`ui/update-model-context`) and `Investigate in Background` (`ui/message`),
 * `toggle-aux-pane` file jumps with copyable fallback, `SizeView` Flash/RAM gauges,
 * section bars, `topFiles` summary, live debounced `pio_app_query_size_symbols` search,
 * section filtering, and pagination, plus loading/cancelled/error lifecycles.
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
        content: [{ type: "text", text: "Partition table" }],
        structuredContent: {
          widget: "partition",
          partitions: [],
        },
      });
    });

    await waitFor(() => {
      const placeholder = screen.getByTestId("unknown-widget-placeholder");
      expect(placeholder).toBeInTheDocument();
      expect(
        within(placeholder).getByText(
          "Diagnostic view 'partition' is not yet enabled in this bundle.",
        ),
      ).toBeInTheDocument();
    });
  });
});
