import { describe, expect, it } from "vitest";
import { INLINE_MATH_RE, renderMathBlock, renderMathInline } from "./mathRenderer";

describe("offline KaTeX mathRenderer", () => {
  it("renders inline and display LaTeX offline", () => {
    const inline = renderMathInline("E = mc^2");
    expect(inline).toContain("katex");
    expect(inline).toContain("mc");

    const block = renderMathBlock("\\int_0^1 x^2 \\, dx = \\frac{1}{3}");
    expect(block).toContain("katex-display");
  });

  it("matches valid inline math while ignoring currency amounts and escaped dollars", () => {
    const text = "Energy $E = mc^2$ costs \\$100 or $ 50 and $a + b$";
    const matches = Array.from(text.matchAll(new RegExp(INLINE_MATH_RE.source, "g"))).map(
      (m) => m[1]
    );
    expect(matches).toEqual(["E = mc^2", "a + b"]);
  });
});
