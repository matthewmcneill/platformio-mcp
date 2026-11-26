/**
 * Connected Serial Devices & Port Custody Diagnostic View
 * Renders `widget === "devices"` payloads from `pio_devices`, surfacing USB
 * VID/PID & board cards, macOS `/dev/cu.*` vs `/dev/tty.*` drift & CDC
 * re-enumeration guidance, active monitor spooler & hardware lock custody,
 * `targetResolution` status, `portDiagnosis` OS holder inspection, and
 * capability-gated host actions.
 *
 * Provides:
 * - DevicesViewProps: Component props for `<DevicesView />`.
 * - DevicesView: React component rendering serial device matrix and port diagnostics.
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
import {
  resolveWorkspacePath,
  type DevicesTargetResolution,
  type DevicesWidgetPayload,
} from "./types";

/**
 * Props accepted by {@link DevicesView}.
 */
export interface DevicesViewProps {
  app: App | null; // Connected MCP App instance (null prior to connect)
  payload: DevicesWidgetPayload; // Normalized connected devices & custody payload
  isGlobalSurface: boolean; // True when rendered in capability-restricted global sidebar
}

interface PathFallbackState {
  location: string;
  copied: boolean;
}

function getResolutionBadgeClass(status: string): string {
  if (status === "resolved") return "agy-badge--success";
  if (status === "ambiguous") return "agy-badge--warning";
  return "agy-badge--danger";
}

function buildDevicesContextSummary(payload: DevicesWidgetPayload): string {
  const lines = [
    `Connected serial devices: ${payload.count}${payload.projectDir ? ` (${payload.projectDir})` : ""}`,
  ];
  if (payload.targetResolution) {
    const tr = payload.targetResolution;
    lines.push(
      `Target resolution: ${tr.status} (confidence=${tr.confidence})${tr.environment ? `, env=${tr.environment}` : ""}${tr.board ? `, board=${tr.board}` : ""}${tr.port ? `, port=${tr.port}` : ""}`,
    );
    if (tr.bindingDigest) {
      lines.push(`Binding digest: ${tr.bindingDigest}`);
    }
  }
  lines.push(
    `Hardware lock: ${payload.lockState.isLocked ? `Locked (${payload.lockState.sessionId ?? "unknown"})` : "Unlocked"}`,
  );
  if (payload.spoolers.length > 0) {
    lines.push(
      `Active spoolers: ${payload.spoolers.map((s) => `${s.port} (${s.baudRate ?? "?"} baud)`).join(", ")}`,
    );
  }
  if (payload.devices.length > 0) {
    lines.push(
      `Devices:\n${payload.devices
        .slice(0, 8)
        .map(
          (d) =>
            `- ${d.port}${d.detectedBoard ? ` [${d.detectedBoard}]` : ""}${d.vid && d.pid ? ` VID:PID=${d.vid}:${d.pid}` : ""} (${d.description || d.hwid || "serial"})`,
        )
        .join("\n")}`,
    );
  }
  if (payload.portDiagnosis) {
    const pd = payload.portDiagnosis;
    lines.push(
      `Port diagnosis (${pd.port ?? "none"}): ${pd.diagnosisStatus}${pd.heldByProcesses.length > 0 ? `, held by ${pd.heldByProcesses.map((h) => `${h.command ?? "process"}(${h.pid})`).join(", ")}` : ""}`,
    );
  }
  return lines.join("\n");
}

function buildInvestigatePortPrompt(payload: DevicesWidgetPayload): string {
  const focusPort =
    payload.portDiagnosis?.port ??
    payload.targetResolution?.port ??
    payload.devices[0]?.port;
  return [
    `Investigate serial port and hardware custody state${focusPort ? ` for ${focusPort}` : ""}.`,
    buildDevicesContextSummary(payload),
  ].join("\n\n");
}

/**
 * Renders connected serial devices, USB VID/PID badges, macOS `/dev/cu.*` drift
 * guidance, spooler & lock custody, target resolution, and port diagnosis panels.
 *
 * @param props - Connected app handle, normalized devices payload, and surface flag.
 * @returns Devices diagnostic view.
 */
