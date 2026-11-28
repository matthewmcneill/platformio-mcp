/**
 * Antigravity Event Tracker & Lazy Hardware Scanner
 * Subscribes to the shared portalEvents bus, maintains a monotonic revision counter,
 * tracks per-domain dirty flags for coalesced UI delta polling, stores bounded
 * secret-redacted log ring buffers per task, and executes hardware device scans
 * strictly while a UI client is actively polling.
 *
 * Provides:
 * - MAX_DISK_SYNC_WORKSPACES: Cap of 25 workspaces stat-checked per syncDiskState call.
 * - DirtyDomain / DirtyDomains: Per-domain invalidation flags tracked per revision.
 * - DiskSyncOptions / DiskSyncResult: Input/output contracts for EventTracker.syncDiskState.
 * - TrackerDelta: Coalesced state diff returned for a baseline revision.
 * - EventTrackerOptions: Configuration and dependency injection hooks for tests.
 * - EventTracker: Stateful event subscriber and lazy 15s hardware scan controller.
 * - createEventTracker: Factory constructing an EventTracker instance.
 * - eventTracker: Default shared EventTracker singleton (started by server bootstrap).
 */

import type { EventEmitter } from "node:events";
import fs from "node:fs";
import path from "node:path";
import { portalEvents } from "../../api/events.js";
import { redactSecretsInText } from "../../core/policy/redact.js";
import { listDevices } from "../../tools/devices.js";
import type { SerialDevice } from "../../types.js";
import { mcpContext } from "../../utils/mcp-context.js";

const DEFAULT_POLL_INTERVAL_MS = 15_000;
const DEFAULT_IDLE_TIMEOUT_MS = 30_000;
const DEFAULT_MAX_LINES_PER_TASK = 500;
const DEFAULT_MAX_BYTES_PER_TASK = 256 * 1024;
const MAX_REVISION_HISTORY = 1_000;
const MAX_LOG_BUCKETS = 100;
const MAX_RECENT_ACTIVITIES = 100;

/** Maximum number of workspace directories stat-checked per `syncDiskState` call. */
export const MAX_DISK_SYNC_WORKSPACES = 25;

const WORKSPACE_METADATA_DIR = ".pio-mcp-workspace";
const DISK_LOG_SUBDIRS = ["build", "upload", "test", "serial"] as const;

/**
 * Tracked subsystem domains invalidated across portalEvents revisions.
 */
export type DirtyDomain =
  | "commands"
  | "hardware"
  | "spoolers"
  | "locks"
  | "workspaces"
  | "logs"
  | "activity";

/**
 * Boolean map indicating which domains changed since a caller's revision.
 */
export type DirtyDomains = Record<DirtyDomain, boolean>;

/**
 * Snapshot of lock state captured from `lock_state` portal events.
 */
export interface LockStateSnapshot {
  isLocked: boolean; // True while an active hardware lock is held
  sessionId?: string; // Owning session ID when locked
  reason?: string; // Optional reason supplied by lock holder
  timestamp: number; // Epoch milliseconds when lock state was emitted
}

/**
 * Redacted agent activity entry recorded from `agent_activity` events.
 */
export interface ActivityEntry {
  revision: number; // Tracker revision assigned when this activity arrived
  timestamp: number; // Event timestamp in epoch milliseconds
  toolName: string; // Invoked MCP tool name
  status: "running" | "success" | "error"; // Activity lifecycle status
  activityId: string; // Unique tool invocation identifier
}

/**
 * Paginated/cursor-based view of buffered log lines for one task or port key.
 */
export interface LogBufferSlice {
  lines: string[]; // Redacted log lines starting from the effective cursor
  nextCursor: number; // Cursor to supply on the next incremental read
  droppedLines: number; // Cumulative oldest lines evicted by ring-buffer bounds
  totalBytes: number; // Current retained UTF-8 byte count for this key
  truncated: boolean; // True when caller's requested cursor preceded droppedLines
}

