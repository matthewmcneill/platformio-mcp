/**
 * Antigravity MCP Tool Result & Ceiling Helpers
 * Constructs dual-payload MCP CallToolResult envelopes while guaranteeing that
 * structuredContent remains strictly under the 512 KB trajectory-safety ceiling
 * and contains no unredacted secrets.
 *
 * Provides:
 * - MAX_STRUCTURED_CONTENT_BYTES: Strict 512 KB byte ceiling constant.
 * - measureJsonBytes: Measures UTF-8 byte length of JSON-serialized values.
 * - enforceStructuredContentCeiling: Progressively truncates oversized payloads.
 * - buildAgyToolResult: Builds a validated CallToolResult envelope.
 * - buildAgyErrorResult: Normalizes and redacts errors into an MCP error result.
 * - redactUnknownSecrets: Recursively redacts secret patterns in arbitrary values.
 */

import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { redactSecretsInText } from "../core/policy/redact.js";
import { PlatformIOError } from "../utils/errors.js";

/** Maximum byte budget for structuredContent payloads (strictly < 512 KiB). */
export const MAX_STRUCTURED_CONTENT_BYTES = 512 * 1024;

// Priority order for progressive truncation when payloads exceed maxBytes.
const TRUNCATABLE_FIELDS = [
  "output",
  "logs",
  "lines",
  "frames",
  "symbols",
  "commands",
  "devices",
  "tasks",
  "text",
] as const;

// Fields that carry tail-heavy chronological logs (retain newest entries on slice).
const TAIL_PRIORITY_FIELDS = new Set<string>(["output", "logs", "lines"]);

// Fields preserved during fallback stripping before full envelope compaction.
const PRESERVED_ENVELOPE_KEYS = new Set<string>([
  "widget",
  "truncated",
  "originalBytes",
  "summary",
]);

/**
 * Options accepted by buildAgyToolResult to build an MCP CallToolResult.
 */
export interface BuildAgyToolResultOptions {
  widget?: string; // Optional UI widget identifier injected into structuredContent
  text: string; // Concise Markdown or text summary for LLM context
  structuredContent: Record<string, unknown>; // Typed payload consumed by UI widgets
  meta?: Record<string, unknown>; // Optional MCP _meta metadata attached to the result
  isError?: boolean; // Optional error indicator flag for failed executions
}

/**
 * Recursively redacts secret patterns across strings, arrays, objects, and errors.
 * Guards against circular object references cleanly.
 *
 * @param value - Arbitrary runtime value to redact.
 * @param seen - Internal WeakSet tracking visited objects to break cycles.
 * @returns Redacted copy safe for logging and MCP responses.
 */
export function redactUnknownSecrets(
  value: unknown,
  seen: WeakSet<object> = new WeakSet(),
): unknown {
  if (typeof value === "string") {
    return redactSecretsInText(value);
  }
  if (value === null || typeof value !== "object") {
    return value;
  }
  if (value instanceof Date) {
    return value.toISOString();
  }
  if (seen.has(value)) {
    return "[Circular]";
  }
  seen.add(value);

  if (Array.isArray(value)) {
    return value.map((item) => redactUnknownSecrets(item, seen));
  }

  if (value instanceof Error) {
    const errorRecord: Record<string, unknown> = {
      name: value.name,
      message: redactSecretsInText(value.message),
    };
    if (value instanceof PlatformIOError) {
      if (value.code !== undefined) {
        errorRecord.code = value.code;
      }
      if (value.context !== undefined) {
        errorRecord.context = redactUnknownSecrets(value.context, seen);
      }
    }
    return errorRecord;
  }

  const output: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (entry !== undefined) {
      output[key] = redactUnknownSecrets(entry, seen);
    }
  }
  return output;
}

/**
 * Measures the UTF-8 byte length of a value after JSON serialization.
 *
 * @param value - Value to measure.
 * @returns UTF-8 byte count, or 0 when JSON serialization produces undefined.
 */
export function measureJsonBytes(value: unknown): number {
  const serialized = JSON.stringify(value);
  if (serialized === undefined) {
    return 0;
  }
  return Buffer.byteLength(serialized, "utf8");
}

function shrinkFieldValue(fieldName: string, current: unknown): unknown {
  if (typeof current === "string") {
    if (current.length === 0) return current;
    if (current.length <= 64) return "";
    const keep = Math.floor(current.length / 2);
    if (TAIL_PRIORITY_FIELDS.has(fieldName)) {
      return `...[truncated]${current.slice(-Math.max(1, keep - 14))}`;
    }
    return `${current.slice(0, Math.max(1, keep - 3))}...`;
  }

  if (Array.isArray(current)) {
    if (current.length === 0) return current;
    if (current.length === 1) return [];
    const keep = Math.floor(current.length / 2);
    return TAIL_PRIORITY_FIELDS.has(fieldName)
      ? current.slice(-keep)
      : current.slice(0, keep);
  }

  return current;
}

function findLargestShrinkableField(
  record: Record<string, unknown>,
  candidates: readonly string[],
): string | undefined {
  let largestField: string | undefined;
  let largestBytes = -1;

  for (const field of candidates) {
    if (!Object.hasOwn(record, field)) continue;
    const val = record[field];
    const shrinkable =
      (typeof val === "string" && val.length > 0) ||
      (Array.isArray(val) && val.length > 0);
    if (!shrinkable) continue;
    const bytes = measureJsonBytes(val);
    if (bytes > largestBytes) {
      largestBytes = bytes;
      largestField = field;
    }
  }

  return largestField;
}

