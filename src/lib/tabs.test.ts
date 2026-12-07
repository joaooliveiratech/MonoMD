import { describe, expect, it } from "vitest";
import {
  closeAllUnpinnedTabs,
  closeOtherTabs,
  closeSingleTab,
  closeTabsToRight,
  isPathAffectedByDelete,
  normalizeTabsWithPinned,
  remapPathAfterRename,
  togglePinTab,
} from "./tabs";

describe("tab operations", () => {
  it("groups pinned tabs before unpinned tabs and removes stale pins", () => {
    const res = normalizeTabsWithPinned(
      ["a.md", "b.md", "c.md", "b.md"],
      ["c.md", "missing.md", "a.md"]
    );
    expect(res.openTabs).toEqual(["c.md", "a.md", "b.md"]);
    expect(res.pinnedTabs).toEqual(["c.md", "a.md"]);
  });

  it("pins a tab to the end of the pinned group and unpins it right after pinned tabs", () => {
    const pinned1 = togglePinTab(["a.md", "b.md", "c.md"], [], "c.md");
    expect(pinned1.openTabs).toEqual(["c.md", "a.md", "b.md"]);
    expect(pinned1.pinnedTabs).toEqual(["c.md"]);

    const pinned2 = togglePinTab(pinned1.openTabs, pinned1.pinnedTabs, "b.md");
    expect(pinned2.openTabs).toEqual(["c.md", "b.md", "a.md"]);
    expect(pinned2.pinnedTabs).toEqual(["c.md", "b.md"]);

    const unpinned = togglePinTab(pinned2.openTabs, pinned2.pinnedTabs, "c.md");
    expect(unpinned.openTabs).toEqual(["b.md", "c.md", "a.md"]);
    expect(unpinned.pinnedTabs).toEqual(["b.md"]);
  });

  it("protects pinned tabs from normal closeSingleTab unless forced", () => {
    const protectedRes = closeSingleTab(
      ["p.md", "a.md"],
      ["p.md"],
      "p.md",
      "p.md"
    );
    expect(protectedRes.closed).toBe(false);
    expect(protectedRes.openTabs).toEqual(["p.md", "a.md"]);

    const closedUnpinned = closeSingleTab(
      ["p.md", "a.md"],
      ["p.md"],
      "a.md",
      "a.md"
    );
    expect(closedUnpinned.closed).toBe(true);
    expect(closedUnpinned.openTabs).toEqual(["p.md"]);
    expect(closedUnpinned.nextActivePath).toBe("p.md");
  });

  it("closes other tabs while preserving target and all pinned tabs", () => {
    const res = closeOtherTabs(
      ["p.md", "a.md", "b.md", "c.md"],
      ["p.md"],
      "a.md",
      "b.md"
    );
    expect(res.closed).toBe(true);
    expect(res.openTabs).toEqual(["p.md", "b.md"]);
    expect(res.nextActivePath).toBe("b.md");
  });

  it("closes tabs to the right while preserving pinned tabs", () => {
    const res = closeTabsToRight(
      ["p.md", "a.md", "b.md", "c.md"],
      ["p.md"],
      "c.md",
      "a.md"
    );
    expect(res.closed).toBe(true);
    expect(res.openTabs).toEqual(["p.md", "a.md"]);
    expect(res.nextActivePath).toBe("a.md");
  });

  it("closes all unpinned tabs in one action and falls back to last pinned tab", () => {
    const withPinned = closeAllUnpinnedTabs(
      ["p1.md", "p2.md", "a.md", "b.md"],
      ["p1.md", "p2.md"],
      "b.md"
    );
    expect(withPinned.closed).toBe(true);
    expect(withPinned.openTabs).toEqual(["p1.md", "p2.md"]);
    expect(withPinned.nextActivePath).toBe("p2.md");

    const nonePinned = closeAllUnpinnedTabs(["a.md", "b.md"], [], "a.md");
    expect(nonePinned.closed).toBe(true);
    expect(nonePinned.openTabs).toEqual([]);
    expect(nonePinned.nextActivePath).toBeNull();
  });

  it("remaps and matches nested folder paths on rename and delete", () => {
    expect(remapPathAfterRename("Conceitos/A.md", "Conceitos", "Ideias", true)).toBe(
      "Ideias/A.md"
    );
    expect(remapPathAfterRename("ConceitosExtra/A.md", "Conceitos", "Ideias", true)).toBe(
      "ConceitosExtra/A.md"
    );
    expect(isPathAffectedByDelete("Conceitos/Sub/A.md", "Conceitos", true)).toBe(true);
    expect(isPathAffectedByDelete("Conceitos2/A.md", "Conceitos", true)).toBe(false);
  });
});
