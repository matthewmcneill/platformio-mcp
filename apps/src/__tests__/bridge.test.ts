/**
 * Unit Tests for Antigravity Host Bridge & Theme Context Hook
 * Validates RpcQueue concurrency/priority bounds, createDeltaPoller backoff,
 * single-flight coalescing, visibility pause/resume, openWorkspaceFile URI
 * validation and fallback, capability-gated context/message helpers, and
 * useAgyHostContext lifecycle & theme variable synchronization.
 *
 * Provides:
 * - Vitest jsdom unit test suite for `apps/src/shared/bridge.ts` and `apps/src/shared/theme.ts`.
 */

import "@testing-library/jest-dom/vitest";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import type { JSONRPCMessage } from "@modelcontextprotocol/sdk/types.js";
import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ACTIVE_POLL_INTERVAL_MS,
  IDLE_BACKOFF_THRESHOLD,
  IDLE_POLL_INTERVAL_MS,
  MAX_BACKGROUND_IN_FLIGHT,
  MAX_IN_FLIGHT,
  RpcQueue,
  attachModelContext,
  canSendMessage,
  canUpdateModelContext,
  createDeltaPoller,
  openWorkspaceFile,
  pathToFileUri,
  sendChatMessage,
  type AppAuxPaneRequester,
  type AppMessageBridge,
  type AppModelContextBridge,
  type AppToolCaller,
  type VisibilityDocumentRef,
} from "../shared/bridge";
import { useAgyHostContext } from "../shared/theme";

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

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  document.documentElement.removeAttribute("data-theme");
  document.documentElement.style.cssText = "";
});

describe("RpcQueue", () => {
  it("enforces max 4 total in-flight and max 2 background in-flight with interactive priority", async () => {
    expect(MAX_IN_FLIGHT).toBe(4);
    expect(MAX_BACKGROUND_IN_FLIGHT).toBe(2);

    const queue = new RpcQueue();
    const bgGates = Array.from({ length: 4 }, () => createDeferred<string>());
    const intGates = Array.from({ length: 4 }, () => createDeferred<string>());
    const started: string[] = [];

    // Enqueue 4 background tasks: only 2 may run concurrently, keeping 2 interactive slots free.
    const bgPromises = bgGates.map((gate, idx) =>
      queue.enqueueBackground(() => {
        started.push(`bg-${idx}`);
        return gate.promise;
      }),
    );

    expect(started).toEqual(["bg-0", "bg-1"]);
    expect(queue.getStats()).toEqual({
      inFlight: 2,
      backgroundInFlight: 2,
      queuedInteractive: 0,
      queuedBackground: 2,
    });

    // Enqueue 4 interactive tasks: 2 start immediately, 2 queue ahead of bg-2 and bg-3.
    const intPromises = intGates.map((gate, idx) =>
      queue.enqueueInteractive(() => {
        started.push(`int-${idx}`);
        return gate.promise;
      }),
    );

    expect(started).toEqual(["bg-0", "bg-1", "int-0", "int-1"]);
    expect(queue.getStats()).toEqual({
      inFlight: 4,
      backgroundInFlight: 2,
      queuedInteractive: 2,
      queuedBackground: 2,
    });

    // Completing int-0 frees an interactive slot; int-2 runs BEFORE queued bg-2.
    intGates[0].resolve("ok-0");
    await expect(intPromises[0]).resolves.toBe("ok-0");
    expect(started).toEqual(["bg-0", "bg-1", "int-0", "int-1", "int-2"]);

    // Completing bg-0 frees a slot; int-3 runs before bg-2 because interactive queue drains first.
    bgGates[0].resolve("bg-ok-0");
    await expect(bgPromises[0]).resolves.toBe("bg-ok-0");
    expect(started).toEqual([
      "bg-0",
      "bg-1",
      "int-0",
      "int-1",
      "int-2",
      "int-3",
    ]);

    // Finish remaining tasks cleanly.
    bgGates[1].resolve("bg-ok-1");
    intGates[1].resolve("ok-1");
    intGates[2].resolve("ok-2");
    intGates[3].resolve("ok-3");
    bgGates[2].resolve("bg-ok-2");
    bgGates[3].resolve("bg-ok-3");

    await expect(Promise.all([...bgPromises, ...intPromises])).resolves.toEqual([
      "bg-ok-0",
      "bg-ok-1",
      "bg-ok-2",
      "bg-ok-3",
      "ok-0",
      "ok-1",
      "ok-2",
      "ok-3",
    ]);
    expect(queue.getStats()).toEqual({
      inFlight: 0,
      backgroundInFlight: 0,
      queuedInteractive: 0,
      queuedBackground: 0,
    });
  });

  it("wraps app.callServerTool and releases slot even on rejection", async () => {
    const queue = new RpcQueue();
    const mockApp: AppToolCaller = {
      callServerTool: vi
        .fn()
        .mockResolvedValueOnce({ content: [{ type: "text", text: "ok" }] })
        .mockRejectedValueOnce(new Error("boom")),
    };

    const okResult = await queue.callServerTool(mockApp, {
      name: "pio_app_snapshot",
      arguments: {},
    });
    expect(okResult.content[0]).toEqual({ type: "text", text: "ok" });

    await expect(
      queue.callServerTool(
        mockApp,
        { name: "pio_app_snapshot", arguments: {} },
        "background",
      ),
    ).rejects.toThrow("boom");

    expect(queue.getStats().inFlight).toBe(0);
    expect(queue.getStats().backgroundInFlight).toBe(0);
  });
});

