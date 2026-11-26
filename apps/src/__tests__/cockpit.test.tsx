/**
 * Unit & Integration Tests for PIO Workbench Cockpit MVP (`CockpitApp`)
 * Exercises initial single-flight `pio_app_snapshot` hydration, `pio_workbench`
 * `ontoolresult` synchronization, `createDeltaPoller` incremental `pio_app_poll_delta`
 * log/state merges, 30-line `<SafeAnsiLog />` tail capping, `pio_app_save_prefs`
 * persistence on workspace/filter/autoTrack changes, `openWorkspaceFile` with
 * automatic `pio_app_read_log_tail` drawer fallback, hardware/lock rack, and Option 2 scope.
 *
 * Provides:
 * - Vitest jsdom suite for `apps/src/cockpit/CockpitApp.tsx`.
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
import { CockpitApp } from "../cockpit/CockpitApp";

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
    | Promise<{ result?: Record<string, unknown>; error?: { code: number; message: string } }>
    | { result?: Record<string, unknown>; error?: { code: number; message: string } };
}

function createMockHostTransport(handlers: MockHostHandlers) {
  const toolCalls: RecordedToolCall[] = [];
  const auxPaneRequests: RecordedAuxPaneRequest[] = [];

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
    emitToolResult,
  };
}

function makeBaseSnapshot(overrides: Record<string, unknown> = {}) {
  return {
    activeProjectDir: "/Users/dev/esp32-sensor",
    workspaces: ["/Users/dev/esp32-sensor", "/Users/dev/stm32-blink"],
    devices: [
      {
        port: "/dev/cu.usbmodem1101",
        description: "USB JTAG/serial debug unit",
        hwid: "USB VID:PID=303A:1001",
        detectedBoard: "esp32-s3-devkitc-1",
      },
    ],
    commands: [
      {
        id: "cmd-build-1",
        commandDesc: "pio run -e esp32s3",
        timestamp: 1700000001000,
        status: "success",
        mcpToolName: "pio_build",
        source: "agent",
        tasks: [
          {
            taskId: "task-build-1",
            type: "build",
            status: "success",
            exitCode: 0,
            logPaths: [
              "/Users/dev/esp32-sensor/.pio-mcp-workspace/logs/build-1.log",
            ],
          },
        ],
      },
      {
        id: "cmd-dash-1",
        commandDesc: "pio device monitor",
        timestamp: 1700000000000,
        status: "running",
        mcpToolName: "start_monitor",
        source: "dashboard",
        tasks: [
          {
            taskId: "task-mon-1",
            type: "monitor",
            status: "running",
            port: "/dev/cu.usbmodem1101",
          },
        ],
      },
    ],
    spoolers: {
      "/dev/cu.usbmodem1101": {
        baudRate: 115200,
        environment: "esp32s3",
        taskId: "task-mon-1",
      },
    },
    lockState: {
      isLocked: true,
      sessionId: "sess-flash-42",
      reason: "Uploading firmware",
    },
    prefs: {
      activeWorkspace: "/Users/dev/esp32-sensor",
      autoTrack: true,
      sourceFilter: "all",
    },
    revision: 3,
    projectContext: {
      projectDir: "/Users/dev/esp32-sensor",
      hasPlatformioIni: true,
      environments: ["esp32s3", "esp32dev"],
      defaultEnvironment: "esp32s3",
      board: "esp32-s3-devkitc-1",
      sourceFiles: ["src/main.cpp", "src/wifi.cpp"],
      cacheReady: true,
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

describe("CockpitApp", () => {
  it("auto-hydrates on connect via single-flight pio_app_snapshot({}) and enforces Option 2 scope", async () => {
    const host = createMockHostTransport({
      onToolCall: (name) => {
        if (name === "pio_app_snapshot") {
          return {
            content: [{ type: "text", text: "Snapshot ready" }],
            structuredContent: makeBaseSnapshot(),
          };
        }
        return {
          content: [{ type: "text", text: "unchanged" }],
          structuredContent: { unchanged: true, revision: 3 },
        };
      },
    });

    render(
      <CockpitApp
        transport={host.transport}
        autoResize={false}
        pollActiveIntervalMs={60_000}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText("Connected")).toBeInTheDocument();
      expect(screen.getByText("pio run -e esp32s3")).toBeInTheDocument();
    });

    const snapshotCalls = host.toolCalls.filter(
      (call) => call.name === "pio_app_snapshot",
    );
    expect(snapshotCalls).toEqual([{ name: "pio_app_snapshot", arguments: {} }]);

    // Verify projectContext summary badges and hardware/lock custody rack.
    expect(screen.getByText("Default: esp32s3")).toBeInTheDocument();
    expect(screen.getByText("Envs: esp32s3, esp32dev")).toBeInTheDocument();
    expect(screen.getByText("Board: esp32-s3-devkitc-1")).toBeInTheDocument();
    expect(screen.getByText("Sources: 2")).toBeInTheDocument();
    expect(screen.getByText("Locked")).toBeInTheDocument();
    expect(screen.getByText("Session: sess-flash-42")).toBeInTheDocument();
    expect(screen.getByText("Reason: Uploading firmware")).toBeInTheDocument();
    expect(screen.getByText("115200 baud")).toBeInTheDocument();

    // Option 2 Scope: zero Policy, Approvals, Audit, or Automation panels/tabs.
    const tabs = screen.getAllByRole("tab");
    const tabLabels = tabs.map((tab) => tab.textContent ?? "");
    expect(tabLabels.some((label) => /policy|approvals|audit|automation/i.test(label))).toBe(
      false,
    );
    expect(screen.queryByText(/policy/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/approvals/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/audit/i)).not.toBeInTheDocument();
  });

  it("syncs active tab, selected task, and state on pio_workbench ontoolresult", async () => {
    const host = createMockHostTransport({
      onToolCall: (name) => {
        if (name === "pio_app_snapshot") {
          return {
            content: [{ type: "text", text: "Snapshot ready" }],
            structuredContent: makeBaseSnapshot(),
          };
        }
        return {
          content: [{ type: "text", text: "unchanged" }],
          structuredContent: { unchanged: true, revision: 3 },
        };
      },
    });

    render(
      <CockpitApp
        transport={host.transport}
        autoResize={false}
        pollActiveIntervalMs={60_000}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText("pio run -e esp32s3")).toBeInTheDocument();
    });

    act(() => {
      host.emitToolResult({
        content: [{ type: "text", text: "PIO Workbench updated" }],
        structuredContent: {
          widget: "cockpit",
          activeProjectDir: "/Users/dev/stm32-blink",
          workspaces: ["/Users/dev/esp32-sensor", "/Users/dev/stm32-blink"],
          devices: [
            {
              port: "/dev/cu.usbserial-99",
              description: "ST-Link VCP",
              hwid: "USB VID:PID=0483:374B",
              detectedBoard: "nucleo_f401re",
            },
          ],
          commands: [
            {
              id: "cmd-stm-2",
              commandDesc: "pio test -e nucleo_f401re",
              timestamp: 1700000005000,
              status: "error",
              mcpToolName: "pio_build",
              source: "agent",
              tasks: [
                {
                  taskId: "task-stm-2",
                  type: "test",
                  status: "error",
                  exitCode: 1,
                },
              ],
            },
          ],
          spoolers: {},
          lockState: { isLocked: false },
          focus: "logs",
          taskId: "task-stm-2",
          revision: 9,
          prefs: {
            activeWorkspace: "/Users/dev/stm32-blink",
            autoTrack: true,
            sourceFilter: "all",
          },
        },
      });
    });

    await waitFor(() => {
      expect(screen.getByRole("tab", { name: "Logs" })).toHaveAttribute(
        "aria-selected",
        "true",
      );
      expect(screen.getByText("pio test -e nucleo_f401re")).toBeInTheDocument();
      expect(screen.getByText("rev 9")).toBeInTheDocument();
      expect(screen.getByText("Unlocked")).toBeInTheDocument();
      expect(screen.getByText("/dev/cu.usbserial-99")).toBeInTheDocument();
    });

    const selectedTaskButton = screen
      .getByText("task-stm-2", { selector: ".agy-task-id" })
      .closest("button");
    expect(selectedTaskButton).toHaveAttribute("aria-current", "true");
  });

  it("merges pio_app_poll_delta updates and caps live ANSI log tail at 30 lines", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let pollCount = 0;

    const ansiLines = Array.from(
      { length: 35 },
      (_, idx) => `\x1b[32m[line-${idx + 1}]\x1b[0m build step ${idx + 1}`,
    );

    const host = createMockHostTransport({
      onToolCall: (name, args) => {
        if (name === "pio_app_snapshot") {
          return {
            content: [{ type: "text", text: "Snapshot ready" }],
            structuredContent: makeBaseSnapshot(),
          };
        }
        if (name === "pio_app_poll_delta") {
          pollCount += 1;
          if (pollCount === 1) {
            return {
              content: [{ type: "text", text: "Delta updated" }],
              structuredContent: {
                unchanged: false,
                revision: 4,
                dirty: { commands: true, logs: true, locks: true },
                commands: [
                  {
                    id: "cmd-build-1",
                    commandDesc: "pio run -e esp32s3",
                    timestamp: 1700000001000,
                    status: "running",
                    mcpToolName: "pio_build",
                    source: "agent",
                    tasks: [
                      {
                        taskId: "task-build-1",
                        type: "build",
                        status: "running",
                      },
                    ],
                  },
                ],
                lockState: { isLocked: false },
                buildLogDelta: ansiLines,
                nextLogCursor: 35,
              },
            };
          }
          expect(args.logCursor).toBe(35);
          return {
            content: [{ type: "text", text: "unchanged" }],
            structuredContent: { unchanged: true, revision: 4 },
          };
        }
        return { content: [], structuredContent: {} };
      },
    });

    const { container } = render(
      <CockpitApp
        transport={host.transport}
        autoResize={false}
        pollActiveIntervalMs={100}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText("pio run -e esp32s3")).toBeInTheDocument();
    });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(150);
    });

    await waitFor(() => {
      expect(pollCount).toBeGreaterThanOrEqual(1);
      expect(screen.getByText("rev 4")).toBeInTheDocument();
      expect(screen.getByText("Unlocked")).toBeInTheDocument();
    });

    // Live <SafeAnsiLog maxLines={30} /> keeps lines 6..35 and drops lines 1..5.
    const liveLog = container.querySelector(".agy-cockpit-live-log");
    expect(liveLog).not.toBeNull();
    const renderedLines = liveLog?.querySelectorAll(".agy-ansi-line") ?? [];
    expect(renderedLines).toHaveLength(30);
    expect(liveLog?.textContent).not.toContain("[line-1]");
    expect(liveLog?.textContent).not.toContain("[line-5]");
    expect(liveLog?.textContent).toContain("[line-6]");
    expect(liveLog?.textContent).toContain("[line-35]");

    // Next poll advances logCursor to 35 cleanly.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(150);
    });
    expect(pollCount).toBeGreaterThanOrEqual(2);
  });

  it("persists workspace, sourceFilter, and autoTrack via pio_app_save_prefs and refreshes snapshot", async () => {
    const stm32Snapshot = makeBaseSnapshot({
      activeProjectDir: "/Users/dev/stm32-blink",
      commands: [
        {
          id: "cmd-stm-only",
          commandDesc: "pio run -e nucleo_f401re",
          timestamp: 1700000010000,
          status: "success",
          mcpToolName: "pio_build",
          source: "dashboard",
          tasks: [
            {
              taskId: "task-stm-only",
              type: "build",
              status: "success",
              exitCode: 0,
            },
          ],
        },
      ],
      prefs: {
        activeWorkspace: "/Users/dev/stm32-blink",
        autoTrack: true,
        sourceFilter: "all",
      },
      revision: 10,
      projectContext: {
        projectDir: "/Users/dev/stm32-blink",
        hasPlatformioIni: true,
        environments: ["nucleo_f401re"],
        defaultEnvironment: "nucleo_f401re",
        sourceFiles: ["src/main.c"],
      },
    });

    const host = createMockHostTransport({
      onToolCall: (name, args) => {
        if (name === "pio_app_snapshot") {
          const isStm = args.projectDir === "/Users/dev/stm32-blink";
          return {
            content: [{ type: "text", text: "Snapshot ready" }],
            structuredContent: isStm ? stm32Snapshot : makeBaseSnapshot(),
          };
        }
        if (name === "pio_app_save_prefs") {
          return {
            content: [{ type: "text", text: "Saved" }],
            structuredContent: {
              saved: true,
              updatedAt: "2026-11-26T16:20:00.000Z",
              prefs: {
                activeWorkspace:
                  (args.activeWorkspace as string | undefined) ??
                  "/Users/dev/esp32-sensor",
                autoTrack: (args.autoTrack as boolean | undefined) ?? true,
                sourceFilter:
                  (args.sourceFilter as string | undefined) ?? "all",
              },
            },
          };
        }
        return {
          content: [{ type: "text", text: "unchanged" }],
          structuredContent: { unchanged: true, revision: 10 },
        };
      },
    });

    render(
      <CockpitApp
        transport={host.transport}
        autoResize={false}
        pollActiveIntervalMs={60_000}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText("pio run -e esp32s3")).toBeInTheDocument();
    });

    // Switch workspace -> calls pio_app_save_prefs + refreshes pio_app_snapshot.
    const wsSelect = screen.getByLabelText("Active workspace");
    fireEvent.change(wsSelect, { target: { value: "/Users/dev/stm32-blink" } });

    await waitFor(() => {
      expect(screen.getByText("pio run -e nucleo_f401re")).toBeInTheDocument();
      expect(screen.getByText("Default: nucleo_f401re")).toBeInTheDocument();
    });

    expect(host.toolCalls).toContainEqual({
      name: "pio_app_save_prefs",
      arguments: { activeWorkspace: "/Users/dev/stm32-blink" },
    });
    expect(host.toolCalls).toContainEqual({
      name: "pio_app_snapshot",
      arguments: { projectDir: "/Users/dev/stm32-blink" },
    });

    // Toggle sourceFilter -> calls pio_app_save_prefs + filters command list.
    const filterSelect = screen.getByLabelText("Source filter");
    fireEvent.change(filterSelect, { target: { value: "agent" } });

    await waitFor(() => {
      expect(
        host.toolCalls.some(
          (call) =>
            call.name === "pio_app_save_prefs" &&
            call.arguments.sourceFilter === "agent",
        ),
      ).toBe(true);
      expect(
        screen.getByText(
          "No tasks match the current workspace and source filter.",
        ),
      ).toBeInTheDocument();
    });

    // Toggle autoTrack -> calls pio_app_save_prefs + refreshes snapshot.
    const autoTrackCheckbox = screen.getByLabelText(
      "Auto-track active workspace and task",
    );
    fireEvent.click(autoTrackCheckbox);

    await waitFor(() => {
      expect(
        host.toolCalls.some(
          (call) =>
            call.name === "pio_app_save_prefs" &&
            call.arguments.autoTrack === false,
        ),
      ).toBe(true);
    });

    // Manual Refresh calls pio_app_snapshot interactively.
    const snapshotCountBefore = host.toolCalls.filter(
      (call) => call.name === "pio_app_snapshot",
    ).length;
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));

    await waitFor(() => {
      const snapshotCountAfter = host.toolCalls.filter(
        (call) => call.name === "pio_app_snapshot",
      ).length;
      expect(snapshotCountAfter).toBe(snapshotCountBefore + 1);
    });
  });

  it("calls toggle-aux-pane when available and falls back to pio_app_read_log_tail drawer on isError: true or -32601", async () => {
    let auxPaneOutcome:
      | { result?: Record<string, unknown>; error?: { code: number; message: string } }
      | undefined = { result: { isError: false } };

    const host = createMockHostTransport({
      onToggleAuxPane: () => auxPaneOutcome ?? { result: { isError: false } },
      onToolCall: (name) => {
        if (name === "pio_app_snapshot") {
          return {
            content: [{ type: "text", text: "Snapshot ready" }],
            structuredContent: makeBaseSnapshot(),
          };
        }
        if (name === "pio_app_read_log_tail") {
          return {
            content: [{ type: "text", text: "Tail ready" }],
            structuredContent: {
              logPath:
                "/Users/dev/esp32-sensor/.pio-mcp-workspace/logs/build-1.log",
              text: "\x1b[36mLinking .pio/build/esp32s3/firmware.elf\x1b[0m\n<script>xss()</script>\nTOKEN=[REDACTED_SECRET]",
              bytesReturned: 94,
              truncated: true,
            },
          };
        }
        return {
          content: [{ type: "text", text: "unchanged" }],
          structuredContent: { unchanged: true, revision: 3 },
        };
      },
    });

    render(
      <CockpitApp
        transport={host.transport}
        autoResize={false}
        pollActiveIntervalMs={60_000}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText("pio run -e esp32s3")).toBeInTheDocument();
    });

    // 1. When toggle-aux-pane succeeds, opens fileView without calling pio_app_read_log_tail.
    fireEvent.click(screen.getByRole("button", { name: "Open Full Log" }));

    await waitFor(() => {
      expect(host.auxPaneRequests).toHaveLength(1);
      expect(host.auxPaneRequests[0]).toEqual({
        tabType: "fileView",
        uri: "file:///Users/dev/esp32-sensor/.pio-mcp-workspace/logs/build-1.log",
      });
      expect(screen.getByText("Opened log in side pane.")).toBeInTheDocument();
    });
    expect(
      host.toolCalls.filter((call) => call.name === "pio_app_read_log_tail"),
    ).toHaveLength(0);

    // 2. When toggle-aux-pane returns isError: true (e.g. global surface), opens Full Log Tail Drawer.
    auxPaneOutcome = { result: { isError: true } };
    fireEvent.click(screen.getByRole("button", { name: "Open Full Log" }));

    await waitFor(() => {
      const drawer = screen.getByLabelText("Full Log Tail Drawer");
      expect(drawer).toBeInTheDocument();
      expect(within(drawer).getByText("94 bytes")).toBeInTheDocument();
      expect(within(drawer).getByText("Truncated")).toBeInTheDocument();
      expect(
        within(drawer).getByText("Linking .pio/build/esp32s3/firmware.elf"),
      ).toBeInTheDocument();
      expect(
        within(drawer).getByText("<script>xss()</script>"),
      ).toBeInTheDocument();
      expect(drawer.querySelector("script")).toBeNull();
    });

    expect(
      host.toolCalls.filter((call) => call.name === "pio_app_read_log_tail"),
    ).toEqual([
      {
        name: "pio_app_read_log_tail",
        arguments: {
          taskId: "task-build-1",
          commandId: "cmd-build-1",
          projectDir: "/Users/dev/esp32-sensor",
          logPath:
            "/Users/dev/esp32-sensor/.pio-mcp-workspace/logs/build-1.log",
        },
      },
    ]);

    // Close drawer, then test JSON-RPC -32601 rejection fallback.
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByLabelText("Full Log Tail Drawer")).toBeNull();

    auxPaneOutcome = {
      error: { code: -32601, message: "Method not found" },
    };
    fireEvent.click(screen.getByRole("button", { name: "Open Full Log" }));

    await waitFor(() => {
      expect(screen.getByLabelText("Full Log Tail Drawer")).toBeInTheDocument();
    });
    expect(
      host.toolCalls.filter((call) => call.name === "pio_app_read_log_tail"),
    ).toHaveLength(2);
  });

  it("opens Full Log Tail Drawer directly for buffered tasks without logPaths and supports Reload", async () => {
    let tailReadCount = 0;
    const host = createMockHostTransport({
      onToolCall: (name) => {
        if (name === "pio_app_snapshot") {
          return {
            content: [{ type: "text", text: "Snapshot ready" }],
            structuredContent: makeBaseSnapshot(),
          };
        }
        if (name === "pio_app_read_log_tail") {
          tailReadCount += 1;
          return {
            content: [{ type: "text", text: "Buffered tail" }],
            structuredContent: {
              logPath: null,
              text:
                tailReadCount === 1
                  ? "BOOT OK\nREADY"
                  : "BOOT OK\nREADY\nSENSOR 42",
              bytesReturned: tailReadCount === 1 ? 13 : 23,
              truncated: false,
            },
          };
        }
        return {
          content: [{ type: "text", text: "unchanged" }],
          structuredContent: { unchanged: true, revision: 3 },
        };
      },
    });

    render(
      <CockpitApp
        transport={host.transport}
        autoResize={false}
        pollActiveIntervalMs={60_000}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText("task-mon-1")).toBeInTheDocument();
    });

    // Select task-mon-1 (which has no logPaths) and click Open Full Log.
    fireEvent.click(screen.getByText("task-mon-1"));
    fireEvent.click(screen.getByRole("button", { name: "Open Full Log" }));

    await waitFor(() => {
      const drawer = screen.getByLabelText("Full Log Tail Drawer");
      expect(
        within(drawer).getByText("In-memory tracker buffer"),
      ).toBeInTheDocument();
      expect(within(drawer).getByText("13 bytes")).toBeInTheDocument();
      expect(within(drawer).getByText("BOOT OK")).toBeInTheDocument();
      expect(within(drawer).getByText("READY")).toBeInTheDocument();
    });

    expect(host.auxPaneRequests).toHaveLength(0);
    expect(
      host.toolCalls.filter((call) => call.name === "pio_app_read_log_tail"),
    ).toEqual([
      {
        name: "pio_app_read_log_tail",
        arguments: {
          taskId: "task-mon-1",
          commandId: "cmd-dash-1",
          projectDir: "/Users/dev/esp32-sensor",
        },
      },
    ]);

    // Click Reload inside the drawer to fetch updated buffered lines.
    fireEvent.click(screen.getByRole("button", { name: "Reload" }));

    await waitFor(() => {
      const drawer = screen.getByLabelText("Full Log Tail Drawer");
      expect(within(drawer).getByText("23 bytes")).toBeInTheDocument();
      expect(within(drawer).getByText("SENSOR 42")).toBeInTheDocument();
    });
  });

  it("supports tab switching and clears stale projectContext when ontoolresult switches workspace with focus config", async () => {
    const host = createMockHostTransport({
      onToolCall: (name) => {
        if (name === "pio_app_snapshot") {
          return {
            content: [{ type: "text", text: "Snapshot ready" }],
            structuredContent: makeBaseSnapshot(),
          };
        }
        return {
          content: [{ type: "text", text: "unchanged" }],
          structuredContent: { unchanged: true, revision: 3 },
        };
      },
    });

    render(
      <CockpitApp
        transport={host.transport}
        autoResize={false}
        pollActiveIntervalMs={60_000}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText("Default: esp32s3")).toBeInTheDocument();
    });

    // Switch to Devices tab manually.
    fireEvent.click(screen.getByRole("tab", { name: "Devices (1)" }));
    expect(screen.getByRole("tab", { name: "Devices (1)" })).toHaveAttribute(
      "aria-selected",
      "true",
    );

    // Receive ontoolresult targeting another workspace with focus: "config".
    act(() => {
      host.emitToolResult({
        content: [{ type: "text", text: "Switched workspace" }],
        structuredContent: {
          widget: "cockpit",
          activeProjectDir: "/Users/dev/stm32-blink",
          workspaces: ["/Users/dev/esp32-sensor", "/Users/dev/stm32-blink"],
          devices: [],
          commands: [],
          spoolers: {},
          lockState: { isLocked: false },
          focus: "config",
          revision: 6,
        },
      });
    });

    await waitFor(() => {
      expect(screen.getByRole("tab", { name: "Config" })).toHaveAttribute(
        "aria-selected",
        "true",
      );
      expect(screen.queryByText("Default: esp32s3")).not.toBeInTheDocument();
      expect(
        screen.getByText(
          "Project context details unavailable for the active workspace.",
        ),
      ).toBeInTheDocument();
    });
  });

  it("manages workspaces inline via pio_app_manage_workspaces add/remove without OS dialogs", async () => {
    let activeDir: string | null = "/Users/dev/esp32-sensor";
    let workspaces = ["/Users/dev/esp32-sensor", "/Users/dev/stm32-blink"];

    const host = createMockHostTransport({
      onToolCall: (name, args) => {
        if (name === "pio_app_snapshot") {
          return {
            content: [{ type: "text", text: "Snapshot ready" }],
            structuredContent: makeBaseSnapshot({
              activeProjectDir: activeDir,
              workspaces,
              prefs: {
                activeWorkspace: activeDir ?? "",
                autoTrack: true,
                sourceFilter: "all",
              },
              projectContext: activeDir
                ? {
                    projectDir: activeDir,
                    hasPlatformioIni: true,
                    environments: ["esp32s3"],
                    defaultEnvironment: "esp32s3",
                    sourceFiles: ["src/main.cpp"],
                  }
                : undefined,
            }),
          };
        }
        if (name === "pio_app_manage_workspaces") {
          if (args.action === "add") {
            const added = String(args.dir);
            workspaces = [added, ...workspaces];
            activeDir = added;
            return {
              content: [{ type: "text", text: "Added" }],
              structuredContent: {
                action: "add",
                workspaces,
                activeProjectDir: activeDir,
                prefs: { activeWorkspace: activeDir },
              },
            };
          }
          if (args.action === "remove") {
            const removed = String(args.dir);
            workspaces = workspaces.filter((ws) => ws !== removed);
            activeDir = workspaces[0] ?? null;
            return {
              content: [{ type: "text", text: "Removed" }],
              structuredContent: {
                action: "remove",
                workspaces,
                activeProjectDir: activeDir,
                prefs: { activeWorkspace: activeDir ?? "" },
              },
            };
          }
        }
        return {
          content: [{ type: "text", text: "unchanged" }],
          structuredContent: { unchanged: true, revision: 3 },
        };
      },
    });

    render(
      <CockpitApp
        transport={host.transport}
        autoResize={false}
        pollActiveIntervalMs={60_000}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText("pio run -e esp32s3")).toBeInTheDocument();
    });

    // Open inline Add Workspace form and submit a path.
    fireEvent.click(screen.getByRole("button", { name: "+ Add Workspace" }));
    const pathInput = screen.getByLabelText("Workspace path");
    fireEvent.change(pathInput, { target: { value: "/Users/dev/rp2040-lab" } });
    fireEvent.click(screen.getByRole("button", { name: "Submit" }));

    await waitFor(() => {
      expect(host.toolCalls).toContainEqual({
        name: "pio_app_manage_workspaces",
        arguments: { action: "add", dir: "/Users/dev/rp2040-lab" },
      });
      expect(screen.getByLabelText("Active workspace")).toHaveValue(
        "/Users/dev/rp2040-lab",
      );
    });

    // Remove active workspace -> falls back to next registered workspace.
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));

    await waitFor(() => {
      expect(host.toolCalls).toContainEqual({
        name: "pio_app_manage_workspaces",
        arguments: { action: "remove", dir: "/Users/dev/rp2040-lab" },
      });
      expect(screen.getByLabelText("Active workspace")).toHaveValue(
        "/Users/dev/esp32-sensor",
      );
    });
  });

  it("dispatches Command Launcher tools, shows error banner on isError, and controls running task & hardware lock", async () => {
    let isLocked = true;
    let taskStatus = "running";

    const host = createMockHostTransport({
      onToolCall: (name, args) => {
        if (name === "pio_app_snapshot") {
          return {
            content: [{ type: "text", text: "Snapshot ready" }],
            structuredContent: makeBaseSnapshot({
              commands: [
                {
                  id: "cmd-run-1",
                  commandDesc: "pio run -e esp32dev",
                  timestamp: 1700000002000,
                  status: taskStatus,
                  mcpToolName: "pio_build",
                  source: "agent",
                  tasks: [
                    {
                      taskId: "task-run-1",
                      type: "build",
                      status: taskStatus,
                    },
                  ],
                },
              ],
              lockState: isLocked
                ? {
                    isLocked: true,
                    sessionId: "sess-flash-42",
                    reason: "Uploading firmware",
                  }
                : { isLocked: false },
            }),
          };
        }
        if (name === "pio_test") {
          return {
            isError: true,
            content: [{ type: "text", text: "Unit test runner failed" }],
            structuredContent: {
              success: false,
              message: "Unit test runner failed on esp32dev",
            },
          };
        }
        if (name === "pio_task_control") {
          if (args.action === "cancel_task") {
            taskStatus = "terminated";
          }
          if (args.action === "release_lock") {
            isLocked = false;
          }
          return {
            content: [{ type: "text", text: "Task control ok" }],
            structuredContent: { ok: true },
          };
        }
        if (
          name === "pio_build" ||
          name === "pio_clean" ||
          name === "pio_check" ||
          name === "pio_flash"
        ) {
          return {
            content: [{ type: "text", text: `${name} ok` }],
            structuredContent: { success: true },
          };
        }
        return {
          content: [{ type: "text", text: "unchanged" }],
          structuredContent: { unchanged: true, revision: 3 },
        };
      },
    });

    render(
      <CockpitApp
        transport={host.transport}
        autoResize={false}
        pollActiveIntervalMs={60_000}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText("pio run -e esp32dev")).toBeInTheDocument();
    });

    // Switch target environment to esp32dev.
    fireEvent.change(screen.getByLabelText("Target environment"), {
      target: { value: "esp32dev" },
    });

    for (const [label, expectedTool, extraArgs] of [
      ["Build", "pio_build", {}],
      ["Clean", "pio_clean", {}],
      ["Check", "pio_check", {}],
      ["Flash", "pio_flash", { port: "/dev/cu.usbmodem1101" }],
    ] as const) {
      fireEvent.click(screen.getByRole("button", { name: label }));
      await waitFor(() => {
        expect(host.toolCalls).toContainEqual({
          name: expectedTool,
          arguments: {
            projectDir: "/Users/dev/esp32-sensor",
            environment: "esp32dev",
            ...extraArgs,
          },
        });
      });
    }

    // Trigger pio_test returning isError: true -> error banner stays visible after snapshot refresh.
    fireEvent.click(screen.getByRole("button", { name: "Test" }));
    await waitFor(() => {
      expect(
        screen.getByText("Unit test runner failed on esp32dev"),
      ).toBeInTheDocument();
    });

    // Cancel running task via pio_task_control.
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => {
      expect(host.toolCalls).toContainEqual({
        name: "pio_task_control",
        arguments: {
          action: "cancel_task",
          taskId: "task-run-1",
          projectDir: "/Users/dev/esp32-sensor",
        },
      });
    });

    // Release hardware lock via pio_task_control.
    fireEvent.click(screen.getByRole("button", { name: "Release Lock" }));
    await waitFor(() => {
      expect(host.toolCalls).toContainEqual({
        name: "pio_task_control",
        arguments: {
          action: "release_lock",
          sessionId: "sess-flash-42",
          projectDir: "/Users/dev/esp32-sensor",
        },
      });
      expect(screen.getByText("Unlocked")).toBeInTheDocument();
    });
  });

  it("supports Hardware Rack Start/Stop Serial, status tracking, and Inspect Spool Log fallback", async () => {
    let sessions: Array<Record<string, unknown>> = [];
    const spoolPath =
      "/Users/dev/esp32-sensor/.pio-mcp-workspace/logs/serial/ser-1.log";

    const host = createMockHostTransport({
      onToggleAuxPane: () => ({ result: { isError: true } }),
      onToolCall: (name, args) => {
        if (name === "pio_app_snapshot") {
          return {
            content: [{ type: "text", text: "Snapshot ready" }],
            structuredContent: makeBaseSnapshot({ spoolers: {} }),
          };
        }
        if (name === "pio_serial_monitor") {
          if (args.action === "status") {
            return {
              content: [{ type: "text", text: "Status ok" }],
              structuredContent: {
                widget: "serial",
                action: "status",
                sessions,
              },
            };
          }
          if (args.action === "start") {
            const started = {
              sessionId: "ser-1",
              projectDir: args.projectDir,
              path: args.port,
              baudRate: 115200,
              startedAt: "2026-11-26T18:00:00.000Z",
              state: "open",
              spoolLogPath: spoolPath,
            };
            sessions = [started];
            return {
              content: [{ type: "text", text: "Started" }],
              structuredContent: {
                widget: "serial",
                action: "start",
                session: started,
              },
            };
          }
          if (args.action === "stop") {
            sessions = sessions.map((s) =>
              s.sessionId === args.sessionId ? { ...s, state: "closed" } : s,
            );
            return {
              content: [{ type: "text", text: "Stopped" }],
              structuredContent: {
                widget: "serial",
                action: "stop",
                session: sessions[0],
              },
            };
          }
        }
        if (name === "pio_app_read_log_tail") {
          return {
            content: [{ type: "text", text: "Spool tail" }],
            structuredContent: {
              logPath: spoolPath,
              text: "ESP-ROM:esp32s3\nWIFI_OK",
              bytesReturned: 23,
              truncated: false,
            },
          };
        }
        return {
          content: [{ type: "text", text: "unchanged" }],
          structuredContent: { unchanged: true, revision: 3 },
        };
      },
    });

    render(
      <CockpitApp
        transport={host.transport}
        autoResize={false}
        pollActiveIntervalMs={60_000}
      />,
    );

    await waitFor(() => {
      expect(
        screen.getByRole("button", { name: "Start Serial" }),
      ).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: "Start Serial" }));

    await waitFor(() => {
      expect(host.toolCalls).toContainEqual({
        name: "pio_serial_monitor",
        arguments: {
          action: "start",
          projectDir: "/Users/dev/esp32-sensor",
          port: "/dev/cu.usbmodem1101",
        },
      });
      expect(screen.getByText("Session: ser-1")).toBeInTheDocument();
      expect(screen.getByText(`Spool: ${spoolPath}`)).toBeInTheDocument();
    });

    // Inspect Spool Log tries toggle-aux-pane and falls back to pio_app_read_log_tail drawer.
    fireEvent.click(screen.getByRole("button", { name: "Inspect Spool Log" }));

    await waitFor(() => {
      expect(host.auxPaneRequests).toContainEqual({
        tabType: "fileView",
        uri: `file://${spoolPath}`,
      });
      const drawer = screen.getByLabelText("Full Log Tail Drawer");
      expect(within(drawer).getByText("WIFI_OK")).toBeInTheDocument();
    });

    // Stop Serial session.
    fireEvent.click(screen.getByRole("button", { name: "Stop Serial" }));
    await waitFor(() => {
      expect(host.toolCalls).toContainEqual({
        name: "pio_serial_monitor",
        arguments: { action: "stop", sessionId: "ser-1" },
      });
      expect(screen.getByText("closed")).toBeInTheDocument();
    });
  });

  it("renders Config & Deps actions (pio_project_context + pio_libraries) with zero Policy/Approvals/Audit UI", async () => {
    const host = createMockHostTransport({
      onToolCall: (name, args) => {
        if (name === "pio_app_snapshot") {
          return {
            content: [{ type: "text", text: "Snapshot ready" }],
            structuredContent: makeBaseSnapshot(),
          };
        }
        if (name === "pio_project_context") {
          return {
            content: [{ type: "text", text: "Context ready" }],
            structuredContent: {
              projectDir: "/Users/dev/esp32-sensor",
              context: {
                projectDir: "/Users/dev/esp32-sensor",
                hasPlatformioIni: true,
                environments: ["esp32s3", "esp32dev"],
                defaultEnvironment: "esp32s3",
                board: "esp32-s3-devkitc-1",
                sourceFiles: ["src/main.cpp", "src/wifi.cpp"],
              },
              validation: {
                success: true,
                boardIds: ["esp32-s3-devkitc-1"],
                missingConfigEntries: [],
                nextSteps: [],
              },
              config: [
                [
                  "env:esp32s3",
                  [
                    ["platform", "espressif32"],
                    ["board", "esp32-s3-devkitc-1"],
                  ],
                ],
              ],
              policyStatus: {
                profile: "bypass",
              },
            },
          };
        }
        if (name === "pio_libraries") {
          if (args.mode === "deps_check") {
            return {
              content: [{ type: "text", text: "Deps checked" }],
              structuredContent: {
                mode: "deps_check",
                ok: false,
                environment: "esp32s3",
                declared: [{ name: "ArduinoJson" }],
                installed: [],
                counts: { error: 1, warning: 0, info: 0 },
                issues: [
                  {
                    severity: "error",
                    library: "ArduinoJson",
                    message: "Missing declared dependency ArduinoJson",
                  },
                ],
                summary: "esp32s3: 1 declaration, 0 observed; 1 error",
              },
            };
          }
          return {
            content: [{ type: "text", text: "Libs listed" }],
            structuredContent: {
              mode: "installed",
              total: 1,
              returned: 1,
              libraries: [
                {
                  name: "AsyncTCP",
                  version: "1.1.4",
                  description: "Async TCP library for ESP32",
                },
              ],
            },
          };
        }
        return {
          content: [{ type: "text", text: "unchanged" }],
          structuredContent: { unchanged: true, revision: 3 },
        };
      },
    });

    render(
      <CockpitApp
        transport={host.transport}
        autoResize={false}
        pollActiveIntervalMs={60_000}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText("Default: esp32s3")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("tab", { name: "Config" }));
    fireEvent.click(screen.getByRole("button", { name: "Refresh Config" }));

    await waitFor(() => {
      expect(host.toolCalls).toContainEqual({
        name: "pio_project_context",
        arguments: {
          projectDir: "/Users/dev/esp32-sensor",
          includeConfig: true,
          validate: true,
        },
      });
      expect(screen.getByText("Validation Passed")).toBeInTheDocument();
      expect(screen.getByText("[env:esp32s3]")).toBeInTheDocument();
      expect(screen.getByText("platform = espressif32")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: "Check Deps" }));
    await waitFor(() => {
      expect(host.toolCalls).toContainEqual({
        name: "pio_libraries",
        arguments: {
          mode: "deps_check",
          projectDir: "/Users/dev/esp32-sensor",
        },
      });
      expect(screen.getByText("Deps Issues")).toBeInTheDocument();
      expect(
        screen.getByText("Missing declared dependency ArduinoJson"),
      ).toBeInTheDocument();
    });

    fireEvent.click(
      screen.getByRole("button", { name: "List Installed Libs" }),
    );
    await waitFor(() => {
      expect(host.toolCalls).toContainEqual({
        name: "pio_libraries",
        arguments: {
          mode: "installed",
          projectDir: "/Users/dev/esp32-sensor",
        },
      });
      expect(screen.getByText("Installed Libraries (1)")).toBeInTheDocument();
      expect(screen.getByText("AsyncTCP")).toBeInTheDocument();
      expect(screen.getByText("1.1.4")).toBeInTheDocument();
    });

    // Option 2 Scope remains strictly free of Policy, Approvals, Audit, or Automation UI.
    expect(screen.queryByText(/policy/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/approvals/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/audit/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/automation/i)).not.toBeInTheDocument();
  });
});
