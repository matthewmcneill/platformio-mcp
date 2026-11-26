/**
 * Strictly Node-only CI bundle gate and resource ceiling verification tests for Antigravity MCP Apps.
 *
 * Provides:
 * - Validates APP_BUNDLE_MAX_BYTES and APP_BUNDLE_MAX_GZIP_BYTES budgets across all 3 apps.
 * - Verifies loadAppHtml placeholder fallback (isolated via fs.statSync spy) and disk resolution.
 * - Enforces zero external network script/link tags, valid HTML5 single-file output, zero "Bundle pending"
 *   placeholders, strict MIME `text/html;profile=mcp-app`, and CSP `{}`.
 */

import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { afterEach, describe, expect, it, vi } from "vitest";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { RESOURCE_MIME_TYPE } from "@modelcontextprotocol/ext-apps/server";
import {
  UI_URIS,
  APP_BUNDLE_MAX_BYTES,
  APP_BUNDLE_MAX_GZIP_BYTES,
  loadAppHtml,
  registerAgyResources,
} from "../../src/agy/resources.js";

const SERIAL_BUILD_MAX_GZIP_BYTES = 190 * 1024;
const DIAGNOSTICS_WIDGET_DISCRIMINATORS = [
  "backtrace",
  "size",
  "partition",
  "pin-audit",
  "telemetry",
  "pipeline",
  "devices",
] as const;

function collectAppSourceFiles(dir: string): string[] {
  const files: string[] = [];
  if (!fs.existsSync(dir)) return files;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "__tests__") continue;
      files.push(...collectAppSourceFiles(fullPath));
    } else if (/\.(?:ts|tsx|css|html)$/.test(entry.name)) {
      files.push(fullPath);
    }
  }
  return files;
}

const APP_SOURCE_FILES = [
  ...collectAppSourceFiles(path.resolve("apps/src")),
  path.resolve("apps/cockpit.html"),
  path.resolve("apps/diagnostics.html"),
  path.resolve("apps/serial.html"),
];

