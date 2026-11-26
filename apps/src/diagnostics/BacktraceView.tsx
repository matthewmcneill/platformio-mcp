/**
 * Crash Backtrace & Offline Coredump Diagnostic View
 * Renders `pio_decode_backtrace` outputs in both `backtrace` (symbolized crash
 * frames + inlined calls + causes) and `coredump` (crashed task, registers,
 * GDB stack lines, and redacted ANSI analyzer output) modes with capability-gated
 * model context attachment, background chat investigation, and file-jump fallback.
 *
 * Provides:
 * - BacktraceViewProps: Component props for `<BacktraceView />`.
 * - BacktraceView: React component rendering crash backtrace or coredump details.
 */

import type { App } from "@modelcontextprotocol/ext-apps";
import { useState, type JSX } from "react";
import {
  attachModelContext,
  canSendMessage,
  canUpdateModelContext,
  openWorkspaceFile,
  sendChatMessage,
} from "../shared/bridge";
import { SafeAnsiLog } from "../shared/safe-ansi";
import {
  formatFileLocation,
  isAbsoluteFilePath,
  type BacktraceFrame,
  type BacktraceReportPayload,
  type CoredumpReportPayload,
  type ParsedBacktraceWidget,
} from "./types";

/**
 * Props accepted by {@link BacktraceView}.
 */
export interface BacktraceViewProps {
  app: App | null; // Connected MCP App instance (null prior to connect)
  payload: ParsedBacktraceWidget; // Normalized backtrace or coredump structured payload
  isGlobalSurface: boolean; // True when rendered in a capability-restricted global sidebar
}

interface PathFallbackState {
  location: string;
  copied: boolean;
}

function getArtifactIdentityBadge(artifactIdentity?: string): {
  label: string;
  className: string;
} | null {
  if (!artifactIdentity) {
    return null;
  }
  if (artifactIdentity === "matched_expected_elf") {
    return { label: "matched_expected_elf", className: "agy-badge--success" };
  }
  if (artifactIdentity === "current_elf_only") {
    return { label: "current_elf_only", className: "agy-badge--warning" };
  }
  return { label: artifactIdentity, className: "agy-badge--info" };
}

function formatFrameContextText(
  frame: BacktraceFrame,
  index: number,
  payload: BacktraceReportPayload,
): string {
  const frameTag =
    frame.frame !== null
      ? `#${frame.frame}`
      : frame.register
        ? `${frame.register} (${frame.role})`
        : `#${index} (${frame.role})`;
  const location = formatFileLocation(frame.file, frame.line);
  const fnName = frame.function ?? "??";
  const lines = [
    `Crash frame ${frameTag}: ${frame.address} in ${fnName} at ${location}`,
    `Environment: ${payload.environment || "unknown"}`,
  ];
  if (payload.elf?.sha256) {
    lines.push(`ELF SHA-256: ${payload.elf.sha256}`);
  }
  if (payload.causes.length > 0) {
    lines.push(`Cause: ${payload.causes.join("; ")}`);
  }
  return lines.join("\n");
}

function formatInvestigationPrompt(payload: ParsedBacktraceWidget): string {
  if (payload.mode === "coredump") {
    const details = [
      `Investigate firmware coredump in ${payload.projectDir || "workspace"} (env: ${payload.environment || "unknown"}).`,
    ];
    if (payload.crashedTask) {
      details.push(`Crashed task: ${payload.crashedTask}`);
    }
    if (payload.reason) {
      details.push(`Reason: ${payload.reason}`);
    }
    if (payload.elf?.sha256) {
      details.push(`ELF SHA-256: ${payload.elf.sha256}`);
    }
    if (payload.backtrace.length > 0) {
      details.push(`Top frames:\n${payload.backtrace.slice(0, 6).join("\n")}`);
    }
    return details.join("\n");
  }

  const topFrames = payload.frames.slice(0, 6).map((frame, idx) => {
    const loc = formatFileLocation(frame.file, frame.line);
    return `#${frame.frame ?? idx} ${frame.address} ${frame.function ?? "??"} (${loc})`;
  });
  const lines = [
    `Investigate firmware crash backtrace in ${payload.projectDir || "workspace"} (env: ${payload.environment || "unknown"}).`,
  ];
  if (payload.causes.length > 0) {
    lines.push(`Causes: ${payload.causes.join("; ")}`);
  }
  if (payload.elf?.sha256) {
    lines.push(`ELF SHA-256: ${payload.elf.sha256}`);
  }
  if (topFrames.length > 0) {
    lines.push(`Frames:\n${topFrames.join("\n")}`);
  }
  return lines.join("\n");
}

/**
 * Renders decoded crash backtraces and offline coredump analyses with source file
 * jumps, copy fallback, and host-capability-gated agent actions.
 *
 * @param props - Connected app handle, normalized payload, and surface flag.
 * @returns Backtrace or coredump diagnostic panel.
 */
