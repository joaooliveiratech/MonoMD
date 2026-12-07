import { describe, expect, it } from "vitest";
import { eventToShortcut, formatShortcut, matchesShortcut } from "./settings";

function fakeKeyEvent(init: {
  key: string;
  metaKey?: boolean;
  ctrlKey?: boolean;
  shiftKey?: boolean;
  altKey?: boolean;
}): KeyboardEvent {
  return {
    key: init.key,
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
});
