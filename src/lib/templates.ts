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
