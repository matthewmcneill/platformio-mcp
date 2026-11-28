/**
 * Antigravity Plugin UI Preferences Store
 * Persists ephemeral UI workbench state (`ui-prefs.json`) atomically inside the
 * plugin-scoped data directory (`--plugin-data` / `PIO_AGY_PLUGIN_DATA`), keeping
 * shared SERVER_DATA_DIR hardware locks and workspace registries strictly untouched.
 *
 * Provides:
 * - ALL_WORKSPACES_SCOPE: Sentinel `activeWorkspace` value (`"__all__"`) for Global All-Workspaces mode.
 * - DEFAULT_BOOT_CAPTURE_SECONDS: Built-in default post-flash boot capture window in seconds (5).
 * - MAX_BOOT_CAPTURE_SECONDS: Maximum allowed post-flash boot capture window in seconds (60).
 * - UiTabRef: Persisted UI log, serial, file, or task tab reference.
 * - UiPrefs: Top-level UI preferences schema persisted across iframe teardowns.
 * - resolvePluginDataDir: Resolves `--plugin-data` CLI flag or env override.
 * - PrefsStore: Atomic JSON reader and writer for `ui-prefs.json`.
 */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { SERVER_DATA_DIR } from "../../utils/paths.js";

const PREFS_FILENAME = "ui-prefs.json";

/**
 * Sentinel `activeWorkspace` value representing the aggregated Global All-Workspaces scope.
 */
export const ALL_WORKSPACES_SCOPE = "__all__";

/**
 * Default post-flash serial boot capture window in seconds when unconfigured.
 */
export const DEFAULT_BOOT_CAPTURE_SECONDS = 5;

/**
 * Maximum allowed post-flash serial boot capture window in seconds.
 */
export const MAX_BOOT_CAPTURE_SECONDS = 60;

/**
 * Reference to a persisted tab inside the Antigravity Workbench UI.
 */
export interface UiTabRef {
  id: string; // Stable tab identifier
  kind: "log" | "serial" | "file" | "task"; // Tab viewer category
  title: string; // Human-readable tab label
  taskId?: string; // Optional associated task ID
  port?: string; // Optional associated serial port path
  projectDir?: string; // Optional associated workspace directory
}

/**
 * Persisted Antigravity UI preferences stored in `${pluginDataDir}/ui-prefs.json`.
 */
export interface UiPrefs {
  activeWorkspace?: string; // Currently selected PlatformIO project directory or "__all__" sentinel
  autoTrack?: boolean; // Whether UI follows latest agent workspace and task
  sourceFilter?: string; // Active task-stream source filter
  hasLogsOnly?: boolean; // Whether Cockpit Tasks view filters to tasks with logs
  openTabs?: UiTabRef[]; // Currently open log/serial/file tabs
  serialFilters?: Record<string, string>; // Saved regex/text filter per serial port
  selectedEnvs?: Record<string, string>; // Remembered PlatformIO environment per workspace path
  defaultBootCaptureSeconds?: number; // Default post-flash boot capture window in seconds (0..60)
  updatedAt?: string; // ISO-8601 timestamp of last atomic persistence
}

const UiTabRefSchema = z.object({
  id: z.string(),
  kind: z.enum(["log", "serial", "file", "task"]),
  title: z.string(),
  taskId: z.string().optional(),
  port: z.string().optional(),
  projectDir: z.string().optional(),
});

const UiPrefsSchema = z
  .object({
    activeWorkspace: z.string().optional(),
    autoTrack: z.boolean().optional(),
    sourceFilter: z.string().optional(),
    hasLogsOnly: z.boolean().optional(),
    openTabs: z.array(UiTabRefSchema).optional(),
    serialFilters: z.record(z.string(), z.string()).optional(),
    selectedEnvs: z.record(z.string(), z.string()).optional(),
    defaultBootCaptureSeconds: z
      .number()
      .min(0)
      .max(MAX_BOOT_CAPTURE_SECONDS)
      .optional(),
    updatedAt: z.string().optional(),
  })
  .passthrough();

