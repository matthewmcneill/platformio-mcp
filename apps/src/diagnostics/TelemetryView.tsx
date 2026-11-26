/**
 * Power & Heap/Stack Telemetry Inline Diagnostic View
 * Renders `pio_telemetry_profile` payloads across both `power` (PPK2 strictly
 * passive ampere mode, serial, session, and lines) and `memory` (heap sparklines,
 * fragmentation ratio, and per-task stack high-water mark bars with explicit
 * byte-vs-word unit clarity) using compact host-themed inline SVGs (`<= 420 px`
 * tall), client-side sleep-threshold / battery-capacity sliders with zero server
 * round-trips, and capability-gated model context / chat actions.
 *
 * Provides:
 * - TelemetryViewProps: Component props for `<TelemetryView />`.
 * - TelemetryView: React component rendering power and memory telemetry views.
 */

import type { App } from "@modelcontextprotocol/ext-apps";
import { useEffect, useState, type ChangeEvent, type JSX } from "react";
import {
  attachModelContext,
  canSendMessage,
  canUpdateModelContext,
  sendChatMessage,
} from "../shared/bridge";
import {
  formatByteCount,
  type MemoryMetricStats,
  type MemoryTelemetryPayload,
  type ParsedTelemetryWidget,
  type PowerAnalysisStats,
  type PowerTelemetryPayload,
} from "./types";

const POWER_SVG_W = 600;
const POWER_SVG_H = 180;
const POWER_PAD_L = 48;
const POWER_PAD_R = 16;
const POWER_PAD_T = 16;
const POWER_PAD_B = 26;
const POWER_PLOT_W = POWER_SVG_W - POWER_PAD_L - POWER_PAD_R;
const POWER_PLOT_H = POWER_SVG_H - POWER_PAD_T - POWER_PAD_B;

const SPARK_SVG_W = 280;
const SPARK_SVG_H = 88;
const SPARK_PAD_X = 8;
const SPARK_PAD_Y = 10;
const SPARK_PLOT_W = SPARK_SVG_W - SPARK_PAD_X * 2;
const SPARK_PLOT_H = SPARK_SVG_H - SPARK_PAD_Y * 2;

const DEFAULT_BATTERY_MAH = 1000;

/**
 * Props accepted by {@link TelemetryView}.
 */
export interface TelemetryViewProps {
  app: App | null; // Connected MCP App instance (null prior to connect)
  payload: ParsedTelemetryWidget; // Normalized power or memory telemetry payload
  isGlobalSurface: boolean; // True when rendered in capability-restricted global sidebar
}

function formatMa(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return "—";
  }
  const abs = Math.abs(value);
  if (abs === 0) return "0.00 mA";
  if (abs >= 100) return `${value.toFixed(1)} mA`;
  if (abs >= 1) return `${value.toFixed(2)} mA`;
  return `${value.toFixed(3)} mA`;
}

function formatRuntimeHours(hours: number | null): string {
  if (hours === null || !Number.isFinite(hours) || hours <= 0) {
    return "N/A";
  }
  if (hours >= 48) {
    return `${hours.toFixed(1)} h (${(hours / 24).toFixed(1)} days)`;
  }
  return `${hours.toFixed(1)} h`;
}

function formatOptionalMetric(
  value: number | null | undefined,
  digits: number,
  unit: string,
): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return "—";
  }
  return `${value.toFixed(digits)} ${unit}`;
}

function describeThresholdComparison(
  thresholdMa: number,
  analysis: PowerAnalysisStats,
): string {
  if (thresholdMa < analysis.minMa) {
    return "Below observed minimum (0% sleep)";
  }
  if (thresholdMa >= analysis.maxMa) {
    return "At or above observed maximum (100% sleep)";
  }
  if (thresholdMa <= analysis.averageMa) {
    return "Between Min and Avg";
  }
  return "Between Avg and Max";
}

function getInitialThreshold(payload: ParsedTelemetryWidget): number {
  if (payload.mode !== "power" || !payload.analysis) {
    return 0;
  }
  const { thresholdMa, minMa, maxMa } = payload.analysis;
  return Number.isFinite(thresholdMa) ? thresholdMa : (minMa + maxMa) / 2;
}

function formatTelemetryContextSummary(
  payload: ParsedTelemetryWidget,
  sleepThresholdMa: number,
  batteryCapacityMah: number,
  runtimeHours: number | null,
): string {
  if (payload.mode === "power") {
    const a = payload.analysis;
    if (!a) {
      return `Power telemetry (${payload.source}): no valid current readings (${payload.summary || "empty"}).`;
    }
    return [
      `Power telemetry (${payload.source}${payload.ppk2Mode ? `, ${payload.ppk2Mode}` : ""}):`,
      `avg=${formatMa(a.averageMa)}, min=${formatMa(a.minMa)}, max=${formatMa(a.maxMa)}, p95=${formatMa(a.p95Ma)}`,
      `samples=${a.sampleCount}, duration=${a.durationS}s, threshold=${formatMa(sleepThresholdMa)}`,
      `battery=${batteryCapacityMah} mAh -> ~${formatRuntimeHours(runtimeHours)} (ideal sample-mean estimate)`,
    ].join(" | ");
  }

  const metricSummaries = Object.values(payload.metrics)
    .slice(0, 4)
    .map(
      (m) =>
        `${m.metric}: ${formatByteCount(m.last)} (${m.verdict}${m.leakSuspected ? ", leak_suspected" : ""})`,
    );
  const fragText = payload.fragmentation?.available
    ? `fragmentation ratio=${((payload.fragmentation.ratio ?? 0) * 100).toFixed(1)}% (${payload.fragmentation.fragmented ? "fragmented" : "healthy"})`
    : "fragmentation=unavailable";
  return [
    `Memory telemetry (${payload.source}): ${payload.sampleCount} samples across ${payload.lineCount} lines`,
    ...(metricSummaries.length > 0 ? [metricSummaries.join("; ")] : []),
    fragText,
    payload.unknownUnitSamples > 0
      ? `unknownUnitSamples=${payload.unknownUnitSamples}`
      : "",
  ]
    .filter(Boolean)
    .join(" | ");
}

