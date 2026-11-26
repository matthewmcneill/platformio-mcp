/**
 * XSS-Safe Pure React ANSI SGR Log Renderer
 * Parses terminal output containing ANSI SGR color/style escapes, `\r\n` line endings,
 * and standalone `\r` progress overwrites into React `<span>` nodes without ever using
 * raw HTML injection or HTML parsing.
 *
 * Provides:
 * - AnsiSpan: Parsed styled text run within a single logical log line.
 * - AnsiLine: Parsed logical log line composed of {@link AnsiSpan} runs.
 * - SafeAnsiLogProps: Component props for `<SafeAnsiLog />`.
 * - parseAnsiLines: Pure parser converting raw ANSI text into styled lines.
 * - SafeAnsiLog: Accessible React `<pre>` log viewer component.
 */

import type { JSX } from "react";

/**
 * Single contiguous styled run inside a parsed ANSI log line.
 */
export interface AnsiSpan {
  text: string; // Literal escaped-by-React text content
  classes: string[]; // CSS class names (`agy-ansi-*`) for active SGR attributes
}

/**
 * Logical rendered log line after `\r\n` normalization and `\r` progress overwrite.
 */
export interface AnsiLine {
  spans: AnsiSpan[]; // Ordered styled text spans forming the line
}

/**
 * Props accepted by {@link SafeAnsiLog}.
 */
export interface SafeAnsiLogProps {
  text: string; // Raw ANSI terminal text to parse and render safely
  maxLines?: number; // Optional tail line cap (keeps last N lines when exceeded)
  className?: string; // Optional extra CSS class on the outer <pre> element
  emptyLabel?: string; // Optional placeholder shown when text produces zero lines
}

interface SgrStyleState {
  bold: boolean;
  dim: boolean;
  italic: boolean;
  underline: boolean;
  fg: string | null;
  bg: string | null;
}

const STANDARD_COLORS = [
  "black",
  "red",
  "green",
  "yellow",
  "blue",
  "magenta",
  "cyan",
  "white",
] as const;

