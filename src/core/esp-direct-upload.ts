/**
 * ESP32 Direct Binary Upload & Bootloop Fast-Catch
 * Resolves built ESP32 flash segments directly from `.pio/build/<env>/` and
 * invokes `esptool.py` without SCons/CMake/LDF overhead, with a 25 ms `/dev`
 * port watcher and fast retry loop to recover boot-looping native USB boards.
 *
 * Provides:
 * - EspBeforeResetMode: Supported `esptool` `--before` reset strategies.
 * - EspFlashSegment: Offset and binary path pair for sparse flash writes.
 * - EspDirectUploadPlan: Complete resolved `esptool.py` invocation plan.
 * - isEspressif32Environment: Checks whether a project env targets espressif32.
 * - resolveEspDirectUploadPlan: Resolves binaries, chip, and flash parameters.
 * - waitForBootloopPort: Polls every 25 ms for character-device enumeration.
 * - executeEspDirectUpload: Runs `esptool.py` with spooling, custody, and fast retry.
 */

import { spawn, type ChildProcess } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { registerCommand, updateTaskStatus } from "../utils/command-registry.js";
import { PlatformIOError } from "../utils/errors.js";
import { logDiagnostic } from "../utils/logger.js";
import { mcpContext } from "../utils/mcp-context.js";
import { waitForOwnedProcess } from "../utils/owned-process-wait.js";
import { portSemaphoreManager } from "../utils/semaphore.js";
import { NOISE_PORT_HINT } from "../utils/serial-port.js";
import { rotateSpoolerStreams } from "../utils/spooler.js";
import { tailFileBounded } from "../utils/tail.js";
import { acquireProcessDeviceCustody, type ProcessDeviceCustody } from "./devices/process-device-custody.js";
import { parseEspPartitionBinary } from "./esp-partitions.js";
import { normalizePort, parseTargetEnvironments } from "./target-resolution.js";

/** Supported `esptool` pre-connect reset strategies. */
export type EspBeforeResetMode =
  | "default_reset"
  | "usb_reset"
  | "no_reset"
  | "no_reset_no_sync"
  | "default-reset"
  | "usb-reset"
  | "no-reset"
  | "no-reset-no-sync";

/** Sparse flash segment entry passed to `esptool write-flash`. */
export interface EspFlashSegment {
  offset: string; // Hexadecimal flash offset (e.g. "0x10000")
  filePath: string; // Absolute path to the segment binary on disk
  label: "bootloader" | "partitions" | "otadata" | "app"; // Segment role
}

/** Resolved direct `esptool.py` invocation plan without SCons overhead. */
export interface EspDirectUploadPlan {
  pythonPath: string; // Host PlatformIO virtualenv Python executable
  esptoolPath: string; // Registered `tool-esptoolpy/esptool.py` entry script
  chip: string; // Target SoC chip name (e.g. "esp32s3", "esp32")
  baud: string; // Upload baud rate string
  beforeReset: string; // Normalized hyphenated `--before` option for esptool
  afterReset: string; // Normalized hyphenated `--after` option for esptool
  flashMode: string; // SPI flash mode ("dio", "dout", etc.)
  flashFreq: string; // SPI flash frequency ("80m", "40m", etc.)
  flashSize: string; // Flash size option passed to write-flash ("detect")
  segments: EspFlashSegment[]; // Ordered sparse flash segments (never overwrites NVS)
  firmwareBinPath: string; // Primary application binary path
}

/** Optional overrides for resolving a direct upload plan. */
export interface ResolveEspDirectUploadOptions {
  projectDir: string; // Absolute PlatformIO project root
  environment: string; // Target environment name
  appOnly?: boolean; // Flash only the application partition (`0x10000`)
  beforeReset?: EspBeforeResetMode; // Pre-connect reset strategy override
  coreDir?: string; // PlatformIO core directory override (mainly for tests)
}

/** Options controlling `waitForBootloopPort` 25 ms polling. */
export interface WaitForBootloopPortOptions {
  pollIntervalMs?: number; // Polling cadence in milliseconds (default: 25)
  devDir?: string; // Device directory path on POSIX hosts (default: "/dev")
  statSync?: (target: string) => { isCharacterDevice(): boolean }; // Injectable stat probe
  readdirSync?: (dir: string) => string[]; // Injectable directory listing
  sleep?: (ms: number) => Promise<void>; // Injectable async delay
}