function formatAnalyzeTelemetryPrompt(
  payload: ParsedTelemetryWidget,
  sleepThresholdMa: number,
  batteryCapacityMah: number,
  runtimeHours: number | null,
): string {
  const summary = formatTelemetryContextSummary(
    payload,
    sleepThresholdMa,
    batteryCapacityMah,
    runtimeHours,
  );
  if (payload.mode === "power") {
    return `Analyze this firmware power profile from ${payload.projectDir || "workspace"} and recommend sleep/duty-cycle optimizations:\n${summary}`;
  }
  return `Analyze this firmware heap and stack memory telemetry from ${payload.projectDir || "workspace"} and identify fragmentation or stack/heap risks:\n${summary}`;
}

function getVerdictBadgeClass(verdict: string): string {
  if (verdict === "shrinking") return "agy-badge--warning";
  if (verdict === "growing") return "agy-badge--info";
  if (verdict === "stable") return "agy-badge--success";
  return "";
}

interface PowerChartGeometry {
  yMin: number;
  yMax: number;
  tStart: number;
  tEnd: number;
  thresholdY: number;
  segmentPaths: string[];
  areaPaths: string[];
  dots: Array<{ cx: number; cy: number; tS: number; avgMa: number }>;
}

function buildPowerChartGeometry(
  analysis: PowerAnalysisStats,
  sleepThresholdMa: number,
): PowerChartGeometry | null {
  const timeline = analysis.timeline;
  const validValues = timeline
    .map((b) => b.avgMa)
    .filter((v): v is number => v !== null && Number.isFinite(v));

  if (timeline.length === 0 || validValues.length === 0) {
    return null;
  }

  const rawMin = Math.min(...validValues);
  const rawMax = Math.max(...validValues);
  let yMin = Math.min(0, rawMin);
  let yMax = rawMax;
  if (yMax <= yMin) {
    yMin = rawMin - 1;
    yMax = rawMax + 1;
  }
  const pad = (yMax - yMin) * 0.08;
  yMax += pad;
  const ySpan = Math.max(1e-6, yMax - yMin);

  const tStart = timeline[0].tS;
  const tEnd = timeline[timeline.length - 1].tS;
  const tSpan = tEnd - tStart;

  const toX = (idx: number, tS: number): number => {
    if (timeline.length === 1) {
      return POWER_PAD_L + POWER_PLOT_W / 2;
    }
    const frac =
      tSpan > 0 ? (tS - tStart) / tSpan : idx / Math.max(1, timeline.length - 1);
    return POWER_PAD_L + Math.max(0, Math.min(1, frac)) * POWER_PLOT_W;
  };

  const toY = (val: number): number =>
    POWER_PAD_T +
    Math.max(0, Math.min(1, (yMax - val) / ySpan)) * POWER_PLOT_H;

  const baseY = toY(Math.max(yMin, 0));
  const segmentPaths: string[] = [];
  const areaPaths: string[] = [];
  const dots: Array<{ cx: number; cy: number; tS: number; avgMa: number }> = [];
  const singletonDots: Array<{ cx: number; cy: number; tS: number; avgMa: number }> = [];

  let currentRun: Array<{ cx: number; cy: number; tS: number; avgMa: number }> = [];
  const flushRun = (): void => {
    if (currentRun.length === 0) return;
    if (currentRun.length === 1) {
      singletonDots.push(currentRun[0]);
    } else {
      const line = currentRun
        .map(
          (pt, i) =>
            `${i === 0 ? "M" : "L"}${pt.cx.toFixed(1)},${pt.cy.toFixed(1)}`,
        )
        .join(" ");
      segmentPaths.push(line);
      const firstPt = currentRun[0];
      const lastPt = currentRun[currentRun.length - 1];
      areaPaths.push(
        `${line} L${lastPt.cx.toFixed(1)},${baseY.toFixed(1)} L${firstPt.cx.toFixed(1)},${baseY.toFixed(1)} Z`,
      );
    }
    currentRun = [];
  };

  for (let i = 0; i < timeline.length; i += 1) {
    const bucket = timeline[i];
    if (bucket.avgMa === null || !Number.isFinite(bucket.avgMa)) {
      flushRun();
      continue;
    }
    const cx = toX(i, bucket.tS);
    const cy = toY(bucket.avgMa);
    const pt = { cx, cy, tS: bucket.tS, avgMa: bucket.avgMa };
    currentRun.push(pt);
    dots.push(pt);
  }
  flushRun();

  const visibleDots = dots.length <= 40 ? dots : singletonDots;
  const clampedThreshold = Math.min(yMax, Math.max(yMin, sleepThresholdMa));
  const thresholdY = toY(clampedThreshold);

  return {
    yMin,
    yMax,
    tStart,
    tEnd,
    thresholdY,
    segmentPaths,
    areaPaths,
    dots: visibleDots,
  };
}

