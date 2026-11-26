/**
 * Unified Inline PIO Firmware Diagnostics Shell
 * Connects to the Antigravity MCP Apps host via `useAgyHostContext`, manages a
 * shared bounded `RpcQueue`, handles loading/cancellation/error lifecycles, and
 * routes `toolResult.structuredContent.widget` across `backtrace`, `size`,
 * `partition`, `pin-audit`, `telemetry`, `pipeline`, and `devices`.
 *
 * Provides:
 * - DiagnosticsApp: Connected React 18 multi-view Diagnostics shell component.
 */

import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { useMemo, type JSX } from "react";
import { RpcQueue } from "../shared/bridge";
import { useAgyHostContext } from "../shared/theme";
import { BacktraceView } from "./BacktraceView";
import { DevicesView } from "./DevicesView";
import { PartitionView } from "./PartitionView";
import { PinAuditView } from "./PinAuditView";
import { PipelineView } from "./PipelineView";
import { SizeView } from "./SizeView";
import { TelemetryView } from "./TelemetryView";
import {
  extractDiagnosticsErrorMessage,
  parseBacktraceWidget,
  parseDevicesWidgetPayload,
  parsePartitionWidgetPayload,
  parsePinAuditWidgetPayload,
  parsePipelineWidgetPayload,
  parseSizeReportPayload,
  parseTelemetryWidgetPayload,
  type DiagnosticsAppProps,
} from "./types";

const APP_INFO = { name: "PIO Diagnostics", version: "1.0.0" } as const;

function readWidgetName(structuredContent: unknown): string {
  if (
    structuredContent &&
    typeof structuredContent === "object" &&
    !Array.isArray(structuredContent) &&
    "widget" in structuredContent &&
    typeof (structuredContent as { widget?: unknown }).widget === "string"
  ) {
    const trimmed = ((structuredContent as { widget: string }).widget).trim();
    if (trimmed.length > 0) {
      return trimmed;
    }
  }
  return "unknown";
}

function formatInputEnvironment(
  args: Record<string, unknown> | undefined,
): string | null {
  if (!args) {
    return null;
  }
  return typeof args.environment === "string" && args.environment.trim().length > 0
    ? args.environment.trim()
    : null;
}

/**
 * Root multi-view diagnostics shell routing inline `pio_decode_backtrace`,
 * `pio_size_report`, and future diagnostic widgets.
 *
 * @param props - Optional custom transport, autoResize toggle, and search debounce.
 * @returns Connected Diagnostics shell UI.
 */
