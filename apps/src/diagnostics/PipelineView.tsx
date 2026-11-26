/**
 * Build, Flash, OTA, HIL Verify, and Unit Test Pipeline View
 * Renders `widget === "pipeline"` payloads across `pio_build`, `pio_flash`
 * (USB firmware/filesystem, OTA, and HIL flash-monitor-verify), and `pio_test`
 * with a 4-stage pipeline stepper, SHA-256 cache hit and artifact identity badges,
 * RAM/Flash usage bars, clickable compiler/test file:line links with copy fallback,
 * HIL regex checklist with SafeAnsiLog output, and capability-gated agent actions.
 *
 * Provides:
 * - PipelineViewProps: Component props for `<PipelineView />`.
 * - PipelineView: React component rendering firmware pipeline diagnostics.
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
  formatByteCount,
  formatFileLocation,
  resolveWorkspacePath,
  type PipelineOperation,
  type PipelineReportPayload,
} from "./types";

/**
 * Props accepted by {@link PipelineView}.
 */
export interface PipelineViewProps {
  app: App | null; // Connected MCP App instance (null prior to connect)
  payload: PipelineReportPayload; // Normalized pipeline diagnostic payload
  isGlobalSurface: boolean; // True when rendered in capability-restricted global sidebar
}

type StepState = "done" | "active" | "failed" | "skipped" | "pending";

interface PipelineStep {
  num: number;
  label: string;
  state: StepState;
}

interface PathFallbackState {
  location: string;
  copied: boolean;
}

function getOperationTitle(op: PipelineOperation): string {
  switch (op) {
    case "build":
      return "Firmware Build Pipeline";
    case "flash":
      return "USB Firmware Flash Pipeline";
    case "filesystem":
      return "Filesystem Upload Pipeline";
    case "ota":
      return "OTA Network Flash Pipeline";
    case "verify":
      return "HIL Flash & Verify Pipeline";
    case "test":
      return "Firmware Unit Test Pipeline";
  }
}

function computePipelineSteps(payload: PipelineReportPayload): PipelineStep[] {
  const isRunning = payload.status === "running";
  const op = payload.operation;

  let validate: StepState = "done";
  let compile: StepState = "pending";
  let flash: StepState = "pending";
  let verify: StepState = "pending";

  if (isRunning) {
    if (op === "build") {
      compile = "active";
    } else if (op === "test") {
      compile = "done";
      flash = "skipped";
      verify = "active";
    } else {
      compile = "done";
      flash = "active";
    }
  } else if (op === "build") {
    compile = payload.success === false ? "failed" : "done";
    flash = "skipped";
    verify = "skipped";
  } else if (op === "flash" || op === "filesystem" || op === "ota") {
    const buildFailed =
      payload.error === "build_failed" || payload.diagnostic?.stage === "build";
    if (buildFailed) {
      compile = "failed";
      flash = "pending";
    } else {
      compile = "done";
      flash = payload.success === false ? "failed" : "done";
    }
    verify = "skipped";
  } else if (op === "verify") {
    const preBuildFailed =
      payload.diagnostic?.stage === "build" && payload.flashSuccess === false;
    if (preBuildFailed) {
      compile = "failed";
    } else if (
      payload.verificationStatus === "flash_failed" ||
      payload.flashSuccess === false
    ) {
      compile = "done";
      flash = "failed";
    } else if (payload.verificationStatus === "passed") {
      compile = "done";
      flash = "done";
      verify = "done";
    } else {
      compile = "done";
      flash = payload.flashSuccess === true ? "done" : "pending";
      verify = payload.flashSuccess === true ? "failed" : "pending";
    }
  } else if (op === "test") {
    const compileFailed =
      payload.success === false &&
      payload.testReport === null &&
      payload.structuredErrors.length > 0;
    if (compileFailed) {
      compile = "failed";
      flash = "skipped";
    } else {
      compile = "done";
      flash = "skipped";
      const hasFailures =
        payload.success === false ||
        payload.testReportError !== null ||
        (payload.testReport !== null &&
          (payload.testReport.failed > 0 || payload.testReport.errored > 0));
      verify = hasFailures ? "failed" : "done";
    }
  }

  return [
    { num: 1, label: "Validate / Cache", state: validate },
    { num: 2, label: "Compile", state: compile },
    { num: 3, label: "Flash / OTA", state: flash },
    { num: 4, label: "Verify / Test", state: verify },
  ];
}

