import { describe, expect, it } from "vitest";
import { Text } from "@codemirror/state";
import { computeActiveParagraphLines, estimateReadingTimeMinutes } from "./focusMode";

describe("focusMode", () => {
  it("estimates reading time in minutes at 200 WPM", () => {
    expect(estimateReadingTimeMinutes(0)).toBe(0);
    expect(estimateReadingTimeMinutes(45)).toBe(1);
    expect(estimateReadingTimeMinutes(200)).toBe(1);
    expect(estimateReadingTimeMinutes(320)).toBe(2);
    expect(estimateReadingTimeMinutes(600)).toBe(3);
  });

  it("computes active paragraph line range separated by blank lines", () => {
    const doc = Text.of([
      "# Heading",
      "",
      "First line of paragraph.",
      "Second line of paragraph.",
      "",
      "Another paragraph.",
    ]);
    const pos = doc.line(3).from + 4;
    expect(computeActiveParagraphLines(doc, pos)).toEqual({
      startLine: 3,
      endLine: 4,
    });

    expect(computeActiveParagraphLines(doc, doc.line(2).from)).toEqual({
      startLine: 2,
      endLine: 2,
    });

    expect(computeActiveParagraphLines(doc, doc.line(6).from + 2)).toEqual({
      startLine: 6,
      endLine: 6,
    });
  });
});