export function BacktraceView({
  app,
  payload,
  isGlobalSurface,
}: BacktraceViewProps): JSX.Element {
  const [pathFallback, setPathFallback] = useState<PathFallbackState | null>(
    null,
  );
  const [attachedKey, setAttachedKey] = useState<string | null>(null);
  const [investigateStatus, setInvestigateStatus] = useState<string | null>(
    null,
  );
  const [investigateBusy, setInvestigateBusy] = useState(false);

  const allowAttachContext = canUpdateModelContext(app);
  const allowSendMessage = canSendMessage(app);

  const handleOpenFileLocation = async (
    filePath: string,
    line: number | null,
  ): Promise<void> => {
    const location = formatFileLocation(filePath, line);
    const opened = await openWorkspaceFile(app, filePath);
    if (opened) {
      setPathFallback(null);
      return;
    }
    setPathFallback({ location, copied: false });
  };

  const handleCopyFallbackPath = async (): Promise<void> => {
    if (!pathFallback) {
      return;
    }
    try {
      if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(pathFallback.location);
      }
      setPathFallback({ ...pathFallback, copied: true });
    } catch {
      setPathFallback({ ...pathFallback, copied: false });
    }
  };

  const handleAttachFrame = async (
    frameKey: string,
    summaryText: string,
  ): Promise<void> => {
    const ok = await attachModelContext(app, {
      content: [{ type: "text", text: summaryText }],
    });
    if (ok) {
      setAttachedKey(frameKey);
    }
  };

  const handleInvestigateInBackground = async (): Promise<void> => {
    if (investigateBusy) {
      return;
    }
    setInvestigateBusy(true);
    setInvestigateStatus(null);
    try {
      const result = await sendChatMessage(
        app,
        formatInvestigationPrompt(payload),
        "new",
      );
      if (result.sent) {
        setInvestigateStatus(
          result.conversationId
            ? `Background investigation started (${result.conversationId})`
            : "Background investigation started",
        );
      } else {
        setInvestigateStatus("Unable to start background investigation.");
      }
    } finally {
      setInvestigateBusy(false);
    }
  };

  const elfSha = payload.elf?.sha256;

  return (
    <div className="agy-diag-view" data-testid="backtrace-view">
      <section className="agy-card">
        <div className="agy-header">
          <div className="agy-diag-title-group">
            <h1 className="agy-title">
              {payload.mode === "coredump"
                ? "Offline Coredump Analysis"
                : "Crash Backtrace Decoder"}
            </h1>
            {payload.environment && (
              <span className="agy-badge agy-badge--info">
                {payload.environment}
              </span>
            )}
            <span
              className={`agy-badge ${
                payload.ok ? "agy-badge--success" : "agy-badge--warning"
              }`}
            >
              {payload.mode === "coredump"
                ? payload.analyzed
                  ? "Analyzed"
                  : "Captured"
                : payload.ok
                  ? "Resolved"
                  : "Unresolved"}
            </span>
          </div>

          <div className="agy-diag-badges">
            {elfSha && (
              <span
                className="agy-badge agy-mono"
                title={`ELF SHA-256: ${elfSha}`}
              >
                ELF {elfSha.slice(0, 12)}
              </span>
            )}
            {payload.mode === "backtrace" &&
              (() => {
                const badge = getArtifactIdentityBadge(payload.artifactIdentity);
                return badge ? (
                  <span className={`agy-badge ${badge.className}`}>
                    {badge.label}
                  </span>
                ) : null;
              })()}
            {payload.mode === "coredump" && payload.coreSha256 && (
              <span
                className="agy-badge agy-mono"
                title={`Core SHA-256: ${payload.coreSha256}`}
              >
                Core {payload.coreSha256.slice(0, 12)}
              </span>
            )}
            {isGlobalSurface && (
              <span className="agy-badge">Global Surface</span>
            )}
          </div>
        </div>

        {payload.mode === "backtrace" ? (
          <BacktraceSummarySection payload={payload} />
        ) : (
          <CoredumpSummarySection payload={payload} />
        )}

        <div className="agy-diag-actions-bar">
          {allowSendMessage && (
            <button
              type="button"
              className="agy-btn"
              disabled={investigateBusy}
              onClick={() => void handleInvestigateInBackground()}
            >
              {investigateBusy ? "Starting..." : "Investigate in Background"}
            </button>
          )}
          {payload.mode === "coredump" && allowAttachContext && (
            <button
              type="button"
              className="agy-btn"
              onClick={() =>
                void handleAttachFrame(
                  "coredump-summary",
                  formatInvestigationPrompt(payload),
                )
              }
            >
              {attachedKey === "coredump-summary" ? "Attached" : "Attach Frame"}
            </button>
          )}
          {investigateStatus && (
            <span className="agy-badge agy-badge--info">
              {investigateStatus}
            </span>
          )}
        </div>
      </section>

      {pathFallback && (
        <section
          className="agy-card agy-diag-path-fallback"
          aria-label="Copyable File Location Fallback"
        >
          <span className="agy-subtitle">
            Side-pane jump unavailable; copy path manually:
          </span>
          <code className="agy-mono agy-diag-fallback-code">
            {pathFallback.location}
          </code>
          <button
            type="button"
            className="agy-btn agy-btn--xs"
            onClick={() => void handleCopyFallbackPath()}
          >
            {pathFallback.copied ? "Copied" : "Copy Path"}
          </button>
        </section>
      )}

      {payload.mode === "backtrace" ? (
        <BacktraceFramesPanel
          payload={payload}
          allowAttachContext={allowAttachContext}
          attachedKey={attachedKey}
          onOpenFile={handleOpenFileLocation}
          onAttachFrame={handleAttachFrame}
        />
      ) : (
        <CoredumpDetailsPanel
          payload={payload}
          allowAttachContext={allowAttachContext}
          attachedKey={attachedKey}
          onAttachFrame={handleAttachFrame}
        />
      )}
    </div>
  );
}