/** Options controlling `executeEspDirectUpload`. */
export interface ExecuteEspDirectUploadOptions {
  projectDir: string; // Absolute PlatformIO project root
  environment: string; // Resolved environment name
  port: string; // Selected serial endpoint path
  verbose?: boolean; // Preserve full output logs
  bootloopRetryTimeoutMs?: number; // Fast-catch retry window in milliseconds (default: 15000)
  timeoutMs?: number; // Per-upload/overall execution deadline in milliseconds
  rootCommandId?: string; // Parent activity identifier for log telemetry
  onSuccess?: (effectivePort: string) => Promise<void>; // Post-upload hook (e.g. auto-monitor)
  spawnProcess?: typeof spawn; // Injectable process spawner for deterministic tests
  waitPort?: typeof waitForBootloopPort; // Injectable port watcher for tests
  acquireCustody?: (port: string) => ProcessDeviceCustody; // Injectable custody provider
  sleep?: (ms: number) => Promise<void>; // Injectable async delay for retry loops
}

/** Result returned by `executeEspDirectUpload`. */
export interface ExecuteEspDirectUploadResult {
  exitCode: number; // Final process exit code (0 on success)
  finalOutput: string; // Tail/combined output from the upload log spool
  fullLogPath: string; // Path to the spooled upload log file
  effectivePort: string; // Actual serial port where upload ran
  attempts: number; // Number of esptool invocations attempted
}

// Default 25 ms polling interval for boot-loop USB re-enumeration windows
const DEFAULT_PORT_POLL_INTERVAL_MS = 25;

// Default bootloop retry window (15 seconds) for direct ESP32 serial uploads
export const DEFAULT_BOOTLOOP_RETRY_TIMEOUT_MS = 15000;

// Default upload timeout per esptool invocation
const DEFAULT_ESPTOOL_TIMEOUT_MS = 180000;

// Transient connect/sync error signatures emitted when an ESP32 resets mid-handshake
const TRANSIENT_CONNECT_ERROR =
  /Failed to connect|No serial data received|Could not open|could not open port|Serial data stream stopped|Device not configured|Timed out waiting for packet|Invalid head of packet|Write timeout|Input\/output error|Errno 5|Errno 6|Errno 2|Resource busy/i;

// ESP32 image header `chip_id` (little-endian uint16 at byte offset 12) mapping
const ESP_CHIP_ID_MAP: Readonly<Record<number, string>> = {
  0x0000: "esp32",
  0x0002: "esp32s2",
  0x0005: "esp32c3",
  0x0009: "esp32s3",
  0x000c: "esp32c2",
  0x000d: "esp32c6",
  0x0010: "esp32h2",
  0x0012: "esp32p4",
  0x0014: "esp32c61",
  0x0017: "esp32c5",
};

// ESP32 image header `spi_mode` (byte offset 2) mapping
const ESP_SPI_MODE_MAP: Readonly<Record<number, string>> = {
  0: "qio",
  1: "qout",
  2: "dio",
  3: "dout",
};

// ESP32 image header `spi_speed` (low nibble of byte offset 3) mapping
const ESP_SPI_FREQ_MAP: Readonly<Record<number, string>> = {
  0: "40m",
  1: "26m",
  2: "20m",
  0x0f: "80m",
};

interface IniEnvValues {
  platform?: string;
  uploadProtocol?: string;
  uploadSpeed?: string;
  extends?: string[];
}

interface FlasherArgsJson {
  flash_settings?: {
    flash_mode?: unknown;
    flash_freq?: unknown;
  };
  bootloader?: {
    offset?: unknown;
  };
  "partition-table"?: {
    offset?: unknown;
  };
  app?: {
    offset?: unknown;
  };
  extra_esptool_args?: {
    after?: unknown;
    before?: unknown;
    chip?: unknown;
  };
}

/** Default async sleep helper. */
function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Releases a port semaphore claim without masking the primary execution error. */
function releaseClaimBestEffort(port?: string): void {
  if (!port) return;
  try {
    portSemaphoreManager.releasePort(port);
  } catch {
    // Best-effort bookkeeping only.
  }
}

/** Normalizes `--before` / `--after` flags to esptool v5 hyphenated spellings. */
function normalizeResetOption(value: string): string {
  return value.trim().replaceAll("_", "-");
}

/**
 * Parses `platformio.ini` section values (`platform`, `upload_protocol`, `upload_speed`)
 * for the requested environment, resolving `extends` inheritance chains.
 */
