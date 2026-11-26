/**
 * Strictly Node-only CI bundle gate and resource ceiling verification tests for Antigravity MCP Apps.
 *
 * Provides:
 * - Validates APP_BUNDLE_MAX_BYTES and APP_BUNDLE_MAX_GZIP_BYTES budgets.
 * - Verifies loadAppHtml resolution and resource server MIME/CSP metadata.
 * - Enforces zero external network requests, valid HTML5 single-file output, and security hygiene.
 */

import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { describe, it, expect } from "vitest";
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

describe("UI Resource Bundles & CI Bundle Gate", () => {
  const requireBundles = process.env.PIO_AGY_REQUIRE_BUNDLES === "1";
  const cockpitPath = path.resolve("apps/dist/cockpit.html");
  const diagnosticsPath = path.resolve("apps/dist/diagnostics.html");
  const hasCockpit = fs.existsSync(cockpitPath);
  const hasDiagnostics = fs.existsSync(diagnosticsPath);

  it("exports budget constants correctly", () => {
    expect(APP_BUNDLE_MAX_BYTES.cockpit).toBe(1_200_000);
    expect(APP_BUNDLE_MAX_BYTES.diagnostics).toBe(950_000);
    expect(APP_BUNDLE_MAX_BYTES.serial).toBe(950_000);

    expect(APP_BUNDLE_MAX_GZIP_BYTES.cockpit).toBe(220 * 1024);
    expect(APP_BUNDLE_MAX_GZIP_BYTES.diagnostics).toBe(200 * 1024);
    expect(APP_BUNDLE_MAX_GZIP_BYTES.serial).toBe(200 * 1024);
  });

  it("falls back to CSP-clean placeholder HTML for serial when absent", () => {
    const res = loadAppHtml("serial");
    expect(res.fromBundle).toBe(false);
    expect(res.html).toContain("<!doctype html>");
    expect(res.html).toContain("</html>");
    expect(res.html).not.toContain("http://");
    expect(res.html).not.toContain("https://");
  });

  it.skipIf(!requireBundles && (!hasCockpit || !hasDiagnostics))(
    "verifies built app bundle existence, size ceilings, MIME type, and CSP metadata",
    async () => {
      if (requireBundles) {
        expect(hasCockpit).toBe(true);
        expect(hasDiagnostics).toBe(true);
      }

      if (hasCockpit) {
        const cockpitResult = loadAppHtml("cockpit");
        expect(cockpitResult.fromBundle).toBe(true);
        expect(cockpitResult.sourcePath).toBe(cockpitPath);

        const rawBuffer = Buffer.from(cockpitResult.html, "utf8");
        expect(rawBuffer.byteLength).toBeLessThan(APP_BUNDLE_MAX_BYTES.cockpit);

        const gzipped = zlib.gzipSync(rawBuffer);
        expect(gzipped.byteLength).toBeLessThan(APP_BUNDLE_MAX_GZIP_BYTES.cockpit);

        // HTML5 structure & security hygiene
        expect(cockpitResult.html).toMatch(/<!doctype html>/i);
        expect(cockpitResult.html).toMatch(/<\/html>/i);
        expect(cockpitResult.html).not.toContain("<script src=\"http");
        expect(cockpitResult.html).not.toContain("<script src=\"https");
        expect(cockpitResult.html).not.toContain("<link href=\"http");
        expect(cockpitResult.html).not.toContain("<link href=\"https");
      }

      if (hasDiagnostics) {
        const diagResult = loadAppHtml("diagnostics");
        expect(diagResult.fromBundle).toBe(true);
        expect(diagResult.sourcePath).toBe(diagnosticsPath);

        const rawBuffer = Buffer.from(diagResult.html, "utf8");
        expect(rawBuffer.byteLength).toBeLessThan(APP_BUNDLE_MAX_BYTES.diagnostics);

        const gzipped = zlib.gzipSync(rawBuffer);
        expect(gzipped.byteLength).toBeLessThan(APP_BUNDLE_MAX_GZIP_BYTES.diagnostics);

        // HTML5 structure & security hygiene
        expect(diagResult.html).toMatch(/<!doctype html>/i);
        expect(diagResult.html).toMatch(/<\/html>/i);
        expect(diagResult.html).not.toContain("<script src=\"http");
        expect(diagResult.html).not.toContain("<script src=\"https");
        expect(diagResult.html).not.toContain("<link href=\"http");
        expect(diagResult.html).not.toContain("<link href=\"https");
      }

      // Verify MCP Resource Server readResource integration
      const server = new McpServer({ name: "agy-test", version: "1.0.0" });
      registerAgyResources(server);

      const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
      const client = new Client({ name: "test-client", version: "1.0.0" }, { capabilities: {} });

      await Promise.all([
        server.connect(serverTransport),
        client.connect(clientTransport),
      ]);

      if (hasCockpit) {
        const res = await client.readResource({ uri: UI_URIS.cockpit });
        expect(res.contents).toHaveLength(1);
        expect(res.contents[0].mimeType).toBe(RESOURCE_MIME_TYPE);
        expect(res.contents[0]._meta).toEqual({
          ui: {
            csp: {},
            prefersBorder: false,
          },
        });
        expect(res.contents[0].text).toContain("<!doctype html>");
      }

      if (hasDiagnostics) {
        const res = await client.readResource({ uri: UI_URIS.diagnostics });
        expect(res.contents).toHaveLength(1);
        expect(res.contents[0].mimeType).toBe(RESOURCE_MIME_TYPE);
        expect(res.contents[0]._meta).toEqual({
          ui: {
            csp: {},
            prefersBorder: false,
          },
        });
        expect(res.contents[0].text).toContain("<!doctype html>");
      }

      await client.close();
      await server.close();
    },
  );
});