function BacktraceSummarySection({
  payload,
}: {
  payload: BacktraceReportPayload;
}): JSX.Element {
  return (
    <div className="agy-diag-summary-block">
      {payload.causes.length > 0 && (
        <div className="agy-diag-causes">
          {payload.causes.map((cause, idx) => (
            <div key={idx} className="agy-diag-cause-item agy-mono">
              {cause}
            </div>
          ))}
        </div>
      )}

      <div className="agy-diag-meta-row">
        {payload.resetReasons.map((reason, idx) => (
          <span key={idx} className="agy-badge agy-badge--warning">
            Reset: {reason}
          </span>
        ))}
        {payload.backtraceCorrupted && (
          <span className="agy-badge agy-badge--danger">
            Backtrace Corrupted
          </span>
        )}
        {payload.error && (
          <span className="agy-badge agy-badge--danger">
            Error: {payload.error}
          </span>
        )}
        {payload.projectDir && (
          <span className="agy-subtitle agy-mono">{payload.projectDir}</span>
        )}
      </div>
    </div>
  );
}

function CoredumpSummarySection({
  payload,
}: {
  payload: CoredumpReportPayload;
}): JSX.Element {
  return (
    <div className="agy-diag-summary-block">
      <dl className="agy-config-grid">
        <dt>Crashed Task</dt>
        <dd className="agy-mono">{payload.crashedTask ?? "Unknown"}</dd>
        <dt>Reason</dt>
        <dd className="agy-mono">{payload.reason ?? "Not reported"}</dd>
        {payload.elfPath && (
          <>
            <dt>ELF Path</dt>
            <dd className="agy-mono">{payload.elfPath}</dd>
          </>
        )}
        {payload.analysisUnavailable && (
          <>
            <dt>Analyzer Status</dt>
            <dd className="agy-mono">{payload.analysisUnavailable}</dd>
          </>
        )}
      </dl>
    </div>
  );
}