describe("createDeltaPoller", () => {
  it("polls at 500ms, backs off to 4000ms after idle threshold, and resets on delta or notifyActivity", async () => {
    vi.useFakeTimers();
    const queue = new RpcQueue();
    const doc = new MockVisibilityDocument();
    const deltas: Array<{ unchanged: boolean; revision: number }> = [];

    let callIndex = 0;
    const callServerTool = vi.fn(async () => {
      callIndex += 1;
      // Polls 1..6 return unchanged: true -> triggers idle backoff (4000ms).
      // Poll 7 returns unchanged: false -> resets to active (500ms).
      if (callIndex === 7) {
        return {
          content: [{ type: "text" as const, text: "changed" }],
          structuredContent: { unchanged: false, revision: 2 },
        };
      }
      return {
        content: [{ type: "text" as const, text: "idle" }],
        structuredContent: { unchanged: true, revision: callIndex >= 7 ? 2 : 1 },
      };
    });

    const poller = createDeltaPoller({
      app: { callServerTool },
      queue,
      documentRef: doc,
      getParams: () => ({ sinceRevision: 1 }),
      onDelta: (delta) => {
        deltas.push({ unchanged: delta.unchanged, revision: delta.revision });
      },
    });

    poller.start();
    expect(poller.getState().intervalMs).toBe(ACTIVE_POLL_INTERVAL_MS);

    for (let i = 0; i < IDLE_BACKOFF_THRESHOLD; i += 1) {
      await vi.advanceTimersByTimeAsync(ACTIVE_POLL_INTERVAL_MS);
    }

    expect(callServerTool).toHaveBeenCalledTimes(6);
    expect(poller.getState().intervalMs).toBe(IDLE_POLL_INTERVAL_MS);

    // At 500ms after backoff, no 7th poll has run yet.
    await vi.advanceTimersByTimeAsync(ACTIVE_POLL_INTERVAL_MS);
    expect(callServerTool).toHaveBeenCalledTimes(6);

    // Completing the remaining 3500ms triggers poll #7, which returns unchanged: false.
    await vi.advanceTimersByTimeAsync(
      IDLE_POLL_INTERVAL_MS - ACTIVE_POLL_INTERVAL_MS,
    );
    expect(callServerTool).toHaveBeenCalledTimes(7);
    expect(poller.getState().intervalMs).toBe(ACTIVE_POLL_INTERVAL_MS);

    // Drive back into idle backoff, then verify notifyActivity() restores 500ms immediately.
    for (let i = 0; i < IDLE_BACKOFF_THRESHOLD; i += 1) {
      await vi.advanceTimersByTimeAsync(ACTIVE_POLL_INTERVAL_MS);
    }
    expect(poller.getState().intervalMs).toBe(IDLE_POLL_INTERVAL_MS);

    poller.notifyActivity();
    expect(poller.getState().intervalMs).toBe(ACTIVE_POLL_INTERVAL_MS);
    await vi.advanceTimersByTimeAsync(ACTIVE_POLL_INTERVAL_MS);
    expect(callServerTool).toHaveBeenCalledTimes(14);

    poller.stop();
    expect(doc.listenerCount()).toBe(0);
    expect(deltas.some((d) => !d.unchanged && d.revision === 2)).toBe(true);
  });

  it("maintains single-flight suppression and pauses when hidden with catch-up on visible", async () => {
    vi.useFakeTimers();
    const queue = new RpcQueue();
    const doc = new MockVisibilityDocument();
    let gate = createDeferred<{
      content: Array<{ type: "text"; text: string }>;
      structuredContent: { unchanged: boolean; revision: number };
    }>();

    const callServerTool = vi.fn(() => gate.promise);
    const onDelta = vi.fn();

    const poller = createDeltaPoller({
      app: { callServerTool },
      queue,
      documentRef: doc,
      getParams: () => ({ sinceRevision: 0 }),
      onDelta,
    });

    poller.start();

    // Advance 500ms to start poll #1 (remains in flight).
    await vi.advanceTimersByTimeAsync(ACTIVE_POLL_INTERVAL_MS);
    expect(callServerTool).toHaveBeenCalledTimes(1);

    // Overlapping triggerNow() calls while in-flight coalesce to one catch-up poll.
    const t1 = poller.triggerNow();
    const t2 = poller.triggerNow();
    expect(callServerTool).toHaveBeenCalledTimes(1);

    // Resolve first in-flight poll -> triggers exactly one coalesced catch-up poll.
    const firstGate = gate;
    gate = createDeferred();
    firstGate.resolve({
      content: [{ type: "text", text: "idle" }],
      structuredContent: { unchanged: true, revision: 0 },
    });
    await Promise.resolve();
    await Promise.resolve();
    expect(callServerTool).toHaveBeenCalledTimes(2);

    // Resolve the coalesced catch-up poll so t1 & t2 settle.
    gate.resolve({
      content: [{ type: "text", text: "idle" }],
      structuredContent: { unchanged: true, revision: 0 },
    });
    await Promise.all([t1, t2]);

    // Hide document -> zero polls over 20s.
    doc.setVisibility("hidden");
    await vi.advanceTimersByTimeAsync(20_000);
    expect(callServerTool).toHaveBeenCalledTimes(2);

    // Reveal document -> immediate catch-up poll fires without waiting 500ms.
    gate = createDeferred();
    doc.setVisibility("visible");
    await Promise.resolve();
    expect(callServerTool).toHaveBeenCalledTimes(3);

    gate.resolve({
      content: [{ type: "text", text: "updated" }],
      structuredContent: { unchanged: false, revision: 5 },
    });
    await Promise.resolve();
    await Promise.resolve();
    expect(onDelta).toHaveBeenLastCalledWith(
      expect.objectContaining({ unchanged: false, revision: 5 }),
      expect.anything(),
    );

    poller.stop();
  });
});

