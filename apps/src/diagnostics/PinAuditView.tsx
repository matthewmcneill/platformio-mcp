/**
 * ESP32 GPIO Pin Safety Matrix & Audit Diagnostic View
 * Renders `pio_pin_audit` findings alongside `boardReport` or `esp32Profile` pin
 * intelligence as a color-coded GPIO safety matrix (strapping/boot, flash/SPI,
 * input-only, safe alternatives, and flagged pins), clickable finding file jumps
 * with copy fallback, and a capability-gated "Swap to Safe GPIO" chat action.
 *
 * Provides:
 * - PinAuditViewProps: Component props for `<PinAuditView />`.
 * - PinAuditView: React component rendering GPIO pin risk matrix and audit findings.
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
  formatFileLocation,
  resolveWorkspacePath,
  type PinAuditFindingEntry,
  type PinAuditPayload,
} from "./types";

/**
 * Props accepted by {@link PinAuditView}.
 */
export interface PinAuditViewProps {
  app: App | null; // Connected MCP App instance (null prior to connect)
  payload: PinAuditPayload; // Normalized pio_pin_audit payload
  isGlobalSurface: boolean; // True when rendered in capability-restricted global sidebar
}

interface PathFallbackState {
  location: string;
  copied: boolean;
}

type PinCellCategory =
  | "flagged"
  | "flash-spi"
  | "strapping"
  | "input-only"
  | "safe"
  | "general";

interface PinCellInfo {
  pin: number;
  category: PinCellCategory;
  categoryLabel: string;
  detail: string;
}

function getFindingSeverityBadge(
  severity: PinAuditFindingEntry["severity"],
): string {
  if (severity === "high") return "agy-badge--danger";
  if (severity === "medium") return "agy-badge--warning";
  if (severity === "low") return "agy-badge--info";
  return "";
}

function formatPinLabel(pin: number | string): string {
  return typeof pin === "number" ? `GPIO${pin}` : String(pin);
}

function buildSwapSafeGpioPrompt(
  payload: PinAuditPayload,
  combinedSafePins: number[],
): string {
  const lines = [
    `Refactor unsafe GPIO pin assignments in ${payload.projectDir || "workspace"} (board: ${payload.boardId}${payload.environment ? `, env: ${payload.environment}` : ""}).`,
  ];
  if (payload.findings.length > 0) {
    lines.push("Flagged GPIO findings:");
    for (const f of payload.findings.slice(0, 8)) {
      const alts =
        f.saferAlternatives.length > 0
          ? ` -> safer: ${f.saferAlternatives.map((p) => `GPIO${p}`).join(", ")}`
          : "";
      const loc = f.file
        ? ` at ${formatFileLocation(f.file, f.line)}`
        : "";
      lines.push(
        `- [${f.severity}] ${formatPinLabel(f.pin)}${loc}: ${f.reason}${alts}`,
      );
    }
  }
  if (combinedSafePins.length > 0) {
    lines.push(
      `Recommended safe GPIOs: ${combinedSafePins.map((p) => `GPIO${p}`).join(", ")}`,
    );
  }
  return lines.join("\n");
}

