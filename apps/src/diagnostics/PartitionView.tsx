/**
 * ESP Flash Partition Map & Compare Diagnostic View
 * Renders `pio_partition_table` (offline) and `pio_partition_compare` (live device diff)
 * payloads with a proportional host-themed flash partition SVG map, structured partition
 * table, application fit utilization gauges, expected-vs-device diff highlights,
 * clickable workspace artifact jumps with copy fallback, and capability-gated chat fix.
 *
 * Provides:
 * - PartitionViewProps: Component props for `<PartitionView />`.
 * - PartitionView: React component rendering partition layout and device comparison diagnostics.
 */

import type { App } from "@modelcontextprotocol/ext-apps";
import { useState, type JSX } from "react";
import {
  canSendMessage,
  openWorkspaceFile,
  sendChatMessage,
} from "../shared/bridge";
import {
  formatByteCount,
  resolveWorkspacePath,
  type PartitionArtifactRef,
  type PartitionDiffEntry,
  type PartitionEntry,
  type PartitionIssueEntry,
  type PartitionReportPayload,
} from "./types";

const SVG_WIDTH = 640;
const SVG_HEIGHT = 72;
const TRACK_Y = 14;
const TRACK_HEIGHT = 30;

/**
 * Props accepted by {@link PartitionView}.
 */
export interface PartitionViewProps {
  app: App | null; // Connected MCP App instance (null prior to connect)
  payload: PartitionReportPayload; // Normalized offline or compare partition report
  isGlobalSurface: boolean; // True when rendered in capability-restricted global sidebar
}

interface PathFallbackState {
  location: string;
  copied: boolean;
}

function getPartitionColorClass(part: PartitionEntry): string {
  if (part.type === "app") {
    return "agy-diag-part-rect--app";
  }
  if (part.subtype === "nvs" || part.subtype === "nvs_keys") {
    return "agy-diag-part-rect--nvs";
  }
  if (part.subtype === "ota" || part.subtype === "phy") {
    return "agy-diag-part-rect--ota";
  }
  if (
    part.subtype === "spiffs" ||
    part.subtype === "littlefs" ||
    part.subtype === "fat"
  ) {
    return "agy-diag-part-rect--fs";
  }
  if (part.subtype === "coredump") {
    return "agy-diag-part-rect--coredump";
  }
  return "agy-diag-part-rect--other";
}

function getSeverityBadgeClass(
  severity: PartitionIssueEntry["severity"],
): string {
  if (severity === "error") return "agy-badge--danger";
  if (severity === "warning") return "agy-badge--warning";
  return "agy-badge--info";
}

function getDiffKindBadge(kind: PartitionDiffEntry["kind"]): {
  label: string;
  className: string;
} {
  if (kind === "missing_on_device") {
    return { label: "missing_on_device", className: "agy-badge--danger" };
  }
  if (kind === "extra_on_device") {
    return { label: "extra_on_device", className: "agy-badge--warning" };
  }
  return { label: "changed", className: "agy-badge--warning" };
}

function formatPartitionSummaryLine(part: PartitionEntry | null): string {
  if (!part) return "none";
  const flagsStr = part.flags.length > 0 ? ` [${part.flags.join(",")}]` : "";
  return `${part.type}/${part.subtype} @ ${part.offsetHex} (${formatByteCount(part.size)})${flagsStr}`;
}

function buildFixPartitionPrompt(payload: PartitionReportPayload): string {
  const lines = [
    `Review and fix the ESP32 partition table issues in ${payload.projectDir || "workspace"}${payload.environment ? ` (env: ${payload.environment})` : ""}.`,
  ];
  if (payload.mode === "compare" && payload.port) {
    lines.push(`Compare target port: ${payload.port}`);
  }
  if (payload.device?.erased) {
    lines.push("Device partition sector is erased (0xFF).");
  }
  const diffs = payload.device?.diff.length
    ? payload.device.diff
    : payload.comparison;
  if (diffs.length > 0) {
    lines.push(
      `Partition diffs (${diffs.length}): ${diffs
        .slice(0, 6)
        .map((d) => `${d.name} (${d.kind})`)
        .join(", ")}`,
    );
  }
  if (payload.issues.length > 0) {
    lines.push(
      `Issues:\n${payload.issues
        .slice(0, 6)
        .map((i) => `- [${i.severity}] ${i.code}: ${i.message}`)
        .join("\n")}`,
    );
  }
  if (payload.artifacts.table?.path) {
    lines.push(`Table path: ${payload.artifacts.table.path}`);
  }
  return lines.join("\n");
}