describe("openWorkspaceFile & pathToFileUri", () => {
  it("normalizes POSIX and Windows absolute paths and rejects relative/empty paths", () => {
    expect(pathToFileUri("/Users/dev/my project/main#1.cpp")).toBe(
      "file:///Users/dev/my%20project/main%231.cpp",
    );
    expect(pathToFileUri("C:\\Users\\dev\\src\\main.c")).toBe(
      "file:///C:/Users/dev/src/main.c",
    );
    expect(pathToFileUri("\\\\server\\share\\file.h")).toBe(
      "file://server/share/file.h",
    );
    expect(pathToFileUri("")).toBeNull();
    expect(pathToFileUri("   ")).toBeNull();
    expect(pathToFileUri("src/main.cpp")).toBeNull();
    expect(pathToFileUri("./src/main.cpp")).toBeNull();
    expect(pathToFileUri("/tmp/bad\0path")).toBeNull();
  });

  it("calls toggle-aux-pane and returns false gracefully on isError, -32601, or relative path", async () => {
    const requestMock = vi
      .fn()
      .mockResolvedValueOnce({})
      .mockResolvedValueOnce({ isError: true })
      .mockRejectedValueOnce(new Error("Method not found (-32601)"));
    const app: AppAuxPaneRequester = {
      request: requestMock as unknown as AppAuxPaneRequester["request"],
    };

    await expect(
      openWorkspaceFile(app, "/Users/dev/esp32/src/main.cpp"),
    ).resolves.toBe(true);
    expect(requestMock).toHaveBeenCalledWith(
      {
        method: "com.google.antigravity/toggle-aux-pane",
        params: {
          tabType: "fileView",
          uri: "file:///Users/dev/esp32/src/main.cpp",
        },
      },
      expect.anything(),
    );

    await expect(
      openWorkspaceFile(app, "/Users/dev/esp32/src/main.cpp"),
    ).resolves.toBe(false);
    await expect(
      openWorkspaceFile(app, "/Users/dev/esp32/src/main.cpp"),
    ).resolves.toBe(false);

    // Invalid / relative path never invokes app.request.
    await expect(openWorkspaceFile(app, "src/main.cpp")).resolves.toBe(false);
    expect(requestMock).toHaveBeenCalledTimes(3);
  });
});

