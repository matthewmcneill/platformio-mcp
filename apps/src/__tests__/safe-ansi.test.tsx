/**
 * Unit Tests for XSS-Safe Pure React ANSI Renderer (`SafeAnsiLog`)
 * Validates SGR style/color class mapping, `\r\n` vs standalone `\r` progress
 * overwrites, unsafe terminal sequence stripping, `maxLines` truncation, and
 * literal DOM escaping of XSS payloads without HTML injection.
 *
 * Provides:
 * - Vitest jsdom unit test suite for `apps/src/shared/safe-ansi.tsx`.
 */

import "@testing-library/jest-dom/vitest";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { SafeAnsiLog, parseAnsiLines } from "../shared/safe-ansi";

describe("parseAnsiLines & SafeAnsiLog", () => {
  it("parses SGR foreground/background colors and text style classes", () => {
    const input =
      "\x1b[1;31mERROR:\x1b[0m build \x1b[3;32mpassed\x1b[0m \x1b[4;93;44mwarn\x1b[0m";
    const lines = parseAnsiLines(input);

    expect(lines).toHaveLength(1);
    expect(lines[0].spans).toEqual([
      { text: "ERROR:", classes: ["agy-ansi-bold", "agy-ansi-fg-red"] },
      { text: " build ", classes: [] },
      { text: "passed", classes: ["agy-ansi-italic", "agy-ansi-fg-green"] },
      { text: " ", classes: [] },
      {
        text: "warn",
        classes: [
          "agy-ansi-underline",
          "agy-ansi-fg-bright-yellow",
          "agy-ansi-bg-blue",
        ],
      },
    ]);

    const { container } = render(<SafeAnsiLog text={input} />);
    const errorSpan = screen.getByText("ERROR:");
    expect(errorSpan).toHaveClass("agy-ansi-bold", "agy-ansi-fg-red");
    const passedSpan = screen.getByText("passed");
    expect(passedSpan).toHaveClass("agy-ansi-italic", "agy-ansi-fg-green");
    expect(container.querySelector("pre.agy-ansi-log")).toBeInTheDocument();
  });

  it("handles \\r\\n line breaks and overwrites active lines cleanly on standalone \\r", () => {
    const input =
      "Step 1\r\nWriting 10%\rWriting 50%\r\x1b[32mWriting 100%\x1b[0m\r\nDone\r\n";
    const lines = parseAnsiLines(input);

    expect(lines).toHaveLength(3);
    expect(lines[0].spans).toEqual([{ text: "Step 1", classes: [] }]);
    expect(lines[1].spans).toEqual([
      { text: "Writing 100%", classes: ["agy-ansi-fg-green"] },
    ]);
    expect(lines[2].spans).toEqual([{ text: "Done", classes: [] }]);

    // Trailing `\r` without replacement text preserves the existing line content.
    const trailingCr = parseAnsiLines("Flashing...\r");
    expect(trailingCr[0].spans).toEqual([{ text: "Flashing...", classes: [] }]);
  });

  it("strips unsafe non-SGR CSI/OSC sequences and supports maxLines tail cap", () => {
    const noisy =
      "\x1b]0;WindowTitle\x07\x1b[2Jline-1\nline-2\n\x1b[36mline-3\x1b[0m\nline-4\n";
    const tail = parseAnsiLines(noisy, 2);

    expect(tail).toHaveLength(2);
    expect(tail[0].spans).toEqual([
      { text: "line-3", classes: ["agy-ansi-fg-cyan"] },
    ]);
    expect(tail[1].spans).toEqual([{ text: "line-4", classes: [] }]);
  });

  it("escapes <script> and <img onerror=...> XSS payloads as literal text without HTML injection", () => {
    const payload =
      '\x1b[31m<script>alert(1)</script>\x1b[0m <img src=x onerror="alert(2)">';
    const { container } = render(<SafeAnsiLog text={payload} />);

    expect(container.querySelector("script")).toBeNull();
    expect(container.querySelector("img")).toBeNull();
    expect(screen.getByText("<script>alert(1)</script>")).toBeInTheDocument();
    expect(
      screen.getByText((content) =>
        content.includes('<img src=x onerror="alert(2)">'),
      ),
    ).toBeInTheDocument();
  });

  it("handles extended 256-color and truecolor SGR arguments without leaking style codes", () => {
    const lines = parseAnsiLines(
      "\x1b[38;5;2mOk\x1b[0m \x1b[38;2;255;128;0mRGB\x1b[0m",
    );
    expect(lines).toHaveLength(1);
    expect(lines[0].spans).toEqual([
      { text: "Ok", classes: ["agy-ansi-fg-green"] },
      { text: " RGB", classes: [] },
    ]);
  });
});
