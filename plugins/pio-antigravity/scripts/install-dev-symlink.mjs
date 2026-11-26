/**
 * Development symlink installer for the PIO Antigravity plugin.
 *
 * Links `<repoRoot>/plugins/pio-antigravity` into
 * `~/.gemini/config/plugins/pio-antigravity` (or `$PIO_AGY_PLUGINS_DIR/pio-antigravity`).
 *
 * Provides:
 * - resolveInstallPaths: Resolves canonical source plugin dir and target symlink path.
 * - installDevSymlink: Creates or validates the dev plugin symlink with --dry-run/--force support.
 */

import {
  lstatSync,
  mkdirSync,
  readlinkSync,
  realpathSync,
  rmSync,
  symlinkSync,
  unlinkSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { pathsReferToSameFile } from "./launch-pio-agy.mjs";

const PLUGIN_DIR_NAME = "pio-antigravity";

/**
 * Resolves the canonical plugin source directory and target Antigravity plugins path.
 *
 * @param {{ scriptPath?: string, pluginsDir?: string, homeDir?: string }} [options] Injectable path overrides for tests.
 * @returns {{ sourceDir: string, pluginsDir: string, linkPath: string }} Resolved source and target paths.
 */
export function resolveInstallPaths(options = {}) {
  const scriptPath = options.scriptPath ?? fileURLToPath(import.meta.url);
  const realScriptPath = realpathSync(scriptPath);
  const sourceDir = realpathSync(resolve(dirname(realScriptPath), ".."));

  const envPluginsDir = process.env.PIO_AGY_PLUGINS_DIR?.trim();
  const pluginsDir = options.pluginsDir
    ? resolve(options.pluginsDir)
    : envPluginsDir
      ? resolve(envPluginsDir)
      : join(options.homeDir ?? homedir(), ".gemini", "config", "plugins");

  return {
    sourceDir,
    pluginsDir,
    linkPath: join(pluginsDir, PLUGIN_DIR_NAME),
  };
}

/**
 * Installs or verifies the development symlink for `plugins/pio-antigravity`.
 *
 * @param {{ dryRun?: boolean, force?: boolean, pluginsDir?: string, scriptPath?: string }} [options] Installer options.
 * @returns {{ action: "created" | "unchanged" | "replaced", dryRun: boolean, sourceDir: string, linkPath: string, message: string }} Outcome descriptor.
 */
export function installDevSymlink(options = {}) {
  const dryRun = options.dryRun === true;
  const force = options.force === true;
  const { sourceDir, pluginsDir, linkPath } = resolveInstallPaths({
    pluginsDir: options.pluginsDir,
    scriptPath: options.scriptPath,
  });

  let existingStat = null;
  try {
    existingStat = lstatSync(linkPath);
  } catch (error) {
    if (error?.code !== "ENOENT") {
      throw error;
    }
  }

  if (existingStat) {
    if (existingStat.isSymbolicLink()) {
      const rawTarget = readlinkSync(linkPath);
      const resolvedTarget = resolve(dirname(linkPath), rawTarget);
      if (pathsReferToSameFile(resolvedTarget, sourceDir)) {
        return {
          action: "unchanged",
          dryRun,
          sourceDir,
          linkPath,
          message: `Symlink already up to date: ${linkPath} -> ${sourceDir}`,
        };
      }
      if (!force) {
        throw new Error(
          `Existing symlink at ${linkPath} points to ${resolvedTarget}. Pass --force to replace it.`,
        );
      }
      if (!dryRun) {
        unlinkSync(linkPath);
        symlinkSync(sourceDir, linkPath, "dir");
      }
      return {
        action: "replaced",
        dryRun,
        sourceDir,
        linkPath,
        message: `${dryRun ? "[dry-run] Would replace" : "Replaced"} symlink: ${linkPath} -> ${sourceDir}`,
      };
    }

    if (!force) {
      throw new Error(
        `Existing non-symlink path at ${linkPath}. Pass --force to replace it.`,
      );
    }
    if (!dryRun) {
      rmSync(linkPath, { recursive: true, force: true });
      symlinkSync(sourceDir, linkPath, "dir");
    }
    return {
      action: "replaced",
      dryRun,
      sourceDir,
      linkPath,
      message: `${dryRun ? "[dry-run] Would replace" : "Replaced"} existing path with symlink: ${linkPath} -> ${sourceDir}`,
    };
  }

  if (!dryRun) {
    mkdirSync(pluginsDir, { recursive: true });
    symlinkSync(sourceDir, linkPath, "dir");
  }

  return {
    action: "created",
    dryRun,
    sourceDir,
    linkPath,
    message: `${dryRun ? "[dry-run] Would create" : "Created"} symlink: ${linkPath} -> ${sourceDir}`,
  };
}

function main(argv = process.argv.slice(2)) {
  if (argv.includes("--help") || argv.includes("-h")) {
    console.log(
      "Usage: node plugins/pio-antigravity/scripts/install-dev-symlink.mjs [--dry-run] [--force]",
    );
    return;
  }

  const dryRun = argv.includes("--dry-run");
  const force = argv.includes("--force");
  const result = installDevSymlink({ dryRun, force });
  console.log(result.message);
}

const invokedPath = process.argv[1];
if (
  invokedPath &&
  pathsReferToSameFile(invokedPath, fileURLToPath(import.meta.url))
) {
  try {
    main();
  } catch (error) {
    console.error(`[pio-antigravity] ${error.message}`);
    process.exitCode = 1;
  }
}