describe("Capability gates (attachModelContext & sendChatMessage)", () => {
  it("gates updateModelContext on host capabilities", async () => {
    const updateModelContext = vi.fn().mockResolvedValue({});
    const withoutCap: AppModelContextBridge = {
      getHostCapabilities: () => ({ serverTools: {} }),
      updateModelContext,
    };
    const withCap: AppModelContextBridge = {
      getHostCapabilities: () => ({ updateModelContext: { text: {} } }),
      updateModelContext,
    };

    expect(canUpdateModelContext(withoutCap)).toBe(false);
    await expect(
      attachModelContext(withoutCap, {
        content: [{ type: "text", text: "frame #0" }],
      }),
    ).resolves.toBe(false);
    expect(updateModelContext).not.toHaveBeenCalled();

    expect(canUpdateModelContext(withCap)).toBe(true);
    await expect(
      attachModelContext(withCap, {
        content: [{ type: "text", text: "frame #0" }],
      }),
    ).resolves.toBe(true);
    expect(updateModelContext).toHaveBeenCalledWith({
      content: [{ type: "text", text: "frame #0" }],
    });
  });

  it("gates sendMessage and attaches Antigravity target:new metadata when requested", async () => {
    const sendMessage = vi
      .fn()
      .mockResolvedValueOnce({})
      .mockResolvedValueOnce({
        _meta: {
          "com.google.antigravity/message": {
            conversationId: "conv-bg-42",
          },
        },
      })
      .mockResolvedValueOnce({ isError: true });

    const withoutCap: AppMessageBridge = {
      getHostCapabilities: () => ({}),
      sendMessage,
    };
    const withCap: AppMessageBridge = {
      getHostCapabilities: () => ({ message: { text: {} } }),
      sendMessage,
    };

    expect(canSendMessage(withoutCap)).toBe(false);
    await expect(sendChatMessage(withoutCap, "hello")).resolves.toEqual({
      sent: false,
    });
    expect(sendMessage).not.toHaveBeenCalled();

    expect(canSendMessage(withCap)).toBe(true);
    await expect(sendChatMessage(withCap, "   ")).resolves.toEqual({
      sent: false,
    });

    await expect(sendChatMessage(withCap, "Check main.cpp")).resolves.toEqual({
      sent: true,
    });
    expect(sendMessage).toHaveBeenNthCalledWith(1, {
      role: "user",
      content: [{ type: "text", text: "Check main.cpp" }],
    });

    await expect(
      sendChatMessage(withCap, "Investigate crash", "new"),
    ).resolves.toEqual({
      sent: true,
      conversationId: "conv-bg-42",
    });
    expect(sendMessage).toHaveBeenNthCalledWith(2, {
      role: "user",
      content: [{ type: "text", text: "Investigate crash" }],
      _meta: {
        "com.google.antigravity/message": { target: "new" },
      },
    });

    await expect(sendChatMessage(withCap, "Rejected")).resolves.toEqual({
      sent: false,
    });
  });
});

