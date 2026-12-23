import { describe, expect, it } from "vitest";
import {
  applyHunkRestore,
  computeSideBySideDiff,
  computeWordDiff,
} from "./diff";

describe("Side-by-Side & Word-Level Diff", () => {
  it("highlights changed words inside modified lines", () => {
    const { leftTokens, rightTokens } = computeWordDiff(
      "Hello old world",
      "Hello new world"
    );
    expect(leftTokens.some((t) => t.changed && t.text === "old")).toBe(true);
    expect(rightTokens.some((t) => t.changed && t.text === "new")).toBe(true);
    expect(leftTokens.some((t) => !t.changed && t.text.includes("Hello"))).toBe(true);
  });

  it("computes side-by-side rows and supports partial hunk restoration", () => {
    const oldDoc = ["# Title", "Line A old", "Keep me", "Line B old"].join("\n");
    const curDoc = ["# Title", "Line A new", "Keep me", "Line B new"].join("\n");

    const { rows, hunks } = computeSideBySideDiff(oldDoc, curDoc);
    expect(hunks).toHaveLength(2);
    expect(rows.filter((r) => r.kind === "mod")).toHaveLength(2);

    // Restore only the first hunk, keeping the second hunk's new version
    const partiallyRestored = applyHunkRestore(curDoc, hunks[0]);
    expect(partiallyRestored).toBe(
      ["# Title", "Line A old", "Keep me", "Line B new"].join("\n")
    );
  });
});
