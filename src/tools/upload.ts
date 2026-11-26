/**
 * Firmware Upload Tools
 * Firmware upload operations and sequencing tools.
 *
 * Provides:
 * - uploadFirmware: Targets serial devices and drops compiled hex/bin.
 * - uploadAndMonitor: Drops firmware and attaches realtime observer.
 * - buildAndUpload: Compiles and dispatches binaries.
 */

import crypto from "node:crypto";
import { mcpContext } from "../utils/mcp-context.js";
import { executeWithSpooling } from "../utils/spooler.js";
import type { UploadResult } from "../types.js";
import { startMonitor } from "./monitor.js";
import {
  validateProjectPath,
  validateEnvironmentName,
  validateSerialPort,
} from "../utils/validation.js";

import { UploadError, PlatformIOError } from "../utils/errors.js";
import { parseStderrErrors } from "../utils/errors.js";
import { stopMonitor } from "./monitor.js";
import { buildProject } from "./build.js";
import { portSemaphoreManager } from "../utils/semaphore.js";
import { logDiagnostic } from "../utils/logger.js";
import {
  findFirmwareArtifact,
  lookupBuildCache,
  writeCache,
} from "../utils/build-cache.js";
import { redactSecretsInText } from "../core/policy/redact.js";
import { diagnoseUploadLog } from "../core/diagnostics/upload-diagnostics.js";
import {
  executeEspDirectUpload,
  isEspressif32Environment,
  resolveEspDirectUploadPlan,
  type EspBeforeResetMode,
  type EspDirectUploadPlan,
} from "../core/esp-direct-upload.js";

/**
 * Uploads a SPIFFS/LittleFS filesystem image to a target device.
 *
 * @param projectDir - Validated project directory root.
 * @param port - Target COM port or undefined to autodetect.
 * @param environment - Optional specific environment target.
 * @param verbose - If true, captures complete output without truncation.
 * @param background - Executes asynchronously in the background.
 * @returns The structured UploadResult containing success flag, port, and standard output/errors.
 */
export async function uploadFilesystem(
  projectDir: string,
  port?: string,
  environment?: string,
  verbose?: boolean,
  background?: boolean,
  startMonitorAfter?: boolean,
  maxRunDurationSeconds?: number,
): Promise<UploadResult> {
  const rootCommandId =
    mcpContext.getStore()?.activityId || crypto.randomUUID();
  const validatedPath = validateProjectPath(projectDir);

  if (environment && !validateEnvironmentName(environment)) {
    throw new UploadError(`Invalid environment name: ${environment}`, {
      environment,
    });
  }

  if (port && !validateSerialPort(port)) {
    throw new UploadError(`Invalid serial port: ${port}`, { port });
  }

  try {
    let activePort = port;
    let hwid: string | undefined;
    const { getFirstDevice, findDeviceByPort, waitForDeviceByHwid } =
      await import("./devices.js");

    if (!activePort) {
      const device = await getFirstDevice();
      if (!device)
        throw new PlatformIOError(
          "No serial devices detected for upload.",
          "PORT_NOT_FOUND",
        );
      activePort = device.port;
      hwid = device.hwid;
    } else {
      const device = await findDeviceByPort(activePort);
      hwid = device?.hwid;
    }

    const uploadArgs: string[] = ["run", "--target", "uploadfs"];
    if (environment) uploadArgs.push("--environment", environment);
    uploadArgs.push("--upload-port", activePort);

    await stopMonitor(activePort, projectDir);
    portSemaphoreManager.claimPort(activePort, "Filesystem Upload");

    const uploadResult = await executeWithSpooling("run", uploadArgs.slice(1), {
      cwd: validatedPath,
      projectDir: validatedPath,
      timeout: maxRunDurationSeconds
        ? maxRunDurationSeconds * 1000
        : background
          ? 3600000
          : 600000,
      background,
      activePort,
      rootCommandId,
      artifactType: "upload",
      onSuccess: startMonitorAfter
        ? async () => {
            if (hwid) {
              const newPort = await waitForDeviceByHwid(hwid, 10000, (msg) =>
                console.error(msg.trim()),
              );
              if (newPort) {
                await startMonitor(
                  newPort,
                  undefined,
                  validatedPath,
                  environment,
                  rootCommandId,
                );
                return;
              }
            }

            console.error(
              "[Spooler Diagnostic] Auto-monitor skipped: the uploaded device could not be uniquely identified. Select its port explicitly.",
            );
          }
        : undefined,
    });

    if ("status" in uploadResult) {
      return uploadResult as unknown as UploadResult;
    }

    const uploadSuccess = uploadResult.exitCode === 0;
    const safeOutput = redactSecretsInText(uploadResult.finalOutput);
    const diagnostic = diagnoseUploadLog(safeOutput, {
      rawLogPath: uploadResult.fullLogPath,
      success: uploadSuccess,
    });

    return {
      success: uploadSuccess,
      port: activePort,
      output: uploadSuccess && !verbose ? undefined : safeOutput,
      errors: uploadSuccess ? undefined : parseStderrErrors(safeOutput),
      rawLogPath: uploadResult.fullLogPath,
      diagnostic,
    };
  } catch (error) {
    if (error instanceof PlatformIOError) throw error;
    throw new UploadError(`Failed to upload filesystem: ${error}`, {
      projectDir,
      port,
      environment,
    });
  }
}