describe("useAgyHostContext", () => {
  it("registers lifecycle handlers before connect, applies theme variables, and computes isGlobalSurface", async () => {
    const sentMessages: JSONRPCMessage[] = [];
    const transport: Transport = {
      async start() {},
      async close() {},
      async send(message: JSONRPCMessage) {
        sentMessages.push(message);
        if (
          "id" in message &&
          "method" in message &&
          message.method === "ui/initialize"
        ) {
          queueMicrotask(() => {
            transport.onmessage?.({
              jsonrpc: "2.0",
              id: message.id,
              result: {
                protocolVersion: "2026-01-26",
                hostInfo: { name: "antigravity-test", version: "1.0.0" },
                hostCapabilities: {
                  serverTools: {},
                },
                hostContext: {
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
        }
      },
    };

    const { result } = renderHook(() =>
      useAgyHostContext({
        appInfo: { name: "test-cockpit", version: "0.1.0" },
        autoResize: false,
        transport,
      }),
    );

    await waitFor(() => {
      expect(result.current.isConnected).toBe(true);
    });

    expect(result.current.error).toBeNull();
    expect(result.current.isGlobalSurface).toBe(true);
    expect(document.documentElement.getAttribute("data-theme")).toBe("dark");
    expect(
      document.documentElement.style.getPropertyValue(
        "--color-background-primary",
      ),
    ).toBe("#0d1117");

    act(() => {
      transport.onmessage?.({
        jsonrpc: "2.0",
        method: "ui/notifications/tool-input",
        params: { arguments: { projectDir: "/tmp/proj" } },
      } as JSONRPCMessage);
      transport.onmessage?.({
        jsonrpc: "2.0",
        method: "ui/notifications/tool-result",
        params: {
          content: [{ type: "text", text: "ok" }],
          structuredContent: { widget: "cockpit" },
        },
      } as JSONRPCMessage);
      transport.onmessage?.({
        jsonrpc: "2.0",
        method: "ui/notifications/host-context-changed",
        params: {
          theme: "light",
          styles: {
            variables: {
              "--color-background-primary": "#ffffff",
            },
          },
        },
      } as JSONRPCMessage);
    });

    await waitFor(() => {
      expect(result.current.toolInput?.arguments).toEqual({
        projectDir: "/tmp/proj",
      });
      expect(result.current.toolResult?.structuredContent).toEqual({
        widget: "cockpit",
      });
      expect(document.documentElement.getAttribute("data-theme")).toBe("light");
      expect(
        document.documentElement.style.getPropertyValue(
          "--color-background-primary",
        ),
      ).toBe("#ffffff");
    });
    expect(
      sentMessages.some(
        (msg) => "method" in msg && msg.method === "ui/notifications/initialized",
      ),
    ).toBe(true);

    act(() => {
      transport.onmessage?.({
        jsonrpc: "2.0",
        method: "ui/notifications/tool-cancelled",
        params: { reason: "Aborted by user" },
      } as JSONRPCMessage);
    });

    await waitFor(() => {
      expect(result.current.toolCancelledReason).toBe("Aborted by user");
    });
  });

  it("sets isGlobalSurface to false when message or updateModelContext capability is present", async () => {
    const transport: Transport = {
      async start() {},
      async close() {},
      async send(message: JSONRPCMessage) {
        if (
          "id" in message &&
          "method" in message &&
          message.method === "ui/initialize"
        ) {
          queueMicrotask(() => {
            transport.onmessage?.({
              jsonrpc: "2.0",
              id: message.id,
              result: {
                protocolVersion: "2026-01-26",
                hostInfo: { name: "antigravity-test", version: "1.0.0" },
                hostCapabilities: {
                  serverTools: {},
                  message: { text: {} },
                },
                hostContext: { theme: "light" },
              },
            } as JSONRPCMessage);
          });
        }
      },
    };

    const { result } = renderHook(() =>
      useAgyHostContext({
        appInfo: { name: "test-pane", version: "0.1.0" },
        autoResize: false,
        transport,
      }),
    );

    await waitFor(() => {
      expect(result.current.isConnected).toBe(true);
    });
    expect(result.current.isGlobalSurface).toBe(false);
  });
});
