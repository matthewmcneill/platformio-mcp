/**
 * Antigravity MCP Apps UI Resource Registry
 * Resolves single-file HTML bundles for Antigravity MCP App surfaces with live
 * development directory overrides (`PIO_AGY_APP_HTML_DIR`), strict default-src 'none'
 * CSP metadata, and self-contained CSP-clean placeholder HTML prior to bundle builds.
 *
 * Provides:
 * - UI_URIS: Versioned ui:// resource URIs for cockpit, serial, and diagnostics views.
 * - APP_BUNDLE_MAX_BYTES: Raw byte size ceilings for built UI bundles.
 * - APP_BUNDLE_MAX_GZIP_BYTES: Gzipped byte size ceilings for built UI bundles.
 * - AgyBundleName: Union type of consolidated bundle names.
 * - AppHtmlLoadResult: Result descriptor returned by loadAppHtml.
 * - loadAppHtml: Loads bundle HTML from disk or generates a CSP-clean placeholder.
 * - registerAgyResources: Registers all Antigravity UI resources on McpServer.
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  RESOURCE_MIME_TYPE,
  registerAppResource,
} from "@modelcontextprotocol/ext-apps/server";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

/**
 * Versioned MCP Apps resource URIs exposed by the Antigravity server.
 */
export const UI_URIS = {
  cockpit: "ui://pio-agy/cockpit/v1.html",
  serial: "ui://pio-agy/serial/v1.html",
  diagnostics: "ui://pio-agy/diagnostics/v1.html",
} as const;

/**
 * Raw byte size ceilings enforced for built Antigravity UI bundles.
 */
export const APP_BUNDLE_MAX_BYTES = {
  cockpit: 1_200_000,
  serial: 950_000,
  diagnostics: 950_000,
} as const;

/**
 * Gzipped byte size ceilings enforced for built Antigravity UI bundles.
 */
export const APP_BUNDLE_MAX_GZIP_BYTES = {
  cockpit: 220 * 1024,
  serial: 200 * 1024,
  diagnostics: 200 * 1024,
} as const;

/**
 * Consolidated UI bundle identifiers mapped by UI_URIS.
 */
export type AgyBundleName = keyof typeof UI_URIS;

/**
 * Result returned when resolving HTML contents for an Antigravity UI bundle.
 */
export interface AppHtmlLoadResult {
  html: string; // Self-contained HTML5 document ready for MCP Apps rendering
  fromBundle: boolean; // True when loaded from a built bundle file on disk
  sourcePath?: string; // Resolved disk path when loaded from a bundle file
}

interface BundleSpec {
  name: string; // MCP resource display name
  title: string; // Human-readable title shown in host UI
  description: string; // Concise description advertised in resources/list
}

const BUNDLE_SPECS: Record<AgyBundleName, BundleSpec> = {
  cockpit: {
    name: "pio-agy-cockpit",
    title: "PIO Workbench Cockpit",
    description:
      "Interactive PlatformIO task stream, workspace switcher, build/upload logs, and device rack.",
  },
  serial: {
    name: "pio-agy-serial",
    title: "PIO Serial Monitor Workbench",
    description:
      "Live filtered serial monitor stream, line attachment, and TX console for connected hardware.",
  },
  diagnostics: {
    name: "pio-agy-diagnostics",
    title: "PIO Firmware Diagnostics",
    description:
      "Inline firmware diagnostic surface for crash backtraces, ELF size, partition maps, pin audits, and telemetry.",
  },
};

const STRICT_RESOURCE_META = {
  ui: {
    csp: {},
    prefersBorder: false,
  },
} as const;

