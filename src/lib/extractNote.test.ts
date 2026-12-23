import { describe, expect, it } from "vitest";
import {
  buildExtractedNoteContent,
  buildExtractedNotePath,
  buildReplacementLink,
  ensureBlockIdOnLine,
  suggestExtractedNoteTitle,
} from "./extractNote";

describe("Smart Block Links & Extract Selection Refactor", () => {
  it("suggests clean titles and preserves current folder", () => {
    expect(suggestExtractedNoteTitle("## System Architecture\nDetails here")).toBe(
      "System Architecture"
    );
    expect(buildExtractedNotePath("Projects/Alpha/Spec.md", "System Architecture")).toBe(
      "Projects/Alpha/System Architecture.md"
    );
    expect(buildExtractedNotePath("Root.md", "Sub Idea")).toBe("Sub Idea.md");
  });

  it("builds link vs embed replacements and avoids duplicate H1 headers", () => {
    expect(buildReplacementLink("Sub Idea", false)).toBe("[[Sub Idea]]");
    expect(buildReplacementLink("Sub Idea", true)).toBe("![[Sub Idea]]");
    expect(buildExtractedNoteContent("Title", "# Title\nBody")).toBe("# Title\nBody\n");
    expect(buildExtractedNoteContent("Title", "Just body")).toBe("# Title\n\nJust body\n");
  });

  it("ensures block IDs on lines without duplicating existing ones", () => {
    const first = ensureBlockIdOnLine("Important insight here");
    expect(first.added).toBe(true);
    expect(first.nextLine).toMatch(/Important insight here \^[a-z0-9]+$/);

    const second = ensureBlockIdOnLine("Already linked ^my-id");
    expect(second.added).toBe(false);
    expect(second.blockId).toBe("my-id");
  });
});
