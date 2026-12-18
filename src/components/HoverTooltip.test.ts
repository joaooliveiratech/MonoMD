import { describe, expect, it } from "vitest";
import { parseTooltipContent } from "./HoverTooltip";

describe("HoverTooltip parser", () => {
  it("extracts trailing macOS modifier shortcuts from title strings", () => {
    expect(parseTooltipContent("Left panel (⌘B)")).toEqual({
      label: "Left panel",
      shortcut: "⌘B",
    });
    expect(parseTooltipContent("Close Split View (⌘⌥\\)")).toEqual({
      label: "Close Split View",
      shortcut: "⌘⌥\\",
    });
    expect(parseTooltipContent("Exit Zen Mode (Esc)")).toEqual({
      label: "Exit Zen Mode",
      shortcut: "Esc",
    });
  });

  it("preserves non-shortcut parenthetical text", () => {
    expect(parseTooltipContent("My Note (Pinned)")).toEqual({
      label: "My Note (Pinned)",
      shortcut: "",
    });
    expect(parseTooltipContent("Preview Mode (Read-only)")).toEqual({
      label: "Preview Mode (Read-only)",
      shortcut: "",
    });
  });

  it("prefers explicit data-shortcut and strips duplicate suffix", () => {
    expect(parseTooltipContent("Pin tab", "⌘⌥P")).toEqual({
      label: "Pin tab",
      shortcut: "⌘⌥P",
    });
    expect(parseTooltipContent("Close tab (⌘W)", "⌘W")).toEqual({
      label: "Close tab",
      shortcut: "⌘W",
    });
  });
});
