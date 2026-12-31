import type { NoteMeta, TaskItem } from "../types";
import { formatLocalYmd } from "./dates";
import { buildDailyNotePath } from "./templates";

export interface AgendaDay {
  date: Date;
  ymd: string;
  inMonth: boolean;
}

export function buildMonthDays(year: number, month: number): AgendaDay[] {
  const start = new Date(year, month, 1 - new Date(year, month, 1).getDay());
  const lastOfMonth = new Date(year, month + 1, 0);
  const visibleDays = Math.ceil((new Date(year, month, 1).getDay() + lastOfMonth.getDate()) / 7) * 7;
  return Array.from({ length: visibleDays }, (_, offset) => {
    const date = new Date(start.getFullYear(), start.getMonth(), start.getDate() + offset);
    return { date, ymd: formatLocalYmd(date), inMonth: date.getMonth() === month };
  });
}

export function groupTasksByDueDate(tasks: TaskItem[]): Map<string, TaskItem[]> {
  const byDay = new Map<string, TaskItem[]>();
  for (const task of tasks) {
    if (!task.due_date) continue;
    const list = byDay.get(task.due_date) ?? [];
    list.push(task);
    byDay.set(task.due_date, list);
  }
  for (const list of byDay.values()) list.sort((a, b) => Number(a.done) - Number(b.done));
  return byDay;
}

export function findDailyNotes(
  notes: NoteMeta[],
  dailyFolder: string,
  days: AgendaDay[]
): Map<string, NoteMeta> {
  const noteByPath = new Map(notes.map((note) => [note.path.toLowerCase(), note]));
  const found = new Map<string, NoteMeta>();
  for (const day of days) {
    const note = noteByPath.get(buildDailyNotePath(dailyFolder, day.date).relPath.toLowerCase());
    if (note) found.set(day.ymd, note);
  }
  return found;
}
