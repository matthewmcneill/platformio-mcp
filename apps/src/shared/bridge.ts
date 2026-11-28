/**
 * Antigravity MCP Apps Host Bridge & Concurrency Runtime
 * Provides bounded JSON-RPC tool queueing, visibility-aware single-flight delta polling,
 * side-pane workspace file navigation (`com.google.antigravity/toggle-aux-pane`), and
 * capability-gated model context / chat message helpers.
 *
 * Provides:
 * - MAX_IN_FLIGHT: Maximum concurrent server tool RPC calls per app (4).
 * - MAX_BACKGROUND_IN_FLIGHT: Maximum concurrent background poll RPC calls (2).
 * - ACTIVE_POLL_INTERVAL_MS: Active delta polling cadence in milliseconds (500).
 * - IDLE_POLL_INTERVAL_MS: Backed-off idle delta polling cadence in milliseconds (4000).
 * - IDLE_BACKOFF_THRESHOLD: Consecutive unchanged responses before idle backoff triggers (6).
 * - RpcQueue: Priority-aware bounded RPC scheduler preserving interactive headroom.
 * - createDeltaPoller: Single-flight, visibility-paused wrapper around `pio_app_poll_delta`.
 * - pathToFileUri: Converts an absolute POSIX or Windows path into a `file://` URI.
 * - openWorkspaceFile: Requests Antigravity `fileView` aux pane navigation with safe fallback.
 * - canUpdateModelContext: Checks whether the host supports `updateModelContext`.
 * - attachModelContext: Capability-gated `app.updateModelContext()` wrapper.
 * - canSendMessage: Checks whether the host supports `message`.
 * - sendChatMessage: Capability-gated `app.sendMessage()` wrapper supporting `target: "new"`.
 */

import type {
  App,
  McpUiUpdateModelContextRequest,
} from "@modelcontextprotocol/ext-apps";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";

/** Maximum total concurrent `callServerTool` requests permitted per app. */
export const MAX_IN_FLIGHT = 4;

/** Maximum concurrent background requests so interactive clicks keep >= 2 slots. */
export const MAX_BACKGROUND_IN_FLIGHT = 2;

/** Active delta poll cadence in milliseconds. */
export const ACTIVE_POLL_INTERVAL_MS = 500;

/** Idle backoff delta poll cadence in milliseconds. */
export const IDLE_POLL_INTERVAL_MS = 4_000;

/** Consecutive unchanged polls required before entering idle backoff. */
export const IDLE_BACKOFF_THRESHOLD = 6;

const ToggleAuxPaneResultSchema = z
  .object({
    isError: z.boolean().optional(),
  })
  .passthrough();

/**
 * Scheduling priority for queued MCP server tool calls.
 */
export type RpcPriority = "interactive" | "background";

/**
 * Configuration options for constructing an {@link RpcQueue}.
 */
export interface RpcQueueOptions {
  maxInFlight?: number; // Maximum total concurrent tasks (default 4)
  maxBackground?: number; // Maximum concurrent background tasks (default 2)
}

/**
 * Live queue depth and concurrency counters exposed by {@link RpcQueue.getStats}.
 */
export interface RpcQueueStats {
  inFlight: number; // Total tasks currently executing
  backgroundInFlight: number; // Background-priority tasks currently executing
  queuedInteractive: number; // Waiting interactive tasks
  queuedBackground: number; // Waiting background tasks
}

/**
 * Minimal App surface required to invoke server tools through {@link RpcQueue}.
 */
export interface AppToolCaller {
  callServerTool: App["callServerTool"]; // MCP Apps SDK tool invocation method
}

/**
 * Minimal App surface required to open files in the Antigravity aux pane.
 */
export interface AppAuxPaneRequester {
  request: App["request"]; // Generic JSON-RPC request method on App
}

/**
 * Minimal App surface required to attach model context updates.
 */
export interface AppModelContextBridge {
  getHostCapabilities: App["getHostCapabilities"]; // Discovered host capabilities accessor
  updateModelContext: App["updateModelContext"]; // Model context update method
}

/**
 * Minimal App surface required to send conversation messages.
 */
