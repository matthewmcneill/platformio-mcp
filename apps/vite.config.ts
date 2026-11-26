import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { viteSingleFile } from "vite-plugin-singlefile";
import { defineConfig } from "vitest/config";

const APP_ENTRIES = {
  cockpit: fileURLToPath(new URL("./cockpit.html", import.meta.url)),
  diagnostics: fileURLToPath(new URL("./diagnostics.html", import.meta.url)),
  serial: fileURLToPath(new URL("./serial.html", import.meta.url)),
};

const selectedEntry = process.env.PIO_AGY_ENTRY as
  | keyof typeof APP_ENTRIES
  | undefined;
const rollupInput =
  selectedEntry && APP_ENTRIES[selectedEntry]
    ? APP_ENTRIES[selectedEntry]
    : APP_ENTRIES;

export default defineConfig({
  plugins: [react(), viteSingleFile()],
  build: {
    outDir: "dist",
    cssCodeSplit: false,
    assetsInlineLimit: 100_000_000,
    rollupOptions: {
      input: rollupInput,
    },
  },
  test: {
    environment: "jsdom",
  },
});
