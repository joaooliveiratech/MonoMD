import { describe, expect, it } from "vitest";
import {
  extractMarkdownSection,
  parseTransclusionTarget,
  renderTranscludedMarkdownToHtml,
  stripFrontmatter,
} from "./transclusion";

describe("transclusion", () => {
  it("parses note, section, and alias targets", () => {
    expect(parseTransclusionTarget("Architecture")).toEqual({
      rawTarget: "Architecture",
      noteName: "Architecture",
      section: null,
      alias: null,
    });
    expect(parseTransclusionTarget("Architecture#Design Goals", "Goals")).toEqual({
      rawTarget: "Architecture#Design Goals",
      noteName: "Architecture",
      section: "Design Goals",
      alias: "Goals",
    });
  });

  it("strips YAML frontmatter cleanly", () => {
    const md = "---\ntitle: Demo\ntags: [a, b]\n---\n\n# Hello\nBody text";
    expect(stripFrontmatter(md)).toBe("# Hello\nBody text");
  });

  it("extracts a specific heading section while ignoring code fences", () => {
    const md = [
      "---",
      "status: active",
      "---",
      "# Overview",
      "Intro paragraph.",
      "## Architecture",
      "Core design details.",
      "```md",
      "## Not A Real Heading",
      "```",
      "### Sub-detail",
      "More info.",
      "## Next Section",
      "Should not be included.",
    ].join("\n");

    const section = extractMarkdownSection(md, "Architecture");
    expect(section).toContain("## Architecture");
    expect(section).toContain("Core design details.");
    expect(section).toContain("### Sub-detail");
    expect(section).not.toContain("Should not be included.");
    expect(extractMarkdownSection(md, "Missing Heading")).toBeNull();
  });

  it("renders transcluded markdown to HTML without recursing nested embeds", () => {
    const html = renderTranscludedMarkdownToHtml(
      "## Summary\nHello **world** and ![[Other Note]].",
      new Set(["other note"]),
      {},
      "Note.md"
    );
    expect(html).toContain("<h2");
    expect(html).toContain("<strong");
    expect(html).toContain('data-wikilink="Other Note"');
  });
});