export interface AppMessageBridge {
  getHostCapabilities: App["getHostCapabilities"]; // Discovered host capabilities accessor
  sendMessage: App["sendMessage"]; // Chat message submission method
}

/**
 * Parameters passed to `pio_app_poll_delta` on each polling cycle.
 */
export interface DeltaPollParams {
  projectDir?: string; // Optional active project directory
  surface?: "global" | "aux_pane"; // Host surface requesting the delta poll
  sinceRevision: number; // Last observed monotonic tracker revision
  activeTaskId?: string; // Active task or command ID for incremental build logs
  logCursor?: number; // Next build log line cursor
  serialCursors?: Record<string, number>; // Next line cursors keyed by serial port
  activeLogPath?: string; // Primary disk log path of the selected task for live change detection
}

/**
 * Dirty domain flags returned by `pio_app_poll_delta` when state changed.
 */
export interface DeltaPollDirtyFlags {
  commands?: boolean; // Command history updated
  hardware?: boolean; // Serial device list changed
  spoolers?: boolean; // Active serial spooler map changed
  locks?: boolean; // Hardware lock state changed
  workspaces?: boolean; // Registered workspace list changed
  logs?: boolean; // Buffered task/serial logs received new lines
  activity?: boolean; // Agent activity feed updated
}

/**
 * Structured payload returned by `pio_app_poll_delta`.
 */
export interface DeltaPollResult {
  unchanged: boolean; // True when no state or log deltas occurred since sinceRevision
  revision: number; // Current server monotonic revision
  dirty?: DeltaPollDirtyFlags; // Per-domain dirty indicators when unchanged is false
  workspaceScope?: "all" | "workspace" | "unbound"; // Resolved workspace scope for this surface
  activeProjectDir?: string | null; // Resolved active workspace directory or null
  commands?: unknown[]; // Updated compact command records when commands are dirty
  savedLogs?: unknown[]; // Updated saved workspace log entries when logs or commands are dirty
  devices?: unknown[]; // Updated connected serial devices when hardware is dirty
  spoolers?: Record<string, unknown>; // Updated spooler map when spoolers are dirty
  lockState?: Record<string, unknown>; // Updated hardware lock state when locks are dirty
  workspaces?: string[]; // Updated workspace paths when workspaces are dirty
  lastWorkspaceDir?: string; // Most recently active workspace path
  recentActivity?: unknown[]; // Recent redacted activity records
  activeLogChanged?: boolean; // True when activeLogPath mtime/size changed on disk
  buildLogDelta?: string[]; // Incremental build log lines for activeTaskId
  nextLogCursor?: number; // Updated build log cursor after buildLogDelta
  serialLogDeltas?: Record<string, unknown>; // Incremental serial log slices per port
  [key: string]: unknown; // Forward-compatible extension fields
}

/**
 * Minimal visibility-tracking Document subset accepted by {@link createDeltaPoller}.
 */
export interface VisibilityDocumentRef {
  visibilityState: DocumentVisibilityState; // Current page visibility state
  addEventListener: Document["addEventListener"]; // Visibility listener registrar
  removeEventListener: Document["removeEventListener"]; // Visibility listener cleanup
}

/**
 * Configuration options for {@link createDeltaPoller}.
 */
export interface DeltaPollerOptions {
  app: AppToolCaller; // Connected App (or test double) supporting callServerTool
  queue: RpcQueue; // Shared concurrency-bounded RPC queue
  getParams: () => DeltaPollParams; // Returns current cursor/revision arguments per poll
  onDelta: (delta: DeltaPollResult, rawResult: CallToolResult) => void; // Delta consumer callback
  onError?: (error: unknown) => void; // Optional error callback when a poll fails
  activeIntervalMs?: number; // Active poll delay in ms (default 500)
  idleIntervalMs?: number; // Idle backoff delay in ms (default 4000)
  idleThreshold?: number; // Consecutive unchanged polls before backoff (default 6)
  documentRef?: VisibilityDocumentRef | null; // Optional document override for testing
}

/**
 * Controller returned by {@link createDeltaPoller}.
 */
