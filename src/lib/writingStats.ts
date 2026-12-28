import type { WritingDayActivity } from "../types";
import { addDaysToYmd, formatLocalYmd } from "./flashcards";

export interface HeatmapDay {
  date: string;
  notesCount: number;
  words: number;
  level: 0 | 1 | 2 | 3 | 4;
}

export interface WritingStatsSummary {
  todayWords: number;
  todayNotes: number;
  currentStreak: number;
  longestStreak: number;
  activeDays: number;
  totalWordsWindow: number;
}

export function buildHeatmapDays(
  activity: WritingDayActivity[],
  days = 90,
  todayYmd = formatLocalYmd()
): HeatmapDay[] {
  const byDate = new Map<string, WritingDayActivity>();
  let maxWords = 0;
  for (const item of activity) {
    byDate.set(item.date, item);
    if (item.words > maxWords) maxWords = item.words;
  }

  const startYmd = addDaysToYmd(todayYmd, -(days - 1));
  const [sy, sm, sd] = startYmd.split("-").map(Number);
  const cursor = new Date(sy || 2026, (sm || 1) - 1, sd || 1, 12, 0, 0);
  const result: HeatmapDay[] = [];
  const scaleMax = Math.max(200, maxWords);

  for (let i = 0; i < days; i++) {
    const date = formatLocalYmd(cursor);
    cursor.setDate(cursor.getDate() + 1);
    const entry = byDate.get(date);
    const words = entry?.words ?? 0;
    const notesCount = entry?.notes_count ?? 0;
    let level: 0 | 1 | 2 | 3 | 4 = 0;
    if (words > 0) {
      const ratio = words / scaleMax;
      if (ratio >= 0.75) level = 4;
      else if (ratio >= 0.45) level = 3;
      else if (ratio >= 0.2) level = 2;
      else level = 1;
    }
    result.push({ date, notesCount, words, level });
  }
  return result;
}

export function computeWritingSummary(
  heatmap: HeatmapDay[],
  todayYmd = formatLocalYmd()
): WritingStatsSummary {
  let activeDays = 0;
  let totalWordsWindow = 0;
  let longestStreak = 0;
  let run = 0;

  for (const day of heatmap) {
    if (day.words > 0) {
      activeDays++;
      totalWordsWindow += day.words;
      run++;
      if (run > longestStreak) longestStreak = run;
    } else {
      run = 0;
    }
  }

  // Current streak: count backwards from today (or yesterday if today not yet written)
  let currentStreak = 0;
  let idx = heatmap.length - 1;
  if (idx >= 0 && heatmap[idx].date === todayYmd && heatmap[idx].words === 0) {
    idx--;
  }
  while (idx >= 0 && heatmap[idx].words > 0) {
    currentStreak++;
    idx--;
  }

  const todayEntry = heatmap.find((d) => d.date === todayYmd);

  return {
    todayWords: todayEntry?.words ?? 0,
    todayNotes: todayEntry?.notesCount ?? 0,
    currentStreak,
    longestStreak,
    activeDays,
    totalWordsWindow,
  };
}

export function computeGoalProgress(
  currentWords: number,
  goalWords: number
): { percent: number; reached: boolean } {
  if (goalWords <= 0) return { percent: 0, reached: false };
  const pct = Math.min(100, Math.round((currentWords / goalWords) * 100));
  return { percent: pct, reached: currentWords >= goalWords };
}
