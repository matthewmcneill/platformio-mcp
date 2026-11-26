import { describe, it, expect } from "vitest";
import * as fs from "fs";
import * as path from "path";
import { spawnSync } from "child_process";

describe("WO-05.3 Minimal-Core-Mutation CI Gate", () => {
  it("statically verifies src/agy/**/*.ts import boundaries (zero forbidden core/adapter/web/plugin imports)", () => {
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

    // Forbidden import patterns (substrings or regex specifiers)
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

    for (const filePath of files) {
      const content = fs.readFileSync(filePath, "utf8");
      // Strip block comments (/* ... */) and line comments (// ...)
      const cleanContent = content
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/\/\/.*/g, "");

      // Match import/export specifiers and dynamic imports
      const importRegex = /(?:import|export)\s+(?:[^"'\n]+\s+from\s+)?["']([^"']+)["']|import\(\s*["']([^"']+)["']\s*\)/g;
      let match;
      while ((match = importRegex.exec(cleanContent)) !== null) {
        const specifier = match[1] || match[2];
        if (!specifier) continue;

        for (const pattern of forbiddenPatterns) {
          if (specifier.includes(pattern)) {
            throw new Error(
              `Forbidden import found in ${path.relative(process.cwd(), filePath)}: import specifier "${specifier}" matches forbidden pattern "${pattern}"`
            );
          }
        }
      }
    }
  });

  it("verifies Option-2 4-file core diff invariant against feat/fast-direct-upload-bootloop-catch", () => {
    const gitCheck = spawnSync("git", ["rev-parse", "--verify", "--quiet", "feat/fast-direct-upload-bootloop-catch"]);
    if (gitCheck.status !== 0) {
      // Shallow CI checkout lacking base branch — skip gracefully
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
