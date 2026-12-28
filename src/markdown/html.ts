import type { NoteMeta } from "../types";

export function escapeHtml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function unescapeHtml(str: string): string {
  return str
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&gt;/g, ">")
    .replace(/&lt;/g, "<")
    .replace(/&amp;/g, "&");
}

export function trimBareUrl(raw: string): { url: string; trailing: string } {
  let url = raw;
  let trailing = "";
  while (url.length > 0) {
    const last = url[url.length - 1];
    if (/[.,;:!?'"`]/.test(last)) {
      trailing = last + trailing;
      url = url.slice(0, -1);
    } else if (last === ")") {
      const opens = (url.match(/\(/g) || []).length;
      const closes = (url.match(/\)/g) || []).length;
      if (closes > opens) {
        trailing = last + trailing;
        url = url.slice(0, -1);
      } else {
        break;
      }
    } else {
      break;
    }
  }
  return { url, trailing };
}

export function normalizeNoteKey(raw: string): string {
  const withoutHeading = raw.split("#")[0] || raw;
  return withoutHeading
    .trim()
    .replace(/\\/g, "/")
    .replace(/^\/+/, "")
    .replace(/\.md$/i, "")
    .toLowerCase();
}

export function buildNoteKeySet(notes: NoteMeta[]): Set<string> {
  const set = new Set<string>();
  for (const n of notes) {
    set.add(normalizeNoteKey(n.name));
    set.add(normalizeNoteKey(n.path));
    const aliases = n.frontmatter?.aliases || n.frontmatter?.alias;
    if (aliases) {
      for (const alias of aliases) {
        const key = normalizeNoteKey(alias);
        if (key) set.add(key);
      }
    }
  }
  return set;
}

export function closestFromEvent<T extends Element = HTMLElement>(
  event: Event,
  selector: string
): T | null {
  const target = event.target;
  if (target instanceof Element) {
    return target.closest<T>(selector);
  }
  if (target instanceof Node && target.parentElement) {
    return target.parentElement.closest<T>(selector);
  }
  return null;
}
