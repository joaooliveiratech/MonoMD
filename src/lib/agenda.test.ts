import { describe, expect, it } from "vitest";
import { buildMonthDays, findDailyNotes, groupTasksByDueDate } from "./agenda";
import type { NoteMeta, TaskItem } from "../types";

describe("agenda", () => {
  it("builds whole weeks covering the month", () => {
    const days = buildMonthDays(2026, 0);
    expect(days.length).toBe(35);
    expect(days[0].ymd).toBe("2025-12-28");
    expect(days[34].ymd).toBe("2026-01-31");
    expect(days.filter((d) => d.inMonth).length).toBe(31);
    expect(buildMonthDays(2026, 1).length).toBe(28);
  });

  it("groups tasks by day with open ones first", () => {
    const task = (text: string, done: boolean, due_date: string | null) =>
      ({ text, done, due_date }) as TaskItem;
    const byDay = groupTasksByDueDate([
      task("feita", true, "2026-01-02"),
      task("aberta", false, "2026-01-02"),
      task("sem data", false, null),
    ]);
    expect([...byDay.keys()]).toEqual(["2026-01-02"]);
    expect(byDay.get("2026-01-02")?.map((x) => x.text)).toEqual(["aberta", "feita"]);
  });

  it("finds the daily notes of the visible days", () => {
    const notes = [{ path: "Daily Notes/2026-01-10.md", name: "2026-01-10" }] as NoteMeta[];
    const found = findDailyNotes(notes, "Daily Notes", buildMonthDays(2026, 0));
    expect([...found.keys()]).toEqual(["2026-01-10"]);
  });
});
