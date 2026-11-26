/**
 * PIO Workbench Cockpit Application
 * Interactive Antigravity MCP App rendering the PlatformIO Cockpit surface across
 * both compact `aux_pane` (`< 720px` tabbed layout) and wide `global` sidebar
 * (`>= 720px` split-pane layout) form factors.
 *
 * Provides:
 * - CockpitApp: Connected React 18 Cockpit shell managing snapshot hydration,
 *   `pio_workbench` `ontoolresult` sync, coalesced `pio_app_poll_delta` updates,
 *   eager `pio_app_save_prefs` persistence, 30-line live ANSI log tailing,
 *   `openWorkspaceFile` + `pio_app_read_log_tail` drawer fallback, and device/lock rack.
 */

import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
  type JSX,
} from "react";
import {
  ACTIVE_POLL_INTERVAL_MS,
  IDLE_POLL_INTERVAL_MS,
  MAX_BACKGROUND_IN_FLIGHT,
  MAX_IN_FLIGHT,
  RpcQueue,
  createDeltaPoller,
  openWorkspaceFile,
  type DeltaPollParams,
  type DeltaPollResult,
  type DeltaPoller,
} from "../shared/bridge";
import { SafeAnsiLog } from "../shared/safe-ansi";
import { useAgyHostContext } from "../shared/theme";
import {
  isCockpitFocusTab,
  normalizeCommands,
  normalizeDevices,
  normalizeLockState,
  normalizeSourceFilter,
  normalizeSpoolers,
  parseCockpitPayload,
  parseDepsCheckResult,
  parseInstalledLibsResult,
  parseLogTailResult,
  parseManageWorkspacesResult,
  parseProjectContextResult,
  parseSavePrefsResult,
  parseSerialActionSession,
  parseSerialStatusSessions,
  type CockpitAppProps,
  type CockpitCommandRecord,
  type CockpitDepsCheckResult,
  type CockpitFocusTab,
  type CockpitInstalledLibsResult,
  type CockpitLockState,
  type CockpitLogDrawerState,
  type CockpitPrefs,
  type CockpitProjectContext,
  type CockpitProjectContextResult,
  type CockpitSerialDevice,
  type CockpitSerialSession,
  type CockpitSourceFilter,
  type CockpitSpoolerState,
  type CockpitTaskRecord,
} from "./types";

const MAX_BUFFERED_LOG_LINES = 500;
const LIVE_TAIL_MAX_LINES = 30;
const APP_INFO = { name: "PIO Workbench", version: "1.0.0" } as const;

interface TaskLogBuffer {
  lines: string[];
  cursor: number;
}

interface SelectableTaskTarget {
  command: CockpitCommandRecord;
  task: CockpitTaskRecord | null;
  targetId: string;
}

const INITIAL_DRAWER_STATE: CockpitLogDrawerState = {
  open: false,
  loading: false,
  logPath: null,
  text: "",
  bytesReturned: 0,
  truncated: false,
  error: null,
};

function extractToolErrorMessage(
  result: CallToolResult | undefined,
  fallback: string,
): string {
  if (!result) {
    return fallback;
  }
  const structured = result.structuredContent as
    | { message?: unknown }
    | undefined;
  if (
    structured &&
    typeof structured.message === "string" &&
    structured.message.trim().length > 0
  ) {
    return structured.message;
  }
  const textBlock = result.content?.find((block) => block.type === "text");
  if (
    textBlock &&
    textBlock.type === "text" &&
    textBlock.text.trim().length > 0
  ) {
    return textBlock.text;
  }
  return fallback;
}

function getStatusBadgeClass(status: string): string {
  switch (status) {
    case "success":
      return "agy-badge--success";
    case "error":
      return "agy-badge--danger";
    case "running":
      return "agy-badge--info";
    case "terminated":
      return "agy-badge--warning";
    default:
      return "";
  }
}

function formatShortTime(timestamp: number): string {
  if (!Number.isFinite(timestamp) || timestamp <= 0) {
    return "";
  }
  try {
    return new Date(timestamp).toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
  } catch {
    return "";
  }
}

function collectTaskTargets(
  commands: CockpitCommandRecord[],
): SelectableTaskTarget[] {
  const targets: SelectableTaskTarget[] = [];
  for (const command of commands) {
    if (command.tasks.length > 0) {
      for (const task of command.tasks) {
        targets.push({ command, task, targetId: task.taskId });
      }
    } else {
      targets.push({ command, task: null, targetId: command.id });
    }
  }
  return targets;
}

function resolveTaskSelection(
  commands: CockpitCommandRecord[],
  currentSelectedId: string | null,
  explicitTaskId: string | undefined,
  autoTrack: boolean,
  prevTopCommandId: string | null,
): string | null {
  if (explicitTaskId && explicitTaskId.trim().length > 0) {
    return explicitTaskId;
  }

  const targets = collectTaskTargets(commands);
  if (targets.length === 0) {
    return currentSelectedId;
  }

  const nextTopCommandId = commands[0]?.id ?? null;
  if (
    autoTrack &&
    nextTopCommandId !== null &&
    prevTopCommandId !== null &&
    nextTopCommandId !== prevTopCommandId
  ) {
    return targets[0].targetId;
  }

  if (
    currentSelectedId &&
    targets.some((target) => target.targetId === currentSelectedId)
  ) {
    return currentSelectedId;
  }

  return targets[0].targetId;
}

function formatWorkspaceLabel(dir: string): string {
  const normalized = dir.replace(/\\/g, "/").replace(/\/+$/, "");
  const parts = normalized.split("/");
  const base = parts[parts.length - 1];
  return base && base.length > 0 ? `${base} (${dir})` : dir;
}

/**
 * Interactive PIO Workbench Cockpit MVP component.
 *
 * @param props - Optional transport, resize, and polling cadence overrides for tests.
 * @returns Responsive Antigravity Cockpit application shell.
 */
