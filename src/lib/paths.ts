import type { FileNode, NoteMeta } from "../types";
import { normalizeNoteKey } from "../markdown/html";

export function normalizeRelPath(relPath: string): string {
  return relPath.trim().replace(/\\/g, "/").replace(/^\/+/, "");
}

export function stripNoteExt(pathOrName: string): string {
  return pathOrName.replace(/\.(md|canvas)$/i, "");
}

export function getNoteDisplayName(path: string): string {
  const normalized = path.replace(/\\/g, "/");
  const last = normalized.split("/").pop() || normalized;
  return stripNoteExt(last) || normalized;
}

export function getParentFolder(path: string): string {
  const normalized = path.replace(/\\/g, "/");
  const idx = normalized.lastIndexOf("/");
  return idx >= 0 ? normalized.slice(0, idx) : "";
}

export function extractSortedFolders(
  items: ReadonlyArray<{ folder?: string }>
): string[] {
  const set = new Set<string>();
  for (const n of items) {
    if (n.folder) set.add(n.folder);
  }
  return Array.from(set).sort((a, b) => a.localeCompare(b));
}

export function buildNoteLookup(notes: NoteMeta[]): Map<string, NoteMeta> {
  const map = new Map<string, NoteMeta>();
  for (const note of notes) {
    const pathKey = normalizeNoteKey(note.path);
    const nameKey = normalizeNoteKey(note.name);
    map.set(pathKey, note);
    if (!map.has(nameKey)) {
      map.set(nameKey, note);
    }
    const aliases = note.frontmatter?.aliases || note.frontmatter?.alias;
    if (aliases) {
      for (const alias of aliases) {
        const aliasKey = normalizeNoteKey(alias);
        if (aliasKey && !map.has(aliasKey)) {
          map.set(aliasKey, note);
        }
      }
    }
  }
  return map;
}

export function resolveNoteFromLookup(
  lookup: Map<string, NoteMeta>,
  rawTarget: string
): NoteMeta | null {
  const key = normalizeNoteKey(rawTarget);
  if (!key) return null;
  return lookup.get(key) ?? null;
}

export function collectFilePaths(nodes: FileNode[]): string[] {
  return nodes.flatMap((node) =>
    node.is_dir ? collectFilePaths(node.children) : [node.path]
  );
}
