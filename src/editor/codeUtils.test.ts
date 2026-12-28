import { describe, expect, it } from "vitest";
import { formatCodeBlock, highlightCodeToHtml } from "./codeUtils";

describe("codeUtils syntax highlighting & formatting", () => {
  it("uses language-specific comment syntax so # and -- do not corrupt JS/Rust/CSS", () => {
    const rust = highlightCodeToHtml("#[derive(Debug)]\nstruct Foo { x: i32 }", "rust");
    expect(rust).not.toContain('tok-comment">#[derive');

    const js = highlightCodeToHtml("let count = 1; count--; const color = '#fff';", "js");
    expect(js).not.toContain('tok-comment">--');

    const py = highlightCodeToHtml("# python comment\nx = 1", "python");
    expect(py).toContain('<span class="tok-comment"># python comment</span>');

    const sql = highlightCodeToHtml("-- sql comment\nSELECT 1;", "sql");
    expect(sql).toContain('<span class="tok-comment">-- sql comment</span>');
  });

  it("preserves SQL string literals and comments when formatting", () => {
    const formatted = formatCodeBlock(
      "-- keep comment\nselect 'select from where' from users where id = 1",
      "sql"
    );
    expect(formatted).toContain("-- keep comment");
    expect(formatted).toContain("'select from where'");
    expect(formatted).toContain("SELECT");
    expect(formatted).toContain("FROM users");
  });

  it("handles escaped quotes inside strings when formatting brace languages", () => {
    const input = 'function f() { const s = "a \\" } b"; return s; }';
    const formatted = formatCodeBlock(input, "javascript");
    expect(formatted).toContain('"a \\" } b"');
    expect(formatted).toContain("return s;");
  });
});
