/**
 * PIO Serial Monitor Workbench Application
 * Interactive Antigravity MCP App providing live monotonic serial line-cursor
 * streaming, session control (start/stop/refresh/read), per-port persisted regex
 * filtering, XSS-safe ANSI rendering, line selection for context attachment and
 * crash backtrace decoding, collapsible UART TX console, and spool file inspection.
 *
 * Provides:
 * - SerialApp: Connected React 18 Serial Monitor Workbench component.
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
  attachModelContext,
  canSendMessage,
  canUpdateModelContext,
  createDeltaPoller,
  openWorkspaceFile,
  sendChatMessage,
  type DeltaPollParams,
  type DeltaPollResult,
  type DeltaPoller,
} from "../shared/bridge";
import { SafeAnsiLog } from "../shared/safe-ansi";
import { useAgyHostContext } from "../shared/theme";
import {
  BAUD_RATE_OPTIONS,
  DEFAULT_BAUD_RATE,
  MAX_SERIAL_LINES,
  compileFilterRegex,
  createEmptySerialBuffer,
  deriveDefaultSpoolPath,
  extractSerialErrorMessage,
  formatBacktracePrompt,
  formatSelectedLinesContext,
  mergeSerialStreamBuffer,
  parseSerialBacktraceResult,
  parseSerialLogTailResult,
  parseSerialMonitorPayload,
  parseSerialPrefs,
  parseSerialSnapshotPayload,
  type SerialAppProps,
  type SerialBacktraceResult,
  type SerialBufferState,
  type SerialDeviceInfo,
  type SerialMonitorPayload,
  type SerialPrefs,
  type SerialProjectContext,
  type SerialSessionDescriptor,
  type SerialSpoolDrawerState,
  type SerialStreamMergeInput,
} from "./types";

const APP_INFO = { name: "PIO Serial", version: "1.0.0" } as const;
const DEFAULT_FILTER_SAVE_DEBOUNCE_MS = 300;

const INITIAL_SPOOL_DRAWER: SerialSpoolDrawerState = {
  open: false,
  loading: false,
  logPath: null,
  text: "",
  bytesReturned: 0,
  truncated: false,
  error: null,
};

function isAbsoluteFilePath(filePath: string | null | undefined): boolean {
  if (!filePath || filePath.trim().length === 0) {
    return false;
  }
  const trimmed = filePath.trim();
  return (
    trimmed.startsWith("/") ||
    trimmed.startsWith("\\\\") ||
    /^[A-Za-z]:[\\/]/.test(trimmed)
  );
}

function isActiveSessionState(state: string): boolean {
  return state === "open" || state === "reconnecting";
}

function upsertSessionList(
  existing: readonly SerialSessionDescriptor[],
  incoming: SerialSessionDescriptor,
  options: { preserveBaudRate?: boolean } = {},
): SerialSessionDescriptor[] {
  const index = existing.findIndex(
    (session) => session.sessionId === incoming.sessionId,
  );
  if (index === -1) {
    return [incoming, ...existing];
  }
  const prev = existing[index];
  const next = [...existing];
  next[index] = {
    ...prev,
    ...incoming,
    projectDir: incoming.projectDir || prev.projectDir,
    startedAt: incoming.startedAt || prev.startedAt,
    baudRate: options.preserveBaudRate ? prev.baudRate : incoming.baudRate,
  };
  return next;
}

function pickPreferredSessionId(
  sessions: readonly SerialSessionDescriptor[],
  preferredId: string | null,
): string | null {
  if (preferredId && sessions.some((s) => s.sessionId === preferredId)) {
    return preferredId;
  }
  const activeSession = sessions.find((s) => isActiveSessionState(s.state));
  return activeSession?.sessionId ?? sessions[0]?.sessionId ?? null;
}

function getSessionBadgeClass(state: string): string {
  switch (state) {
    case "open":
      return "agy-badge--success";
    case "reconnecting":
      return "agy-badge--warning";
    case "error":
    case "disconnected":
      return "agy-badge--danger";
    case "authorizing":
      return "agy-badge--info";
    default:
      return "";
  }
}

/**
 * Interactive PIO Serial Monitor Workbench component.
 *
 * @param props - Optional transport, resize, polling cadence, and debounce overrides.
 * @returns Serial Monitor Workbench MCP App shell.
 */
