/**
 * Symlink-safe stdio launcher for the PIO Antigravity MCP server.
 *
 * Resolves symlinks via `fs.realpathSync` so installing `plugins/pio-antigravity`
 * as a symlink under `~/.gemini/config/plugins/pio-antigravity` still locates
 * `<repoRoot>/build/agy/index.js`, augments `PATH` for macOS/PlatformIO bins,
 * preserves `SERVER_DATA_DIR` (`~/.platformio-mcp`), and forwards `--plugin-data`.
 *
 * Provides:
 * - pathsReferToSameFile: Symlink-safe path equality helper.
 * - buildAugmentedPath: Appends missing fallback Homebrew and PlatformIO bin dirs after existing PATH entries.
 * - resolveLauncherPaths: Resolves canonical repoRoot and build/agy/index.js path.
 * - launchPioAgy: Validates built entrypoint and spawns node with stdio/signals.
 */

import { spawn } from "node:child_process";
import { existsSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import {
  delimiter as pathDelimiter,
  dirname,
  join,
  resolve,
} from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Tests whether two path spellings resolve to the same physical file.
 *
 * @param {string | undefined} left First path.
 * @param {string} right Second path.
 * @param {(target: string) => string} [canonicalize] Canonical path resolver.
 * @returns {boolean} True when both paths refer to the same file.
 */
export function pathsReferToSameFile(
  left,
  right,
  canonicalize = realpathSync,
) {
  if (!left) return false;
  try {
    const normalize = (value) =>
      process.platform === "win32"
        ? resolve(value).toLowerCase()
        : resolve(value);
    return normalize(canonicalize(left)) === normalize(canonicalize(right));
  } catch {
    return resolve(left) === resolve(right);
  }
}

/**
 * Appends missing fallback bin directories (`/opt/homebrew/bin`,
 * `/usr/local/bin`, and `~/.platformio/penv/bin`) after existing `PATH` entries
 * to preserve caller `PATH` precedence while deduplicating and skipping missing
 * directories.
 *
 * @param {string} [existingPath] Current PATH string.
 * @param {{ homeDir?: string, delimiter?: string, dirExists?: (dir: string) => boolean, platform?: NodeJS.Platform }} [options] Injectable overrides for tests.
 * @returns {string} Augmented PATH string.
 */
export function buildAugmentedPath(
  existingPath = process.env.PATH ?? "",
  options = {},
) {
  const homeDir = options.homeDir ?? homedir();
  const delimiter = options.delimiter ?? pathDelimiter;
  const platform = options.platform ?? process.platform;
  const dirExists =
    options.dirExists ??
    ((candidate) => {
      try {
        return existsSync(candidate) && statSync(candidate).isDirectory();
      } catch {
        return false;
      }
    });

  const candidates = [
    "/opt/homebrew/bin",
    "/usr/local/bin",
    join(homeDir, ".platformio", "penv", "bin"),
  ];

  const currentEntries = existingPath
    ? existingPath.split(delimiter).filter((entry) => entry.length > 0)
    : [];
  const normalizeEntry = (entry) =>
    platform === "win32" ? entry.toLowerCase() : entry;
  const seen = new Set(currentEntries.map(normalizeEntry));

  const appended = [];
  for (const candidate of candidates) {
    const key = normalizeEntry(candidate);
    if (!seen.has(key) && dirExists(candidate)) {
      seen.add(key);
      appended.push(candidate);
    }
  }

  return [...currentEntries, ...appended].join(delimiter);
}

/**
 * Resolves canonical plugin, repository, and target entrypoint paths through
 * `fs.realpathSync` so symlinked plugin installs reach `<repoRoot>/build/agy/index.js`.
 *
 * @param {{ scriptPath?: string, canonicalize?: (target: string) => string, exists?: (target: string) => boolean }} [options] Path resolution overrides for tests.
 * @returns {{ realScriptPath: string, pluginRoot: string, repoRoot: string, targetEntry: string, entryExists: boolean }} Resolved launcher paths.
 */
export function resolveLauncherPaths(options = {}) {
  const scriptPath = options.scriptPath ?? fileURLToPath(import.meta.url);
  const canonicalize = options.canonicalize ?? realpathSync;
  const exists = options.exists ?? existsSync;

  let realScriptPath;
  try {
    realScriptPath = canonicalize(scriptPath);
  } catch {
    realScriptPath = resolve(scriptPath);
  }

  const scriptDir = dirname(realScriptPath);
  const pluginRoot = resolve(scriptDir, "..");
  const repoRoot = resolve(pluginRoot, "..", "..");
  const targetEntry = join(repoRoot, "build", "agy", "index.js");

  return {
    realScriptPath,
    pluginRoot,
    repoRoot,
    targetEntry,
    entryExists: exists(targetEntry),
  };
}

/**
 * Validates that `build/agy/index.js` exists and spawns it directly without a shell,
 * preserving `SERVER_DATA_DIR` (`~/.platformio-mcp`) and forwarding `--plugin-data`
 * plus stdio/termination signals.
 *
 * @param {{ args?: string[], env?: NodeJS.ProcessEnv, scriptPath?: string, canonicalize?: (target: string) => string, exists?: (target: string) => boolean }} [options] Optional launcher overrides.
 * @returns {import("node:child_process").ChildProcess | null} Spawned child process, or null if the build artifact is missing.
 */
export function launchPioAgy(options = {}) {
  const resolved = resolveLauncherPaths({
    scriptPath: options.scriptPath,
    canonicalize: options.canonicalize,
    exists: options.exists,
  });

  if (!resolved.entryExists) {
    process.stderr.write(
      `[pio-antigravity] Built server entrypoint not found at ${resolved.targetEntry}. Run npm run agy:build first.\n`,
    );
    process.exitCode = 1;
    return null;
  }

  const baseEnv = options.env ?? process.env;
  const env = {
    ...baseEnv,
    PATH: buildAugmentedPath(baseEnv.PATH ?? ""),
    PIO_MCP_DISABLE_DASHBOARD: baseEnv.PIO_MCP_DISABLE_DASHBOARD ?? "true",
    PIO_MCP_NO_BROWSER: baseEnv.PIO_MCP_NO_BROWSER ?? "true",
  };

  const forwardArgs = options.args ?? process.argv.slice(2);
  const child = spawn(process.execPath, [resolved.targetEntry, ...forwardArgs], {
    env,
    shell: false,
    stdio: ["pipe", "pipe", "inherit"],
    windowsHide: true,
  });

  if (!child.stdin || !child.stdout) {
    throw new Error("PIO Antigravity child process did not expose stdio pipes.");
  }

  process.stdin.on("error", () => {});
  child.stdin.on("error", () => {});
  child.stdout.on("error", () => {});
  process.stdin.pipe(child.stdin);
  child.stdout.pipe(process.stdout);

  const onSigInt = () => {
    if (!child.killed) {
      child.kill("SIGINT");
    }
  };
  const onSigTerm = () => {
    if (!child.killed) {
      child.kill("SIGTERM");
    }
  };

  process.once("SIGINT", onSigInt);
  process.once("SIGTERM", onSigTerm);

  child.once("error", (error) => {
    process.stderr.write(
      `[pio-antigravity] Failed to launch server: ${error.message}\n`,
    );
    process.exitCode = 1;
  });

  child.once("exit", (code, signal) => {
    process.removeListener("SIGINT", onSigInt);
    process.removeListener("SIGTERM", onSigTerm);
    process.stdin.unpipe(child.stdin);
    child.stdout?.unpipe(process.stdout);
    if (signal) {
      process.kill(process.pid, signal);
      return;
    }
    process.exitCode = code ?? 1;
  });

  return child;
}

const invokedPath = process.argv[1];
if (
  invokedPath &&
  pathsReferToSameFile(invokedPath, fileURLToPath(import.meta.url))
) {
  launchPioAgy();
}
