/**
 * Core firmware flashing orchestrator.
 *
 * Provides:
 * - uploadFirmwareCore: Coordinates write-target resolution, hardware locking, and flashing.
 */

import { uploadFirmware } from "../tools/upload.js";
import type { UploadResult } from "../types.js";
import { hardwareLockManager } from "../utils/lock-manager.js";
import type { EspBeforeResetMode } from "./esp-direct-upload.js";
import { loadEffectivePolicyState } from "./policy/load-policy.js";
import {
  normalizePort,
  resolveWriteTarget,
  type TargetBinding,
} from "./target-resolution.js";

export type UploadFirmwareCoreInput = {
  projectDir: string;
  port?: string;
  environment?: string;
  verbose?: boolean;
  background?: boolean;
  startMonitorAfter?: boolean;
  sessionId?: string;
  targetBinding?: TargetBinding;
  maxRunDurationSeconds?: number;
  noBuild?: boolean;
  appOnly?: boolean;
  beforeReset?: EspBeforeResetMode;
  bootloopRetryTimeoutMs?: number;
};

/**
 * Resolves the write target, manages lock custody, and executes firmware upload.
 *
 * @param input - Upload configuration including project directory, optional port, and environment.
 * @returns Upload result.
 */
export async function uploadFirmwareCore(
  input: UploadFirmwareCoreInput,
): Promise<UploadResult> {
  let target: { port: string; environment: string };
  const policyState = await loadEffectivePolicyState(input.projectDir);
  if (
    policyState.profile === "standalone" &&
    !input.targetBinding &&
    input.environment?.trim() &&
    input.port?.trim()
  ) {
    // Standalone mode may skip resolution only when no target binding needs
    // revalidation. Normalize explicit ports for macOS /dev/tty.* paths.
    target = {
      port: normalizePort(input.port.trim()),
      environment: input.environment.trim(),
    };
  } else {
    target = await resolveWriteTarget(input);
  }

  const hasDirectOptions =
    input.noBuild !== undefined ||
    input.appOnly !== undefined ||
    input.beforeReset !== undefined ||
    input.bootloopRetryTimeoutMs !== undefined;

  const executeTask = () =>
    hasDirectOptions
      ? uploadFirmware(
          input.projectDir,
          target.port,
          target.environment,
          input.verbose,
          input.background,
          input.startMonitorAfter,
          input.maxRunDurationSeconds,
          {
            noBuild: input.noBuild,
            appOnly: input.appOnly,
            beforeReset: input.beforeReset,
            bootloopRetryTimeoutMs: input.bootloopRetryTimeoutMs,
          },
        )
      : uploadFirmware(
          input.projectDir,
          target.port,
          target.environment,
          input.verbose,
          input.background,
          input.startMonitorAfter,
          input.maxRunDurationSeconds,
        );

  if (input.sessionId) {
    hardwareLockManager.requireLock(input.sessionId);
    return executeTask();
  }

  return hardwareLockManager.withImplicitLock(executeTask);
}
