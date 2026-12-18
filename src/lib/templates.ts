import type { NoteMeta } from "../types";
import { t } from "../i18n";

function weekdayName(day: number): string {
  return t(`lib.weekday.${day}`);
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

export function formatDatePattern(date: Date, pattern: string): string {
  const yyyy = String(date.getFullYear());
  const mm = pad2(date.getMonth() + 1);
  const dd = pad2(date.getDate());
  const hh = pad2(date.getHours());
  const min = pad2(date.getMinutes());
  const ss = pad2(date.getSeconds());

  return pattern
    .replace(/YYYY/g, yyyy)
    .replace(/MM/g, mm)
    .replace(/DD/g, dd)
    .replace(/HH/g, hh)
    .replace(/mm/g, min)
    .replace(/ss/g, ss);
}

/**
 * Expands smart template variables:
 * - {{date}} -> YYYY-MM-DD
 * - {{time}} -> HH:mm
 * - {{datetime}} -> YYYY-MM-DD HH:mm
 * - {{weekday}} -> Nome do dia da semana
 * - {{title}} -> Note title
 * - {{date:FORMAT}} -> Custom pattern (e.g. {{date:DD/MM/YYYY}})
 */
export function applyTemplateVariables(
  templateContent: string,
  opts: { title: string; date?: Date }
): string {
  const now = opts.date ?? new Date();
  const dateStr = formatDatePattern(now, "YYYY-MM-DD");
  const timeStr = formatDatePattern(now, "HH:mm");
  const dateTimeStr = `${dateStr} ${timeStr}`;
  const weekday = weekdayName(now.getDay());

  return templateContent
    .replace(/\{\{\s*date:([^}]+)\}\}/gi, (_m, fmt: string) =>
      formatDatePattern(now, fmt.trim())
    )
    .replace(/\{\{\s*date\s*\}\}/gi, dateStr)
    .replace(/\{\{\s*time\s*\}\}/gi, timeStr)
    .replace(/\{\{\s*datetime\s*\}\}/gi, dateTimeStr)
    .replace(/\{\{\s*weekday\s*\}\}/gi, () => weekday)
    .replace(/\{\{\s*title\s*\}\}/gi, () => opts.title);
}

/**
 * Finds all notes inside the configured templates folder (e.g. "99 - Templates").
 */
export function findTemplateNotes(notes: NoteMeta[], templatesFolder: string): NoteMeta[] {
  const norm = templatesFolder.trim().replace(/^\/+|\/+$/g, "").toLowerCase();
  if (!norm) return [];
  return notes
    .filter((n) => {
      const folder = n.folder.replace(/^\/+|\/+$/g, "").toLowerCase();
      return folder === norm || folder.startsWith(`${norm}/`);
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Builds the relative path for today's Daily Note (e.g. "Daily Notes/2026-12-03.md").
 */
export function buildDailyNotePath(dailyNotesFolder: string, date: Date = new Date()): {
  relPath: string;
  title: string;
} {
  const title = formatDatePattern(date, "YYYY-MM-DD");
  const cleanFolder = dailyNotesFolder.trim().replace(/^\/+|\/+$/g, "");
  const relPath = cleanFolder ? `${cleanFolder}/${title}.md` : `${title}.md`;
  return { relPath, title };
}

export function buildDefaultDailyNoteContent(date: Date = new Date()): string {
  const title = formatDatePattern(date, "YYYY-MM-DD");
  const weekday = weekdayName(date.getDay());
  return `---
date: ${title}
tags:
  - daily
---

# ${title} — ${weekday}

## ${t("lib.daily.focus")}
- [ ] 

## ${t("lib.daily.notes")}


## ${t("lib.daily.review")}
- 
`;
}

export function buildPastedImageFilename(
  originalName?: string,
  mimeType?: string,
  date: Date = new Date()
): string {
  const stamp = formatDatePattern(date, "YYYY-MM-DD_HH-mm-ss");
  if (originalName && originalName.trim() && !/^image\.(png|jpe?g|webp)$/i.test(originalName.trim())) {
    const sanitized = originalName
      .trim()
      .replace(/[/\\:*?"<>|\0]+/g, "_")
      .replace(/^\.+/, "");
    if (sanitized) return sanitized;
  }
  let ext = "png";
  if (mimeType) {
    const lower = mimeType.toLowerCase();
    if (lower.includes("jpeg") || lower.includes("jpg")) ext = "jpg";
    else if (lower.includes("webp")) ext = "webp";
    else if (lower.includes("gif")) ext = "gif";
    else if (lower.includes("svg")) ext = "svg";
  }
  return `${t("lib.pastedImage.prefix")}_${stamp}.${ext}`;
}

/**
 * Computes ISO 8601 week year and week number (1-53).
 */
export function getIsoWeek(date: Date): { year: number; week: number } {
  const d = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  const dayNum = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const week = Math.ceil(((d.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  return { year: d.getUTCFullYear(), week };
}

export function buildWeeklyNotePath(
  dailyNotesFolder: string,
  date: Date = new Date()
): { relPath: string; title: string } {
  const { year, week } = getIsoWeek(date);
  const title = `${year}-W${pad2(week)}`;
  const cleanFolder = dailyNotesFolder.trim().replace(/^\/+|\/+$/g, "");
  const relPath = cleanFolder ? `${cleanFolder}/${title}.md` : `${title}.md`;
  return { relPath, title };
}

export function buildDefaultWeeklyNoteContent(date: Date = new Date()): string {
  const { year, week } = getIsoWeek(date);
  const title = `${year}-W${pad2(week)}`;
  return `---
period: weekly
week: ${title}
tags:
  - weekly
---

# ${title}

## ${t("lib.daily.focus")}
- [ ] 

## ${t("lib.daily.notes")}


## ${t("lib.daily.review")}
- 
`;
}

export function buildMonthlyNotePath(
  dailyNotesFolder: string,
  date: Date = new Date()
): { relPath: string; title: string } {
  const title = formatDatePattern(date, "YYYY-MM");
  const cleanFolder = dailyNotesFolder.trim().replace(/^\/+|\/+$/g, "");
  const relPath = cleanFolder ? `${cleanFolder}/${title}.md` : `${title}.md`;
  return { relPath, title };
}

export function buildDefaultMonthlyNoteContent(date: Date = new Date()): string {
  const title = formatDatePattern(date, "YYYY-MM");
  return `---
period: monthly
month: ${title}
tags:
  - monthly
---

# ${title}

## ${t("lib.daily.focus")}
- [ ] 

## ${t("lib.daily.notes")}


## ${t("lib.daily.review")}
- 
`;
}

/**
 * Extracts unfinished Markdown tasks (`- [ ] ...`) outside fenced code blocks
 * for automatic rollover into a new Daily Note.
 */
export function extractUnfinishedTasks(markdown: string): string[] {
  const tasks: string[] = [];
  let activeFence: { char: string; len: number } | null = null;
  for (const rawLine of markdown.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (activeFence) {
      const closeRe = new RegExp(`^${activeFence.char}{${activeFence.len},}\\s*$`);
      if (closeRe.test(trimmed)) activeFence = null;
      continue;
    }
    const openMatch = /^(`{3,}|~{3,})/.exec(trimmed);
    if (openMatch) {
      activeFence = { char: openMatch[1][0], len: openMatch[1].length };
      continue;
    }
    const taskMatch = /^\s*[-*+]\s+\[\s\]\s+(.+)$/.exec(rawLine);
    if (taskMatch && taskMatch[1].trim()) {
      tasks.push(`- [ ] ${taskMatch[1].trim()}`);
    }
  }
  return tasks;
}
