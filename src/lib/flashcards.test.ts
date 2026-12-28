import { describe, expect, it } from "vitest";
import {
  extractFlashcardsFromMarkdown,
  isCardDue,
  reviewCardSm2,
} from "./flashcards";

describe("Offline Flashcards & SM-2", () => {
  it("extracts inline ::, bidirectional :::, and #flashcard blocks while ignoring code fences", () => {
    const md = [
      "---",
      "tags: [study]",
      "---",
      "# Biology",
      "",
      "- Powerhouse of the cell :: Mitochondria",
      "H2O ::: Water",
      "",
      "```rust",
      "let x = std::mem::size_of::<u32>();",
      "```",
      "",
      "## What is ATP? #flashcard",
      "Adenosine triphosphate, the primary energy carrier.",
    ].join("\n");

    const cards = extractFlashcardsFromMarkdown("Study/Bio.md", "Bio", md);
    expect(cards).toHaveLength(4);
    expect(cards[0].front).toBe("Powerhouse of the cell");
    expect(cards[0].back).toBe("Mitochondria");
    expect(cards[1].front).toBe("H2O");
    expect(cards[2].front).toBe("Water");
    expect(cards[3].front).toBe("What is ATP?");
    expect(cards[3].back).toContain("Adenosine triphosphate");
  });

  it("schedules intervals cleanly with SM-2", () => {
    const today = "2026-12-21";
    const s1 = reviewCardSm2(undefined, "good", today);
    expect(s1.repetitions).toBe(1);
    expect(s1.interval).toBe(1);
    expect(s1.dueDate).toBe("2026-12-22");
    expect(isCardDue(s1, today)).toBe(false);
    expect(isCardDue(s1, "2026-12-22")).toBe(true);

    const s2 = reviewCardSm2(s1, "good", "2026-12-22");
    expect(s2.repetitions).toBe(2);
    expect(s2.interval).toBe(6);

    const reset = reviewCardSm2(s2, "again", "2026-12-28");
    expect(reset.repetitions).toBe(0);
    expect(reset.dueDate).toBe("2026-12-28");
    expect(reset.easeFactor).toBeGreaterThanOrEqual(1.3);
  });

  it("ignores Dataview inline fields, plain 'flashcard' prose, and disambiguates duplicate card IDs", () => {
    const md = [
      "status:: in-progress",
      "priority:: high",
      "I wrote a note about flashcard apps today.",
      "Question line",
      "?",
      "Answer that should not be parsed without the hash tag",
      "",
      "Capital of France :: Paris",
      "Capital of France :: Paris",
    ].join("\n");

    const cards = extractFlashcardsFromMarkdown("Notes/Study.md", "Study", md);
    expect(cards).toHaveLength(2);
    expect(cards[0].front).toBe("Capital of France");
    expect(cards[0].back).toBe("Paris");
    expect(cards[0].id).not.toBe(cards[1].id);
  });
});
