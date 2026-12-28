import { describe, expect, it } from "vitest";
import { buildCleanMarkdown, buildStandaloneHtml } from "./exportNote";

describe("exportNote", () => {
  it("builds clean portable Markdown without frontmatter and wikilink brackets", async () => {
    const md = [
      "---",
      "status: active",
      "---",
      "",
      "# Release Plan",
      "",
      "See [[Architecture|System Architecture]] and [[Roadmap]].",
      "",
      "![[Summary]]",
    ].join("\n");

    const clean = await buildCleanMarkdown(md, async (target) => ({
      found: target === "Summary",
      sectionFound: true,
      path: "Summary.md",
      noteName: "Summary",
      section: null,
      markdown: "Embedded executive summary.",
    }));

    expect(clean).not.toContain("status: active");
    expect(clean).toContain("See System Architecture and Roadmap.");
    expect(clean).toContain("Embedded executive summary.");
  });

  it("builds self-contained offline HTML with rendered Mermaid SVG, code highlight, and query table", async () => {
    const md = [
      "# Demo Export",
      "",
      "```ts",
      "const answer = 42;",
      "```",
      "",
      "```mermaid",
      "flowchart LR",
      "  A --> B",
      "```",
      "",
      "```query",
      "status: active",
      "```",
    ].join("\n");

    const html = await buildStandaloneHtml({
      title: "Demo Export",
      markdown: md,
      theme: "dark",
      notes: [
        {
          path: "Projects/Alpha.md",
          name: "Alpha",
          folder: "Projects",
          outgoing_links: [],
          tags: ["work"],
          word_count: 100,
          frontmatter: { status: ["active"], priority: ["high"] },
        },
      ],
      assets: {},
      notePath: "Demo Export.md",
      renderMermaid: async () => ({ svg: "<svg data-test-mermaid=\"1\"></svg>" }),
    });

    expect(html).toContain("<!DOCTYPE html>");
    expect(html).toContain("<title>Demo Export</title>");
    expect(html).toContain('data-test-mermaid="1"');
    expect(html).toContain("tok-keyword");
    expect(html).toContain("Alpha");
    expect(html).toContain("@media print");
  });

  it("sanitizes unsafe image schemes, preserves URLs with #anchors, and renders custom callout titles", async () => {
    const clean = await buildCleanMarkdown("Keep `[[InlineCode]]` and convert [[RealNote]].");
    expect(clean).toContain("`[[InlineCode]]`");
    expect(clean).toContain("convert RealNote.");

    const html = await buildStandaloneHtml({
      title: "Security Export",
      markdown: [
        "![xss](javascript:alert(1))",
        "[Docs](https://example.com/page#section)",
        "",
        "> [!TIP] Custom Heading",
        "> Body line",
        "",
        "| Expr | Result |",
        "| --- | --- |",
        "| a \\| b | ok |",
      ].join("\n"),
      theme: "dark",
      notes: [],
      assets: {},
      notePath: "Security Export.md",
    });

    expect(html).not.toContain("javascript:alert(1)");
    expect(html).toContain('href="https://example.com/page#section"');
    expect(html).toContain('<div class="callout-title">Custom Heading</div>');
    expect(html).toContain("a | b");
  });

  it("handles empty headings, unclosed math fences, aliases with #, and non-image inline embeds without hanging", async () => {
    const clean = await buildCleanMarkdown(
      "Jump to [[#Overview]], read [[Issue|Issue #42]], and keep ![[NonImageNote]]."
    );
    expect(clean).toContain("Jump to Overview");
    expect(clean).toContain("read Issue #42");
    expect(clean).not.toContain("!NonImageNote");

    const html = await buildStandaloneHtml({
      title: "Edge Cases",
      markdown: ["# ", "Paragraph after empty heading", "$$", "x + y"].join("\n"),
      theme: "dark",
      notes: [],
      assets: {},
      notePath: "Edge.md",
    });
    expect(html).toContain("Paragraph after empty heading");
  });
});
