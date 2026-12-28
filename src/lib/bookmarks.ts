import type { BookmarkGroup, BookmarkItem } from "../types";
import { createId } from "./ids";
import { getNoteDisplayName } from "./paths";
import { remapPathAfterRename } from "./tabs";

export const DEFAULT_BOOKMARK_GROUP_ID = "default";
export const SNIPPETS_BOOKMARK_GROUP_ID = "snippets";

export function createDefaultBookmarkGroups(): BookmarkGroup[] {
  return [
    { id: DEFAULT_BOOKMARK_GROUP_ID, name: "Favorites", collapsed: false },
    { id: SNIPPETS_BOOKMARK_GROUP_ID, name: "Snippets", collapsed: false },
  ];
}

export function createBookmarkId(): string {
  return createId("bm");
}

export function hydrateBookmarksFromLegacy(
  legacyPaths: string[] | undefined,
  existingGroups: BookmarkGroup[] | undefined,
  existingItems: BookmarkItem[] | undefined
): { groups: BookmarkGroup[]; items: BookmarkItem[] } {
  const groups =
    existingGroups && existingGroups.length > 0
      ? existingGroups
      : createDefaultBookmarkGroups();

  if (existingItems && existingItems.length > 0) {
    return { groups, items: existingItems };
  }

  const migrated: BookmarkItem[] = (legacyPaths || []).map((p, idx) => ({
    id: `bm_legacy_${idx}_${p.replace(/[^a-zA-Z0-9]/g, "_")}`,
    kind: "note",
    title: p.split("/").pop()?.replace(/\.(md|canvas)$/i, "") || p,
    groupId: groups[0].id,
    path: p,
    createdAt: Date.now() - idx,
  }));

  return { groups, items: migrated };
}

export function toggleNoteBookmarkItem(
  items: BookmarkItem[],
  notePath: string,
  defaultGroupId = DEFAULT_BOOKMARK_GROUP_ID
): BookmarkItem[] {
  const existing = items.find((i) => i.kind === "note" && i.path === notePath);
  if (existing) {
    return items.filter((i) => i.id !== existing.id);
  }
  const title = notePath.split("/").pop()?.replace(/\.(md|canvas)$/i, "") || notePath;
  return [
    {
      id: createBookmarkId(),
      kind: "note",
      title,
      groupId: defaultGroupId,
      path: notePath,
      createdAt: Date.now(),
    },
    ...items,
  ];
}

export function addHeadingBookmarkItem(
  items: BookmarkItem[],
  notePath: string,
  heading: string,
  line: number,
  groupId = DEFAULT_BOOKMARK_GROUP_ID
): BookmarkItem[] {
  const noteName = notePath.split("/").pop()?.replace(/\.md$/i, "") || notePath;
  const dup = items.find(
    (i) => i.kind === "heading" && i.path === notePath && i.heading === heading
  );
  if (dup) return items;
  return [
    {
      id: createBookmarkId(),
      kind: "heading",
      title: `${noteName}#${heading}`,
      groupId,
      path: notePath,
      heading,
      line,
      createdAt: Date.now(),
    },
    ...items,
  ];
}

export function addSearchBookmarkItem(
  items: BookmarkItem[],
  query: string,
  groupId = DEFAULT_BOOKMARK_GROUP_ID
): BookmarkItem[] {
  const trimmed = query.trim();
  if (!trimmed) return items;
  const dup = items.find((i) => i.kind === "search" && i.query === trimmed);
  if (dup) return items;
  return [
    {
      id: createBookmarkId(),
      kind: "search",
      title: trimmed,
      groupId,
      query: trimmed,
      createdAt: Date.now(),
    },
    ...items,
  ];
}

export function addSnippetBookmarkItem(
  items: BookmarkItem[],
  snippetText: string,
  sourcePath?: string,
  groupId = SNIPPETS_BOOKMARK_GROUP_ID
): BookmarkItem[] {
  const trimmed = snippetText.trim();
  if (!trimmed) return items;
  const firstLine = trimmed.split("\n")[0].replace(/^#+\s*/, "").slice(0, 56);
  return [
    {
      id: createBookmarkId(),
      kind: "snippet",
      title: firstLine || trimmed.slice(0, 40),
      groupId,
      path: sourcePath,
      snippet: trimmed,
      createdAt: Date.now(),
    },
    ...items,
  ];
}

export function remapBookmarksAfterRename(
  items: BookmarkItem[],
  oldRel: string,
  newRel: string,
  isDir = false
): BookmarkItem[] {
  return items.map((item) => {
    if (!item.path) return item;
    const remapped = remapPathAfterRename(item.path, oldRel, newRel, isDir);
    if (remapped === item.path) return item;
    const newName = getNoteDisplayName(remapped);
    if (item.kind === "note") {
      return { ...item, path: remapped, title: newName };
    }
    if (item.kind === "heading" && item.heading) {
      return { ...item, path: remapped, title: `${newName}#${item.heading}` };
    }
    return { ...item, path: remapped };
  });
}
