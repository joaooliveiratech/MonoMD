import { describe, expect, it } from "vitest";
import {
  formatSmartUrlSelection,
  htmlToMarkdown,
  isPositionInsideCodeOrFrontmatter,
  resolveSmartPaste,
  shouldConvertHtmlClipboard,
} from "./smartPaste";

describe("Smart Paste — URL over selection", () => {
  it("wraps selected text in a Markdown link while preserving outer whitespace", () => {
    expect(formatSmartUrlSelection("MonoMD docs", "https://example.com/docs")).toBe(
      "[MonoMD docs](https://example.com/docs)"
    );
    expect(formatSmartUrlSelection(" Rust ", "https://rust-lang.org")).toBe(
      " [Rust](https://rust-lang.org) "
    );
    expect(formatSmartUrlSelection("Email us", "mailto:hi@example.com")).toBe(
      "[Email us](mailto:hi@example.com)"
    );
  });

  it("encodes parentheses in URLs and escapes brackets in labels", () => {
    expect(
      formatSmartUrlSelection(
        "Rust [lang]",
        "https://en.wikipedia.org/wiki/Rust_(programming_language)"
      )
    ).toBe(
      "[Rust \\[lang\\]](https://en.wikipedia.org/wiki/Rust_%28programming_language%29)"
    );
  });

  it("updates only the URL when an existing Markdown link is selected", () => {
    expect(
      formatSmartUrlSelection("[Old Docs](https://old.example.com)", "https://new.example.com")
    ).toBe("[Old Docs](https://new.example.com)");
  });

  it("returns null for non-URLs, URL-over-URL replacement, wikilinks, or multi-line selections", () => {
    expect(formatSmartUrlSelection("hello", "not a url")).toBeNull();
    expect(
      formatSmartUrlSelection("https://old.example.com", "https://new.example.com")
    ).toBeNull();
    expect(formatSmartUrlSelection("[[Existing Note]]", "https://example.com")).toBeNull();
    expect(formatSmartUrlSelection("line1\nline2", "https://example.com")).toBeNull();
  });
});

describe("Smart Paste — code & frontmatter context detection", () => {
  it("detects positions inside YAML frontmatter, fenced blocks, and inline code", () => {
    const doc = [
      "---",
      "title: Test",
      "---",
      "Normal prose with `inline code` here.",
      "```ts",
      "const url = 'keep raw';",
      "```",
      "After fence.",
    ].join("\n");

    expect(isPositionInsideCodeOrFrontmatter(doc, doc.indexOf("Test"))).toBe(true);
    expect(isPositionInsideCodeOrFrontmatter(doc, doc.indexOf("inline code") + 2)).toBe(true);
    expect(isPositionInsideCodeOrFrontmatter(doc, doc.indexOf("keep raw"))).toBe(true);
    expect(isPositionInsideCodeOrFrontmatter(doc, doc.indexOf("Normal prose"))).toBe(false);
    expect(isPositionInsideCodeOrFrontmatter(doc, doc.indexOf("After fence"))).toBe(false);
  });
});

