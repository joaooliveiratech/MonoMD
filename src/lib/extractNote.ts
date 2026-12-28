export function sanitizeNoteTitle(raw: string): string {
  return raw
    .replace(/^#+\s*/, "")
    .replace(/[\\/:*?"<>|#^[\]]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 64);
}

export function suggestExtractedNoteTitle(selectedText: string, fallback = "Extracted Note"): string {
  const lines = selectedText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length === 0) return fallback;

  const heading = lines.find((l) => /^#{1,6}\s+/.test(l));
  const candidate = heading || lines[0];
  const cleaned = sanitizeNoteTitle(
    candidate.replace(/^[-*+]\s+(\[[ xX]\]\s+)?/, "").replace(/[*_`~]/g, "")
  );
  if (!cleaned) return fallback;
  const words = cleaned.split(" ").slice(0, 8).join(" ");
  return words || fallback;
}

export function buildExtractedNotePath(currentNotePath: string | null, title: string): string {
  const cleanTitle = sanitizeNoteTitle(title) || "Extracted Note";
  const folder =
    currentNotePath && currentNotePath.includes("/")
      ? currentNotePath.split("/").slice(0, -1).join("/")
      : "";
  return folder ? `${folder}/${cleanTitle}.md` : `${cleanTitle}.md`;
}

export function buildExtractedNoteContent(title: string, selectedText: string): string {
  const trimmed = selectedText.trim();
  const firstLine = trimmed.split(/\r?\n/)[0]?.trim() || "";
  if (/^#\s+/.test(firstLine)) {
    return `${trimmed}\n`;
  }
  return `# ${title}\n\n${trimmed}\n`;
}

export function buildReplacementLink(title: string, embed: boolean): string {
  const clean = sanitizeNoteTitle(title) || "Extracted Note";
  return embed ? `![[${clean}]]` : `[[${clean}]]`;
}

export function ensureBlockIdOnLine(lineText: string): {
  nextLine: string;
  blockId: string;
  added: boolean;
} {
  const existing = lineText.match(/\s\^([a-zA-Z0-9_-]+)\s*$/);
  if (existing) {
    return { nextLine: lineText, blockId: existing[1], added: false };
  }
  const id = Math.random().toString(36).slice(2, 8);
  const trimmedEnd = lineText.replace(/\s+$/, "");
  const nextLine = trimmedEnd ? `${trimmedEnd} ^${id}` : `^${id}`;
  return { nextLine, blockId: id, added: true };
}