function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function buildPlaceholderHtml(bundleName: AgyBundleName): string {
  const spec = BUNDLE_SPECS[bundleName];
  const title = escapeHtml(spec.title);
  const description = escapeHtml(spec.description);
  const bundleLabel = escapeHtml(bundleName);

  return [
    "<!doctype html>",
    '<html lang="en">',
    "<head>",
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width,initial-scale=1">',
    `<title>${title}</title>`,
    "<style>",
    ":root{color-scheme:dark light;font-family:var(--font-sans,system-ui,-apple-system,sans-serif);}",
    "body{margin:0;padding:16px;background:var(--color-background-primary,#11161c);color:var(--color-text-primary,#e6edf3);}",
    ".card{border:1px solid var(--color-border-primary,#2b3440);border-radius:var(--border-radius-md,8px);padding:14px 16px;background:var(--color-background-secondary,#161d26);}",
    "h1{margin:0 0 6px;font-size:15px;font-weight:600;}",
    "p{margin:0 0 8px;font-size:13px;line-height:1.45;color:var(--color-text-secondary,#9fb0c3);}",
    ".badge{display:inline-block;padding:2px 8px;border-radius:999px;font-size:11px;background:var(--color-background-tertiary,#1f2937);color:var(--color-text-tertiary,#8b9bb0);}",
    "</style>",
    "</head>",
    "<body>",
    `<main class="card" data-bundle="${bundleLabel}">`,
    `<h1>${title}</h1>`,
    `<p>${description}</p>`,
    `<span class="badge">Bundle pending (${bundleLabel}.html)</span>`,
    "</main>",
    "</body>",
    "</html>",
  ].join("");
}

/**
 * Loads the prebuilt single-file HTML bundle for a given Antigravity UI surface.
 * Checks `PIO_AGY_APP_HTML_DIR` first for live dev overrides, then `apps/dist/`,
 * falling back to a self-contained CSP-clean placeholder HTML5 document when absent.
 *
 * @param bundleName - Target bundle identifier (`cockpit`, `serial`, or `diagnostics`).
 * @returns Loaded HTML document and bundle provenance flag.
 */
export function loadAppHtml(bundleName: AgyBundleName): AppHtmlLoadResult {
  const moduleDir = path.dirname(fileURLToPath(import.meta.url));
  const envDir = process.env.PIO_AGY_APP_HTML_DIR?.trim();
  const candidateDirs = [
    ...(envDir ? [path.resolve(envDir)] : []),
    path.resolve(moduleDir, "..", "..", "apps", "dist"),
  ];

  for (const dir of candidateDirs) {
    const candidatePath = path.join(dir, `${bundleName}.html`);
    try {
      const stat = fs.statSync(candidatePath);
      if (!stat.isFile()) continue;
      const html = fs.readFileSync(candidatePath, "utf8");
      if (html.trim().length > 0) {
        return {
          html,
          fromBundle: true,
          sourcePath: candidatePath,
        };
      }
    } catch {
      // Missing or unreadable candidate falls through to the next source/placeholder.
    }
  }

  return {
    html: buildPlaceholderHtml(bundleName),
    fromBundle: false,
  };
}

/**
 * Registers all consolidated Antigravity UI resources (`cockpit`, `serial`, `diagnostics`)
 * with strict CSP metadata (`default-src 'none'`) and MCP Apps MIME type.
 *
 * @param server - High-level McpServer instance receiving resource registrations.
 */
export function registerAgyResources(server: McpServer): void {
  const bundles: AgyBundleName[] = ["cockpit", "serial", "diagnostics"];

  for (const bundleName of bundles) {
    const uri = UI_URIS[bundleName];
    const spec = BUNDLE_SPECS[bundleName];

    registerAppResource(
      server,
      spec.name,
      uri,
      {
        title: spec.title,
        description: spec.description,
        mimeType: RESOURCE_MIME_TYPE,
        _meta: {
          ui: {
            csp: { ...STRICT_RESOURCE_META.ui.csp },
            prefersBorder: STRICT_RESOURCE_META.ui.prefersBorder,
          },
        },
      },
      async () => {
        const { html } = loadAppHtml(bundleName);
        return {
          contents: [
            {
              uri,
              mimeType: RESOURCE_MIME_TYPE,
              text: html,
              _meta: {
                ui: {
                  csp: { ...STRICT_RESOURCE_META.ui.csp },
                  prefersBorder: STRICT_RESOURCE_META.ui.prefersBorder,
                },
              },
            },
          ],
        };
      },
    );
  }
}
