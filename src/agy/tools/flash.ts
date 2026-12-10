/**
 * Antigravity Unified Firmware Flash Tool
 * Exposes `pio_flash`, unifying USB firmware upload (with ESP32 direct/bootloop
 * fast-catch options), filesystem (`uploadfs`) flashing, OTA network upload,
 * post-flash verification, and unified in-process `AgySerialService` boot capture.
 *
 * Provides:
 * - PioFlashDeps: Dependency injection options for preferences, serial service, and deterministic timing.
 * - PioFlashInputSchema: Zod raw input shape for pio_flash with schema field descriptions.
 * - resolveEffectiveBootCaptureSeconds: Resolves 4-tier post-flash boot capture window precedence.
 * - resolveMonitorBaudRate: Resolves `monitor_speed` from `platformio.ini` with `extends` inheritance.
 * - registerFlashTool: Registers `pio_flash` on an McpServer instance.
 */

import fs from "node:fs";
import path from "node:path";
import { registerAppTool } from "@modelcontextprotocol/ext-apps/server";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { uploadFirmwareCore } from "../../core/flash.js";
import { redactSecretsInText } from "../../core/policy/redact.js";
import { agentFlashMonitorVerify } from "../../tools/agent.js";
import { executeOtaUpload } from "../../tools/ota.js";
import { uploadFilesystem } from "../../tools/upload.js";
import type { UploadResult } from "../../types.js";
import { PlatformIOError } from "../../utils/errors.js";
import { hardwareLockManager } from "../../utils/lock-manager.js";
import { dispatchAgyTool } from "../dispatch.js";
import { UI_URIS } from "../resources.js";
import { buildAgyToolResult } from "../result.js";
import {
  DEFAULT_BOOT_CAPTURE_SECONDS,
  MAX_BOOT_CAPTURE_SECONDS,
  type PrefsStore,
  type UiPrefs,
} from "../state/prefs-store.js";
import {
  getAgySerialService,
  type AgySerialReadResult,
  type AgySerialService,
  type AgySerialSessionInfo,
} from "../state/serial-service.js";

const DEFAULT_MONITOR_BAUD_RATE = 115200;
const MIN_MONITOR_BAUD_RATE = 300;
const MAX_MONITOR_BAUD_RATE = 4_000_000;
const DEFAULT_BOOT_PORT_WAIT_TIMEOUT_MS = 3000;
const DEFAULT_PORT_POLL_INTERVAL_MS = 25;
const DEFAULT_CAPTURE_POLL_INTERVAL_MS = 100;
const REENUMERATION_RETRY_WINDOW_MS = 1000;
const MAX_BOOT_LOG_LINES = 200;
const MAX_BOOT_LOG_CHARS = 8192;
const TRUNCATED_SUFFIX = "\n... [truncated]";

/**
 * Optional dependencies injected into `registerFlashTool` for global preferences,
 * unified in-process serial boot capture, and deterministic unit testing.
 */
export interface PioFlashDeps {
  prefsStore?: PrefsStore; // Optional preferences store for global defaultBootCaptureSeconds
  serialService?: AgySerialService; // Unified single-owner serial service for post-flash boot capture
  bootPortWaitTimeoutMs?: number; // Max ms to wait for USB-CDC port enumeration (default 3000)
  portPollIntervalMs?: number; // Poll interval ms for port readiness (default 25)
  capturePollIntervalMs?: number; // Poll interval ms while reading boot lines (default 100)
  sleep?: (ms: number) => Promise<void>; // Injectable async sleep for deterministic unit tests
  portExists?: (port: string) => boolean; // Injectable /dev port readiness probe
  env?: NodeJS.ProcessEnv; // Injectable environment map for PIO_AGY_BOOT_CAPTURE_SECONDS
}

/**
 * Zod raw input shape accepted by `pio_flash`.
 */