/**
 * Coalesced delta payload returned by `EventTracker.getDelta(sinceRevision)`.
 */
export interface TrackerDelta {
  sinceRevision: number; // Baseline revision requested by caller
  revision: number; // Current monotonic revision on the tracker
  unchanged: boolean; // True when no revisions occurred after sinceRevision
  dirty: DirtyDomains; // Domains modified strictly after sinceRevision
  devices?: SerialDevice[]; // Cached device list when hardware domain is dirty
  lockState?: LockStateSnapshot; // Latest lock snapshot when locks domain is dirty
  spoolerStates?: Record<string, unknown>; // Latest spooler states when spoolers is dirty
  lastWorkspaceDir?: string; // Latest workspace path when workspaces domain is dirty
  recentActivity?: ActivityEntry[]; // Activity entries recorded strictly after sinceRevision
}

/**
 * Input options accepted by `EventTracker.syncDiskState`.
 */
export interface DiskSyncOptions {
  workspaceDirs: readonly string[]; // Workspace directories to stat-check (capped at 25)
  workspacesRegistryPath?: string; // Optional path to SERVER_DATA_DIR/workspaces.json
  activeLogPath?: string; // Optional path to currently selected disk log file
}

/**
 * Filesystem change detection summary produced by `EventTracker.syncDiskState`.
 */
export interface DiskSyncResult {
  commandsChanged: boolean; // True when any workspace command_history.json changed
  workspacesChanged: boolean; // True when workspacesRegistryPath changed
  logsChanged: boolean; // True when any workspace .pio-mcp-workspace/logs directory changed
  activeLogChanged: boolean; // True when activeLogPath fingerprint changed
  changedWorkspaceDirs: string[]; // Deduplicated workspace dirs whose command_history.json or logs changed
}

/**
 * Configuration and test-injection options for EventTracker.
 */
export interface EventTrackerOptions {
  emitter?: EventEmitter; // Custom EventEmitter replacing portalEvents in unit tests
  deviceLister?: () => Promise<SerialDevice[]>; // Injectable device discovery callback
  pollIntervalMs?: number; // Active UI hardware scan interval in ms (default 15,000)
  idleTimeoutMs?: number; // Idle timeout after last UI poll before stopping scan (default 30,000)
  maxLinesPerTask?: number; // Maximum retained lines per log buffer key (default 500)
  maxBytesPerTask?: number; // Maximum retained UTF-8 bytes per log buffer key (default 256 KiB)
  autoStart?: boolean; // Attach emitter listeners immediately in constructor (default false)
}

interface RevisionRecord {
  revision: number;
  domains: DirtyDomain[];
}

interface TaskLogBuffer {
  lines: string[];
  lineBytes: number[];
  totalBytes: number;
  droppedLines: number;
  nextCursor: number;
}

const ALL_DOMAINS: readonly DirtyDomain[] = [
  "commands",
  "hardware",
  "spoolers",
  "locks",
  "workspaces",
  "logs",
  "activity",
];