/**
 * Uploads a compiled firmware binary to a target device.
 *
 * @param projectDir - Validated project directory root.
 * @param port - Target COM port or undefined to autodetect.
 * @param environment - Optional specific environment target.
 * @param verbose - If true, captures complete output without truncation.
 * @param background - Executes asynchronously in the background.
 * @returns The structured UploadResult containing success flag, port, and standard output/errors.
 */
/** Optional direct-upload and bootloop fast-catch settings for `uploadFirmware`. */
export interface UploadFirmwareOptions {
  /** Skip building (`pio run`) and flash existing compiled binaries directly. */
  noBuild?: boolean;
  /** On direct ESP32 uploads, flash only the application binary (`0x10000`). */
  appOnly?: boolean;
  /** Override `esptool --before` reset strategy. */
  beforeReset?: EspBeforeResetMode;
  /** Fast-catch polling & retry window (ms) for boot-looping native USB boards. */
  bootloopRetryTimeoutMs?: number;
}

/** Shapes foreground spooler or direct esptool output into a canonical `UploadResult`. */
function formatUploadResult(
  usedPort: string,
  exitCode: number,
  finalOutput: string,
  fullLogPath: string,
  verbose?: boolean,
): UploadResult {
  const uploadSuccess = exitCode === 0;
  const safeOutput = redactSecretsInText(finalOutput);
  const diagnostic = diagnoseUploadLog(safeOutput, {
    rawLogPath: fullLogPath,
    success: uploadSuccess,
  });

  return {
    success: uploadSuccess,
    port: usedPort,
    output: uploadSuccess && !verbose ? undefined : safeOutput,
    errors: uploadSuccess ? undefined : parseStderrErrors(safeOutput),
    rawLogPath: fullLogPath,
    diagnostic,
  };
}