describe("UI Resource Bundles & CI Bundle Gate", () => {
  const requireBundles = process.env.PIO_AGY_REQUIRE_BUNDLES === "1";
  const cockpitPath = path.resolve("apps/dist/cockpit.html");
  const diagnosticsPath = path.resolve("apps/dist/diagnostics.html");
  const serialPath = path.resolve("apps/dist/serial.html");
  const hasCockpit = fs.existsSync(cockpitPath);
  const hasDiagnostics = fs.existsSync(diagnosticsPath);
  const hasSerial = fs.existsSync(serialPath);

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it("exports budget constants correctly", () => {
    expect(APP_BUNDLE_MAX_BYTES.cockpit).toBe(1_200_000);
    expect(APP_BUNDLE_MAX_BYTES.diagnostics).toBe(950_000);
    expect(APP_BUNDLE_MAX_BYTES.serial).toBe(950_000);

    expect(APP_BUNDLE_MAX_GZIP_BYTES.cockpit).toBe(220 * 1024);
    expect(APP_BUNDLE_MAX_GZIP_BYTES.diagnostics).toBe(200 * 1024);
    expect(APP_BUNDLE_MAX_GZIP_BYTES.serial).toBe(200 * 1024);
  });

  it("falls back to CSP-clean placeholder HTML for serial when absent", () => {
    vi.stubEnv("PIO_AGY_APP_HTML_DIR", "");
    const originalStatSync = fs.statSync.bind(fs);
    const statSpy = vi.spyOn(fs, "statSync").mockImplementation(((
      targetPath: fs.PathLike,
      options?: fs.StatSyncOptions,
    ) => {
      if (path.resolve(String(targetPath)) === serialPath) {
        const err = new Error(
          `ENOENT: no such file or directory, stat '${String(targetPath)}'`,
        ) as NodeJS.ErrnoException;
        err.code = "ENOENT";
        throw err;
      }
      return originalStatSync(targetPath, options as never);
    }) as typeof fs.statSync);

    try {
      const res = loadAppHtml("serial");
      expect(res.fromBundle).toBe(false);
      expect(res.html).toContain("<!doctype html>");
      expect(res.html).toContain("</html>");
      expect(res.html).toContain("Bundle pending (serial.html)");
      expect(res.html).not.toContain("http://");
      expect(res.html).not.toContain("https://");
    } finally {
      statSpy.mockRestore();
    }
  });

  it("enforces zero dangerouslySetInnerHTML, eval, new Function, and network URLs across all app sources", () => {
    expect(APP_SOURCE_FILES.length).toBeGreaterThanOrEqual(15);
    for (const sourceFile of APP_SOURCE_FILES) {
      const sourceText = fs.readFileSync(sourceFile, "utf8");
      expect(
        sourceText,
        `dangerouslySetInnerHTML forbidden in ${sourceFile}`,
      ).not.toMatch(/\bdangerouslySetInnerHTML\b/);
      expect(
        sourceText,
        `eval / new Function forbidden in ${sourceFile}`,
      ).not.toMatch(/\b(?:eval\s*\(|new\s+Function\s*\()/);
      expect(
        sourceText,
        `External http(s) URL forbidden in ${sourceFile}`,
      ).not.toMatch(/https?:\/\//i);
    }
  });

  it.skipIf(
    !requireBundles && (!hasCockpit || !hasDiagnostics || !hasSerial),
  )(
    "verifies all 3 built app bundles existence, size ceilings, MIME type, and CSP metadata",
    async () => {
      if (requireBundles) {
        expect(hasCockpit).toBe(true);
        expect(hasDiagnostics).toBe(true);
        expect(hasSerial).toBe(true);
      }

      const bundles = [
        {
          name: "cockpit" as const,
          exists: hasCockpit,
          expectedPath: cockpitPath,
          uri: UI_URIS.cockpit,
          maxRawBytes: APP_BUNDLE_MAX_BYTES.cockpit,
          maxGzipBytes: APP_BUNDLE_MAX_GZIP_BYTES.cockpit,
        },
        {
          name: "diagnostics" as const,
          exists: hasDiagnostics,
          expectedPath: diagnosticsPath,
          uri: UI_URIS.diagnostics,
          maxRawBytes: APP_BUNDLE_MAX_BYTES.diagnostics,
          maxGzipBytes: APP_BUNDLE_MAX_GZIP_BYTES.diagnostics,
        },
        {
          name: "serial" as const,
          exists: hasSerial,
          expectedPath: serialPath,
          uri: UI_URIS.serial,
          maxRawBytes: APP_BUNDLE_MAX_BYTES.serial,
          maxGzipBytes: Math.min(
            APP_BUNDLE_MAX_GZIP_BYTES.serial,
            SERIAL_BUILD_MAX_GZIP_BYTES,
          ),
        },
      ];

      for (const bundle of bundles) {
        if (!bundle.exists) {
          continue;
        }
        const loaded = loadAppHtml(bundle.name);
        expect(loaded.fromBundle).toBe(true);
        expect(loaded.sourcePath).toBe(bundle.expectedPath);

        const rawBuffer = Buffer.from(loaded.html, "utf8");
        expect(rawBuffer.byteLength).toBeLessThan(bundle.maxRawBytes);

        const gzipped = zlib.gzipSync(rawBuffer);
        expect(gzipped.byteLength).toBeLessThan(bundle.maxGzipBytes);
        expect(gzipped.byteLength).toBeLessThan(
          APP_BUNDLE_MAX_GZIP_BYTES[bundle.name],
        );

        // HTML5 structure & CSP/security hygiene
        expect(loaded.html).toMatch(/<!doctype html>/i);
        expect(loaded.html).toMatch(/<\/html>/i);
        expect(loaded.html).not.toContain("Bundle pending");
        expect(loaded.html).toMatch(/<script\b/i);
        expect(loaded.html).not.toMatch(/<script\b[^>]*\bsrc\s*=/i);
        expect(loaded.html).not.toMatch(
          /<(?:script|link)\b[^>]*(?:\bsrc|\bhref)\s*=\s*["']?https?:\/\//i,
        );
        expect(loaded.html).not.toMatch(/\beval\s*\(/);
        expect(loaded.html).not.toMatch(/\bnew\s+Function\s*\(/);
        expect(loaded.html).not.toMatch(
          /\bdangerouslySetInnerHTML\s*[:=](?!=)/,
        );

        if (bundle.name === "diagnostics") {
          for (const discriminator of DIAGNOSTICS_WIDGET_DISCRIMINATORS) {
            expect(
              loaded.html,
              `diagnostics.html missing widget discriminator '${discriminator}'`,
            ).toContain(discriminator);
          }
        }
      }

      // Verify MCP Resource Server readResource integration across all 3 resources
      const server = new McpServer({ name: "agy-test", version: "1.0.0" });
      registerAgyResources(server);

      const [clientTransport, serverTransport] =
        InMemoryTransport.createLinkedPair();
      const client = new Client(
        { name: "test-client", version: "1.0.0" },
        { capabilities: {} },
      );

      await Promise.all([
        server.connect(serverTransport),
        client.connect(clientTransport),
      ]);

      try {
        for (const bundle of bundles) {
          if (!bundle.exists) {
            continue;
          }
          const res = await client.readResource({ uri: bundle.uri });
          expect(res.contents).toHaveLength(1);
          expect(res.contents[0].mimeType).toBe(RESOURCE_MIME_TYPE);
          expect(res.contents[0].mimeType).toBe("text/html;profile=mcp-app");
          expect(res.contents[0]._meta).toEqual({
            ui: {
              csp: {},
              prefersBorder: false,
            },
          });
          expect(res.contents[0].text).toContain("<!doctype html>");
          expect(res.contents[0].text).not.toContain("Bundle pending");
        }
      } finally {
        await client.close();
        await server.close();
      }
    },
  );
});
