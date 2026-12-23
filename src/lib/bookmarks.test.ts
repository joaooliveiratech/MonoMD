import { describe, expect, it } from "vitest";
import {
  addHeadingBookmarkItem,
  addSearchBookmarkItem,
  addSnippetBookmarkItem,
  hydrateBookmarksFromLegacy,
  remapBookmarksAfterRename,
  toggleNoteBookmarkItem,
} from "./bookmarks";

describe("Bookmarks & Snippets with Groups", () => {
  it("hydrates legacy string bookmarks into structured items", () => {
    const { groups, items } = hydrateBookmarksFromLegacy(
      ["Notes/Alpha.md", "Inbox.md"],
      undefined,
      undefined
    );
    expect(groups.length).toBeGreaterThanOrEqual(2);
    expect(items).toHaveLength(2);
    expect(items[0].kind).toBe("note");
    expect(items[0].title).toBe("Alpha");
  });

  it("supports note, heading, search, snippet items and rename remapping", () => {
    let items = toggleNoteBookmarkItem([], "Projects/Plan.md");
    expect(items).toHaveLength(1);

    items = addHeadingBookmarkItem(items, "Projects/Plan.md", "Milestones", 24);
    items = addSearchBookmarkItem(items, "#urgent");
    items = addSnippetBookmarkItem(items, "Simplicity is the ultimate sophistication.", "Quotes.md");
    expect(items).toHaveLength(4);

    const remapped = remapBookmarksAfterRename(items, "Projects/Plan.md", "Projects/Roadmap.md");
    expect(remapped.find((i) => i.kind === "note")?.title).toBe("Roadmap");
    expect(remapped.find((i) => i.kind === "heading")?.title).toBe("Roadmap#Milestones");

    const toggledOff = toggleNoteBookmarkItem(remapped, "Projects/Roadmap.md");
    expect(toggledOff.find((i) => i.kind === "note")).toBeUndefined();
  });
});
