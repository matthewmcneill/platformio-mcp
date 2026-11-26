/**
 * PIO Firmware Diagnostics Entry Bootstrap
 * Mounts the unified {@link DiagnosticsApp} React 18 tree inside `#root` and loads
 * the shared Antigravity CSS host-variable stylesheet.
 *
 * Provides:
 * - React root mount for `apps/diagnostics.html`.
 */

import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "../shared/styles.css";
import { DiagnosticsApp } from "./DiagnosticsApp";

const rootElement = document.getElementById("root");
if (rootElement) {
  createRoot(rootElement).render(
    <StrictMode>
      <DiagnosticsApp />
    </StrictMode>,
  );
}
