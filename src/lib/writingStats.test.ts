import { describe, expect, it } from "vitest";
import {
  buildHeatmapDays,
  computeGoalProgress,
  computeWritingSummary,
} from "./writingStats";

describe("Writing Statistics & 90-day Heatmap", () => {
  it("builds a 90-day heatmap and computes current and longest streaks", () => {
    const today = "2026-12-21";
    const activity = [
      { date: "2026-12-10", notes_count: 1, words: 300 },
      { date: "2026-12-11", notes_count: 1, words: 450 },
      { date: "2026-12-12", notes_count: 2, words: 600 },
      { date: "2026-12-13", notes_count: 1, words: 250 },
      { date: "2026-12-20", notes_count: 1, words: 500 },
      { date: "2026-12-21", notes_count: 1, words: 420 },
    ];

    const heatmap = buildHeatmapDays(activity, 90, today);
    expect(heatmap).toHaveLength(90);
    expect(heatmap[heatmap.length - 1].date).toBe(today);
    expect(heatmap[heatmap.length - 1].level).toBeGreaterThan(0);

    const summary = computeWritingSummary(heatmap, today);
    expect(summary.todayWords).toBe(420);
    expect(summary.currentStreak).toBe(2);
    expect(summary.longestStreak).toBe(4);
    expect(summary.activeDays).toBe(6);

    expect(computeGoalProgress(420, 500)).toEqual({ percent: 84, reached: false });
    expect(computeGoalProgress(600, 500)).toEqual({ percent: 100, reached: true });
  });
});
