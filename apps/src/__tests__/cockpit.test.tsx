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
import { CockpitApp, resolveDefaultEnv } from "../cockpit/CockpitApp";
import {
  parseCockpitPrefs,
  parseSerialStatusSessions,
} from "../cockpit/types";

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
      const tasksPanel = document.getElementById("cockpit-panel-tasks")!;
      expect(within(tasksPanel).getByText("pio run -e esp32s3")).toBeInTheDocument();
    });

    const snapshotCalls = host.toolCalls.filter(
      (call) => call.name === "pio_app_snapshot",
    );
    expect(snapshotCalls).toEqual([
      { name: "pio_app_snapshot", arguments: { surface: "aux_pane" } },
    ]);

    // Verify projectContext summary badges and hardware/lock custody rack.
    expect(screen.getByText("Default: esp32s3")).toBeInTheDocument();
    expect(screen.getByText("Envs: esp32s3, esp32dev")).toBeInTheDocument();
    expect(screen.getByText("Board: esp32-s3-devkitc-1")).toBeInTheDocument();
    expect(screen.getByText("Sources: 2")).toBeInTheDocument();
    expect(screen.getByText("Locked")).toBeInTheDocument();
    expect(screen.getByText("Session: sess-flash-42")).toBeInTheDocument();
    expect(screen.getByText("Reason: Uploading firmware")).toBeInTheDocument();
    expect(screen.getByText("115200 baud")).toBeInTheDocument();

    // Option 2 Scope: zero Policy, Approvals, Audit, or Automation panels/tabs,
    // and top-level tabs are strictly Tasks, Devices, Config (no detached Logs tab).
    const tabs = screen.getAllByRole("tab");
    const tabLabels = tabs.map((tab) => tab.textContent ?? "");
    expect(tabLabels).toEqual(["Tasks (2)", "Devices (1)", "Config"]);
    expect(screen.queryByRole("tab", { name: "Logs" })).toBeNull();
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
      const tasksPanel = document.getElementById("cockpit-panel-tasks")!;
      expect(within(tasksPanel).getByText("pio run -e esp32s3")).toBeInTheDocument();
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
      expect(screen.queryByRole("tab", { name: "Logs" })).toBeNull();
      expect(screen.getByRole("tab", { name: "Tasks (1)" })).toHaveAttribute(
        "aria-selected",
        "true",
      );
      expect(document.getElementById("cockpit-panel-logs")).toHaveAttribute(
        "data-active",
        "true",
      );
      expect(
        within(document.getElementById("cockpit-panel-tasks")!).getByText(
          "pio test -e nucleo_f401re",
        ),
      ).toBeInTheDocument();
      expect(screen.getByText("rev 9")).toBeInTheDocument();
      expect(screen.getByText("Unlocked")).toBeInTheDocument();
      expect(screen.getByText("/dev/cu.usbserial-99")).toBeInTheDocument();
    });

    const selectedTaskButton = document.querySelector(
      'button[data-task-id="task-stm-2"]',
    );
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
      const tasksPanel = document.getElementById("cockpit-panel-tasks")!;
      expect(within(tasksPanel).getByText("pio run -e esp32s3")).toBeInTheDocument();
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
      hostCapabilities: { serverTools: {} },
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
      const tasksPanel = document.getElementById("cockpit-panel-tasks")!;
      expect(within(tasksPanel).getByText("pio run -e esp32s3")).toBeInTheDocument();
    });

    // Switch workspace -> calls pio_app_save_prefs + refreshes pio_app_snapshot.
    const wsSelect = screen.getByLabelText("Active workspace");
    fireEvent.change(wsSelect, { target: { value: "/Users/dev/stm32-blink" } });

    await waitFor(() => {
      const tasksPanel = document.getElementById("cockpit-panel-tasks")!;
      expect(within(tasksPanel).getByText("pio run -e nucleo_f401re")).toBeInTheDocument();
      expect(screen.getByText("Default: nucleo_f401re")).toBeInTheDocument();
    });

    expect(host.toolCalls).toContainEqual({
      name: "pio_app_save_prefs",
      arguments: { activeWorkspace: "/Users/dev/stm32-blink" },
    });
    expect(host.toolCalls).toContainEqual({
      name: "pio_app_snapshot",
      arguments: { projectDir: "/Users/dev/stm32-blink", surface: "global" },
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
      const tasksPanel = document.getElementById("cockpit-panel-tasks")!;
      expect(within(tasksPanel).getByText("pio run -e esp32s3")).toBeInTheDocument();
      const logsPanel = document.getElementById("cockpit-panel-logs");
      expect(logsPanel?.textContent).toContain(
        "Linking .pio/build/esp32s3/firmware.elf",
      );
    });

    // Initial auto-load already fetched the saved log tail inline once (deduped).
    expect(
      host.toolCalls.filter((call) => call.name === "pio_app_read_log_tail"),
    ).toHaveLength(1);

    // 1. When toggle-aux-pane succeeds, opens fileView without making a duplicate pio_app_read_log_tail call.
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
    ).toHaveLength(1);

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
    ).toHaveLength(2);
    expect(
      host.toolCalls.filter((call) => call.name === "pio_app_read_log_tail")[1],
    ).toEqual({
      name: "pio_app_read_log_tail",
      arguments: {
        taskId: "task-build-1",
        commandId: "cmd-build-1",
        projectDir: "/Users/dev/esp32-sensor",
        logPath:
          "/Users/dev/esp32-sensor/.pio-mcp-workspace/logs/build-1.log",
      },
    });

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
    ).toHaveLength(3);
  });

  it("opens Full Log Tail Drawer directly for buffered tasks without logPaths and supports Reload", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let tailReadCount = 0;
    let deltaDelivered = false;
    const host = createMockHostTransport({
      onToolCall: (name, args) => {
        if (name === "pio_app_snapshot") {
          return {
            content: [{ type: "text", text: "Snapshot ready" }],
            structuredContent: makeBaseSnapshot(),
          };
        }
        if (name === "pio_app_poll_delta") {
          if (!deltaDelivered && args.activeTaskId === "task-mon-1") {
            deltaDelivered = true;
            return {
              content: [{ type: "text", text: "Delta updated" }],
              structuredContent: {
                unchanged: false,
                revision: 4,
                dirty: { logs: true },
                buildLogDelta: ["BOOT OK", "READY"],
                nextLogCursor: 2,
              },
            };
          }
          return {
            content: [{ type: "text", text: "unchanged" }],
            structuredContent: { unchanged: true, revision: deltaDelivered ? 4 : 3 },
          };
        }
        if (name === "pio_app_read_log_tail") {
          if (args.taskId === "task-mon-1") {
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
            content: [{ type: "text", text: "Build tail" }],
            structuredContent: {
              logPath:
                "/Users/dev/esp32-sensor/.pio-mcp-workspace/logs/build-1.log",
              text: "BUILD OK",
              bytesReturned: 8,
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
        pollActiveIntervalMs={50}
      />,
    );

    await waitFor(() => {
      expect(
        document.querySelector('button[data-task-id="task-mon-1"]'),
      ).toBeInTheDocument();
    });

    // Select task-mon-1 (which has no logPaths): Open Full Log stays hidden until buffered lines arrive.
    fireEvent.click(
      document.querySelector('button[data-task-id="task-mon-1"]')!,
    );
    expect(screen.queryByRole("button", { name: "Open Full Log" })).toBeNull();
    expect(screen.getByText("No logs recorded for this task.")).toBeInTheDocument();

    // Deliver buffered lines for task-mon-1 via pio_app_poll_delta.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Open Full Log" })).toBeInTheDocument();
      const logsPanel = document.getElementById("cockpit-panel-logs");
      expect(logsPanel?.textContent).toContain("BOOT OK");
    });

    const tailCountBeforeClick = host.toolCalls.filter(
      (call) => call.name === "pio_app_read_log_tail",
    ).length;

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
    const tailCallsAfterOpen = host.toolCalls.filter(
      (call) => call.name === "pio_app_read_log_tail",
    );
    expect(tailCallsAfterOpen).toHaveLength(tailCountBeforeClick + 1);
    expect(tailCallsAfterOpen[tailCallsAfterOpen.length - 1]).toEqual({
      name: "pio_app_read_log_tail",
      arguments: {
        taskId: "task-mon-1",
        commandId: "cmd-dash-1",
        projectDir: "/Users/dev/esp32-sensor",
      },
    });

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
      hostCapabilities: { serverTools: {} },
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
      const tasksPanel = document.getElementById("cockpit-panel-tasks")!;
      expect(within(tasksPanel).getByText("pio run -e esp32s3")).toBeInTheDocument();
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

  it("renders Task Stream filter bar, collapses New Task drawer by default, dispatches actions, and controls running task & hardware lock", async () => {
    let isLocked = true;
    let taskStatus = "running";
    let savedEnvs: Record<string, string> | undefined;

    const host = createMockHostTransport({
      hostCapabilities: { serverTools: {} },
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
              prefs: {
                activeWorkspace: "/Users/dev/esp32-sensor",
                autoTrack: true,
                sourceFilter: "all",
                ...(savedEnvs ? { selectedEnvs: savedEnvs } : {}),
              },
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
        if (name === "pio_app_save_prefs") {
          if (args.selectedEnvs && typeof args.selectedEnvs === "object") {
            savedEnvs = {
              ...(savedEnvs ?? {}),
              ...(args.selectedEnvs as Record<string, string>),
            };
          }
          return {
            content: [{ type: "text", text: "Saved" }],
            structuredContent: {
              saved: true,
              updatedAt: "2026-11-27T08:00:00.000Z",
              prefs: {
                activeWorkspace: "/Users/dev/esp32-sensor",
                autoTrack: true,
                sourceFilter: "all",
                ...(savedEnvs ? { selectedEnvs: savedEnvs } : {}),
              },
            },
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
      const tasksPanel = document.getElementById("cockpit-panel-tasks")!;
      expect(within(tasksPanel).getByText("pio run -e esp32dev")).toBeInTheDocument();
    });

    // Drawer is collapsed by default.
    expect(
      screen.queryByRole("region", { name: "New Task Drawer" }),
    ).toBeNull();
    expect(screen.queryByLabelText("Target environment")).toBeNull();
    expect(screen.queryByRole("button", { name: "Run Build" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Flash Firmware" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Clean Build" })).toBeNull();

    // Task Stream filters live inside #cockpit-panel-tasks (.agy-task-filter-bar) instead of top header.
    const tasksPanel = document.getElementById("cockpit-panel-tasks");
    expect(tasksPanel).not.toBeNull();
    const filterBar = tasksPanel!.querySelector(".agy-task-filter-bar");
    expect(filterBar).not.toBeNull();
    expect(within(filterBar as HTMLElement).getByLabelText("Source filter")).toBeInTheDocument();
    expect(within(filterBar as HTMLElement).getByLabelText("Only show tasks with logs")).toBeInTheDocument();
    expect(within(filterBar as HTMLElement).getByLabelText("Auto-track active workspace and task")).toBeInTheDocument();
    const topbar = document.querySelector(".agy-cockpit-topbar");
    expect(topbar).not.toBeNull();
    expect(within(topbar as HTMLElement).queryByLabelText("Source filter")).toBeNull();

    // Cancel running task from Task Stream header while drawer is collapsed.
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

    // Open New Task drawer and switch Target environment to esp32dev (persisted per-workspace).
    const newTaskBtn = screen.getByRole("button", { name: "New Task" });
    expect(newTaskBtn).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(newTaskBtn);
    expect(newTaskBtn).toHaveAttribute("aria-expanded", "true");
    expect(
      screen.getByRole("region", { name: "New Task Drawer" }),
    ).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Target environment"), {
      target: { value: "esp32dev" },
    });
    await waitFor(() => {
      expect(host.toolCalls).toContainEqual({
        name: "pio_app_save_prefs",
        arguments: {
          selectedEnvs: { "/Users/dev/esp32-sensor": "esp32dev" },
        },
      });
    });

    // Execute Build, Clean, Check, Flash (drawer closes on each success).
    for (const [radioLabel, submitLabel, expectedTool, extraArgs] of [
      ["Build", "Run Build", "pio_build", {}],
      ["Clean Destructive", "Clean Build", "pio_clean", {}],
      ["Check", "Run Check", "pio_check", {}],
      [
        "Flash Hardware",
        "Flash Firmware",
        "pio_flash",
        { port: "/dev/cu.usbmodem1101" },
      ],
    ] as const) {
      if (!screen.queryByRole("region", { name: "New Task Drawer" })) {
        fireEvent.click(screen.getByRole("button", { name: "New Task" }));
      }
      fireEvent.click(screen.getByRole("radio", { name: radioLabel }));
      fireEvent.click(screen.getByRole("button", { name: submitLabel }));

      await waitFor(() => {
        expect(host.toolCalls).toContainEqual({
          name: expectedTool,
          arguments: {
            projectDir: "/Users/dev/esp32-sensor",
            environment: "esp32dev",
            ...extraArgs,
          },
        });
        expect(
          screen.queryByRole("region", { name: "New Task Drawer" }),
        ).toBeNull();
      });
    }

    // Trigger pio_test returning isError: true -> drawer stays open and error banner remains visible.
    fireEvent.click(screen.getByRole("button", { name: "New Task" }));
    fireEvent.click(screen.getByRole("radio", { name: "Test" }));
    fireEvent.click(screen.getByRole("button", { name: "Run Test" }));
    await waitFor(() => {
      expect(
        screen.getByText("Unit test runner failed on esp32dev"),
      ).toBeInTheDocument();
      expect(
        screen.getByRole("region", { name: "New Task Drawer" }),
      ).toBeInTheDocument();
    });

    // Close drawer via Close button without running.
    fireEvent.click(
      screen.getByRole("button", { name: "Close new task drawer" }),
    );
    expect(
      screen.queryByRole("region", { name: "New Task Drawer" }),
    ).toBeNull();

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
        if (name === "pio_app_serial_poll") {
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
        }
        if (name === "pio_serial_monitor") {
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

    expect(host.toolCalls).toContainEqual({
      name: "pio_app_serial_poll",
      arguments: {
        action: "status",
        projectDir: "/Users/dev/esp32-sensor",
      },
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

  it("omits Log button on logless completed tasks and keeps Log button on log-bearing tasks", async () => {
    const host = createMockHostTransport({
      onToolCall: (name) => {
        if (name === "pio_app_snapshot") {
          return {
            content: [{ type: "text", text: "Snapshot ready" }],
            structuredContent: makeBaseSnapshot({
              commands: [
                {
                  id: "cmd-dev-1",
                  commandDesc: "pio device list --json-output",
                  timestamp: 1700000002000,
                  status: "success",
                  mcpToolName: "pio_devices",
                  source: "agent",
                  tasks: [
                    {
                      taskId: "task-dev-1",
                      type: "device",
                      status: "success",
                      exitCode: 0,
                    },
                  ],
                },
                {
                  id: "cmd-taskless-1",
                  commandDesc: "pio project metadata",
                  timestamp: 1700000001500,
                  status: "success",
                  mcpToolName: "pio_project_context",
                  source: "agent",
                  tasks: [],
                },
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
              ],
            }),
          };
        }
        if (name === "pio_app_read_log_tail") {
          return {
            content: [{ type: "text", text: "Build tail" }],
            structuredContent: {
              logPath:
                "/Users/dev/esp32-sensor/.pio-mcp-workspace/logs/build-1.log",
              text: "Compiled main.cpp",
              bytesReturned: 17,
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
        screen.getByText("pio device list --json-output"),
      ).toBeInTheDocument();
    });

    expect(
      screen.queryByRole("button", { name: "Inspect log for task-dev-1" }),
    ).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Inspect log for cmd-taskless-1" }),
    ).toBeNull();
    const buildLogBtn = screen.getByRole("button", {
      name: "Inspect log for task-build-1",
    });
    expect(buildLogBtn).toBeInTheDocument();

    // Clicking Log selects task-build-1, activates Tasks view, and focuses #cockpit-panel-logs.
    fireEvent.click(buildLogBtn);
    await waitFor(() => {
      expect(screen.getByRole("tab", { name: "Tasks (3)" })).toHaveAttribute(
        "aria-selected",
        "true",
      );
      expect(document.getElementById("cockpit-panel-logs")).toHaveAttribute(
        "data-active",
        "true",
      );
    });
  });

  it("persists Has logs filter (hasLogsOnly) and excludes logless tasks from Task Stream", async () => {
    let savedHasLogsOnly = false;
    const mixedCommands = [
      {
        id: "cmd-dev-1",
        commandDesc: "pio device list --json-output",
        timestamp: 1700000002000,
        status: "success",
        mcpToolName: "pio_devices",
        source: "agent",
        tasks: [
          {
            taskId: "task-dev-1",
            type: "device",
            status: "success",
            exitCode: 0,
          },
        ],
      },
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
    ];

    const host = createMockHostTransport({
      onToolCall: (name, args) => {
        if (name === "pio_app_snapshot") {
          return {
            content: [{ type: "text", text: "Snapshot ready" }],
            structuredContent: makeBaseSnapshot({
              commands: mixedCommands,
              prefs: {
                activeWorkspace: "/Users/dev/esp32-sensor",
                autoTrack: true,
                hasLogsOnly: savedHasLogsOnly,
                sourceFilter: "all",
              },
            }),
          };
        }
        if (name === "pio_app_save_prefs") {
          if (typeof args.hasLogsOnly === "boolean") {
            savedHasLogsOnly = args.hasLogsOnly;
          }
          return {
            content: [{ type: "text", text: "Saved" }],
            structuredContent: {
              saved: true,
              updatedAt: "2026-11-26T16:25:00.000Z",
              prefs: {
                activeWorkspace: "/Users/dev/esp32-sensor",
                autoTrack: true,
                hasLogsOnly: savedHasLogsOnly,
                sourceFilter: "all",
              },
            },
          };
        }
        if (name === "pio_app_read_log_tail") {
          return {
            content: [{ type: "text", text: "Tail" }],
            structuredContent: {
              logPath:
                "/Users/dev/esp32-sensor/.pio-mcp-workspace/logs/build-1.log",
              text: "Compiled ok",
              bytesReturned: 11,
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
      const tasksPanel = document.getElementById("cockpit-panel-tasks")!;
      expect(
        within(tasksPanel).getByText("pio device list --json-output"),
      ).toBeInTheDocument();
      expect(within(tasksPanel).getByText("pio run -e esp32s3")).toBeInTheDocument();
    });

    const hasLogsCheckbox = screen.getByLabelText("Only show tasks with logs");
    expect(hasLogsCheckbox).not.toBeChecked();

    fireEvent.click(hasLogsCheckbox);

    await waitFor(() => {
      expect(hasLogsCheckbox).toBeChecked();
      expect(
        host.toolCalls.some(
          (call) =>
            call.name === "pio_app_save_prefs" &&
            call.arguments.hasLogsOnly === true,
        ),
      ).toBe(true);
      const tasksPanel = document.getElementById("cockpit-panel-tasks")!;
      expect(
        within(tasksPanel).queryByText("pio device list --json-output"),
      ).not.toBeInTheDocument();
      expect(within(tasksPanel).getByText("pio run -e esp32s3")).toBeInTheDocument();
      expect(screen.getByRole("tab", { name: "Tasks (1)" })).toBeInTheDocument();
    });
  });

  it("keeps pio_serial_monitor session commands with spool logPaths visible under Has logs and loads their log tail", async () => {
    const serialSpoolPath =
      "/Users/dev/esp32-sensor/.pio-mcp-workspace/logs/serial/sess-1.log";
    const commands = [
      {
        id: "cmd-serial-status",
        commandDesc: "MCP Tool: pio_serial_monitor",
        timestamp: 1700000003000,
        status: "success",
        mcpToolName: "pio_serial_monitor",
        source: "agent",
        tasks: [],
      },
      {
        id: "cmd-serial-start",
        commandDesc: "pio_serial_monitor start /dev/cu.usbmodem101",
        timestamp: 1700000002000,
        status: "success",
        mcpToolName: "pio_serial_monitor",
        source: "agent",
        tasks: [
          {
            taskId: "cmd-serial-start:monitor",
            type: "monitor",
            status: "success",
            port: "/dev/cu.usbmodem101",
            logPaths: [serialSpoolPath],
          },
        ],
      },
    ];

    const host = createMockHostTransport({
      onToolCall: (name) => {
        if (name === "pio_app_snapshot") {
          return {
            content: [{ type: "text", text: "Snapshot ready" }],
            structuredContent: makeBaseSnapshot({
              commands,
              prefs: {
                activeWorkspace: "/Users/dev/esp32-sensor",
                autoTrack: true,
                hasLogsOnly: true,
                sourceFilter: "all",
              },
            }),
          };
        }
        if (name === "pio_app_read_log_tail") {
          return {
            content: [{ type: "text", text: "Tail" }],
            structuredContent: {
              logPath: serialSpoolPath,
              text: "ESP-ROM:esp32s3\nWIFI_READY",
              bytesReturned: 26,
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
      const hasLogsCheckbox = screen.getByLabelText("Only show tasks with logs");
      expect(hasLogsCheckbox).toBeChecked();

      const tasksPanel = document.getElementById("cockpit-panel-tasks")!;
      expect(
        within(tasksPanel).queryByText("MCP Tool: pio_serial_monitor"),
      ).not.toBeInTheDocument();
      expect(
        within(tasksPanel).getByText(
          "pio_serial_monitor start /dev/cu.usbmodem101",
        ),
      ).toBeInTheDocument();
      expect(
        within(tasksPanel).getByRole("button", {
          name: "Inspect log for cmd-serial-start:monitor",
        }),
      ).toBeInTheDocument();
      expect(screen.getByRole("tab", { name: "Tasks (1)" })).toBeInTheDocument();
    });

    await waitFor(() => {
      const logsPanel = document.getElementById("cockpit-panel-logs")!;
      expect(within(logsPanel).getByText(/WIFI_READY/)).toBeInTheDocument();
    });
  });

  it("keeps Auto-track on log-bearing/running tasks when a logless completed command arrives at the top", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let pollStage = 0;

    const initialCommands = [
      {
        id: "cmd-scan-0",
        commandDesc: "pio device list --json-output",
        timestamp: 1700000002000,
        status: "success",
        mcpToolName: "pio_devices",
        source: "agent",
        tasks: [
          {
            taskId: "task-scan-0",
            type: "device",
            status: "success",
            exitCode: 0,
          },
        ],
      },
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
    ];

    const host = createMockHostTransport({
      hostCapabilities: { serverTools: {} },
      onToolCall: (name) => {
        if (name === "pio_app_snapshot") {
          return {
            content: [{ type: "text", text: "Snapshot ready" }],
            structuredContent: makeBaseSnapshot({
              commands: initialCommands,
            }),
          };
        }
        if (name === "pio_app_read_log_tail") {
          return {
            content: [{ type: "text", text: "Build tail" }],
            structuredContent: {
              logPath:
                "/Users/dev/esp32-sensor/.pio-mcp-workspace/logs/build-1.log",
              text: "Linking firmware.elf",
              bytesReturned: 20,
              truncated: false,
            },
          };
        }
        if (name === "pio_app_poll_delta") {
          pollStage += 1;
          if (pollStage === 1) {
            return {
              content: [{ type: "text", text: "Delta 1" }],
              structuredContent: {
                unchanged: false,
                revision: 4,
                dirty: { commands: true },
                commands: [
                  {
                    id: "cmd-scan-new",
                    commandDesc: "pio device list --json-output",
                    timestamp: 1700000003000,
                    status: "success",
                    mcpToolName: "pio_devices",
                    source: "agent",
                    tasks: [
                      {
                        taskId: "task-scan-new",
                        type: "device",
                        status: "success",
                        exitCode: 0,
                      },
                    ],
                  },
                  ...initialCommands,
                ],
              },
            };
          }
          if (pollStage === 2) {
            return {
              content: [{ type: "text", text: "Delta 2" }],
              structuredContent: {
                unchanged: false,
                revision: 5,
                dirty: { commands: true },
                commands: [
                  {
                    id: "cmd-flash-new",
                    commandDesc: "pio run -t upload",
                    timestamp: 1700000004000,
                    status: "running",
                    mcpToolName: "pio_flash",
                    source: "dashboard",
                    tasks: [
                      {
                        taskId: "task-flash-new",
                        type: "upload",
                        status: "running",
                      },
                    ],
                  },
                  ...initialCommands,
                ],
              },
            };
          }
          return {
            content: [{ type: "text", text: "unchanged" }],
            structuredContent: { unchanged: true, revision: 5 },
          };
        }
        return { content: [], structuredContent: {} };
      },
    });

    render(
      <CockpitApp
        transport={host.transport}
        autoResize={false}
        pollActiveIntervalMs={50}
      />,
    );

    // Initial selection prefers log-bearing task-build-1 over top logless task-scan-0.
    await waitFor(() => {
      const buildBtn = document.querySelector(
        'button[data-task-id="task-build-1"]',
      );
      expect(buildBtn).toHaveAttribute("aria-current", "true");
    });

    // Delta 1 brings logless completed cmd-scan-new -> selection stays on task-build-1.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(70);
    });

    await waitFor(() => {
      expect(
        document.querySelector('button[data-task-id="task-scan-new"]'),
      ).toBeInTheDocument();
      const buildBtn = document.querySelector(
        'button[data-task-id="task-build-1"]',
      );
      expect(buildBtn).toHaveAttribute("aria-current", "true");
    });

    // Delta 2 brings running cmd-flash-new -> Auto-track jumps to task-flash-new.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(70);
    });

    await waitFor(() => {
      const flashBtn = document.querySelector(
        'button[data-task-id="task-flash-new"]',
      );
      expect(flashBtn).toHaveAttribute("aria-current", "true");
    });
  });

  it("auto-loads task logs, supports Saved workspace logs browser, and gates Open Full Log on actual logs", async () => {
    const savedBuildPath =
      "/Users/dev/esp32-sensor/.pio-mcp-workspace/logs/build/old-build.log";
    const taskBuildPath =
      "/Users/dev/esp32-sensor/.pio-mcp-workspace/logs/build-1.log";

    const host = createMockHostTransport({
      onToggleAuxPane: () => ({ result: { isError: false } }),
      onToolCall: (name, args) => {
        if (name === "pio_app_snapshot") {
          return {
            content: [{ type: "text", text: "Snapshot ready" }],
            structuredContent: makeBaseSnapshot({
              commands: [
                {
                  id: "cmd-build-1",
                  commandDesc: "pio run -e esp32s3",
                  timestamp: 1700000002000,
                  status: "success",
                  mcpToolName: "pio_build",
                  source: "agent",
                  tasks: [
                    {
                      taskId: "task-build-1",
                      type: "build",
                      status: "success",
                      exitCode: 0,
                      logPaths: [taskBuildPath],
                    },
                  ],
                },
                {
                  id: "cmd-dev-1",
                  commandDesc: "pio device list --json-output",
                  timestamp: 1700000001000,
                  status: "success",
                  mcpToolName: "pio_devices",
                  source: "agent",
                  tasks: [
                    {
                      taskId: "task-dev-1",
                      type: "device",
                      status: "success",
                      exitCode: 0,
                    },
                  ],
                },
              ],
              savedLogs: [
                {
                  path: savedBuildPath,
                  name: "old-build.log",
                  category: "build",
                  sizeBytes: 1536,
                  mtimeMs: 1700000000500,
                },
              ],
            }),
          };
        }
        if (name === "pio_app_read_log_tail") {
          if (args.logPath === savedBuildPath) {
            return {
              content: [{ type: "text", text: "Saved tail" }],
              structuredContent: {
                logPath: savedBuildPath,
                text: "SAVED_BUILD_OK\nRAM: 14.2%",
                bytesReturned: 25,
                truncated: false,
              },
            };
          }
          return {
            content: [{ type: "text", text: "Task tail" }],
            structuredContent: {
              logPath: taskBuildPath,
              text: "CURRENT_BUILD_OK",
              bytesReturned: 16,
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

    // Task with logPaths auto-loads inline on hydration.
    await waitFor(() => {
      const logsPanel = document.getElementById("cockpit-panel-logs");
      expect(logsPanel?.textContent).toContain("CURRENT_BUILD_OK");
    });

    // Selecting logless completed task hides Open Full Log and renders empty state.
    fireEvent.click(
      document.querySelector('button[data-task-id="task-dev-1"]')!,
    );
    expect(screen.queryByRole("button", { name: "Open Full Log" })).toBeNull();
    expect(
      screen.getByText("No logs recorded for this task."),
    ).toBeInTheDocument();

    // Choose a saved workspace log -> auto-loads inline and enables Open Full Log for that path.
    const savedSelect = screen.getByLabelText("Saved workspace logs");
    expect(
      within(savedSelect).getByText("[build] old-build.log (1.5 KB)"),
    ).toBeInTheDocument();
    fireEvent.change(savedSelect, { target: { value: savedBuildPath } });

    await waitFor(() => {
      const logsPanel = document.getElementById("cockpit-panel-logs");
      expect(logsPanel?.textContent).toContain("SAVED_BUILD_OK");
      expect(logsPanel?.textContent).toContain("RAM: 14.2%");
    });

    const openBtn = screen.getByRole("button", { name: "Open Full Log" });
    fireEvent.click(openBtn);

    await waitFor(() => {
      expect(host.auxPaneRequests).toContainEqual({
        tabType: "fileView",
        uri: `file://${savedBuildPath}`,
      });
    });
  });

  it("renders pure inline SVG task-type and source icons without dangerouslySetInnerHTML", async () => {
    const host = createMockHostTransport({
      onToolCall: (name) => {
        if (name === "pio_app_snapshot") {
          return {
            content: [{ type: "text", text: "Snapshot ready" }],
            structuredContent: makeBaseSnapshot({
              commands: [
                {
                  id: "cmd-build-1",
                  commandDesc: "pio run -e esp32s3",
                  timestamp: 1700000004000,
                  status: "success",
                  mcpToolName: "pio_build",
                  source: "agent",
                  tasks: [
                    {
                      taskId: "task-build-1",
                      type: "build",
                      status: "success",
                    },
                  ],
                },
                {
                  id: "cmd-flash-1",
                  commandDesc: "pio run -t upload",
                  timestamp: 1700000003000,
                  status: "success",
                  mcpToolName: "pio_flash",
                  source: "dashboard",
                  tasks: [
                    {
                      taskId: "task-flash-1",
                      type: "upload",
                      status: "success",
                    },
                  ],
                },
                {
                  id: "cmd-mon-1",
                  commandDesc: "pio device monitor",
                  timestamp: 1700000002000,
                  status: "running",
                  mcpToolName: "pio_serial_monitor",
                  source: "dashboard",
                  tasks: [
                    {
                      taskId: "task-mon-1",
                      type: "monitor",
                      status: "running",
                    },
                  ],
                },
                {
                  id: "cmd-dev-1",
                  commandDesc: "pio device list --json-output",
                  timestamp: 1700000001000,
                  status: "success",
                  mcpToolName: "pio_devices",
                  source: "agent",
                  tasks: [
                    {
                      taskId: "task-dev-1",
                      type: "device",
                      status: "success",
                    },
                  ],
                },
              ],
            }),
          };
        }
        return {
          content: [{ type: "text", text: "unchanged" }],
          structuredContent: { unchanged: true, revision: 3 },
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
      const tasksPanel = document.getElementById("cockpit-panel-tasks")!;
      expect(within(tasksPanel).getByText("pio run -e esp32s3")).toBeInTheDocument();
    });

    for (const kind of [
      "build",
      "upload",
      "monitor",
      "device",
      "agent",
      "dashboard",
    ]) {
      const svgs = container.querySelectorAll(`svg[data-icon="${kind}"]`);
      expect(svgs.length).toBeGreaterThan(0);
      expect(svgs[0]).toHaveAttribute("aria-hidden", "true");
    }
  });

  it("renders contextual drawer fields & flags and forwards verbose, compileOnly, and full only when checked", async () => {
    const host = createMockHostTransport({
      onToolCall: (name) => {
        if (name === "pio_app_snapshot") {
          return {
            content: [{ type: "text", text: "Snapshot ready" }],
            structuredContent: makeBaseSnapshot(),
          };
        }
        if (
          name === "pio_build" ||
          name === "pio_test" ||
          name === "pio_clean"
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
      const tasksPanel = document.getElementById("cockpit-panel-tasks")!;
      expect(within(tasksPanel).getByText("pio run -e esp32s3")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: "New Task" }));

    // Build: Port hidden, Verbose shown, Compile only & Full clean hidden.
    expect(screen.queryByLabelText("Target port")).toBeNull();
    expect(screen.getByLabelText("Verbose output")).toBeInTheDocument();
    expect(screen.queryByLabelText("Compile only")).toBeNull();
    expect(screen.queryByLabelText("Full clean")).toBeNull();

    // Check: Port hidden, all option checkboxes hidden.
    fireEvent.click(screen.getByRole("radio", { name: "Check" }));
    expect(screen.queryByLabelText("Target port")).toBeNull();
    expect(screen.queryByLabelText("Verbose output")).toBeNull();

    // Clean: Port hidden, Full clean shown and forwarded when checked.
    fireEvent.click(screen.getByRole("radio", { name: "Clean Destructive" }));
    expect(screen.queryByLabelText("Target port")).toBeNull();
    const fullCleanCheckbox = screen.getByLabelText("Full clean");
    expect(fullCleanCheckbox).not.toBeChecked();
    fireEvent.click(fullCleanCheckbox);
    fireEvent.click(screen.getByRole("button", { name: "Clean Build" }));

    await waitFor(() => {
      expect(host.toolCalls).toContainEqual({
        name: "pio_clean",
        arguments: {
          projectDir: "/Users/dev/esp32-sensor",
          environment: "esp32s3",
          full: true,
        },
      });
    });

    // Reopen drawer -> Flash shows Port & Verbose.
    fireEvent.click(screen.getByRole("button", { name: "New Task" }));
    fireEvent.click(screen.getByRole("radio", { name: "Flash Hardware" }));
    expect(screen.getByLabelText("Target port")).toBeInTheDocument();
    expect(screen.getByLabelText("Verbose output")).toBeInTheDocument();

    // Test shows Port, Verbose, and Compile only; checking Compile only hides Port.
    fireEvent.click(screen.getByRole("radio", { name: "Test" }));
    expect(screen.getByLabelText("Target port")).toBeInTheDocument();
    const compileOnlyCheckbox = screen.getByLabelText("Compile only");
    fireEvent.click(compileOnlyCheckbox);
    expect(screen.queryByLabelText("Target port")).toBeNull();
    fireEvent.click(screen.getByLabelText("Verbose output"));
    fireEvent.click(screen.getByRole("button", { name: "Run Test" }));

    await waitFor(() => {
      expect(host.toolCalls).toContainEqual({
        name: "pio_test",
        arguments: {
          projectDir: "/Users/dev/esp32-sensor",
          environment: "esp32s3",
          verbose: true,
          compileOnly: true,
        },
      });
    });
  });

  it("disables Flash Firmware and shows inline no-device warning when devices list is empty", async () => {
    const host = createMockHostTransport({
      onToolCall: (name) => {
        if (name === "pio_app_snapshot") {
          return {
            content: [{ type: "text", text: "Snapshot ready" }],
            structuredContent: makeBaseSnapshot({ devices: [] }),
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
      const tasksPanel = document.getElementById("cockpit-panel-tasks")!;
      expect(within(tasksPanel).getByText("pio run -e esp32s3")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: "New Task" }));
    fireEvent.click(screen.getByRole("radio", { name: "Flash Hardware" }));

    expect(screen.queryByLabelText("Target port")).toBeNull();
    expect(
      screen.getByText(
        "No serial devices detected. Connect a board before flashing.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Flash Firmware" }),
    ).toBeDisabled();
  });

  it("skips abstract base_esp32 env via resolveDefaultEnv and honors persisted prefs.selectedEnvs", async () => {
    expect(
      resolveDefaultEnv(
        ["base_esp32", "esp32s3nano", "esp32dev"],
        undefined,
        "base_esp32",
      ),
    ).toBe("esp32s3nano");
    expect(
      resolveDefaultEnv(
        ["base_esp32", "esp32s3nano", "esp32dev"],
        "esp32dev",
        "base_esp32",
      ),
    ).toBe("esp32dev");
    expect(
      resolveDefaultEnv(["base_esp32", "common_flags"], undefined, "common_flags"),
    ).toBe("common_flags");
    expect(
      parseCockpitPrefs({
        selectedEnvs: {
          "/Users/dev/esp32-sensor": "esp32dev",
          invalid: 123,
        },
      }),
    ).toEqual({
      selectedEnvs: { "/Users/dev/esp32-sensor": "esp32dev" },
    });

    const host = createMockHostTransport({
      hostCapabilities: { serverTools: {} },
      onToolCall: (name, args) => {
        if (name === "pio_app_snapshot") {
          const isStm = args.projectDir === "/Users/dev/stm32-blink";
          return {
            content: [{ type: "text", text: "Snapshot ready" }],
            structuredContent: makeBaseSnapshot(
              isStm
                ? {
                    activeProjectDir: "/Users/dev/stm32-blink",
                    projectContext: {
                      projectDir: "/Users/dev/stm32-blink",
                      hasPlatformioIni: true,
                      environments: ["base_stm32", "nucleo_f401re", "nucleo_f411re"],
                      defaultEnvironment: "base_stm32",
                    },
                    prefs: {
                      activeWorkspace: "/Users/dev/stm32-blink",
                      autoTrack: true,
                      sourceFilter: "all",
                      selectedEnvs: {
                        "/Users/dev/esp32-sensor": "esp32dev",
                        "/Users/dev/stm32-blink": "nucleo_f411re",
                      },
                    },
                    revision: 4,
                  }
                : {
                    projectContext: {
                      projectDir: "/Users/dev/esp32-sensor",
                      hasPlatformioIni: true,
                      environments: ["base_esp32", "esp32s3nano", "esp32dev"],
                      defaultEnvironment: "base_esp32",
                    },
                    prefs: {
                      activeWorkspace: "/Users/dev/esp32-sensor",
                      autoTrack: true,
                      sourceFilter: "all",
                      selectedEnvs: {
                        "/Users/dev/stm32-blink": "nucleo_f411re",
                      },
                    },
                  },
            ),
          };
        }
        if (name === "pio_app_save_prefs") {
          return {
            content: [{ type: "text", text: "Saved" }],
            structuredContent: {
              saved: true,
              updatedAt: "2026-11-27T08:10:00.000Z",
              prefs: {
                activeWorkspace:
                  (args.activeWorkspace as string | undefined) ??
                  "/Users/dev/esp32-sensor",
                autoTrack: true,
                sourceFilter: "all",
                selectedEnvs: {
                  "/Users/dev/esp32-sensor": "esp32dev",
                  "/Users/dev/stm32-blink": "nucleo_f411re",
                  ...((args.selectedEnvs as Record<string, string> | undefined) ??
                    {}),
                },
              },
            },
          };
        }
        return {
          content: [{ type: "text", text: "unchanged" }],
          structuredContent: { unchanged: true, revision: 4 },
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
      const tasksPanel = document.getElementById("cockpit-panel-tasks")!;
      expect(within(tasksPanel).getByText("pio run -e esp32s3")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: "New Task" }));
    expect(screen.getByLabelText("Target environment")).toHaveValue(
      "esp32s3nano",
    );

    // Selecting esp32dev persists selectedEnvs, and switching workspace resets selectedEnv
    // so the target workspace's remembered prefs.selectedEnvs entry takes effect.
    fireEvent.change(screen.getByLabelText("Target environment"), {
      target: { value: "esp32dev" },
    });
    expect(screen.getByLabelText("Target environment")).toHaveValue("esp32dev");

    fireEvent.change(screen.getByLabelText("Active workspace"), {
      target: { value: "/Users/dev/stm32-blink" },
    });
    await waitFor(() => {
      expect(screen.getByLabelText("Target environment")).toHaveValue(
        "nucleo_f411re",
      );
    });
  });

  it("flattens 0/1-task commands, hides nominal success/exit-0 pills, and renders icon-only source glyphs and quiet submeta", async () => {
    const host = createMockHostTransport({
      onToolCall: (name) => {
        if (name === "pio_app_snapshot") {
          return {
            content: [{ type: "text", text: "Snapshot ready" }],
            structuredContent: makeBaseSnapshot({
              commands: [
                {
                  id: "cmd-build-1",
                  commandDesc: "pio run -e esp32s3",
                  timestamp: 1700000002000,
                  status: "success",
                  mcpToolName: "pio_build",
                  source: "agent",
                  tasks: [
                    {
                      taskId: "task-build-1",
                      type: "build",
                      status: "success",
                      exitCode: 0,
                      port: "/dev/cu.usbmodem1101",
                      logPaths: [
                        "/Users/dev/esp32-sensor/.pio-mcp-workspace/logs/build-1.log",
                      ],
                    },
                  ],
                },
                {
                  id: "cmd-taskless-1",
                  commandDesc: "pio project metadata",
                  timestamp: 1700000001000,
                  status: "success",
                  mcpToolName: "pio_project_context",
                  source: "dashboard",
                  tasks: [],
                },
              ],
            }),
          };
        }
        return {
          content: [{ type: "text", text: "unchanged" }],
          structuredContent: { unchanged: true, revision: 3 },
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
      const tasksPanel = document.getElementById("cockpit-panel-tasks")!;
      expect(within(tasksPanel).getByText("pio run -e esp32s3")).toBeInTheDocument();
      expect(within(tasksPanel).getByText("pio project metadata")).toBeInTheDocument();
    });

    const taskList = container.querySelector("#cockpit-panel-tasks .agy-task-list")!;
    expect(taskList).not.toBeNull();
    expect(taskList.querySelectorAll(".agy-subtask-list")).toHaveLength(0);
    expect(taskList.querySelectorAll(".agy-task-row")).toHaveLength(0);

    const flatCards = taskList.querySelectorAll(".agy-command-group--flat");
    expect(flatCards).toHaveLength(2);

    // First flat card: single dot + single operation icon, quiet port · mcpToolName submeta.
    const firstCard = flatCards[0] as HTMLElement;
    const firstMainBtn = firstCard.querySelector("button.agy-task-card-main")!;
    expect(firstMainBtn).toHaveAttribute("data-task-id", "task-build-1");
    expect(firstMainBtn.querySelectorAll(".agy-status-dot")).toHaveLength(1);
    expect(firstMainBtn.querySelectorAll(".agy-task-icon")).toHaveLength(1);
    expect(firstCard.querySelector(".agy-command-submeta")).toHaveTextContent(
      "/dev/cu.usbmodem1101 · pio_build",
    );

    // Second flat card (0-task): also flattened, submeta shows mcpToolName.
    const secondCard = flatCards[1] as HTMLElement;
    expect(
      secondCard.querySelector("button.agy-task-card-main"),
    ).toHaveAttribute("data-task-id", "cmd-taskless-1");
    expect(secondCard.querySelector(".agy-command-submeta")).toHaveTextContent(
      "pio_project_context",
    );

    // Zero nominal "success" or "exit 0" badges, zero visible "agent"/"dashboard" badge text,
    // and zero raw taskId text in Task Stream rows.
    const listText = taskList.textContent ?? "";
    expect(listText).not.toMatch(/\bsuccess\b/i);
    expect(listText).not.toMatch(/\bexit 0\b/i);
    expect(listText).not.toMatch(/\bagent\b/i);
    expect(listText).not.toMatch(/\bdashboard\b/i);
    expect(listText).not.toContain("task-build-1");
    expect(listText).not.toContain("cmd-taskless-1");

    // Source icons use icon-only .agy-source-glyph tooltips.
    expect(
      within(firstCard).getByLabelText("Triggered by agent"),
    ).toHaveAttribute("title", "Triggered by agent");
    expect(
      within(secondCard).getByLabelText("Triggered by dashboard"),
    ).toHaveAttribute("title", "Triggered by dashboard");

    // Selected taskId remains visible in the #cockpit-panel-logs header.
    const logsPanel = document.getElementById("cockpit-panel-logs")!;
    expect(within(logsPanel).getByText("task-build-1")).toBeInTheDocument();
  });

  it("shows compact badges for non-nominal statuses and non-zero exit codes", async () => {
    const host = createMockHostTransport({
      onToolCall: (name) => {
        if (name === "pio_app_snapshot") {
          return {
            content: [{ type: "text", text: "Snapshot ready" }],
            structuredContent: makeBaseSnapshot({
              commands: [
                {
                  id: "cmd-run-1",
                  commandDesc: "pio device monitor",
                  timestamp: 1700000003000,
                  status: "running",
                  mcpToolName: "pio_serial_monitor",
                  source: "dashboard",
                  tasks: [
                    {
                      taskId: "task-run-1",
                      type: "monitor",
                      status: "running",
                    },
                  ],
                },
                {
                  id: "cmd-err-1",
                  commandDesc: "pio test -e esp32s3",
                  timestamp: 1700000002000,
                  status: "error",
                  mcpToolName: "pio_test",
                  source: "agent",
                  tasks: [
                    {
                      taskId: "task-err-1",
                      type: "test",
                      status: "error",
                      exitCode: 2,
                    },
                  ],
                },
              ],
            }),
          };
        }
        return {
          content: [{ type: "text", text: "unchanged" }],
          structuredContent: { unchanged: true, revision: 3 },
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
      const tasksPanel = document.getElementById("cockpit-panel-tasks")!;
      expect(within(tasksPanel).getByText("pio device monitor")).toBeInTheDocument();
    });

    const taskList = container.querySelector("#cockpit-panel-tasks .agy-task-list")!;
    expect(within(taskList as HTMLElement).getByText("running")).toBeInTheDocument();
    expect(
      within(taskList as HTMLElement).getByText("error · exit 2"),
    ).toBeInTheDocument();
  });

  it("renders lightweight .agy-task-row--step rows for multi-step commands without repeated TaskIcon or nominal pills", async () => {
    const host = createMockHostTransport({
      onToolCall: (name) => {
        if (name === "pio_app_snapshot") {
          return {
            content: [{ type: "text", text: "Snapshot ready" }],
            structuredContent: makeBaseSnapshot({
              commands: [
                {
                  id: "cmd-multi-1",
                  commandDesc: "Build and upload firmware",
                  timestamp: 1700000005000,
                  status: "error",
                  mcpToolName: "pio_flash",
                  source: "agent",
                  tasks: [
                    {
                      taskId: "task-step-build",
                      type: "build",
                      status: "success",
                      exitCode: 0,
                      logPaths: [
                        "/Users/dev/esp32-sensor/.pio-mcp-workspace/logs/step-build.log",
                      ],
                    },
                    {
                      taskId: "task-step-upload",
                      type: "upload",
                      status: "error",
                      exitCode: 2,
                      port: "/dev/cu.usbmodem1101",
                    },
                  ],
                },
              ],
            }),
          };
        }
        return {
          content: [{ type: "text", text: "unchanged" }],
          structuredContent: { unchanged: true, revision: 3 },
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
      const tasksPanel = document.getElementById("cockpit-panel-tasks")!;
      expect(
        within(tasksPanel).getByText("Build and upload firmware"),
      ).toBeInTheDocument();
    });

    const group = container.querySelector(".agy-command-group") as HTMLElement;
    expect(group).not.toHaveClass("agy-command-group--flat");
    expect(group.querySelector(".agy-command-submeta")).toHaveTextContent(
      "pio_flash",
    );

    const stepRows = group.querySelectorAll(".agy-task-row--step");
    expect(stepRows).toHaveLength(2);

    // Step 1: nominal success -> no success/exit-0 badge, no repeated TaskIcon, has Copy + Log buttons.
    const step1 = stepRows[0] as HTMLElement;
    const step1SelectBtn = step1.querySelector("button.agy-task-select-btn")!;
    expect(step1SelectBtn.querySelectorAll(".agy-task-icon")).toHaveLength(0);
    expect(step1.querySelector(".agy-step-type")).toHaveTextContent("build");
    expect(step1.textContent).not.toMatch(/\bsuccess\b/i);
    expect(step1.textContent).not.toMatch(/\bexit 0\b/i);
    expect(
      within(step1).getByRole("button", {
        name: "Copy task ID task-step-build",
      }),
    ).toBeInTheDocument();
    expect(
      within(step1).getByRole("button", {
        name: "Inspect log for task-step-build",
      }),
    ).toBeInTheDocument();

    // Step 2: failed with exit 2 + port, no logPaths -> no Log button, shows error · exit 2.
    const step2 = stepRows[1] as HTMLElement;
    const step2SelectBtn = step2.querySelector("button.agy-task-select-btn")!;
    expect(step2SelectBtn.querySelectorAll(".agy-task-icon")).toHaveLength(0);
    expect(step2.querySelector(".agy-step-type")).toHaveTextContent("upload");
    expect(step2.querySelector(".agy-step-meta")).toHaveTextContent(
      "/dev/cu.usbmodem1101",
    );
    expect(within(step2).getByText("error · exit 2")).toBeInTheDocument();
    expect(
      within(step2).getByRole("button", {
        name: "Copy task ID task-step-upload",
      }),
    ).toBeInTheDocument();
    expect(
      within(step2).queryByRole("button", {
        name: "Inspect log for task-step-upload",
      }),
    ).toBeNull();
  });

  it("copies task ID via navigator.clipboard, preserves selection, resets after 1800ms, and supports execCommand fallback", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const originalClipboard = Object.getOwnPropertyDescriptor(
      navigator,
      "clipboard",
    );
    const originalExecCommand = Object.getOwnPropertyDescriptor(
      document,
      "execCommand",
    );
    const writeTextMock = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: writeTextMock },
      configurable: true,
    });

    try {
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
        expect(
          document.querySelector('button[data-task-id="task-mon-1"]'),
        ).toBeInTheDocument();
      });

      // Select task-mon-1, then click Copy on task-build-1.
      const monSelectBtn = document.querySelector(
        'button[data-task-id="task-mon-1"]',
      )!;
      fireEvent.click(monSelectBtn);
      expect(monSelectBtn).toHaveAttribute("aria-current", "true");

      const copyBuildBtn = screen.getByRole("button", {
        name: "Copy task ID task-build-1",
      });
      await act(async () => {
        fireEvent.click(copyBuildBtn);
        await Promise.resolve();
      });

      expect(writeTextMock).toHaveBeenCalledWith("task-build-1");
      expect(copyBuildBtn).toHaveAttribute("data-copied", "true");
      expect(copyBuildBtn).toHaveAttribute(
        "aria-label",
        "Copied task ID task-build-1",
      );
      expect(
        copyBuildBtn.querySelector('svg[data-icon="copied"]'),
      ).not.toBeNull();
      // Selection remains on task-mon-1.
      expect(monSelectBtn).toHaveAttribute("aria-current", "true");

      // Resets after 1800ms.
      act(() => {
        vi.advanceTimersByTime(1800);
      });
      expect(copyBuildBtn).toHaveAttribute("data-copied", "false");
      expect(
        copyBuildBtn.querySelector('svg[data-icon="copy"]'),
      ).not.toBeNull();

      // Fallback: navigator.clipboard.writeText rejects -> document.execCommand("copy") succeeds.
      writeTextMock.mockRejectedValueOnce(new Error("Clipboard denied"));
      const execCommandMock = vi.fn().mockReturnValue(true);
      Object.defineProperty(document, "execCommand", {
        value: execCommandMock,
        configurable: true,
        writable: true,
      });

      await act(async () => {
        fireEvent.click(copyBuildBtn);
        await Promise.resolve();
      });

      expect(execCommandMock).toHaveBeenCalledWith("copy");
      expect(copyBuildBtn).toHaveAttribute("data-copied", "true");
      expect(document.querySelectorAll("textarea")).toHaveLength(0);

      // Graceful degradation when navigator.clipboard is absent and execCommand returns false.
      act(() => {
        vi.advanceTimersByTime(1800);
      });
      Object.defineProperty(navigator, "clipboard", {
        value: undefined,
        configurable: true,
      });
      execCommandMock.mockReturnValue(false);

      await act(async () => {
        fireEvent.click(copyBuildBtn);
        await Promise.resolve();
      });
      expect(copyBuildBtn).toHaveAttribute("data-copied", "false");
      expect(document.querySelectorAll("textarea")).toHaveLength(0);
    } finally {
      if (originalClipboard) {
        Object.defineProperty(navigator, "clipboard", originalClipboard);
      } else {
        delete (navigator as { clipboard?: unknown }).clipboard;
      }
      if (originalExecCommand) {
        Object.defineProperty(document, "execCommand", originalExecCommand);
      } else {
        delete (document as { execCommand?: unknown }).execCommand;
      }
    }
  });

  it("displays full Task Details (metadata, stripped CLI commandDesc, Parameters Sent, Response Received, Truncated badge) on task selection", async () => {
    const host = createMockHostTransport({
      onToolCall: (name) => {
        if (name === "pio_app_snapshot") {
          return {
            content: [{ type: "text", text: "Snapshot ready" }],
            structuredContent: makeBaseSnapshot({
              commands: [
                {
                  id: "cmd-first",
                  commandDesc: "pio check -e esp32s3",
                  timestamp: 1700000002000,
                  status: "success",
                  mcpToolName: "pio_check",
                  source: "agent",
                  tasks: [
                    {
                      taskId: "task-first",
                      type: "check",
                      status: "success",
                      exitCode: 0,
                    },
                  ],
                },
                {
                  id: "cmd-flash-detail",
                  commandDesc: "Flash firmware to esp32s3",
                  timestamp: 1700000001000,
                  status: "error",
                  mcpToolName: "pio_flash",
                  source: "agent",
                  error: "esptool timed out waiting for packet header",
                  mcpRequest: {
                    projectDir: "/Users/dev/esp32-sensor",
                    environment: "esp32s3",
                    port: "/dev/cu.usbmodem1101",
                  },
                  mcpResponse: {
                    truncated: true,
                    preview: '{"success":false,"error":"timeout..."}',
                  },
                  tasks: [
                    {
                      taskId: "task-flash-detail",
                      type: "upload",
                      status: "error",
                      commandDesc: "PIO Task: pio run -e esp32s3 -t upload",
                      pid: 48291,
                      port: "/dev/cu.usbmodem1101",
                      exitCode: 2,
                    },
                  ],
                },
              ],
            }),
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
        document.querySelector('button[data-task-id="task-flash-detail"]'),
      ).toBeInTheDocument();
    });

    fireEvent.click(
      document.querySelector('button[data-task-id="task-flash-detail"]')!,
    );

    const logsPanel = document.getElementById("cockpit-panel-logs")!;
    expect(within(logsPanel).getByRole("heading", { name: "Task Details" })).toBeInTheDocument();
    expect(
      within(logsPanel).getByRole("button", {
        name: "Copy task ID task-flash-detail",
      }),
    ).toBeInTheDocument();

    const detailsRegion = within(logsPanel).getByRole("region", {
      name: "Task Details",
    });
    expect(within(detailsRegion).getByText("pio_flash")).toBeInTheDocument();
    expect(
      within(detailsRegion).getByText("pio run -e esp32s3 -t upload"),
    ).toBeInTheDocument();
    expect(within(detailsRegion).queryByText(/PIO Task:/)).toBeNull();
    expect(within(detailsRegion).getByText("48291")).toBeInTheDocument();
    expect(
      within(detailsRegion).getByText("/dev/cu.usbmodem1101"),
    ).toBeInTheDocument();
    expect(within(detailsRegion).getByText("2")).toBeInTheDocument();
    expect(
      within(detailsRegion).getByText("cmd-flash-detail"),
    ).toBeInTheDocument();
    expect(
      within(detailsRegion).getByText(
        "esptool timed out waiting for packet header",
      ),
    ).toBeInTheDocument();
    // Error callout is rendered once inside Task Details, not duplicated in Log Output.
    expect(
      within(logsPanel).getAllByText(
        "esptool timed out waiting for packet header",
      ),
    ).toHaveLength(1);

    expect(within(detailsRegion).getByText("Parameters Sent")).toBeInTheDocument();
    expect(detailsRegion.textContent).toContain('"environment": "esp32s3"');
    expect(within(detailsRegion).getByText("Response Received")).toBeInTheDocument();
    expect(
      within(detailsRegion).getByText('{"success":false,"error":"timeout..."}'),
    ).toBeInTheDocument();
    expect(within(detailsRegion).getByText("Truncated")).toBeInTheDocument();
  });

  it("displays full request/response details for a logless MCP task (tasks: []) while hiding Open Full Log", async () => {
    const host = createMockHostTransport({
      onToolCall: (name) => {
        if (name === "pio_app_snapshot") {
          return {
            content: [{ type: "text", text: "Snapshot ready" }],
            structuredContent: makeBaseSnapshot({
              commands: [
                {
                  id: "cmd-mcp-logless",
                  commandDesc: "List PlatformIO boards",
                  timestamp: 1700000005000,
                  status: "success",
                  mcpToolName: "pio_boards",
                  source: "agent",
                  mcpRequest: { query: "esp32s3", limit: 10 },
                  mcpResponse: { count: 1, boards: ["esp32-s3-devkitc-1"] },
                  tasks: [],
                },
              ],
            }),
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
        document.querySelector('button[data-task-id="cmd-mcp-logless"]'),
      ).toBeInTheDocument();
    });

    fireEvent.click(
      document.querySelector('button[data-task-id="cmd-mcp-logless"]')!,
    );

    const logsPanel = document.getElementById("cockpit-panel-logs")!;
    const detailsRegion = within(logsPanel).getByRole("region", {
      name: "Task Details",
    });
    expect(within(detailsRegion).getByText("pio_boards")).toBeInTheDocument();
    expect(within(detailsRegion).getByText("Parameters Sent")).toBeInTheDocument();
    expect(detailsRegion.textContent).toContain('"query": "esp32s3"');
    expect(within(detailsRegion).getByText("Response Received")).toBeInTheDocument();
    expect(detailsRegion.textContent).toContain('"esp32-s3-devkitc-1"');
    expect(
      within(logsPanel).queryByRole("button", { name: "Open Full Log" }),
    ).toBeNull();
    expect(
      within(logsPanel).getByText("No logs recorded for this task."),
    ).toBeInTheDocument();
  });

  it("renders deduplicated clickable Log Files chips across tasks and opens or falls back per specific logPath", async () => {
    const logA = "/Users/dev/esp32-sensor/.pio-mcp-workspace/logs/build-step.log";
    const logB = "/Users/dev/esp32-sensor/.pio-mcp-workspace/logs/upload-step.log";
    let auxOutcome: { result?: Record<string, unknown> } = {
      result: { isError: false },
    };

    const host = createMockHostTransport({
      onToggleAuxPane: () => auxOutcome,
      onToolCall: (name, args) => {
        if (name === "pio_app_snapshot") {
          return {
            content: [{ type: "text", text: "Snapshot ready" }],
            structuredContent: makeBaseSnapshot({
              commands: [
                {
                  id: "cmd-multilog",
                  commandDesc: "Build and flash",
                  timestamp: 1700000005000,
                  status: "success",
                  mcpToolName: "pio_flash",
                  source: "agent",
                  tasks: [
                    {
                      taskId: "task-step-1",
                      type: "build",
                      status: "success",
                      logPaths: [logA],
                    },
                    {
                      taskId: "task-step-2",
                      type: "upload",
                      status: "success",
                      logPaths: [logA, logB],
                    },
                  ],
                },
              ],
            }),
          };
        }
        if (name === "pio_app_read_log_tail") {
          return {
            content: [{ type: "text", text: "Tail" }],
            structuredContent: {
              logPath: args.logPath ?? logA,
              text: `Tail for ${String(args.logPath ?? logA)}`,
              bytesReturned: 32,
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
        screen.getByRole("button", { name: "Open log file build-step.log" }),
      ).toBeInTheDocument();
      expect(
        screen.getByRole("button", { name: "Open log file upload-step.log" }),
      ).toBeInTheDocument();
    });

    // Deduplicated: build-step.log appears once even though both tasks reference it.
    expect(
      screen.getAllByRole("button", { name: "Open log file build-step.log" }),
    ).toHaveLength(1);

    // 1. Clicking upload-step.log opens that exact file:// URI via toggle-aux-pane.
    fireEvent.click(
      screen.getByRole("button", { name: "Open log file upload-step.log" }),
    );
    await waitFor(() => {
      expect(host.auxPaneRequests).toContainEqual({
        tabType: "fileView",
        uri: `file://${logB}`,
      });
    });

    // 2. When toggle-aux-pane returns isError: true, falls back to pio_app_read_log_tail with exact logPath.
    auxOutcome = { result: { isError: true } };
    fireEvent.click(
      screen.getByRole("button", { name: "Open log file upload-step.log" }),
    );
    await waitFor(() => {
      const drawer = screen.getByLabelText("Full Log Tail Drawer");
      expect(drawer).toBeInTheDocument();
      expect(within(drawer).getByText(`Tail for ${logB}`)).toBeInTheDocument();
    });
    expect(host.toolCalls).toContainEqual({
      name: "pio_app_read_log_tail",
      arguments: {
        taskId: "task-step-1",
        commandId: "cmd-multilog",
        projectDir: "/Users/dev/esp32-sensor",
        logPath: logB,
      },
    });
  });

  it("collapses and re-expands Task Details with Hide details / Show details without hiding Log Output", async () => {
    const host = createMockHostTransport({
      onToolCall: (name) => {
        if (name === "pio_app_snapshot") {
          return {
            content: [{ type: "text", text: "Snapshot ready" }],
            structuredContent: makeBaseSnapshot({
              commands: [
                {
                  id: "cmd-toggle-details",
                  commandDesc: "pio run -e esp32s3",
                  timestamp: 1700000005000,
                  status: "success",
                  mcpToolName: "pio_build",
                  source: "agent",
                  mcpRequest: { environment: "esp32s3" },
                  mcpResponse: { ok: true },
                  tasks: [
                    {
                      taskId: "task-toggle-details",
                      type: "build",
                      status: "success",
                      pid: 9912,
                      logPaths: [
                        "/Users/dev/esp32-sensor/.pio-mcp-workspace/logs/toggle.log",
                      ],
                    },
                  ],
                },
              ],
            }),
          };
        }
        if (name === "pio_app_read_log_tail") {
          return {
            content: [{ type: "text", text: "Tail" }],
            structuredContent: {
              logPath:
                "/Users/dev/esp32-sensor/.pio-mcp-workspace/logs/toggle.log",
              text: "Compiled main.cpp.o",
              bytesReturned: 19,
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

    const logsPanel = document.getElementById("cockpit-panel-logs")!;
    await waitFor(() => {
      expect(within(logsPanel).getByText("Compiled main.cpp.o")).toBeInTheDocument();
      expect(within(logsPanel).getByText("Parameters Sent")).toBeInTheDocument();
      expect(within(logsPanel).getByText("9912")).toBeInTheDocument();
    });

    const hideBtn = within(logsPanel).getByRole("button", {
      name: "Hide details",
    });
    expect(hideBtn).toHaveAttribute("aria-expanded", "true");
    fireEvent.click(hideBtn);

    const showBtn = within(logsPanel).getByRole("button", {
      name: "Show details",
    });
    expect(showBtn).toHaveAttribute("aria-expanded", "false");
    expect(within(logsPanel).queryByText("Parameters Sent")).toBeNull();
    expect(within(logsPanel).queryByText("9912")).toBeNull();
    // Log Output stays visible while details are collapsed.
    expect(
      within(logsPanel).getByRole("heading", { name: "Log Output" }),
    ).toBeInTheDocument();
    expect(within(logsPanel).getByText("Compiled main.cpp.o")).toBeInTheDocument();

    fireEvent.click(showBtn);
    expect(
      within(logsPanel).getByRole("button", { name: "Hide details" }),
    ).toHaveAttribute("aria-expanded", "true");
    expect(within(logsPanel).getByText("Parameters Sent")).toBeInTheDocument();
    expect(within(logsPanel).getByText("9912")).toBeInTheDocument();
  });

  it("supports Global All Workspaces mode (pills, multi-project Panel 2 resolution, drawer target workspace, and __all__ switch)", async () => {
    const espDir = "/Users/dev/esp32-sensor";
    const stmDir = "/Users/dev/stm32-blink";
    const espLog = `${espDir}/.pio-mcp-workspace/logs/build-esp.log`;
    const stmSavedLog = `${stmDir}/.pio-mcp-workspace/logs/build/stm-saved.log`;

    const allWorkspacesSnapshot = makeBaseSnapshot({
      workspaceScope: "all",
      activeProjectDir: null,
      workspaces: [espDir, stmDir],
      projectContext: undefined,
      prefs: {
        activeWorkspace: "__all__",
        autoTrack: true,
        sourceFilter: "all",
      },
      commands: [
        {
          id: "cmd-esp-1",
          commandDesc: "pio run -e esp32s3",
          timestamp: 1700000005000,
          status: "success",
          mcpToolName: "pio_build",
          source: "agent",
          projectDir: espDir,
          projectName: "esp32-sensor",
          tasks: [
            {
              taskId: "task-esp-1",
              type: "build",
              status: "success",
              exitCode: 0,
              logPaths: [espLog],
            },
          ],
        },
        {
          id: "cmd-stm-1",
          commandDesc: "pio test -e nucleo_f401re",
          timestamp: 1700000004000,
          status: "running",
          mcpToolName: "pio_test",
          source: "dashboard",
          projectDir: stmDir,
          tasks: [
            {
              taskId: "task-stm-1",
              type: "test",
              status: "running",
            },
          ],
        },
      ],
      savedLogs: [
        {
          path: stmSavedLog,
          name: "stm-saved.log",
          category: "build",
          sizeBytes: 512,
          mtimeMs: 1700000003000,
          projectDir: stmDir,
          projectName: "stm32-blink",
        },
      ],
    });

    let activeScope: "all" | "workspace" = "all";
    const host = createMockHostTransport({
      hostCapabilities: { serverTools: {} },
      onToolCall: (name, args) => {
        if (name === "pio_app_snapshot") {
          if (args.projectDir === espDir) {
            activeScope = "workspace";
            return {
              content: [{ type: "text", text: "Snapshot workspace" }],
              structuredContent: makeBaseSnapshot({
                workspaceScope: "workspace",
                activeProjectDir: espDir,
                workspaces: [espDir, stmDir],
              }),
            };
          }
          activeScope = "all";
          return {
            content: [{ type: "text", text: "Snapshot all" }],
            structuredContent: allWorkspacesSnapshot,
          };
        }
        if (name === "pio_app_save_prefs") {
          return {
            content: [{ type: "text", text: "Saved" }],
            structuredContent: {
              saved: true,
              updatedAt: "2026-11-28T11:00:00.000Z",
              prefs: {
                activeWorkspace:
                  (args.activeWorkspace as string | undefined) ?? "__all__",
                autoTrack: true,
                sourceFilter: "all",
              },
            },
          };
        }
        if (name === "pio_app_read_log_tail") {
          return {
            content: [{ type: "text", text: "Tail" }],
            structuredContent: {
              logPath: args.logPath ?? espLog,
              text:
                args.logPath === stmSavedLog
                  ? "STM_SAVED_LOG_LINE"
                  : "ESP_BUILD_LOG_LINE",
              bytesReturned: 18,
              truncated: false,
            },
          };
        }
        if (name === "pio_task_control" || name === "pio_build") {
          return {
            content: [{ type: "text", text: "OK" }],
            structuredContent: { success: true },
          };
        }
        return {
          content: [{ type: "text", text: "unchanged" }],
          structuredContent: { unchanged: true, revision: activeScope === "all" ? 3 : 4 },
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
      expect(screen.getByText("All Workspaces · 2 workspaces")).toBeInTheDocument();
    });

    expect(host.toolCalls).toContainEqual({
      name: "pio_app_snapshot",
      arguments: { surface: "global" },
    });

    const wsSelect = screen.getByLabelText("Active workspace") as HTMLSelectElement;
    expect(wsSelect.value).toBe("__all__");
    expect(screen.getByRole("button", { name: "Remove" })).toBeDisabled();

    // Workspace pills render on Task Stream cards (both projectName and formatWorkspaceLabel fallback).
    const pills = Array.from(container.querySelectorAll(".agy-workspace-pill")).map(
      (el) => el.textContent,
    );
    expect(pills).toContain("esp32-sensor");
    expect(pills.some((text) => text?.includes("stm32-blink"))).toBe(true);

    // Panel 2 resolves pio_app_read_log_tail projectDir from selected task's projectDir.
    await waitFor(() => {
      expect(host.toolCalls).toContainEqual({
        name: "pio_app_read_log_tail",
        arguments: {
          logPath: espLog,
          taskId: "task-esp-1",
          commandId: "cmd-esp-1",
          projectDir: espDir,
        },
      });
    });

    // Selecting a running task from stm32-blink resolves Cancel projectDir and drawer default workspace to stmDir.
    fireEvent.click(document.querySelector('button[data-task-id="task-stm-1"]')!);

    // New Task drawer is enabled in All Workspaces mode with Target workspace defaulting to selected task's projectDir.
    const newTaskBtn = screen.getByRole("button", { name: "New Task" });
    expect(newTaskBtn).toBeEnabled();
    fireEvent.click(newTaskBtn);
    const targetWsSelect = screen.getByLabelText("Target workspace") as HTMLSelectElement;
    expect(targetWsSelect.value).toBe(stmDir);
    fireEvent.change(targetWsSelect, { target: { value: espDir } });
    fireEvent.click(screen.getByRole("button", { name: "Run Build" }));
    await waitFor(() => {
      expect(host.toolCalls).toContainEqual({
        name: "pio_build",
        arguments: {
          projectDir: espDir,
        },
      });
    });

    // Cancel running task from stm32-blink -> passes projectDir: stmDir.
    fireEvent.click(document.querySelector('button[data-task-id="task-stm-1"]')!);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => {
      expect(host.toolCalls).toContainEqual({
        name: "pio_task_control",
        arguments: {
          action: "cancel_task",
          taskId: "task-stm-1",
          projectDir: stmDir,
        },
      });
    });

    // Saved logs dropdown resolves entry's projectDir to stmDir.
    const savedSelect = screen.getByLabelText("Saved workspace logs");
    fireEvent.change(savedSelect, { target: { value: stmSavedLog } });
    await waitFor(() => {
      expect(host.toolCalls).toContainEqual({
        name: "pio_app_read_log_tail",
        arguments: {
          logPath: stmSavedLog,
          projectDir: stmDir,
        },
      });
    });

    // Switch to single workspace, then back to All Workspaces ("__all__").
    fireEvent.change(wsSelect, { target: { value: espDir } });
    await waitFor(() => {
      expect(wsSelect.value).toBe(espDir);
    });
    fireEvent.change(wsSelect, { target: { value: "__all__" } });
    await waitFor(() => {
      expect(host.toolCalls).toContainEqual({
        name: "pio_app_save_prefs",
        arguments: { activeWorkspace: "__all__" },
      });
      expect(host.toolCalls).toContainEqual({
        name: "pio_app_snapshot",
        arguments: { projectDir: "__all__", surface: "global" },
      });
      expect(wsSelect.value).toBe("__all__");
    });
  });

  it("enforces Side Pane (aux_pane) isolation: hides Global controls, shows unbound notice, ignores lastWorkspaceDir, and smart-selects tasks", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let pollStage = 0;

    const boundCommands = [
      {
        id: "cmd-old",
        commandDesc: "pio check -e esp32s3",
        timestamp: 1700000001000,
        status: "success",
        mcpToolName: "pio_check",
        source: "agent",
        tasks: [{ taskId: "task-old", type: "check", status: "success", exitCode: 0 }],
      },
      {
        id: "cmd-older",
        commandDesc: "pio device list",
        timestamp: 1700000000500,
        status: "success",
        mcpToolName: "pio_devices",
        source: "agent",
        tasks: [{ taskId: "task-older", type: "device", status: "success", exitCode: 0 }],
      },
    ];

    const host = createMockHostTransport({
      onToolCall: (name, args) => {
        if (name === "pio_app_snapshot") {
          return {
            content: [{ type: "text", text: "Unbound snapshot" }],
            structuredContent: makeBaseSnapshot({
              workspaceScope: "unbound",
              activeProjectDir: null,
              workspaces: ["/Users/dev/esp32-sensor", "/Users/dev/stm32-blink"],
              commands: [],
              savedLogs: [],
              projectContext: undefined,
              revision: 1,
            }),
          };
        }
        if (name === "pio_app_poll_delta") {
          pollStage += 1;
          expect(args.surface).toBe("aux_pane");
          if (pollStage === 1) {
            // Unbound -> binds via delta.activeProjectDir, while ignoring cross-process lastWorkspaceDir.
            return {
              content: [{ type: "text", text: "Bound" }],
              structuredContent: {
                unchanged: false,
                revision: 2,
                workspaceScope: "workspace",
                activeProjectDir: "/Users/dev/esp32-sensor",
                lastWorkspaceDir: "/Users/dev/other-repo",
                dirty: { commands: true, workspaces: true },
                commands: boundCommands,
              },
            };
          }
          if (pollStage === 2) {
            // New top command arrives while previous top (task-old) was selected -> auto-selects cmd-new.
            return {
              content: [{ type: "text", text: "New top" }],
              structuredContent: {
                unchanged: false,
                revision: 3,
                workspaceScope: "workspace",
                activeProjectDir: "/Users/dev/esp32-sensor",
                lastWorkspaceDir: "/Users/dev/other-repo",
                dirty: { commands: true },
                commands: [
                  {
                    id: "cmd-new",
                    commandDesc: "pio run -e esp32s3",
                    timestamp: 1700000002000,
                    status: "success",
                    mcpToolName: "pio_build",
                    source: "agent",
                    tasks: [{ taskId: "task-new", type: "build", status: "success", exitCode: 0 }],
                  },
                  ...boundCommands,
                ],
              },
            };
          }
          if (pollStage === 3) {
            // Another command arrives while user selected older task (task-older) -> preserves task-older!
            return {
              content: [{ type: "text", text: "Preserve manual" }],
              structuredContent: {
                unchanged: false,
                revision: 4,
                workspaceScope: "workspace",
                activeProjectDir: "/Users/dev/esp32-sensor",
                dirty: { commands: true },
                commands: [
                  {
                    id: "cmd-newest",
                    commandDesc: "pio test -e esp32s3",
                    timestamp: 1700000003000,
                    status: "success",
                    mcpToolName: "pio_test",
                    source: "agent",
                    tasks: [{ taskId: "task-newest", type: "test", status: "success", exitCode: 0 }],
                  },
                  {
                    id: "cmd-new",
                    commandDesc: "pio run -e esp32s3",
                    timestamp: 1700000002000,
                    status: "success",
                    mcpToolName: "pio_build",
                    source: "agent",
                    tasks: [{ taskId: "task-new", type: "build", status: "success", exitCode: 0 }],
                  },
                  ...boundCommands,
                ],
              },
            };
          }
          return {
            content: [{ type: "text", text: "unchanged" }],
            structuredContent: { unchanged: true, revision: 4 },
          };
        }
        return { content: [], structuredContent: {} };
      },
    });

    render(
      <CockpitApp
        transport={host.transport}
        autoResize={false}
        pollActiveIntervalMs={250}
      />,
    );

    // Unbound state: hides Global controls and Auto-track, shows "No activity available", disables New Task.
    await waitFor(() => {
      expect(screen.getByText("No activity available")).toBeInTheDocument();
    });
    expect(screen.queryByLabelText("Active workspace")).toBeNull();
    expect(screen.queryByRole("button", { name: "+ Add Workspace" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Remove" })).toBeNull();
    expect(
      screen.queryByLabelText("Auto-track active workspace and task"),
    ).toBeNull();
    expect(screen.getByRole("button", { name: "New Task" })).toBeDisabled();

    // Poll 1: binds to /Users/dev/esp32-sensor and ignores lastWorkspaceDir (/Users/dev/other-repo).
    await act(async () => {
      await vi.advanceTimersByTimeAsync(270);
    });
    await waitFor(() => {
      expect(screen.getByText("/Users/dev/esp32-sensor")).toBeInTheDocument();
      expect(screen.queryByText("/Users/dev/other-repo")).toBeNull();
      expect(
        document.querySelector('button[data-task-id="task-old"]'),
      ).toHaveAttribute("aria-current", "true");
    });

    // Poll 2: previous top (task-old) was selected -> jumps to task-new.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(270);
    });
    await waitFor(() => {
      expect(
        document.querySelector('button[data-task-id="task-new"]'),
      ).toHaveAttribute("aria-current", "true");
    });

    // User manually selects older task (task-older); Poll 3 must preserve task-older.
    fireEvent.click(document.querySelector('button[data-task-id="task-older"]')!);
    expect(
      document.querySelector('button[data-task-id="task-older"]'),
    ).toHaveAttribute("aria-current", "true");

    await act(async () => {
      await vi.advanceTimersByTimeAsync(270);
    });
    await waitFor(() => {
      expect(
        document.querySelector('button[data-task-id="task-newest"]'),
      ).toBeInTheDocument();
      expect(
        document.querySelector('button[data-task-id="task-older"]'),
      ).toHaveAttribute("aria-current", "true");
    });

    // Zero pio_app_save_prefs calls with activeWorkspace or autoTrack.
    const prefCalls = host.toolCalls.filter((c) => c.name === "pio_app_save_prefs");
    expect(
      prefCalls.some(
        (c) => "activeWorkspace" in c.arguments || "autoTrack" in c.arguments,
      ),
    ).toBe(false);
  });

  it("refreshes inline Log Output and savedLogs when delta reports activeLogChanged: true", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const logPath = "/Users/dev/esp32-sensor/.pio-mcp-workspace/logs/live-build.log";
    const newSavedLog =
      "/Users/dev/esp32-sensor/.pio-mcp-workspace/logs/build/new-saved.log";
    let tailFetchCount = 0;
    let deltaSent = false;

    const host = createMockHostTransport({
      onToolCall: (name, args) => {
        if (name === "pio_app_snapshot") {
          return {
            content: [{ type: "text", text: "Snapshot" }],
            structuredContent: makeBaseSnapshot({
              commands: [
                {
                  id: "cmd-live",
                  commandDesc: "pio run -e esp32s3",
                  timestamp: 1700000005000,
                  status: "running",
                  mcpToolName: "pio_build",
                  source: "agent",
                  tasks: [
                    {
                      taskId: "task-live",
                      type: "build",
                      status: "running",
                      logPaths: [logPath],
                    },
                  ],
                },
              ],
              savedLogs: [],
            }),
          };
        }
        if (name === "pio_app_read_log_tail") {
          tailFetchCount += 1;
          return {
            content: [{ type: "text", text: "Tail" }],
            structuredContent: {
              logPath,
              text:
                tailFetchCount === 1
                  ? "INITIAL_BUILD_LINE"
                  : "INITIAL_BUILD_LINE\nCROSS_PROCESS_NEW_LINE",
              bytesReturned: tailFetchCount === 1 ? 18 : 42,
              truncated: false,
            },
          };
        }
        if (name === "pio_app_poll_delta") {
          if (!deltaSent) {
            expect(args.activeLogPath).toBe(logPath);
            deltaSent = true;
            return {
              content: [{ type: "text", text: "Active log changed" }],
              structuredContent: {
                unchanged: false,
                revision: 3,
                activeLogChanged: true,
                savedLogs: [
                  {
                    path: newSavedLog,
                    name: "new-saved.log",
                    category: "build",
                    sizeBytes: 256,
                    mtimeMs: 1700000006000,
                  },
                ],
              },
            };
          }
          return {
            content: [{ type: "text", text: "unchanged" }],
            structuredContent: { unchanged: true, revision: 3 },
          };
        }
        return { content: [], structuredContent: {} };
      },
    });

    render(
      <CockpitApp
        transport={host.transport}
        autoResize={false}
        pollActiveIntervalMs={50}
      />,
    );

    await waitFor(() => {
      const logsPanel = document.getElementById("cockpit-panel-logs");
      expect(logsPanel?.textContent).toContain("INITIAL_BUILD_LINE");
    });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(70);
    });

    await waitFor(() => {
      const logsPanel = document.getElementById("cockpit-panel-logs");
      expect(logsPanel?.textContent).toContain("CROSS_PROCESS_NEW_LINE");
      const savedSelect = screen.getByLabelText("Saved workspace logs");
      expect(within(savedSelect).getByText("[build] new-saved.log (256 B)")).toBeInTheDocument();
    });
    expect(tailFetchCount).toBe(2);
  });

  it("renders Default post-flash boot capture in Global Config (including All Workspaces), supports custom values, and persists via pio_app_save_prefs", async () => {
    let savedBootCapture: number | undefined;
    const espDir = "/Users/dev/esp32-sensor";

    const host = createMockHostTransport({
      hostCapabilities: { serverTools: {} },
      onToolCall: (name, args) => {
        if (name === "pio_app_snapshot") {
          return {
            content: [{ type: "text", text: "Snapshot" }],
            structuredContent: makeBaseSnapshot({
              workspaceScope: "all",
              activeProjectDir: null,
              workspaces: [espDir],
              projectContext: undefined,
              prefs: {
                activeWorkspace: "__all__",
                autoTrack: true,
                sourceFilter: "all",
                ...(savedBootCapture !== undefined
                  ? { defaultBootCaptureSeconds: savedBootCapture }
                  : {}),
              },
            }),
          };
        }
        if (name === "pio_app_save_prefs") {
          expect(args).not.toHaveProperty("activeWorkspace");
          expect(args).not.toHaveProperty("autoTrack");
          savedBootCapture = args.defaultBootCaptureSeconds as number;
          return {
            content: [{ type: "text", text: "Saved" }],
            structuredContent: {
              saved: true,
              updatedAt: "2026-11-28T12:00:00.000Z",
              prefs: {
                activeWorkspace: "__all__",
                autoTrack: true,
                sourceFilter: "all",
                defaultBootCaptureSeconds: savedBootCapture,
              },
            },
          };
        }
        return {
          content: [{ type: "text", text: "unchanged" }],
          structuredContent: { unchanged: true, revision: 2 },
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
      expect(screen.getByText("All Workspaces · 1 workspace")).toBeInTheDocument();
    });

    expect(container.querySelector("[data-surface]")).toHaveAttribute(
      "data-surface",
      "global",
    );

    const configPanel = document.getElementById("cockpit-panel-config")!;
    expect(within(configPanel).getByText("Workbench Defaults")).toBeInTheDocument();

    const bootSelect = within(configPanel).getByLabelText(
      "Default post-flash boot capture",
    ) as HTMLSelectElement;
    expect(bootSelect.value).toBe("5");

    // Change to 0 -> updates immediately and persists without overwriting activeWorkspace or autoTrack.
    fireEvent.change(bootSelect, { target: { value: "0" } });
    expect(bootSelect.value).toBe("0");
    await waitFor(() => {
      expect(host.toolCalls).toContainEqual({
        name: "pio_app_save_prefs",
        arguments: { defaultBootCaptureSeconds: 0 },
      });
    });

    // Change to 10 -> updates immediately and persists via pio_app_save_prefs.
    fireEvent.change(bootSelect, { target: { value: "10" } });
    expect(bootSelect.value).toBe("10");
    await waitFor(() => {
      expect(host.toolCalls).toContainEqual({
        name: "pio_app_save_prefs",
        arguments: { defaultBootCaptureSeconds: 10 },
      });
    });

    // parseCockpitPrefs validates 0..60 and rejects out-of-range / non-finite values.
    expect(parseCockpitPrefs({ defaultBootCaptureSeconds: 7 })).toEqual({
      defaultBootCaptureSeconds: 7,
    });
    expect(parseCockpitPrefs({ defaultBootCaptureSeconds: -1 })).toEqual({});
    expect(parseCockpitPrefs({ defaultBootCaptureSeconds: 61 })).toEqual({});
    expect(parseCockpitPrefs({ defaultBootCaptureSeconds: Number.NaN })).toEqual({});
  });

  it("renders dynamic custom option when prefs.defaultBootCaptureSeconds is outside preset list and hides Workbench Defaults on Side Pane", async () => {
    // 1. Global Cockpit with custom value (e.g. 7s) renders custom option.
    const globalHost = createMockHostTransport({
      hostCapabilities: { serverTools: {} },
      onToolCall: (name) => {
        if (name === "pio_app_snapshot") {
          return {
            content: [{ type: "text", text: "Snapshot" }],
            structuredContent: makeBaseSnapshot({
              prefs: {
                activeWorkspace: "/Users/dev/esp32-sensor",
                autoTrack: true,
                defaultBootCaptureSeconds: 7,
              },
            }),
          };
        }
        return { content: [], structuredContent: { unchanged: true, revision: 2 } };
      },
    });

    render(
      <CockpitApp
        transport={globalHost.transport}
        autoResize={false}
        pollActiveIntervalMs={60_000}
      />,
    );

    await waitFor(() => {
      const select = screen.getByLabelText(
        "Default post-flash boot capture",
      ) as HTMLSelectElement;
      expect(select.value).toBe("7");
      expect(within(select).getByText("7s (Custom)")).toBeInTheDocument();
    });

    cleanup();

    // 2. Side Pane (aux_pane) hides Workbench Defaults and Default post-flash boot capture.
    const sidePaneHost = createMockHostTransport({
      hostCapabilities: {
        serverTools: {},
        message: { text: {} },
        updateModelContext: {},
      },
      onToolCall: (name) => {
        if (name === "pio_app_snapshot") {
          return {
            content: [{ type: "text", text: "Snapshot" }],
            structuredContent: makeBaseSnapshot({
              prefs: {
                defaultBootCaptureSeconds: 10,
              },
            }),
          };
        }
        return { content: [], structuredContent: { unchanged: true, revision: 2 } };
      },
    });

    const { container } = render(
      <CockpitApp
        transport={sidePaneHost.transport}
        autoResize={false}
        pollActiveIntervalMs={60_000}
      />,
    );

    await waitFor(() => {
      expect(container.querySelector("[data-surface]")).toHaveAttribute(
        "data-surface",
        "aux_pane",
      );
    });

    const configPanel = document.getElementById("cockpit-panel-config")!;
    expect(within(configPanel).queryByText("Workbench Defaults")).toBeNull();
    expect(
      within(configPanel).queryByLabelText("Default post-flash boot capture"),
    ).toBeNull();
  });

  it("renders agy-badge--warning for reconnecting serial sessions in Hardware Rack and keeps Stop Serial enabled", async () => {
    const spoolPath =
      "/Users/dev/esp32-sensor/.pio-mcp-workspace/logs/serial/ser-soak-1.log";
    let sessions: Array<Record<string, unknown>> = [
      {
        sessionId: "ser-soak-1",
        projectDir: "/Users/dev/esp32-sensor",
        path: "/dev/cu.usbmodem1101",
        baudRate: 115200,
        startedAt: "2026-12-07T14:00:00.000Z",
        state: "reconnecting",
        autoReconnect: true,
        reconnectCount: 2,
        lastDisconnectedAt: "2026-12-07T14:05:00.000Z",
        spoolLogPath: spoolPath,
      },
    ];

    expect(parseSerialStatusSessions({ sessions })).toEqual([
      expect.objectContaining({
        sessionId: "ser-soak-1",
        state: "reconnecting",
        autoReconnect: true,
        reconnectCount: 2,
        lastDisconnectedAt: "2026-12-07T14:05:00.000Z",
      }),
    ]);

    const host = createMockHostTransport({
      onToolCall: (name, args) => {
        if (name === "pio_app_snapshot") {
          return {
            content: [{ type: "text", text: "Snapshot ready" }],
            structuredContent: makeBaseSnapshot({
              spoolers: {
                "/dev/cu.usbmodem1101": {
                  baudRate: 115200,
                  environment: "esp32s3",
                  spoolLogPath: spoolPath,
                },
              },
            }),
          };
        }
        if (name === "pio_app_serial_poll" && args.action === "status") {
          return {
            content: [{ type: "text", text: "Status ok" }],
            structuredContent: {
              widget: "serial",
              action: "status",
              sessions,
            },
          };
        }
        if (name === "pio_serial_monitor" && args.action === "stop") {
          sessions = sessions.map((s) =>
            s.sessionId === args.sessionId ? { ...s, state: "stopped" } : s,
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

    const devicesPanel = document.getElementById("cockpit-panel-devices")!;
    await waitFor(() => {
      const stateBadge = within(devicesPanel).getByText("reconnecting");
      expect(stateBadge).toHaveClass("agy-badge--warning");
    });

    // Matched spooler recognizes reconnecting session so only one Stop Serial button renders.
    const stopButtons = within(devicesPanel).getAllByRole("button", {
      name: "Stop Serial",
    });
    expect(stopButtons).toHaveLength(1);
    expect(stopButtons[0]).toBeEnabled();

    fireEvent.click(stopButtons[0]);

    await waitFor(() => {
      expect(host.toolCalls).toContainEqual({
        name: "pio_serial_monitor",
        arguments: {
          action: "stop",
          sessionId: "ser-soak-1",
        },
      });
      expect(within(devicesPanel).getByText("stopped")).toBeInTheDocument();
      expect(
        within(devicesPanel).queryByRole("button", { name: "Stop Serial" }),
      ).not.toBeInTheDocument();
    });
  });
});