function createEmptyDirtyDomains(initial = false): DirtyDomains {
  return {
    commands: initial,
    hardware: initial,
    spoolers: initial,
    locks: initial,
    workspaces: initial,
    logs: initial,
    activity: initial,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Tracks portalEvents revisions, domain invalidation flags, bounded redacted log
 * ring buffers, and lazy UI-driven hardware scans.
 */
export class EventTracker {
  private readonly emitter: EventEmitter;
  private readonly deviceLister: () => Promise<SerialDevice[]>;
  private readonly pollIntervalMs: number;
  private readonly idleTimeoutMs: number;
  private readonly maxLinesPerTask: number;
  private readonly maxBytesPerTask: number;

  private revision = 0;
  private readonly revisionHistory: RevisionRecord[] = [];
  private readonly logBuffers = new Map<string, TaskLogBuffer>();
  private readonly activities: ActivityEntry[] = [];
  private readonly listeners = new Map<string, (...args: unknown[]) => void>();

  private devices: SerialDevice[] = [];
  private lockState?: LockStateSnapshot;
  private spoolerStates: Record<string, unknown> = {};
  private lastWorkspaceDir?: string;
  private readonly diskFingerprints = new Map<string, string>();
  private activeLogFingerprint?: { path: string; fingerprint: string };

  private started = false;
  private disposed = false;
  private lastUiPollAt = 0;
  private scanTimer?: ReturnType<typeof setInterval>;
  private scanInFlight = false;

  /**
   * Constructs an EventTracker without attaching listeners until `start()` is called
   * (unless `options.autoStart` is `true`).
   *
   * @param options - Optional emitter, deviceLister, polling, and buffer bounds.
   */
  constructor(options: EventTrackerOptions = {}) {
    this.emitter = options.emitter ?? portalEvents;
    this.deviceLister = options.deviceLister ?? listDevices;
    this.pollIntervalMs = options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
    this.idleTimeoutMs = options.idleTimeoutMs ?? DEFAULT_IDLE_TIMEOUT_MS;
    this.maxLinesPerTask = options.maxLinesPerTask ?? DEFAULT_MAX_LINES_PER_TASK;
    this.maxBytesPerTask = options.maxBytesPerTask ?? DEFAULT_MAX_BYTES_PER_TASK;

    if (options.autoStart) {
      this.start();
    }
  }

  /**
   * Attaches listeners to all tracked portalEvents channels idempotently.
   */
  start(): void {
    if (this.started) return;
    this.disposed = false;
    this.started = true;

    this.attach("agent_activity", (payload) => this.handleAgentActivity(payload));
    this.attach("build_log", (payload) => this.handleBuildLog(payload));
    this.attach("build_clear", (payload) => this.handleBuildClear(payload));
    this.attach("serial_log", (payload) => this.handleSerialLog(payload));
    this.attach("spooler_states", (payload) => this.handleSpoolerStates(payload));
    this.attach("command_history_updated", () =>
      this.recordRevision(["commands"]),
    );
    this.attach("safety_state_updated", () =>
      this.recordRevision(["workspaces", "activity"]),
    );
    this.attach("hardware_state_updated", (payload) =>
      this.handleHardwareStateUpdated(payload),
    );
    this.attach("workspace_state", (payload) =>
      this.handleWorkspaceState(payload),
    );
    this.attach("workspaces_updated", () =>
      this.recordRevision(["workspaces"]),
    );
    this.attach("lock_state", (payload) => this.handleLockState(payload));
  }

  /**
   * Marks UI polling as active and starts the lazy background hardware scan loop
   * if not already running. The scan automatically stops once idle `>= idleTimeoutMs`.
   */
  markUiPollActive(): void {
    if (this.disposed) return;
    this.lastUiPollAt = Date.now();
    if (this.scanTimer) return;

    this.scanTimer = mcpContext.exit(() =>
      setInterval(() => {
        void this.runScheduledScan();
      }, this.pollIntervalMs),
    );
    this.scanTimer.unref?.();
  }

  /**
   * Indicates whether the lazy hardware scan interval is currently running.
   *
   * @returns True while the background device polling interval is active.
   */
  isHardwareScanActive(): boolean {
    return this.scanTimer !== undefined;
  }

  /**
   * Returns the current monotonic revision counter.
   *
   * @returns Current non-negative revision integer.
   */
  getRevision(): number {
    return this.revision;
  }

  /**
   * Returns a shallow copy of the most recently cached serial devices.
   *
   * @returns Array of cached SerialDevice records.
   */
  getDevices(): SerialDevice[] {
    return [...this.devices];
  }

  /**
   * Returns the latest lock state snapshot, if observed.
   *
   * @returns Latest LockStateSnapshot or undefined.
   */
  getLockState(): LockStateSnapshot | undefined {
    return this.lockState ? { ...this.lockState } : undefined;
  }

  /**
   * Returns a shallow copy of the latest cached spooler state map.
   *
   * @returns Record mapping ports to spooler state objects.
   */
  getSpoolerStates(): Record<string, unknown> {
    return { ...this.spoolerStates };
  }

  /**
   * Returns the latest workspace path observed from `workspace_state` events.
   *
   * @returns Workspace directory path or undefined.
   */
  getLastWorkspaceDir(): string | undefined {
    return this.lastWorkspaceDir;
  }

  /**
   * Reads redacted buffered log lines for a task or port key starting at an optional cursor.
   *
   * @param taskKey - Task ID, project ID, or port buffer key.
   * @param cursor - Optional zero-based line cursor from a previous read.
   * @returns Slice of redacted lines, next cursor, dropped line count, and byte total.
   */
  getLogLines(taskKey: string, cursor = 0): LogBufferSlice {
    const buffer = this.logBuffers.get(taskKey);
    if (!buffer) {
      return {
        lines: [],
        nextCursor: 0,
        droppedLines: 0,
        totalBytes: 0,
        truncated: false,
      };
    }

    const startCursor = buffer.droppedLines;
    const clampedCursor = Math.max(0, cursor);
    const truncated = clampedCursor < startCursor;
    const offset = truncated ? 0 : Math.min(buffer.lines.length, clampedCursor - startCursor);

    return {
      lines: buffer.lines.slice(offset),
      nextCursor: buffer.nextCursor,
      droppedLines: buffer.droppedLines,
      totalBytes: buffer.totalBytes,
      truncated,
    };
  }

  /**
   * Computes a coalesced state delta for all revisions strictly greater than `sinceRevision`.
   * If `sinceRevision` predates retained revision history, all domains are marked dirty.
   *
   * @param sinceRevision - Caller's previously observed monotonic revision.
   * @returns Coalesced TrackerDelta for incremental UI updates.
   */
  getDelta(sinceRevision: number): TrackerDelta {
    if (sinceRevision >= this.revision) {
      return {
        sinceRevision,
        revision: this.revision,
        unchanged: true,
        dirty: createEmptyDirtyDomains(false),
      };
    }

    const dirty = createEmptyDirtyDomains(false);
    const oldestEntry = this.revisionHistory[0];
    const historyTruncated =
      sinceRevision < 0 ||
      (oldestEntry !== undefined && sinceRevision < oldestEntry.revision - 1);

    if (historyTruncated) {
      for (const domain of ALL_DOMAINS) {
        dirty[domain] = true;
      }
    } else {
      for (const entry of this.revisionHistory) {
        if (entry.revision > sinceRevision) {
          for (const domain of entry.domains) {
            dirty[domain] = true;
          }
        }
      }
    }

    const delta: TrackerDelta = {
      sinceRevision,
      revision: this.revision,
      unchanged: false,
      dirty,
    };

    if (dirty.hardware) {
      delta.devices = [...this.devices];
    }
    if (dirty.locks && this.lockState) {
      delta.lockState = { ...this.lockState };
    }
    if (dirty.spoolers) {
      delta.spoolerStates = { ...this.spoolerStates };
    }
    if (dirty.workspaces && this.lastWorkspaceDir !== undefined) {
      delta.lastWorkspaceDir = this.lastWorkspaceDir;
    }
    if (dirty.activity) {
      delta.recentActivity = this.activities.filter(
        (entry) => entry.revision > sinceRevision,
      );
    }

    return delta;
  }

  /**
   * Stat-checks workspace command histories, log directories, the workspace registry,
   * and an optional active log file to detect cross-process disk updates without
   * spawning subprocesses or bumping `revision` when idle or on initial seed.
   *
   * @param options - Workspace directories, optional registry path, and optional active log path.
   * @returns Summary of detected cross-process filesystem changes.
   */
  syncDiskState(options: DiskSyncOptions): DiskSyncResult {
    const uniqueWorkspaces: string[] = [];
    const seenWorkspaces = new Set<string>();
    for (const rawDir of options.workspaceDirs) {
      const trimmed = rawDir.trim();
      if (!trimmed || seenWorkspaces.has(trimmed)) continue;
      seenWorkspaces.add(trimmed);
      uniqueWorkspaces.push(trimmed);
      if (uniqueWorkspaces.length >= MAX_DISK_SYNC_WORKSPACES) break;
    }

    let workspacesChanged = false;
    const registryPath = options.workspacesRegistryPath?.trim();
    if (registryPath) {
      const registryKey = `registry:${path.resolve(registryPath)}`;
      const nextRegFp = this.statFingerprint(registryPath);
      const prevRegFp = this.diskFingerprints.get(registryKey);
      this.diskFingerprints.set(registryKey, nextRegFp);
      if (prevRegFp !== undefined && prevRegFp !== nextRegFp) {
        workspacesChanged = true;
      }
    }

    let commandsChanged = false;
    let logsChanged = false;
    const changedWsSet = new Set<string>();

    for (const wsDir of uniqueWorkspaces) {
      const resolvedWsDir = path.resolve(wsDir);
      const historyPath = path.join(
        wsDir,
        WORKSPACE_METADATA_DIR,
        "registry",
        "command_history.json",
      );
      const historyKey = `history:${resolvedWsDir}`;
      const nextHistoryFp = this.statFingerprint(historyPath);
      const prevHistoryFp = this.diskFingerprints.get(historyKey);
      this.diskFingerprints.set(historyKey, nextHistoryFp);

      if (prevHistoryFp === undefined) {
        if (workspacesChanged && nextHistoryFp !== "missing") {
          commandsChanged = true;
          changedWsSet.add(wsDir);
        }
      } else if (prevHistoryFp !== nextHistoryFp) {
        commandsChanged = true;
        changedWsSet.add(wsDir);
      }

      const logsRoot = path.join(wsDir, WORKSPACE_METADATA_DIR, "logs");
      const logDirsToWatch = [
        logsRoot,
        ...DISK_LOG_SUBDIRS.map((sub) => path.join(logsRoot, sub)),
      ];
      for (const logDirPath of logDirsToWatch) {
        const logDirKey = `logdir:${path.resolve(logDirPath)}`;
        const nextLogFp = this.statFingerprint(logDirPath);
        const prevLogFp = this.diskFingerprints.get(logDirKey);
        this.diskFingerprints.set(logDirKey, nextLogFp);
        if (prevLogFp !== undefined && prevLogFp !== nextLogFp) {
          logsChanged = true;
          changedWsSet.add(wsDir);
        }
      }
    }

    let activeLogChanged = false;
    const activeLogPath = options.activeLogPath?.trim() ?? "";
    if (activeLogPath.length === 0) {
      this.activeLogFingerprint = undefined;
    } else {
      const nextActiveFp = this.statFingerprint(activeLogPath);
      if (
        !this.activeLogFingerprint ||
        this.activeLogFingerprint.path !== activeLogPath
      ) {
        this.activeLogFingerprint = {
          path: activeLogPath,
          fingerprint: nextActiveFp,
        };
      } else if (this.activeLogFingerprint.fingerprint !== nextActiveFp) {
        this.activeLogFingerprint = {
          path: activeLogPath,
          fingerprint: nextActiveFp,
        };
        activeLogChanged = true;
      }
    }

    const domains: DirtyDomain[] = [];
    if (commandsChanged) domains.push("commands");
    if (workspacesChanged) domains.push("workspaces");
    if (logsChanged) domains.push("logs");
    if (domains.length > 0) {
      this.recordRevision(domains);
    }

    return {
      commandsChanged,
      workspacesChanged,
      logsChanged,
      activeLogChanged,
      changedWorkspaceDirs: Array.from(changedWsSet),
    };
  }

  /**
   * Detaches all portalEvents listeners and stops any active background scan interval.
   */
  dispose(): void {
    this.disposed = true;
    this.started = false;
    this.stopHardwareScan();

    for (const [eventName, listener] of this.listeners.entries()) {
      this.emitter.off(eventName, listener);
    }
    this.listeners.clear();
  }

  private statFingerprint(targetPath: string): string {
    try {
      const stat = fs.statSync(targetPath);
      return `${Math.trunc(stat.mtimeMs)}:${stat.size}`;
    } catch {
      return "missing";
    }
  }

  private attach(eventName: string, handler: (payload: unknown) => void): void {
    this.listeners.set(eventName, handler);
    this.emitter.on(eventName, handler);
  }

  private stopHardwareScan(): void {
    if (this.scanTimer) {
      clearInterval(this.scanTimer);
      this.scanTimer = undefined;
    }
  }

  private async runScheduledScan(): Promise<void> {
    if (this.disposed) {
      this.stopHardwareScan();
      return;
    }
    if (Date.now() - this.lastUiPollAt >= this.idleTimeoutMs) {
      this.stopHardwareScan();
      return;
    }
    if (this.scanInFlight) {
      return;
    }

    this.scanInFlight = true;
    try {
      const latest = await mcpContext.exit(() => this.deviceLister());
      if (!this.disposed && !this.devicesEqual(this.devices, latest)) {
        this.devices = [...latest];
        this.recordRevision(["hardware"]);
      }
    } catch {
      // Hardware polling failures are non-fatal for background UI refresh.
    } finally {
      this.scanInFlight = false;
    }
  }

  private devicesEqual(a: SerialDevice[], b: SerialDevice[]): boolean {
    if (a.length !== b.length) return false;
    return JSON.stringify(a) === JSON.stringify(b);
  }

  private recordRevision(domains: DirtyDomain[]): number {
    this.revision += 1;
    this.revisionHistory.push({ revision: this.revision, domains });
    if (this.revisionHistory.length > MAX_REVISION_HISTORY) {
      this.revisionHistory.shift();
    }
    return this.revision;
  }

  private appendLogLines(key: string, rawLines: string[]): void {
    if (rawLines.length === 0) return;

    let buffer = this.logBuffers.get(key);
    if (!buffer) {
      if (this.logBuffers.size >= MAX_LOG_BUCKETS) {
        const oldestKey = this.logBuffers.keys().next().value;
        if (oldestKey !== undefined) {
          this.logBuffers.delete(oldestKey);
        }
      }
      buffer = {
        lines: [],
        lineBytes: [],
        totalBytes: 0,
        droppedLines: 0,
        nextCursor: 0,
      };
      this.logBuffers.set(key, buffer);
    }

    for (const rawLine of rawLines) {
      let safeLine = redactSecretsInText(rawLine);
      let bytes = Buffer.byteLength(safeLine, "utf8");

      if (bytes > this.maxBytesPerTask) {
        safeLine = Buffer.from(safeLine, "utf8")
          .subarray(0, this.maxBytesPerTask)
          .toString("utf8");
        bytes = Buffer.byteLength(safeLine, "utf8");
      }

      buffer.lines.push(safeLine);
      buffer.lineBytes.push(bytes);
      buffer.totalBytes += bytes;
      buffer.nextCursor += 1;

      while (
        buffer.lines.length > this.maxLinesPerTask ||
        buffer.totalBytes > this.maxBytesPerTask
      ) {
        buffer.lines.shift();
        const evictedBytes = buffer.lineBytes.shift() ?? 0;
        buffer.totalBytes = Math.max(0, buffer.totalBytes - evictedBytes);
        buffer.droppedLines += 1;
      }
    }
  }

  private handleAgentActivity(payload: unknown): void {
    const rev = this.recordRevision(["activity"]);
    if (!isRecord(payload)) return;

    const entry: ActivityEntry = {
      revision: rev,
      timestamp:
        typeof payload.timestamp === "number" ? payload.timestamp : Date.now(),
      toolName:
        typeof payload.toolName === "string"
          ? redactSecretsInText(payload.toolName)
          : "unknown",
      status:
        payload.status === "running" ||
        payload.status === "success" ||
        payload.status === "error"
          ? payload.status
          : "running",
      activityId:
        typeof payload.activityId === "string" ? payload.activityId : "",
    };

    this.activities.push(entry);
    if (this.activities.length > MAX_RECENT_ACTIVITIES) {
      this.activities.shift();
    }
  }

  private handleBuildLog(payload: unknown): void {
    if (isRecord(payload)) {
      const key =
        typeof payload.taskId === "string" && payload.taskId.length > 0
          ? payload.taskId
          : typeof payload.projectId === "string" && payload.projectId.length > 0
            ? payload.projectId
            : "default";
      if (typeof payload.logLine === "string") {
        this.appendLogLines(key, [payload.logLine]);
      }
    }
    this.recordRevision(["logs"]);
  }

  private handleBuildClear(payload: unknown): void {
    if (isRecord(payload)) {
      const key =
        typeof payload.taskId === "string" && payload.taskId.length > 0
          ? payload.taskId
          : typeof payload.projectId === "string" && payload.projectId.length > 0
            ? payload.projectId
            : undefined;
      if (key) {
        this.logBuffers.delete(key);
      }
    }
    this.recordRevision(["logs"]);
  }

  private handleSerialLog(payload: unknown): void {
    if (isRecord(payload)) {
      const key =
        typeof payload.taskId === "string" && payload.taskId.length > 0
          ? payload.taskId
          : typeof payload.port === "string" && payload.port.length > 0
            ? payload.port
            : "serial";
      if (typeof payload.data === "string" && payload.data.length > 0) {
        const split = payload.data.split(/\r?\n/);
        const lines =
          split.length > 1 && split[split.length - 1] === ""
            ? split.slice(0, -1)
            : split;
        this.appendLogLines(key, lines);
      }
    }
    this.recordRevision(["logs"]);
  }

  private handleSpoolerStates(payload: unknown): void {
    if (isRecord(payload)) {
      this.spoolerStates = { ...payload };
    }
    this.recordRevision(["spoolers"]);
  }

  private handleHardwareStateUpdated(payload: unknown): void {
    if (isRecord(payload) && Array.isArray(payload.devices)) {
      this.devices = payload.devices as SerialDevice[];
    }
    this.recordRevision(["hardware"]);
  }

  private handleWorkspaceState(payload: unknown): void {
    if (isRecord(payload) && typeof payload.projectDir === "string") {
      this.lastWorkspaceDir = payload.projectDir;
    }
    this.recordRevision(["workspaces"]);
  }

  private handleLockState(payload: unknown): void {
    if (isRecord(payload)) {
      this.lockState = {
        isLocked: Boolean(payload.isLocked),
        sessionId:
          typeof payload.sessionId === "string" ? payload.sessionId : undefined,
        reason: typeof payload.reason === "string" ? payload.reason : undefined,
        timestamp:
          typeof payload.timestamp === "number"
            ? payload.timestamp
            : Date.now(),
      };
    }
    this.recordRevision(["locks"]);
  }
}

/**
 * Factory creating a new EventTracker instance with optional test hooks.
 *
 * @param options - Optional EventTracker configuration overrides.
 * @returns Newly constructed EventTracker instance.
 */
export function createEventTracker(options?: EventTrackerOptions): EventTracker {
  return new EventTracker(options);
}

/**
 * Default shared EventTracker singleton (listeners attached when server starts).
 */
export const eventTracker = createEventTracker();
