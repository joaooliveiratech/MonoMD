import { describe, expect, it } from "vitest";
import { fuzzyFilter, fuzzyScore } from "./fuzzy";

describe("fuzzy matcher", () => {
  it("ranks exact and prefix matches above loose subsequences", () => {
    const exact = fuzzyScore("atalhos", "Atalhos");
    const prefix = fuzzyScore("atalhos", "Atalhos de Teclado");
    const subseq = fuzzyScore("atalhos", "Anotações de Trabalhos");

    expect(exact).toBeGreaterThan(prefix);
    expect(prefix).toBeGreaterThan(subseq);
  });

  it("filters out non-matching items", () => {
    const items = ["Segundo Cérebro", "Atalhos de Teclado", "Rust Backend"];
    const results = fuzzyFilter(items, "seg", (s) => s).map((r) => r.item);
    expect(results).toContain("Segundo Cérebro");
    expect(results).not.toContain("Rust Backend");
  });
});