/**
 * Resolves the Antigravity plugin-scoped data directory from CLI flags
 * (`--plugin-data=<path>` or `--plugin-data <path>`), falling back to
 * `PIO_AGY_PLUGIN_DATA`, and finally `path.join(SERVER_DATA_DIR, "agy-plugin-data")`.
 *
 * @param argv - CLI arguments array (defaults to `process.argv.slice(2)`).
 * @returns Resolved absolute path for Antigravity plugin-scoped data.
 */
export function resolvePluginDataDir(
  argv: readonly string[] = process.argv.slice(2),
): string {
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index];
    if (arg.startsWith("--plugin-data=")) {
      const value = arg.slice("--plugin-data=".length).trim();
      if (value.length > 0) {
        return path.resolve(value);
      }
    } else if (arg === "--plugin-data") {
      const next = argv[index + 1]?.trim();
      if (next && !next.startsWith("--")) {
        return path.resolve(next);
      }
    }
  }

  const envValue = process.env.PIO_AGY_PLUGIN_DATA?.trim();
  if (envValue && envValue.length > 0) {
    return path.resolve(envValue);
  }

  return path.join(SERVER_DATA_DIR, "agy-plugin-data");
}

/**
 * Atomic JSON store managing `ui-prefs.json` inside `pluginDataDir`.
 */
export class PrefsStore {
  readonly pluginDataDir: string; // Resolved base directory for plugin-local files
  readonly filePath: string; // Full path to ui-prefs.json

  /**
   * Creates a PrefsStore rooted at `pluginDataDir`.
   *
   * @param pluginDataDir - Directory where `ui-prefs.json` is persisted.
   */
  constructor(pluginDataDir: string = resolvePluginDataDir()) {
    this.pluginDataDir = path.resolve(pluginDataDir);
    this.filePath = path.join(this.pluginDataDir, PREFS_FILENAME);
  }

  /**
   * Reads and validates persisted UI preferences, returning `{}` if absent or corrupt.
   *
   * @returns Current validated UiPrefs object.
   */
  get(): UiPrefs {
    try {
      if (!fs.existsSync(this.filePath)) {
        return {};
      }
      const raw = fs.readFileSync(this.filePath, "utf8");
      const parsed: unknown = JSON.parse(raw);
      const validated = UiPrefsSchema.safeParse(parsed);
      return validated.success ? (validated.data as UiPrefs) : {};
    } catch {
      return {};
    }
  }

  /**
   * Atomically merges and persists a partial preferences patch to `ui-prefs.json`
   * using a same-directory temp file write followed by `renameSync`.
   *
   * @param patch - Partial UiPrefs fields to merge with existing preferences.
   * @returns The resulting persisted UiPrefs snapshot.
   */
  save(patch: Partial<UiPrefs>): UiPrefs {
    const current = this.get();
    const next: UiPrefs = {
      ...current,
      ...patch,
      ...(patch.selectedEnvs !== undefined
        ? {
            selectedEnvs: {
              ...(current.selectedEnvs ?? {}),
              ...patch.selectedEnvs,
            },
          }
        : {}),
      updatedAt: new Date().toISOString(),
    };

    fs.mkdirSync(this.pluginDataDir, { recursive: true });
    const tempPath = path.join(
      this.pluginDataDir,
      `.ui-prefs.${process.pid}.${crypto.randomUUID()}.tmp`,
    );

    try {
      fs.writeFileSync(tempPath, JSON.stringify(next, null, 2), "utf8");
      fs.renameSync(tempPath, this.filePath);
    } catch (error) {
      try {
        if (fs.existsSync(tempPath)) {
          fs.unlinkSync(tempPath);
        }
      } catch {
        // Ignore secondary temp cleanup error.
      }
      throw error;
    }

    return next;
  }
}