/**
 * Renders ESP flash partition layouts, proportional flash map SVG, application fit
 * gauges, live/offline diffs, remediation issues, and capability-gated fix actions.
 *
 * @param props - Connected app handle, normalized partition payload, and surface flag.
 * @returns Partition diagnostic view.
 */
export function PartitionView({
  app,
  payload,
  isGlobalSurface,
}: PartitionViewProps): JSX.Element {
  const [pathFallback, setPathFallback] = useState<PathFallbackState | null>(
    null,
  );
  const [fixBusy, setFixBusy] = useState(false);
  const [fixStatus, setFixStatus] = useState<string | null>(null);

  const allowSendMessage = canSendMessage(app);

  const handleOpenArtifactPath = async (rawPath: string): Promise<void> => {
    const resolved = resolveWorkspacePath(payload.projectDir, rawPath);
    const opened = await openWorkspaceFile(app, resolved);
    if (opened) {
      setPathFallback(null);
      return;
    }
    setPathFallback({ location: resolved, copied: false });
  };

  const handleCopyFallback = async (): Promise<void> => {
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

  const handleAskAgentToFix = async (): Promise<void> => {
    if (fixBusy) {
      return;
    }
    setFixBusy(true);
    setFixStatus(null);
    try {
      const result = await sendChatMessage(
        app,
        buildFixPartitionPrompt(payload),
        "current",
      );
      setFixStatus(
        result.sent
          ? "Sent partition fix request to chat"
          : "Unable to send partition fix request.",
      );
    } finally {
      setFixBusy(false);
    }
  };

  const maxEnd = payload.partitions.reduce(
    (max, part) => Math.max(max, part.offset + part.size),
    0,
  );
  const totalSpan = Math.max(
    1,
    payload.flashSize ?? payload.tableEnd ?? maxEnd,
  );
  const firstStartHex = payload.partitions[0]?.offsetHex ?? "0x0";
  const lastEndHex =
    payload.partitions[payload.partitions.length - 1]?.endHex ??
    `0x${totalSpan.toString(16)}`;

  const artifactLinks: Array<{
    label: string;
    ref: PartitionArtifactRef | null;
    extraPath?: string | null;
  }> = [
    { label: "Table", ref: payload.artifacts.table },
    { label: "Observed Table", ref: payload.artifacts.observedTable },
    { label: "Firmware", ref: payload.artifacts.firmware },
    {
      label: "Device Read Log",
      ref: null,
      extraPath: payload.device?.logPath ?? null,
    },
  ];
  const visibleArtifacts = artifactLinks.filter(
    (item) => Boolean(item.ref?.path) || Boolean(item.extraPath),
  );

  const showDeviceSection =
    payload.mode === "compare" || payload.device !== null;

  return (
    <div className="agy-diag-view" data-testid="partition-view">
      <section className="agy-card">
        <div className="agy-header">
          <div className="agy-diag-title-group">
            <h1 className="agy-title">Partition Table Layout</h1>
            {payload.environment && (
              <span className="agy-badge agy-badge--info">
                {payload.environment}
              </span>
            )}
            <span className="agy-badge">
              {payload.mode === "compare" ? "compare" : "offline"}
            </span>
            <span
              className={`agy-badge ${
                payload.ok
                  ? "agy-badge--success"
                  : payload.errorCount > 0 || payload.device?.erased
                    ? "agy-badge--danger"
                    : "agy-badge--warning"
              }`}
            >
              {payload.ok ? "Valid" : "Attention Required"}
            </span>
          </div>

          <div className="agy-diag-badges">
            {payload.board && (
              <span className="agy-badge agy-mono">{payload.board}</span>
            )}
            {payload.mcu && (
              <span className="agy-badge agy-mono">{payload.mcu}</span>
            )}
            {payload.flashSize !== null && (
              <span className="agy-badge agy-mono">
                Flash {formatByteCount(payload.flashSize)}
              </span>
            )}
            {isGlobalSurface && (
              <span className="agy-badge">Global Surface</span>
            )}
          </div>
        </div>

        {payload.summary && (
          <p className="agy-subtitle agy-diag-part-summary">
            {payload.summary}
          </p>
        )}

        <div className="agy-diag-meta-row agy-diag-part-meta">
          {payload.tableOffset !== null && (
            <span className="agy-badge agy-mono">
              Offset 0x{payload.tableOffset.toString(16)}
            </span>
          )}
          {payload.tableSource && (
            <span className="agy-badge agy-mono">
              Source: {payload.tableSource}
            </span>
          )}
          {payload.firmwareSize !== null && (
            <span className="agy-badge agy-mono">
              Firmware: {formatByteCount(payload.firmwareSize)}
            </span>
          )}
          <span
            className={`agy-badge ${
              payload.errorCount > 0 ? "agy-badge--danger" : ""
            }`}
          >
            {payload.errorCount} error(s)
          </span>
          <span
            className={`agy-badge ${
              payload.warningCount > 0 ? "agy-badge--warning" : ""
            }`}
          >
            {payload.warningCount} warning(s)
          </span>
        </div>

        {(allowSendMessage || fixStatus) && (
          <div className="agy-diag-actions-bar">
            {allowSendMessage && (
              <button
                type="button"
                className="agy-btn"
                disabled={fixBusy}
                onClick={() => void handleAskAgentToFix()}
              >
                {fixBusy ? "Sending..." : "Ask Agent to Fix Partition"}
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

      <section className="agy-card" aria-label="Flash Partition Map">
        <div className="agy-panel-header">
          <h2 className="agy-panel-title">
            Flash Map ({payload.partitions.length} partitions)
          </h2>
          {payload.partitions.length > 0 && (
            <span className="agy-subtitle agy-mono">
              {firstStartHex}–{lastEndHex}
            </span>
          )}
        </div>

        {payload.partitions.length === 0 ? (
          <p className="agy-empty-note">
            No partitions available to render on the flash map.
          </p>
        ) : (
          <div className="agy-diag-part-map-wrap">
            <svg
              viewBox={`0 0 ${SVG_WIDTH} ${SVG_HEIGHT}`}
              role="img"
              aria-label="Flash Partition Map"
              className="agy-diag-part-svg"
            >
              <rect
                x={0}
                y={TRACK_Y}
                width={SVG_WIDTH}
                height={TRACK_HEIGHT}
                rx={4}
                className="agy-diag-part-track"
              />
              {payload.partitions.map((part) => {
                const rawX = (part.offset / totalSpan) * SVG_WIDTH;
                const x = Math.max(0, Math.min(SVG_WIDTH - 2, rawX));
                const rawW = (part.size / totalSpan) * SVG_WIDTH;
                const width = Math.max(
                  3,
                  Math.min(SVG_WIDTH - x, rawW),
                );
                const showText = width >= 42;
                const maxChars = Math.max(3, Math.floor((width - 6) / 6.5));
                const displayLabel =
                  part.name.length > maxChars
                    ? `${part.name.slice(0, maxChars - 1)}…`
                    : part.name;

                return (
                  <g
                    key={`${part.name}-${part.offsetHex}`}
                    className="agy-diag-part-segment"
                  >
                    <title>
                      {`${part.name} (${part.type}/${part.subtype}) ${part.offsetHex}–${part.endHex} · ${formatByteCount(part.size)}`}
                    </title>
                    <rect
                      x={x}
                      y={TRACK_Y}
                      width={width}
                      height={TRACK_HEIGHT}
                      rx={2}
                      className={`agy-diag-part-rect ${getPartitionColorClass(part)}`}
                    />
                    {showText && (
                      <text
                        x={x + width / 2}
                        y={TRACK_Y + TRACK_HEIGHT / 2 + 3.5}
                        textAnchor="middle"
                        className="agy-diag-part-svg-label"
                      >
                        {displayLabel}
                      </text>
                    )}
                  </g>
                );
              })}

              <text x={2} y={62} textAnchor="start" className="agy-diag-svg-axis">
                0x0
              </text>
              {payload.tableOffset !== null && (
                <text
                  x={Math.min(
                    SVG_WIDTH - 60,
                    Math.max(36, (payload.tableOffset / totalSpan) * SVG_WIDTH),
                  )}
                  y={62}
                  textAnchor="middle"
                  className="agy-diag-svg-axis"
                >
                  {`tbl 0x${payload.tableOffset.toString(16)}`}
                </text>
              )}
              <text
                x={SVG_WIDTH - 2}
                y={62}
                textAnchor="end"
                className="agy-diag-svg-axis"
              >
                {`${lastEndHex} (${formatByteCount(totalSpan)})`}
              </text>
            </svg>
          </div>
        )}
      </section>

      {showDeviceSection && (
        <section
          className="agy-card"
          aria-label="Device Partition Comparison"
        >
          <div className="agy-panel-header">
            <div className="agy-panel-title-group">
              <h2 className="agy-panel-title">Live Device Comparison</h2>
              {(payload.device?.port || payload.port) && (
                <span className="agy-badge agy-badge--info agy-mono">
                  {payload.device?.port || payload.port}
                </span>
              )}
              {payload.device?.sha256 && (
                <span
                  className="agy-badge agy-mono"
                  title={`Sector SHA-256: ${payload.device.sha256}`}
                >
                  SHA {payload.device.sha256.slice(0, 12)}
                </span>
              )}
            </div>
            {payload.device &&
              !payload.device.erased &&
              payload.device.diff.length === 0 && (
                <span className="agy-badge agy-badge--success">In Sync</span>
              )}
          </div>

          {payload.device?.erased ? (
            <div className="agy-diag-cause-item" role="alert">
              Device partition sector is erased (all 0xFF bytes); flash an
              approved firmware/partition image before trusting runtime slots.
            </div>
          ) : payload.device && payload.device.diff.length > 0 ? (
            <PartitionDiffList diffs={payload.device.diff} />
          ) : payload.device ? (
            <p className="agy-empty-note">
              Observed device partition table matches the expected project
              layout.
            </p>
          ) : (
            <p className="agy-empty-note">
              No device partition sector details were attached to this report.
            </p>
          )}
        </section>
      )}

      {payload.comparison.length > 0 && (
        <section
          className="agy-card"
          aria-label="Offline Binary Comparison"
        >
          <div className="agy-panel-header">
            <h2 className="agy-panel-title">
              Offline Binary Comparison ({payload.comparison.length} diff)
            </h2>
            {payload.comparisonSource && (
              <span className="agy-badge agy-mono">
                {payload.comparisonSource}
              </span>
            )}
          </div>
          <PartitionDiffList diffs={payload.comparison} />
        </section>
      )}

      {payload.applicationFit.length > 0 && (
        <section className="agy-card" aria-label="Application Partition Fit">
          <div className="agy-panel-header">
            <h2 className="agy-panel-title">
              Application Fit ({payload.applicationFit.length})
            </h2>
          </div>
          <div className="agy-diag-gauge-grid">
            {payload.applicationFit.map((fit) => {
              const clampedPct = Math.min(100, Math.max(0, fit.usedPercent));
              const fillClass = !fit.fits
                ? "agy-diag-gauge-fill--danger"
                : fit.usedPercent >= 90
                  ? "agy-diag-gauge-fill--warning"
                  : "agy-diag-gauge-fill--ok";
              return (
                <div key={fit.name} className="agy-diag-gauge-card">
                  <div className="agy-diag-gauge-head">
                    <span className="agy-panel-title agy-mono">{fit.name}</span>
                    <span
                      className={`agy-badge ${
                        fit.fits ? "agy-badge--success" : "agy-badge--danger"
                      }`}
                    >
                      {fit.fits ? "Fits" : "Exceeds"} ({fit.usedPercent.toFixed(1)}%)
                    </span>
                  </div>
                  <div
                    className="agy-diag-gauge-track"
                    role="progressbar"
                    aria-label={`${fit.name} application fit`}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={Number(fit.usedPercent.toFixed(1))}
                  >
                    <div
                      className={`agy-diag-gauge-fill ${fillClass}`}
                      style={{ width: `${clampedPct}%` }}
                    />
                  </div>
                  <div className="agy-subtitle agy-mono">
                    {formatByteCount(fit.firmwareSize)} /{" "}
                    {formatByteCount(fit.size)}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      <section className="agy-card" aria-label="Partition Table Entries">
        <div className="agy-panel-header">
          <h2 className="agy-panel-title">
            Partitions ({payload.partitions.length})
          </h2>
        </div>

        {payload.partitions.length === 0 ? (
          <p className="agy-empty-note">No partition entries decoded.</p>
        ) : (
          <div className="agy-diag-table-wrap">
            <table className="agy-diag-table">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Type</th>
                  <th>Subtype</th>
                  <th>Offset</th>
                  <th>Size</th>
                  <th>Flags</th>
                </tr>
              </thead>
              <tbody>
                {payload.partitions.map((part) => (
                  <tr key={`${part.name}-${part.offsetHex}`}>
                    <td className="agy-mono agy-diag-table-strong">
                      {part.name}
                    </td>
                    <td className="agy-mono">{part.type}</td>
                    <td className="agy-mono">{part.subtype}</td>
                    <td className="agy-mono">{part.offsetHex}</td>
                    <td className="agy-mono">
                      {formatByteCount(part.size)} ({part.sizeHex})
                    </td>
                    <td>
                      {part.flags.length > 0 ? (
                        <div className="agy-diag-badges">
                          {part.flags.map((flag) => (
                            <span key={flag} className="agy-badge agy-mono">
                              {flag}
                            </span>
                          ))}
                        </div>
                      ) : (
                        <span className="agy-subtitle">—</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {payload.issues.length > 0 && (
        <section className="agy-card" aria-label="Partition Issues">
          <div className="agy-panel-header">
            <h2 className="agy-panel-title">
              Diagnostic Issues ({payload.issues.length})
            </h2>
          </div>
          <ul className="agy-diag-frame-list">
            {payload.issues.map((issue, idx) => (
              <li
                key={`${issue.code}-${idx}`}
                className="agy-diag-frame-row"
              >
                <div className="agy-diag-frame-main">
                  <div className="agy-diag-badges">
                    <span
                      className={`agy-badge ${getSeverityBadgeClass(issue.severity)}`}
                    >
                      {issue.severity}
                    </span>
                    <span className="agy-badge agy-mono">{issue.code}</span>
                  </div>
                </div>
                <p className="agy-diag-issue-msg">{issue.message}</p>
                {issue.fix && (
                  <p className="agy-subtitle">Fix: {issue.fix}</p>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      {visibleArtifacts.length > 0 && (
        <section className="agy-card" aria-label="Inspected Artifacts">
          <div className="agy-panel-header">
            <h2 className="agy-panel-title">Artifacts</h2>
          </div>
          <ul className="agy-diag-file-list">
            {visibleArtifacts.map((item) => {
              const targetPath = item.ref?.path ?? item.extraPath!;
              return (
                <li
                  key={`${item.label}-${targetPath}`}
                  className="agy-diag-file-row"
                >
                  <div className="agy-diag-file-main">
                    <span className="agy-badge">{item.label}</span>
                    <button
                      type="button"
                      className="agy-btn agy-btn--xs agy-mono agy-diag-file-link"
                      onClick={() => void handleOpenArtifactPath(targetPath)}
                    >
                      {targetPath}
                    </button>
                  </div>
                  {(item.ref?.size !== null || item.ref?.sha256) && (
                    <div className="agy-diag-file-sub agy-mono">
                      {item.ref?.size != null
                        ? formatByteCount(item.ref.size)
                        : ""}
                      {item.ref?.sha256
                        ? ` · sha256:${item.ref.sha256.slice(0, 12)}`
                        : ""}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </div>
  );
}

function PartitionDiffList({
  diffs,
}: {
  diffs: PartitionDiffEntry[];
}): JSX.Element {
  return (
    <ul className="agy-diag-frame-list">
      {diffs.map((entry, idx) => {
        const badge = getDiffKindBadge(entry.kind);
        return (
          <li
            key={`${entry.name}-${entry.kind}-${idx}`}
            className="agy-diag-frame-row"
          >
            <div className="agy-diag-frame-main">
              <span className="agy-mono agy-diag-table-strong">
                {entry.name}
              </span>
              <div className="agy-diag-badges">
                <span className={`agy-badge ${badge.className}`}>
                  {badge.label}
                </span>
                {entry.fields.map((field) => (
                  <span key={field} className="agy-badge agy-mono">
                    {field}
                  </span>
                ))}
              </div>
            </div>
            {entry.expected && (
              <div className="agy-diag-diff-line agy-mono">
                <span className="agy-subtitle">Expected:</span>{" "}
                {formatPartitionSummaryLine(entry.expected)}
              </div>
            )}
            {entry.device && (
              <div className="agy-diag-diff-line agy-mono">
                <span className="agy-subtitle">Device:</span>{" "}
                {formatPartitionSummaryLine(entry.device)}
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}