function stepBadgeClass(state: StepState): string {
  switch (state) {
    case "done":
      return "agy-badge--success";
    case "active":
      return "agy-badge--info";
    case "failed":
      return "agy-badge--danger";
    default:
      return "";
  }
}

function statusBadgeInfo(payload: PipelineReportPayload): {
  label: string;
  className: string;
} {
  if (payload.status === "running") {
    return { label: "Running", className: "agy-badge--info" };
  }
  if (payload.operation === "verify" && payload.verificationStatus) {
    if (payload.verificationStatus === "passed") {
      return { label: "Verified", className: "agy-badge--success" };
    }
    if (payload.verificationStatus === "inconclusive") {
      return { label: "Inconclusive", className: "agy-badge--warning" };
    }
    return { label: payload.verificationStatus, className: "agy-badge--danger" };
  }
  if (payload.success === true) {
    return { label: "Succeeded", className: "agy-badge--success" };
  }
  if (payload.success === false) {
    return { label: "Failed", className: "agy-badge--danger" };
  }
  return { label: "Status Unknown", className: "agy-badge--warning" };
}

function hasDiagnosticFindings(payload: PipelineReportPayload): boolean {
  return (
    payload.success === false ||
    payload.structuredErrors.length > 0 ||
    payload.errors.length > 0 ||
    payload.unmatchedExpectations.length > 0 ||
    payload.rejectedPatterns.length > 0 ||
    payload.detectedRuntimeErrors.length > 0 ||
    payload.testReportError !== null ||
    (payload.testReport !== null &&
      (payload.testReport.failed > 0 || payload.testReport.errored > 0)) ||
    (payload.diagnostic !== null && !payload.diagnostic.summary.includes("succeeded") &&
      (payload.diagnostic.severity === "error" ||
        payload.diagnostic.severity === "critical" ||
        payload.diagnostic.severity === "warning"))
  );
}

function buildPipelineContextSummary(payload: PipelineReportPayload): string {
  const lines = [
    `Pipeline (${payload.operation}) in ${payload.projectDir || "workspace"}${payload.environment ? ` [env: ${payload.environment}]` : ""}`,
    `Outcome: ${payload.status === "running" ? "running" : payload.verificationStatus ?? (payload.success ? "succeeded" : "failed")}`,
  ];
  if (payload.port) lines.push(`Port: ${payload.port}`);
  if (payload.host) lines.push(`OTA Host: ${payload.host}`);
  if (payload.diagnostic?.summary) {
    lines.push(`Diagnostic: ${payload.diagnostic.summary}`);
  }
  if (payload.structuredErrors.length > 0) {
    lines.push(
      `Errors:\n${payload.structuredErrors
        .slice(0, 6)
        .map((e) => `- [${e.category}] ${formatFileLocation(e.file, e.line)}: ${e.message}`)
        .join("\n")}`,
    );
  } else if (payload.errors.length > 0) {
    lines.push(`Errors:\n${payload.errors.slice(0, 6).join("\n")}`);
  }
  if (payload.unmatchedExpectations.length > 0) {
    lines.push(`Missing expectations: ${payload.unmatchedExpectations.join(", ")}`);
  }
  if (payload.rejectedPatterns.length > 0) {
    lines.push(`Rejected patterns: ${payload.rejectedPatterns.join(", ")}`);
  }
  if (payload.detectedRuntimeErrors.length > 0) {
    lines.push(`Runtime errors: ${payload.detectedRuntimeErrors.join(", ")}`);
  }
  if (payload.testReport) {
    lines.push(
      `Tests: ${payload.testReport.total} total, ${payload.testReport.failed} failed, ${payload.testReport.errored} errored, ${payload.testReport.skipped} skipped`,
    );
  }
  if (payload.testReportError) {
    lines.push(`Test report error: ${payload.testReportError}`);
  }
  return lines.join("\n");
}

