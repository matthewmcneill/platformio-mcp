/**
 * Antigravity Isolated Tool Dispatcher
 * Executes Antigravity MCP tool handlers inside AsyncLocalStorage mcpContext,
 * validates workspace paths (rejecting filesystem root `/`), redacts secrets,
 * records command ledger entries, emits portalEvents activity, enforces fail-closed
 * silent-dispatch containment strictly for allowlisted app-only tools, and enforces
 * the < 512 KB structuredContent ceiling without touching legacy policy maps.
 *
 * Provides:
 * - APP_ONLY_SILENT_TOOLS: Strict allowlist of 7 app-only tools permitted to skip audit recording.
 * - DispatchAgyToolOptions: Execution flags for ledger/telemetry suppression.
 * - AgyExecutionContext: Context passed to tool handlers (activityId, projectDir).
 * - isSilentDispatchAllowed: Returns true only for allowlisted app-only tools.
 * - redactUnknownSecrets: Re-exported recursive secret redactor.
 * - normalizeAgyError: Normalizes arbitrary failures into redacted PlatformIOError.
 * - dispatchAgyTool: Unified wrapper for model-facing and app-only tool handlers.
 */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { portalEvents } from "../api/events.js";
import { redactSecretsInText } from "../core/policy/redact.js";
import { registerCommand, updateCommandStatus } from "../utils/command-registry.js";
import { PlatformIOError } from "../utils/errors.js";
import { mcpContext } from "../utils/mcp-context.js";
import { validateProjectPath } from "../utils/validation.js";
import {
  buildAgyErrorResult,
  enforceStructuredContentCeiling,
  redactUnknownSecrets,
} from "./result.js";

export { redactUnknownSecrets };

/**
 * Strict allowlist of app-only MCP tools permitted to suppress command history
 * recording and portalEvents activity emission during background UI polling.
 */
export const APP_ONLY_SILENT_TOOLS: ReadonlySet<string> = new Set([
  "pio_app_snapshot",
  "pio_app_poll_delta",
  "pio_app_read_log_tail",
  "pio_app_save_prefs",
  "pio_app_query_size_symbols",
  "pio_app_manage_workspaces",
  "pio_app_serial_poll",
]);

/**
 * Returns whether `toolName` is allowlisted to suppress command history and
 * activity telemetry via `{ recordCommand: false, emitActivity: false }`.
 *
 * @param toolName - Public or app-only MCP tool identifier.
 * @returns True strictly when `toolName` belongs to `APP_ONLY_SILENT_TOOLS`.
 */
export function isSilentDispatchAllowed(toolName: string): boolean {
  return APP_ONLY_SILENT_TOOLS.has(toolName);
}

/**
 * Execution options controlling ledger persistence and telemetry emission.
 * Only allowlisted app-only tools in `APP_ONLY_SILENT_TOOLS` may honor
 * `{ recordCommand: false, emitActivity: false }` to avoid mutating
 * command_history.json or triggering self-invalidating EventTracker loops.
 */
export interface DispatchAgyToolOptions {
  recordCommand?: boolean; // Whether to write command_history.json entries (default true)
  emitActivity?: boolean; // Whether to emit portalEvents activity/workspace events (default true)
  commandDesc?: string; // Optional human-readable description stored in command_history.json
  argsSummary?: Record<string, unknown>; // Optional raw args snapshot (redacted before logging)
  source?: "agent" | "dashboard"; // Source identity stored on CommandRecord (default "agent")
}

/**
 * Execution context passed to dispatched Antigravity tool handlers.
 */
export interface AgyExecutionContext {
  activityId: string; // Unique UUID assigned to this invocation
  projectDir?: string; // Validated non-root workspace directory if provided
}

/**
 * Normalizes any thrown error into a secret-redacted PlatformIOError.
 *
 * @param error - Raw error or rejection value.
 * @returns PlatformIOError with redacted message and context.
 */
export function normalizeAgyError(error: unknown): PlatformIOError {
  if (error instanceof PlatformIOError) {
    const safeContext = error.context
      ? (redactUnknownSecrets(error.context) as Record<string, unknown>)
      : undefined;
    return new PlatformIOError(
      redactSecretsInText(error.message),
      error.code ?? "PLATFORMIO_ERROR",
      safeContext,
    );
  }

  if (error instanceof Error) {
    const maybeCode = (error as { code?: unknown }).code;
    const code =
      typeof maybeCode === "string" && maybeCode.length > 0
        ? maybeCode
        : "INTERNAL_ERROR";
    return new PlatformIOError(
      redactSecretsInText(error.message || "Tool execution failed."),
      code,
    );
  }

  const fallback =
    error !== undefined && error !== null
      ? String(error)
      : "Tool execution failed.";
  return new PlatformIOError(redactSecretsInText(fallback), "INTERNAL_ERROR");
}

function validateNonRootProjectDir(projectDir: string): string {
  let validated: string;
  try {
    validated = validateProjectPath(projectDir);
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Invalid project directory.";
    throw new PlatformIOError(message, "INVALID_PROJECT_DIR", { projectDir });
  }

  const resolved = path.resolve(validated);
  if (resolved === path.parse(resolved).root) {
    throw new PlatformIOError(
      "Filesystem root directory is not allowed as projectDir.",
      "INVALID_PROJECT_DIR",
      { projectDir: resolved },
    );
  }

  return validated;
}