function buildMatrixCells(payload: PinAuditPayload): {
  cells: PinCellInfo[];
  combinedSafePins: number[];
} {
  const dangerousSet = new Set<number>(
    payload.boardReport?.dangerousPins.length
      ? payload.boardReport.dangerousPins
      : (payload.esp32Profile?.pinProfile.dangerousPins ?? []),
  );
  const flashSpiSet = new Set<number>(
    payload.boardReport?.flashSpiPins.length
      ? payload.boardReport.flashSpiPins
      : (payload.esp32Profile?.pinProfile.flashSpiPins ?? []),
  );
  const inputOnlySet = new Set<number>(
    payload.boardReport?.inputOnlyPins.length
      ? payload.boardReport.inputOnlyPins
      : (payload.esp32Profile?.pinProfile.inputOnlyPins ?? []),
  );

  const safeSet = new Set<number>(
    payload.esp32Profile?.pinProfile.saferAlternatives ?? [],
  );
  const findingMap = new Map<number, PinAuditFindingEntry>();

  for (const finding of payload.findings) {
    if (typeof finding.pin === "number") {
      findingMap.set(finding.pin, finding);
    }
    for (const alt of finding.saferAlternatives) {
      safeSet.add(alt);
    }
  }

  const hasEsp32Signals =
    dangerousSet.size > 0 ||
    flashSpiSet.size > 0 ||
    inputOnlySet.size > 0 ||
    safeSet.size > 0 ||
    findingMap.size > 0 ||
    /esp32/i.test(payload.boardId) ||
    /esp32/i.test(payload.boardReport?.mcu ?? "");

  if (!hasEsp32Signals) {
    return { cells: [], combinedSafePins: Array.from(safeSet).sort((a, b) => a - b) };
  }

  const allPins = new Set<number>();
  for (let i = 0; i <= 39; i += 1) {
    allPins.add(i);
  }
  for (const p of dangerousSet) allPins.add(p);
  for (const p of flashSpiSet) allPins.add(p);
  for (const p of inputOnlySet) allPins.add(p);
  for (const p of safeSet) allPins.add(p);
  for (const p of findingMap.keys()) allPins.add(p);

  const sortedPins = Array.from(allPins)
    .filter((p) => p >= 0)
    .sort((a, b) => a - b);

  const cells: PinCellInfo[] = sortedPins.map((pin) => {
    const roles: string[] = [];
    if (flashSpiSet.has(pin)) roles.push("Flash/SPI");
    if (dangerousSet.has(pin)) roles.push("Strapping/Boot");
    if (inputOnlySet.has(pin)) roles.push("Input-Only");
    if (safeSet.has(pin)) roles.push("Safe GPIO");

    const finding = findingMap.get(pin);
    if (finding) {
      const roleSuffix = roles.length > 0 ? ` · ${roles.join(", ")}` : "";
      return {
        pin,
        category: "flagged",
        categoryLabel: "Flagged",
        detail: `GPIO${pin}: Flagged (${finding.severity})${roleSuffix} — ${finding.reason}`,
      };
    }
    if (flashSpiSet.has(pin)) {
      return {
        pin,
        category: "flash-spi",
        categoryLabel: "Flash/SPI",
        detail: `GPIO${pin}: Reserved for internal Flash/SPI`,
      };
    }
    if (dangerousSet.has(pin)) {
      return {
        pin,
        category: "strapping",
        categoryLabel: "Strapping",
        detail: `GPIO${pin}: Boot/strapping pin risk`,
      };
    }
    if (inputOnlySet.has(pin)) {
      return {
        pin,
        category: "input-only",
        categoryLabel: "Input-Only",
        detail: `GPIO${pin}: Input-only (no output driver or internal pull-up)`,
      };
    }
    if (safeSet.has(pin)) {
      return {
        pin,
        category: "safe",
        categoryLabel: "Safe",
        detail: `GPIO${pin}: Recommended safe general-purpose GPIO`,
      };
    }
    return {
      pin,
      category: "general",
      categoryLabel: "GPIO",
      detail: `GPIO${pin}: General-purpose GPIO`,
    };
  });

  return {
    cells,
    combinedSafePins: Array.from(safeSet).sort((a, b) => a - b),
  };
}

/**
 * Renders ESP32 GPIO safety matrix, board intelligence summary, audit findings
 * with clickable workspace file jumps, and capability-gated safe-GPIO swap prompt.
 *
 * @param props - Connected app handle, normalized pin-audit payload, and surface flag.
 * @returns GPIO pin audit diagnostic view.
 */