export function DiagnosticsApp({
  transport,
  autoResize = true,
  searchDebounceMs,
}: DiagnosticsAppProps): JSX.Element {
  const {
    app,
    isConnected,
    error,
    toolInput,
    toolResult,
    toolCancelledReason,
    isGlobalSurface,
  } = useAgyHostContext({
    appInfo: APP_INFO,
    capabilities: {},
    autoResize,
    transport,
  });

  const rpcQueue = useMemo(() => new RpcQueue(), []);

  if (error) {
    return (
      <main
        className="agy-shell"
        data-surface={isGlobalSurface ? "global" : "pane"}
      >
        <section className="agy-card" role="alert">
          <div className="agy-header">
            <h1 className="agy-title">PIO Firmware Diagnostics</h1>
            <span className="agy-badge agy-badge--danger">
              Connection Error
            </span>
          </div>
          <p className="agy-error-note">{error.message}</p>
        </section>
      </main>
    );
  }

  if (toolCancelledReason) {
    return (
      <main
        className="agy-shell"
        data-surface={isGlobalSurface ? "global" : "pane"}
      >
        <section className="agy-card" role="status">
          <div className="agy-header">
            <h1 className="agy-title">PIO Firmware Diagnostics</h1>
            <span className="agy-badge agy-badge--warning">Cancelled</span>
          </div>
          <p className="agy-subtitle">
            Diagnostic execution cancelled: {toolCancelledReason}
          </p>
        </section>
      </main>
    );
  }

  if (toolResult?.isError) {
    const errorMessage = extractDiagnosticsErrorMessage(
      toolResult as CallToolResult,
      "Diagnostic tool execution failed.",
    );
    return (
      <main
        className="agy-shell"
        data-surface={isGlobalSurface ? "global" : "pane"}
      >
        <section className="agy-card" role="alert">
          <div className="agy-header">
            <h1 className="agy-title">PIO Firmware Diagnostics</h1>
            <span className="agy-badge agy-badge--danger">Error</span>
          </div>
          <p className="agy-error-note">{errorMessage}</p>
        </section>
      </main>
    );
  }

  if (!toolResult) {
    const env = formatInputEnvironment(
      toolInput?.arguments as Record<string, unknown> | undefined,
    );
    return (
      <main
        className="agy-shell"
        data-surface={isGlobalSurface ? "global" : "pane"}
      >
        <section className="agy-card" aria-busy="true">
          <div className="agy-header">
            <h1 className="agy-title">PIO Firmware Diagnostics</h1>
            <span className="agy-badge agy-badge--info">
              {isConnected ? (toolInput ? "Analyzing" : "Waiting") : "Connecting"}
            </span>
          </div>
          <p className="agy-subtitle">
            {toolInput
              ? `Running firmware diagnostics${env ? ` for ${env}` : ""}...`
              : isConnected
                ? "Awaiting diagnostic tool result..."
                : "Connecting to Antigravity host..."}
          </p>
        </section>
      </main>
    );
  }

  const widget = readWidgetName(toolResult.structuredContent);

  if (widget === "backtrace") {
    const parsed = parseBacktraceWidget(toolResult.structuredContent);
    return (
      <main
        className="agy-shell"
        data-surface={isGlobalSurface ? "global" : "pane"}
      >
        <BacktraceView
          app={app}
          payload={parsed}
          isGlobalSurface={isGlobalSurface}
        />
      </main>
    );
  }

  if (widget === "size") {
    const parsed = parseSizeReportPayload(toolResult.structuredContent);
    return (
      <main
        className="agy-shell"
        data-surface={isGlobalSurface ? "global" : "pane"}
      >
        <SizeView
          app={app}
          queue={rpcQueue}
          payload={parsed}
          isGlobalSurface={isGlobalSurface}
          searchDebounceMs={searchDebounceMs}
        />
      </main>
    );
  }

  if (widget === "partition") {
    const parsed = parsePartitionWidgetPayload(toolResult.structuredContent);
    return (
      <main
        className="agy-shell"
        data-surface={isGlobalSurface ? "global" : "pane"}
      >
        <PartitionView
          app={app}
          payload={parsed}
          isGlobalSurface={isGlobalSurface}
        />
      </main>
    );
  }

  if (widget === "pin-audit") {
    const parsed = parsePinAuditWidgetPayload(toolResult.structuredContent);
    return (
      <main
        className="agy-shell"
        data-surface={isGlobalSurface ? "global" : "pane"}
      >
        <PinAuditView
          app={app}
          payload={parsed}
          isGlobalSurface={isGlobalSurface}
        />
      </main>
    );
  }

  if (widget === "telemetry") {
    const parsed = parseTelemetryWidgetPayload(toolResult.structuredContent);
    return (
      <main
        className="agy-shell"
        data-surface={isGlobalSurface ? "global" : "pane"}
      >
        <TelemetryView
          app={app}
          payload={parsed}
          isGlobalSurface={isGlobalSurface}
        />
      </main>
    );
  }

  if (widget === "pipeline") {
    const parsed = parsePipelineWidgetPayload(toolResult.structuredContent);
    return (
      <main
        className="agy-shell"
        data-surface={isGlobalSurface ? "global" : "pane"}
      >
        <PipelineView
          app={app}
          payload={parsed}
          isGlobalSurface={isGlobalSurface}
        />
      </main>
    );
  }

  if (widget === "devices") {
    const parsed = parseDevicesWidgetPayload(toolResult.structuredContent);
    return (
      <main
        className="agy-shell"
        data-surface={isGlobalSurface ? "global" : "pane"}
      >
        <DevicesView
          app={app}
          payload={parsed}
          isGlobalSurface={isGlobalSurface}
        />
      </main>
    );
  }

  return (
    <main
      className="agy-shell"
      data-surface={isGlobalSurface ? "global" : "pane"}
    >
      <section className="agy-card" data-testid="unknown-widget-placeholder">
        <div className="agy-header">
          <h1 className="agy-title">PIO Firmware Diagnostics</h1>
          <span className="agy-badge agy-badge--info">{widget}</span>
        </div>
        <p className="agy-subtitle">
          Diagnostic view &apos;{widget}&apos; is not yet enabled in this bundle.
        </p>
      </section>
    </main>
  );
}