export async function uploadFirmware(
  projectDir: string,
  port?: string,
  environment?: string,
  verbose?: boolean,
  background?: boolean,
  startMonitorAfter?: boolean,
  maxRunDurationSeconds?: number,
  options?: UploadFirmwareOptions,
): Promise<UploadResult> {
  const rootCommandId =
    mcpContext.getStore()?.activityId || crypto.randomUUID();
  const validatedPath = validateProjectPath(projectDir);

  if (environment && !validateEnvironmentName(environment)) {
    throw new UploadError(`Invalid environment name: ${environment}`, {
      environment,
    });
  }

  if (port && !validateSerialPort(port)) {
    throw new UploadError(`Invalid serial port: ${port}`, { port });
  }

  try {
    let activePort = port;
    let hwid: string | undefined;
    const { getFirstDevice, findDeviceByPort, waitForDeviceByHwid } =
      await import("./devices.js");

    if (!activePort) {
      const device = await getFirstDevice();
      if (!device)
        throw new PlatformIOError(
          "No serial devices detected for upload.",
          "PORT_NOT_FOUND",
        );
      activePort = device.port;
      hwid = device.hwid;
    } else if (startMonitorAfter) {
      const device = await findDeviceByPort(activePort);
      hwid = device?.hwid;
    }

    const runAutoMonitor = async (flashedPort: string) => {
      const resolvedHwid =
        hwid ?? (await findDeviceByPort(flashedPort))?.hwid;
      if (resolvedHwid) {
        const newPort = await waitForDeviceByHwid(resolvedHwid, 10000, (msg) =>
          console.error(msg.trim()),
        );
        if (newPort) {
          await startMonitor(
            newPort,
            undefined,
            validatedPath,
            environment,
            rootCommandId,
          );
          return;
        }
      }

      console.error(
        "[Spooler Diagnostic] Auto-monitor skipped: the uploaded device could not be uniquely identified. Select its port explicitly.",
      );
    };

    const envName = environment || "default";
    const uploadTimeoutMs = maxRunDurationSeconds
      ? maxRunDurationSeconds * 1000
      : undefined;

    const flashDirectly = async (plan: EspDirectUploadPlan) => {
      await stopMonitor(activePort!, projectDir);
      portSemaphoreManager.claimPort(activePort!, "Firmware Upload");
      const directResult = await executeEspDirectUpload(plan, {
        projectDir: validatedPath,
        environment: envName,
        port: activePort!,
        verbose,
        bootloopRetryTimeoutMs: options?.bootloopRetryTimeoutMs,
        timeoutMs: uploadTimeoutMs,
        rootCommandId,
        onSuccess: startMonitorAfter
          ? async (effectivePort) => {
              await runAutoMonitor(effectivePort);
            }
          : undefined,
      });
      return formatUploadResult(
        directResult.effectivePort,
        directResult.exitCode,
        directResult.finalOutput,
        directResult.fullLogPath,
        verbose,
      );
    };

    let cacheLookup: ReturnType<typeof lookupBuildCache> | undefined;
    if (!background) {
      // Case A: Explicit noBuild skips SCons completely and flashes existing artifacts.
      if (options?.noBuild === true) {
        const plan = resolveEspDirectUploadPlan({
          projectDir: validatedPath,
          environment: envName,
          appOnly: options.appOnly,
          beforeReset: options.beforeReset,
        });
        if (!plan) {
          throw new PlatformIOError(
            `Compiled ESP32 firmware artifacts were not found for environment '${envName}' under '.pio/build/'. Run a build first or omit 'noBuild'.`,
            "ARTIFACTS_NOT_FOUND",
            { projectDir: validatedPath, environment: envName },
          );
        }
        return await flashDirectly(plan);
      }

      // Case B: Warm cache hit on an ESP32 target bypasses SCons (~27s savings).
      cacheLookup = lookupBuildCache(validatedPath, envName);
      const isEspTarget = isEspressif32Environment(validatedPath, envName);
      if (cacheLookup.hit) {
        const plan = isEspTarget
          ? resolveEspDirectUploadPlan({
              projectDir: validatedPath,
              environment: envName,
              appOnly: options?.appOnly,
              beforeReset: options?.beforeReset,
            })
          : null;
        if (plan) {
          logDiagnostic(
            `[uploadFirmware] Warm build cache hit for ${validatedPath} (env=${envName}, hash=${cacheLookup.inputsHash.slice(0, 12)}…) — bypassing SCons and flashing via esptool.py`,
            validatedPath,
          );
          return await flashDirectly(plan);
        }
      }

      // Case C: Cold cache on ESP32 (or explicit direct-upload flags) runs buildProject once,
      // then flashes directly with esptool.py so SCons never executes twice.
      const hasExplicitDirectOptions =
        options?.appOnly !== undefined ||
        options?.beforeReset !== undefined ||
        options?.bootloopRetryTimeoutMs !== undefined;
      if (!cacheLookup.hit && (isEspTarget || hasExplicitDirectOptions)) {
        const buildResult = await buildProject(
          validatedPath,
          environment,
          verbose,
          false,
        );
        if (!buildResult.success) {
          return {
            success: false,
            port: activePort,
            output: buildResult.output,
            errors: buildResult.errors,
            rawLogPath: buildResult.rawLogPath,
            diagnostic: buildResult.diagnostic,
          };
        }
        const plan = resolveEspDirectUploadPlan({
          projectDir: validatedPath,
          environment: buildResult.environment || envName,
          appOnly: options?.appOnly,
          beforeReset: options?.beforeReset,
        });
        if (plan) {
          return await flashDirectly(plan);
        }
      }
    }

    // Case D: Fallback to standard `pio run --target upload` for non-ESP32 or background uploads.
    const uploadArgs: string[] = ["run", "--target", "upload"];
    if (environment) uploadArgs.push("--environment", environment);
    uploadArgs.push("--upload-port", activePort);

    await stopMonitor(activePort, projectDir);
    portSemaphoreManager.claimPort(activePort, "Firmware Upload");

    const uploadResult = await executeWithSpooling("run", uploadArgs.slice(1), {
      cwd: validatedPath,
      projectDir: validatedPath,
      timeout: maxRunDurationSeconds
        ? maxRunDurationSeconds * 1000
        : background
          ? 3600000
          : 600000,
      background,
      activePort,
      rootCommandId,
      artifactType: "upload",
      onSuccess: startMonitorAfter
        ? async () => {
            await runAutoMonitor(activePort!);
          }
        : undefined,
    });

    if ("status" in uploadResult) {
      return uploadResult as unknown as UploadResult;
    }

    if (uploadResult.exitCode === 0 && !cacheLookup?.hit) {
      const artifact = findFirmwareArtifact(validatedPath, envName);
      if (artifact) {
        const postUploadLookup = lookupBuildCache(validatedPath, envName);
        writeCache(validatedPath, {
          inputsHash: postUploadLookup.inputsHash,
          environment: envName,
          builtAtMs: Date.now(),
          firmwarePath: artifact,
        });
      }
    }

    return formatUploadResult(
      activePort,
      uploadResult.exitCode,
      uploadResult.finalOutput,
      uploadResult.fullLogPath,
      verbose,
    );
  } catch (error) {
    if (error instanceof PlatformIOError) throw error;
    throw new UploadError(`Failed to upload firmware: ${error}`, {
      projectDir,
      port,
      environment,
    });
  }
}