export function PinAuditView({
  app,
  payload,
  isGlobalSurface,
}: PinAuditViewProps): JSX.Element {
  const [pathFallback, setPathFallback] = useState<PathFallbackState | null>(
    null,
  );
  const [swapBusy, setSwapBusy] = useState(false);
  const [swapStatus, setSwapStatus] = useState<string | null>(null);

  const allowSendMessage = canSendMessage(app);
  const { cells, combinedSafePins } = buildMatrixCells(payload);

  const hasHighRisk = payload.findings.some((f) => f.severity === "high");
  const recommendedBaud =
    payload.boardReport?.recommendedMonitorBaudRate ??
    payload.esp32Profile?.defaultMonitorBaudRate ??
    null;
  const mcuLabel =
    payload.boardReport?.mcu || payload.esp32Profile?.title || null;

  const handleOpenFindingFile = async (
    rawFile: string,
    line: number | null,
  ): Promise<void> => {
    const resolved = resolveWorkspacePath(payload.projectDir, rawFile);
    const location = formatFileLocation(resolved, line);
    const opened = await openWorkspaceFile(app, resolved);
    if (opened) {
      setPathFallback(null);
      return;
    }
    setPathFallback({ location, copied: false });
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

  const handleSwapToSafeGpio = async (): Promise<void> => {
    if (swapBusy) {
      return;
    }
    setSwapBusy(true);
    setSwapStatus(null);
    try {
      const result = await sendChatMessage(
        app,
        buildSwapSafeGpioPrompt(payload, combinedSafePins),
        "current",
      );
      setSwapStatus(
        result.sent
          ? "Sent safe GPIO swap request to chat"
          : "Unable to send safe GPIO swap request.",
      );
    } finally {
      setSwapBusy(false);
    }
  };

  return (
    <div className="agy-diag-view" data-testid="pin-audit-view">
      <section className="agy-card">
        <div className="agy-header">
          <div className="agy-diag-title-group">
            <h1 className="agy-title">GPIO Pin Safety Audit</h1>
            {payload.environment && (
              <span className="agy-badge agy-badge--info">
                {payload.environment}
              </span>
            )}
            <span className="agy-badge agy-mono">{payload.boardId}</span>
            <span
              className={`agy-badge ${
                payload.findingCount === 0
                  ? "agy-badge--success"
                  : hasHighRisk
                    ? "agy-badge--danger"
                    : "agy-badge--warning"
              }`}
            >
              {payload.findingCount} finding(s)
            </span>
          </div>

          <div className="agy-diag-badges">
            {mcuLabel && (
              <span className="agy-badge agy-mono">{mcuLabel}</span>
            )}
            {recommendedBaud !== null && (
              <span className="agy-badge agy-mono">
                {recommendedBaud} baud
              </span>
            )}
            {isGlobalSurface && (
              <span className="agy-badge">Global Surface</span>
            )}
          </div>
        </div>

        {(payload.boardReport || payload.esp32Profile) && (
          <div className="agy-diag-meta-row agy-diag-part-meta">
            {payload.boardReport?.platform && (
              <span className="agy-badge agy-mono">
                Platform: {payload.boardReport.platform}
              </span>
            )}
            {payload.boardReport?.flashBytes != null && (
              <span className="agy-badge agy-mono">
                Flash: {formatByteCount(payload.boardReport.flashBytes)}
              </span>
            )}
            {payload.boardReport?.ramBytes != null && (
              <span className="agy-badge agy-mono">
                RAM: {formatByteCount(payload.boardReport.ramBytes)}
              </span>
            )}
            {payload.boardReport &&
              payload.boardReport.frameworks.length > 0 && (
                <span className="agy-badge agy-mono">
                  {payload.boardReport.frameworks.join(", ")}
                </span>
              )}
            {!payload.boardReport && payload.esp32Profile && (
              <span className="agy-badge">
                Profile Fallback: {payload.esp32Profile.key}
              </span>
            )}
          </div>
        )}

        {(allowSendMessage || swapStatus) && (
          <div className="agy-diag-actions-bar">
            {allowSendMessage && (
              <button
                type="button"
                className="agy-btn"
                disabled={swapBusy || payload.findings.length === 0}
                onClick={() => void handleSwapToSafeGpio()}
              >
                {swapBusy ? "Sending..." : "Swap to Safe GPIO"}
              </button>
            )}
            {swapStatus && (
              <span className="agy-badge agy-badge--info">{swapStatus}</span>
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

      {cells.length > 0 && (
        <section className="agy-card" aria-label="ESP32 GPIO Safety Matrix">
          <div className="agy-panel-header">
            <h2 className="agy-panel-title">GPIO Safety Matrix</h2>
            <div className="agy-diag-pin-legend" aria-label="Pin Safety Legend">
              <span className="agy-diag-pin-legend-item agy-diag-pin-cell--flagged">
                Flagged
              </span>
              <span className="agy-diag-pin-legend-item agy-diag-pin-cell--flash-spi">
                Flash/SPI
              </span>
              <span className="agy-diag-pin-legend-item agy-diag-pin-cell--strapping">
                Strapping/Boot
              </span>
              <span className="agy-diag-pin-legend-item agy-diag-pin-cell--input-only">
                Input-Only
              </span>
              <span className="agy-diag-pin-legend-item agy-diag-pin-cell--safe">
                Safe GPIO
              </span>
            </div>
          </div>

          <div className="agy-diag-pin-matrix">
            {cells.map((cell) => (
              <div
                key={cell.pin}
                className={`agy-diag-pin-cell agy-diag-pin-cell--${cell.category}`}
                data-pin={cell.pin}
                data-pin-role={cell.category}
                title={cell.detail}
                aria-label={cell.detail}
              >
                <span className="agy-mono agy-diag-pin-num">
                  GPIO{cell.pin}
                </span>
                <span className="agy-diag-pin-tag">{cell.categoryLabel}</span>
              </div>
            ))}
          </div>
        </section>
      )}

      <section className="agy-card" aria-label="GPIO Audit Findings">
        <div className="agy-panel-header">
          <h2 className="agy-panel-title">
            Findings ({payload.findings.length})
          </h2>
        </div>

        {payload.findings.length === 0 ? (
          <p className="agy-empty-note">
            No high-risk GPIO usage patterns detected for {payload.boardId}.
          </p>
        ) : (
          <ul className="agy-diag-frame-list">
            {payload.findings.map((finding, idx) => {
              const loc = formatFileLocation(finding.file, finding.line);
              return (
                <li
                  key={`${finding.pin}-${idx}`}
                  className="agy-diag-frame-row"
                >
                  <div className="agy-diag-frame-main">
                    <div className="agy-diag-badges">
                      <span className="agy-badge agy-mono">
                        {formatPinLabel(finding.pin)}
                      </span>
                      <span
                        className={`agy-badge ${getFindingSeverityBadge(finding.severity)}`}
                      >
                        {finding.severity}
                      </span>
                    </div>

                    {finding.file && (
                      <button
                        type="button"
                        className="agy-btn agy-btn--xs agy-mono agy-diag-file-link"
                        onClick={() =>
                          void handleOpenFindingFile(
                            finding.file!,
                            finding.line,
                          )
                        }
                      >
                        {loc}
                      </button>
                    )}
                  </div>

                  <p className="agy-diag-issue-msg">{finding.reason}</p>
                  {finding.recommendation && (
                    <p className="agy-subtitle">
                      Recommendation: {finding.recommendation}
                    </p>
                  )}

                  {finding.saferAlternatives.length > 0 && (
                    <div className="agy-diag-meta-row">
                      <span className="agy-subtitle">Safer alternatives:</span>
                      {finding.saferAlternatives.map((alt) => (
                        <span
                          key={alt}
                          className="agy-badge agy-badge--success agy-mono"
                        >
                          GPIO{alt}
                        </span>
                      ))}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