export function CockpitApp(props: CockpitAppProps = {}): JSX.Element {
  const {
    app,
    isConnected,
    error: hostError,
    toolInput,
    toolResult,
    toolCancelledReason,
    isGlobalSurface,
  } = useAgyHostContext({
    appInfo: APP_INFO,
    capabilities: {},
    autoResize: props.autoResize,
    transport: props.transport,
  });

  const queue = useMemo(
    () =>
      new RpcQueue({
        maxInFlight: MAX_IN_FLIGHT,
        maxBackground: MAX_BACKGROUND_IN_FLIGHT,
      }),
    [],
  );

  const [activeTab, setActiveTab] = useState<CockpitFocusTab>("tasks");
  const [activeProjectDir, setActiveProjectDir] = useState<string | null>(null);
  const [workspaces, setWorkspaces] = useState<string[]>([]);
  const [devices, setDevices] = useState<CockpitSerialDevice[]>([]);
  const [commands, setCommands] = useState<CockpitCommandRecord[]>([]);
  const [spoolers, setSpoolers] = useState<Record<string, CockpitSpoolerState>>(
    {},
  );
  const [lockState, setLockState] = useState<CockpitLockState>({
    isLocked: false,
  });
  const [prefs, setPrefs] = useState<CockpitPrefs>({});
  const [projectContext, setProjectContext] = useState<
    CockpitProjectContext | undefined
  >(undefined);
  const [revision, setRevision] = useState<number>(0);
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const [taskLogs, setTaskLogs] = useState<Record<string, TaskLogBuffer>>({});
  const [drawer, setDrawer] =
    useState<CockpitLogDrawerState>(INITIAL_DRAWER_STATE);
  const [isHydrating, setIsHydrating] = useState<boolean>(false);
  const [isRefreshing, setIsRefreshing] = useState<boolean>(false);
  const [isSavingPrefs, setIsSavingPrefs] = useState<boolean>(false);
  const [isOpeningLog, setIsOpeningLog] = useState<boolean>(false);
  const [logOpenNotice, setLogOpenNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  // Full Cockpit controls state (workspaces, command launcher, serial sessions, config/deps).
  const [showAddWorkspace, setShowAddWorkspace] = useState<boolean>(false);
  const [newWorkspacePath, setNewWorkspacePath] = useState<string>("");
  const [isManagingWorkspace, setIsManagingWorkspace] = useState<boolean>(false);
  const [selectedEnv, setSelectedEnv] = useState<string>("");
  const [selectedPort, setSelectedPort] = useState<string>("");
  const [runningLauncherAction, setRunningLauncherAction] = useState<string | null>(null);
  const [launcherNotice, setLauncherNotice] = useState<string | null>(null);
  const [isReleasingLock, setIsReleasingLock] = useState<boolean>(false);
  const [serialSessions, setSerialSessions] = useState<CockpitSerialSession[]>([]);
  const [serialBusyKey, setSerialBusyKey] = useState<string | null>(null);
  const [configBusyAction, setConfigBusyAction] = useState<string | null>(null);
  const [projectContextDetails, setProjectContextDetails] = useState<
    CockpitProjectContextResult | undefined
  >(undefined);
  const [depsCheckResult, setDepsCheckResult] = useState<
    CockpitDepsCheckResult | undefined
  >(undefined);
  const [installedLibsResult, setInstalledLibsResult] = useState<
    CockpitInstalledLibsResult | undefined
  >(undefined);

  // Refs for race-free async callbacks, poller closures, and StrictMode idempotency.
  const isMountedRef = useRef<boolean>(false);
  const initialHydrationStartedRef = useRef<boolean>(false);
  const pollerRef = useRef<DeltaPoller | null>(null);
  const revisionRef = useRef<number>(-1);
  const activeProjectDirRef = useRef<string | null>(null);
  const selectedTaskIdRef = useRef<string | null>(null);
  const commandsRef = useRef<CockpitCommandRecord[]>([]);
  const prefsRef = useRef<CockpitPrefs>({});
  const projectContextRef = useRef<CockpitProjectContext | undefined>(
    undefined,
  );
  const lastWorkspaceDirRef = useRef<string | undefined>(undefined);
  const taskLogsRef = useRef<Record<string, TaskLogBuffer>>({});
  const inFlightPolledTaskIdRef = useRef<string | undefined>(undefined);
  const lastProcessedToolResultRef = useRef<unknown>(undefined);
  const lastProcessedToolInputRef = useRef<unknown>(undefined);

  activeProjectDirRef.current = activeProjectDir;
  selectedTaskIdRef.current = selectedTaskId;
  commandsRef.current = commands;
  prefsRef.current = prefs;
  projectContextRef.current = projectContext;
  taskLogsRef.current = taskLogs;

  const autoTrack = prefs.autoTrack ?? true;
  const sourceFilter: CockpitSourceFilter = normalizeSourceFilter(
    prefs.sourceFilter,
  );

  const applyHydrationPayload = useCallback(
    (
      raw: unknown,
      options: {
        source: "snapshot" | "toolResult";
        forceApply?: boolean;
      },
    ) => {
      const payload = parseCockpitPayload(raw);
      if (!payload) {
        return;
      }

      const incomingRev = payload.revision ?? 0;
      const prevRev = revisionRef.current;
      const shouldApplyCoreState =
        options.source === "toolResult" ||
        options.forceApply === true ||
        prevRev < 0 ||
        incomingRev > prevRev;

      if (payload.projectContext !== undefined) {
        if (
          shouldApplyCoreState ||
          payload.projectContext.projectDir === activeProjectDirRef.current
        ) {
          projectContextRef.current = payload.projectContext;
          setProjectContext(payload.projectContext);
        }
      } else if (options.forceApply && options.source === "snapshot") {
        projectContextRef.current = undefined;
        setProjectContext(undefined);
      } else if (
        shouldApplyCoreState &&
        payload.hasActiveProjectDir &&
        payload.activeProjectDir !== projectContextRef.current?.projectDir
      ) {
        projectContextRef.current = undefined;
        setProjectContext(undefined);
      }

      if (!shouldApplyCoreState) {
        return;
      }

      revisionRef.current = incomingRev;
      setRevision(incomingRev);

      if (payload.hasActiveProjectDir) {
        const changedDir =
          payload.activeProjectDir !== activeProjectDirRef.current;
        activeProjectDirRef.current = payload.activeProjectDir;
        setActiveProjectDir(payload.activeProjectDir);
        if (changedDir) {
          setProjectContextDetails(undefined);
          setDepsCheckResult(undefined);
          setInstalledLibsResult(undefined);
        }
      }

      if (payload.workspaces !== undefined) {
        setWorkspaces(payload.workspaces);
      }
      if (payload.devices !== undefined) {
        setDevices(payload.devices);
      }
      if (payload.spoolers !== undefined) {
        setSpoolers(payload.spoolers);
      }
      if (payload.lockState !== undefined) {
        setLockState(payload.lockState);
      }

      const nextPrefs = payload.prefs ?? prefsRef.current;
      if (payload.prefs !== undefined) {
        prefsRef.current = payload.prefs;
        setPrefs(payload.prefs);
      }

      const nextAutoTrack = nextPrefs.autoTrack ?? true;
      if (payload.commands !== undefined) {
        const prevTop = commandsRef.current[0]?.id ?? null;
        commandsRef.current = payload.commands;
        setCommands(payload.commands);

        const nextSelected = resolveTaskSelection(
          payload.commands,
          options.forceApply ? null : selectedTaskIdRef.current,
          payload.taskId,
          nextAutoTrack,
          prevTop,
        );
        selectedTaskIdRef.current = nextSelected;
        setSelectedTaskId(nextSelected);
      } else if (payload.taskId) {
        selectedTaskIdRef.current = payload.taskId;
        setSelectedTaskId(payload.taskId);
      }

      if (payload.focus) {
        setActiveTab(payload.focus);
      }
    },
    [],
  );

  const fetchSerialStatus = useCallback(
    async (
      projectDir?: string | null,
      options: { interactive?: boolean } = {},
    ): Promise<void> => {
      if (!app) {
        return;
      }
      const args: Record<string, unknown> = { action: "status" };
      if (projectDir && projectDir.trim().length > 0) {
        args.projectDir = projectDir;
      }
      try {
        const invoke = () =>
          app.callServerTool({
            name: "pio_serial_monitor",
            arguments: args,
          });
        const res = options.interactive
          ? await queue.enqueueInteractive(invoke)
          : await queue.enqueueBackground(invoke);
        if (!isMountedRef.current || res.isError) {
          return;
        }
        const parsed = parseSerialStatusSessions(res.structuredContent);
        if (parsed !== null) {
          setSerialSessions(parsed);
        }
      } catch {
        // Non-fatal background refresh; leave existing sessions intact.
      }
    },
    [app, queue],
  );

  const fetchSnapshot = useCallback(
    async (
      args: { projectDir?: string },
      options: {
        isInitial?: boolean;
        forceApply?: boolean;
        preserveActionError?: boolean;
      } = {},
    ): Promise<void> => {
      if (!app) {
        return;
      }
      if (options.isInitial) {
        setIsHydrating(true);
      } else {
        setIsRefreshing(true);
      }
      try {
        const res = await queue.enqueueInteractive(() =>
          app.callServerTool({
            name: "pio_app_snapshot",
            arguments: args,
          }),
        );
        if (!isMountedRef.current) {
          return;
        }
        if (res.isError) {
          if (!options.preserveActionError) {
            setActionError(
              extractToolErrorMessage(
                res,
                "Failed to load workbench snapshot.",
              ),
            );
          }
          return;
        }
        if (!options.preserveActionError) {
          setActionError(null);
        }
        applyHydrationPayload(res.structuredContent, {
          source: "snapshot",
          forceApply: options.forceApply,
        });
        const parsed = parseCockpitPayload(res.structuredContent);
        const targetDir =
          parsed?.activeProjectDir ??
          args.projectDir ??
          activeProjectDirRef.current;
        void fetchSerialStatus(targetDir, { interactive: false });
        pollerRef.current?.notifyActivity();
      } catch (err) {
        if (!isMountedRef.current) {
          return;
        }
        if (!options.preserveActionError) {
          setActionError(
            err instanceof Error
              ? err.message
              : "Failed to load workbench snapshot.",
          );
        }
      } finally {
        if (isMountedRef.current) {
          if (options.isInitial) {
            setIsHydrating(false);
          } else {
            setIsRefreshing(false);
          }
        }
      }
    },
    [app, applyHydrationPayload, fetchSerialStatus, queue],
  );

  const handleDelta = useCallback((delta: DeltaPollResult) => {
    if (!isMountedRef.current) {
      return;
    }

    const polledTaskId = inFlightPolledTaskIdRef.current;

    if (delta.revision > revisionRef.current) {
      revisionRef.current = delta.revision;
      setRevision(delta.revision);
    }

    if (delta.unchanged) {
      return;
    }

    const currentAutoTrack = prefsRef.current.autoTrack ?? true;

    if (Array.isArray(delta.workspaces)) {
      setWorkspaces(delta.workspaces);
    }

    if (
      typeof delta.lastWorkspaceDir === "string" &&
      delta.lastWorkspaceDir.trim().length > 0
    ) {
      const nextLastWs = delta.lastWorkspaceDir;
      const prevLastWs = lastWorkspaceDirRef.current;
      lastWorkspaceDirRef.current = nextLastWs;
      if (
        currentAutoTrack &&
        (delta.dirty?.workspaces || nextLastWs !== prevLastWs) &&
        nextLastWs !== activeProjectDirRef.current
      ) {
        activeProjectDirRef.current = nextLastWs;
        setActiveProjectDir(nextLastWs);
        if (nextLastWs !== projectContextRef.current?.projectDir) {
          projectContextRef.current = undefined;
          setProjectContext(undefined);
        }
      }
    }

    if (Array.isArray(delta.devices)) {
      setDevices(normalizeDevices(delta.devices));
    }

    if (delta.spoolers && typeof delta.spoolers === "object") {
      setSpoolers(normalizeSpoolers(delta.spoolers));
    }

    if (delta.lockState && typeof delta.lockState === "object") {
      const normalizedLock = normalizeLockState(delta.lockState);
      if (normalizedLock) {
        setLockState(normalizedLock);
      }
    }

    if (Array.isArray(delta.commands)) {
      const normalizedCommands = normalizeCommands(delta.commands);
      const prevTop = commandsRef.current[0]?.id ?? null;
      commandsRef.current = normalizedCommands;
      setCommands(normalizedCommands);

      const nextSelected = resolveTaskSelection(
        normalizedCommands,
        selectedTaskIdRef.current,
        undefined,
        currentAutoTrack,
        prevTop,
      );
      if (nextSelected !== selectedTaskIdRef.current) {
        selectedTaskIdRef.current = nextSelected;
        setSelectedTaskId(nextSelected);
      }
    }

    if (
      polledTaskId &&
      (Array.isArray(delta.buildLogDelta) ||
        typeof delta.nextLogCursor === "number")
    ) {
      const appended = Array.isArray(delta.buildLogDelta)
        ? delta.buildLogDelta.filter(
            (line): line is string => typeof line === "string",
          )
        : [];
      const nextCursor =
        typeof delta.nextLogCursor === "number" ? delta.nextLogCursor : undefined;

      setTaskLogs((prev) => {
        const existing = prev[polledTaskId] ?? { lines: [], cursor: 0 };
        const combined =
          appended.length > 0
            ? [...existing.lines, ...appended].slice(-MAX_BUFFERED_LOG_LINES)
            : existing.lines;
        return {
          ...prev,
          [polledTaskId]: {
            lines: combined,
            cursor: nextCursor ?? existing.cursor,
          },
        };
      });
    }
  }, []);

  // React to streaming `toolInput` focus hints before `toolResult` arrives.
  useEffect(() => {
    if (!toolInput || toolInput === lastProcessedToolInputRef.current) {
      return;
    }
    lastProcessedToolInputRef.current = toolInput;
    const args = toolInput.arguments as Record<string, unknown> | undefined;
    if (args && isCockpitFocusTab(args.focus)) {
      setActiveTab(args.focus);
    }
    if (
      args &&
      typeof args.taskId === "string" &&
      args.taskId.trim().length > 0
    ) {
      selectedTaskIdRef.current = args.taskId;
      setSelectedTaskId(args.taskId);
    }
  }, [toolInput]);

  // React to `ontoolresult` pushes from `pio_workbench({ projectDir, focus, taskId })`.
  useEffect(() => {
    if (!toolResult || toolResult === lastProcessedToolResultRef.current) {
      return;
    }
    lastProcessedToolResultRef.current = toolResult;

    if (toolResult.isError) {
      setActionError(
        extractToolErrorMessage(toolResult, "Workbench tool returned an error."),
      );
      return;
    }

    setActionError(null);
    applyHydrationPayload(toolResult.structuredContent, {
      source: "toolResult",
    });
    pollerRef.current?.notifyActivity();
  }, [applyHydrationPayload, toolResult]);

  // Initialize single-flight hydration and background delta polling upon connection.
  useEffect(() => {
    isMountedRef.current = true;

    if (!app || !isConnected) {
      return () => {
        isMountedRef.current = false;
      };
    }

    if (!pollerRef.current) {
      const poller = createDeltaPoller({
        app,
        queue,
        activeIntervalMs:
          props.pollActiveIntervalMs ?? ACTIVE_POLL_INTERVAL_MS,
        idleIntervalMs: props.pollIdleIntervalMs ?? IDLE_POLL_INTERVAL_MS,
        getParams: (): DeltaPollParams => {
          const taskId = selectedTaskIdRef.current ?? undefined;
          const cursor = taskId
            ? (taskLogsRef.current[taskId]?.cursor ?? 0)
            : undefined;
          inFlightPolledTaskIdRef.current = taskId;
          return {
            ...(activeProjectDirRef.current
              ? { projectDir: activeProjectDirRef.current }
              : {}),
            sinceRevision: Math.max(0, revisionRef.current),
            ...(taskId ? { activeTaskId: taskId } : {}),
            ...(taskId ? { logCursor: cursor } : {}),
          };
        },
        onDelta: handleDelta,
      });
      pollerRef.current = poller;
    }

    if (!initialHydrationStartedRef.current) {
      initialHydrationStartedRef.current = true;
      void fetchSnapshot({}, { isInitial: true }).finally(() => {
        if (isMountedRef.current) {
          pollerRef.current?.start();
        }
      });
    } else {
      pollerRef.current.start();
    }

    return () => {
      isMountedRef.current = false;
      pollerRef.current?.stop();
    };
  }, [
    app,
    fetchSnapshot,
    handleDelta,
    isConnected,
    props.pollActiveIntervalMs,
    props.pollIdleIntervalMs,
    queue,
  ]);

  const workspaceOptions = useMemo(() => {
    const unique = new Set<string>(workspaces);
    if (activeProjectDir && activeProjectDir.trim().length > 0) {
      unique.add(activeProjectDir);
    }
    return Array.from(unique);
  }, [activeProjectDir, workspaces]);

  const filteredCommands = useMemo(() => {
    if (sourceFilter === "all") {
      return commands;
    }
    return commands.filter((cmd) => cmd.source === sourceFilter);
  }, [commands, sourceFilter]);

  const activeSelection = useMemo(() => {
    const allTargets = collectTaskTargets(commands);
    if (selectedTaskId) {
      const match = allTargets.find(
        (target) => target.targetId === selectedTaskId,
      );
      if (match) {
        return match;
      }
    }
    const filteredTargets = collectTaskTargets(filteredCommands);
    return filteredTargets[0] ?? allTargets[0] ?? null;
  }, [commands, filteredCommands, selectedTaskId]);

  const selectedCommand = activeSelection?.command ?? null;
  const selectedTask = activeSelection?.task ?? null;
  const effectiveTaskId =
    selectedTask?.taskId ?? selectedCommand?.id ?? selectedTaskId;
  const selectedLogPath = selectedTask?.logPaths?.[0];
  const activeLogText = effectiveTaskId
    ? (taskLogs[effectiveTaskId]?.lines.join("\n") ?? "")
    : "";

  const persistPrefsAndRefresh = useCallback(
    async (
      patch: {
        activeWorkspace?: string;
        autoTrack?: boolean;
        sourceFilter?: CockpitSourceFilter;
      },
      targetProjectDir: string | null,
    ) => {
      if (!app) {
        return;
      }
      setIsSavingPrefs(true);
      setActionError(null);
      try {
        const saveRes = await queue.enqueueInteractive(() =>
          app.callServerTool({
            name: "pio_app_save_prefs",
            arguments: patch,
          }),
        );
        if (!isMountedRef.current) {
          return;
        }
        if (saveRes.isError) {
          setActionError(
            extractToolErrorMessage(saveRes, "Failed to save UI preferences."),
          );
          return;
        }

        const parsed = parseSavePrefsResult(saveRes.structuredContent);
        if (parsed) {
          prefsRef.current = parsed.prefs;
          setPrefs(parsed.prefs);
        } else {
          const merged = { ...prefsRef.current, ...patch };
          prefsRef.current = merged;
          setPrefs(merged);
        }

        if (patch.activeWorkspace !== undefined) {
          activeProjectDirRef.current = patch.activeWorkspace;
          setActiveProjectDir(patch.activeWorkspace);
          selectedTaskIdRef.current = null;
          setSelectedTaskId(null);
          setDrawer(INITIAL_DRAWER_STATE);
          setLogOpenNotice(null);
        }

        await fetchSnapshot(
          targetProjectDir ? { projectDir: targetProjectDir } : {},
          { forceApply: patch.activeWorkspace !== undefined },
        );
      } catch (err) {
        if (!isMountedRef.current) {
          return;
        }
        setActionError(
          err instanceof Error ? err.message : "Failed to save UI preferences.",
        );
      } finally {
        if (isMountedRef.current) {
          setIsSavingPrefs(false);
        }
      }
    },
    [app, fetchSnapshot, queue],
  );

  const handleWorkspaceChange = (event: ChangeEvent<HTMLSelectElement>) => {
    const nextWorkspace = event.target.value;
    if (!nextWorkspace) {
      return;
    }
    void persistPrefsAndRefresh(
      { activeWorkspace: nextWorkspace },
      nextWorkspace,
    );
  };

  const handleAutoTrackToggle = (event: ChangeEvent<HTMLInputElement>) => {
    const nextAutoTrack = event.target.checked;
    setPrefs((prev) => ({ ...prev, autoTrack: nextAutoTrack }));
    void persistPrefsAndRefresh(
      { autoTrack: nextAutoTrack },
      activeProjectDir,
    );
  };

  const handleSourceFilterChange = (event: ChangeEvent<HTMLSelectElement>) => {
    const nextFilter = normalizeSourceFilter(event.target.value);
    setPrefs((prev) => ({ ...prev, sourceFilter: nextFilter }));
    void persistPrefsAndRefresh(
      { sourceFilter: nextFilter },
      activeProjectDir,
    );
  };

  const handleRefresh = () => {
    void fetchSnapshot(
      activeProjectDir ? { projectDir: activeProjectDir } : {},
      { forceApply: true },
    );
  };

  const handleSelectTask = (taskTargetId: string) => {
    selectedTaskIdRef.current = taskTargetId;
    setSelectedTaskId(taskTargetId);
    setLogOpenNotice(null);
    pollerRef.current?.notifyActivity();
  };

  const readTailIntoDrawer = useCallback(
    async (params: {
      taskId?: string;
      commandId?: string;
      projectDir?: string;
      logPath?: string;
    }) => {
      if (!app) {
        return;
      }
      setDrawer({
        open: true,
        loading: true,
        taskId: params.taskId,
        commandId: params.commandId,
        requestedLogPath: params.logPath,
        logPath: params.logPath ?? null,
        text: "",
        bytesReturned: 0,
        truncated: false,
        error: null,
      });

      const args: Record<string, unknown> = {};
      if (params.taskId) args.taskId = params.taskId;
      if (params.commandId) args.commandId = params.commandId;
      if (params.projectDir) args.projectDir = params.projectDir;
      if (params.logPath) args.logPath = params.logPath;

      try {
        const res = await queue.enqueueInteractive(() =>
          app.callServerTool({
            name: "pio_app_read_log_tail",
            arguments: args,
          }),
        );
        if (!isMountedRef.current) {
          return;
        }
        if (res.isError) {
          setDrawer((prev) => ({
            ...prev,
            loading: false,
            error: extractToolErrorMessage(
              res,
              "Unable to read log tail from server.",
            ),
          }));
          return;
        }
        const parsed = parseLogTailResult(res.structuredContent);
        if (!parsed) {
          setDrawer((prev) => ({
            ...prev,
            loading: false,
            error: "Unexpected log tail payload from server.",
          }));
          return;
        }
        setDrawer((prev) => ({
          ...prev,
          open: true,
          loading: false,
          logPath: parsed.logPath,
          text: parsed.text,
          bytesReturned: parsed.bytesReturned,
          truncated: parsed.truncated,
          error: null,
        }));
      } catch (err) {
        if (!isMountedRef.current) {
          return;
        }
        setDrawer((prev) => ({
          ...prev,
          loading: false,
          error:
            err instanceof Error
              ? err.message
              : "Unable to read log tail from server.",
        }));
      }
    },
    [app, queue],
  );

  const handleOpenFullLog = async () => {
    if (!app || (!effectiveTaskId && !selectedLogPath)) {
      return;
    }
    setIsOpeningLog(true);
    setLogOpenNotice(null);
    setActionError(null);
    try {
      if (selectedLogPath) {
        const opened = await openWorkspaceFile(app, selectedLogPath);
        if (!isMountedRef.current) {
          return;
        }
        if (opened) {
          setLogOpenNotice("Opened log in side pane.");
          return;
        }
      }

      await readTailIntoDrawer({
        taskId: selectedTask?.taskId,
        commandId: selectedCommand?.id,
        projectDir: activeProjectDir ?? undefined,
        logPath: selectedLogPath,
      });
    } finally {
      if (isMountedRef.current) {
        setIsOpeningLog(false);
      }
    }
  };

  const spoolerEntries = Object.entries(spoolers);
  const canOpenFullLog = Boolean(effectiveTaskId || selectedLogPath);

  const availableEnvs = useMemo(
    () => projectContext?.environments ?? [],
    [projectContext?.environments],
  );
  const effectiveEnv =
    selectedEnv && availableEnvs.includes(selectedEnv)
      ? selectedEnv
      : (projectContext?.defaultEnvironment ?? availableEnvs[0] ?? "");
  const effectivePort =
    selectedPort && devices.some((d) => d.port === selectedPort)
      ? selectedPort
      : (devices[0]?.port ?? "");

  const selectedTaskStatus = selectedTask?.status ?? selectedCommand?.status;
  const isSelectedTaskRunning =
    Boolean(effectiveTaskId) && selectedTaskStatus === "running";

  const handleAddWorkspaceSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const dir = newWorkspacePath.trim();
    if (!app || !dir) {
      return;
    }
    setIsManagingWorkspace(true);
    setActionError(null);
    try {
      const res = await queue.enqueueInteractive(() =>
        app.callServerTool({
          name: "pio_app_manage_workspaces",
          arguments: { action: "add", dir },
        }),
      );
      if (!isMountedRef.current) {
        return;
      }
      if (res.isError) {
        setActionError(
          extractToolErrorMessage(res, "Failed to add workspace."),
        );
        return;
      }

      const parsed = parseManageWorkspacesResult(res.structuredContent);
      const nextDir = parsed?.activeProjectDir ?? dir;
      if (parsed) {
        setWorkspaces(parsed.workspaces);
        if (parsed.prefs) {
          prefsRef.current = parsed.prefs;
          setPrefs(parsed.prefs);
        }
      }
      activeProjectDirRef.current = nextDir;
      setActiveProjectDir(nextDir);
      selectedTaskIdRef.current = null;
      setSelectedTaskId(null);
      setDrawer(INITIAL_DRAWER_STATE);
      setLogOpenNotice(null);
      setProjectContextDetails(undefined);
      setDepsCheckResult(undefined);
      setInstalledLibsResult(undefined);
      setNewWorkspacePath("");
      setShowAddWorkspace(false);

      await fetchSnapshot(nextDir ? { projectDir: nextDir } : {}, {
        forceApply: true,
      });
      pollerRef.current?.notifyActivity();
    } catch (err) {
      if (!isMountedRef.current) {
        return;
      }
      setActionError(
        err instanceof Error ? err.message : "Failed to add workspace.",
      );
    } finally {
      if (isMountedRef.current) {
        setIsManagingWorkspace(false);
      }
    }
  };

  const handleRemoveWorkspace = async () => {
    if (!app || !activeProjectDir) {
      return;
    }
    setIsManagingWorkspace(true);
    setActionError(null);
    try {
      const res = await queue.enqueueInteractive(() =>
        app.callServerTool({
          name: "pio_app_manage_workspaces",
          arguments: { action: "remove", dir: activeProjectDir },
        }),
      );
      if (!isMountedRef.current) {
        return;
      }
      if (res.isError) {
        setActionError(
          extractToolErrorMessage(res, "Failed to remove workspace."),
        );
        return;
      }

      const parsed = parseManageWorkspacesResult(res.structuredContent);
      const nextDir = parsed ? parsed.activeProjectDir : null;
      if (parsed) {
        setWorkspaces(parsed.workspaces);
        if (parsed.prefs) {
          prefsRef.current = parsed.prefs;
          setPrefs(parsed.prefs);
        }
      }
      activeProjectDirRef.current = nextDir;
      setActiveProjectDir(nextDir);
      selectedTaskIdRef.current = null;
      setSelectedTaskId(null);
      setDrawer(INITIAL_DRAWER_STATE);
      setLogOpenNotice(null);
      setProjectContextDetails(undefined);
      setDepsCheckResult(undefined);
      setInstalledLibsResult(undefined);

      await fetchSnapshot(nextDir ? { projectDir: nextDir } : {}, {
        forceApply: true,
      });
      pollerRef.current?.notifyActivity();
    } catch (err) {
      if (!isMountedRef.current) {
        return;
      }
      setActionError(
        err instanceof Error ? err.message : "Failed to remove workspace.",
      );
    } finally {
      if (isMountedRef.current) {
        setIsManagingWorkspace(false);
      }
    }
  };

  const runLauncherCommand = async (
    toolName:
      | "pio_build"
      | "pio_clean"
      | "pio_check"
      | "pio_test"
      | "pio_flash",
    label: string,
  ) => {
    if (!app || !activeProjectDir) {
      return;
    }
    setRunningLauncherAction(label);
    setLauncherNotice(null);
    setActionError(null);
    let hadError = false;
    const args: Record<string, unknown> = {
      projectDir: activeProjectDir,
      ...(effectiveEnv ? { environment: effectiveEnv } : {}),
    };
    if (toolName === "pio_flash" && effectivePort) {
      args.port = effectivePort;
    }

    try {
      const res = await queue.enqueueInteractive(() =>
        app.callServerTool({
          name: toolName,
          arguments: args,
        }),
      );
      if (!isMountedRef.current) {
        return;
      }
      if (res.isError) {
        hadError = true;
        setActionError(
          extractToolErrorMessage(res, `${label} command failed.`),
        );
      } else {
        setLauncherNotice(`${label} finished.`);
      }
      await fetchSnapshot(
        activeProjectDir ? { projectDir: activeProjectDir } : {},
        { forceApply: true, preserveActionError: hadError },
      );
      pollerRef.current?.notifyActivity();
    } catch (err) {
      if (!isMountedRef.current) {
        return;
      }
      setActionError(
        err instanceof Error ? err.message : `${label} command failed.`,
      );
    } finally {
      if (isMountedRef.current) {
        setRunningLauncherAction(null);
      }
    }
  };

  const handleCancelRunningTask = async () => {
    if (!app || !effectiveTaskId) {
      return;
    }
    setRunningLauncherAction("Cancel");
    setActionError(null);
    let hadError = false;
    try {
      const res = await queue.enqueueInteractive(() =>
        app.callServerTool({
          name: "pio_task_control",
          arguments: {
            action: "cancel_task",
            taskId: effectiveTaskId,
            ...(activeProjectDir ? { projectDir: activeProjectDir } : {}),
          },
        }),
      );
      if (!isMountedRef.current) {
        return;
      }
      if (res.isError) {
        hadError = true;
        setActionError(
          extractToolErrorMessage(res, "Failed to cancel running task."),
        );
      } else {
        setLauncherNotice(`Cancelled ${effectiveTaskId}.`);
      }
      await fetchSnapshot(
        activeProjectDir ? { projectDir: activeProjectDir } : {},
        { forceApply: true, preserveActionError: hadError },
      );
      pollerRef.current?.notifyActivity();
    } catch (err) {
      if (!isMountedRef.current) {
        return;
      }
      setActionError(
        err instanceof Error ? err.message : "Failed to cancel running task.",
      );
    } finally {
      if (isMountedRef.current) {
        setRunningLauncherAction(null);
      }
    }
  };

  const handleReleaseLock = async () => {
    if (!app || !lockState.isLocked) {
      return;
    }
    setIsReleasingLock(true);
    setActionError(null);
    let hadError = false;
    try {
      const res = await queue.enqueueInteractive(() =>
        app.callServerTool({
          name: "pio_task_control",
          arguments: {
            action: "release_lock",
            ...(lockState.sessionId ? { sessionId: lockState.sessionId } : {}),
            ...(activeProjectDir ? { projectDir: activeProjectDir } : {}),
          },
        }),
      );
      if (!isMountedRef.current) {
        return;
      }
      if (res.isError) {
        hadError = true;
        setActionError(
          extractToolErrorMessage(res, "Failed to release hardware lock."),
        );
      }
      await fetchSnapshot(
        activeProjectDir ? { projectDir: activeProjectDir } : {},
        { forceApply: true, preserveActionError: hadError },
      );
      pollerRef.current?.notifyActivity();
    } catch (err) {
      if (!isMountedRef.current) {
        return;
      }
      setActionError(
        err instanceof Error ? err.message : "Failed to release hardware lock.",
      );
    } finally {
      if (isMountedRef.current) {
        setIsReleasingLock(false);
      }
    }
  };

  const handleStartSerial = async (port: string) => {
    if (!app || !activeProjectDir) {
      return;
    }
    setSerialBusyKey(port);
    setActionError(null);
    try {
      const res = await queue.enqueueInteractive(() =>
        app.callServerTool({
          name: "pio_serial_monitor",
          arguments: {
            action: "start",
            projectDir: activeProjectDir,
            port,
          },
        }),
      );
      if (!isMountedRef.current) {
        return;
      }
      if (res.isError) {
        setActionError(
          extractToolErrorMessage(
            res,
            `Failed to start serial monitor on ${port}.`,
          ),
        );
        return;
      }
      const started = parseSerialActionSession(res.structuredContent);
      if (started) {
        setSerialSessions((prev) => [
          started,
          ...prev.filter((item) => item.sessionId !== started.sessionId),
        ]);
      }
      await fetchSerialStatus(activeProjectDir, { interactive: true });
      await fetchSnapshot({ projectDir: activeProjectDir }, { forceApply: true });
      pollerRef.current?.notifyActivity();
    } catch (err) {
      if (!isMountedRef.current) {
        return;
      }
      setActionError(
        err instanceof Error
          ? err.message
          : `Failed to start serial monitor on ${port}.`,
      );
    } finally {
      if (isMountedRef.current) {
        setSerialBusyKey(null);
      }
    }
  };

  const handleStopSerial = async (sessionId: string) => {
    if (!app || !sessionId) {
      return;
    }
    setSerialBusyKey(sessionId);
    setActionError(null);
    try {
      const res = await queue.enqueueInteractive(() =>
        app.callServerTool({
          name: "pio_serial_monitor",
          arguments: {
            action: "stop",
            sessionId,
          },
        }),
      );
      if (!isMountedRef.current) {
        return;
      }
      if (res.isError) {
        setActionError(
          extractToolErrorMessage(
            res,
            `Failed to stop serial session ${sessionId}.`,
          ),
        );
        return;
      }
      const stopped = parseSerialActionSession(res.structuredContent);
      if (stopped) {
        setSerialSessions((prev) =>
          prev.map((item) =>
            item.sessionId === stopped.sessionId ? stopped : item,
          ),
        );
      }
      await fetchSerialStatus(activeProjectDir, { interactive: true });
      await fetchSnapshot(
        activeProjectDir ? { projectDir: activeProjectDir } : {},
        { forceApply: true },
      );
      pollerRef.current?.notifyActivity();
    } catch (err) {
      if (!isMountedRef.current) {
        return;
      }
      setActionError(
        err instanceof Error
          ? err.message
          : `Failed to stop serial session ${sessionId}.`,
      );
    } finally {
      if (isMountedRef.current) {
        setSerialBusyKey(null);
      }
    }
  };

  const handleInspectSpoolLog = async (
    spoolLogPath: string,
    projectDir?: string,
  ) => {
    if (!app || !spoolLogPath) {
      return;
    }
    setIsOpeningLog(true);
    setLogOpenNotice(null);
    setActionError(null);
    try {
      const opened = await openWorkspaceFile(app, spoolLogPath);
      if (!isMountedRef.current) {
        return;
      }
      if (opened) {
        setLogOpenNotice("Opened spool log in side pane.");
        return;
      }
      await readTailIntoDrawer({
        logPath: spoolLogPath,
        projectDir: projectDir ?? activeProjectDir ?? undefined,
      });
    } finally {
      if (isMountedRef.current) {
        setIsOpeningLog(false);
      }
    }
  };

  const handleRefreshConfig = async () => {
    if (!app || !activeProjectDir) {
      return;
    }
    setConfigBusyAction("config");
    setActionError(null);
    try {
      const res = await queue.enqueueInteractive(() =>
        app.callServerTool({
          name: "pio_project_context",
          arguments: {
            projectDir: activeProjectDir,
            includeConfig: true,
            validate: true,
          },
        }),
      );
      if (!isMountedRef.current) {
        return;
      }
      if (res.isError) {
        setActionError(
          extractToolErrorMessage(res, "Failed to refresh project config."),
        );
        return;
      }
      const parsed = parseProjectContextResult(res.structuredContent);
      if (parsed) {
        setProjectContextDetails(parsed);
        if (parsed.context) {
          projectContextRef.current = parsed.context;
          setProjectContext(parsed.context);
        }
      }
    } catch (err) {
      if (!isMountedRef.current) {
        return;
      }
      setActionError(
        err instanceof Error ? err.message : "Failed to refresh project config.",
      );
    } finally {
      if (isMountedRef.current) {
        setConfigBusyAction(null);
      }
    }
  };

  const handleCheckDeps = async () => {
    if (!app || !activeProjectDir) {
      return;
    }
    setConfigBusyAction("deps");
    setActionError(null);
    try {
      const res = await queue.enqueueInteractive(() =>
        app.callServerTool({
          name: "pio_libraries",
          arguments: {
            mode: "deps_check",
            projectDir: activeProjectDir,
          },
        }),
      );
      if (!isMountedRef.current) {
        return;
      }
      if (res.isError) {
        setActionError(
          extractToolErrorMessage(res, "Failed to check dependencies."),
        );
        return;
      }
      const parsed = parseDepsCheckResult(res.structuredContent);
      if (parsed) {
        setDepsCheckResult(parsed);
      }
    } catch (err) {
      if (!isMountedRef.current) {
        return;
      }
      setActionError(
        err instanceof Error ? err.message : "Failed to check dependencies.",
      );
    } finally {
      if (isMountedRef.current) {
        setConfigBusyAction(null);
      }
    }
  };

  const handleListInstalledLibs = async () => {
    if (!app || !activeProjectDir) {
      return;
    }
    setConfigBusyAction("libs");
    setActionError(null);
    try {
      const res = await queue.enqueueInteractive(() =>
        app.callServerTool({
          name: "pio_libraries",
          arguments: {
            mode: "installed",
            projectDir: activeProjectDir,
          },
        }),
      );
      if (!isMountedRef.current) {
        return;
      }
      if (res.isError) {
        setActionError(
          extractToolErrorMessage(res, "Failed to list installed libraries."),
        );
        return;
      }
      const parsed = parseInstalledLibsResult(res.structuredContent);
      if (parsed) {
        setInstalledLibsResult(parsed);
      }
    } catch (err) {
      if (!isMountedRef.current) {
        return;
      }
      setActionError(
        err instanceof Error
          ? err.message
          : "Failed to list installed libraries.",
      );
    } finally {
      if (isMountedRef.current) {
        setConfigBusyAction(null);
      }
    }
  };

  return (
    <main
      className="agy-cockpit"
      data-surface={isGlobalSurface ? "global" : "aux_pane"}
      data-active-tab={activeTab}
    >
      <header className="agy-card agy-cockpit-topbar">
        <div className="agy-cockpit-title-row">
          <div className="agy-cockpit-brand">
            <h1 className="agy-title">PIO Workbench</h1>
            <span
              className={`agy-badge ${
                hostError
                  ? "agy-badge--danger"
                  : isConnected
                    ? "agy-badge--success"
                    : "agy-badge--info"
              }`}
            >
              {hostError
                ? "Connection Error"
                : isConnected
                  ? "Connected"
                  : "Connecting"}
            </span>
            <span className="agy-badge">
              {isGlobalSurface ? "Global" : "Side Pane"}
            </span>
            <span className="agy-badge agy-mono">rev {revision}</span>
          </div>

          <button
            type="button"
            className="agy-btn"
            onClick={handleRefresh}
            disabled={!isConnected || isRefreshing || isHydrating}
          >
            {isRefreshing || isHydrating ? "Refreshing..." : "Refresh"}
          </button>
        </div>

        <div className="agy-cockpit-controls">
          <label className="agy-field">
            <span className="agy-field-label">Workspace</span>
            <select
              aria-label="Active workspace"
              className="agy-select agy-cockpit-ws-select"
              value={activeProjectDir ?? ""}
              onChange={handleWorkspaceChange}
              disabled={
                !isConnected ||
                isSavingPrefs ||
                isManagingWorkspace ||
                workspaceOptions.length === 0
              }
            >
              {workspaceOptions.length === 0 ? (
                <option value="">No workspaces registered</option>
              ) : null}
              {workspaceOptions.map((dir) => (
                <option key={dir} value={dir}>
                  {formatWorkspaceLabel(dir)}
                </option>
              ))}
            </select>
          </label>

          <button
            type="button"
            className="agy-btn agy-btn--xs"
            onClick={() => setShowAddWorkspace((prev) => !prev)}
            disabled={!isConnected || isManagingWorkspace}
          >
            + Add Workspace
          </button>

          <button
            type="button"
            className="agy-btn agy-btn--xs"
            onClick={() => void handleRemoveWorkspace()}
            disabled={
              !isConnected ||
              !activeProjectDir ||
              isManagingWorkspace ||
              isSavingPrefs
            }
          >
            Remove
          </button>

          <label className="agy-field agy-field--inline">
            <span className="agy-field-label">Source</span>
            <select
              aria-label="Source filter"
              className="agy-select"
              value={sourceFilter}
              onChange={handleSourceFilterChange}
              disabled={!isConnected || isSavingPrefs}
            >
              <option value="all">All</option>
              <option value="agent">Agent</option>
              <option value="dashboard">Dashboard</option>
            </select>
          </label>

          <label className="agy-checkbox-label">
            <input
              type="checkbox"
              aria-label="Auto-track active workspace and task"
              checked={autoTrack}
              onChange={handleAutoTrackToggle}
              disabled={!isConnected || isSavingPrefs}
            />
            <span>Auto-track</span>
          </label>
        </div>

        {showAddWorkspace && (
          <form
            className="agy-cockpit-ws-add-form"
            aria-label="Add workspace form"
            onSubmit={(event) => void handleAddWorkspaceSubmit(event)}
          >
            <input
              type="text"
              aria-label="Workspace path"
              className="agy-input agy-cockpit-ws-input"
              placeholder="/path/to/platformio-project"
              value={newWorkspacePath}
              onChange={(event) => setNewWorkspacePath(event.target.value)}
              disabled={isManagingWorkspace}
            />
            <button
              type="submit"
              className="agy-btn agy-btn--xs"
              disabled={
                !isConnected ||
                isManagingWorkspace ||
                newWorkspacePath.trim().length === 0
              }
            >
              {isManagingWorkspace ? "Adding..." : "Submit"}
            </button>
            <button
              type="button"
              className="agy-btn agy-btn--xs"
              aria-label="Dismiss add workspace"
              disabled={isManagingWorkspace}
              onClick={() => {
                setShowAddWorkspace(false);
                setNewWorkspacePath("");
              }}
            >
              Dismiss
            </button>
          </form>
        )}

        {(activeProjectDir || projectContext) && (
          <div className="agy-cockpit-context-bar">
            {activeProjectDir ? (
              <span className="agy-mono agy-cockpit-path" title={activeProjectDir}>
                {activeProjectDir}
              </span>
            ) : null}
            {projectContext?.defaultEnvironment ? (
              <span className="agy-badge agy-badge--info">
                Default: {projectContext.defaultEnvironment}
              </span>
            ) : null}
            {projectContext?.environments &&
            projectContext.environments.length > 0 ? (
              <span className="agy-badge">
                Envs: {projectContext.environments.join(", ")}
              </span>
            ) : null}
            {projectContext?.board ? (
              <span className="agy-badge">Board: {projectContext.board}</span>
            ) : null}
            {projectContext?.sourceFiles ? (
              <span className="agy-badge">
                Sources: {projectContext.sourceFiles.length}
              </span>
            ) : null}
            {projectContext?.cacheReady ? (
              <span className="agy-badge agy-badge--success">Cache ready</span>
            ) : null}
            {projectContext && !projectContext.hasPlatformioIni ? (
              <span className="agy-badge agy-badge--warning">
                Missing platformio.ini
              </span>
            ) : null}
            <button
              type="button"
              className={`agy-btn agy-btn--xs agy-config-pill ${
                activeTab === "config" ? "agy-btn--active" : ""
              }`}
              onClick={() =>
                setActiveTab((prev) => (prev === "config" ? "tasks" : "config"))
              }
            >
              {activeTab === "config" ? "Hide Config" : "Config"}
            </button>
          </div>
        )}
      </header>

      {(hostError || actionError || toolCancelledReason) && (
        <div
          role="alert"
          className="agy-card agy-cockpit-alert"
        >
          <span className="agy-badge agy-badge--danger">
            {hostError ? "Host Error" : toolCancelledReason ? "Cancelled" : "Error"}
          </span>
          <span className="agy-cockpit-alert-text">
            {hostError?.message ?? actionError ?? toolCancelledReason}
          </span>
          {actionError ? (
            <button
              type="button"
              className="agy-btn agy-btn--xs"
              onClick={() => setActionError(null)}
            >
              Dismiss
            </button>
          ) : null}
        </div>
      )}

      <nav className="agy-cockpit-tabs" role="tablist" aria-label="Cockpit views">
        {(
          [
            { id: "tasks", label: `Tasks (${filteredCommands.length})` },
            { id: "logs", label: "Logs" },
            { id: "devices", label: `Devices (${devices.length})` },
            { id: "config", label: "Config" },
          ] as const
        ).map((tab) => {
          const isSelected = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              id={`cockpit-tab-${tab.id}`}
              type="button"
              role="tab"
              aria-selected={isSelected}
              aria-controls={`cockpit-panel-${tab.id}`}
              className={`agy-tab-btn ${isSelected ? "agy-tab-btn--active" : ""}`}
              onClick={() => setActiveTab(tab.id)}
            >
              {tab.label}
            </button>
          );
        })}
      </nav>

      <div className="agy-cockpit-grid">
        {/* Panel 1: Task Stream */}
        <section
          id="cockpit-panel-tasks"
          role="tabpanel"
          aria-labelledby="cockpit-tab-tasks"
          data-panel="tasks"
          data-active={activeTab === "tasks" ? "true" : "false"}
          className={`agy-card agy-cockpit-panel agy-cockpit-panel--tasks ${
            activeTab === "tasks" ? "agy-cockpit-panel--active" : ""
          }`}
        >
          <div className="agy-panel-header">
            <h2 className="agy-panel-title">Task Stream</h2>
            <div className="agy-command-badges">
              {runningLauncherAction ? (
                <span className="agy-badge agy-badge--info" role="status">
                  Running {runningLauncherAction}...
                </span>
              ) : launcherNotice ? (
                <span className="agy-badge agy-badge--success">
                  {launcherNotice}
                </span>
              ) : null}
              <span className="agy-badge">{filteredCommands.length}</span>
            </div>
          </div>

          <div
            className="agy-cockpit-launcher"
            role="group"
            aria-label="Command Launcher"
          >
            <label className="agy-field agy-field--inline">
              <span className="agy-field-label">Env</span>
              <select
                aria-label="Target environment"
                className="agy-select"
                value={effectiveEnv}
                onChange={(event) => setSelectedEnv(event.target.value)}
                disabled={
                  !isConnected ||
                  runningLauncherAction !== null ||
                  availableEnvs.length === 0
                }
              >
                {availableEnvs.length === 0 ? (
                  <option value="">Default</option>
                ) : (
                  availableEnvs.map((envName) => (
                    <option key={envName} value={envName}>
                      {envName}
                    </option>
                  ))
                )}
              </select>
            </label>

            {devices.length > 0 && (
              <label className="agy-field agy-field--inline">
                <span className="agy-field-label">Port</span>
                <select
                  aria-label="Target port"
                  className="agy-select"
                  value={effectivePort}
                  onChange={(event) => setSelectedPort(event.target.value)}
                  disabled={!isConnected || runningLauncherAction !== null}
                >
                  {devices.map((device) => (
                    <option key={device.port} value={device.port}>
                      {device.detectedBoard
                        ? `${device.port} (${device.detectedBoard})`
                        : `${device.port} (${device.description})`}
                    </option>
                  ))}
                </select>
              </label>
            )}

            <div className="agy-launcher-actions">
              {(
                [
                  { tool: "pio_build", label: "Build" },
                  { tool: "pio_clean", label: "Clean" },
                  { tool: "pio_check", label: "Check" },
                  { tool: "pio_test", label: "Test" },
                  { tool: "pio_flash", label: "Flash" },
                ] as const
              ).map((item) => (
                <button
                  key={item.tool}
                  type="button"
                  className="agy-btn agy-btn--xs"
                  disabled={
                    !isConnected ||
                    !activeProjectDir ||
                    runningLauncherAction !== null
                  }
                  onClick={() => void runLauncherCommand(item.tool, item.label)}
                >
                  {runningLauncherAction === item.label
                    ? `${item.label}...`
                    : item.label}
                </button>
              ))}

              {isSelectedTaskRunning && effectiveTaskId ? (
                <button
                  type="button"
                  className="agy-btn agy-btn--xs agy-btn--danger"
                  disabled={!isConnected || runningLauncherAction !== null}
                  onClick={() => void handleCancelRunningTask()}
                >
                  {runningLauncherAction === "Cancel"
                    ? "Cancelling..."
                    : "Cancel"}
                </button>
              ) : null}
            </div>
          </div>

          {filteredCommands.length === 0 ? (
            <p className="agy-empty-note">
              No tasks match the current workspace and source filter.
            </p>
          ) : (
            <ul className="agy-task-list">
              {filteredCommands.map((cmd) => {
                const timestampLabel = formatShortTime(cmd.timestamp);
                return (
                  <li key={cmd.id} className="agy-command-group">
                    <div className="agy-command-meta">
                      <span className="agy-command-desc">{cmd.commandDesc}</span>
                      <div className="agy-command-badges">
                        {cmd.mcpToolName ? (
                          <span className="agy-badge agy-mono">
                            {cmd.mcpToolName}
                          </span>
                        ) : null}
                        {cmd.source ? (
                          <span className="agy-badge">{cmd.source}</span>
                        ) : null}
                        <span
                          className={`agy-badge ${getStatusBadgeClass(cmd.status)}`}
                        >
                          {cmd.status}
                        </span>
                        {timestampLabel ? (
                          <span className="agy-muted-time">{timestampLabel}</span>
                        ) : null}
                      </div>
                    </div>

                    {cmd.tasks.length > 0 ? (
                      <ul className="agy-subtask-list">
                        {cmd.tasks.map((task) => {
                          const isSelected = effectiveTaskId === task.taskId;
                          return (
                            <li
                              key={task.taskId}
                              className={`agy-task-row ${
                                isSelected ? "agy-task-row--selected" : ""
                              }`}
                            >
                              <button
                                type="button"
                                className="agy-task-select-btn"
                                aria-current={isSelected ? "true" : undefined}
                                onClick={() => handleSelectTask(task.taskId)}
                              >
                                <span className="agy-badge agy-mono">
                                  {task.type}
                                </span>
                                <span className="agy-mono agy-task-id">
                                  {task.taskId}
                                </span>
                                <span
                                  className={`agy-badge ${getStatusBadgeClass(
                                    task.status,
                                  )}`}
                                >
                                  {task.status}
                                </span>
                                {task.port ? (
                                  <span className="agy-mono agy-task-port">
                                    {task.port}
                                  </span>
                                ) : null}
                                {task.exitCode !== undefined ? (
                                  <span className="agy-badge">
                                    exit {task.exitCode}
                                  </span>
                                ) : null}
                              </button>
                              <button
                                type="button"
                                className="agy-btn agy-btn--xs"
                                aria-label={`Inspect log for ${task.taskId}`}
                                onClick={() => {
                                  handleSelectTask(task.taskId);
                                  setActiveTab("logs");
                                }}
                              >
                                Log
                              </button>
                            </li>
                          );
                        })}
                      </ul>
                    ) : (
                      <div
                        className={`agy-task-row ${
                          effectiveTaskId === cmd.id
                            ? "agy-task-row--selected"
                            : ""
                        }`}
                      >
                        <button
                          type="button"
                          className="agy-task-select-btn"
                          aria-current={
                            effectiveTaskId === cmd.id ? "true" : undefined
                          }
                          onClick={() => handleSelectTask(cmd.id)}
                        >
                          <span className="agy-mono agy-task-id">
                            {cmd.id}
                          </span>
                          <span
                            className={`agy-badge ${getStatusBadgeClass(
                              cmd.status,
                            )}`}
                          >
                            {cmd.status}
                          </span>
                        </button>
                        <button
                          type="button"
                          className="agy-btn agy-btn--xs"
                          aria-label={`Inspect log for ${cmd.id}`}
                          onClick={() => {
                            handleSelectTask(cmd.id);
                            setActiveTab("logs");
                          }}
                        >
                          Log
                        </button>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        {/* Panel 2: Live Log Tail + Full Log Drawer */}
        <section
          id="cockpit-panel-logs"
          role="tabpanel"
          aria-labelledby="cockpit-tab-logs"
          data-panel="logs"
          data-active={activeTab === "logs" ? "true" : "false"}
          className={`agy-card agy-cockpit-panel agy-cockpit-panel--logs ${
            activeTab === "logs" ? "agy-cockpit-panel--active" : ""
          }`}
        >
          <div className="agy-panel-header">
            <div className="agy-panel-title-group">
              <h2 className="agy-panel-title">Live Log Tail</h2>
              <span className="agy-badge">Last {LIVE_TAIL_MAX_LINES} lines</span>
              {effectiveTaskId ? (
                <span className="agy-badge agy-mono">{effectiveTaskId}</span>
              ) : null}
              {selectedTask?.status ? (
                <span
                  className={`agy-badge ${getStatusBadgeClass(selectedTask.status)}`}
                >
                  {selectedTask.status}
                </span>
              ) : null}
            </div>
            <button
              type="button"
              className="agy-btn"
              onClick={() => void handleOpenFullLog()}
              disabled={!isConnected || !canOpenFullLog || isOpeningLog}
            >
              {isOpeningLog ? "Opening..." : "Open Full Log"}
            </button>
          </div>

          {selectedLogPath ? (
            <div className="agy-log-meta-row">
              <span className="agy-mono agy-cockpit-path" title={selectedLogPath}>
                {selectedLogPath}
              </span>
            </div>
          ) : null}

          {(selectedTask?.error || selectedCommand?.error) && (
            <p className="agy-error-note">
              {selectedTask?.error ?? selectedCommand?.error}
            </p>
          )}

          <SafeAnsiLog
            text={activeLogText}
            maxLines={LIVE_TAIL_MAX_LINES}
            className="agy-cockpit-live-log"
            emptyLabel={
              effectiveTaskId
                ? "No buffered log lines yet. Click Open Full Log to read saved log output."
                : "Select a task to inspect buffered live logs."
            }
          />
        </section>

        {/* Panel 3: Hardware & Port Lock Status Rack */}
        <section
          id="cockpit-panel-devices"
          role="tabpanel"
          aria-labelledby="cockpit-tab-devices"
          data-panel="devices"
          data-active={activeTab === "devices" ? "true" : "false"}
          className={`agy-card agy-cockpit-panel agy-cockpit-panel--devices ${
            activeTab === "devices" ? "agy-cockpit-panel--active" : ""
          }`}
        >
          <div className="agy-panel-header">
            <h2 className="agy-panel-title">Hardware &amp; Lock Custody</h2>
            <div className="agy-command-badges">
              <span
                className={`agy-badge ${
                  lockState.isLocked ? "agy-badge--warning" : "agy-badge--success"
                }`}
              >
                {lockState.isLocked ? "Locked" : "Unlocked"}
              </span>
              {lockState.isLocked ? (
                <button
                  type="button"
                  className="agy-btn agy-btn--xs"
                  disabled={!isConnected || isReleasingLock}
                  onClick={() => void handleReleaseLock()}
                >
                  {isReleasingLock ? "Releasing..." : "Release Lock"}
                </button>
              ) : null}
            </div>
          </div>

          <div className="agy-lock-summary">
            {lockState.isLocked ? (
              <>
                <span className="agy-mono">
                  Session: {lockState.sessionId ?? "unknown"}
                </span>
                {lockState.reason ? (
                  <span className="agy-subtitle">
                    Reason: {lockState.reason}
                  </span>
                ) : null}
              </>
            ) : (
              <span className="agy-subtitle">
                Hardware port lock is currently idle.
              </span>
            )}
          </div>

          <div className="agy-rack-section">
            <h3 className="agy-rack-heading">
              Connected Devices ({devices.length})
            </h3>
            {devices.length === 0 ? (
              <p className="agy-empty-note">No serial devices detected.</p>
            ) : (
              <ul className="agy-rack-list">
                {devices.map((device) => (
                  <li key={device.port} className="agy-rack-item">
                    <div className="agy-rack-item-top">
                      <span className="agy-mono agy-rack-port">
                        {device.port}
                      </span>
                      {device.detectedBoard ? (
                        <span className="agy-badge agy-badge--info">
                          {device.detectedBoard}
                        </span>
                      ) : null}
                      <div className="agy-rack-actions">
                        <button
                          type="button"
                          className="agy-btn agy-btn--xs"
                          disabled={
                            !isConnected ||
                            !activeProjectDir ||
                            serialBusyKey !== null
                          }
                          onClick={() => void handleStartSerial(device.port)}
                        >
                          {serialBusyKey === device.port
                            ? "Starting..."
                            : "Start Serial"}
                        </button>
                      </div>
                    </div>
                    <div className="agy-subtitle">{device.description}</div>
                    {device.hwid ? (
                      <div className="agy-mono agy-rack-hwid">{device.hwid}</div>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="agy-rack-section">
            <h3 className="agy-rack-heading">
              Serial Sessions ({serialSessions.length})
            </h3>
            {serialSessions.length === 0 ? (
              <p className="agy-empty-note">No direct serial sessions.</p>
            ) : (
              <ul className="agy-rack-list">
                {serialSessions.map((session) => {
                  const isOpen =
                    session.state === "open" || session.state === "authorizing";
                  return (
                    <li key={session.sessionId} className="agy-rack-item">
                      <div className="agy-rack-item-top">
                        <span className="agy-mono agy-rack-port">
                          {session.path}
                        </span>
                        <span
                          className={`agy-badge ${
                            isOpen ? "agy-badge--success" : ""
                          }`}
                        >
                          {session.state}
                        </span>
                        <span className="agy-badge">
                          {session.baudRate} baud
                        </span>
                        <div className="agy-rack-actions">
                          {isOpen ? (
                            <button
                              type="button"
                              className="agy-btn agy-btn--xs"
                              disabled={!isConnected || serialBusyKey !== null}
                              onClick={() =>
                                void handleStopSerial(session.sessionId)
                              }
                            >
                              {serialBusyKey === session.sessionId
                                ? "Stopping..."
                                : "Stop Serial"}
                            </button>
                          ) : null}
                          {session.spoolLogPath ? (
                            <button
                              type="button"
                              className="agy-btn agy-btn--xs"
                              disabled={!isConnected || isOpeningLog}
                              onClick={() =>
                                void handleInspectSpoolLog(
                                  session.spoolLogPath!,
                                  session.projectDir,
                                )
                              }
                            >
                              Inspect Spool Log
                            </button>
                          ) : null}
                        </div>
                      </div>
                      <div className="agy-mono agy-rack-hwid">
                        Session: {session.sessionId}
                      </div>
                      {session.spoolLogPath ? (
                        <div className="agy-mono agy-rack-hwid">
                          Spool: {session.spoolLogPath}
                        </div>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          <div className="agy-rack-section">
            <h3 className="agy-rack-heading">
              Active Spoolers ({spoolerEntries.length})
            </h3>
            {spoolerEntries.length === 0 ? (
              <p className="agy-empty-note">No active monitor spoolers.</p>
            ) : (
              <ul className="agy-rack-list">
                {spoolerEntries.map(([port, spooler]) => {
                  const matchedSession =
                    serialSessions.find(
                      (s) =>
                        s.path === port &&
                        (s.state === "open" || s.state === "authorizing"),
                    ) ?? serialSessions.find((s) => s.path === port);
                  const spoolerSessionId =
                    typeof spooler.sessionId === "string" &&
                    spooler.sessionId.trim().length > 0
                      ? spooler.sessionId
                      : matchedSession?.sessionId;
                  const spoolLogPath =
                    (typeof spooler.spoolLogPath === "string" &&
                    spooler.spoolLogPath.trim().length > 0
                      ? spooler.spoolLogPath
                      : undefined) ??
                    (typeof spooler.logFile === "string" &&
                    spooler.logFile.trim().length > 0
                      ? spooler.logFile
                      : undefined) ??
                    matchedSession?.spoolLogPath;

                  return (
                    <li key={port} className="agy-rack-item">
                      <div className="agy-rack-item-top">
                        <span className="agy-mono agy-rack-port">{port}</span>
                        {spooler.baudRate ? (
                          <span className="agy-badge">
                            {spooler.baudRate} baud
                          </span>
                        ) : null}
                        {spooler.environment ? (
                          <span className="agy-badge agy-badge--info">
                            {spooler.environment}
                          </span>
                        ) : null}
                        <div className="agy-rack-actions">
                          {spoolerSessionId && !matchedSession ? (
                            <button
                              type="button"
                              className="agy-btn agy-btn--xs"
                              disabled={!isConnected || serialBusyKey !== null}
                              onClick={() =>
                                void handleStopSerial(spoolerSessionId)
                              }
                            >
                              {serialBusyKey === spoolerSessionId
                                ? "Stopping..."
                                : "Stop Serial"}
                            </button>
                          ) : null}
                          {spoolLogPath && !matchedSession?.spoolLogPath ? (
                            <button
                              type="button"
                              className="agy-btn agy-btn--xs"
                              disabled={!isConnected || isOpeningLog}
                              onClick={() =>
                                void handleInspectSpoolLog(
                                  spoolLogPath,
                                  typeof spooler.projectDir === "string"
                                    ? spooler.projectDir
                                    : undefined,
                                )
                              }
                            >
                              Inspect Spool Log
                            </button>
                          ) : null}
                        </div>
                      </div>
                      {spooler.taskId ? (
                        <div className="agy-mono agy-rack-hwid">
                          Task: {spooler.taskId}
                        </div>
                      ) : null}
                      {spoolLogPath ? (
                        <div className="agy-mono agy-rack-hwid">
                          Spool: {spoolLogPath}
                        </div>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </section>

        {/* Panel 4: Config & Deps */}
        <section
          id="cockpit-panel-config"
          role="tabpanel"
          aria-labelledby="cockpit-tab-config"
          data-panel="config"
          data-active={activeTab === "config" ? "true" : "false"}
          className={`agy-card agy-cockpit-panel agy-cockpit-panel--config ${
            activeTab === "config" ? "agy-cockpit-panel--active" : ""
          }`}
        >
          <div className="agy-panel-header">
            <div className="agy-panel-title-group">
              <h2 className="agy-panel-title">Config &amp; Deps</h2>
              {projectContext?.defaultEnvironment ? (
                <span className="agy-badge agy-badge--info">
                  {projectContext.defaultEnvironment}
                </span>
              ) : null}
            </div>
            <div className="agy-config-actions">
              <button
                type="button"
                className="agy-btn agy-btn--xs"
                disabled={
                  !isConnected || !activeProjectDir || configBusyAction !== null
                }
                onClick={() => void handleRefreshConfig()}
              >
                {configBusyAction === "config"
                  ? "Refreshing..."
                  : "Refresh Config"}
              </button>
              <button
                type="button"
                className="agy-btn agy-btn--xs"
                disabled={
                  !isConnected || !activeProjectDir || configBusyAction !== null
                }
                onClick={() => void handleCheckDeps()}
              >
                {configBusyAction === "deps" ? "Checking..." : "Check Deps"}
              </button>
              <button
                type="button"
                className="agy-btn agy-btn--xs"
                disabled={
                  !isConnected || !activeProjectDir || configBusyAction !== null
                }
                onClick={() => void handleListInstalledLibs()}
              >
                {configBusyAction === "libs"
                  ? "Listing..."
                  : "List Installed Libs"}
              </button>
            </div>
          </div>

          {!projectContext ? (
            <p className="agy-empty-note">
              {activeProjectDir
                ? "Project context details unavailable for the active workspace."
                : "Select a PlatformIO workspace to inspect project configuration."}
            </p>
          ) : (
            <dl className="agy-config-grid">
              <dt>Directory</dt>
              <dd className="agy-mono">{projectContext.projectDir}</dd>

              <dt>platformio.ini</dt>
              <dd>{projectContext.hasPlatformioIni ? "Present" : "Missing"}</dd>

              <dt>Environments</dt>
              <dd>
                {projectContext.environments?.length
                  ? projectContext.environments.join(", ")
                  : "None declared"}
              </dd>

              {projectContext.board ? (
                <>
                  <dt>Board</dt>
                  <dd className="agy-mono">{projectContext.board}</dd>
                </>
              ) : null}

              <dt>Source files</dt>
              <dd>{projectContext.sourceFiles?.length ?? 0}</dd>

              {projectContext.libDeps && projectContext.libDeps.length > 0 ? (
                <>
                  <dt>Libraries</dt>
                  <dd>{projectContext.libDeps.join(", ")}</dd>
                </>
              ) : null}

              {projectContext.firmwarePath ? (
                <>
                  <dt>Firmware ELF/bin</dt>
                  <dd className="agy-mono">{projectContext.firmwarePath}</dd>
                </>
              ) : null}

              <dt>Preferences saved</dt>
              <dd>{prefs.updatedAt ?? "Not saved yet"}</dd>
            </dl>
          )}

          {projectContextDetails ? (
            <div className="agy-rack-section">
              <div className="agy-panel-title-group">
                <h3 className="agy-rack-heading">Resolved Config &amp; Validation</h3>
                {projectContextDetails.validation ? (
                  <span
                    className={`agy-badge ${
                      projectContextDetails.validation.success
                        ? "agy-badge--success"
                        : "agy-badge--warning"
                    }`}
                  >
                    {projectContextDetails.validation.success
                      ? "Validation Passed"
                      : "Validation Issues"}
                  </span>
                ) : null}
              </div>
              {projectContextDetails.validation?.missingConfigEntries.length ? (
                <p className="agy-error-note">
                  Missing config:{" "}
                  {projectContextDetails.validation.missingConfigEntries.join(
                    ", ",
                  )}
                </p>
              ) : null}
              {projectContextDetails.configSections.length === 0 ? (
                <p className="agy-empty-note">No resolved config sections returned.</p>
              ) : (
                <ul className="agy-rack-list">
                  {projectContextDetails.configSections.map((sec) => (
                    <li key={sec.section} className="agy-rack-item">
                      <div className="agy-mono agy-rack-port">
                        [{sec.section}]
                      </div>
                      {sec.entries.map((entry) => (
                        <div key={entry.key} className="agy-mono agy-rack-hwid">
                          {entry.key} = {entry.value}
                        </div>
                      ))}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ) : null}

          {depsCheckResult ? (
            <div className="agy-rack-section">
              <div className="agy-panel-title-group">
                <h3 className="agy-rack-heading">Dependency Check</h3>
                <span
                  className={`agy-badge ${
                    depsCheckResult.ok
                      ? "agy-badge--success"
                      : "agy-badge--danger"
                  }`}
                >
                  {depsCheckResult.ok ? "Deps OK" : "Deps Issues"}
                </span>
                {depsCheckResult.environment ? (
                  <span className="agy-badge agy-mono">
                    {depsCheckResult.environment}
                  </span>
                ) : null}
                <span className="agy-badge">
                  {depsCheckResult.counts.error} err /{" "}
                  {depsCheckResult.counts.warning} warn /{" "}
                  {depsCheckResult.counts.info} info
                </span>
              </div>
              <p className="agy-subtitle">{depsCheckResult.summary}</p>
              {depsCheckResult.issues.length > 0 ? (
                <ul className="agy-rack-list">
                  {depsCheckResult.issues.map((issue, idx) => (
                    <li key={`${issue.severity}-${idx}`} className="agy-rack-item">
                      <div className="agy-rack-item-top">
                        <span
                          className={`agy-badge ${
                            issue.severity === "error"
                              ? "agy-badge--danger"
                              : issue.severity === "warning"
                                ? "agy-badge--warning"
                                : "agy-badge--info"
                          }`}
                        >
                          {issue.severity}
                        </span>
                        {issue.library ? (
                          <span className="agy-mono">{issue.library}</span>
                        ) : null}
                      </div>
                      <div className="agy-subtitle">{issue.message}</div>
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          ) : null}

          {installedLibsResult ? (
            <div className="agy-rack-section">
              <div className="agy-panel-title-group">
                <h3 className="agy-rack-heading">
                  Installed Libraries ({installedLibsResult.total})
                </h3>
              </div>
              {installedLibsResult.libraries.length === 0 ? (
                <p className="agy-empty-note">No installed libraries found.</p>
              ) : (
                <ul className="agy-rack-list">
                  {installedLibsResult.libraries.map((lib) => (
                    <li
                      key={`${lib.name}-${lib.version ?? "any"}`}
                      className="agy-rack-item"
                    >
                      <div className="agy-rack-item-top">
                        <span className="agy-mono agy-rack-port">{lib.name}</span>
                        {lib.version ? (
                          <span className="agy-badge agy-mono">
                            {lib.version}
                          </span>
                        ) : null}
                      </div>
                      {lib.description ? (
                        <div className="agy-subtitle">{lib.description}</div>
                      ) : null}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ) : null}
        </section>
      </div>

      {logOpenNotice ? (
        <div className="agy-card agy-cockpit-notice" role="status">
          <span className="agy-badge agy-badge--success">{logOpenNotice}</span>
        </div>
      ) : null}

      {drawer.open && (
        <aside className="agy-log-drawer" aria-label="Full Log Tail Drawer">
          <div className="agy-log-drawer-header">
            <div className="agy-panel-title-group">
              <h3 className="agy-drawer-title">Full Log Tail</h3>
              <span className="agy-badge">{drawer.bytesReturned} bytes</span>
              {drawer.truncated ? (
                <span className="agy-badge agy-badge--warning">Truncated</span>
              ) : null}
            </div>
            <div className="agy-drawer-actions">
              <button
                type="button"
                className="agy-btn agy-btn--xs"
                disabled={drawer.loading}
                onClick={() =>
                  void readTailIntoDrawer({
                    taskId: drawer.taskId,
                    commandId: drawer.commandId,
                    projectDir: activeProjectDir ?? undefined,
                    logPath: drawer.requestedLogPath,
                  })
                }
              >
                {drawer.loading ? "Loading..." : "Reload"}
              </button>
              <button
                type="button"
                className="agy-btn agy-btn--xs"
                onClick={() => setDrawer(INITIAL_DRAWER_STATE)}
              >
                Close
              </button>
            </div>
          </div>

          <div className="agy-log-meta-row">
            <span className="agy-mono agy-cockpit-path">
              {drawer.logPath ?? "In-memory tracker buffer"}
            </span>
          </div>

          {drawer.loading ? (
            <p className="agy-empty-note">Loading redacted log tail...</p>
          ) : drawer.error ? (
            <p role="alert" className="agy-error-note">
              {drawer.error}
            </p>
          ) : (
            <SafeAnsiLog
              text={drawer.text}
              className="agy-log-drawer-viewer"
              emptyLabel="Log file is empty."
            />
          )}
        </aside>
      )}
    </main>
  );
}