function renderMemoryBar(
  label: string,
  used: number,
  total: number | null,
  barClass: string,
): JSX.Element {
  const hasTotal = total !== null && total > 0;
  const pct = hasTotal ? Math.min(100, Math.max(0, (used / total) * 100)) : null;
  const fillClass =
    pct !== null && pct >= 95
      ? "agy-diag-gauge-fill--danger"
      : pct !== null && pct >= 80
        ? "agy-diag-gauge-fill--warning"
        : barClass;

  return (
    <div className="agy-diag-gauge-card">
      <div className="agy-diag-gauge-head">
        <span className="agy-panel-title">{label}</span>
        <span className="agy-badge agy-mono">
          {pct !== null ? `${pct.toFixed(1)}%` : formatByteCount(used)}
        </span>
      </div>
      <div
        className="agy-diag-gauge-track"
        role="progressbar"
        aria-label={`${label} usage`}
        aria-valuemin={0}
        aria-valuemax={hasTotal ? total : used}
        aria-valuenow={used}
      >
        <div
          className={`agy-diag-gauge-fill ${fillClass}`}
          style={{ width: `${pct !== null ? pct : used > 0 ? 100 : 0}%` }}
        />
      </div>
      <div className="agy-subtitle agy-mono">
        {hasTotal
          ? `${formatByteCount(used)} / ${formatByteCount(total)}`
          : `${formatByteCount(used)} used (capacity not reported)`}
      </div>
    </div>
  );
}

/**
 * Renders Build, Flash, OTA, HIL Verify, and Unit Test pipeline diagnostics.
 *
 * @param props - Connected app handle, normalized pipeline payload, and surface flag.
 * @returns Pipeline diagnostic view.
 */
