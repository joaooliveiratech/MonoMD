export interface TabCloseResult {
  openTabs: string[];
  pinnedTabs: string[];
  nextActivePath: string | null;
  closed: boolean;
}

export function normalizeTabsWithPinned(
  openTabs: string[],
  pinnedTabs: string[]
): { openTabs: string[]; pinnedTabs: string[] } {
  const uniqueOpen: string[] = [];
  const openSet = new Set<string>();
  for (const tab of openTabs) {
    if (!openSet.has(tab)) {
      openSet.add(tab);
      uniqueOpen.push(tab);
    }
  }

  const validPinnedSet = new Set<string>();
  const validPinned: string[] = [];
  for (const p of pinnedTabs) {
    if (openSet.has(p) && !validPinnedSet.has(p)) {
      validPinnedSet.add(p);
      validPinned.push(p);
    }
  }

  const unpinned = uniqueOpen.filter((t) => !validPinnedSet.has(t));
  return {
    openTabs: [...validPinned, ...unpinned],
    pinnedTabs: validPinned,
  };
}

export function togglePinTab(
  openTabs: string[],
  pinnedTabs: string[],
  tabPath: string
): { openTabs: string[]; pinnedTabs: string[] } {
  if (!openTabs.includes(tabPath)) {
    return { openTabs, pinnedTabs };
  }

  const isPinned = pinnedTabs.includes(tabPath);
  if (isPinned) {
    const nextPinned = pinnedTabs.filter((p) => p !== tabPath);
    const pinnedSet = new Set(nextPinned);
    const otherUnpinned = openTabs.filter((t) => t !== tabPath && !pinnedSet.has(t));
    return {
      openTabs: [...nextPinned, tabPath, ...otherUnpinned],
      pinnedTabs: nextPinned,
    };
  }

  const nextPinned = [...pinnedTabs.filter((p) => openTabs.includes(p)), tabPath];
  const pinnedSet = new Set(nextPinned);
  const unpinned = openTabs.filter((t) => !pinnedSet.has(t));
  return {
    openTabs: [...nextPinned, ...unpinned],
    pinnedTabs: nextPinned,
  };
}

export function closeSingleTab(
  openTabs: string[],
  pinnedTabs: string[],
  activePath: string | null,
  tabPath: string,
  opts?: { force?: boolean }
): TabCloseResult {
  if (!openTabs.includes(tabPath)) {
    return { openTabs, pinnedTabs, nextActivePath: activePath, closed: false };
  }
  if (!opts?.force && pinnedTabs.includes(tabPath)) {
    return { openTabs, pinnedTabs, nextActivePath: activePath, closed: false };
  }

  const idx = openTabs.indexOf(tabPath);
  const nextTabs = openTabs.filter((p) => p !== tabPath);
  const nextPinned = pinnedTabs.filter((p) => p !== tabPath);
  let nextActivePath = activePath;
  if (activePath === tabPath) {
    nextActivePath = nextTabs[Math.min(idx, nextTabs.length - 1)] ?? null;
  }

  return {
    openTabs: nextTabs,
    pinnedTabs: nextPinned,
    nextActivePath,
    closed: true,
  };
}

export function closeOtherTabs(
  openTabs: string[],
  pinnedTabs: string[],
  activePath: string | null,
  keepPath: string
): TabCloseResult {
  const pinnedSet = new Set(pinnedTabs);
  const nextTabs = openTabs.filter((t) => t === keepPath || pinnedSet.has(t));
  const nextPinned = pinnedTabs.filter((p) => nextTabs.includes(p));
  const closed = nextTabs.length !== openTabs.length;
  const nextActivePath =
    activePath && nextTabs.includes(activePath)
      ? activePath
      : nextTabs.includes(keepPath)
        ? keepPath
        : nextTabs[0] ?? null;

  return {
    openTabs: nextTabs,
    pinnedTabs: nextPinned,
    nextActivePath,
    closed,
  };
}

export function closeTabsToRight(
  openTabs: string[],
  pinnedTabs: string[],
  activePath: string | null,
  anchorPath: string
): TabCloseResult {
  const anchorIdx = openTabs.indexOf(anchorPath);
  if (anchorIdx === -1) {
    return { openTabs, pinnedTabs, nextActivePath: activePath, closed: false };
  }
  const pinnedSet = new Set(pinnedTabs);
  const nextTabs = openTabs.filter((t, idx) => idx <= anchorIdx || pinnedSet.has(t));
  const nextPinned = pinnedTabs.filter((p) => nextTabs.includes(p));
  const closed = nextTabs.length !== openTabs.length;
  const nextActivePath =
    activePath && nextTabs.includes(activePath)
      ? activePath
      : nextTabs.includes(anchorPath)
        ? anchorPath
        : nextTabs[nextTabs.length - 1] ?? null;

  return {
    openTabs: nextTabs,
    pinnedTabs: nextPinned,
    nextActivePath,
    closed,
  };
}

export function closeAllUnpinnedTabs(
  openTabs: string[],
  pinnedTabs: string[],
  activePath: string | null
): TabCloseResult {
  const pinnedSet = new Set(pinnedTabs);
  const nextTabs = openTabs.filter((t) => pinnedSet.has(t));
  const nextPinned = pinnedTabs.filter((p) => nextTabs.includes(p));
  const closed = nextTabs.length !== openTabs.length;
  const nextActivePath =
    activePath && nextTabs.includes(activePath)
      ? activePath
      : nextTabs[nextTabs.length - 1] ?? null;

  return {
    openTabs: nextTabs,
    pinnedTabs: nextPinned,
    nextActivePath,
    closed,
  };
}

export function remapPathAfterRename(
  path: string,
  oldPath: string,
  newPath: string,
  isDir: boolean
): string {
  if (path === oldPath) return newPath;
  if (isDir && path.startsWith(`${oldPath}/`)) {
    return `${newPath}${path.slice(oldPath.length)}`;
  }
  return path;
}

export function isPathAffectedByDelete(
  path: string,
  deletedPath: string,
  isDir: boolean
): boolean {
  return path === deletedPath || (isDir && path.startsWith(`${deletedPath}/`));
}

/**
 * Resolves a tab path from a 1-9 digit shortcut (Cmd+1 .. Cmd+9).
 * Digits 1..8 select tabs 1..8; digit 9 selects the last open tab.
 */
export function getTabPathByNumber(openTabs: string[], digit: number): string | null {
  if (openTabs.length === 0 || digit < 1 || digit > 9) return null;
  if (digit === 9) {
    return openTabs[openTabs.length - 1] ?? null;
  }
  return openTabs[digit - 1] ?? null;
}

/**
 * Resolves the next (+1) or previous (-1) tab path, wrapping around.
 */
export function getAdjacentTabPath(
  openTabs: string[],
  activePath: string | null,
  delta: 1 | -1
): string | null {
  if (openTabs.length === 0) return null;
  if (openTabs.length === 1) return openTabs[0];
  const currentIdx = activePath ? openTabs.indexOf(activePath) : -1;
  if (currentIdx === -1) return openTabs[0];
  const nextIdx = (currentIdx + delta + openTabs.length) % openTabs.length;
  return openTabs[nextIdx] ?? null;
}

/**
 * Returns the Cmd+1..9 shortcut badge for a tab at the given index, or "" if none applies.
 */
export function getTabNumberShortcut(index: number, totalTabs: number): string {
  if (index < 0 || index >= totalTabs) return "";
  if (index < 8) return `⌘${index + 1}`;
  if (index === totalTabs - 1) return "⌘9";
  return "";
}