/**
 * Renders Power (PPK2/serial/session/lines) and Memory (heap/stack) telemetry views
 * with compact host-themed SVGs, interactive client-side sliders, and host actions.
 *
 * @param props - Connected app handle, normalized telemetry payload, and surface flag.
 * @returns Telemetry diagnostic view.
 */
export function TelemetryView({
  app,
  payload,
  isGlobalSurface,
}: TelemetryViewProps): JSX.Element {
  const [sleepThresholdMa, setSleepThresholdMa] = useState<number>(() =>
    getInitialThreshold(payload),
  );
  const [batteryCapacityMah, setBatteryCapacityMah] = useState<number>(
    DEFAULT_BATTERY_MAH,
  );
  const [attached, setAttached] = useState(false);
  const [analyzeBusy, setAnalyzeBusy] = useState(false);
  const [analyzeStatus, setAnalyzeStatus] = useState<string | null>(null);

  useEffect(() => {
    setSleepThresholdMa(getInitialThreshold(payload));
    setBatteryCapacityMah(DEFAULT_BATTERY_MAH);
    setAttached(false);
    setAnalyzeBusy(false);
    setAnalyzeStatus(null);
  }, [payload]);

  const allowAttachContext = canUpdateModelContext(app);
  const allowSendMessage = canSendMessage(app);

  let effectiveAvgMa: number | null = null;
  if (payload.mode === "power" && payload.analysis) {
    const validVals = payload.analysis.timeline
      .map((b) => b.avgMa)
      .filter((v): v is number => v !== null && Number.isFinite(v));
    const bucketMean =
      validVals.length > 0
        ? validVals.reduce((sum, v) => sum + v / validVals.length, 0)
        : null;
    effectiveAvgMa =
      payload.analysis.averageMa > 0
        ? payload.analysis.averageMa
        : bucketMean !== null && bucketMean > 0
          ? bucketMean
          : null;
  }

  const runtimeHours =
    effectiveAvgMa !== null && effectiveAvgMa > 0
      ? batteryCapacityMah / effectiveAvgMa
      : null;

  const handleAttachSummary = async (): Promise<void> => {
    const ok = await attachModelContext(app, {
      content: [
        {
          type: "text",
          text: formatTelemetryContextSummary(
            payload,
            sleepThresholdMa,
            batteryCapacityMah,
            runtimeHours,
          ),
        },
      ],
    });
    if (ok) {
      setAttached(true);
    }
  };

  const handleAnalyzeTelemetry = async (): Promise<void> => {
    if (analyzeBusy) {
      return;
    }
    setAnalyzeBusy(true);
    setAnalyzeStatus(null);
    try {
      const result = await sendChatMessage(
        app,
        formatAnalyzeTelemetryPrompt(
          payload,
          sleepThresholdMa,
          batteryCapacityMah,
          runtimeHours,
        ),
        "current",
      );
      setAnalyzeStatus(
        result.sent
          ? "Sent telemetry analysis request to chat"
          : "Unable to send telemetry analysis request.",
      );
    } finally {
      setAnalyzeBusy(false);
    }
  };

  const actionsBar =
    allowAttachContext || allowSendMessage || analyzeStatus ? (
      <div className="agy-diag-actions-bar">
        {allowAttachContext && (
          <button
            type="button"
            className="agy-btn"
            onClick={() => void handleAttachSummary()}
          >
            {attached ? "Summary Attached" : "Attach Telemetry Summary"}
          </button>
        )}
        {allowSendMessage && (
          <button
            type="button"
            className="agy-btn"
            disabled={analyzeBusy}
            onClick={() => void handleAnalyzeTelemetry()}
          >
            {analyzeBusy ? "Sending..." : "Analyze Telemetry"}
          </button>
        )}
        {analyzeStatus && (
          <span className="agy-badge agy-badge--info">{analyzeStatus}</span>
        )}
      </div>
    ) : null;

  if (payload.mode === "power") {
    return (
      <PowerTelemetrySection
        payload={payload}
        isGlobalSurface={isGlobalSurface}
        sleepThresholdMa={sleepThresholdMa}
        batteryCapacityMah={batteryCapacityMah}
        runtimeHours={runtimeHours}
        onThresholdChange={(e: ChangeEvent<HTMLInputElement>) => {
          const val = Number(e.target.value);
          if (Number.isFinite(val)) setSleepThresholdMa(val);
        }}
        onCapacityChange={(e: ChangeEvent<HTMLInputElement>) => {
          const val = Number(e.target.value);
          if (Number.isFinite(val)) setBatteryCapacityMah(val);
        }}
        actionsBar={actionsBar}
      />
    );
  }

  return (
    <MemoryTelemetrySection
      payload={payload}
      isGlobalSurface={isGlobalSurface}
      actionsBar={actionsBar}
    />
  );
}

