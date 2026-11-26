/**
 * PIO Workbench Cockpit Entry Bootstrap
 * Minimal React 18 mount stub connecting to the Antigravity MCP Apps host via
 * `useAgyHostContext`; full interactive Cockpit UI is implemented in WO-02.2.
 *
 * Provides:
 * - CockpitBootstrap: Minimal host-connected Cockpit shell component.
 */

import { StrictMode, type JSX } from "react";
import { createRoot } from "react-dom/client";
import { SafeAnsiLog } from "../shared/safe-ansi";
import { useAgyHostContext } from "../shared/theme";
import "../shared/styles.css";

/**
 * Minimal connected Cockpit shell verifying bridge and theme integration.
 *
 * @returns Cockpit bootstrap container.
 */
export function CockpitBootstrap(): JSX.Element {
  const { isConnected, error, isGlobalSurface, toolResult } = useAgyHostContext(
    {
      appInfo: { name: "pio-workbench-cockpit", version: "0.1.0" },
      capabilities: {},
    },
  );

  return (
    <main className="agy-shell" data-surface={isGlobalSurface ? "global" : "pane"}>
      <section className="agy-card">
        <div className="agy-header">
          <h1 className="agy-title">PIO Workbench Cockpit</h1>
          <span className={`agy-badge ${isConnected ? "agy-badge--success" : "agy-badge--info"}`}>
            {error ? "Connection Error" : isConnected ? "Connected" : "Connecting"}
          </span>
        </div>
        <p className="agy-subtitle">
          {error
            ? error.message
            : toolResult
              ? "Tool snapshot received."
              : "Awaiting workbench snapshot..."}
        </p>
        <SafeAnsiLog text="" emptyLabel="Cockpit runtime initialized." />
      </section>
    </main>
  );
}

const rootElement = document.getElementById("root");
if (rootElement) {
  createRoot(rootElement).render(
    <StrictMode>
      <CockpitBootstrap />
    </StrictMode>,
  );
}
