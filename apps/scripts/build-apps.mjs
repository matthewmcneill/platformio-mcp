/**
 * Sequential single-file Vite builder for Antigravity MCP Apps (`cockpit.html`, `diagnostics.html`, `serial.html`).
 * Clears `apps/dist/` once, runs Vite + `vite-plugin-singlefile` per HTML entry, validates
 * bundle budgets (raw + gzip), and enforces CSP/security hygiene on sources and outputs.
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import react from "@vitejs/plugin-react";
import { build } from "vite";
import { viteSingleFile } from "vite-plugin-singlefile";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const APPS_ROOT = path.resolve(__dirname, "..");
const SRC_DIR = path.join(APPS_ROOT, "src");
const DIST_DIR = path.join(APPS_ROOT, "dist");

const BUNDLES = [
  {
    name: "cockpit",
    entryHtml: path.join(APPS_ROOT, "cockpit.html"),
    outputHtml: path.join(DIST_DIR, "cockpit.html"),
    maxRawBytes: 1_200_000,
    maxGzipBytes: 220 * 1024,
  },
  {
    name: "diagnostics",
    entryHtml: path.join(APPS_ROOT, "diagnostics.html"),
    outputHtml: path.join(DIST_DIR, "diagnostics.html"),
    maxRawBytes: 950_000,
    maxGzipBytes: 200 * 1024,
  },
  {
    name: "serial",
    entryHtml: path.join(APPS_ROOT, "serial.html"),
    outputHtml: path.join(DIST_DIR, "serial.html"),
    maxRawBytes: 950_000,
    maxGzipBytes: 190 * 1024,
  },
];

const EXTERNAL_TAG_PATTERN =
  /<(?:script|link)\b[^>]*(?:\bsrc|\bhref)\s*=\s*["']https?:\/\//i;
const SOURCE_EXTERNAL_URL_PATTERN = /https?:\/\//i;
const SOURCE_DANGEROUS_PATTERN = /\bdangerouslySetInnerHTML\b/;
const SOURCE_EVAL_PATTERN = /\b(?:eval\s*\(|new\s+Function\s*\()/;

function collectFiles(dir, extensions) {
  const results = [];
  if (!fs.existsSync(dir)) return results;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "__tests__") continue;
      results.push(...collectFiles(fullPath, extensions));
    } else if (extensions.some((ext) => entry.name.endsWith(ext))) {
      results.push(fullPath);
    }
  }
  return results;
}

function stripJsComments(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "");
}

function assertSourceHygiene() {
  const files = [
    ...collectFiles(SRC_DIR, [".ts", ".tsx", ".css", ".html"]),
    ...BUNDLES.map((bundle) => bundle.entryHtml),
  ];

  for (const filePath of files) {
    const raw = fs.readFileSync(filePath, "utf8");
    const stripped = filePath.endsWith(".html") ? raw : stripJsComments(raw);
    if (SOURCE_DANGEROUS_PATTERN.test(stripped)) {
      throw new Error(
        `CSP/XSS hygiene violation: dangerouslySetInnerHTML found in ${filePath}`,
      );
    }
    if (SOURCE_EVAL_PATTERN.test(stripped)) {
      throw new Error(
        `CSP hygiene violation: eval/new Function found in ${filePath}`,
      );
    }
    if (SOURCE_EXTERNAL_URL_PATTERN.test(stripped)) {
      throw new Error(
        `CSP hygiene violation: external http(s):// URL found in ${filePath}`,
      );
    }
  }
}

function formatKb(bytes) {
  return `${(bytes / 1024).toFixed(1)} KiB`;
}

async function buildBundle(bundle) {
  if (!fs.existsSync(bundle.entryHtml)) {
    throw new Error(`Missing HTML entry file: ${bundle.entryHtml}`);
  }

  await build({
    configFile: false,
    root: APPS_ROOT,
    logLevel: "warn",
    plugins: [react(), viteSingleFile()],
    build: {
      outDir: DIST_DIR,
      emptyOutDir: false,
      cssCodeSplit: false,
      assetsInlineLimit: 100_000_000,
      rollupOptions: {
        input: bundle.entryHtml,
      },
    },
  });

  if (!fs.existsSync(bundle.outputHtml)) {
    throw new Error(`Expected single-file output missing: ${bundle.outputHtml}`);
  }

  const html = fs.readFileSync(bundle.outputHtml, "utf8");
  if (!/^<!doctype html>/i.test(html.trimStart())) {
    throw new Error(`Output is not a valid HTML5 document: ${bundle.outputHtml}`);
  }
  if (EXTERNAL_TAG_PATTERN.test(html)) {
    throw new Error(
      `CSP violation: external http(s):// script or link tag found in ${bundle.outputHtml}`,
    );
  }

  const rawBytes = Buffer.byteLength(html, "utf8");
  const gzipBytes = gzipSync(html).length;

  if (rawBytes >= bundle.maxRawBytes) {
    throw new Error(
      `Bundle ${bundle.name} exceeds raw ceiling (${rawBytes} >= ${bundle.maxRawBytes} bytes)`,
    );
  }
  if (gzipBytes >= bundle.maxGzipBytes) {
    throw new Error(
      `Bundle ${bundle.name} exceeds gzip ceiling (${gzipBytes} >= ${bundle.maxGzipBytes} bytes)`,
    );
  }

  console.log(
    `[apps/build] ${path.relative(APPS_ROOT, bundle.outputHtml)}: ${formatKb(rawBytes)} raw (${formatKb(gzipBytes)} gzip)`,
  );
}

async function main() {
  assertSourceHygiene();
  fs.rmSync(DIST_DIR, { recursive: true, force: true });
  fs.mkdirSync(DIST_DIR, { recursive: true });

  for (const bundle of BUNDLES) {
    await buildBundle(bundle);
  }
}

await main();