/**
 * Enforces a strict `< maxBytes` JSON byte ceiling on structuredContent payloads.
 * Progressively trims large known collection/text fields first and falls back to
 * a compact summary envelope if the payload still exceeds the budget.
 *
 * @param payload - Candidate structuredContent object.
 * @param maxBytes - Strict exclusive byte ceiling (defaults to 512 KiB).
 * @returns Payload guaranteed to serialize to strictly fewer than maxBytes UTF-8 bytes.
 */
export function enforceStructuredContentCeiling(
  payload: Record<string, unknown>,
  maxBytes: number = MAX_STRUCTURED_CONTENT_BYTES,
): Record<string, unknown> {
  if (!Number.isFinite(maxBytes) || maxBytes <= 0) {
    throw new PlatformIOError(
      `Invalid structuredContent byte ceiling: ${maxBytes}`,
      "INVALID_RESULT_CEILING",
    );
  }

  const originalBytes = measureJsonBytes(payload);
  if (originalBytes < maxBytes) {
    return payload;
  }

  const working: Record<string, unknown> = {
    ...payload,
    truncated: true,
    originalBytes,
  };

  for (let pass = 0; pass < 64 && measureJsonBytes(working) >= maxBytes; pass++) {
    const field = findLargestShrinkableField(working, TRUNCATABLE_FIELDS);
    if (!field) break;
    const nextValue = shrinkFieldValue(field, working[field]);
    if (measureJsonBytes(nextValue) >= measureJsonBytes(working[field])) {
      break;
    }
    working[field] = nextValue;
  }

  if (measureJsonBytes(working) < maxBytes) {
    return working;
  }

  // Fallback: shrink any remaining large string/array fields not in TRUNCATABLE_FIELDS.
  const otherKeys = Object.keys(working).filter(
    (key) => !PRESERVED_ENVELOPE_KEYS.has(key),
  );
  for (let pass = 0; pass < 64 && measureJsonBytes(working) >= maxBytes; pass++) {
    const field = findLargestShrinkableField(working, otherKeys);
    if (!field) break;
    const nextValue = shrinkFieldValue(field, working[field]);
    if (measureJsonBytes(nextValue) >= measureJsonBytes(working[field])) {
      break;
    }
    working[field] = nextValue;
  }

  if (measureJsonBytes(working) < maxBytes) {
    return working;
  }

  const widget =
    typeof payload.widget === "string" && payload.widget.length > 0
      ? payload.widget
      : undefined;
  let summary =
    typeof payload.summary === "string"
      ? payload.summary
      : typeof payload.message === "string"
        ? payload.message
        : `Structured payload (${originalBytes} bytes) exceeded the ${maxBytes} byte limit and was compacted.`;

  const buildEnvelope = (text: string): Record<string, unknown> => ({
    ...(widget ? { widget } : {}),
    truncated: true,
    originalBytes,
    summary: text,
  });

  while (summary.length > 0 && measureJsonBytes(buildEnvelope(summary)) >= maxBytes) {
    summary = summary.slice(0, Math.floor(summary.length / 2));
  }

  const compacted = buildEnvelope(summary);
  if (measureJsonBytes(compacted) < maxBytes) {
    return compacted;
  }

  const minimal: Record<string, unknown> = { truncated: true, originalBytes };
  if (measureJsonBytes(minimal) < maxBytes) {
    return minimal;
  }
  return { truncated: true };
}

/**
 * Builds an MCP CallToolResult with redacted text and ceiling-enforced structuredContent.
 *
 * @param options - Tool result components including text, structuredContent, widget, and meta.
 * @returns Validated CallToolResult ready for MCP transport serialization.
 */
export function buildAgyToolResult(
  options: BuildAgyToolResultOptions,
): CallToolResult {
  const safeText = redactSecretsInText(options.text);
  const redactedStructured = redactUnknownSecrets(
    options.structuredContent,
  ) as Record<string, unknown>;
  const mergedPayload: Record<string, unknown> =
    options.widget !== undefined && redactedStructured.widget === undefined
      ? { widget: options.widget, ...redactedStructured }
      : redactedStructured;

  const safeStructured = enforceStructuredContentCeiling(mergedPayload);

  return {
    content: [{ type: "text", text: safeText }],
    structuredContent: safeStructured,
    ...(options.isError !== undefined ? { isError: options.isError } : {}),
    ...(options.meta !== undefined ? { _meta: options.meta } : {}),
  };
}

/**
 * Formats an unknown error into a redacted, ceiling-safe MCP error CallToolResult.
 *
 * @param error - Thrown error or rejection value.
 * @param fallbackMessage - Default summary when the error carries no message.
 * @returns MCP CallToolResult with `isError: true` and structured error metadata.
 */
export function buildAgyErrorResult(
  error: unknown,
  fallbackMessage = "Tool execution failed.",
): CallToolResult {
  let code = "INTERNAL_ERROR";
  let rawMessage = fallbackMessage;
  let context: Record<string, unknown> | undefined;

  if (error instanceof PlatformIOError) {
    code = error.code ?? "PLATFORMIO_ERROR";
    rawMessage = error.message || fallbackMessage;
    context = error.context;
  } else if (error instanceof Error) {
    const errorCode = (error as { code?: unknown }).code;
    if (typeof errorCode === "string" && errorCode.length > 0) {
      code = errorCode;
    }
    rawMessage = error.message || fallbackMessage;
  } else if (error !== undefined && error !== null) {
    const str = String(error).trim();
    if (str.length > 0) {
      rawMessage = str;
    }
  }

  const safeMessage = redactSecretsInText(rawMessage);
  const safeContext = context
    ? (redactUnknownSecrets(context) as Record<string, unknown>)
    : undefined;

  return buildAgyToolResult({
    text: `[${code}] ${safeMessage}`,
    structuredContent: {
      success: false,
      code,
      message: safeMessage,
      ...(safeContext ? { context: safeContext } : {}),
    },
    isError: true,
  });
}