export interface DeltaPoller {
  start: () => void; // Starts visibility-aware polling loop
  stop: () => void; // Stops polling and removes visibility listener
  notifyActivity: () => void; // Resets backoff to active interval immediately
  triggerNow: () => Promise<void>; // Executes or coalesces an immediate poll tick
  getState: () => {
    running: boolean;
    inFlight: boolean;
    intervalMs: number;
    consecutiveIdle: number;
  }; // Returns current poller state for diagnostics and tests
}

/**
 * Outcome returned by {@link sendChatMessage}.
 */
export interface SendChatMessageResult {
  sent: boolean; // True when the host accepted the message
  conversationId?: string; // Returned background conversation ID when target is "new"
}

interface QueueEntry<T> {
  priority: RpcPriority;
  task: () => Promise<T>;
  resolve: (value: T) => void;
  reject: (reason?: unknown) => void;
}

/**
 * Bounded concurrency queue for MCP App `callServerTool` requests.
 * Enforces `maxInFlight` (default 4) total concurrent calls and caps background
 * calls at `maxBackground` (default 2) so interactive actions retain headroom.
 */
export class RpcQueue {
  private readonly maxInFlight: number;
  private readonly maxBackground: number;
  private inFlight = 0;
  private backgroundInFlight = 0;
  private readonly interactiveQueue: QueueEntry<unknown>[] = [];
  private readonly backgroundQueue: QueueEntry<unknown>[] = [];

  /**
   * Creates a bounded RPC queue.
   *
   * @param options - Optional concurrency limits overriding defaults (4 total / 2 background).
   */
  constructor(options?: RpcQueueOptions) {
    this.maxInFlight = Math.max(1, options?.maxInFlight ?? MAX_IN_FLIGHT);
    this.maxBackground = Math.max(
      0,
      Math.min(this.maxInFlight, options?.maxBackground ?? MAX_BACKGROUND_IN_FLIGHT),
    );
  }

  /**
   * Enqueues a high-priority interactive task ahead of background work.
   *
   * @param task - Async operation to execute once an interactive slot is available.
   * @returns Promise resolving or rejecting with `task`'s outcome.
   */
  enqueueInteractive<T>(task: () => Promise<T>): Promise<T> {
    return this.enqueue("interactive", task);
  }

  /**
   * Enqueues a background task subject to both `maxInFlight` and `maxBackground`.
   *
   * @param task - Async operation to execute when background capacity is available.
   * @returns Promise resolving or rejecting with `task`'s outcome.
   */
  enqueueBackground<T>(task: () => Promise<T>): Promise<T> {
    return this.enqueue("background", task);
  }

  /**
   * Wraps `app.callServerTool(params)` inside the bounded priority queue.
   *
   * @param app - Connected MCP App instance (or compatible mock).
   * @param params - Tool name and arguments passed to `callServerTool`.
   * @param priority - Queue priority (`"interactive"` by default).
   * @returns MCP `CallToolResult` from the server.
   */
  callServerTool(
    app: AppToolCaller,
    params: Parameters<App["callServerTool"]>[0],
    priority: RpcPriority = "interactive",
  ): Promise<CallToolResult> {
    if (priority === "background") {
      return this.enqueueBackground(() => app.callServerTool(params));
    }
    return this.enqueueInteractive(() => app.callServerTool(params));
  }

  /**
   * Returns current active and queued task counts for observability and testing.
   *
   * @returns Current {@link RpcQueueStats} snapshot.
   */
  getStats(): RpcQueueStats {
    return {
      inFlight: this.inFlight,
      backgroundInFlight: this.backgroundInFlight,
      queuedInteractive: this.interactiveQueue.length,
      queuedBackground: this.backgroundQueue.length,
    };
  }

