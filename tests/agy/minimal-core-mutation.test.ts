import { describe, it, expect } from "vitest";
import * as fs from "fs";
import * as path from "path";
import { spawnSync } from "child_process";
import * as ts from "typescript";

/**
 * Extracts import and export specifiers from TypeScript source code using ts.preProcessFile.
 * This correctly handles multiline imports, re-exports, import type, side-effect imports,
 * and dynamic imports while automatically stripping comments.
 */
export function extractImportSpecifiers(source: string): string[] {
  const preProcessed = ts.preProcessFile(source, true, true);
  return preProcessed.importedFiles.map((entry) => entry.fileName);
}

/**
 * Validates that a source file's extracted import specifiers do not match any forbidden patterns.
 */
export function assertNoForbiddenImports(source: string, fileLabel: string): void {
  const specifiers = extractImportSpecifiers(source);
  const forbiddenPatterns = [
    "core/dashboard",
    "api/server",
    "src/index",
    "../index.js",
    "../../index.js",
    "/adapters/",
    "tools/run-target",
    "tools/flash-verification",
    "/web/",
    "../web",
    "plugins/platformio-mcp",
  ];

  for (const specifier of specifiers) {
    for (const pattern of forbiddenPatterns) {
      if (specifier.includes(pattern)) {
        throw new Error(
          `Forbidden import found in ${fileLabel}: import specifier "${specifier}" matches forbidden pattern "${pattern}"`
        );
      }
    }
  }
}

describe("WO-05.4 / WO-05.3 Minimal-Core-Mutation CI Gate", () => {
  it("statically verifies src/agy/**/*.ts import boundaries using ts.preProcessFile and asserts >= 150 specifiers extracted", () => {
    const agyDir = path.resolve(process.cwd(), "src/agy");
    function collectTsFiles(dir: string, fileList: string[] = []): string[] {
      const entries = fs.readdirSync(dir, { withFileTypes: true });
      for (const entry of entries) {
        const fullPath = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          collectTsFiles(fullPath, fileList);
        } else if (entry.isFile() && entry.name.endsWith(".ts")) {
          fileList.push(fullPath);
        }
      }
      return fileList;
    }

    const files = collectTsFiles(agyDir);
    expect(files.length).toBeGreaterThanOrEqual(10);

    let totalSpecifiersExtracted = 0;

    for (const filePath of files) {
      const content = fs.readFileSync(filePath, "utf8");
      const specifiers = extractImportSpecifiers(content);
      totalSpecifiersExtracted += specifiers.length;
      assertNoForbiddenImports(content, path.relative(process.cwd(), filePath));
    }

    expect(totalSpecifiersExtracted).toBeGreaterThanOrEqual(150);
  });

  it("proves negative regression: multiline imports, re-exports, and dynamic imports of forbidden modules are caught, while commented-out imports do not false-positive", () => {
    // 1. Multiline import forbidden test
    const multilineImportCode = `
      import {
        diagnoseTargetPortFailure,
      } from "../../tools/run-target.js";
    `;
    expect(() => assertNoForbiddenImports(multilineImportCode, "test-multiline-import")).toThrowError(
      /Forbidden import found/
    );

    // 2. Multiline re-export forbidden test
    const multilineExportCode = `
      export {
        foo,
      } from "../adapters/foo.js";
    `;
    expect(() => assertNoForbiddenImports(multilineExportCode, "test-multiline-export")).toThrowError(
      /Forbidden import found/
    );

    // 3. Dynamic import forbidden test
    const dynamicImportCode = `
      async function load() {
        await import("../../core/dashboard.js");
      }
    `;
    expect(() => assertNoForbiddenImports(dynamicImportCode, "test-dynamic-import")).toThrowError(
      /Forbidden import found/
    );

    // 4. Commented-out imports should NOT false-positive
    const commentedCode = `
      // import { foo } from "../../tools/run-target.js";
      /*
        export { bar } from "../adapters/foo.js";
        import("../../core/dashboard.js");
      */
      import { ok } from "vitest";
    `;
    expect(() => assertNoForbiddenImports(commentedCode, "test-commented")).not.toThrow();
    const extracted = extractImportSpecifiers(commentedCode);
    expect(extracted).toEqual(["vitest"]);
  });

  it("verifies Option-2 4-file core diff invariant against feat/fast-direct-upload-bootloop-catch", () => {
    const gitCheck = spawnSync("git", ["rev-parse", "--verify", "--quiet", "feat/fast-direct-upload-bootloop-catch"]);
    if (gitCheck.status !== 0) {
      console.log("Skipping Option-2 diff test: feat/fast-direct-upload-bootloop-catch not present in shallow checkout.");
      return;
    }

    const diffResult = spawnSync("git", [
      "diff",
      "--name-only",
      "feat/fast-direct-upload-bootloop-catch..HEAD",
      "--",
      "src/core",
      "src/tools",
      "src/utils",
      "src/boards",
      "src/api",
      "src/index.ts",
      "web",
    ]);

    expect(diffResult.status).toBe(0);
    const modifiedFiles = diffResult.stdout
      .toString("utf8")
      .split("\n")
      .map(s => s.trim())
      .filter(Boolean)
      .sort();

    const expectedFiles = [
      "src/core/action-dispatcher.ts",
      "src/core/policy/bypass.ts",
      "src/core/policy/load-policy.ts",
      "src/core/policy/revision-guard.ts",
    ].sort();

    expect(modifiedFiles).toEqual(expectedFiles);
  });

  it("verifies zero diff against feat/pr-04-agy-inline-diagnostics when present", () => {
    const gitCheck = spawnSync("git", ["rev-parse", "--verify", "--quiet", "feat/pr-04-agy-inline-diagnostics"]);
    if (gitCheck.status !== 0) {
      console.log("Skipping PR-04 diff test: feat/pr-04-agy-inline-diagnostics not present in shallow checkout.");
      return;
    }

    const diffResult = spawnSync("git", [
      "diff",
      "--name-only",
      "feat/pr-04-agy-inline-diagnostics..HEAD",
      "--",
      "src/core",
      "src/tools",
      "src/utils",
      "src/boards",
      "src/api",
      "src/index.ts",
      "web",
    ]);

    expect(diffResult.status).toBe(0);
    const modifiedFiles = diffResult.stdout
      .toString("utf8")
      .split("\n")
      .map(s => s.trim())
      .filter(Boolean);

    expect(modifiedFiles).toEqual([]);
  });
});