function PowerTelemetrySection({
  payload,
  isGlobalSurface,
  sleepThresholdMa,
  batteryCapacityMah,
  runtimeHours,
  onThresholdChange,
  onCapacityChange,
  actionsBar,
}: {
  payload: PowerTelemetryPayload;
  isGlobalSurface: boolean;
  sleepThresholdMa: number;
  batteryCapacityMah: number;
  runtimeHours: number | null;
  onThresholdChange: (e: ChangeEvent<HTMLInputElement>) => void;
  onCapacityChange: (e: ChangeEvent<HTMLInputElement>) => void;
  actionsBar: JSX.Element | null;
}): JSX.Element {
  const analysis = payload.analysis;
  const chart = analysis
    ? buildPowerChartGeometry(analysis, sleepThresholdMa)
    : null;

  const validBuckets = analysis
    ? analysis.timeline.filter(
        (b): b is { tS: number; avgMa: number } =>
          b.avgMa !== null && Number.isFinite(b.avgMa),
      )
    : [];
  const sleepBuckets = validBuckets.filter(
    (b) => b.avgMa <= sleepThresholdMa,
  );
  const activeBuckets = validBuckets.filter(
    (b) => b.avgMa > sleepThresholdMa,
  );
  const thresholdMoved =
    analysis !== null &&
    Math.abs(sleepThresholdMa - analysis.thresholdMa) > 1e-6;

  const bucketSleepFraction =
    validBuckets.length > 0
      ? sleepBuckets.length / validBuckets.length
      : null;
  const liveSleepFraction =
    thresholdMoved || analysis?.sleepFraction === null
      ? bucketSleepFraction
      : (analysis?.sleepFraction ?? bucketSleepFraction);

  const bucketSleepAvgMa =
    sleepBuckets.length > 0
      ? sleepBuckets.reduce((s, b) => s + b.avgMa / sleepBuckets.length, 0)
      : null;
  const liveSleepAvgMa =
    thresholdMoved || analysis?.sleepAvgMa === null
      ? bucketSleepAvgMa
      : (analysis?.sleepAvgMa ?? bucketSleepAvgMa);

  const bucketActiveAvgMa =
    activeBuckets.length > 0
      ? activeBuckets.reduce((s, b) => s + b.avgMa / activeBuckets.length, 0)
      : null;
  const liveActiveAvgMa =
    thresholdMoved || analysis?.activeAvgMa === null
      ? bucketActiveAvgMa
      : (analysis?.activeAvgMa ?? bucketActiveAvgMa);

  const bucketEstimatedAvgMa =
    validBuckets.length > 0
      ? validBuckets.reduce((s, b) => s + b.avgMa / validBuckets.length, 0)
      : null;

  const sliderMin = analysis
    ? Math.min(0, Math.floor(Math.min(analysis.minMa, analysis.thresholdMa)))
    : 0;
  const sliderMax = analysis
    ? Math.max(
        sliderMin + 10,
        Math.ceil(Math.max(analysis.maxMa, analysis.thresholdMa) * 1.1),
      )
    : 100;

  return (
    <div className="agy-diag-view" data-testid="telemetry-view">
      <section className="agy-card">
        <div className="agy-header">
          <div className="agy-diag-title-group">
            <h1 className="agy-title">Power Telemetry Profile</h1>
            <span className="agy-badge agy-badge--info agy-mono">
              {payload.source}
            </span>
            {payload.source === "ppk2" && (
              <span className="agy-badge agy-badge--success">
                {!payload.ppk2Mode || payload.ppk2Mode === "ampere"
                  ? "ampere (passive)"
                  : payload.ppk2Mode}
              </span>
            )}
            <span
              className={`agy-badge ${
                payload.ok
                  ? "agy-badge--success"
                  : analysis === null
                    ? "agy-badge--danger"
                    : "agy-badge--warning"
              }`}
            >
              {payload.ok ? "Complete" : "Incomplete"}
            </span>
            {payload.provenance && (
              <span className="agy-badge agy-mono">{payload.provenance}</span>
            )}
          </div>

          <div className="agy-diag-badges">
            {payload.port && (
              <span className="agy-badge agy-mono">Port: {payload.port}</span>
            )}
            {payload.dutPort && (
              <span className="agy-badge agy-mono">
                DUT: {payload.dutPort}
              </span>
            )}
            {analysis && (
              <>
                <span className="agy-badge agy-mono">
                  {analysis.sampleCount} samples
                </span>
                <span className="agy-badge agy-mono">
                  {analysis.durationS}s
                </span>
              </>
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
          {payload.rawSampleCount !== null && (
            <span className="agy-badge agy-mono">
              Raw: {payload.rawSampleCount.toLocaleString()}
            </span>
          )}
          {payload.outputOffWritten !== null && (
            <span className="agy-badge agy-mono">
              Output Off: {payload.outputOffWritten ? "written" : "pending"}
            </span>
          )}
          {payload.currentLimitMa !== null && (
            <span className="agy-badge agy-mono">
              Limit: {payload.currentLimitMa} mA
            </span>
          )}
          {payload.unparsedLines !== null && payload.unparsedLines > 0 && (
            <span className="agy-badge agy-badge--warning agy-mono">
              Unparsed: {payload.unparsedLines}
              {payload.lineCount !== null ? ` / ${payload.lineCount}` : ""} lines
            </span>
          )}
          {payload.error && (
            <span className="agy-badge agy-badge--danger agy-mono">
              {payload.error}
            </span>
          )}
        </div>

        {actionsBar}
      </section>

      <section className="agy-card" aria-label="Current Waveform">
        <div className="agy-panel-header">
          <h2 className="agy-panel-title">Current Waveform</h2>
          {analysis && (
            <span className="agy-subtitle agy-mono">
              Threshold: {formatMa(sleepThresholdMa)}
            </span>
          )}
        </div>

        {!analysis || !chart ? (
          <div
            className="agy-diag-tel-empty"
            data-testid="power-empty-state"
            role="status"
          >
            <p className="agy-empty-note">
              {!analysis
                ? "No current readings captured in this window."
                : "No timeline buckets available for waveform plotting."}
            </p>
            {payload.unparsedLines !== null && payload.lineCount !== null && (
              <p className="agy-subtitle agy-mono">
                Inspected {payload.lineCount} line(s) ({payload.unparsedLines}{" "}
                unparsed).
              </p>
            )}
          </div>
        ) : (
          <div className="agy-diag-part-map-wrap">
            <svg
              viewBox={`0 0 ${POWER_SVG_W} ${POWER_SVG_H}`}
              role="img"
              aria-label="Current Waveform Chart"
              className="agy-diag-tel-waveform-svg"
            >
              {[chart.yMax, (chart.yMin + chart.yMax) / 2, chart.yMin].map(
                (val, idx) => {
                  const y =
                    POWER_PAD_T +
                    (idx / 2) * POWER_PLOT_H;
                  return (
                    <g key={idx}>
                      <line
                        x1={POWER_PAD_L}
                        x2={POWER_SVG_W - POWER_PAD_R}
                        y1={y}
                        y2={y}
                        className="agy-diag-tel-grid-line"
                      />
                      <text
                        x={POWER_PAD_L - 6}
                        y={y + 3}
                        textAnchor="end"
                        className="agy-diag-svg-axis"
                      >
                        {val.toFixed(Math.abs(val) < 10 ? 1 : 0)}
                      </text>
                    </g>
                  );
                },
              )}

              {chart.areaPaths.map((d, idx) => (
                <path key={`a-${idx}`} d={d} className="agy-diag-tel-area" />
              ))}

              {chart.segmentPaths.map((d, idx) => (
                <path key={`l-${idx}`} d={d} className="agy-diag-tel-line" />
              ))}

              {chart.dots.map((dot, idx) => (
                <circle
                  key={`d-${idx}`}
                  cx={dot.cx}
                  cy={dot.cy}
                  r={2.5}
                  className="agy-diag-tel-dot"
                >
                  <title>{`t=${dot.tS}s · ${formatMa(dot.avgMa)}`}</title>
                </circle>
              ))}

              <line
                x1={POWER_PAD_L}
                x2={POWER_SVG_W - POWER_PAD_R}
                y1={chart.thresholdY}
                y2={chart.thresholdY}
                strokeDasharray="5 4"
                data-testid="sleep-threshold-line"
                data-threshold-ma={sleepThresholdMa}
                className="agy-diag-tel-threshold-line"
              >
                <title>{`Sleep threshold: ${formatMa(sleepThresholdMa)}`}</title>
              </line>

              <text
                x={POWER_SVG_W - POWER_PAD_R - 2}
                y={Math.max(POWER_PAD_T + 10, chart.thresholdY - 4)}
                textAnchor="end"
                className="agy-diag-tel-threshold-label"
              >
                {`Sleep <= ${formatMa(sleepThresholdMa)}`}
              </text>

              <text
                x={POWER_PAD_L}
                y={POWER_SVG_H - 6}
                textAnchor="start"
                className="agy-diag-svg-axis"
              >
                {`${chart.tStart.toFixed(1)}s`}
              </text>
              <text
                x={POWER_PAD_L + POWER_PLOT_W / 2}
                y={POWER_SVG_H - 6}
                textAnchor="middle"
                className="agy-diag-svg-axis"
              >
                mA vs Time (s)
              </text>
              <text
                x={POWER_SVG_W - POWER_PAD_R}
                y={POWER_SVG_H - 6}
                textAnchor="end"
                className="agy-diag-svg-axis"
              >
                {`${chart.tEnd.toFixed(1)}s`}
              </text>
            </svg>
          </div>
        )}
      </section>

      {analysis && (
        <>
          <section className="agy-card" aria-label="Power Statistics">
            <div className="agy-panel-header">
              <h2 className="agy-panel-title">Power Metrics</h2>
              {analysis.thresholdSource && (
                <span className="agy-badge agy-mono">
                  Threshold src: {analysis.thresholdSource}
                </span>
              )}
            </div>

            <div className="agy-diag-tel-stats">
              <div className="agy-diag-tel-stat">
                <span className="agy-field-label">Min</span>
                <span className="agy-mono agy-diag-table-strong">
                  {formatMa(analysis.minMa)}
                </span>
              </div>
              <div className="agy-diag-tel-stat">
                <span className="agy-field-label">Avg</span>
                <span className="agy-mono agy-diag-table-strong">
                  {formatMa(analysis.averageMa)}
                </span>
              </div>
              <div className="agy-diag-tel-stat">
                <span className="agy-field-label">Max</span>
                <span className="agy-mono agy-diag-table-strong">
                  {formatMa(analysis.maxMa)}
                </span>
              </div>
              <div className="agy-diag-tel-stat">
                <span className="agy-field-label">P95</span>
                <span className="agy-mono agy-diag-table-strong">
                  {formatMa(analysis.p95Ma)}
                </span>
              </div>
              <div className="agy-diag-tel-stat">
                <span className="agy-field-label">Sleep Avg</span>
                <span className="agy-mono agy-diag-table-strong">
                  {formatMa(liveSleepAvgMa)}
                </span>
              </div>
              <div className="agy-diag-tel-stat">
                <span className="agy-field-label">Active Avg</span>
                <span className="agy-mono agy-diag-table-strong">
                  {formatMa(liveActiveAvgMa)}
                </span>
              </div>
              <div className="agy-diag-tel-stat">
                <span className="agy-field-label">Voltage</span>
                <span className="agy-mono agy-diag-table-strong">
                  {formatOptionalMetric(analysis.voltageMv, 0, "mV")}
                </span>
              </div>
              <div className="agy-diag-tel-stat">
                <span className="agy-field-label">Charge</span>
                <span className="agy-mono agy-diag-table-strong">
                  {formatOptionalMetric(analysis.chargeUah, 2, "uAh")}
                </span>
              </div>
              <div className="agy-diag-tel-stat">
                <span className="agy-field-label">Energy</span>
                <span className="agy-mono agy-diag-table-strong">
                  {formatOptionalMetric(analysis.energyMwh, 3, "mWh")}
                </span>
              </div>
            </div>
          </section>

          <section
            className="agy-card"
            aria-label="Battery & Threshold Estimator"
          >
            <div className="agy-panel-header">
              <h2 className="agy-panel-title">
                Sleep Threshold &amp; Battery Runtime Estimator
              </h2>
              <span className="agy-badge">Client-Side Only</span>
            </div>

            <div className="agy-diag-tel-controls">
              <label className="agy-diag-tel-slider-row">
                <span className="agy-field-label">Sleep Threshold (mA)</span>
                <input
                  type="range"
                  aria-label="Sleep Threshold (mA)"
                  className="agy-diag-tel-range"
                  min={sliderMin}
                  max={sliderMax}
                  step="any"
                  value={sleepThresholdMa}
                  onChange={onThresholdChange}
                />
                <span className="agy-mono agy-diag-tel-slider-val">
                  {formatMa(sleepThresholdMa)}
                </span>
              </label>

              <label className="agy-diag-tel-slider-row">
                <span className="agy-field-label">Battery Capacity (mAh)</span>
                <input
                  type="range"
                  aria-label="Battery Capacity (mAh)"
                  className="agy-diag-tel-range"
                  min={100}
                  max={10000}
                  step={50}
                  value={batteryCapacityMah}
                  onChange={onCapacityChange}
                />
                <span className="agy-mono agy-diag-tel-slider-val">
                  {batteryCapacityMah} mAh
                </span>
              </label>
            </div>

            <div className="agy-diag-tel-runtime-banner">
              <div className="agy-diag-meta-row">
                <span className="agy-badge agy-badge--info agy-mono">
                  Projected Runtime: {formatRuntimeHours(runtimeHours)}
                </span>
                {liveSleepFraction !== null && (
                  <span className="agy-badge agy-mono">
                    Sleep Share: {(liveSleepFraction * 100).toFixed(1)}%
                    {validBuckets.length > 0
                      ? ` (${sleepBuckets.length}/${validBuckets.length} buckets)`
                      : ""}
                  </span>
                )}
                {validBuckets.length === 0 && (
                  <span className="agy-badge agy-mono">
                    {describeThresholdComparison(sleepThresholdMa, analysis)}
                  </span>
                )}
                {bucketEstimatedAvgMa !== null && (
                  <span className="agy-badge agy-mono">
                    Bucket Mean: {formatMa(bucketEstimatedAvgMa)}
                  </span>
                )}
              </div>
              <p className="agy-subtitle">
                Ideal sample-mean estimate at {batteryCapacityMah} mAh excluding
                converter efficiency, pulse droop, and self-discharge losses.
              </p>
            </div>
          </section>
        </>
      )}
    </div>
  );
}

function MemorySparklineCard({
  metricKey,
  stats,
  values,
}: {
  metricKey: string;
  stats: MemoryMetricStats | null;
  values: number[];
}): JSX.Element {
  const verdict = stats?.verdict ?? "insufficient_samples";
  let pathD = "";
  let areaD = "";
  const circles: Array<{ cx: number; cy: number }> = [];

  if (values.length === 1) {
    circles.push({ cx: SPARK_SVG_W / 2, cy: SPARK_SVG_H / 2 });
  } else if (values.length >= 2) {
    const minVal = Math.min(...values);
    const maxVal = Math.max(...values);
    const span = maxVal - minVal;
    const pts = values.map((v, i) => {
      const cx = SPARK_PAD_X + (i / (values.length - 1)) * SPARK_PLOT_W;
      const cy =
        span > 0
          ? SPARK_PAD_Y + ((maxVal - v) / span) * SPARK_PLOT_H
          : SPARK_SVG_H / 2;
      return { cx, cy };
    });
    pathD = pts
      .map(
        (p, i) =>
          `${i === 0 ? "M" : "L"}${p.cx.toFixed(1)},${p.cy.toFixed(1)}`,
      )
      .join(" ");
    const first = pts[0];
    const last = pts[pts.length - 1];
    const bottomY = SPARK_SVG_H - SPARK_PAD_Y;
    areaD = `${pathD} L${last.cx.toFixed(1)},${bottomY} L${first.cx.toFixed(1)},${bottomY} Z`;
    circles.push(first, last);
  }

  return (
    <div className="agy-diag-gauge-card">
      <div className="agy-diag-gauge-head">
        <span className="agy-panel-title agy-mono">{metricKey}</span>
        <div className="agy-diag-badges">
          <span className={`agy-badge ${getVerdictBadgeClass(verdict)}`}>
            {verdict}
          </span>
          {stats?.leakSuspected && (
            <span className="agy-badge agy-badge--danger">Leak suspected</span>
          )}
        </div>
      </div>

      <svg
        viewBox={`0 0 ${SPARK_SVG_W} ${SPARK_SVG_H}`}
        role="img"
        aria-label={`${metricKey} sparkline`}
        className="agy-diag-tel-spark-svg"
      >
        <line
          x1={SPARK_PAD_X}
          x2={SPARK_SVG_W - SPARK_PAD_X}
          y1={SPARK_SVG_H / 2}
          y2={SPARK_SVG_H / 2}
          strokeDasharray="3 3"
          className="agy-diag-tel-grid-line"
        />
        {areaD && <path d={areaD} className="agy-diag-tel-area" />}
        {pathD && <path d={pathD} className="agy-diag-tel-line" />}
        {circles.map((pt, idx) => (
          <circle
            key={idx}
            cx={pt.cx}
            cy={pt.cy}
            r={3}
            className="agy-diag-tel-dot"
          />
        ))}
        {values.length === 0 && (
          <text
            x={SPARK_SVG_W / 2}
            y={SPARK_SVG_H / 2 - 6}
            textAnchor="middle"
            className="agy-diag-svg-axis"
          >
            Summary metrics only
          </text>
        )}
      </svg>

      {stats ? (
        <div className="agy-diag-file-sub agy-mono">
          First: {formatByteCount(stats.first)} · Last:{" "}
          {formatByteCount(stats.last)} · Min: {formatByteCount(stats.min)} ·
          Max: {formatByteCount(stats.max)}
          {stats.bytesPerSecond !== null
            ? ` · ${stats.bytesPerSecond.toFixed(1)} B/s`
            : ""}
        </div>
      ) : (
        <div className="agy-diag-file-sub agy-mono">
          {values.length} sample(s) · Last:{" "}
          {values.length > 0
            ? formatByteCount(values[values.length - 1])
            : "—"}
        </div>
      )}
    </div>
  );
}

function MemoryTelemetrySection({
  payload,
  isGlobalSurface,
  actionsBar,
}: {
  payload: MemoryTelemetryPayload;
  isGlobalSurface: boolean;
  actionsBar: JSX.Element | null;
}): JSX.Element {
  const orderedMetricKeys: string[] = [];
  const pushKey = (key: string): void => {
    if (!orderedMetricKeys.includes(key)) orderedMetricKeys.push(key);
  };

  for (const preferred of ["free_heap", "largest_free_block"]) {
    if (
      preferred in payload.metrics ||
      payload.samples.some((s) => s.metric === preferred && s.unit === "bytes")
    ) {
      pushKey(preferred);
    }
  }
  for (const key of Object.keys(payload.metrics)) {
    if (orderedMetricKeys.length >= 4) break;
    pushKey(key);
  }
  for (const sample of payload.samples) {
    if (orderedMetricKeys.length >= 4) break;
    if (!sample.task && sample.unit === "bytes") {
      pushKey(sample.metric);
    }
  }

  const maxStackBytes = Math.max(
    1,
    ...payload.stacks.map((s) => s.stackFreeBytes ?? s.lastBytes ?? 0),
  );
  const fragRatioPct =
    payload.fragmentation?.available && payload.fragmentation.ratio !== null
      ? Math.max(0, Math.min(100, payload.fragmentation.ratio * 100))
      : null;

  return (
    <div className="agy-diag-view" data-testid="telemetry-view">
      <section className="agy-card">
        <div className="agy-header">
          <div className="agy-diag-title-group">
            <h1 className="agy-title">Heap &amp; Stack Memory Telemetry</h1>
            <span className="agy-badge agy-badge--info agy-mono">
              {payload.source}
            </span>
            <span
              className={`agy-badge ${
                payload.recognized ? "agy-badge--success" : "agy-badge--warning"
              }`}
            >
              {payload.recognized ? "Recognized" : "Unrecognized"}
            </span>
            {payload.unknownUnitSamples > 0 && (
              <span className="agy-badge agy-badge--warning">
                {payload.unknownUnitSamples} unknown-unit sample(s)
              </span>
            )}
          </div>

          <div className="agy-diag-badges">
            <span className="agy-badge agy-mono">
              {payload.sampleCount} samples
            </span>
            <span className="agy-badge agy-mono">
              {payload.lineCount} lines
            </span>
            {payload.port && (
              <span className="agy-badge agy-mono">Port: {payload.port}</span>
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

        {(payload.formats.length > 0 ||
          payload.samplesTruncated ||
          payload.durationSeconds !== null ||
          payload.collectionComplete !== null) && (
          <div className="agy-diag-meta-row agy-diag-part-meta">
            {payload.formats.map((fmt) => (
              <span key={fmt} className="agy-badge agy-mono">
                {fmt}
              </span>
            ))}
            {payload.samplesTruncated && (
              <span className="agy-badge agy-badge--warning">
                Samples truncated (last 200)
              </span>
            )}
            {payload.durationSeconds !== null && (
              <span className="agy-badge agy-mono">
                {payload.durationSeconds.toFixed(1)}s
              </span>
            )}
            {payload.collectionComplete === false && (
              <span className="agy-badge agy-badge--warning">
                Collection incomplete
              </span>
            )}
          </div>
        )}

        {actionsBar}
      </section>

      <section className="agy-card" aria-label="Heap Telemetry Sparklines">
        <div className="agy-panel-header">
          <h2 className="agy-panel-title">Heap Metrics</h2>
        </div>

        {orderedMetricKeys.length === 0 ? (
          <p className="agy-empty-note">
            No recognized byte-valued heap metrics recorded.
          </p>
        ) : (
          <div className="agy-diag-tel-spark-grid">
            {orderedMetricKeys.map((key) => {
              const vals = payload.samples
                .filter((s) => s.metric === key && s.unit === "bytes")
                .map((s) => s.value);
              return (
                <MemorySparklineCard
                  key={key}
                  metricKey={key}
                  stats={payload.metrics[key] ?? null}
                  values={vals}
                />
              );
            })}
          </div>
        )}
      </section>

      {payload.fragmentation && (
        <section className="agy-card" aria-label="Heap Fragmentation">
          <div className="agy-panel-header">
            <h2 className="agy-panel-title">Heap Fragmentation</h2>
            {payload.fragmentation.available ? (
              <span
                className={`agy-badge ${
                  payload.fragmentation.fragmented
                    ? "agy-badge--warning"
                    : "agy-badge--success"
                }`}
              >
                {payload.fragmentation.fragmented ? "Fragmented" : "Healthy"} (
                {fragRatioPct?.toFixed(1)}%)
              </span>
            ) : (
              <span className="agy-badge agy-badge--warning">Unavailable</span>
            )}
          </div>

          {payload.fragmentation.available && fragRatioPct !== null ? (
            <div className="agy-diag-summary-block">
              <div
                className="agy-diag-gauge-track"
                role="progressbar"
                aria-label="Largest free block ratio"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Number(fragRatioPct.toFixed(1))}
              >
                <div
                  className={`agy-diag-gauge-fill ${
                    payload.fragmentation.fragmented
                      ? "agy-diag-gauge-fill--warning"
                      : "agy-diag-gauge-fill--ok"
                  }`}
                  style={{ width: `${fragRatioPct}%` }}
                />
              </div>
              <div className="agy-diag-meta-row agy-mono">
                <span className="agy-subtitle">
                  Free Heap:{" "}
                  {formatByteCount(payload.fragmentation.freeHeap ?? 0)}
                </span>
                <span className="agy-subtitle">
                  Largest Block:{" "}
                  {formatByteCount(
                    payload.fragmentation.largestFreeBlock ?? 0,
                  )}
                </span>
              </div>
            </div>
          ) : (
            <p className="agy-empty-note">
              Fragmentation unavailable:{" "}
              {payload.fragmentation.reason ?? "inconsistent_or_zero_free_heap"}
            </p>
          )}
        </section>
      )}

      <section className="agy-card" aria-label="Task Stack High-Water Marks">
        <div className="agy-panel-header">
          <h2 className="agy-panel-title">
            Task Stack High-Water Marks ({payload.stacks.length})
          </h2>
        </div>

        {payload.stacks.length === 0 ? (
          <p className="agy-empty-note">
            No per-task stack high-water marks recorded.
          </p>
        ) : (
          <div className="agy-diag-section-bars">
            {payload.stacks.map((stack) => {
              const hasUnknownUnit =
                stack.unknownUnitSamples > 0 || stack.knownByteSamples === 0;
              const knownBytes = stack.stackFreeBytes ?? stack.lastBytes;
              const barPct =
                knownBytes !== null
                  ? Math.max(4, Math.round((knownBytes / maxStackBytes) * 100))
                  : 100;
              const barClass =
                knownBytes === null
                  ? "agy-diag-tel-bar-unknown"
                  : stack.warning
                    ? "agy-diag-gauge-fill--danger"
                    : "agy-diag-bar-fill--ram";

              return (
                <div key={stack.task} className="agy-diag-bar-row">
                  <div className="agy-diag-bar-meta">
                    <span className="agy-mono agy-diag-bar-name">
                      {stack.task}
                    </span>
                    <span className="agy-badge agy-mono">
                      {stack.samples} samp
                    </span>
                    {stack.warning && (
                      <span className="agy-badge agy-badge--danger">
                        Low Stack Warning
                      </span>
                    )}
                    {hasUnknownUnit && (
                      <span className="agy-badge agy-badge--warning">
                        Unknown unit (bytes vs words)
                      </span>
                    )}
                    <span className="agy-mono agy-diag-bar-size">
                      {stack.stackFreeBytes !== null
                        ? `Min ${formatByteCount(stack.stackFreeBytes)}`
                        : "Unit unverified"}
                    </span>
                  </div>
                  <div className="agy-diag-bar-track">
                    <div
                      className={`agy-diag-bar-fill ${barClass}`}
                      style={{ width: `${barPct}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