export function SerialApp(props: SerialAppProps = {}): JSX.Element {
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

  const filterDebounceMs =
    props.filterSaveDebounceMs ?? DEFAULT_FILTER_SAVE_DEBOUNCE_MS;

  const [activeProjectDir, setActiveProjectDir] = useState<string | null>(null);
  const [projectContext, setProjectContext] = useState<
    SerialProjectContext | undefined
  >(undefined);
  const [devices, setDevices] = useState<SerialDeviceInfo[]>([]);
  const [sessions, setSessions] = useState<SerialSessionDescriptor[]>([]);
  const [spoolers, setSpoolers] = useState<
    Record<string, { environment?: string; baudRate?: number }>
  >({});
  const [prefs, setPrefs] = useState<SerialPrefs>({});
  const [selectedSessionId, setSelectedSessionId] = useState<string | null>(
    null,
  );
  const [selectedPort, setSelectedPort] = useState<string>("");
  const [selectedBaudRate, setSelectedBaudRate] =
    useState<number>(DEFAULT_BAUD_RATE);
  const [selectedEnv, setSelectedEnv] = useState<string>("");
  const [buffers, setBuffers] = useState<Record<string, SerialBufferState>>({});
  const [explicitSpoolPath, setExplicitSpoolPath] = useState<string | null>(
    null,
  );

  const [filterInput, setFilterInput] = useState<string>("");
  const [selectedSeqs, setSelectedSeqs] = useState<Set<number>>(
    () => new Set(),
  );
  const [autoScroll, setAutoScroll] = useState<boolean>(true);
  const [txExpanded, setTxExpanded] = useState<boolean>(false);
  const [txInput, setTxInput] = useState<string>("");
  const [appendNewline, setAppendNewline] = useState<boolean>(true);

  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [isSendingTx, setIsSendingTx] = useState<boolean>(false);
  const [isOpeningSpool, setIsOpeningSpool] = useState<boolean>(false);
  const [isDecodingBacktrace, setIsDecodingBacktrace] =
    useState<boolean>(false);
  const [isSendingMessage, setIsSendingMessage] = useState<boolean>(false);

  const [actionError, setActionError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [backtraceNotice, setBacktraceNotice] = useState<string | null>(null);
  const [backtraceResult, setBacktraceResult] =
    useState<SerialBacktraceResult | null>(null);
  const [spoolDrawer, setSpoolDrawer] =
    useState<SerialSpoolDrawerState>(INITIAL_SPOOL_DRAWER);

  // Refs for race-free async callbacks, poller closures, and StrictMode idempotency.
  const isMountedRef = useRef<boolean>(false);
  const initialHydrationStartedRef = useRef<boolean>(false);
  const pollerRef = useRef<DeltaPoller | null>(null);
  const revisionRef = useRef<number>(0);
  const activeProjectDirRef = useRef<string | null>(null);
  const selectedSessionIdRef = useRef<string | null>(null);
  const sessionsRef = useRef<SerialSessionDescriptor[]>([]);
  const buffersRef = useRef<Record<string, SerialBufferState>>({});
  const prefsRef = useRef<SerialPrefs>({});
  const readInFlightRef = useRef<Set<string>>(new Set());
  const filterDirtyRef = useRef<boolean>(false);
  const lastSyncedPortRef = useRef<string>("");
  const filterSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const logContainerRef = useRef<HTMLDivElement | null>(null);
  const lastProcessedToolInputRef = useRef<unknown>(undefined);
  const lastProcessedToolResultRef = useRef<unknown>(undefined);

  activeProjectDirRef.current = activeProjectDir;
  selectedSessionIdRef.current = selectedSessionId;
  sessionsRef.current = sessions;
  buffersRef.current = buffers;
  prefsRef.current = prefs;

  const activeSession = useMemo(
    () =>
      selectedSessionId
        ? sessions.find((s) => s.sessionId === selectedSessionId) ?? null
        : null,
    [selectedSessionId, sessions],
  );

  const activePort =
    activeSession?.path || selectedPort || devices[0]?.port || "";
  const isSessionOpen = activeSession?.state === "open";
  const isSessionReconnecting = activeSession?.state === "reconnecting";
  const isSessionActive = isSessionOpen || isSessionReconnecting;
  const activeBuffer = useMemo(
    () =>
      selectedSessionId
        ? buffers[selectedSessionId] ?? createEmptySerialBuffer()
        : createEmptySerialBuffer(),
    [buffers, selectedSessionId],
  );

  const effectiveDroppedLines = Math.max(
    activeBuffer.serverDroppedLines,
    activeBuffer.uiDroppedLines,
  );

  const availablePorts = useMemo(() => {
    const ports = new Set<string>();
    for (const dev of devices) {
      if (dev.port) ports.add(dev.port);
    }
    for (const session of sessions) {
      if (session.path) ports.add(session.path);
    }
    if (selectedPort) {
      ports.add(selectedPort);
    }
    return Array.from(ports);
  }, [devices, selectedPort, sessions]);

  const availableEnvs = useMemo(
    () => projectContext?.environments ?? [],
    [projectContext?.environments],
  );

  const effectiveEnv = useMemo(() => {
    if (selectedEnv && selectedEnv.trim().length > 0) {
      return selectedEnv.trim();
    }
    const spoolerEnv = activePort ? spoolers[activePort]?.environment : undefined;
    if (spoolerEnv && spoolerEnv.trim().length > 0) {
      return spoolerEnv.trim();
    }
    if (
      projectContext?.defaultEnvironment &&
      projectContext.defaultEnvironment.trim().length > 0
    ) {
      return projectContext.defaultEnvironment.trim();
    }
    return availableEnvs[0] ?? "";
  }, [activePort, availableEnvs, projectContext, selectedEnv, spoolers]);

  const effectiveProjectDir =
    activeSession?.projectDir || activeProjectDir || null;

  const effectiveSpoolLogPath =
    activeSession?.spoolLogPath ??
    explicitSpoolPath ??
    deriveDefaultSpoolPath(effectiveProjectDir, activeSession?.sessionId);

  const { regex: compiledFilter, error: filterRegexError } = useMemo(
    () => compileFilterRegex(filterInput),
    [filterInput],
  );

  const visibleLines = useMemo(() => {
    if (!compiledFilter) {
      return activeBuffer.lines;
    }
    return activeBuffer.lines.filter((entry) =>
      compiledFilter.test(entry.plain),
    );
  }, [activeBuffer.lines, compiledFilter]);

  const selectedLines = useMemo(
    () => activeBuffer.lines.filter((entry) => selectedSeqs.has(entry.seq)),
    [activeBuffer.lines, selectedSeqs],
  );

  const mergeSessionStream = useCallback(
    (sessionId: string, incoming: SerialStreamMergeInput) => {
      if (!sessionId) {
        return;
      }
      const nextMap = { ...buffersRef.current };
      const merged = mergeSerialStreamBuffer(
        nextMap[sessionId],
        incoming,
        MAX_SERIAL_LINES,
      );
      if (merged === nextMap[sessionId]) {
        return;
      }
      nextMap[sessionId] = merged;
      buffersRef.current = nextMap;
      setBuffers(nextMap);
    },
    [],
  );

  const mergeIncomingPrefs = useCallback(
    (incomingPrefs: SerialPrefs | undefined) => {
      if (!incomingPrefs) {
        return;
      }
      const prevPrefs = prefsRef.current;
      const mergedFilters =
        incomingPrefs.serialFilters !== undefined
          ? {
              ...(prevPrefs.serialFilters ?? {}),
              ...incomingPrefs.serialFilters,
            }
          : prevPrefs.serialFilters;
      const merged: SerialPrefs = {
        ...prevPrefs,
        ...incomingPrefs,
        ...(mergedFilters !== undefined
          ? { serialFilters: mergedFilters }
          : {}),
      };
      prefsRef.current = merged;
      setPrefs(merged);
    },
    [],
  );

  const applyMonitorPayload = useCallback(
    (
      payload: SerialMonitorPayload,
      options: { preferIncomingSession?: boolean } = {},
    ): string | null => {
      if (payload.hasProjectDir && payload.projectDir) {
        activeProjectDirRef.current = payload.projectDir;
        setActiveProjectDir(payload.projectDir);
      }

      if (payload.devices !== undefined) {
        setDevices(payload.devices);
      }

      if (payload.spoolers !== undefined) {
        setSpoolers(payload.spoolers);
      }

      if (payload.prefs !== undefined) {
        mergeIncomingPrefs(payload.prefs);
      }

      if (payload.spoolLogPath) {
        setExplicitSpoolPath(payload.spoolLogPath);
      }

      let nextSessions = sessionsRef.current;
      if (payload.sessions !== undefined) {
        nextSessions = payload.sessions;
      }
      if (payload.session) {
        nextSessions = upsertSessionList(nextSessions, payload.session, {
          preserveBaudRate:
            payload.action === "read" && payload.baudRate === undefined,
        });
      } else if (payload.sessionId) {
        const existing = nextSessions.find(
          (s) => s.sessionId === payload.sessionId,
        );
        if (existing) {
          nextSessions = upsertSessionList(nextSessions, {
            ...existing,
            ...(payload.state ? { state: payload.state } : {}),
            ...(payload.autoReconnect !== undefined
              ? { autoReconnect: payload.autoReconnect }
              : {}),
            ...(payload.reconnectCount !== undefined
              ? { reconnectCount: payload.reconnectCount }
              : {}),
            ...(payload.lastDisconnectedAt !== undefined
              ? { lastDisconnectedAt: payload.lastDisconnectedAt }
              : {}),
            ...(payload.spoolLogPath
              ? { spoolLogPath: payload.spoolLogPath }
              : {}),
            ...(payload.port ? { path: payload.port } : {}),
            ...(payload.baudRate ? { baudRate: payload.baudRate } : {}),
            ...(payload.projectDir ? { projectDir: payload.projectDir } : {}),
          });
        } else if (payload.port) {
          nextSessions = upsertSessionList(nextSessions, {
            sessionId: payload.sessionId,
            projectDir:
              payload.projectDir ?? activeProjectDirRef.current ?? "",
            path: payload.port,
            baudRate: payload.baudRate ?? DEFAULT_BAUD_RATE,
            startedAt: "",
            state: payload.state ?? "open",
            ...(payload.autoReconnect !== undefined
              ? { autoReconnect: payload.autoReconnect }
              : {}),
            ...(payload.reconnectCount !== undefined
              ? { reconnectCount: payload.reconnectCount }
              : {}),
            ...(payload.lastDisconnectedAt !== undefined
              ? { lastDisconnectedAt: payload.lastDisconnectedAt }
              : {}),
            ...(payload.spoolLogPath
              ? { spoolLogPath: payload.spoolLogPath }
              : {}),
          });
        }
      }
      sessionsRef.current = nextSessions;
      setSessions(nextSessions);

      const candidateSessionId =
        payload.sessionId ?? payload.session?.sessionId ?? null;
      const targetSessionId = options.preferIncomingSession
        ? (candidateSessionId ??
          pickPreferredSessionId(nextSessions, selectedSessionIdRef.current))
        : pickPreferredSessionId(
            nextSessions,
            selectedSessionIdRef.current ?? candidateSessionId,
          );

      if (targetSessionId !== selectedSessionIdRef.current) {
        selectedSessionIdRef.current = targetSessionId;
        setSelectedSessionId(targetSessionId);
      }

      const resolvedSession = targetSessionId
        ? nextSessions.find((s) => s.sessionId === targetSessionId)
        : undefined;
      const resolvedPort =
        resolvedSession?.path ??
        payload.port ??
        payload.devices?.[0]?.port ??
        "";
      if (resolvedPort) {
        setSelectedPort((prev) =>
          options.preferIncomingSession || !prev || Boolean(resolvedSession?.path)
            ? resolvedPort
            : prev,
        );
      }

      const resolvedBaud = resolvedSession?.baudRate ?? payload.baudRate;
      if (typeof resolvedBaud === "number") {
        setSelectedBaudRate(resolvedBaud);
      }

      const streamSessionId = candidateSessionId ?? targetSessionId;
      if (
        streamSessionId &&
        (payload.lines !== undefined ||
          payload.nextCursor !== undefined ||
          payload.cursor !== undefined ||
          payload.droppedLines !== undefined ||
          payload.truncated !== undefined)
      ) {
        mergeSessionStream(streamSessionId, {
          lines: payload.lines ?? [],
          nextCursor: payload.nextCursor,
          cursor: payload.cursor,
          droppedLines: payload.droppedLines,
          truncated: payload.truncated,
        });
      }

      return targetSessionId;
    },
    [mergeIncomingPrefs, mergeSessionStream],
  );

  const pullSessionLines = useCallback(
    async (
      sessionId: string,
      options: { interactive?: boolean; cursorOverride?: number } = {},
    ): Promise<void> => {
      if (!app || !sessionId || readInFlightRef.current.has(sessionId)) {
        return;
      }
      readInFlightRef.current.add(sessionId);
      const cursor =
        options.cursorOverride ?? buffersRef.current[sessionId]?.cursor ?? 0;

      try {
        const invoke = () =>
          app.callServerTool({
            name: "pio_app_serial_poll",
            arguments: {
              action: "read",
              sessionId,
              cursor,
              maxLines: 500,
            },
          });
        const res = options.interactive
          ? await queue.enqueueInteractive(invoke)
          : await queue.enqueueBackground(invoke);

        if (!isMountedRef.current) {
          return;
        }
        if (res.isError) {
          if (options.interactive) {
            setActionError(
              extractSerialErrorMessage(res, "Failed to read serial buffer."),
            );
          }
          return;
        }
        const parsed = parseSerialMonitorPayload(res.structuredContent);
        if (parsed) {
          applyMonitorPayload(parsed);
        }
      } catch (err) {
        if (isMountedRef.current && options.interactive) {
          setActionError(
            err instanceof Error ? err.message : "Failed to read serial buffer.",
          );
        }
      } finally {
        readInFlightRef.current.delete(sessionId);
      }
    },
    [app, applyMonitorPayload, queue],
  );

  const handleDelta = useCallback(
    (delta: DeltaPollResult) => {
      if (!isMountedRef.current) {
        return;
      }

      if (delta.revision > revisionRef.current) {
        revisionRef.current = delta.revision;
      }

      if (delta.unchanged) {
        return;
      }

      if (Array.isArray(delta.devices)) {
        const parsedDevices = parseSerialSnapshotPayload({
          devices: delta.devices,
        })?.devices;
        if (parsedDevices) {
          setDevices(parsedDevices);
        }
      }

      if (delta.spoolers && typeof delta.spoolers === "object") {
        const parsedSpoolers = parseSerialSnapshotPayload({
          spoolers: delta.spoolers,
        })?.spoolers;
        if (parsedSpoolers) {
          setSpoolers(parsedSpoolers);
        }
      }

      let mergedActiveFromDelta = false;
      const activeSid = selectedSessionIdRef.current;

      if (delta.serialLogDeltas && typeof delta.serialLogDeltas === "object") {
        for (const [deltaKey, rawSlice] of Object.entries(
          delta.serialLogDeltas,
        )) {
          if (!rawSlice || typeof rawSlice !== "object") {
            continue;
          }
          const sliceRecord = rawSlice as Record<string, unknown>;
          const lines = Array.isArray(sliceRecord.lines)
            ? sliceRecord.lines.filter(
                (item): item is string => typeof item === "string",
              )
            : [];
          const nextCursor =
            typeof sliceRecord.nextCursor === "number"
              ? sliceRecord.nextCursor
              : undefined;
          const droppedLines =
            typeof sliceRecord.droppedLines === "number"
              ? sliceRecord.droppedLines
              : undefined;
          const truncated = Boolean(sliceRecord.truncated);

          let targetSid: string | null = null;
          if (
            deltaKey === activeSid ||
            sessionsRef.current.some((s) => s.sessionId === deltaKey)
          ) {
            targetSid = deltaKey;
          } else if (activeSid) {
            const activeObj = sessionsRef.current.find(
              (s) => s.sessionId === activeSid,
            );
            if (activeObj?.path === deltaKey) {
              targetSid = activeSid;
            }
          }

          if (targetSid) {
            mergeSessionStream(targetSid, {
              lines,
              nextCursor,
              droppedLines,
              truncated,
            });
            if (targetSid === activeSid) {
              mergedActiveFromDelta = true;
            }
          }
        }
      }

      if (!mergedActiveFromDelta && activeSid && delta.dirty?.logs) {
        const currentSession = sessionsRef.current.find(
          (s) => s.sessionId === activeSid,
        );
        if (currentSession && isActiveSessionState(currentSession.state)) {
          void pullSessionLines(activeSid, { interactive: false });
        }
      }
    },
    [mergeSessionStream, pullSessionLines],
  );

  // Sync active port filter input whenever switching active port or receiving saved prefs.
  useEffect(() => {
    const portChanged = activePort !== lastSyncedPortRef.current;
    if (portChanged) {
      if (filterSaveTimerRef.current !== null) {
        clearTimeout(filterSaveTimerRef.current);
        filterSaveTimerRef.current = null;
      }
      lastSyncedPortRef.current = activePort;
      filterDirtyRef.current = false;
      setFilterInput(
        activePort ? (prefs.serialFilters?.[activePort] ?? "") : "",
      );
      return;
    }

    if (!filterDirtyRef.current && activePort) {
      const saved = prefs.serialFilters?.[activePort] ?? "";
      setFilterInput((prev) => (prev === saved ? prev : saved));
    }
  }, [activePort, prefs.serialFilters]);

  // Clear line selections and stale decoded backtrace when switching sessions.
  useEffect(() => {
    setSelectedSeqs(new Set());
    setBacktraceResult(null);
    setBacktraceNotice(null);
  }, [selectedSessionId]);

  // Auto-scroll log stream when new visible lines arrive and auto-scroll is enabled.
  useEffect(() => {
    if (!autoScroll || !logContainerRef.current) {
      return;
    }
    logContainerRef.current.scrollTop = logContainerRef.current.scrollHeight;
  }, [autoScroll, visibleLines.length]);

  // React to streaming `toolInput` hints before `toolResult` arrives.
  useEffect(() => {
    if (!toolInput || toolInput === lastProcessedToolInputRef.current) {
      return;
    }
    lastProcessedToolInputRef.current = toolInput;
    const args = toolInput.arguments as Record<string, unknown> | undefined;
    if (!args) {
      return;
    }
    if (typeof args.environment === "string" && args.environment.trim()) {
      setSelectedEnv(args.environment.trim());
    }
    if (typeof args.port === "string" && args.port.trim()) {
      const portArg = args.port.trim();
      setSelectedPort((prev) => prev || portArg);
    }
    if (typeof args.baudRate === "number" && Number.isFinite(args.baudRate)) {
      setSelectedBaudRate(args.baudRate);
    }
    if (typeof args.projectDir === "string" && args.projectDir.trim()) {
      const projectDirArg = args.projectDir.trim();
      setActiveProjectDir((prev) => prev ?? projectDirArg);
    }
  }, [toolInput]);

  // React to `ontoolresult` pushes from `pio_serial_monitor`.
  useEffect(() => {
    if (!toolResult || toolResult === lastProcessedToolResultRef.current) {
      return;
    }
    lastProcessedToolResultRef.current = toolResult;

    if (toolResult.isError) {
      setActionError(
        extractSerialErrorMessage(
          toolResult as CallToolResult,
          "Serial monitor tool returned an error.",
        ),
      );
      return;
    }

    setActionError(null);
    const parsed = parseSerialMonitorPayload(toolResult.structuredContent);
    if (!parsed) {
      return;
    }

    const targetSid = applyMonitorPayload(parsed, {
      preferIncomingSession: true,
    });
    if (
      targetSid &&
      parsed.action === "start" &&
      parsed.lines === undefined
    ) {
      void pullSessionLines(targetSid, { interactive: false });
    }
    pollerRef.current?.notifyActivity();
  }, [applyMonitorPayload, pullSessionLines, toolResult]);

  // Hydrate cleanly on `{}` via snapshot + serial status, then start delta poller.
  useEffect(() => {
    isMountedRef.current = true;

    if (!app || !isConnected) {
      return () => {
        isMountedRef.current = false;
      };
    }

    if (!pollerRef.current) {
      pollerRef.current = createDeltaPoller({
        app,
        queue,
        activeIntervalMs:
          props.pollActiveIntervalMs ?? ACTIVE_POLL_INTERVAL_MS,
        idleIntervalMs: props.pollIdleIntervalMs ?? IDLE_POLL_INTERVAL_MS,
        getParams: (): DeltaPollParams => {
          const sid = selectedSessionIdRef.current;
          const cursor = sid
            ? (buffersRef.current[sid]?.cursor ?? 0)
            : undefined;
          return {
            ...(activeProjectDirRef.current
              ? { projectDir: activeProjectDirRef.current }
              : {}),
            sinceRevision: Math.max(0, revisionRef.current),
            ...(sid && cursor !== undefined
              ? { serialCursors: { [sid]: cursor } }
              : {}),
          };
        },
        onDelta: handleDelta,
      });
    }

    if (!initialHydrationStartedRef.current) {
      initialHydrationStartedRef.current = true;
      setBusyAction("hydrating");
      void Promise.all([
        queue.enqueueInteractive(() =>
          app.callServerTool({
            name: "pio_app_snapshot",
            arguments: {},
          }),
        ),
        queue.enqueueInteractive(() =>
          app.callServerTool({
            name: "pio_app_serial_poll",
            arguments: { action: "status" },
          }),
        ),
      ])
        .then(([snapshotRes, statusRes]) => {
          if (!isMountedRef.current) {
            return;
          }

          if (!snapshotRes.isError) {
            const snap = parseSerialSnapshotPayload(
              snapshotRes.structuredContent,
            );
            if (snap) {
              if (snap.revision !== undefined) {
                revisionRef.current = Math.max(
                  revisionRef.current,
                  snap.revision,
                );
              }
              if (snap.hasActiveProjectDir && snap.activeProjectDir) {
                activeProjectDirRef.current = snap.activeProjectDir;
                setActiveProjectDir(snap.activeProjectDir);
              }
              if (snap.projectContext) {
                setProjectContext(snap.projectContext);
              }
              if (snap.devices) {
                setDevices((prev) =>
                  prev.length > 0 ? prev : snap.devices ?? prev,
                );
              }
              if (snap.spoolers) {
                setSpoolers(snap.spoolers);
              }
              if (snap.prefs) {
                mergeIncomingPrefs(snap.prefs);
              }
            }
          }

          if (statusRes.isError) {
            setActionError(
              extractSerialErrorMessage(
                statusRes,
                "Failed to load serial monitor status.",
              ),
            );
          } else {
            const statusPayload = parseSerialMonitorPayload(
              statusRes.structuredContent,
            );
            if (statusPayload) {
              const sid = applyMonitorPayload(statusPayload);
              if (sid && (buffersRef.current[sid]?.cursor ?? 0) === 0) {
                void pullSessionLines(sid, { interactive: false });
              }
            }
          }
        })
        .catch((err: unknown) => {
          if (!isMountedRef.current) {
            return;
          }
          setActionError(
            err instanceof Error
              ? err.message
              : "Failed to hydrate serial workbench.",
          );
        })
        .finally(() => {
          if (isMountedRef.current) {
            setBusyAction((prev) => (prev === "hydrating" ? null : prev));
            pollerRef.current?.start();
          }
        });
    } else {
      pollerRef.current.start();
    }

    return () => {
      isMountedRef.current = false;
      pollerRef.current?.stop();
      if (filterSaveTimerRef.current !== null) {
        clearTimeout(filterSaveTimerRef.current);
        filterSaveTimerRef.current = null;
      }
    };
  }, [
    app,
    applyMonitorPayload,
    handleDelta,
    isConnected,
    mergeIncomingPrefs,
    props.pollActiveIntervalMs,
    props.pollIdleIntervalMs,
    pullSessionLines,
    queue,
  ]);

  const persistPortFilter = useCallback(
    async (port: string, pattern: string): Promise<void> => {
      if (!app || !port) {
        return;
      }
      const nextFilters: Record<string, string> = {
        ...(prefsRef.current.serialFilters ?? {}),
        [port]: pattern,
      };
      const optimisticPrefs: SerialPrefs = {
        ...prefsRef.current,
        serialFilters: nextFilters,
      };
      prefsRef.current = optimisticPrefs;
      setPrefs(optimisticPrefs);

      try {
        const res = await queue.enqueueInteractive(() =>
          app.callServerTool({
            name: "pio_app_save_prefs",
            arguments: { serialFilters: nextFilters },
          }),
        );
        if (!isMountedRef.current) {
          return;
        }
        if (res.isError) {
          setActionError(
            extractSerialErrorMessage(
              res,
              "Failed to persist serial filter preference.",
            ),
          );
          return;
        }
        const saved = parseSerialPrefs(res.structuredContent);
        if (saved) {
          mergeIncomingPrefs(saved);
        }
        filterDirtyRef.current = false;
      } catch (err) {
        if (isMountedRef.current) {
          setActionError(
            err instanceof Error
              ? err.message
              : "Failed to persist serial filter preference.",
          );
        }
      }
    },
    [app, mergeIncomingPrefs, queue],
  );

  const scheduleFilterSave = useCallback(
    (port: string, pattern: string) => {
      if (filterSaveTimerRef.current !== null) {
        clearTimeout(filterSaveTimerRef.current);
        filterSaveTimerRef.current = null;
      }
      if (!port) {
        return;
      }
      const { error: syntaxErr } = compileFilterRegex(pattern);
      if (syntaxErr) {
        return;
      }
      if (filterDebounceMs <= 0) {
        void persistPortFilter(port, pattern);
        return;
      }
      filterSaveTimerRef.current = setTimeout(() => {
        filterSaveTimerRef.current = null;
        void persistPortFilter(port, pattern);
      }, filterDebounceMs);
    },
    [filterDebounceMs, persistPortFilter],
  );

  const handleFilterChange = (event: ChangeEvent<HTMLInputElement>) => {
    const nextValue = event.target.value;
    filterDirtyRef.current = true;
    setFilterInput(nextValue);
    scheduleFilterSave(activePort, nextValue);
  };

  const handleFilterBlur = () => {
    if (!filterDirtyRef.current || !activePort || filterRegexError) {
      return;
    }
    if (filterSaveTimerRef.current !== null) {
      clearTimeout(filterSaveTimerRef.current);
      filterSaveTimerRef.current = null;
    }
    void persistPortFilter(activePort, filterInput);
  };

  const handleClearFilter = () => {
    filterDirtyRef.current = false;
    setFilterInput("");
    if (filterSaveTimerRef.current !== null) {
      clearTimeout(filterSaveTimerRef.current);
      filterSaveTimerRef.current = null;
    }
    if (activePort) {
      void persistPortFilter(activePort, "");
    }
  };

  const handlePortChange = (event: ChangeEvent<HTMLSelectElement>) => {
    const nextPort = event.target.value;
    setSelectedPort(nextPort);
    const matching =
      sessions.find(
        (s) => s.path === nextPort && isActiveSessionState(s.state),
      ) ??
      sessions.find((s) => s.path === nextPort) ??
      null;
    if (matching) {
      selectedSessionIdRef.current = matching.sessionId;
      setSelectedSessionId(matching.sessionId);
      setSelectedBaudRate(matching.baudRate);
    } else {
      selectedSessionIdRef.current = null;
      setSelectedSessionId(null);
    }
  };

  const handleSessionSelectChange = (event: ChangeEvent<HTMLSelectElement>) => {
    const nextSid = event.target.value || null;
    selectedSessionIdRef.current = nextSid;
    setSelectedSessionId(nextSid);
    const matched = nextSid
      ? sessions.find((s) => s.sessionId === nextSid)
      : undefined;
    if (matched) {
      setSelectedPort(matched.path);
      setSelectedBaudRate(matched.baudRate);
      if ((buffersRef.current[matched.sessionId]?.cursor ?? 0) === 0) {
        void pullSessionLines(matched.sessionId, { interactive: false });
      }
    }
  };

  const handleStart = async () => {
    if (!app) {
      return;
    }
    setBusyAction("start");
    setActionError(null);
    setNotice(null);
    const targetPort = selectedPort || activePort;
    try {
      const startArgs: Record<string, unknown> = {
        action: "start",
        baudRate: selectedBaudRate,
      };
      if (effectiveProjectDir) {
        startArgs.projectDir = effectiveProjectDir;
      }
      if (targetPort) {
        startArgs.port = targetPort;
      }
      const res = await queue.enqueueInteractive(() =>
        app.callServerTool({
          name: "pio_serial_monitor",
          arguments: startArgs,
        }),
      );
      if (!isMountedRef.current) {
        return;
      }
      if (res.isError) {
        setActionError(
          extractSerialErrorMessage(res, "Failed to start serial session."),
        );
        return;
      }
      const parsed = parseSerialMonitorPayload(res.structuredContent);
      if (parsed) {
        const sid = applyMonitorPayload(parsed, {
          preferIncomingSession: true,
        });
        if (sid) {
          setNotice(
            `Started ${sid} on ${parsed.port ?? (targetPort || "serial")} @ ${selectedBaudRate} baud.`,
          );
          void pullSessionLines(sid, { interactive: false });
        }
      }
      pollerRef.current?.notifyActivity();
    } catch (err) {
      if (isMountedRef.current) {
        setActionError(
          err instanceof Error ? err.message : "Failed to start serial session.",
        );
      }
    } finally {
      if (isMountedRef.current) {
        setBusyAction(null);
      }
    }
  };

  const handleStop = async () => {
    if (!app || !activeSession) {
      return;
    }
    setBusyAction("stop");
    setActionError(null);
    setNotice(null);
    try {
      const res = await queue.enqueueInteractive(() =>
        app.callServerTool({
          name: "pio_serial_monitor",
          arguments: {
            action: "stop",
            sessionId: activeSession.sessionId,
          },
        }),
      );
      if (!isMountedRef.current) {
        return;
      }
      if (res.isError) {
        setActionError(
          extractSerialErrorMessage(res, "Failed to stop serial session."),
        );
        return;
      }
      const parsed = parseSerialMonitorPayload(res.structuredContent);
      if (parsed) {
        applyMonitorPayload(parsed, { preferIncomingSession: true });
      }
      setNotice(`Stopped serial session ${activeSession.sessionId}.`);
      pollerRef.current?.notifyActivity();
    } catch (err) {
      if (isMountedRef.current) {
        setActionError(
          err instanceof Error ? err.message : "Failed to stop serial session.",
        );
      }
    } finally {
      if (isMountedRef.current) {
        setBusyAction(null);
      }
    }
  };

  const handleRefresh = async () => {
    if (!app) {
      return;
    }
    setBusyAction("refresh");
    setActionError(null);
    try {
      const res = await queue.enqueueInteractive(() =>
        app.callServerTool({
          name: "pio_app_serial_poll",
          arguments: { action: "status" },
        }),
      );
      if (!isMountedRef.current) {
        return;
      }
      if (res.isError) {
        setActionError(
          extractSerialErrorMessage(res, "Failed to refresh serial status."),
        );
        return;
      }
      const parsed = parseSerialMonitorPayload(res.structuredContent);
      if (parsed) {
        const sid = applyMonitorPayload(parsed);
        if (sid && (buffersRef.current[sid]?.cursor ?? 0) === 0) {
          void pullSessionLines(sid, { interactive: false });
        }
      }
      pollerRef.current?.notifyActivity();
    } catch (err) {
      if (isMountedRef.current) {
        setActionError(
          err instanceof Error
            ? err.message
            : "Failed to refresh serial status.",
        );
      }
    } finally {
      if (isMountedRef.current) {
        setBusyAction(null);
      }
    }
  };

  const handleReadNow = async () => {
    if (!activeSession) {
      return;
    }
    setBusyAction("read");
    setActionError(null);
    try {
      await pullSessionLines(activeSession.sessionId, { interactive: true });
      pollerRef.current?.notifyActivity();
    } finally {
      if (isMountedRef.current) {
        setBusyAction(null);
      }
    }
  };

  const toggleLineSelection = (seq: number) => {
    setSelectedSeqs((prev) => {
      const next = new Set(prev);
      if (next.has(seq)) {
        next.delete(seq);
      } else {
        next.add(seq);
      }
      return next;
    });
  };

  const handleSelectVisible = () => {
    setSelectedSeqs(new Set(visibleLines.map((line) => line.seq)));
  };

  const handleClearSelection = () => {
    setSelectedSeqs(new Set());
  };

  const handleClearBufferView = () => {
    if (!selectedSessionId) {
      return;
    }
    const existing = buffersRef.current[selectedSessionId];
    if (!existing) {
      return;
    }
    const cleared: SerialBufferState = {
      ...existing,
      lines: [],
    };
    buffersRef.current = {
      ...buffersRef.current,
      [selectedSessionId]: cleared,
    };
    setBuffers(buffersRef.current);
    setSelectedSeqs(new Set());
  };

  const handleAttachLines = async () => {
    if (selectedLines.length === 0) {
      return;
    }
    const formatted = formatSelectedLinesContext(selectedLines, {
      port: activePort || null,
      sessionId: activeSession?.sessionId ?? null,
      baudRate: activeSession?.baudRate ?? selectedBaudRate,
    });
    const ok = await attachModelContext(app, {
      content: [{ type: "text", text: formatted }],
    });
    if (!isMountedRef.current) {
      return;
    }
    if (ok) {
      setNotice(`Attached ${selectedLines.length} line(s) to model context.`);
    } else {
      setActionError("Unable to attach model context on this surface.");
    }
  };

  const handleDecodeBacktrace = async () => {
    if (!app || selectedLines.length === 0) {
      return;
    }
    const selectedText = selectedLines.map((line) => line.plain).join("\n");
    if (!effectiveProjectDir || !effectiveEnv) {
      setBacktraceResult(null);
      setBacktraceNotice(
        "Project directory or environment is unavailable for offline ELF decoding.",
      );
      return;
    }

    setIsDecodingBacktrace(true);
    setBacktraceNotice(null);
    setActionError(null);
    try {
      const res = await queue.enqueueInteractive(() =>
        app.callServerTool({
          name: "pio_decode_backtrace",
          arguments: {
            projectDir: effectiveProjectDir,
            environment: effectiveEnv,
            text: selectedText,
          },
        }),
      );
      if (!isMountedRef.current) {
        return;
      }
      if (res.isError) {
        setActionError(
          extractSerialErrorMessage(res, "Failed to decode crash backtrace."),
        );
        return;
      }
      const parsed = parseSerialBacktraceResult(res.structuredContent);
      if (!parsed) {
        setActionError("Unexpected backtrace payload from server.");
        return;
      }
      setBacktraceResult(parsed);
      setBacktraceNotice(
        parsed.ok
          ? `Decoded ${parsed.frames.length} frame(s) for ${parsed.environment}.`
          : `Backtrace decode finished (${parsed.error ?? "unresolved"}) for ${parsed.environment}.`,
      );
    } catch (err) {
      if (isMountedRef.current) {
        setActionError(
          err instanceof Error
            ? err.message
            : "Failed to decode crash backtrace.",
        );
      }
    } finally {
      if (isMountedRef.current) {
        setIsDecodingBacktrace(false);
      }
    }
  };

  const handleAskAgent = async () => {
    const selectedText = selectedLines.map((line) => line.plain).join("\n");
    if (!selectedText && !backtraceResult) {
      return;
    }
    setIsSendingMessage(true);
    setActionError(null);
    try {
      const prompt = formatBacktracePrompt(selectedText, {
        projectDir: effectiveProjectDir,
        environment: effectiveEnv || null,
        port: activePort || null,
        backtrace: backtraceResult,
      });
      const outcome = await sendChatMessage(app, prompt, "current");
      if (!isMountedRef.current) {
        return;
      }
      if (outcome.sent) {
        setNotice("Sent diagnostic request to conversation.");
      } else {
        setActionError("Unable to send chat message on this surface.");
      }
    } finally {
      if (isMountedRef.current) {
        setIsSendingMessage(false);
      }
    }
  };

  const handleSendTx = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!app || !activeSession || !isSessionOpen) {
      return;
    }
    if (txInput.length === 0 && !appendNewline) {
      return;
    }

    setIsSendingTx(true);
    setActionError(null);
    setNotice(null);
    try {
      const res = await queue.enqueueInteractive(() =>
        app.callServerTool({
          name: "pio_serial_write",
          arguments: {
            sessionId: activeSession.sessionId,
            data: txInput,
            appendNewline,
          },
        }),
      );
      if (!isMountedRef.current) {
        return;
      }
      if (res.isError) {
        setActionError(
          extractSerialErrorMessage(res, "Failed to write to serial port."),
        );
        return;
      }
      const sc = res.structuredContent as { bytesWritten?: unknown } | undefined;
      const bytesWritten =
        typeof sc?.bytesWritten === "number" ? sc.bytesWritten : undefined;
      setTxInput("");
      setNotice(
        bytesWritten !== undefined
          ? `Sent ${bytesWritten} byte(s) to ${activeSession.path}.`
          : `Sent data to ${activeSession.path}.`,
      );
      pollerRef.current?.notifyActivity();
      void pullSessionLines(activeSession.sessionId, { interactive: false });
    } catch (err) {
      if (isMountedRef.current) {
        setActionError(
          err instanceof Error
            ? err.message
            : "Failed to write to serial port.",
        );
      }
    } finally {
      if (isMountedRef.current) {
        setIsSendingTx(false);
      }
    }
  };

  const readSpoolTailIntoDrawer = useCallback(
    async (logPath: string) => {
      if (!app || !logPath) {
        return;
      }
      setSpoolDrawer({
        open: true,
        loading: true,
        logPath,
        text: "",
        bytesReturned: 0,
        truncated: false,
        error: null,
      });

      const args: Record<string, unknown> = { logPath };
      if (effectiveProjectDir) {
        args.projectDir = effectiveProjectDir;
      }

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
          setSpoolDrawer((prev) => ({
            ...prev,
            loading: false,
            error: extractSerialErrorMessage(
              res,
              "Unable to read spool log tail from server.",
            ),
          }));
          return;
        }
        const parsed = parseSerialLogTailResult(res.structuredContent);
        if (!parsed) {
          setSpoolDrawer((prev) => ({
            ...prev,
            loading: false,
            error: "Unexpected spool log tail payload from server.",
          }));
          return;
        }
        setSpoolDrawer({
          open: true,
          loading: false,
          logPath: parsed.logPath ?? logPath,
          text: parsed.text,
          bytesReturned: parsed.bytesReturned,
          truncated: parsed.truncated,
          error: null,
        });
      } catch (err) {
        if (isMountedRef.current) {
          setSpoolDrawer((prev) => ({
            ...prev,
            loading: false,
            error:
              err instanceof Error
                ? err.message
                : "Unable to read spool log tail from server.",
          }));
        }
      }
    },
    [app, effectiveProjectDir, queue],
  );

  const handleOpenSpoolFile = async () => {
    if (!app || !effectiveSpoolLogPath) {
      return;
    }
    setIsOpeningSpool(true);
    setActionError(null);
    setNotice(null);
    try {
      const opened = await openWorkspaceFile(app, effectiveSpoolLogPath);
      if (!isMountedRef.current) {
        return;
      }
      if (opened) {
        setNotice("Opened spool file in side pane.");
        return;
      }
      await readSpoolTailIntoDrawer(effectiveSpoolLogPath);
    } finally {
      if (isMountedRef.current) {
        setIsOpeningSpool(false);
      }
    }
  };

  const allowAttachContext = canUpdateModelContext(app);
  const allowSendMessage = canSendMessage(app);

  return (
    <main
      className="agy-shell agy-serial"
      data-surface={isGlobalSurface ? "global" : "pane"}
    >
      <section className="agy-card agy-serial-topbar">
        <div className="agy-header">
          <div className="agy-serial-brand">
            <h1 className="agy-title">PIO Serial Monitor</h1>
            <span
              className={`agy-badge ${
                hostError
                  ? "agy-badge--danger"
                  : isConnected
                    ? "agy-badge--success"
                    : "agy-badge--warning"
              }`}
            >
              {hostError
                ? "Disconnected"
                : isConnected
                  ? "Connected"
                  : "Connecting"}
            </span>
            {activeSession && (
              <span
                className={`agy-badge ${getSessionBadgeClass(activeSession.state)}`}
              >
                {activeSession.sessionId} ({activeSession.state})
              </span>
            )}
            {effectiveDroppedLines > 0 ? (
              <span className="agy-badge agy-badge--warning">
                Dropped {effectiveDroppedLines} old line(s)
              </span>
            ) : activeBuffer.truncated ? (
              <span className="agy-badge agy-badge--warning">
                Dropped old line(s) (truncated)
              </span>
            ) : null}
          </div>

          <div className="agy-serial-meta">
            {effectiveProjectDir && (
              <span className="agy-cockpit-path agy-mono">
                {effectiveProjectDir}
              </span>
            )}
          </div>
        </div>

        <div className="agy-serial-controls">
          <label className="agy-field agy-field--inline">
            <span className="agy-field-label">Port</span>
            <select
              aria-label="Serial port"
              className="agy-select agy-mono"
              value={activePort}
              onChange={handlePortChange}
              disabled={!isConnected || busyAction !== null}
            >
              {availablePorts.length === 0 ? (
                <option value="">No ports detected</option>
              ) : (
                availablePorts.map((port) => {
                  const dev = devices.find((d) => d.port === port);
                  const label = dev?.detectedBoard
                    ? `${port} (${dev.detectedBoard})`
                    : dev?.description
                      ? `${port} — ${dev.description}`
                      : port;
                  return (
                    <option key={port} value={port}>
                      {label}
                    </option>
                  );
                })
              )}
            </select>
          </label>

          {sessions.length > 0 && (
            <label className="agy-field agy-field--inline">
              <span className="agy-field-label">Session</span>
              <select
                aria-label="Serial session"
                className="agy-select agy-mono"
                value={selectedSessionId ?? ""}
                onChange={handleSessionSelectChange}
                disabled={!isConnected || busyAction !== null}
              >
                {sessions.map((session) => (
                  <option key={session.sessionId} value={session.sessionId}>
                    {session.sessionId} ({session.path} · {session.state})
                  </option>
                ))}
              </select>
            </label>
          )}

          <label className="agy-field agy-field--inline">
            <span className="agy-field-label">Baud</span>
            <select
              aria-label="Baud rate"
              className="agy-select agy-mono"
              value={String(selectedBaudRate)}
              onChange={(e) => setSelectedBaudRate(Number(e.target.value))}
              disabled={!isConnected || busyAction !== null || isSessionActive}
            >
              {BAUD_RATE_OPTIONS.map((rate) => (
                <option key={rate} value={String(rate)}>
                  {rate}
                </option>
              ))}
            </select>
          </label>

          <div className="agy-serial-btn-group">
            <button
              type="button"
              className="agy-btn"
              onClick={() => void handleStart()}
              disabled={
                !isConnected ||
                busyAction !== null ||
                isSessionActive ||
                (!activePort && !effectiveProjectDir)
              }
            >
              {busyAction === "start" ? "Starting..." : "Start"}
            </button>
            <button
              type="button"
              className="agy-btn agy-btn--danger"
              onClick={() => void handleStop()}
              disabled={!isConnected || busyAction !== null || !isSessionActive}
            >
              {busyAction === "stop" ? "Stopping..." : "Stop"}
            </button>
            <button
              type="button"
              className="agy-btn"
              onClick={() => void handleRefresh()}
              disabled={!isConnected || busyAction !== null}
            >
              {busyAction === "refresh" ? "Refreshing..." : "Refresh"}
            </button>
            <button
              type="button"
              className="agy-btn"
              onClick={() => void handleReadNow()}
              disabled={!isConnected || !activeSession || busyAction !== null}
            >
              {busyAction === "read" ? "Reading..." : "Read"}
            </button>
            <button
              type="button"
              className="agy-btn"
              onClick={() => void handleOpenSpoolFile()}
              disabled={
                !isConnected || !effectiveSpoolLogPath || isOpeningSpool
              }
            >
              {isOpeningSpool ? "Opening..." : "Open Spool File"}
            </button>
          </div>
        </div>
      </section>

      {hostError && (
        <section className="agy-card agy-cockpit-alert" role="alert">
          <span className="agy-cockpit-alert-text">
            Host connection error: {hostError.message}
          </span>
        </section>
      )}

      {toolCancelledReason && (
        <section className="agy-card" role="status">
          <span className="agy-subtitle">
            Serial tool call cancelled: {toolCancelledReason}
          </span>
        </section>
      )}

      {actionError && (
        <section className="agy-card agy-cockpit-alert" role="alert">
          <span className="agy-cockpit-alert-text">{actionError}</span>
          <button
            type="button"
            className="agy-btn agy-btn--xs"
            onClick={() => setActionError(null)}
          >
            Dismiss
          </button>
        </section>
      )}

      {notice && (
        <section className="agy-card agy-cockpit-notice" role="status">
          <span className="agy-badge agy-badge--info">Notice</span>
          <span className="agy-subtitle">{notice}</span>
          <button
            type="button"
            className="agy-btn agy-btn--xs"
            onClick={() => setNotice(null)}
          >
            Dismiss
          </button>
        </section>
      )}

      <section className="agy-card agy-serial-toolbar">
        <div className="agy-serial-filter-row">
          <label className="agy-field">
            <span className="agy-field-label">Filter</span>
            <input
              type="text"
              aria-label="Regex filter"
              className="agy-input agy-mono agy-serial-filter-input"
              placeholder={
                activePort
                  ? `Regex filter for ${activePort} (case-insensitive)`
                  : "Regex filter (case-insensitive)"
              }
              value={filterInput}
              onChange={handleFilterChange}
              onBlur={handleFilterBlur}
              disabled={!isConnected}
            />
          </label>
          {filterInput.length > 0 && (
            <button
              type="button"
              className="agy-btn agy-btn--xs"
              onClick={handleClearFilter}
            >
              Clear Filter
            </button>
          )}
          <span className="agy-subtitle agy-mono">
            Showing {visibleLines.length} of {activeBuffer.lines.length} line(s)
            · cursor {activeBuffer.cursor}
          </span>
        </div>

        {filterRegexError && (
          <p className="agy-serial-filter-warning" role="status">
            Invalid regex filter: {filterRegexError}
          </p>
        )}

        <div className="agy-serial-selection-bar">
          <button
            type="button"
            className="agy-btn agy-btn--xs"
            onClick={handleSelectVisible}
            disabled={visibleLines.length === 0}
          >
            Select Visible
          </button>
          <button
            type="button"
            className="agy-btn agy-btn--xs"
            onClick={handleClearSelection}
            disabled={selectedSeqs.size === 0}
          >
            Clear Selection
          </button>
          <button
            type="button"
            className="agy-btn agy-btn--xs"
            onClick={handleClearBufferView}
            disabled={activeBuffer.lines.length === 0}
          >
            Clear Output
          </button>

          {selectedLines.length > 0 && (
            <span className="agy-badge agy-badge--info">
              {selectedLines.length} selected
            </span>
          )}

          {availableEnvs.length > 0 && (
            <label className="agy-field agy-field--inline">
              <span className="agy-field-label">Env</span>
              <select
                aria-label="Target environment"
                className="agy-select agy-mono"
                value={effectiveEnv}
                onChange={(e) => setSelectedEnv(e.target.value)}
              >
                {availableEnvs.map((env) => (
                  <option key={env} value={env}>
                    {env}
                  </option>
                ))}
              </select>
            </label>
          )}

          <div className="agy-serial-selection-actions">
            {allowAttachContext && (
              <button
                type="button"
                className="agy-btn agy-btn--xs"
                onClick={() => void handleAttachLines()}
                disabled={selectedLines.length === 0}
              >
                Attach Lines
              </button>
            )}
            <button
              type="button"
              className="agy-btn agy-btn--xs"
              onClick={() => void handleDecodeBacktrace()}
              disabled={selectedLines.length === 0 || isDecodingBacktrace}
            >
              {isDecodingBacktrace ? "Decoding..." : "Decode Backtrace"}
            </button>
            {allowSendMessage && (
              <button
                type="button"
                className="agy-btn agy-btn--xs"
                onClick={() => void handleAskAgent()}
                disabled={
                  isSendingMessage ||
                  (selectedLines.length === 0 && backtraceResult === null)
                }
              >
                {isSendingMessage ? "Sending..." : "Ask Agent"}
              </button>
            )}
          </div>
        </div>
      </section>

      <section className="agy-card">
        <div className="agy-panel-header">
          <div className="agy-panel-title-group">
            <h2 className="agy-panel-title">Serial Output</h2>
            {activePort && (
              <span className="agy-badge agy-mono">{activePort}</span>
            )}
            {activeSession && (
              <span className="agy-badge agy-mono">
                {activeSession.baudRate} baud
              </span>
            )}
          </div>
          <label className="agy-checkbox-label">
            <input
              type="checkbox"
              checked={autoScroll}
              onChange={(e) => setAutoScroll(e.target.checked)}
            />
            <span>Auto-scroll</span>
          </label>
        </div>

        <div
          ref={logContainerRef}
          className="agy-ansi-log agy-serial-log"
          role="log"
          aria-label="Serial Output Stream"
          aria-live="polite"
        >
          {visibleLines.length === 0 ? (
            <span className="agy-ansi-empty">
              {activeBuffer.lines.length === 0
                ? activeSession
                  ? "No serial lines received yet."
                  : "Start or select a serial monitor session to stream output."
                : "No serial lines match the current regex filter."}
            </span>
          ) : (
            visibleLines.map((entry) => {
              const isSelected = selectedSeqs.has(entry.seq);
              return (
                <div
                  key={entry.seq}
                  className={`agy-serial-line-row${
                    isSelected ? " agy-serial-line-row--selected" : ""
                  }`}
                >
                  <input
                    type="checkbox"
                    className="agy-serial-line-check"
                    aria-label={`Select line ${entry.seq + 1}`}
                    checked={isSelected}
                    onChange={() => toggleLineSelection(entry.seq)}
                  />
                  <span className="agy-serial-line-num agy-mono">
                    {entry.seq + 1}
                  </span>
                  <span className="agy-serial-line-content agy-mono">
                    {entry.parsed.spans.length === 0
                      ? "\u00a0"
                      : entry.parsed.spans.map((span, spanIdx) =>
                          span.classes.length > 0 ? (
                            <span
                              key={spanIdx}
                              className={span.classes.join(" ")}
                            >
                              {span.text}
                            </span>
                          ) : (
                            <span key={spanIdx}>{span.text}</span>
                          ),
                        )}
                  </span>
                </div>
              );
            })
          )}
        </div>
      </section>

      {(backtraceResult || backtraceNotice) && (
        <section className="agy-card" aria-label="Decoded Backtrace Summary">
          <div className="agy-panel-header">
            <div className="agy-panel-title-group">
              <h2 className="agy-panel-title">Decoded Backtrace</h2>
              {backtraceResult && (
                <>
                  <span
                    className={`agy-badge ${
                      backtraceResult.ok
                        ? "agy-badge--success"
                        : "agy-badge--warning"
                    }`}
                  >
                    {backtraceResult.ok ? "Resolved" : "Unresolved"}
                  </span>
                  <span className="agy-badge agy-badge--info">
                    {backtraceResult.environment}
                  </span>
                </>
              )}
            </div>
            <button
              type="button"
              className="agy-btn agy-btn--xs"
              onClick={() => {
                setBacktraceResult(null);
                setBacktraceNotice(null);
              }}
            >
              Close
            </button>
          </div>

          {backtraceNotice && (
            <p className="agy-subtitle">{backtraceNotice}</p>
          )}

          {backtraceResult && (
            <div className="agy-diag-summary-block">
              {backtraceResult.causes.length > 0 && (
                <div className="agy-diag-causes">
                  {backtraceResult.causes.map((cause, idx) => (
                    <div key={idx} className="agy-diag-cause-item agy-mono">
                      {cause}
                    </div>
                  ))}
                </div>
              )}
              {backtraceResult.resetReasons.length > 0 && (
                <div className="agy-diag-meta-row">
                  {backtraceResult.resetReasons.map((reason, idx) => (
                    <span key={idx} className="agy-badge agy-badge--warning">
                      Reset: {reason}
                    </span>
                  ))}
                </div>
              )}
              {backtraceResult.frames.length > 0 ? (
                <ol className="agy-diag-frame-list">
                  {backtraceResult.frames.map((frame, idx) => {
                    const frameLabel =
                      frame.frame !== null
                        ? `#${frame.frame}`
                        : frame.register ?? frame.role;
                    const location = frame.file
                      ? frame.line !== null
                        ? `${frame.file}:${frame.line}`
                        : frame.file
                      : "??";
                    return (
                      <li
                        key={`${frame.address}:${idx}`}
                        className={`agy-diag-frame-row ${
                          frame.resolved
                            ? "agy-diag-frame-row--resolved"
                            : "agy-diag-frame-row--unresolved"
                        }`}
                      >
                        <div className="agy-diag-frame-main">
                          <span className="agy-badge agy-mono">
                            {frameLabel}
                          </span>
                          <span className="agy-mono agy-diag-addr">
                            {frame.address}
                          </span>
                          <span className="agy-mono agy-diag-fn">
                            {frame.function ?? "??"}
                          </span>
                        </div>
                        <div className="agy-diag-frame-sub">
                          {frame.file && isAbsoluteFilePath(frame.file) ? (
                            <button
                              type="button"
                              className="agy-btn agy-btn--xs agy-mono agy-diag-file-link"
                              onClick={() =>
                                void openWorkspaceFile(app, frame.file!)
                              }
                            >
                              {location}
                            </button>
                          ) : (
                            <span className="agy-mono agy-diag-file-muted">
                              {location}
                            </span>
                          )}
                        </div>
                      </li>
                    );
                  })}
                </ol>
              ) : (
                <p className="agy-empty-note">
                  No crash frames were extracted from the selected lines.
                </p>
              )}
            </div>
          )}
        </section>
      )}

      <section className="agy-card agy-serial-tx">
        <div className="agy-panel-header">
          <div className="agy-panel-title-group">
            <button
              type="button"
              className="agy-btn agy-btn--xs"
              aria-expanded={txExpanded}
              onClick={() => setTxExpanded((prev) => !prev)}
            >
              TX Console
            </button>
            <span
              className={`agy-badge ${
                isSessionOpen
                  ? "agy-badge--success"
                  : isSessionReconnecting
                    ? "agy-badge--warning"
                    : ""
              }`}
            >
              {isSessionOpen
                ? "Session Open"
                : isSessionReconnecting
                  ? "Reconnecting..."
                  : "No Open Session"}
            </span>
          </div>
        </div>

        {txExpanded && (
          <form className="agy-serial-tx-form" onSubmit={(e) => void handleSendTx(e)}>
            <input
              type="text"
              aria-label="TX command input"
              className="agy-input agy-mono agy-serial-tx-input"
              placeholder={
                isSessionOpen
                  ? `Send UART command to ${activeSession?.path ?? "serial"}...`
                  : "Start a serial session to enable TX..."
              }
              value={txInput}
              onChange={(e) => setTxInput(e.target.value)}
              disabled={!isSessionOpen || isSendingTx}
            />
            <label className="agy-checkbox-label">
              <input
                type="checkbox"
                aria-label="Append newline"
                checked={appendNewline}
                onChange={(e) => setAppendNewline(e.target.checked)}
                disabled={!isSessionOpen || isSendingTx}
              />
              <span>Append newline (\n)</span>
            </label>
            <button
              type="submit"
              className="agy-btn"
              disabled={
                !isSessionOpen ||
                isSendingTx ||
                (txInput.length === 0 && !appendNewline)
              }
            >
              {isSendingTx ? "Sending..." : "Send"}
            </button>
          </form>
        )}
      </section>

      {spoolDrawer.open && (
        <section
          className="agy-log-drawer"
          aria-label="Spool Log Tail Drawer"
        >
          <div className="agy-log-drawer-header">
            <div className="agy-panel-title-group">
              <h2 className="agy-drawer-title">Spool Log Tail</h2>
              {spoolDrawer.logPath && (
                <span className="agy-cockpit-path agy-mono">
                  {spoolDrawer.logPath}
                </span>
              )}
              <span className="agy-badge">
                {spoolDrawer.bytesReturned} bytes
              </span>
              {spoolDrawer.truncated && (
                <span className="agy-badge agy-badge--warning">Truncated</span>
              )}
            </div>
            <div className="agy-drawer-actions">
              <button
                type="button"
                className="agy-btn agy-btn--xs"
                onClick={() => {
                  if (spoolDrawer.logPath) {
                    void readSpoolTailIntoDrawer(spoolDrawer.logPath);
                  }
                }}
                disabled={spoolDrawer.loading || !spoolDrawer.logPath}
              >
                {spoolDrawer.loading ? "Loading..." : "Reload"}
              </button>
              <button
                type="button"
                className="agy-btn agy-btn--xs"
                onClick={() => setSpoolDrawer(INITIAL_SPOOL_DRAWER)}
              >
                Close
              </button>
            </div>
          </div>

          {spoolDrawer.error ? (
            <p className="agy-error-note">{spoolDrawer.error}</p>
          ) : spoolDrawer.loading ? (
            <p className="agy-subtitle">Reading redacted spool tail...</p>
          ) : (
            <SafeAnsiLog
              text={spoolDrawer.text}
              className="agy-log-drawer-viewer"
              emptyLabel="Spool file is empty."
            />
          )}
        </section>
      )}
    </main>
  );
}