describe("Smart Paste — HTML to Markdown", () => {
  it("converts rich article HTML (headings, inline formatting, links, images, quotes, code)", () => {
    const html = `
      <!--StartFragment-->
      <h2>Architecture Overview <a href="#arch">¶</a></h2>
      <p>Built with <strong>Rust</strong>, <em>React 19</em>, <del>Electron</del>, and <mark>CodeMirror</mark>.</p>
      <p>Use <code>cargo test</code> or <code>a \`b\` c</code> and visit <a href="https://example.com/guide_(v2)">the guide</a>.</p>
      <blockquote><p>Zero telemetry, 100% offline.</p></blockquote>
      <pre><code class="language-rust">fn main() {\n    println!("ok");\n}</code></pre>
      <img src="https://example.com/diagram.png" alt="Diagram" />
      <img src="https://tracker.example.com/px.gif" width="1" height="1" />
      <a href="javascript:alert(1)">unsafe link</a>
      <!--EndFragment-->
    `;

    const md = htmlToMarkdown(html);
    expect(md).toContain("## Architecture Overview");
    expect(md).not.toContain("¶");
    expect(md).toContain("**Rust**");
    expect(md).toContain("*React 19*");
    expect(md).toContain("~~Electron~~");
    expect(md).toContain("==CodeMirror==");
    expect(md).toContain("`cargo test`");
    expect(md).toContain("``a `b` c``");
    expect(md).toContain("[the guide](https://example.com/guide_%28v2%29)");
    expect(md).toContain("> Zero telemetry, 100% offline.");
    expect(md).toContain('```rust\nfn main() {\n    println!("ok");\n}\n```');
    expect(md).toContain("![Diagram](https://example.com/diagram.png)");
    expect(md).not.toContain("tracker.example.com");
    expect(md).not.toContain("javascript:");
    expect(md).toContain("unsafe link");
  });

  it("handles Google Docs normal-weight <b> wrappers and inline span styles cleanly", () => {
    const html = `
      <b style="font-weight:normal;" id="docs-internal-guid-123">
        <p>Plain text with <span style="font-weight:700">bold</span> and <span style="font-style:italic">italic</span>.</p>
      </b>
    `;
    const md = htmlToMarkdown(html);
    expect(md).toBe("Plain text with **bold** and *italic*.");
  });

  it("converts nested lists, ordered start offsets, and checklists", () => {
    const html = `
      <ul>
        <li><input type="checkbox" checked /> Ship Smart Paste</li>
        <li><input type="checkbox" /> Write release notes
          <ul>
            <li>EN &amp; PT-BR</li>
          </ul>
        </li>
      </ul>
      <ol start="3">
        <li>Third item</li>
        <li>Fourth item</li>
      </ol>
    `;
    const md = htmlToMarkdown(html);
    expect(md).toContain("- [x] Ship Smart Paste");
    expect(md).toContain("- [ ] Write release notes\n  - EN & PT-BR");
    expect(md).toContain("3. Third item\n4. Fourth item");
  });

  it("converts HTML tables into GFM tables with alignments and pipe escaping", () => {
    const html = `
      <table>
        <thead>
          <tr><th>Name</th><th align="center">Role</th><th style="text-align:right">Score</th></tr>
        </thead>
        <tbody>
          <tr><td>Alice</td><td>Dev | Ops</td><td>98</td></tr>
        </tbody>
      </table>
    `;
    const md = htmlToMarkdown(html);
    expect(md).toBe(
      [
        "| Name | Role | Score |",
        "| --- | :---: | ---: |",
        "| Alice | Dev \\| Ops | 98 |",
      ].join("\n")
    );
  });

  it("skips HTML conversion for IDE/CodeMirror clipboard snippets and raw Markdown text", () => {
    expect(
      shouldConvertHtmlClipboard(
        `<div class="cm-line"><span>hello</span></div>`,
        "hello"
      )
    ).toBe(false);
    expect(
      shouldConvertHtmlClipboard(
        `<div style="font-family: Menlo; white-space: pre;"><span>const x = 1;</span></div>`,
        "const x = 1;"
      )
    ).toBe(false);
    expect(
      shouldConvertHtmlClipboard(
        `<p>See <strong>[[Architecture]]</strong></p>`,
        "See [[Architecture]]"
      )
    ).toBe(false);
  });

  it("resolves end-to-end Smart Paste while respecting enabled flag and code context", () => {
    const doc = "Check out docs here.\n```js\nconst a = 1;\n```";
    const from = doc.indexOf("docs");
    const to = from + "docs".length;

    expect(
      resolveSmartPaste({
        docText: doc,
        from,
        to,
        plainText: "https://example.com",
        html: '<a href="https://example.com">https://example.com</a>',
        enabled: true,
      })
    ).toEqual({
      text: "[docs](https://example.com)",
      kind: "url-wrap",
    });

    expect(
      resolveSmartPaste({
        docText: doc,
        from,
        to,
        plainText: "https://example.com",
        html: "",
        enabled: false,
      })
    ).toBeNull();

    const insideCode = doc.indexOf("const a");
    expect(
      resolveSmartPaste({
        docText: doc,
        from: insideCode,
        to: insideCode + 5,
        plainText: "https://example.com",
        html: "<p><strong>bold</strong></p>",
        enabled: true,
      })
    ).toBeNull();
  });
});