function readIniEnvironmentValues(
  projectDir: string,
  environment: string,
): IniEnvValues {
  const iniPath = path.join(projectDir, "platformio.ini");
  if (!fs.existsSync(iniPath)) return {};

  let iniText: string;
  try {
    iniText = fs.readFileSync(iniPath, "utf8");
  } catch {
    return {};
  }

  const sections = new Map<string, IniEnvValues>();
  let activeSection: IniEnvValues | undefined;

  for (const rawLine of iniText.split(/\r?\n/u)) {
    const line = rawLine.trim();
    if (!line || line.startsWith(";") || line.startsWith("#")) continue;

    const secMatch = /^\[([^\]]+)\]\s*(?:[;#].*)?$/u.exec(line);
    if (secMatch) {
      const name = secMatch[1].trim().toLowerCase();
      let entry = sections.get(name);
      if (!entry) {
        entry = {};
        sections.set(name, entry);
      }
      activeSection = entry;
      continue;
    }

    if (!activeSection) continue;
    const kvMatch = /^([a-zA-Z0-9_.]+)\s*=\s*(.+)$/u.exec(line);
    if (!kvMatch) continue;

    const key = kvMatch[1].toLowerCase();
    // Strip trailing inline comments when separated by whitespace
    const value = kvMatch[2].replace(/\s+[;#].*$/, "").trim();
    if (key === "platform") {
      activeSection.platform = value;
    } else if (key === "upload_protocol") {
      activeSection.uploadProtocol = value;
    } else if (key === "upload_speed" || key === "board_upload.speed") {
      if (!activeSection.uploadSpeed || key === "upload_speed") {
        activeSection.uploadSpeed = value;
      }
    } else if (key === "extends") {
      activeSection.extends = value
        .split(",")
        .map((v) => v.trim())
        .filter(Boolean);
    }
  }

  const envKey = `env:${environment.toLowerCase()}`;
  const startSection = sections.get(envKey);
  const globalEnv = sections.get("env");

  const resolved: IniEnvValues = {};
  if (startSection) {
    resolved.platform = startSection.platform;
    resolved.uploadProtocol = startSection.uploadProtocol;
    resolved.uploadSpeed = startSection.uploadSpeed;

    const visited = new Set<string>([envKey]);
    const queue = [...(startSection.extends ?? [])];
    while (queue.length > 0) {
      const parentRaw = queue.shift()!;
      const parentLower = parentRaw.toLowerCase();
      const candidateKeys = parentLower.startsWith("env:")
        ? [parentLower, parentLower.slice(4)]
        : [`env:${parentLower}`, parentLower];

      const parentKey = candidateKeys.find((k) => sections.has(k));
      if (!parentKey || visited.has(parentKey)) continue;
      visited.add(parentKey);

      const parent = sections.get(parentKey)!;
      if (!resolved.platform && parent.platform) {
        resolved.platform = parent.platform;
      }
      if (!resolved.uploadProtocol && parent.uploadProtocol) {
        resolved.uploadProtocol = parent.uploadProtocol;
      }
      if (!resolved.uploadSpeed && parent.uploadSpeed) {
        resolved.uploadSpeed = parent.uploadSpeed;
      }
      if (parent.extends?.length) {
        queue.push(...parent.extends);
      }
    }
  }

  if (globalEnv) {
    if (!resolved.platform && globalEnv.platform) {
      resolved.platform = globalEnv.platform;
    }
    if (!resolved.uploadProtocol && globalEnv.uploadProtocol) {
      resolved.uploadProtocol = globalEnv.uploadProtocol;
    }
    if (!resolved.uploadSpeed && globalEnv.uploadSpeed) {
      resolved.uploadSpeed = globalEnv.uploadSpeed;
    }
  }

  return resolved;
}

/**
 * Resolves the concrete PlatformIO build environment folder name when callers
 * pass `"default"` (e.g. omitted `environment`) on single-default projects.
 */
function resolveBuildDirectoryEnv(
  projectDir: string,
  environment: string,
): string {
  const directDir = path.join(projectDir, ".pio", "build", environment);
  if (fs.existsSync(directDir) || environment !== "default") {
    return environment;
  }

  const iniPath = path.join(projectDir, "platformio.ini");
  if (!fs.existsSync(iniPath)) return environment;

  try {
    const parsed = parseTargetEnvironments(fs.readFileSync(iniPath, "utf8"));
    if (parsed.defaults.length === 1) return parsed.defaults[0];
    if (parsed.environments.length === 1) return parsed.environments[0].name;
  } catch {
    // Fall back to the literal environment name
  }
  return environment;
}

/**
 * Checks whether the given project environment targets the `espressif32`
 * platform with serial `esptool` upload semantics.
 *
 * @param projectDir - PlatformIO project root directory.
 * @param environment - Optional environment name.
 * @returns True if the project environment uses `espressif32` and `esptool`.
 */
export function isEspressif32Environment(
  projectDir: string,
  environment?: string,
): boolean {
  const resolvedEnv = resolveBuildDirectoryEnv(
    projectDir,
    environment || "default",
  );
  const iniValues = readIniEnvironmentValues(projectDir, resolvedEnv);
  if (
    iniValues.uploadProtocol &&
    iniValues.uploadProtocol.toLowerCase() !== "esptool"
  ) {
    return false;
  }
  if (iniValues.platform?.toLowerCase().includes("espressif32")) {
    return true;
  }
  const flasherArgsPath = path.join(
    projectDir,
    ".pio",
    "build",
    resolvedEnv,
    "flasher_args.json",
  );
  return fs.existsSync(flasherArgsPath);
}

/**
 * Reads the 24-byte ESP32 application image header from `firmware.bin` to
 * determine chip type, SPI flash mode, and SPI flash frequency without Python/SCons.
 */
function parseEspImageHeader(firmwareBinPath: string): {
  chip?: string;
  flashMode?: string;
  flashFreq?: string;
} | null {
  let fd: number | undefined;
  try {
    fd = fs.openSync(firmwareBinPath, "r");
    const header = Buffer.alloc(24);
    const bytesRead = fs.readSync(fd, header, 0, 24, 0);
    if (bytesRead < 16 || header[0] !== 0xe9) {
      return null;
    }

    const chipId = header.readUInt16LE(12);
    const chip = ESP_CHIP_ID_MAP[chipId];
    const rawMode = ESP_SPI_MODE_MAP[header[2]];
    // Match PlatformIO's `_get_board_flash_mode` behavior (map qio/qout -> dio)
    const flashMode =
      rawMode === "qio" || rawMode === "qout" ? "dio" : rawMode;
    const flashFreq = ESP_SPI_FREQ_MAP[header[3] & 0x0f];

    return { chip, flashMode, flashFreq };
  } catch {
    return null;
  } finally {
    if (fd !== undefined) {
      try {
        fs.closeSync(fd);
      } catch {}
    }
  }
}

/**
 * Locates PlatformIO's Python interpreter and `tool-esptoolpy/esptool.py`
 * script directly on disk with zero subprocess overhead.
 */
function findEspUploadTooling(coreDir: string): {
  pythonPath: string;
  esptoolPath: string;
} | null {
  const pythonCandidates =
    process.platform === "win32"
      ? [
          path.join(coreDir, "penv", "Scripts", "python.exe"),
          path.join(coreDir, "penv", "Scripts", "python3.exe"),
        ]
      : [
          path.join(coreDir, "penv", "bin", "python"),
          path.join(coreDir, "penv", "bin", "python3"),
        ];

  const esptoolCandidates = [
    path.join(coreDir, "packages", "tool-esptoolpy", "esptool.py"),
    ...(process.platform === "win32"
      ? [path.join(coreDir, "penv", "Scripts", "esptool.py")]
      : [path.join(coreDir, "penv", "bin", "esptool.py")]),
  ];

  const pythonPath = pythonCandidates.find((candidate) => {
    try {
      return fs.statSync(candidate).isFile();
    } catch {
      return false;
    }
  });
  const esptoolPath = esptoolCandidates.find((candidate) => {
    try {
      return fs.statSync(candidate).isFile();
    } catch {
      return false;
    }
  });

  if (!pythonPath || !esptoolPath) return null;
  return { pythonPath, esptoolPath };
}

/**
 * Resolves a direct `esptool.py` upload plan from existing `.pio/build/<env>/`
 * artifacts without invoking SCons/CMake/LDF.
 *
 * Uses sparse segment writes (`bootloader.bin`, `partitions.bin`, `boot_app0.bin`,
 * `firmware.bin`) instead of `firmware.factory.bin` so the device's NVS partition
 * is never overwritten.
 *
 * @param input - Project directory, environment name, and optional flags.
 * @returns A complete `EspDirectUploadPlan` or `null` if artifacts/tools are absent or ineligible.
 */
export function resolveEspDirectUploadPlan(
  input: ResolveEspDirectUploadOptions,
): EspDirectUploadPlan | null {
  const effectiveEnv = resolveBuildDirectoryEnv(
    input.projectDir,
    input.environment || "default",
  );
  const iniValues = readIniEnvironmentValues(input.projectDir, effectiveEnv);
  if (
    iniValues.uploadProtocol &&
    iniValues.uploadProtocol.toLowerCase() !== "esptool"
  ) {
    return null;
  }

  const buildDir = path.join(input.projectDir, ".pio", "build", effectiveEnv);
  const firmwareBinPath = path.join(buildDir, "firmware.bin");
  if (!fs.existsSync(firmwareBinPath)) {
    return null;
  }

  const headerInfo = parseEspImageHeader(firmwareBinPath);
  const flasherArgsPath = path.join(buildDir, "flasher_args.json");
  let flasherArgs: FlasherArgsJson | undefined;
  if (fs.existsSync(flasherArgsPath)) {
    try {
      flasherArgs = JSON.parse(
        fs.readFileSync(flasherArgsPath, "utf8"),
      ) as FlasherArgsJson;
    } catch {
      flasherArgs = undefined;
    }
  }

  if (!headerInfo && !flasherArgs) {
    return null;
  }

  const coreDir =
    input.coreDir ||
    process.env.PLATFORMIO_CORE_DIR ||
    path.join(os.homedir(), ".platformio");
  const tooling = findEspUploadTooling(coreDir);
  if (!tooling) {
    return null;
  }

  const chip =
    (typeof flasherArgs?.extra_esptool_args?.chip === "string" &&
      flasherArgs.extra_esptool_args.chip) ||
    headerInfo?.chip;
  if (!chip) {
    return null;
  }

  const flashMode =
    (typeof flasherArgs?.flash_settings?.flash_mode === "string" &&
      flasherArgs.flash_settings.flash_mode) ||
    headerInfo?.flashMode ||
    "dio";
  const flashFreq =
    (typeof flasherArgs?.flash_settings?.flash_freq === "string" &&
      flasherArgs.flash_settings.flash_freq) ||
    headerInfo?.flashFreq ||
    "40m";

  const defaultBefore =
    typeof flasherArgs?.extra_esptool_args?.before === "string"
      ? flasherArgs.extra_esptool_args.before
      : "default-reset";
  const defaultAfter =
    typeof flasherArgs?.extra_esptool_args?.after === "string"
      ? flasherArgs.extra_esptool_args.after
      : "hard-reset";

  const beforeReset = normalizeResetOption(input.beforeReset ?? defaultBefore);
  const afterReset = normalizeResetOption(defaultAfter);
  const baud =
    iniValues.uploadSpeed && /^[1-9][0-9]*$/.test(iniValues.uploadSpeed)
      ? iniValues.uploadSpeed
      : "460800";

  const defaultBootloaderOffset =
    chip === "esp32" || chip === "esp32s2"
      ? "0x1000"
      : chip === "esp32p4" || chip === "esp32c5"
        ? "0x2000"
        : "0x0";
  const bootloaderOffset =
    typeof flasherArgs?.bootloader?.offset === "string"
      ? flasherArgs.bootloader.offset
      : defaultBootloaderOffset;
  const partitionTableOffset =
    typeof flasherArgs?.["partition-table"]?.offset === "string"
      ? flasherArgs["partition-table"].offset
      : "0x8000";

  let appOffset =
    typeof flasherArgs?.app?.offset === "string"
      ? flasherArgs.app.offset
      : "0x10000";
  let otaDataOffset: string | undefined;

  const partitionsBinPath = path.join(buildDir, "partitions.bin");
  if (fs.existsSync(partitionsBinPath)) {
    try {
      const tableOffsetNum = Number(partitionTableOffset);
      const parts = parseEspPartitionBinary(fs.readFileSync(partitionsBinPath), {
        tableOffset: Number.isSafeInteger(tableOffsetNum)
          ? tableOffsetNum
          : 0x8000,
      });
      const otaPart = parts.find((p) => p.type === 1 && p.subtype === 0);
      if (otaPart) {
        otaDataOffset = `0x${otaPart.offset.toString(16)}`;
      }
      const primaryApp =
        parts.find((p) => p.type === 0 && (p.subtype === 0 || p.subtype === 0x10)) ??
        parts.find((p) => p.type === 0);
      if (primaryApp) {
        appOffset = `0x${primaryApp.offset.toString(16)}`;
      }
    } catch {
      // Keep default/flasher_args offsets if partitions.bin cannot be parsed
    }
  }

  const segments: EspFlashSegment[] = [];
  if (!input.appOnly) {
    const bootloaderBinPath = path.join(buildDir, "bootloader.bin");
    if (fs.existsSync(bootloaderBinPath)) {
      segments.push({
        offset: bootloaderOffset,
        filePath: bootloaderBinPath,
        label: "bootloader",
      });
    }

    if (fs.existsSync(partitionsBinPath)) {
      segments.push({
        offset: partitionTableOffset,
        filePath: partitionsBinPath,
        label: "partitions",
      });
    }

    if (otaDataOffset) {
      const otaCandidates = [
        path.join(buildDir, "ota_data_initial.bin"),
        path.join(
          coreDir,
          "packages",
          "framework-arduinoespressif32",
          "tools",
          "partitions",
          "boot_app0.bin",
        ),
      ];
      const otaFile = otaCandidates.find((candidate) => fs.existsSync(candidate));
      if (otaFile) {
        segments.push({
          offset: otaDataOffset,
          filePath: otaFile,
          label: "otadata",
        });
      }
    }
  }

  segments.push({
    offset: appOffset,
    filePath: firmwareBinPath,
    label: "app",
  });

  return {
    pythonPath: tooling.pythonPath,
    esptoolPath: tooling.esptoolPath,
    chip,
    baud,
    beforeReset,
    afterReset,
    flashMode,
    flashFreq,
    flashSize: "detect",
    segments,
    firmwareBinPath,
  };
}

/**
 * Checks whether a POSIX device path is a live character device, or finds a
 * unique sibling matching the same USB modem/serial prefix when the OS suffix
 * shifts during rapid re-enumeration.
 */
function probePosixSerialPort(
  normalizedPort: string,
  devDir: string,
  statSync: (target: string) => { isCharacterDevice(): boolean },
  readdirSync: (dir: string) => string[],
): string | null {
  try {
    if (statSync(normalizedPort).isCharacterDevice()) {
      return normalizedPort;
    }
  } catch {
    // Port momentarily absent; inspect /dev for shifted suffix if USB modem/ACM
  }

  const match =
    /^\/dev\/(cu\.usbmodem|tty\.usbmodem|ttyACM|ttyUSB)/u.exec(normalizedPort);
  if (!match) return null;

  const prefix = match[1];
  try {
    const entries = readdirSync(devDir).filter(
      (name) => name.startsWith(prefix) && !NOISE_PORT_HINT.test(name),
    );
    const validCandidates: string[] = [];
    for (const name of entries) {
      const full = path.posix.join(devDir, name);
      try {
        if (statSync(full).isCharacterDevice()) {
          validCandidates.push(full);
        }
      } catch {
        // Ignore transient entries disappearing mid-scan
      }
    }
    if (validCandidates.length === 1) {
      return validCandidates[0];
    }
  } catch {
    // Directory read failed
  }

  return null;
}

/**
 * Polls `/dev` at 25 ms intervals until the target serial character device
 * enumerates (catching native USB boards inside tight boot loops).
 *
 * @param requestedPort - Target serial port path.
 * @param timeoutMs - Maximum wait duration in milliseconds.
 * @param options - Optional polling interval and filesystem hooks.
 * @returns The enumerated serial port path (which may reflect a shifted USB suffix).
 */
export async function waitForBootloopPort(
  requestedPort: string,
  timeoutMs: number,
  options: WaitForBootloopPortOptions = {},
): Promise<string> {
  const normalizedPort = normalizePort(requestedPort);
  if (
    /^COM[1-9][0-9]*$/i.test(normalizedPort) ||
    normalizedPort.startsWith("\\\\.\\")
  ) {
    return normalizedPort;
  }

  const pollIntervalMs = options.pollIntervalMs ?? DEFAULT_PORT_POLL_INTERVAL_MS;
  const devDir = options.devDir ?? "/dev";
  const statSync = options.statSync ?? ((target: string) => fs.statSync(target));
  const readdirSync = options.readdirSync ?? ((dir: string) => fs.readdirSync(dir));
  const sleep = options.sleep ?? defaultSleep;

  const immediate = probePosixSerialPort(
    normalizedPort,
    devDir,
    statSync,
    readdirSync,
  );
  if (immediate) return immediate;

  if (timeoutMs <= 0) {
    throw new PlatformIOError(
      `Serial port ${normalizedPort} is not available.`,
      "SERIAL_ENDPOINT_UNAVAILABLE",
      { port: normalizedPort },
    );
  }

  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const remaining = deadline - Date.now();
    await sleep(Math.min(pollIntervalMs, Math.max(1, remaining)));
    const found = probePosixSerialPort(
      normalizedPort,
      devDir,
      statSync,
      readdirSync,
    );
    if (found) return found;
  }

  throw new PlatformIOError(
    `Timed out after ${timeoutMs}ms waiting for serial port ${normalizedPort} to enumerate.`,
    "SERIAL_ENDPOINT_UNAVAILABLE",
    { port: normalizedPort, timeoutMs },
  );
}

/** Updates the `latest-upload.log` pointer without throwing on platform symlink limits. */
function updateLatestUploadLogPointer(logFile: string, latestLog: string): void {
  try {
    if (fs.existsSync(latestLog)) fs.unlinkSync(latestLog);
  } catch {}
  try {
    fs.symlinkSync(logFile, latestLog);
    return;
  } catch {}
  try {
    fs.linkSync(logFile, latestLog);
  } catch {}
}

/**
 * Executes a direct `esptool.py write-flash` upload with spooled logging,
 * device custody tracking, and a 25 ms bootloop-catch retry loop.
 *
 * @param plan - Resolved `EspDirectUploadPlan`.
 * @param options - Execution parameters including port and retry timeout.
 * @returns Completion exit code, bounded log tail, log path, port, and attempt count.
 */
export async function executeEspDirectUpload(
  plan: EspDirectUploadPlan,
  options: ExecuteEspDirectUploadOptions,
): Promise<ExecuteEspDirectUploadResult> {
  const { logFile, latestLog } = rotateSpoolerStreams(
    "upload",
    options.projectDir,
  );
  updateLatestUploadLogPointer(logFile, latestLog);

  const retryBudgetMs =
    options.bootloopRetryTimeoutMs ?? DEFAULT_BOOTLOOP_RETRY_TIMEOUT_MS;
  const connectAttempts = retryBudgetMs > 0 ? "3" : "7";
  const processTimeoutMs = options.timeoutMs ?? DEFAULT_ESPTOOL_TIMEOUT_MS;

  const spawnFn = options.spawnProcess ?? spawn;
  const waitPortFn = options.waitPort ?? waitForBootloopPort;
  const acquireCustodyFn =
    options.acquireCustody ??
    ((port: string) => acquireProcessDeviceCustody(port));
  const sleepFn = options.sleep ?? defaultSleep;

  const ctx = mcpContext.getStore();
  const commandId =
    options.rootCommandId || ctx?.activityId || crypto.randomUUID();
  const taskId = crypto.randomUUID();

  await registerCommand(
    {
      id: commandId,
      commandDesc: `Direct esptool upload (${plan.chip})`,
      timestamp: Date.now(),
      status: "running",
      tasks: [
        {
          taskId,
          type: "upload",
          status: "running",
          logPaths: [logFile],
          commandDesc: `${path.basename(plan.pythonPath)} ${path.basename(plan.esptoolPath)} --chip ${plan.chip} --port ${options.port} write-flash`,
        },
      ],
    },
    options.projectDir,
  ).catch((e) => {
    void logDiagnostic(
      `[DirectUpload] Registry fail: ${e instanceof Error ? e.message : String(e)}`,
      options.projectDir,
    );
  });

  const outFd = fs.openSync(logFile, "a");
  const deadline = Date.now() + retryBudgetMs;
  let currentPort = normalizePort(options.port);
  let effectivePort = currentPort;
  let lastExitCode = 1;
  let attempts = 0;
  let cleanupPending = false;

  const writeLogHeader = (text: string) => {
    try {
      fs.writeSync(outFd, text);
    } catch {}
  };

  try {
    for (;;) {
      attempts++;
      const remainingBudget =
        attempts === 1 ? retryBudgetMs : Math.max(0, deadline - Date.now());

      effectivePort = await waitPortFn(currentPort, remainingBudget);
      currentPort = effectivePort;

      const argv = [
        plan.esptoolPath,
        "--chip",
        plan.chip,
        "--port",
        effectivePort,
        "--baud",
        plan.baud,
        "--before",
        plan.beforeReset,
        "--after",
        plan.afterReset,
        "--connect-attempts",
        connectAttempts,
        "write-flash",
        "-z",
        "--flash-mode",
        plan.flashMode,
        "--flash-freq",
        plan.flashFreq,
        "--flash-size",
        plan.flashSize,
        ...plan.segments.flatMap((segment) => [segment.offset, segment.filePath]),
      ];

      writeLogHeader(
        `[DirectUpload] Attempt ${attempts}: ${plan.pythonPath} ${argv.join(" ")}\n`,
      );

      let custody: ProcessDeviceCustody | undefined;
      try {
        custody = acquireCustodyFn(effectivePort);
        await custody.prepareSpawn();
      } catch (error) {
        try {
          custody?.releaseAfterExit();
        } catch {}
        if (
          error instanceof PlatformIOError &&
          (error.code === "SERIAL_ENDPOINT_UNAVAILABLE" ||
            error.code === "SERIAL_ENDPOINT_CHANGED") &&
          retryBudgetMs > 0 &&
          Date.now() < deadline
        ) {
          writeLogHeader(
            `[Bootloop Fast-Catch] Port ${effectivePort} vanished before spawn; polling 25ms...\n`,
          );
          await sleepFn(DEFAULT_PORT_POLL_INTERVAL_MS);
          continue;
        }
        throw error;
      }

      let attemptOutput = "";
      let proc: ChildProcess;
      try {
        proc = spawnFn(plan.pythonPath, argv, {
          cwd: options.projectDir,
          shell: false,
          detached: false,
          stdio: ["ignore", "pipe", "pipe"],
        });
      } catch (error) {
        custody.releaseAfterExit();
        throw error;
      }

      const captureChunk = (chunk: Buffer | string) => {
        const text = typeof chunk === "string" ? chunk : chunk.toString("utf8");
        attemptOutput += text;
        if (attemptOutput.length > 512 * 1024) {
          attemptOutput = attemptOutput.slice(-512 * 1024);
        }
        writeLogHeader(text);
      };
      proc.stdout?.on("data", captureChunk);
      proc.stderr?.on("data", captureChunk);

      try {
        lastExitCode = await waitForOwnedProcess(proc, processTimeoutMs, 1000);
      } catch (error) {
        cleanupPending =
          !(error instanceof PlatformIOError) ||
          error.context?.cleanupPending !== false;
        if (!cleanupPending) {
          custody.releaseAfterExit();
        }
        throw error;
      }

      custody.releaseAfterExit();

      if (lastExitCode === 0) {
        break;
      }

      if (
        retryBudgetMs > 0 &&
        Date.now() < deadline &&
        TRANSIENT_CONNECT_ERROR.test(attemptOutput)
      ) {
        writeLogHeader(
          `[Bootloop Fast-Catch] Attempt ${attempts} connection interrupted; polling 25ms for ${currentPort} re-enumeration...\n`,
        );
        await sleepFn(DEFAULT_PORT_POLL_INTERVAL_MS);
        continue;
      }

      break;
    }

    await updateTaskStatus(
      commandId,
      taskId,
      {
        status: lastExitCode === 0 ? "success" : "error",
        exitCode: lastExitCode,
      },
      options.projectDir,
    ).catch(() => {});

    if (lastExitCode === 0 && options.onSuccess) {
      try {
        await options.onSuccess(effectivePort);
      } catch (e) {
        console.error(
          `[DirectUpload Diagnostic] onSuccess hook failed: ${e instanceof Error ? e.message : String(e)}`,
        );
      }
    }

    let finalOutput = "";
    try {
      const lines = await tailFileBounded(logFile, 512 * 1024);
      finalOutput = lines.slice(-150).join("\n");
    } catch (e) {
      finalOutput = `[DirectUpload Fetch Error] Could not parse log ending: ${e instanceof Error ? e.message : String(e)}`;
    }

    return {
      exitCode: lastExitCode,
      finalOutput,
      fullLogPath: logFile,
      effectivePort,
      attempts,
    };
  } catch (error) {
    await updateTaskStatus(
      commandId,
      taskId,
      {
        status: "error",
        error: error instanceof Error ? error.message : String(error),
      },
      options.projectDir,
    ).catch(() => {});
    if (error instanceof PlatformIOError) {
      throw new PlatformIOError(error.message, error.code, {
        ...error.context,
        cleanupPending,
        fullLogPath: logFile,
      });
    }
    throw error;
  } finally {
    try {
      fs.closeSync(outFd);
    } catch {}
    if (!cleanupPending) {
      releaseClaimBestEffort(options.port);
    }
  }
}
