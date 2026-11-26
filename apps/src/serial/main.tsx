/**
 * PIO Serial Monitor Workbench Entry Bootstrap
 * Mounts the interactive {@link SerialApp} React 18 tree inside `#root` and loads
 * the shared Antigravity CSS host-variable stylesheet.
 *
 * Provides:
 * - React root mount for `apps/serial.html`.
 */

import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "../shared/styles.css";
import { SerialApp } from "./SerialApp";

const rootElement = document.getElementById("root");
if (rootElement) {
  createRoot(rootElement).render(
    <StrictMode>
      <SerialApp />
    </StrictMode>,
  );
}