  private enqueue<T>(priority: RpcPriority, task: () => Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const entry: QueueEntry<T> = {
        priority,
        task,
        resolve,
        reject,
      };
      if (priority === "interactive") {
        this.interactiveQueue.push(entry as QueueEntry<unknown>);
      } else {
        this.backgroundQueue.push(entry as QueueEntry<unknown>);
      }
      this.drain();
    });
  }

  private drain(): void {
    while (this.inFlight < this.maxInFlight && this.interactiveQueue.length > 0) {
      const next = this.interactiveQueue.shift();
      if (next) {
        this.runEntry(next);
      }
    }

    while (
      this.inFlight < this.maxInFlight &&
      this.backgroundInFlight < this.maxBackground &&
      this.backgroundQueue.length > 0
    ) {
      const next = this.backgroundQueue.shift();
      if (next) {
        this.runEntry(next);
      }
    }
  }

  private runEntry(entry: QueueEntry<unknown>): void {
    this.inFlight += 1;
    if (entry.priority === "background") {
      this.backgroundInFlight += 1;
    }

    let promise: Promise<unknown>;
    try {
      promise = Promise.resolve(entry.task());
    } catch (error) {
      promise = Promise.reject(error);
    }

    promise.then(
      (value) => {
        this.finishEntry(entry.priority);
        entry.resolve(value);
      },
      (error) => {
        this.finishEntry(entry.priority);
        entry.reject(error);
      },
    );
  }

  private finishEntry(priority: RpcPriority): void {
    this.inFlight = Math.max(0, this.inFlight - 1);
    if (priority === "background") {
      this.backgroundInFlight = Math.max(0, this.backgroundInFlight - 1);
    }
    this.drain();
  }
}

function isDeltaPollPayload(value: unknown): value is DeltaPollResult {
  if (!value || typeof value !== "object") {
    return false;
  }
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.unchanged === "boolean" &&
    typeof candidate.revision === "number"
  );
}

/**
 * Creates a single-flight, visibility-aware delta poller calling `pio_app_poll_delta`.
 * Polls at 500 ms while active, backs off to 4,000 ms after consecutive idle responses,
 * pauses when the document is hidden, and runs an immediate catch-up poll on reveal.
 *
 * @param options - Poller wiring, interval overrides, and delta handler.
 * @returns {@link DeltaPoller} controller (`start`, `stop`, `notifyActivity`, `triggerNow`).
 */
export function createDeltaPoller(options: DeltaPollerOptions): DeltaPoller {
  const activeIntervalMs = Math.max(
    50,
    options.activeIntervalMs ?? ACTIVE_POLL_INTERVAL_MS,
  );
  const idleIntervalMs = Math.max(
    activeIntervalMs,
    options.idleIntervalMs ?? IDLE_POLL_INTERVAL_MS,
  );
  const idleThreshold = Math.max(
    1,
    options.idleThreshold ?? IDLE_BACKOFF_THRESHOLD,
  );
  const docRef: VisibilityDocumentRef | null =
    options.documentRef !== undefined
      ? options.documentRef
      : typeof document !== "undefined"
        ? document
        : null;

  let running = false;
  let inFlight = false;
  let pendingTrigger = false;
  let consecutiveIdle = 0;
  let currentIntervalMs = activeIntervalMs;
  let timerId: ReturnType<typeof setTimeout> | null = null;
  let inFlightPromise: Promise<void> | null = null;
  let wasHidden = false;
  let listenerAttached = false;

  const isHidden = (): boolean => docRef?.visibilityState === "hidden";

  const clearTimer = (): void => {
    if (timerId !== null) {
      clearTimeout(timerId);
      timerId = null;
    }
  };

  const scheduleNext = (): void => {
    clearTimer();
    if (!running || inFlight || isHidden()) {
      return;
    }
    timerId = setTimeout(() => {
      timerId = null;
      if (!running || inFlight || isHidden()) {
        return;
      }
      void executePoll();
    }, currentIntervalMs);
  };

  const recordIdleSample = (): void => {
    consecutiveIdle += 1;
    if (consecutiveIdle >= idleThreshold) {
      currentIntervalMs = idleIntervalMs;
    }
  };

  const resetActiveCadence = (): void => {
    consecutiveIdle = 0;
    currentIntervalMs = activeIntervalMs;
  };

  const executePoll = (): Promise<void> => {
    if (!running || isHidden()) {
      return Promise.resolve();
    }
    if (inFlight && inFlightPromise) {
      return inFlightPromise;
    }

    clearTimer();
    inFlight = true;

    const run = (async () => {
      try {
        const params = options.getParams();
        const rawResult = await options.queue.callServerTool(
          options.app,
          {
            name: "pio_app_poll_delta",
            arguments: { ...params },
          },
          "background",
        );

        if (!running) {
          return;
        }

        if (rawResult.isError) {
          recordIdleSample();
          options.onError?.(rawResult);
          return;
        }

        if (isDeltaPollPayload(rawResult.structuredContent)) {
          const delta = rawResult.structuredContent;
          if (delta.unchanged) {
            recordIdleSample();
          } else {
            resetActiveCadence();
          }
          options.onDelta(delta, rawResult);
        } else {
          recordIdleSample();
        }
      } catch (error) {
        if (running) {
          recordIdleSample();
          options.onError?.(error);
        }
      } finally {
        inFlight = false;
        inFlightPromise = null;

        if (running && !isHidden()) {
          if (pendingTrigger) {
            pendingTrigger = false;
            void executePoll();
          } else {
            scheduleNext();
          }
        } else {
          pendingTrigger = false;
        }
      }
    })();

    inFlightPromise = run;
    return run;
  };

  const handleVisibilityChange = (): void => {
    if (isHidden()) {
      wasHidden = true;
      clearTimer();
      return;
    }

    if (running && wasHidden) {
      wasHidden = false;
      resetActiveCadence();
      clearTimer();
      void triggerNow();
    }
  };

  const start = (): void => {
    if (running) {
      return;
    }
    running = true;
    wasHidden = isHidden();
    if (docRef && !listenerAttached) {
      docRef.addEventListener("visibilitychange", handleVisibilityChange);
      listenerAttached = true;
    }
    if (!wasHidden) {
      scheduleNext();
    }
  };

  const stop = (): void => {
    running = false;
    pendingTrigger = false;
    clearTimer();
    if (docRef && listenerAttached) {
      docRef.removeEventListener("visibilitychange", handleVisibilityChange);
      listenerAttached = false;
    }
  };

  const notifyActivity = (): void => {
    resetActiveCadence();
    if (running && !inFlight && !isHidden()) {
      scheduleNext();
    }
  };

  const triggerNow = async (): Promise<void> => {
    if (!running || isHidden()) {
      return;
    }
    if (inFlight && inFlightPromise) {
      pendingTrigger = true;
      await inFlightPromise;
      if (inFlightPromise) {
        await inFlightPromise;
      }
      return;
    }
    await executePoll();
  };

  return {
    start,
    stop,
    notifyActivity,
    triggerNow,
    getState: () => ({
      running,
      inFlight,
      intervalMs: currentIntervalMs,
      consecutiveIdle,
    }),
  };
}