export function DevicesView({
  app,
  payload,
  isGlobalSurface,
}: DevicesViewProps): JSX.Element {
  const [pathFallback, setPathFallback] = useState<PathFallbackState | null>(
    null,
  );
  const [bound, setBound] = useState(false);
  const [investigateBusy, setInvestigateBusy] = useState(false);
  const [investigateStatus, setInvestigateStatus] = useState<string | null>(
    null,
  );

  const allowAttach = canUpdateModelContext(app);
  const allowSend = canSendMessage(app);

  const hasTtyAlias =
    payload.devices.some((d) => d.isTtyAlias) ||
    Boolean(
      payload.portDiagnosis?.port &&
        /^\/dev\/tty\./i.test(payload.portDiagnosis.port.trim()),
    );
  const hasMacPort =
    payload.devices.some((d) => /^\/dev\/(?:cu|tty)\./i.test(d.port)) ||
    payload.portDiagnosis?.platform === "darwin";

  const handleOpenLogFile = async (rawPath: string): Promise<void> => {
    const resolved = resolveWorkspacePath(payload.projectDir ?? "", rawPath);
    const opened = await openWorkspaceFile(app, resolved);
    if (opened) {
      setPathFallback(null);
      return;
    }
    setPathFallback({ location: resolved, copied: false });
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

  const handleBindTarget = async (): Promise<void> => {
    const ok = await attachModelContext(app, {
      content: [{ type: "text", text: buildDevicesContextSummary(payload) }],
    });
    if (ok) {
      setBound(true);
    }
  };

  const handleInvestigatePort = async (): Promise<void> => {
    if (investigateBusy) return;
    setInvestigateBusy(true);
    setInvestigateStatus(null);
    try {
      const result = await sendChatMessage(
        app,
        buildInvestigatePortPrompt(payload),
        "current",
      );
      setInvestigateStatus(
        result.sent
          ? "Sent port investigation request to chat"
          : "Unable to send port investigation request.",
      );
    } finally {
      setInvestigateBusy(false);
    }
  };

  return (
    <div className="agy-diag-view" data-testid="devices-view">
      <section className="agy-card">
        <div className="agy-header">
          <div className="agy-diag-title-group">
            <h1 className="agy-title">Connected Serial Devices</h1>
            <span className="agy-badge agy-badge--info">
              {payload.count} device(s)
            </span>
            {payload.environment && (
              <span className="agy-badge agy-mono">{payload.environment}</span>
            )}
            <span
              className={`agy-badge ${
                payload.lockState.isLocked
                  ? "agy-badge--warning"
                  : "agy-badge--success"
              }`}
            >
              {payload.lockState.isLocked
                ? `Locked (${payload.lockState.sessionId ?? "active"})`
                : "Unlocked"}
            </span>
          </div>

          <div className="agy-diag-badges">
            <span className="agy-badge agy-mono">
              Spoolers: {payload.spoolers.length}
            </span>
            {isGlobalSurface && (
              <span className="agy-badge">Global Surface</span>
            )}
          </div>
        </div>

        {(allowAttach || allowSend || investigateStatus) && (
          <div className="agy-diag-actions-bar">
            {allowAttach && (
              <button
                type="button"
                className="agy-btn"
                onClick={() => void handleBindTarget()}
              >
                {bound ? "Target Bound to Chat" : "Bind Target to Chat"}
              </button>
            )}
            {allowSend && (
              <button
                type="button"
                className="agy-btn"
                disabled={investigateBusy}
                onClick={() => void handleInvestigatePort()}
              >
                {investigateBusy ? "Sending..." : "Investigate Port"}
              </button>
            )}
            {investigateStatus && (
              <span className="agy-badge agy-badge--info">
                {investigateStatus}
              </span>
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

      {(hasTtyAlias || hasMacPort) && (
        <section
          className={`agy-card ${
            hasTtyAlias ? "agy-diag-path-fallback" : ""
          }`}
          aria-label="macOS Serial Port Guidance"
        >
          <div className="agy-panel-header">
            <h2 className="agy-panel-title">
              macOS /dev/cu.* &amp; USB CDC Guidance
            </h2>
            {hasTtyAlias && (
              <span className="agy-badge agy-badge--warning">
                /dev/tty.* Detected
              </span>
            )}
          </div>
          <p className="agy-subtitle agy-diag-part-summary">
            {hasTtyAlias
              ? "Prefer /dev/cu.* dial-out ports instead of /dev/tty.* (which blocks waiting on DCD). "
              : "Using /dev/cu.* dial-out device path. "}
            macOS USB CDC ports can re-enumerate across bootloader or reset
            transitions; rely on HWID/serial fingerprinting or short-lived
            target bindings across flashes.
          </p>
        </section>
      )}

      {payload.targetResolution && (
        <TargetResolutionCard resolution={payload.targetResolution} />
      )}

      <section className="agy-card" aria-label="USB Serial Devices">
        <div className="agy-panel-header">
          <h2 className="agy-panel-title">
            USB Hardware Matrix ({payload.devices.length})
          </h2>
        </div>

        {payload.devices.length === 0 ? (
          <p className="agy-empty-note">
            No connected serial hardware devices detected.
          </p>
        ) : (
          <ul className="agy-diag-frame-list">
            {payload.devices.map((dev) => (
              <li key={dev.port} className="agy-diag-frame-row">
                <div className="agy-diag-frame-main">
                  <span className="agy-mono agy-diag-table-strong">
                    {dev.port}
                  </span>
                  <div className="agy-diag-badges">
                    {dev.vid && dev.pid && (
                      <span className="agy-badge agy-badge--info agy-mono">
                        VID:PID {dev.vid}:{dev.pid}
                      </span>
                    )}
                    {dev.serialNumber && (
                      <span className="agy-badge agy-mono">
                        SER {dev.serialNumber}
                      </span>
                    )}
                    {dev.detectedBoard && (
                      <span className="agy-badge agy-badge--success agy-mono">
                        {dev.detectedBoard}
                      </span>
                    )}
                    {dev.claim && (
                      <span className="agy-badge agy-badge--warning">
                        Claim: {dev.claim}
                      </span>
                    )}
                    {dev.isTtyAlias && (
                      <span className="agy-badge agy-badge--warning">
                        Use /dev/cu.*
                      </span>
                    )}
                  </div>
                </div>
                {dev.description && (
                  <p className="agy-diag-issue-msg">{dev.description}</p>
                )}
                {dev.hwid && (
                  <p className="agy-subtitle agy-mono">{dev.hwid}</p>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="agy-card" aria-label="Spooler and Lock Custody">
        <div className="agy-panel-header">
          <h2 className="agy-panel-title">Spooler &amp; Lock Custody</h2>
          <span
            className={`agy-badge ${
              payload.lockState.isLocked
                ? "agy-badge--warning"
                : "agy-badge--success"
            }`}
          >
            {payload.lockState.isLocked
              ? `Locked (${payload.lockState.sessionId ?? "unknown"})`
              : "Unlocked"}
          </span>
        </div>

        {payload.lockState.isLocked && (
          <div className="agy-diag-meta-row agy-diag-part-meta">
            {payload.lockState.reason && (
              <span className="agy-subtitle">
                Reason: {payload.lockState.reason}
              </span>
            )}
            {payload.lockState.pid !== null && (
              <span className="agy-badge agy-mono">
                PID {payload.lockState.pid}
              </span>
            )}
          </div>
        )}

        {payload.spoolers.length === 0 ? (
          <p className="agy-empty-note agy-diag-part-summary">
            No active serial monitor spoolers.
          </p>
        ) : (
          <ul className="agy-diag-frame-list">
            {payload.spoolers.map((spooler) => (
              <li key={spooler.port} className="agy-diag-frame-row">
                <div className="agy-diag-frame-main">
                  <span className="agy-mono agy-diag-table-strong">
                    {spooler.port}
                  </span>
                  <div className="agy-diag-badges">
                    {spooler.baudRate !== null && (
                      <span className="agy-badge agy-mono">
                        {spooler.baudRate} baud
                      </span>
                    )}
                    {spooler.environment && (
                      <span className="agy-badge agy-badge--info agy-mono">
                        {spooler.environment}
                      </span>
                    )}
                    {spooler.taskId && (
                      <span className="agy-badge agy-mono">
                        Task {spooler.taskId}
                      </span>
                    )}
                  </div>
                </div>
                {spooler.logFile && (
                  <div className="agy-diag-frame-sub">
                    <button
                      type="button"
                      className="agy-btn agy-btn--xs agy-mono agy-diag-file-link"
                      onClick={() => void handleOpenLogFile(spooler.logFile!)}
                    >
                      {spooler.logFile}
                    </button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      {payload.portDiagnosis && (
        <section className="agy-card" aria-label="Port Diagnosis">
          <div className="agy-panel-header">
            <div className="agy-panel-title-group">
              <h2 className="agy-panel-title">Port Diagnosis</h2>
              {payload.portDiagnosis.port && (
                <span className="agy-badge agy-badge--info agy-mono">
                  {payload.portDiagnosis.port}
                </span>
              )}
            </div>
            <span className="agy-badge agy-mono">
              {payload.portDiagnosis.diagnosisStatus}
            </span>
          </div>

          <div className="agy-diag-meta-row agy-diag-part-meta">
            {payload.portDiagnosis.exists !== null && (
              <span
                className={`agy-badge ${
                  payload.portDiagnosis.exists
                    ? "agy-badge--success"
                    : "agy-badge--danger"
                }`}
              >
                Exists: {payload.portDiagnosis.exists ? "Yes" : "No"}
              </span>
            )}
            {payload.portDiagnosis.inDeviceList !== null && (
              <span className="agy-badge">
                In Device List:{" "}
                {payload.portDiagnosis.inDeviceList ? "Yes" : "No"}
              </span>
            )}
            {payload.portDiagnosis.permission && (
              <span className="agy-badge agy-mono">
                Perm: {payload.portDiagnosis.permission.readable ? "R" : "-"}
                {payload.portDiagnosis.permission.writable ? "W" : "-"}
              </span>
            )}
            {payload.portDiagnosis.processCheck && (
              <span className="agy-badge agy-mono">
                Check: {payload.portDiagnosis.processCheck}
                {payload.portDiagnosis.processCheckComplete === false
                  ? " (incomplete)"
                  : ""}
              </span>
            )}
            {payload.portDiagnosis.platform && (
              <span className="agy-badge agy-mono">
                {payload.portDiagnosis.platform}
              </span>
            )}
          </div>

          {payload.portDiagnosis.hint && (
            <p className="agy-diag-issue-msg agy-diag-part-summary">
              {payload.portDiagnosis.hint}
            </p>
          )}

          {payload.portDiagnosis.heldByProcesses.length > 0 && (
            <ul className="agy-diag-frame-list">
              {payload.portDiagnosis.heldByProcesses.map((holder) => (
                <li key={holder.pid} className="agy-diag-cause-item agy-mono">
                  Held by PID {holder.pid}
                  {holder.command ? ` (${holder.command})` : ""}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}

function TargetResolutionCard({
  resolution,
}: {
  resolution: DevicesTargetResolution;
}): JSX.Element {
  return (
    <section className="agy-card" aria-label="Target Resolution">
      <div className="agy-panel-header">
        <div className="agy-panel-title-group">
          <h2 className="agy-panel-title">Target Resolution</h2>
          <span
            className={`agy-badge ${getResolutionBadgeClass(resolution.status)}`}
          >
            {resolution.status}
          </span>
          <span className="agy-badge agy-mono">
            confidence: {resolution.confidence}
          </span>
        </div>
        {resolution.bindingDigest && (
          <span
            className="agy-badge agy-mono"
            title={`Binding Digest: ${resolution.bindingDigest}`}
          >
            Binding {resolution.bindingDigest.slice(0, 12)}
          </span>
        )}
      </div>

      {resolution.summary && (
        <p className="agy-diag-issue-msg agy-diag-part-summary">
          {resolution.summary}
        </p>
      )}

      <div className="agy-diag-meta-row agy-diag-part-meta">
        {resolution.environment && (
          <span className="agy-badge agy-badge--info agy-mono">
            env: {resolution.environment}
          </span>
        )}
        {resolution.board && (
          <span className="agy-badge agy-mono">board: {resolution.board}</span>
        )}
        {resolution.port && (
          <span className="agy-badge agy-mono">port: {resolution.port}</span>
        )}
      </div>

      {resolution.candidates.length > 0 && (
        <ul className="agy-diag-frame-list">
          {resolution.candidates.map((cand, idx) => (
            <li key={idx} className="agy-diag-frame-row agy-mono">
              {[cand.environment, cand.board, cand.port, cand.description]
                .filter(Boolean)
                .join(" · ")}
            </li>
          ))}
        </ul>
      )}

      {resolution.nextSteps.length > 0 && (
        <ul className="agy-diag-notes-list agy-diag-part-meta">
          {resolution.nextSteps.map((step, idx) => (
            <li key={idx} className="agy-subtitle">
              {step}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
