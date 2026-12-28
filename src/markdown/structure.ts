import type { HeadingItem } from "../types";

export interface FenceOpenInfo {
  char: "`" | "~";
  len: number;
  lang: string;
}

export function detectFenceOpen(line: string): FenceOpenInfo | null {
  const m = /^\s*(`{3,}|~{3,})([^\n]*)$/.exec(line);
  if (!m) return null;
  const marker = m[1];
  const ch = marker[0] as "`" | "~";
  const info = m[2].trim();
  if (ch === "`" && info.includes("`")) return null;
  return {
    char: ch,
    len: marker.length,
    lang: info.split(/\s+/)[0]?.toLowerCase() || "",
  };
}

export function isFenceClose(line: string, char: string, len: number): boolean {
  const trimmed = line.trim();
  if (trimmed.length < len) return false;
  for (let i = 0; i < trimmed.length; i++) {
    if (trimmed[i] !== char) return false;
  }
  return true;
}

export function findFrontmatterEnd(lines: string[], maxScan = 160): number | null {
  if (lines.length < 3 || lines[0].trim() !== "---") return null;
  const limit = Math.min(lines.length, maxScan);
  for (let i = 1; i < limit; i++) {
    const t = lines[i].trim();
    if (t === "---" || t === "...") return i;
  }
  return null;
}

export function splitTableRow(line: string): string[] {
  let trimmed = line.trim();
  if (trimmed.startsWith("|")) {
    trimmed = trimmed.slice(1);
  }
  // Only strip trailing pipe if it is not escaped by an odd number of backslashes
  if (trimmed.endsWith("|")) {
    let bs = 0;
    for (let i = trimmed.length - 2; i >= 0 && trimmed[i] === "\\"; i--) {
      bs++;
    }
    if (bs % 2 === 0) {
      trimmed = trimmed.slice(0, -1);
    }
  }
  const cells: string[] = [];
  let cur = "";
  for (let i = 0; i < trimmed.length; i++) {
    if (trimmed[i] === "\\" && i + 1 < trimmed.length && trimmed[i + 1] === "|") {
      cur += "|";
      i++;
    } else if (trimmed[i] === "|") {
      cells.push(cur.trim());
      cur = "";
    } else {
      cur += trimmed[i];
    }
  }
  cells.push(cur.trim());
  return cells;
}

export function isTableSeparatorLine(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes("|") || !trimmed.includes("-")) return false;
  const cells = splitTableRow(trimmed);
  if (cells.length === 0) return false;
  return cells.every((c) => /^:?-{3,}:?$/.test(c));
}

export type TableAlign = "left" | "center" | "right";

export function parseTableAlignments(line: string): TableAlign[] {
  return splitTableRow(line).map((c) => {
    const left = c.startsWith(":");
    const right = c.endsWith(":");
    if (left && right) return "center";
    if (right) return "right";
    return "left";
  });
}

const HEADING_LINE_RE = /^(#{1,6})\s+(.+?)\s*$/;

export function parseHeadingsLocal(content: string): HeadingItem[] {
  const lines = content.split(/\r?\n/);
  const fmEnd = findFrontmatterEnd(lines);
  const headings: HeadingItem[] = [];
  let fence: FenceOpenInfo | null = null;

  for (let idx = 0; idx < lines.length; idx++) {
    if (fmEnd !== null && idx <= fmEnd) continue;
    const line = lines[idx];
    if (fence) {
      if (isFenceClose(line, fence.char, fence.len)) {
        fence = null;
      }
      continue;
    }
    const opened = detectFenceOpen(line);
    if (opened) {
      fence = opened;
      continue;
    }
    const m = HEADING_LINE_RE.exec(line);
    if (m) {
      const text = m[2].replace(/\s+#+\s*$/, "").trim();
      if (text) {
        headings.push({
          level: m[1].length,
          text,
          line: idx + 1,
        });
      }
    }
  }
  return headings;
}

export function headingsEqual(a: HeadingItem[], b: HeadingItem[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i].line !== b[i].line || a[i].level !== b[i].level || a[i].text !== b[i].text) {
      return false;
    }
  }
  return true;
}
