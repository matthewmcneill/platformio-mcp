/**
 * PIO Workbench Cockpit Entry Bootstrap
 * Mounts the responsive {@link CockpitApp} React 18 tree inside `#root` and loads
 * the shared Antigravity CSS host-variable stylesheet.
 *
 * Provides:
 * - React root mount for `apps/cockpit.html`.
 */

import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "../shared/styles.css";
import { CockpitApp } from "./CockpitApp";

const rootElement = document.getElementById("root");
if (rootElement) {
  createRoot(rootElement).render(
    <StrictMode>
      <CockpitApp />
    </StrictMode>,
  );
}