function BacktraceFramesPanel({
  payload,
  allowAttachContext,
  attachedKey,
  onOpenFile,
  onAttachFrame,
}: {
  payload: BacktraceReportPayload;
  allowAttachContext: boolean;
  attachedKey: string | null;
  onOpenFile: (file: string, line: number | null) => Promise<void>;
  onAttachFrame: (frameKey: string, summary: string) => Promise<void>;
}): JSX.Element {
  return (
    <section className="agy-card" aria-label="Decoded Stack Frames">
      <div className="agy-panel-header">
        <h2 className="agy-panel-title">
          Stack &amp; Register Frames ({payload.frames.length})
        </h2>
      </div>

      {payload.frames.length === 0 ? (
        <p className="agy-empty-note">
          No crash addresses were extracted from this diagnostic report.
        </p>
      ) : (
        <ol className="agy-diag-frame-list">
          {payload.frames.map((frame, index) => {
            const frameKey = `${frame.address}:${index}`;
            const locationText = formatFileLocation(frame.file, frame.line);
            const canJump = isAbsoluteFilePath(frame.file);
            const label =
              frame.frame !== null
                ? `#${frame.frame}`
                : frame.register
                  ? frame.register
                  : frame.role;

            return (
              <li
                key={frameKey}
                className={`agy-diag-frame-row ${
                  frame.resolved
                    ? "agy-diag-frame-row--resolved"
                    : "agy-diag-frame-row--unresolved"
                }`}
              >
                <div className="agy-diag-frame-main">
                  <span className="agy-badge agy-mono">{label}</span>
                  <span className="agy-mono agy-diag-addr">{frame.address}</span>
                  <span className="agy-mono agy-diag-fn">
                    {frame.function ?? "??"}
                  </span>
                  <span
                    className={`agy-badge ${
                      frame.resolved
                        ? "agy-badge--success"
                        : "agy-badge--warning"
                    }`}
                  >
                    {frame.resolved ? "resolved" : "??"}
                  </span>
                </div>

                <div className="agy-diag-frame-sub">
                  {canJump && frame.file ? (
                    <button
                      type="button"
                      className="agy-btn agy-btn--xs agy-mono agy-diag-file-link"
                      onClick={() =>
                        void onOpenFile(frame.file!, frame.line)
                      }
                    >
                      {locationText}
                    </button>
                  ) : (
                    <span className="agy-mono agy-diag-file-muted">
                      {locationText}
                    </span>
                  )}

                  {allowAttachContext && (
                    <button
                      type="button"
                      className="agy-btn agy-btn--xs"
                      onClick={() =>
                        void onAttachFrame(
                          frameKey,
                          formatFrameContextText(frame, index, payload),
                        )
                      }
                    >
                      {attachedKey === frameKey ? "Attached" : "Attach Frame"}
                    </button>
                  )}
                </div>

                {frame.inlined.length > 0 && (
                  <ul className="agy-diag-inlined-list">
                    {frame.inlined.map((inl, inlIdx) => {
                      const inlLoc = formatFileLocation(inl.file, inl.line);
                      return (
                        <li key={inlIdx} className="agy-diag-inlined-item">
                          <span className="agy-subtitle">inlined by</span>{" "}
                          <span className="agy-mono">
                            {inl.function ?? "??"}
                          </span>{" "}
                          <span className="agy-subtitle">at</span>{" "}
                          {isAbsoluteFilePath(inl.file) && inl.file ? (
                            <button
                              type="button"
                              className="agy-btn agy-btn--xs agy-mono agy-diag-file-link"
                              onClick={() =>
                                void onOpenFile(inl.file!, inl.line)
                              }
                            >
                              {inlLoc}
                            </button>
                          ) : (
                            <span className="agy-mono">{inlLoc}</span>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}

function CoredumpDetailsPanel({
  payload,
  allowAttachContext,
  attachedKey,
  onAttachFrame,
}: {
  payload: CoredumpReportPayload;
  allowAttachContext: boolean;
  attachedKey: string | null;
  onAttachFrame: (frameKey: string, summary: string) => Promise<void>;
}): JSX.Element {
  const registerEntries = Object.entries(payload.registers);

  return (
    <>
      <section className="agy-card" aria-label="Coredump Stack Backtrace">
        <div className="agy-panel-header">
          <h2 className="agy-panel-title">
            Coredump Stack ({payload.backtrace.length})
          </h2>
        </div>

        {payload.backtrace.length === 0 ? (
          <p className="agy-empty-note">
            No GDB stack frames recorded in coredump report.
          </p>
        ) : (
          <ol className="agy-diag-frame-list">
            {payload.backtrace.map((line, idx) => {
              const key = `cd-${idx}`;
              return (
                <li key={key} className="agy-diag-frame-row">
                  <div className="agy-diag-frame-main">
                    <span className="agy-mono agy-diag-coredump-line">
                      {line}
                    </span>
                    {allowAttachContext && (
                      <button
                        type="button"
                        className="agy-btn agy-btn--xs"
                        onClick={() =>
                          void onAttachFrame(
                            key,
                            `Coredump frame (${payload.environment || "unknown"}):\n${line}`,
                          )
                        }
                      >
                        {attachedKey === key ? "Attached" : "Attach Frame"}
                      </button>
                    )}
                  </div>
                </li>
              );
            })}
          </ol>
        )}
      </section>

      {registerEntries.length > 0 && (
        <section className="agy-card" aria-label="CPU Registers">
          <div className="agy-panel-header">
            <h2 className="agy-panel-title">
              Registers ({registerEntries.length})
            </h2>
          </div>
          <div className="agy-diag-registers-grid">
            {registerEntries.map(([name, value]) => (
              <div key={name} className="agy-diag-register-cell">
                <span className="agy-diag-reg-name agy-mono">{name}</span>
                <span className="agy-diag-reg-val agy-mono">{value}</span>
              </div>
            ))}
          </div>
        </section>
      )}

      {payload.output && (
        <section className="agy-card" aria-label="Coredump Analyzer Output">
          <div className="agy-panel-header">
            <h2 className="agy-panel-title">Analyzer Output</h2>
            {payload.truncated && (
              <span className="agy-badge agy-badge--warning">Truncated</span>
            )}
          </div>
          <SafeAnsiLog
            text={payload.output}
            className="agy-diag-coredump-log"
            emptyLabel="No analyzer output."
          />
        </section>
      )}
    </>
  );
}