export const PioFlashInputSchema = {
  projectDir: z
    .string()
    .min(1)
    .describe("Absolute path to the PlatformIO project directory."),
  target: z
    .enum(["firmware", "filesystem", "ota"])
    .optional()
    .describe(
      "Flash target: 'firmware' (default USB upload), 'filesystem' (uploadfs), or 'ota' (network upload).",
    ),
  environment: z
    .string()
    .optional()
    .describe(
      "PlatformIO environment name from platformio.ini (defaults to project default).",
    ),
  port: z
    .string()
    .optional()
    .describe(
      "Serial port path for USB flashing (auto-resolved when omitted).",
    ),
  host: z
    .string()
    .optional()
    .describe("Hostname or IP address required when target is 'ota'."),
  otaPort: z
    .number()
    .int()
    .min(1)
    .max(65535)
    .optional()
    .describe("TCP port for OTA network upload (typically 3232 or 8266)."),
  auth: z
    .string()
    .optional()
    .describe("Optional OTA authentication password (redacted in logs)."),
  fastDirect: z
    .boolean()
    .optional()
    .describe(
      "Enable ESP32 direct esptool fast-catch mode (defaults beforeReset to 'default-reset').",
    ),
  noBuild: z
    .boolean()
    .optional()
    .describe(
      "Skip recompiling and upload existing build artifacts directly when available.",
    ),
  appOnly: z
    .boolean()
    .optional()
    .describe(
      "Flash only the application partition on ESP32 direct uploads without bootloader/partition table.",
    ),
  beforeReset: z
    .enum([
      "default_reset",
      "usb_reset",
      "no_reset",
      "no_reset_no_sync",
      "default-reset",
      "usb-reset",
      "no-reset",
      "no-reset-no-sync",
    ])
    .optional()
    .describe("ESP32 esptool --before reset strategy prior to sync."),
  bootloopRetryTimeoutMs: z
    .number()
    .int()
    .min(500)
    .max(120000)
    .optional()
    .describe(
      "Bounded retry window in ms for catching bootlooping ESP32 USB-CDC devices.",
    ),
  verbose: z
    .boolean()
    .optional()
    .describe("Preserve verbose PlatformIO/esptool upload output."),
  background: z
    .boolean()
    .optional()
    .describe(
      "Run upload asynchronously in the background and return a taskId.",
    ),
  startMonitorAfter: z
    .boolean()
    .optional()
    .describe(
      "Keep the AgySerialService session open after post-flash boot capture when true; disables default boot capture when false.",
    ),
  bootCaptureSeconds: z
    .number()
    .min(0)
    .max(MAX_BOOT_CAPTURE_SECONDS)
    .optional()
    .describe(
      "Post-flash serial boot capture window in seconds (0..60). Defaults to global pref, PIO_AGY_BOOT_CAPTURE_SECONDS, or 5s; set 0 to skip.",
    ),
  verify: z
    .object({
      expect: z.array(z.string()).optional(),
      failOn: z.array(z.string()).optional(),
      timeoutSeconds: z.number().positive().max(600).optional(),
      stabilityWindowSeconds: z.number().positive().max(120).optional(),
      autoBuild: z.boolean().optional(),
    })
    .optional()
    .describe(
      "Optional post-flash runtime serial verification assertions (expect/failOn patterns, timeout, stability window).",
    ),
};

/**
 * Resolves the effective post-flash serial boot capture duration in seconds
 * following 4-tier precedence:
 * 1. Explicit `argSeconds` clamped to `[0, MAX_BOOT_CAPTURE_SECONDS]`
 * 2. `startMonitorAfter === false` -> `0`
 * 3. `prefs.defaultBootCaptureSeconds` (valid finite value in `0..60`)
 * 4. `env.PIO_AGY_BOOT_CAPTURE_SECONDS` (valid finite value in `0..60`)
 * 5. Built-in `DEFAULT_BOOT_CAPTURE_SECONDS` (`5`)
 *
 * @param input - Precedence inputs from tool call, preferences, and environment.
 * @returns Effective boot capture duration in seconds (`0..60`).
 */