function sanitizeToolResult(result: CallToolResult): CallToolResult {
  const sanitizedContent = result.content.map((block) => {
    if (block.type === "text") {
      return { ...block, text: redactSecretsInText(block.text) };
    }
    return block;
  });

  if (result.structuredContent !== undefined) {
    const redactedStructured = redactUnknownSecrets(
      result.structuredContent,
    ) as Record<string, unknown>;
    return {
      ...result,
      content: sanitizedContent,
      structuredContent: enforceStructuredContentCeiling(redactedStructured),
    };
  }

  return {
    ...result,
    content: sanitizedContent,
  };
}

function extractLedgerSummary(result: CallToolResult): Record<string, unknown> {
  const firstText = result.content.find((block) => block.type === "text");
  const textPreview =
    firstText && firstText.type === "text"
      ? firstText.text.slice(0, 1024)
      : undefined;

  return {
    success: result.isError !== true,
    ...(textPreview ? { summary: textPreview } : {}),
  };
}

/**
 * Validates optional projectDir, establishes mcpContext, records optional
 * command/telemetry lifecycle events, redacts secrets, and enforces the
 * `< 512 KB` structuredContent ceiling on every Antigravity tool invocation.
 *
 * @param toolName - Public or app-only MCP tool identifier.
 * @param projectDir - Optional workspace path validated before execution.
 * @param handler - Async tool implementation receiving AgyExecutionContext.
 * @param opts - Optional flags controlling ledger recording and telemetry emission.
 * @returns Sanitized CallToolResult (errors are normalized into `isError: true` results).
 */
export async function dispatchAgyTool(
  toolName: string,
  projectDir: string | undefined,
  handler: (context: AgyExecutionContext) => Promise<CallToolResult>,
  opts?: DispatchAgyToolOptions,
): Promise<CallToolResult> {
  const activityId = crypto.randomUUID();
  const silentAllowed = isSilentDispatchAllowed(toolName);
  const recordCommand = !(opts?.recordCommand === false && silentAllowed);
  const emitActivity = !(opts?.emitActivity === false && silentAllowed);

  let validatedDir: string | undefined;
  let ledgerDir: string | undefined;
  let commandRegistered = false;
  let safeArgs: Record<string, unknown> = {};

  try {
    if (projectDir !== undefined) {
      validatedDir = validateNonRootProjectDir(projectDir);
    }

    safeArgs = redactUnknownSecrets(
      opts?.argsSummary ?? (validatedDir ? { projectDir: validatedDir } : {}),
    ) as Record<string, unknown>;

    ledgerDir =
      validatedDir && fs.existsSync(validatedDir) ? validatedDir : undefined;

    if (recordCommand) {
      try {
        await registerCommand(
          {
            id: activityId,
            commandDesc: redactSecretsInText(
              opts?.commandDesc ?? `MCP Tool: ${toolName}`,
            ),
            timestamp: Date.now(),
            status: "running",
            tasks: [],
            mcpToolName: toolName,
            mcpRequest: safeArgs,
            source: opts?.source ?? "agent",
          },
          ledgerDir,
        );
        commandRegistered = true;
      } catch {
        // Ledger recording is best-effort and must not block tool execution.
      }
    }

    if (emitActivity) {
      try {
        void portalEvents
          .emitActivity(toolName, safeArgs, "running", activityId)
          .catch(() => {});
        if (validatedDir && fs.existsSync(validatedDir)) {
          portalEvents.emitWorkspaceState(validatedDir);
        }
      } catch {
        // Telemetry emission is best-effort.
      }
    }

    const rawResult = recordCommand
      ? await mcpContext.run(
          { activityId, targetProjectDir: validatedDir },
          () => handler({ activityId, projectDir: validatedDir }),
        )
      : await mcpContext.exit(() =>
          handler({ activityId, projectDir: validatedDir }),
        );
    const finalResult = sanitizeToolResult(rawResult);
    const failed = finalResult.isError === true;

    if (commandRegistered) {
      try {
        const firstText = finalResult.content.find(
          (block) => block.type === "text",
        );
        const errorText =
          failed && firstText && firstText.type === "text"
            ? firstText.text
            : undefined;
        await updateCommandStatus(
          activityId,
          {
            status: failed ? "error" : "success",
            mcpResponse: extractLedgerSummary(finalResult),
            ...(errorText ? { error: errorText } : {}),
          },
          ledgerDir,
        );
      } catch {
        // Best-effort completion update.
      }
    }

    if (emitActivity) {
      try {
        void portalEvents
          .emitActivity(
            toolName,
            safeArgs,
            failed ? "error" : "success",
            activityId,
          )
          .catch(() => {});
      } catch {
        // Best-effort telemetry emission.
      }
    }

    return finalResult;
  } catch (error) {
    const normalized = normalizeAgyError(error);

    if (commandRegistered) {
      try {
        await updateCommandStatus(
          activityId,
          {
            status: "error",
            error: normalized.message,
            mcpResponse: {
              success: false,
              code: normalized.code,
              summary: normalized.message,
            },
          },
          ledgerDir,
        );
      } catch {
        // Best-effort error status update.
      }
    }

    if (emitActivity) {
      try {
        void portalEvents
          .emitActivity(toolName, safeArgs, "error", activityId)
          .catch(() => {});
      } catch {
        // Best-effort telemetry emission.
      }
    }

    return buildAgyErrorResult(normalized);
  }
}