export function PipelineView({
  app,
  payload,
  isGlobalSurface,
}: PipelineViewProps): JSX.Element {
  const [pathFallback, setPathFallback] = useState<PathFallbackState | null>(
    null,
  );
  const [attached, setAttached] = useState(false);
  const [fixBusy, setFixBusy] = useState(false);
  const [fixStatus, setFixStatus] = useState<string | null>(null);

  const allowAttach = canUpdateModelContext(app);
  const allowSend = canSendMessage(app);
  const showActions = hasDiagnosticFindings(payload);
  const steps = computePipelineSteps(payload);
  const outcomeBadge = statusBadgeInfo(payload);

  const handleOpenFile = async (
    rawPath: string,
    line: number | null = null,
  ): Promise<void> => {
    const resolved = resolveWorkspacePath(payload.projectDir, rawPath);
    const opened = await openWorkspaceFile(app, resolved);
    if (opened) {
      setPathFallback(null);
      return;
    }
    setPathFallback({
      location: formatFileLocation(resolved, line),
      copied: false,
    });
  };

  const handleCopyFallback = async (): Promise<void> => {
    if (!pathFallback) return;
    try {
      if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(pathFallback.location);
      }
      setPathFallback({ ...pathFallback, copied: true });
    } catch {
      setPathFallback({ ...pathFallback, copied: false });
    }
  };

  const handleAttachDiagnostic = async (): Promise<void> => {
    const ok = await attachModelContext(app, {
      content: [{ type: "text", text: buildPipelineContextSummary(payload) }],
    });
    if (ok) {
      setAttached(true);
    }
  };

  const handleAskAgentToFix = async (): Promise<void> => {
    if (fixBusy) return;
    setFixBusy(true);
    setFixStatus(null);
    try {
      const result = await sendChatMessage(
        app,
        `Diagnose and fix the following firmware pipeline failure:\n${buildPipelineContextSummary(payload)}`,
        "current",
      );
      setFixStatus(
        result.sent
          ? "Sent diagnostic fix request to chat"
          : "Unable to send fix request.",
      );
    } finally {
      setFixBusy(false);
    }
  };

  const showRawOutput =
    payload.output !== null &&
    payload.output.trim().length > 0 &&
    payload.operation !== "verify";

  return (
    <div className="agy-diag-view" data-testid="pipeline-view">
      <section className="agy-card">
        <div className="agy-header">
          <div className="agy-diag-title-group">
            <h1 className="agy-title">{getOperationTitle(payload.operation)}</h1>
            {payload.environment && (
              <span className="agy-badge agy-badge--info">
                {payload.environment}
              </span>
            )}
            <span className={`agy-badge ${outcomeBadge.className}`}>
              {outcomeBadge.label}
            </span>
            {payload.cacheHit && (
              <span className="agy-badge agy-badge--success">
                SHA-256 Build Cache Hit
              </span>
            )}
          </div>

          <div className="agy-diag-badges">
            {payload.taskId && (
              <span className="agy-badge agy-mono">Task {payload.taskId}</span>
            )}
            {payload.port && (
              <span className="agy-badge agy-mono">Port {payload.port}</span>
            )}
            {(payload.host || payload.targetHost) && (
              <span className="agy-badge agy-mono">
                Host {payload.targetHost ?? payload.host}
              </span>
            )}
            {payload.reachabilityStatus && (
              <span
                className={`agy-badge ${
                  payload.reachable === true
                    ? "agy-badge--success"
                    : payload.reachable === false
                      ? "agy-badge--warning"
                      : ""
                }`}
              >
                Reachability: {payload.reachabilityStatus}
              </span>
            )}
            {payload.durationSeconds !== null && (
              <span className="agy-badge agy-mono">
                {payload.durationSeconds.toFixed(2)}s
              </span>
            )}
            {isGlobalSurface && (
              <span className="agy-badge">Global Surface</span>
            )}
          </div>
        </div>

        {(payload.firmwareSha256 ||
          payload.targetBindingDigest ||
          payload.elfCorrespondence ||
          payload.projectDir) && (
          <div className="agy-diag-meta-row agy-diag-part-meta">
            {payload.firmwareSha256 && (
              <span
                className="agy-badge agy-mono"
                title={`Firmware SHA-256: ${payload.firmwareSha256}`}
              >
                FW {payload.firmwareSha256.slice(0, 12)}
              </span>
            )}
            {payload.targetBindingDigest && (
              <span
                className="agy-badge agy-mono"
                title={`Binding Digest: ${payload.targetBindingDigest}`}
              >
                Binding {payload.targetBindingDigest.slice(0, 12)}
              </span>
            )}
            {payload.elfCorrespondence && (
              <span
                className={`agy-badge ${
                  payload.elfCorrespondence === "embedded_hash_match"
                    ? "agy-badge--success"
                    : "agy-badge--warning"
                }`}
              >
                ELF: {payload.elfCorrespondence}
              </span>
            )}
            {payload.projectDir && (
              <span className="agy-subtitle agy-mono">
                {payload.projectDir}
              </span>
            )}
          </div>
        )}

        {payload.message && (
          <p className="agy-subtitle agy-diag-part-summary">
            {payload.message}
          </p>
        )}

        <ol className="agy-diag-stepper" aria-label="Pipeline Stages">
          {steps.map((step) => (
            <li
              key={step.num}
              className={`agy-diag-step agy-diag-step--${step.state}`}
            >
              <div className="agy-diag-step-top">
                <span className="agy-badge agy-mono">{step.num}</span>
                <span className="agy-diag-step-label">{step.label}</span>
              </div>
              <span className={`agy-badge ${stepBadgeClass(step.state)}`}>
                {step.state}
              </span>
            </li>
          ))}
        </ol>

        {showActions && (allowAttach || allowSend || fixStatus) && (
          <div className="agy-diag-actions-bar">
            {allowAttach && (
              <button
                type="button"
                className="agy-btn"
                onClick={() => void handleAttachDiagnostic()}
              >
                {attached ? "Diagnostic Attached" : "Attach Diagnostic"}
              </button>
            )}
            {allowSend && (
              <button
                type="button"
                className="agy-btn"
                disabled={fixBusy}
                onClick={() => void handleAskAgentToFix()}
              >
                {fixBusy ? "Sending..." : "Ask Agent to Fix"}
              </button>
            )}
            {fixStatus && (
              <span className="agy-badge agy-badge--info">{fixStatus}</span>
            )}
          </div>
        )}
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
            onClick={() => void handleCopyFallback()}
          >
            {pathFallback.copied ? "Copied" : "Copy Path"}
          </button>
        </section>
      )}

      {(payload.ramUsageBytes !== null || payload.flashUsageBytes !== null) && (
        <section className="agy-card" aria-label="Resource Usage">
          <div className="agy-panel-header">
            <h2 className="agy-panel-title">Memory &amp; Flash Usage</h2>
          </div>
          <div className="agy-diag-gauge-grid">
            {payload.ramUsageBytes !== null &&
              renderMemoryBar(
                "RAM",
                payload.ramUsageBytes,
                payload.ramTotalBytes,
                "agy-diag-bar-fill--ram",
              )}
            {payload.flashUsageBytes !== null &&
              renderMemoryBar(
                "Flash",
                payload.flashUsageBytes,
                payload.flashTotalBytes,
                "agy-diag-gauge-fill--ok",
              )}
          </div>
        </section>
      )}

      {(payload.firmwarePath || payload.logPath) && (
        <section className="agy-card" aria-label="Artifacts and Logs">
          <div className="agy-panel-header">
            <h2 className="agy-panel-title">Artifacts &amp; Raw Logs</h2>
          </div>
          <ul className="agy-diag-file-list">
            {payload.firmwarePath && (
              <li className="agy-diag-file-row">
                <div className="agy-diag-file-main">
                  <span className="agy-badge">Firmware</span>
                  <button
                    type="button"
                    className="agy-btn agy-btn--xs agy-mono agy-diag-file-link"
                    onClick={() => void handleOpenFile(payload.firmwarePath!)}
                  >
                    {payload.firmwarePath}
                  </button>
                  {payload.firmwareBytes !== null && (
                    <span className="agy-badge agy-mono">
                      {formatByteCount(payload.firmwareBytes)}
                    </span>
                  )}
                </div>
              </li>
            )}
            {payload.logPath && (
              <li className="agy-diag-file-row">
                <div className="agy-diag-file-main">
                  <span className="agy-badge">Raw Log</span>
                  <button
                    type="button"
                    className="agy-btn agy-btn--xs agy-mono agy-diag-file-link"
                    onClick={() => void handleOpenFile(payload.logPath!)}
                  >
                    {payload.logPath}
                  </button>
                </div>
              </li>
            )}
          </ul>
        </section>
      )}

      {payload.diagnostic && (
        <section className="agy-card" aria-label="Stage Diagnostic">
          <div className="agy-panel-header">
            <div className="agy-panel-title-group">
              <h2 className="agy-panel-title">Diagnostic Summary</h2>
              <span className="agy-badge agy-mono">
                {payload.diagnostic.stage}
              </span>
              {payload.diagnostic.errorType && (
                <span className="agy-badge agy-badge--warning">
                  {payload.diagnostic.errorType}
                </span>
              )}
            </div>
            <span
              className={`agy-badge ${
                payload.diagnostic.severity === "error" ||
                payload.diagnostic.severity === "critical"
                  ? "agy-badge--danger"
                  : payload.diagnostic.severity === "warning"
                    ? "agy-badge--warning"
                    : "agy-badge--info"
              }`}
            >
              {payload.diagnostic.severity}
            </span>
          </div>
          {payload.diagnostic.summary && (
            <p className="agy-diag-issue-msg agy-diag-part-summary">
              {payload.diagnostic.summary}
            </p>
          )}
          {payload.diagnostic.recommendedAction && (
            <p className="agy-subtitle agy-diag-part-summary">
              Recommended: {payload.diagnostic.recommendedAction}
            </p>
          )}
          {payload.diagnostic.evidence.length > 0 && (
            <ul className="agy-diag-frame-list">
              {payload.diagnostic.evidence.map((ev, idx) => (
                <li key={idx} className="agy-diag-frame-row agy-mono">
                  {ev}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {(payload.structuredErrors.length > 0 || payload.errors.length > 0) && (
        <section className="agy-card" aria-label="Compiler and Upload Errors">
          <div className="agy-panel-header">
            <h2 className="agy-panel-title">
              Diagnostics &amp; Errors (
              {payload.structuredErrors.length || payload.errors.length})
            </h2>
          </div>
          {payload.structuredErrors.length > 0 ? (
            <ul className="agy-diag-frame-list">
              {payload.structuredErrors.map((err, idx) => (
                <li key={idx} className="agy-diag-frame-row">
                  <div className="agy-diag-frame-main">
                    <span className="agy-badge agy-badge--danger">
                      {err.category}
                    </span>
                    {err.file && (
                      <button
                        type="button"
                        className="agy-btn agy-btn--xs agy-mono agy-diag-file-link"
                        onClick={() => void handleOpenFile(err.file!, err.line)}
                      >
                        {formatFileLocation(err.file, err.line)}
                      </button>
                    )}
                  </div>
                  <p className="agy-diag-issue-msg agy-mono">{err.message}</p>
                </li>
              ))}
            </ul>
          ) : (
            <ul className="agy-diag-frame-list">
              {payload.errors.map((err, idx) => (
                <li key={idx} className="agy-diag-cause-item agy-mono">
                  {err}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {payload.operation === "verify" && (
        <section className="agy-card" aria-label="HIL Runtime Verification">
          <div className="agy-panel-header">
            <div className="agy-panel-title-group">
              <h2 className="agy-panel-title">HIL Runtime Verification</h2>
              {payload.flashSuccess !== null && (
                <span
                  className={`agy-badge ${
                    payload.flashSuccess
                      ? "agy-badge--success"
                      : "agy-badge--danger"
                  }`}
                >
                  Flash: {payload.flashSuccess ? "OK" : "Failed"}
                </span>
              )}
              {payload.monitorSuccess !== null && (
                <span
                  className={`agy-badge ${
                    payload.monitorSuccess
                      ? "agy-badge--success"
                      : "agy-badge--warning"
                  }`}
                >
                  Monitor: {payload.monitorSuccess ? "Captured" : "Incomplete"}
                </span>
              )}
            </div>
          </div>

          <ul className="agy-diag-frame-list">
            {payload.matchedExpectations.map((pat, idx) => (
              <li
                key={`match-${idx}`}
                className="agy-diag-frame-row agy-diag-frame-row--resolved"
              >
                <div className="agy-diag-frame-main">
                  <span className="agy-badge agy-badge--success">PASS</span>
                  <span className="agy-mono agy-diag-fn">{pat}</span>
                </div>
              </li>
            ))}
            {payload.unmatchedExpectations.map((pat, idx) => (
              <li
                key={`miss-${idx}`}
                className="agy-diag-frame-row agy-diag-frame-row--unresolved"
              >
                <div className="agy-diag-frame-main">
                  <span className="agy-badge agy-badge--warning">MISSING</span>
                  <span className="agy-mono agy-diag-fn">{pat}</span>
                </div>
              </li>
            ))}
            {payload.rejectedPatterns.map((pat, idx) => (
              <li key={`rej-${idx}`} className="agy-diag-cause-item">
                <div className="agy-diag-frame-main">
                  <span className="agy-badge agy-badge--danger">REJECTED</span>
                  <span className="agy-mono agy-diag-fn">{pat}</span>
                </div>
              </li>
            ))}
            {payload.detectedRuntimeErrors.map((err, idx) => (
              <li key={`rt-${idx}`} className="agy-diag-cause-item">
                <div className="agy-diag-frame-main">
                  <span className="agy-badge agy-badge--danger">
                    RUNTIME ERROR
                  </span>
                  <span className="agy-mono agy-diag-fn">{err}</span>
                </div>
              </li>
            ))}
          </ul>

          {payload.monitorSnippet !== null && (
            <div className="agy-diag-part-summary">
              <SafeAnsiLog
                text={payload.monitorSnippet}
                maxLines={80}
                className="agy-diag-coredump-log"
                emptyLabel="No serial monitor output captured."
              />
            </div>
          )}
        </section>
      )}

      {(payload.testReport !== null || payload.testReportError !== null) && (
        <section className="agy-card" aria-label="Unit Test Results">
          <div className="agy-panel-header">
            <h2 className="agy-panel-title">Unit Test Suites</h2>
            {payload.testReport && (
              <div className="agy-diag-badges">
                <span className="agy-badge agy-mono">
                  {payload.testReport.total} total
                </span>
                <span
                  className={`agy-badge ${
                    payload.testReport.failed > 0 ? "agy-badge--danger" : ""
                  }`}
                >
                  {payload.testReport.failed} failed
                </span>
                {payload.testReport.errored > 0 && (
                  <span className="agy-badge agy-badge--danger">
                    {payload.testReport.errored} errored
                  </span>
                )}
                {payload.testReport.skipped > 0 && (
                  <span className="agy-badge agy-badge--warning">
                    {payload.testReport.skipped} skipped
                  </span>
                )}
                {payload.testReport.warned > 0 && (
                  <span className="agy-badge agy-badge--warning">
                    {payload.testReport.warned} warned
                  </span>
                )}
                <span className="agy-badge agy-mono">
                  {payload.testReport.durationS.toFixed(2)}s
                </span>
              </div>
            )}
          </div>

          {payload.testReportError && (
            <div className="agy-diag-cause-item agy-diag-part-summary" role="alert">
              {payload.testReportError}
            </div>
          )}

          {payload.testReport && payload.testReport.suites.length > 0 && (
            <ul className="agy-diag-frame-list">
              {payload.testReport.suites.map((suite, sIdx) => (
                <li key={sIdx} className="agy-diag-frame-row">
                  <div className="agy-diag-frame-main">
                    <span className="agy-diag-table-strong agy-mono">
                      {suite.test ?? suite.env ?? `Suite ${sIdx + 1}`}
                    </span>
                    <div className="agy-diag-badges">
                      {suite.env && (
                        <span className="agy-badge agy-mono">{suite.env}</span>
                      )}
                      <span
                        className={`agy-badge ${
                          suite.status.toUpperCase() === "PASSED"
                            ? "agy-badge--success"
                            : "agy-badge--danger"
                        }`}
                      >
                        {suite.status}
                      </span>
                      <span className="agy-badge agy-mono">
                        {suite.durationS.toFixed(2)}s
                      </span>
                    </div>
                  </div>

                  {suite.cases.length > 0 && (
                    <ul className="agy-diag-inlined-list">
                      {suite.cases.map((tc, cIdx) => (
                        <li key={cIdx} className="agy-diag-inlined-item">
                          <span
                            className={`agy-badge ${
                              tc.status === "PASSED"
                                ? "agy-badge--success"
                                : tc.status === "SKIPPED" || tc.status === "WARNED"
                                  ? "agy-badge--warning"
                                  : "agy-badge--danger"
                            }`}
                          >
                            {tc.status}
                          </span>
                          <span className="agy-mono">{tc.name}</span>
                          {tc.file && (
                            <button
                              type="button"
                              className="agy-btn agy-btn--xs agy-mono agy-diag-file-link"
                              onClick={() => void handleOpenFile(tc.file!, tc.line)}
                            >
                              {formatFileLocation(tc.file, tc.line)}
                            </button>
                          )}
                          {tc.message && (
                            <span className="agy-subtitle agy-mono">
                              {tc.message}
                            </span>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {payload.nextSteps.length > 0 && (
        <section className="agy-card" aria-label="Next Steps">
          <div className="agy-panel-header">
            <h2 className="agy-panel-title">Next Steps</h2>
          </div>
          <ul className="agy-diag-notes-list">
            {payload.nextSteps.map((step, idx) => (
              <li key={idx} className="agy-subtitle">
                {step}
              </li>
            ))}
          </ul>
        </section>
      )}

      {showRawOutput && (
        <section className="agy-card" aria-label="Command Output">
          <div className="agy-panel-header">
            <h2 className="agy-panel-title">Command Output</h2>
          </div>
          <SafeAnsiLog
            text={payload.output!}
            maxLines={80}
            className="agy-diag-coredump-log"
          />
        </section>
      )}
    </div>
  );
}