export function resolveEffectiveBootCaptureSeconds(input: {
  argSeconds?: number;
  startMonitorAfter?: boolean;
  prefs?: UiPrefs;
  env?: NodeJS.ProcessEnv;
}): number {
  if (input.argSeconds !== undefined && Number.isFinite(input.argSeconds)) {
    return Math.min(MAX_BOOT_CAPTURE_SECONDS, Math.max(0, input.argSeconds));
  }

  if (input.startMonitorAfter === false) {
    return 0;
  }

  const prefSeconds = input.prefs?.defaultBootCaptureSeconds;
  if (
    prefSeconds !== undefined &&
    Number.isFinite(prefSeconds) &&
    prefSeconds >= 0 &&
    prefSeconds <= MAX_BOOT_CAPTURE_SECONDS
  ) {
    return prefSeconds;
  }

  const rawEnv = (input.env ?? process.env).PIO_AGY_BOOT_CAPTURE_SECONDS?.trim();
  if (rawEnv && rawEnv.length > 0) {
    const parsedEnv = Number(rawEnv);
    if (
      Number.isFinite(parsedEnv) &&
      parsedEnv >= 0 &&
      parsedEnv <= MAX_BOOT_CAPTURE_SECONDS
    ) {
      return parsedEnv;
    }
  }

  return DEFAULT_BOOT_CAPTURE_SECONDS;
}

interface ParsedIniSection {
  name: string;
  monitorSpeed?: number;
  extendsList?: string[];
  defaultEnvs?: string[];
}