// eslint-disable-next-line no-control-regex
const OSC_SEQUENCE_RE = /\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g;
// eslint-disable-next-line no-control-regex
const DCS_PM_APC_RE = /\x1b[PX^_][\s\S]*?\x1b\\/g;
// eslint-disable-next-line no-control-regex
const NON_SGR_CSI_RE = /\x1b\[[0-9;?]*[@-ln-~]/g;
// eslint-disable-next-line no-control-regex
const OTHER_ESC_RE = /\x1b(?!\[[0-9;]*m)[ -/]*[@-~]?/g;
// eslint-disable-next-line no-control-regex
const UNSAFE_CONTROL_RE = /[\x00-\x08\x0b\x0c\x0e-\x1a\x1c-\x1f\x7f]/g;
// eslint-disable-next-line no-control-regex
const SGR_TOKEN_RE = /\x1b\[([0-9;]*)m/g;

function createDefaultStyle(): SgrStyleState {
  return {
    bold: false,
    dim: false,
    italic: false,
    underline: false,
    fg: null,
    bg: null,
  };
}

function styleToClasses(style: SgrStyleState): string[] {
  const classes: string[] = [];
  if (style.bold) classes.push("agy-ansi-bold");
  if (style.dim) classes.push("agy-ansi-dim");
  if (style.italic) classes.push("agy-ansi-italic");
  if (style.underline) classes.push("agy-ansi-underline");
  if (style.fg) classes.push(style.fg);
  if (style.bg) classes.push(style.bg);
  return classes;
}

function applySgrCodes(style: SgrStyleState, rawParams: string): SgrStyleState {
  const next: SgrStyleState = { ...style };
  const codes =
    rawParams.length === 0
      ? [0]
      : rawParams.split(";").map((part) => (part === "" ? 0 : Number(part)));

  for (let i = 0; i < codes.length; i += 1) {
    const code = codes[i];
    if (!Number.isFinite(code)) {
      continue;
    }

    if (code === 0) {
      next.bold = false;
      next.dim = false;
      next.italic = false;
      next.underline = false;
      next.fg = null;
      next.bg = null;
    } else if (code === 1) {
      next.bold = true;
    } else if (code === 2) {
      next.dim = true;
    } else if (code === 3) {
      next.italic = true;
    } else if (code === 4) {
      next.underline = true;
    } else if (code === 22) {
      next.bold = false;
      next.dim = false;
    } else if (code === 23) {
      next.italic = false;
    } else if (code === 24) {
      next.underline = false;
    } else if (code >= 30 && code <= 37) {
      next.fg = `agy-ansi-fg-${STANDARD_COLORS[code - 30]}`;
    } else if (code === 39) {
      next.fg = null;
    } else if (code >= 40 && code <= 47) {
      next.bg = `agy-ansi-bg-${STANDARD_COLORS[code - 40]}`;
    } else if (code === 49) {
      next.bg = null;
    } else if (code >= 90 && code <= 97) {
      next.fg = `agy-ansi-fg-bright-${STANDARD_COLORS[code - 90]}`;
    } else if (code >= 100 && code <= 107) {
      next.bg = `agy-ansi-bg-bright-${STANDARD_COLORS[code - 100]}`;
    } else if (code === 38 || code === 48) {
      // Consume extended 256-color (38;5;N) or truecolor (38;2;R;G;B) arguments safely.
      const mode = codes[i + 1];
      if (mode === 5 && i + 2 < codes.length) {
        const colorIndex = codes[i + 2];
        if (colorIndex >= 0 && colorIndex <= 7) {
          const prefix = code === 38 ? "agy-ansi-fg-" : "agy-ansi-bg-";
          const slot = `${prefix}${STANDARD_COLORS[colorIndex]}`;
          if (code === 38) next.fg = slot;
          else next.bg = slot;
        } else if (colorIndex >= 8 && colorIndex <= 15) {
          const prefix =
            code === 38 ? "agy-ansi-fg-bright-" : "agy-ansi-bg-bright-";
          const slot = `${prefix}${STANDARD_COLORS[colorIndex - 8]}`;
          if (code === 38) next.fg = slot;
          else next.bg = slot;
        }
        i += 2;
      } else if (mode === 2 && i + 4 < codes.length) {
        i += 4;
      }
    }
  }

  return next;
}

function sanitizeControlSequences(text: string): string {
  return text
    .replace(/\r\n/g, "\n")
    .replace(OSC_SEQUENCE_RE, "")
    .replace(DCS_PM_APC_RE, "")
    .replace(NON_SGR_CSI_RE, "")
    .replace(OTHER_ESC_RE, "")
    .replace(UNSAFE_CONTROL_RE, "");
}

function appendSpan(spans: AnsiSpan[], text: string, classes: string[]): void {
  if (text.length === 0) {
    return;
  }
  const last = spans[spans.length - 1];
  if (
    last &&
    last.classes.length === classes.length &&
    last.classes.every((cls, idx) => cls === classes[idx])
  ) {
    last.text += text;
    return;
  }
  spans.push({ text, classes });
}

function parseLineWithCarriageReturns(
  rawLine: string,
  initialStyle: SgrStyleState,
): { spans: AnsiSpan[]; endStyle: SgrStyleState } {
  const segments = rawLine.split("\r");
  let style = initialStyle;
  let activeSpans: AnsiSpan[] = [];

  for (let segIdx = 0; segIdx < segments.length; segIdx += 1) {
    const segment = segments[segIdx];
    const segSpans: AnsiSpan[] = [];
    let hasVisibleText = false;

    SGR_TOKEN_RE.lastIndex = 0;
    let lastIndex = 0;
    let match: RegExpExecArray | null;

    while ((match = SGR_TOKEN_RE.exec(segment)) !== null) {
      if (match.index > lastIndex) {
        const chunk = segment.slice(lastIndex, match.index);
        if (chunk.length > 0) {
          hasVisibleText = true;
          appendSpan(segSpans, chunk, styleToClasses(style));
        }
      }
      style = applySgrCodes(style, match[1]);
      lastIndex = match.index + match[0].length;
    }

    if (lastIndex < segment.length) {
      const tail = segment.slice(lastIndex);
      if (tail.length > 0) {
        hasVisibleText = true;
        appendSpan(segSpans, tail, styleToClasses(style));
      }
    }

    // Overwrite active line on `\r` when the following segment contributes visible text
    // (preserving active text if the line merely ends with a trailing `\r`).
    if (segIdx === 0 || hasVisibleText) {
      activeSpans = segSpans;
    }
  }

  return { spans: activeSpans, endStyle: style };
}

/**
 * Parses ANSI SGR formatted terminal text into safe React-renderable {@link AnsiLine} arrays.
 * Normalizes `\r\n`, applies in-place `\r` line overwrites, strips non-SGR escape sequences,
 * and caps output to the trailing `maxLines` when specified.
 *
 * @param text - Raw terminal log string.
 * @param maxLines - Optional maximum trailing lines to retain.
 * @returns Parsed lines with per-span `agy-ansi-*` CSS classes.
 */
export function parseAnsiLines(text: string, maxLines?: number): AnsiLine[] {
  if (typeof text !== "string" || text.length === 0) {
    return [];
  }
  if (maxLines !== undefined && maxLines <= 0) {
    return [];
  }

  const sanitized = sanitizeControlSequences(text);
  const rawLines = sanitized.split("\n");
  if (rawLines.length > 1 && rawLines[rawLines.length - 1] === "") {
    rawLines.pop();
  }

  const boundedRawLines =
    maxLines !== undefined && rawLines.length > maxLines
      ? rawLines.slice(rawLines.length - maxLines)
      : rawLines;

  let style = createDefaultStyle();
  const parsed: AnsiLine[] = [];

  for (const rawLine of boundedRawLines) {
    const result = parseLineWithCarriageReturns(rawLine, style);
    style = result.endStyle;
    parsed.push({ spans: result.spans });
  }

  return parsed;
}

/**
 * Pure React ANSI terminal log viewer rendering escaped `<span>` nodes only.
 *
 * @param props - Log text, optional `maxLines` tail cap, `className`, and `emptyLabel`.
 * @returns Accessible `<pre>` log element.
 */
export function SafeAnsiLog({
  text,
  maxLines,
  className,
  emptyLabel = "No log output yet.",
}: SafeAnsiLogProps): JSX.Element {
  const lines = parseAnsiLines(text, maxLines);
  const rootClass = className ? `agy-ansi-log ${className}` : "agy-ansi-log";

  if (lines.length === 0) {
    return (
      <pre className={rootClass} role="log" aria-live="polite">
        <span className="agy-ansi-empty">{emptyLabel}</span>
      </pre>
    );
  }

  return (
    <pre className={rootClass} role="log" aria-live="polite">
      {lines.map((line, lineIdx) => (
        <div key={lineIdx} className="agy-ansi-line">
          {line.spans.length === 0
            ? "\n"
            : line.spans.map((span, spanIdx) =>
                span.classes.length > 0 ? (
                  <span key={spanIdx} className={span.classes.join(" ")}>
                    {span.text}
                  </span>
                ) : (
                  <span key={spanIdx}>{span.text}</span>
                ),
              )}
        </div>
      ))}
    </pre>
  );
}