/**
 * Uploads firmware and sequentially initiates a monitor trace.
 *
 * @param projectDir - Validated project directory root.
 * @param port - Target COM port or undefined to autodetect.
 * @param environment - Optional specific environment target.
 * @param verbose - If true, captures complete output without truncation.
 * @param background - Executes asynchronously in the background.
 * @returns The structured UploadResult containing success flag, port, and standard output/errors.
 */
export async function uploadAndMonitor(
  projectDir: string,
  port?: string,
  environment?: string,
  verbose?: boolean,
  background?: boolean,
  startMonitorAfter?: boolean,
): Promise<UploadResult> {
  return uploadFirmware(
    projectDir,
    port,
    environment,
    verbose,
    background,
    startMonitorAfter,
  );
}

/**
 * Automates a complete compilation phase followed by a firmware upload.
 *
 * @param projectDir - Validated project directory root.
 * @param port - Target COM port or undefined to autodetect.
 * @param environment - Optional specific environment target.
 * @param verbose - If true, captures complete output without truncation.
 * @param background - Executes asynchronously in the background.
 * @returns The structured UploadResult containing success flag, port, and standard output/errors.
 */
export async function buildAndUpload(
  projectDir: string,
  port?: string,
  environment?: string,
  verbose?: boolean,
  background?: boolean,
  startMonitorAfter?: boolean,
): Promise<UploadResult> {
  return uploadFirmware(
    projectDir,
    port,
    environment,
    verbose,
    background,
    startMonitorAfter,
  );
}