function encodePathSegments(segments: string[]): string {
  return segments.map((segment) => encodeURIComponent(segment)).join("/");
}

/**
 * Converts an absolute POSIX or Windows filesystem path into a valid `file://` URI.
 * Returns `null` for empty, NUL-containing, or non-absolute paths.
 *
 * @param absPath - Absolute filesystem path to convert.
 * @returns Normalized `file://` URI or `null` when invalid/relative.
 */
export function pathToFileUri(absPath: string): string | null {
  if (typeof absPath !== "string") {
    return null;
  }
  const trimmed = absPath.trim();
  if (trimmed.length === 0 || trimmed.includes("\0")) {
    return null;
  }

  // Windows UNC path: \\server\share\path
  if (trimmed.startsWith("\\\\")) {
    const uncBody = trimmed.slice(2).replace(/\\/g, "/");
    const parts = uncBody.split("/").filter((part) => part.length > 0);
    if (parts.length < 2) {
      return null;
    }
    const [host, ...rest] = parts;
    return `file://${encodeURIComponent(host)}/${encodePathSegments(rest)}`;
  }

  // Windows drive path: C:\path or C:/path
  const driveMatch = /^([A-Za-z]):[\\/](.*)$/.exec(trimmed);
  if (driveMatch) {
    const drive = driveMatch[1].toUpperCase();
    const rest = driveMatch[2].replace(/\\/g, "/");
    const segments = rest.length > 0 ? rest.split("/") : [];
    const encoded = segments.length > 0 ? `/${encodePathSegments(segments)}` : "/";
    return `file:///${drive}:${encoded}`;
  }

  // POSIX absolute path: /path/to/file
  if (trimmed.startsWith("/")) {
    const segments = trimmed.slice(1).split("/");
    return `file:///${encodePathSegments(segments)}`;
  }

  return null;
}

