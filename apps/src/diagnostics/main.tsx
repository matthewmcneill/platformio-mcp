/**
 * PIO Firmware Diagnostics Entry Bootstrap
 * Minimal React 18 mount stub connecting to the Antigravity MCP Apps host via
 * `useAgyHostContext`; full `backtrace` + `size` views are implemented in WO-02.3.
 *
 * Provides:
 * - DiagnosticsBootstrap: Minimal host-connected Diagnostics shell component.
 */

import { StrictMode, type JSX } from "react";
import { createRoot } from "react-dom/client";
import { SafeAnsiLog } from "../shared/safe-ansi";
import { useAgyHostContext } from "../shared/theme";
import "../shared/styles.css";

/**
 * Minimal connected Diagnostics shell verifying bridge and theme integration.
 *
 * @returns Diagnostics bootstrap container.
 */
export function DiagnosticsBootstrap(): JSX.Element {
  const { isConnected, error, isGlobalSurface, toolResult } = useAgyHostContext(
    {
      appInfo: { name: "pio-firmware-diagnostics", version: "0.1.0" },
      capabilities: {},
    },
  );

  const widget =
    toolResult?.structuredContent &&
    typeof toolResult.structuredContent === "object" &&
    "widget" in toolResult.structuredContent
      ? String(toolResult.structuredContent.widget)
      : "pending";

  return (
    <main className="agy-shell" data-surface={isGlobalSurface ? "global" : "pane"}>
      <section className="agy-card">
        <div className="agy-header">
          <h1 className="agy-title">PIO Firmware Diagnostics</h1>
          <span className={`agy-badge ${isConnected ? "agy-badge--success" : "agy-badge--info"}`}>
            {error ? "Connection Error" : isConnected ? widget : "Connecting"}
          </span>
        </div>
        <p className="agy-subtitle">
          {error
            ? error.message
            : "Diagnostic renderer ready for backtrace and size payloads."}
        </p>
        <SafeAnsiLog text="" emptyLabel="Diagnostics runtime initialized." />
      </section>
    </main>
  );
}

const rootElement = document.getElementById("root");
if (rootElement) {
  createRoot(rootElement).render(
    <StrictMode>
      <DiagnosticsBootstrap />
    </StrictMode>,
  );
}
