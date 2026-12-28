import { describe, expect, it } from "vitest";
import {
  DEFAULT_EDITOR_SHORTCUTS,
  DEFAULT_SHORTCUTS,
  eventToShortcut,
  formatShortcut,
  matchesShortcut,
  parsePersistedBundle,
} from "./settings";

function fakeKeyEvent(init: {
  key: string;
  code?: string;
  metaKey?: boolean;
  ctrlKey?: boolean;
  shiftKey?: boolean;
  altKey?: boolean;
}): KeyboardEvent {
  return {
    key: init.key,
    code: init.code ?? "",
    metaKey: !!init.metaKey,
    ctrlKey: !!init.ctrlKey,
    shiftKey: !!init.shiftKey,
    altKey: !!init.altKey,
  } as KeyboardEvent;
}

describe("settings & keybindings", () => {
  it("formats canonical combos to macOS glyphs", () => {
    expect(formatShortcut("Mod+Shift+E")).toBe("⌘⇧E");
    expect(formatShortcut("Mod+,")).toBe("⌘,");
  });

  it("matches keyboard events strictly by modifiers and key", () => {
    expect(matchesShortcut(fakeKeyEvent({ key: "e", metaKey: true }), "Mod+E")).toBe(true);
    expect(
      matchesShortcut(fakeKeyEvent({ key: "E", metaKey: true, shiftKey: true }), "Mod+E")
    ).toBe(false);
    expect(
      matchesShortcut(fakeKeyEvent({ key: "E", metaKey: true, shiftKey: true }), "Mod+Shift+E")
    ).toBe(true);
  });

  it("converts keyboard events to canonical shortcut strings", () => {
    expect(eventToShortcut(fakeKeyEvent({ key: "Meta", metaKey: true }))).toBeNull();
    expect(eventToShortcut(fakeKeyEvent({ key: "p", metaKey: true }))).toBe("Mod+P");
    expect(
      eventToShortcut(fakeKeyEvent({ key: "f", metaKey: true, shiftKey: true }))
    ).toBe("Mod+Shift+F");
  });

  it("matches shifted bracket shortcuts via physical key code (Cmd+Shift+[ / ])", () => {
    expect(
      matchesShortcut(
        fakeKeyEvent({ key: "{", code: "BracketLeft", metaKey: true, shiftKey: true }),
        "Mod+Shift+["
      )
    ).toBe(true);
    expect(
      matchesShortcut(
        fakeKeyEvent({ key: "}", code: "BracketRight", metaKey: true, shiftKey: true }),
        "Mod+Shift+]"
      )
    ).toBe(true);
  });

  it("preserves bookmarks and recentNotes in parsePersistedBundle", () => {
    const raw = JSON.stringify({
      version: 1,
      lastVaultPath: "/tmp/vault",
      settings: {},
      workspaces: {
        "/tmp/vault": {
          openTabs: ["A.md"],
          pinnedTabs: [],
          activePath: "A.md",
          expandedDirs: [],
          bookmarks: ["A.md", "B.md"],
          recentNotes: ["A.md", "C.md"],
        },
      },
    });
    const parsed = parsePersistedBundle(raw);
    expect(parsed?.workspaces["/tmp/vault"]?.bookmarks).toEqual(["A.md", "B.md"]);
    expect(parsed?.workspaces["/tmp/vault"]?.recentNotes).toEqual(["A.md", "C.md"]);
  });

  it("has zero shortcut collisions across default app and editor shortcuts", () => {
    const seen = new Map<string, string>();
    const collisions: string[] = [];
    for (const [id, combo] of Object.entries(DEFAULT_SHORTCUTS)) {
      if (!combo) continue;
      if (seen.has(combo)) collisions.push(`${combo}: ${seen.get(combo)} vs app.${id}`);
      else seen.set(combo, `app.${id}`);
    }
    for (const [id, combo] of Object.entries(DEFAULT_EDITOR_SHORTCUTS)) {
      if (!combo) continue;
      if (seen.has(combo)) collisions.push(`${combo}: ${seen.get(combo)} vs editor.${id}`);
      else seen.set(combo, `editor.${id}`);
    }
    expect(collisions).toEqual([]);
  });

  it("does not match Ctrl+key against Mod+key on macOS so Vim/Emacs bindings stay intact", () => {
    expect(matchesShortcut(fakeKeyEvent({ key: "w", ctrlKey: true }), "Mod+W")).toBe(false);
    expect(matchesShortcut(fakeKeyEvent({ key: "e", ctrlKey: true }), "Mod+E")).toBe(false);
    expect(matchesShortcut(fakeKeyEvent({ key: "w", metaKey: true }), "Mod+W")).toBe(true);
  });

  it("preserves bookmarkGroups and bookmarkItems in parsePersistedBundle", () => {
    const raw = JSON.stringify({
      version: 1,
      lastVaultPath: "/tmp/vault",
      settings: {},
      workspaces: {
        "/tmp/vault": {
          openTabs: ["A.md"],
          pinnedTabs: [],
          activePath: "A.md",
          expandedDirs: [],
          bookmarks: ["A.md"],
          bookmarkGroups: [{ id: "g1", name: "Pinned", collapsed: false }],
          bookmarkItems: [
            { id: "b1", kind: "search", title: "TODOs", query: "TODO", groupId: "g1", createdAt: 1 },
          ],
          recentNotes: ["A.md"],
        },
      },
    });
    const parsed = parsePersistedBundle(raw);
    expect(parsed?.workspaces["/tmp/vault"]?.bookmarkGroups).toEqual([
      { id: "g1", name: "Pinned", collapsed: false },
    ]);
    expect(parsed?.workspaces["/tmp/vault"]?.bookmarkItems).toHaveLength(1);
    expect(parsed?.workspaces["/tmp/vault"]?.bookmarkItems?.[0]?.query).toBe("TODO");
  });
});