/**
 * Requests Antigravity to open a workspace file in its `fileView` side pane tab.
 * Returns `false` cleanly on invalid paths, `isError: true`, `-32601` (unsupported host),
 * or connection errors so callers can degrade gracefully to an inline drawer or path copy.
 *
 * @param app - Connected MCP App instance (or compatible mock).
 * @param absPath - Absolute path to the workspace file.
 * @returns `true` if the host opened the file; `false` otherwise.
 */
export async function openWorkspaceFile(
  app: AppAuxPaneRequester | null | undefined,
  absPath: string,
): Promise<boolean> {
  if (!app) {
    return false;
  }
  const uri = pathToFileUri(absPath);
  if (!uri) {
    return false;
  }

  try {
    const result = await app.request(
      {
        method: "com.google.antigravity/toggle-aux-pane",
        params: {
          tabType: "fileView",
          uri,
        },
      } as unknown as Parameters<App["request"]>[0],
      ToggleAuxPaneResultSchema,
    );
    return result?.isError !== true;
  } catch {
    return false;
  }
}

/**
 * Returns `true` when the connected host advertised `updateModelContext` support.
 *
 * @param app - Connected MCP App instance (or null before connection).
 * @returns Whether `app.updateModelContext()` is available on this surface.
 */
export function canUpdateModelContext(
  app: Pick<App, "getHostCapabilities"> | null | undefined,
): boolean {
  return Boolean(app?.getHostCapabilities()?.updateModelContext);
}

/**
 * Capability-gated wrapper around `app.updateModelContext()`.
 * Returns `false` without throwing when the capability is absent or the host rejects.
 *
 * @param app - Connected MCP App instance.
 * @param params - Model context content blocks and/or structured content.
 * @returns `true` when the host acknowledged the context update.
 */
export async function attachModelContext(
  app: AppModelContextBridge | null | undefined,
  params: McpUiUpdateModelContextRequest["params"],
): Promise<boolean> {
  if (!app || !canUpdateModelContext(app)) {
    return false;
  }
  try {
    await app.updateModelContext(params);
    return true;
  } catch {
    return false;
  }
}

/**
 * Returns `true` when the connected host advertised `message` support.
 *
 * @param app - Connected MCP App instance (or null before connection).
 * @returns Whether `app.sendMessage()` is available on this surface.
 */
export function canSendMessage(
  app: Pick<App, "getHostCapabilities"> | null | undefined,
): boolean {
  return Boolean(app?.getHostCapabilities()?.message);
}

/**
 * Capability-gated wrapper around `app.sendMessage()`.
 * When `target === "new"`, passes Antigravity's `_meta["com.google.antigravity/message"]`
 * directive to launch a background conversation and extracts `conversationId` if returned.
 *
 * @param app - Connected MCP App instance.
 * @param text - Non-empty user message text to send.
 * @param target - `"current"` (owning conversation) or `"new"` (background conversation).
 * @returns Delivery status and optional background `conversationId`.
 */
export async function sendChatMessage(
  app: AppMessageBridge | null | undefined,
  text: string,
  target: "current" | "new" = "current",
): Promise<SendChatMessageResult> {
  if (!app || !canSendMessage(app)) {
    return { sent: false };
  }
  const trimmed = text.trim();
  if (trimmed.length === 0) {
    return { sent: false };
  }

  try {
    const params: Record<string, unknown> = {
      role: "user",
      content: [{ type: "text", text }],
    };
    if (target === "new") {
      params._meta = {
        "com.google.antigravity/message": { target: "new" },
      };
    }

    const result = await app.sendMessage(
      params as Parameters<App["sendMessage"]>[0],
    );
    if (result?.isError === true) {
      return { sent: false };
    }

    const meta = result?._meta as Record<string, unknown> | undefined;
    const agyMeta = meta?.["com.google.antigravity/message"] as
      | { conversationId?: unknown }
      | undefined;
    const conversationId =
      typeof agyMeta?.conversationId === "string" &&
      agyMeta.conversationId.length > 0
        ? agyMeta.conversationId
        : undefined;

    return conversationId ? { sent: true, conversationId } : { sent: true };
  } catch {
    return { sent: false };
  }
}