function stripIniInlineComment(raw: string): string {
  const commentIndex = raw.search(/[;#]/u);
  return (commentIndex >= 0 ? raw.slice(0, commentIndex) : raw).trim();
}

function parseMonitorSpeedValue(rawValue: string): number | undefined {
  const trimmed = stripIniInlineComment(rawValue);
  if (!/^\d+$/u.test(trimmed)) {
    return undefined;
  }
  const parsed = Number.parseInt(trimmed, 10);
  if (
    !Number.isFinite(parsed) ||
    parsed < MIN_MONITOR_BAUD_RATE ||
    parsed > MAX_MONITOR_BAUD_RATE
  ) {
    return undefined;
  }
  return parsed;
}

function parseExtendsTokens(rawValue: string): string[] {
  const cleaned = stripIniInlineComment(rawValue);
  if (!cleaned) {
    return [];
  }
  return cleaned
    .split(/[\s,]+/u)
    .map((token) => token.trim())
    .filter(Boolean);
}

function resolveParentSectionKey(
  token: string,
  sections: ReadonlyMap<string, ParsedIniSection>,
): string | undefined {
  const lower = token.toLowerCase();
  if (sections.has(lower)) {
    return lower;
  }
  if (!lower.startsWith("env:")) {
    const envQualified = `env:${lower}`;
    if (sections.has(envQualified)) {
      return envQualified;
    }
  }
  return undefined;
}

function resolveSectionMonitorSpeed(
  sectionKey: string,
  sections: ReadonlyMap<string, ParsedIniSection>,
  visited: Set<string>,
): number | undefined {
  if (visited.has(sectionKey)) {
    return undefined;
  }
  visited.add(sectionKey);

  const section = sections.get(sectionKey);
  if (!section) {
    return undefined;
  }
  if (section.monitorSpeed !== undefined) {
    return section.monitorSpeed;
  }

  if (section.extendsList && section.extendsList.length > 0) {
    // PlatformIO applies `extends` parents left-to-right so later parents win.
    for (let index = section.extendsList.length - 1; index >= 0; index--) {
      const parentKey = resolveParentSectionKey(
        section.extendsList[index],
        sections,
      );
      if (!parentKey) {
        continue;
      }
      const inherited = resolveSectionMonitorSpeed(parentKey, sections, visited);
      if (inherited !== undefined) {
        return inherited;
      }
    }
  }

  return undefined;
}

/**
 * Resolves `monitor_speed` from `platformio.ini` for `environment` (or the
 * configured `default_envs` / first `[env:*]` section), traversing `extends`
 * inheritance chains with cycle protection and falling back to `[env]` and `115200`.
 *
 * @param projectDir - PlatformIO project directory containing `platformio.ini`.
 * @param environment - Optional target environment name.
 * @returns Validated baud rate in `300..4000000`, defaulting to `115200`.
 */
export function resolveMonitorBaudRate(
  projectDir: string,
  environment?: string,
): number {
  const iniPath = path.join(projectDir, "platformio.ini");
  let iniText: string;
  try {
    iniText = fs.readFileSync(iniPath, "utf8");
  } catch {
    return DEFAULT_MONITOR_BAUD_RATE;
  }

  const sections = new Map<string, ParsedIniSection>();
  const envSectionKeys: string[] = [];
  let currentSection: ParsedIniSection | undefined;

  for (const rawLine of iniText.split(/\r?\n/u)) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith(";") || trimmed.startsWith("#")) {
      continue;
    }

    const sectionMatch = /^\[([^\]]+)\]\s*(?:[;#].*)?$/u.exec(trimmed);
    if (sectionMatch) {
      const rawName = sectionMatch[1].trim();
      const key = rawName.toLowerCase();
      let existing = sections.get(key);
      if (!existing) {
        existing = { name: rawName };
        sections.set(key, existing);
        if (key.startsWith("env:")) {
          envSectionKeys.push(key);
        }
      }
      currentSection = existing;
      continue;
    }

    if (!currentSection) {
      continue;
    }

    const pairMatch = /^([a-zA-Z0-9_.-]+)\s*=\s*(.*)$/u.exec(trimmed);
    if (!pairMatch) {
      continue;
    }

    const propKey = pairMatch[1].toLowerCase();
    const rawVal = pairMatch[2];
    if (propKey === "monitor_speed") {
      currentSection.monitorSpeed = parseMonitorSpeedValue(rawVal);
    } else if (propKey === "extends") {
      currentSection.extendsList = parseExtendsTokens(rawVal);
    } else if (
      propKey === "default_envs" &&
      currentSection.name.toLowerCase() === "platformio"
    ) {
      currentSection.defaultEnvs = parseExtendsTokens(rawVal);
    }
  }

  let targetEnvKey: string | undefined;
  const trimmedEnv = environment?.trim();
  if (trimmedEnv) {
    const candidate = `env:${trimmedEnv.toLowerCase()}`;
    if (sections.has(candidate)) {
      targetEnvKey = candidate;
    }
  } else {
    const defaultEnvs = sections.get("platformio")?.defaultEnvs ?? [];
    for (const defEnv of defaultEnvs) {
      const candidate = defEnv.toLowerCase().startsWith("env:")
        ? defEnv.toLowerCase()
        : `env:${defEnv.toLowerCase()}`;
      if (sections.has(candidate)) {
        targetEnvKey = candidate;
        break;
      }
    }
    if (!targetEnvKey && envSectionKeys.length > 0) {
      targetEnvKey = envSectionKeys[0];
    }
  }

  if (targetEnvKey) {
    const fromEnv = resolveSectionMonitorSpeed(
      targetEnvKey,
      sections,
      new Set<string>(),
    );
    if (fromEnv !== undefined) {
      return fromEnv;
    }
  }

  if (sections.has("env")) {
    const fromBaseEnv = resolveSectionMonitorSpeed(
      "env",
      sections,
      new Set<string>(),
    );
    if (fromBaseEnv !== undefined) {
      return fromBaseEnv;
    }
  }

  return DEFAULT_MONITOR_BAUD_RATE;
}

interface PostFlashBootCaptureResult {
  bootLog?: string;
  bootLogPath?: string;
  serialSessionId?: string;
  bootCaptureSeconds: number;
  bootBaudRate: number;
  monitorLeftOpen: boolean;
  bootCaptureNote?: string;
}

function defaultPortExists(port: string): boolean {
  try {
    return fs.statSync(port).isCharacterDevice();
  } catch {
    return false;
  }
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function boundAndRedactLines(
  rawLines: readonly string[],
  partial?: string,
): string {
  const redactedLines = rawLines.map((line) => redactSecretsInText(line));
  if (partial && partial.length > 0) {
    redactedLines.push(redactSecretsInText(partial));
  }
  if (redactedLines.length === 0) {
    return "";
  }

  const lineBounded =
    redactedLines.length > MAX_BOOT_LOG_LINES
      ? [...redactedLines.slice(0, MAX_BOOT_LOG_LINES), "... [truncated]"]
      : redactedLines;

  const joined = lineBounded.join("\n");
  if (joined.length <= MAX_BOOT_LOG_CHARS) {
    return joined;
  }

  const maxBody = Math.max(0, MAX_BOOT_LOG_CHARS - TRUNCATED_SUFFIX.length);
  return `${joined.slice(0, maxBody)}${TRUNCATED_SUFFIX}`;
}

async function capturePostFlashBoot(params: {
  projectDir: string;
  port: string;
  environment?: string;
  effectiveBootCaptureSeconds: number;
  keepOpen: boolean;
  deps?: PioFlashDeps;
}): Promise<PostFlashBootCaptureResult> {
  const {
    projectDir,
    port,
    environment,
    effectiveBootCaptureSeconds,
    keepOpen,
    deps,
  } = params;
  const baudRate = resolveMonitorBaudRate(projectDir, environment);
  const serialService = deps?.serialService ?? getAgySerialService();
  const portExists = deps?.portExists ?? defaultPortExists;
  const sleep = deps?.sleep ?? defaultSleep;
  const bootPortWaitTimeoutMs = Math.max(
    0,
    deps?.bootPortWaitTimeoutMs ?? DEFAULT_BOOT_PORT_WAIT_TIMEOUT_MS,
  );
  const portPollIntervalMs = Math.max(
    1,
    deps?.portPollIntervalMs ?? DEFAULT_PORT_POLL_INTERVAL_MS,
  );
  const capturePollIntervalMs = Math.max(
    1,
    deps?.capturePollIntervalMs ?? DEFAULT_CAPTURE_POLL_INTERVAL_MS,
  );

  const openSessionWithRetry = async (): Promise<{
    session?: AgySerialSessionInfo;
    errorMessage?: string;
  }> => {
    const startMs = Date.now();
    let simulatedWaitMs = 0;
    let lastError: unknown;

    while (true) {
      if (portExists(port)) {
        try {
          const session = await serialService.startSession({
            projectDir,
            path: port,
            baudRate,
            autoReconnect: keepOpen,
          });
          return { session };
        } catch (error) {
          lastError = error;
        }
      }

      // Track both wall-clock and simulated sleep ms so mocked sleeps terminate deterministically.
      const elapsed = Math.max(Date.now() - startMs, simulatedWaitMs);
      if (elapsed >= bootPortWaitTimeoutMs) {
        break;
      }
      const step = Math.min(
        portPollIntervalMs,
        Math.max(1, bootPortWaitTimeoutMs - elapsed),
      );
      await sleep(step);
      simulatedWaitMs += step;
    }

    if (lastError !== undefined) {
      return {
        errorMessage:
          lastError instanceof Error ? lastError.message : String(lastError),
      };
    }
    return {
      errorMessage: `Serial port ${port} did not become ready within ${bootPortWaitTimeoutMs}ms.`,
    };
  };

  let activeSession: AgySerialSessionInfo | undefined;
  let bootLogPath: string | undefined;
  const collectedLines: string[] = [];
  let lastPartial = "";
  let bootCaptureNote: string | undefined;

  try {
    const initialOpen = await openSessionWithRetry();
    if (!initialOpen.session) {
      return {
        bootCaptureSeconds: effectiveBootCaptureSeconds,
        bootBaudRate: baudRate,
        monitorLeftOpen: false,
        bootCaptureNote: `Post-flash boot capture skipped: ${initialOpen.errorMessage}`,
      };
    }

    activeSession = initialOpen.session;
    bootLogPath = activeSession.spoolLogPath;

    let cursor = 0;
    let retriedReset = false;
    let sessionOpenMs = Date.now();
    let simulatedSinceOpenMs = 0;

    const consumeRead = (read: AgySerialReadResult | undefined) => {
      if (!read) {
        return;
      }
      if (read.spoolLogPath) {
        bootLogPath = read.spoolLogPath;
      }
      if (typeof read.cursor === "number") {
        cursor = read.cursor;
      }
      if (Array.isArray(read.lines)) {
        for (const line of read.lines) {
          collectedLines.push(line);
        }
      }
      lastPartial =
        typeof read.partial === "string" && read.partial.length > 0
          ? read.partial
          : "";
    };

    const captureWindowMs = Math.max(
      0,
      Math.round(effectiveBootCaptureSeconds * 1000),
    );
    const captureStartMs = Date.now();
    let simulatedCaptureMs = 0;

    while (
      Math.max(Date.now() - captureStartMs, simulatedCaptureMs) <
      captureWindowMs
    ) {
      const elapsedCapture = Math.max(
        Date.now() - captureStartMs,
        simulatedCaptureMs,
      );
      const step = Math.min(
        capturePollIntervalMs,
        Math.max(1, captureWindowMs - elapsedCapture),
      );
      await sleep(step);
      simulatedCaptureMs += step;
      simulatedSinceOpenMs += step;

      const read = await serialService.readSession(activeSession.sessionId, {
        cursor,
        maxLines: 500,
      });
      consumeRead(read);

      if (read.state === "reconnecting") {
        continue;
      }

      if (read.state === "disconnected" || read.state === "error") {
        const elapsedSinceOpen = Math.max(
          Date.now() - sessionOpenMs,
          simulatedSinceOpenMs,
        );
        if (!retriedReset && elapsedSinceOpen <= REENUMERATION_RETRY_WINDOW_MS) {
          retriedReset = true;
          await serialService
            .stopSession(activeSession.sessionId)
            .catch(() => {});
          const reopened = await openSessionWithRetry();
          if (reopened.session) {
            activeSession = reopened.session;
            if (activeSession.spoolLogPath) {
              bootLogPath = activeSession.spoolLogPath;
            }
            cursor = 0;
            lastPartial = "";
            sessionOpenMs = Date.now();
            simulatedSinceOpenMs = 0;
            continue;
          }
          bootCaptureNote = `Serial device disconnected during boot and failed to re-enumerate: ${reopened.errorMessage}`;
          break;
        }

        bootCaptureNote = read.error
          ? `Serial session ended (${read.state}): ${read.error}`
          : `Serial session ended (${read.state}) during boot capture.`;
        break;
      }
    }

    // Final flush read so the serial spool file includes any completed or partial lines.
    const finalRead = await serialService
      .readSession(activeSession.sessionId, {
        cursor,
        maxLines: 500,
      })
      .catch(() => undefined);
    consumeRead(finalRead);

    let monitorLeftOpen = keepOpen;
    if (!keepOpen) {
      const stopped = await serialService
        .stopSession(activeSession.sessionId)
        .catch((stopErr: unknown) => {
          bootCaptureNote =
            bootCaptureNote ??
            `Boot capture completed, but stopping serial session failed: ${
              stopErr instanceof Error ? stopErr.message : String(stopErr)
            }`;
          return undefined;
        });
      if (stopped?.spoolLogPath) {
        bootLogPath = stopped.spoolLogPath;
      }
      monitorLeftOpen = false;
    }

    return {
      bootLog: boundAndRedactLines(collectedLines, lastPartial),
      bootLogPath,
      serialSessionId: activeSession.sessionId,
      bootCaptureSeconds: effectiveBootCaptureSeconds,
      bootBaudRate: baudRate,
      monitorLeftOpen,
      ...(bootCaptureNote ? { bootCaptureNote } : {}),
    };
  } catch (error) {
    if (activeSession && !keepOpen) {
      await serialService.stopSession(activeSession.sessionId).catch(() => {});
    }
    const partialLog = boundAndRedactLines(collectedLines, lastPartial);
    return {
      ...(partialLog ? { bootLog: partialLog } : {}),
      ...(bootLogPath ? { bootLogPath } : {}),
      ...(activeSession ? { serialSessionId: activeSession.sessionId } : {}),
      bootCaptureSeconds: effectiveBootCaptureSeconds,
      bootBaudRate: baudRate,
      monitorLeftOpen: Boolean(activeSession && keepOpen),
      bootCaptureNote: `Post-flash boot capture failed: ${
        error instanceof Error ? error.message : String(error)
      }`,
    };
  }
}

function formatUploadResultText(params: {
  label: "Firmware" | "Filesystem";
  result: UploadResult;
  bootCapture?: PostFlashBootCaptureResult;
}): string {
  const { label, result, bootCapture } = params;
  if (result.status === "running") {
    return `${label} upload started in background (taskId: ${result.taskId ?? "unknown"}).`;
  }

  const lines: string[] = [
    `${label} upload ${result.success ? "succeeded" : "failed"}${result.port ? ` on ${result.port}` : ""}.`,
  ];

  if (result.rawLogPath) {
    lines.push(`Upload log: ${result.rawLogPath}`);
  }

  if (bootCapture) {
    lines.push(
      `Boot log (${bootCapture.bootCaptureSeconds}s @ ${bootCapture.bootBaudRate} baud, ${bootCapture.bootLogPath ?? "no log path"}):`,
    );
    if (bootCapture.bootLog && bootCapture.bootLog.length > 0) {
      lines.push(bootCapture.bootLog);
    } else if (!bootCapture.bootCaptureNote) {
      lines.push("(no serial output received)");
    }
    if (bootCapture.bootCaptureNote) {
      lines.push(bootCapture.bootCaptureNote);
    }
    if (bootCapture.monitorLeftOpen && bootCapture.serialSessionId) {
      lines.push(`Serial session left open: ${bootCapture.serialSessionId}`);
    }
  }

  return lines.join("\n");
}

/**
 * Registers the `pio_flash` tool on `server`.
 *
 * @param server - High-level McpServer instance.
 * @param deps - Optional preferences store, unified serial service, and timing overrides.
 */
export function registerFlashTool(server: McpServer, deps?: PioFlashDeps): void {
  registerAppTool(
    server,
    "pio_flash",
    {
      title: "Flash Firmware / Filesystem / OTA",
      description:
        "Flash firmware or filesystem images over USB (including direct esptool/bootloop options), perform OTA network upload, or run flash-and-verify serial assertions. Automatically captures post-flash boot output into a separate serial log via AgySerialService (`bootCaptureSeconds`, default 5s or global pref, 0 to skip) and supports `startMonitorAfter: true` to leave the serial session open.",
      inputSchema: PioFlashInputSchema,
      annotations: {
        title: "Flash Firmware / Filesystem / OTA",
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: false,
      },
      _meta: {
        ui: { resourceUri: UI_URIS.diagnostics },
      },
    },
    async (args) =>
      dispatchAgyTool(
        "pio_flash",
        args.projectDir,
        async (ctx) => {
          const projectDir = ctx.projectDir!;
          const target = args.target ?? "firmware";
          const effectiveBootCaptureSeconds =
            resolveEffectiveBootCaptureSeconds({
              argSeconds: args.bootCaptureSeconds,
              startMonitorAfter: args.startMonitorAfter,
              prefs: deps?.prefsStore?.get(),
              env: deps?.env,
            });

          if (target === "ota") {
            const host = args.host?.trim();
            if (!host) {
              throw new PlatformIOError(
                "OTA upload requires a non-empty 'host' parameter.",
                "OTA_HOST_REQUIRED",
              );
            }
            const result = await executeOtaUpload(
              {
                projectDir,
                host,
                port: args.otaPort,
                environment: args.environment,
                auth: args.auth,
                filesystem: false,
                build: !(args.noBuild === true),
              },
              { actor: "agent" },
            );
            return buildAgyToolResult({
              widget: "pipeline",
              text: `OTA flash to ${host} ${result.ok ? "succeeded" : "failed"}.`,
              structuredContent: {
                widget: "pipeline",
                target: "ota",
                projectDir,
                ...result,
              },
            });
          }

          // Release OS flock and DeviceLease custody from any open or reconnecting
          // AgySerialService session prior to USB esptool/uploadfs execution.
          await (deps?.serialService ?? getAgySerialService())
            .stopSessionsForUpload?.({ projectDir, port: args.port })
            ?.catch(() => {});

          if (target === "filesystem") {
            const result = await hardwareLockManager.withImplicitLock(() =>
              uploadFilesystem(
                projectDir,
                args.port,
                args.environment,
                args.verbose,
                args.background,
                false,
              ),
            );

            const shouldCaptureFilesystemBoot =
              Boolean(
                result.success &&
                  !args.background &&
                  result.status !== "running" &&
                  result.port,
              ) &&
              (args.startMonitorAfter === true ||
                (args.bootCaptureSeconds ?? 0) > 0);

            const bootCapture = shouldCaptureFilesystemBoot
              ? await capturePostFlashBoot({
                  projectDir,
                  port: result.port!,
                  environment: args.environment,
                  effectiveBootCaptureSeconds,
                  keepOpen: args.startMonitorAfter === true,
                  deps,
                })
              : undefined;

            return buildAgyToolResult({
              widget: "pipeline",
              text: formatUploadResultText({
                label: "Filesystem",
                result,
                bootCapture,
              }),
              structuredContent: {
                widget: "pipeline",
                target: "filesystem",
                projectDir,
                ...result,
                ...(bootCapture ?? {}),
              },
            });
          }

          if (args.verify) {
            const result = await agentFlashMonitorVerify({
              projectDir,
              environment: args.environment,
              port: args.port,
              expectAll: args.verify.expect,
              rejectPatterns: args.verify.failOn,
              timeoutSeconds: args.verify.timeoutSeconds,
              stabilityWindowSeconds: args.verify.stabilityWindowSeconds,
              autoBuild: args.verify.autoBuild ?? !(args.noBuild === true),
            });

            const textLines: string[] = [
              `Flash & verify ${result.verificationStatus} (${result.environment}${args.port ? ` on ${args.port}` : ""}): ${result.recommendedNextAction}`,
            ];
            if (result.rawMonitorLogPath) {
              textLines.push(`Monitor log: ${result.rawMonitorLogPath}`);
            }
            if (result.monitorSnippet) {
              const boundedSnippet = boundAndRedactLines(
                result.monitorSnippet.split(/\r?\n/u),
              );
              if (boundedSnippet) {
                textLines.push("Monitor snippet:", boundedSnippet);
              }
            }

            return buildAgyToolResult({
              widget: "pipeline",
              text: textLines.join("\n"),
              structuredContent: {
                widget: "pipeline",
                target: "firmware",
                verified: true,
                ...result,
              },
            });
          }

          const result = await uploadFirmwareCore({
            projectDir,
            port: args.port,
            environment: args.environment,
            verbose: args.verbose,
            background: args.background,
            startMonitorAfter: false,
            noBuild: args.noBuild,
            appOnly: args.appOnly,
            beforeReset:
              args.beforeReset ??
              (args.fastDirect ? "default-reset" : undefined),
            bootloopRetryTimeoutMs: args.bootloopRetryTimeoutMs,
          });

          const shouldCaptureBoot =
            Boolean(
              result.success &&
                !args.background &&
                result.status !== "running" &&
                result.port,
            ) &&
            (effectiveBootCaptureSeconds > 0 || args.startMonitorAfter === true);

          const bootCapture = shouldCaptureBoot
            ? await capturePostFlashBoot({
                projectDir,
                port: result.port!,
                environment: args.environment,
                effectiveBootCaptureSeconds,
                keepOpen: args.startMonitorAfter === true,
                deps,
              })
            : undefined;

          return buildAgyToolResult({
            widget: "pipeline",
            text: formatUploadResultText({
              label: "Firmware",
              result,
              bootCapture,
            }),
            structuredContent: {
              widget: "pipeline",
              target: "firmware",
              projectDir,
              ...result,
              ...(bootCapture ?? {}),
            },
          });
        },
        {
          argsSummary: {
            projectDir: args.projectDir,
            target: args.target ?? "firmware",
            ...(args.environment ? { environment: args.environment } : {}),
            ...(args.port ? { port: args.port } : {}),
            ...(args.host ? { host: args.host } : {}),
            ...(args.otaPort !== undefined ? { otaPort: args.otaPort } : {}),
            ...(args.auth !== undefined ? { auth: "[REDACTED]" } : {}),
            ...(args.fastDirect !== undefined
              ? { fastDirect: args.fastDirect }
              : {}),
            ...(args.noBuild !== undefined ? { noBuild: args.noBuild } : {}),
            ...(args.appOnly !== undefined ? { appOnly: args.appOnly } : {}),
            ...(args.beforeReset ? { beforeReset: args.beforeReset } : {}),
            ...(args.startMonitorAfter !== undefined
              ? { startMonitorAfter: args.startMonitorAfter }
              : {}),
            ...(args.bootCaptureSeconds !== undefined
              ? { bootCaptureSeconds: args.bootCaptureSeconds }
              : {}),
            ...(args.verify ? { verify: args.verify } : {}),
          },
        },
      ),
  );
}
