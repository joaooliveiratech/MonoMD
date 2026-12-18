import { describe, expect, it } from "vitest";
import {
  closeAllUnpinnedTabs,
  closeOtherTabs,
  closeSingleTab,
  closeTabsToRight,
  getAdjacentTabPath,
  getTabNumberShortcut,
  getTabPathByNumber,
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

  it("resolves tabs by number (Cmd+1..8 and Cmd+9 for last tab)", () => {
    const tabs = ["1.md", "2.md", "3.md", "4.md"];
    expect(getTabPathByNumber(tabs, 1)).toBe("1.md");
    expect(getTabPathByNumber(tabs, 3)).toBe("3.md");
    expect(getTabPathByNumber(tabs, 5)).toBeNull();
    expect(getTabPathByNumber(tabs, 9)).toBe("4.md");
    expect(getTabPathByNumber([], 1)).toBeNull();

    const many = Array.from({ length: 11 }, (_, i) => `n${i + 1}.md`);
    expect(getTabPathByNumber(many, 8)).toBe("n8.md");
    expect(getTabPathByNumber(many, 9)).toBe("n11.md");
  });

  it("cycles adjacent tabs with wrap-around", () => {
    const tabs = ["a.md", "b.md", "c.md"];
    expect(getAdjacentTabPath(tabs, "a.md", 1)).toBe("b.md");
    expect(getAdjacentTabPath(tabs, "c.md", 1)).toBe("a.md");
    expect(getAdjacentTabPath(tabs, "a.md", -1)).toBe("c.md");
    expect(getAdjacentTabPath(tabs, null, 1)).toBe("a.md");
    expect(getAdjacentTabPath([], null, 1)).toBeNull();
  });

  it("computes Cmd+1..9 shortcut badges for tabs", () => {
    expect(getTabNumberShortcut(0, 3)).toBe("⌘1");
    expect(getTabNumberShortcut(2, 3)).toBe("⌘3");
    expect(getTabNumberShortcut(7, 12)).toBe("⌘8");
    expect(getTabNumberShortcut(8, 12)).toBe("");
    expect(getTabNumberShortcut(11, 12)).toBe("⌘9");
  });
});
