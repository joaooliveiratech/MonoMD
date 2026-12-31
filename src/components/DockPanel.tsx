import { Fragment, lazy, memo, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDown,
  ArrowDownAZ,
  ArrowDownLeft,
  ArrowDownWideNarrow,
  ArrowLeftRight,
  ArrowUp,
  ArrowUpRight,
  Bookmark,
  Check,
  ChevronDown,
  ChevronRight,
  Cloud,
  Columns2,
  Copy,
  CopyPlus,
  Edit3,
  FilePlus,
  FileText,
  Folder,
  FolderInput,
  FolderOpen,
  FolderPlus,
  FolderSearch,
  GripVertical,
  Hash,
  Heading,
  Layers,
  LayoutGrid,
  Link2,
  ListTree,
  Network,
  Pencil,
  Plus,
  Quote,
  Rows2,
  Search,
  Sparkles,
  Star,
  Trash2,
  X,
} from "lucide-react";
const GraphView = lazy(() =>
  import("./GraphView").then((m) => ({ default: m.GraphView }))
);
import { SavedSearchResults } from "./SavedSearchResults";
import { t, useLanguage } from "../i18n";
import { useDismissiblePopover } from "../hooks/useDismissiblePopover";

interface TagTreeNode {
  segment: string;
  fullPath: string;
  directNotes: string[];
  allNotes: string[];
  children: TagTreeNode[];
}

interface MutableTagTreeNode extends TagTreeNode {
  _childMap: Map<string, MutableTagTreeNode>;
  _noteSet: Set<string>;
}
import {
  DockConfig,
  DockSide,
  formatShortcut,
  MODULE_META,
  PanelModuleId,
  ShortcutActionId,
} from "../lib/settings";
import type {
  BacklinkItem,
  BookmarkGroup,
  BookmarkItem,
  FileNode,
  GraphEdge,
  GraphNode,
  HeadingItem,
  RelatedNote,
  UnlinkedMention,
  SearchMatch,
  SearchOptions,
} from "../types";

const ALL_MODULES: PanelModuleId[] = [
  "files",
  "tags",
  "bookmarks",
  "backlinks",
  "outline",
  "graph",
];

interface FlatItem {
  node: FileNode;
  depth: number;
}

type TreeContextMenuState =
  | { kind: "node"; node: FileNode; x: number; y: number }
  | { kind: "root"; x: number; y: number };

export interface DockPanelProps {
  side: DockSide;
  config: DockConfig;
  otherSideModules: PanelModuleId[];
  focused: boolean;
  vaultPath: string;
  knownVaults: string[];
  tree: FileNode[];
  expandedDirs: Set<string>;
  tags: Record<string, string[]>;
  activePath: string | null;
  activeTag: string | null;
  backlinks: BacklinkItem[];
  unlinkedMentions: UnlinkedMention[];
  relatedNotes?: RelatedNote[];
  outgoingLinks: string[];
  existingNoteKeys: Set<string>;
  bookmarks: string[];
  bookmarkGroups?: BookmarkGroup[];
  bookmarkItems?: BookmarkItem[];
  headings: HeadingItem[];
  graphNodes: GraphNode[];
  graphEdges: GraphEdge[];
  onToggleDir: (dirPath: string) => void;
  onUpdateDock: (updater: (prev: DockConfig) => DockConfig) => void;
  onMoveModuleToSide: (
    mod: PanelModuleId,
    fromSide: DockSide,
    toSide: DockSide,
    targetMod?: PanelModuleId
  ) => void;
  onAddModuleToDock: (mod: PanelModuleId, side: DockSide) => void;
  onSelectNote: (relPath: string, line?: number) => void;
  onSelectTag: (tag: string | null) => void;
  onRenameTag?: (tag: string) => void;
  onCreateNote: (folder?: string) => void;
  onCreateFolder: (parentFolder?: string) => void;
  onRenameEntry: (node: FileNode) => void;
  onMoveEntry: (oldRel: string, targetFolder: string) => void;
  onDeleteEntry: (node: FileNode) => void;
  onToggleBookmark: (relPath: string) => void;
  onToggleBookmarkGroup?: (groupId: string) => void;
  onAddBookmarkGroup?: (name: string) => void;
  onDeleteBookmarkGroup?: (groupId: string) => void;
  onRemoveBookmarkItem?: (id: string) => void;
  onBookmarkActiveHeading?: () => void;
  onBookmarkSearch?: (query: string) => void;
  onRunSavedSearch?: (query: string) => void;
  onSearchVault: (options: SearchOptions) => Promise<SearchMatch[]>;
  indexRevision: number;
  onInsertSnippet?: (text: string) => void;
  onCreateCanvas?: (folder?: string) => void;
  onOpenInSplit: (relPath: string) => void;
  onDuplicateNote: (relPath: string) => void;
  onRevealEntry: (relPath: string) => void;
  onCopyText: (text: string) => void;
  onChangeVault: () => void;
  onSwitchVaultPath: (path: string) => void;
  onOpenCloudSettings: () => void;
  onFollowLink: (target: string) => void;
  onLinkUnlinkedMention: (mention: UnlinkedMention) => void;
  onInsertRelatedLink?: (noteName: string) => void;
  onJumpToHeading: (line: number) => void;
  onSelectGraphNode: (node: GraphNode) => void;
  onOpenGlobalGraph: () => void;
  onFocusEditor: () => void;
  shortcuts?: Record<ShortcutActionId, string>;
}

export const DockPanel = memo(function DockPanel({
  side,
  config,
  otherSideModules,
  focused,
  vaultPath,
  knownVaults,
  tree,
  expandedDirs,
  tags,
  activePath,
  activeTag,
  backlinks,
  unlinkedMentions,
  relatedNotes = [],
  outgoingLinks,
  existingNoteKeys,
  bookmarks,
  bookmarkGroups = [],
  bookmarkItems = [],
  headings,
  graphNodes,
  graphEdges,
  onToggleDir,
  onUpdateDock,
  onMoveModuleToSide,
  onAddModuleToDock,
  onSelectNote,
  onSelectTag,
  onRenameTag,
  onCreateNote,
  onCreateFolder,
  onRenameEntry,
  onMoveEntry,
  onDeleteEntry,
  onToggleBookmark,
  onToggleBookmarkGroup,
  onAddBookmarkGroup,
  onDeleteBookmarkGroup,
  onRemoveBookmarkItem,
  onBookmarkActiveHeading,
  onBookmarkSearch,
  onRunSavedSearch,
  onSearchVault,
  indexRevision,
  onInsertSnippet,
  onCreateCanvas,
  onOpenInSplit,
  onDuplicateNote,
  onRevealEntry,
  onCopyText,
  onChangeVault,
  onSwitchVaultPath,
  onOpenCloudSettings,
  onFollowLink,
  onLinkUnlinkedMention,
  onInsertRelatedLink,
  onJumpToHeading,
  onSelectGraphNode,
  onOpenGlobalGraph,
  onFocusEditor,
  shortcuts,
}: DockPanelProps) {
  useLanguage();
  const [cursorIdx, setCursorIdx] = useState(0);
  const [showAddMenu, setShowAddMenu] = useState(false);
  const [tagFilter, setTagFilter] = useState("");
  const [tagSort, setTagSort] = useState<"count" | "alpha">("count");
  const [collapsedTagGroups, setCollapsedTagGroups] = useState<Set<string>>(() => new Set());
  const [bookmarksOpen, setBookmarksOpen] = useState(true);
  const [bmFilter, setBmFilter] = useState("");
  const [bmCursorIdx, setBmCursorIdx] = useState(0);
  const [openSmartFolders, setOpenSmartFolders] = useState<Set<string>>(() => new Set());
  const [newBmGroupName, setNewBmGroupName] = useState("");
  const [showNewBmGroup, setShowNewBmGroup] = useState(false);
  const [newSavedSearch, setNewSavedSearch] = useState("");
  const [showNewSearch, setShowNewSearch] = useState(false);
  const [showVaultMenu, setShowVaultMenu] = useState(false);
  const vaultMenuRef = useRef<HTMLDivElement | null>(null);
  const [draggingEntryPath, setDraggingEntryPath] = useState<string | null>(null);
  const [dropFolderTarget, setDropFolderTarget] = useState<string | null>(null);
  const [treeCtxMenu, setTreeCtxMenu] = useState<TreeContextMenuState | null>(null);
  const treeCtxMenuRef = useRef<HTMLDivElement | null>(null);
  const bookmarkSet = useMemo(() => new Set(bookmarks), [bookmarks]);

  const openTreeContextMenu = (
    e: React.MouseEvent,
    target: { kind: "node"; node: FileNode } | { kind: "root" }
  ) => {
    e.preventDefault();
    e.stopPropagation();
    const menuWidth = 224;
    const menuHeight =
      target.kind === "root" ? 130 : target.node.is_dir ? 280 : 340;
    const x = Math.max(8, Math.min(e.clientX, window.innerWidth - menuWidth - 8));
    const y = Math.max(8, Math.min(e.clientY, window.innerHeight - menuHeight - 8));
    setTreeCtxMenu(
      target.kind === "node"
        ? { kind: "node", node: target.node, x, y }
        : { kind: "root", x, y }
    );
  };

  useEffect(() => {
    if (!treeCtxMenu) return;
    const onDown = (e: MouseEvent) => {
      if (
        treeCtxMenuRef.current &&
        !treeCtxMenuRef.current.contains(e.target as Node)
      ) {
        setTreeCtxMenu(null);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setTreeCtxMenu(null);
    };
    const onClose = () => setTreeCtxMenu(null);
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    window.addEventListener("blur", onClose);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("blur", onClose);
    };
  }, [treeCtxMenu]);

  const closeVaultMenu = useCallback(() => setShowVaultMenu(false), []);
  useDismissiblePopover(vaultMenuRef, showVaultMenu, closeVaultMenu);
  const suppressNextClickRef = useRef(false);
  const treeRef = useRef<HTMLDivElement | null>(null);
  const addMenuRef = useRef<HTMLDivElement | null>(null);
  const stackedRef = useRef<HTMLDivElement | null>(null);
  const activeDragCleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    return () => {
      activeDragCleanupRef.current?.();
      activeDragCleanupRef.current = null;
    };
  }, []);

  const closeAddMenu = useCallback(() => setShowAddMenu(false), []);
  useDismissiblePopover(addMenuRef, showAddMenu, closeAddMenu);

  const hasFilesModule = config.modules.includes("files");
  const hasTagsModule = config.modules.includes("tags");

  const flatItems = useMemo<FlatItem[]>(() => {
    if (!hasFilesModule) return [];
    const res: FlatItem[] = [];
    const walk = (nodes: FileNode[], depth: number) => {
      for (const node of nodes) {
        res.push({ node, depth });
        if (node.is_dir && expandedDirs.has(node.path)) {
          walk(node.children, depth + 1);
        }
      }
    };
    walk(tree, 0);
    return res;
  }, [hasFilesModule, tree, expandedDirs]);

  const dockAsideRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!focused) return;
    if (treeRef.current) {
      treeRef.current.focus();
    } else if (dockAsideRef.current) {
      dockAsideRef.current.focus();
    }
  }, [focused]);

  useEffect(() => {
    if (cursorIdx >= flatItems.length && flatItems.length > 0) {
      setCursorIdx(flatItems.length - 1);
    }
  }, [flatItems.length, cursorIdx]);

  useEffect(() => {
    if (!focused) return;
    const activeEl = treeRef.current?.querySelector(".kb-cursor");
    if (activeEl && "scrollIntoView" in activeEl) {
      (activeEl as HTMLElement).scrollIntoView({ block: "nearest" });
    }
  }, [cursorIdx, focused]);

  const handleTreeKeyDown = (e: React.KeyboardEvent) => {
    if (flatItems.length === 0) return;
    if (e.key === "ArrowDown" || e.key === "j") {
      e.preventDefault();
      setCursorIdx((i) => Math.min(i + 1, flatItems.length - 1));
    } else if (e.key === "ArrowUp" || e.key === "k") {
      e.preventDefault();
      setCursorIdx((i) => Math.max(i - 1, 0));
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      const cur = flatItems[cursorIdx]?.node;
      if (cur?.is_dir && !expandedDirs.has(cur.path)) onToggleDir(cur.path);
    } else if (e.key === "ArrowLeft") {
      e.preventDefault();
      const curItem = flatItems[cursorIdx];
      const cur = curItem?.node;
      if (cur?.is_dir && expandedDirs.has(cur.path)) {
        onToggleDir(cur.path);
      } else if (curItem && curItem.depth > 0) {
        for (let idx = cursorIdx - 1; idx >= 0; idx--) {
          if (flatItems[idx].depth === curItem.depth - 1 && flatItems[idx].node.is_dir) {
            setCursorIdx(idx);
            break;
          }
        }
      }
    } else if (e.key === "Enter") {
      e.preventDefault();
      const cur = flatItems[cursorIdx]?.node;
      if (!cur) return;
      if (cur.is_dir) onToggleDir(cur.path);
      else {
        onSelectNote(cur.path);
        onFocusEditor();
      }
    } else if (e.key === "F2") {
      e.preventDefault();
      const cur = flatItems[cursorIdx]?.node;
      if (cur) onRenameEntry(cur);
    } else if (e.key === "Backspace" && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      const cur = flatItems[cursorIdx]?.node;
      if (cur) onDeleteEntry(cur);
    } else if (e.key === "n" && !e.metaKey && !e.ctrlKey && !e.altKey) {
      e.preventDefault();
      const cur = flatItems[cursorIdx]?.node;
      const folder = cur ? (cur.is_dir ? cur.path : cur.path.split("/").slice(0, -1).join("/")) : undefined;
      onCreateNote(folder || undefined);
    } else if (e.key === "N" && e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey) {
      e.preventDefault();
      const cur = flatItems[cursorIdx]?.node;
      const folder = cur ? (cur.is_dir ? cur.path : cur.path.split("/").slice(0, -1).join("/")) : undefined;
      onCreateFolder(folder || undefined);
    } else if (e.key === "b" && !e.metaKey && !e.ctrlKey && !e.altKey) {
      const cur = flatItems[cursorIdx]?.node;
      if (cur && !cur.is_dir) {
        e.preventDefault();
        onToggleBookmark(cur.path);
      }
    } else if (e.key === "Escape") {
      e.preventDefault();
      onFocusEditor();
    }
  };

  const handleResizeMouseDown = (e: React.MouseEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startW = config.width;
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";

    let rafId = 0;
    let pendingW = startW;

    const flushWidth = () => {
      rafId = 0;
      onUpdateDock((prev) => (prev.width === pendingW ? prev : { ...prev, width: pendingW }));
    };

    const onMove = (ev: MouseEvent) => {
      const delta = side === "left" ? ev.clientX - startX : startX - ev.clientX;
      pendingW = Math.max(195, Math.min(480, Math.round(startW + delta)));
      if (!rafId) rafId = requestAnimationFrame(flushWidth);
    };

    const onUp = () => {
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
        flushWidth();
      }
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      window.removeEventListener("blur", onUp);
      activeDragCleanupRef.current = null;
    };

    activeDragCleanupRef.current = onUp;
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    window.addEventListener("blur", onUp);
  };

  const handleStackedResizeMouseDown = (
    e: React.MouseEvent,
    upperMod: PanelModuleId,
    lowerMod: PanelModuleId
  ) => {
    e.preventDefault();
    e.stopPropagation();
    const container = stackedRef.current;
    if (!container) return;

    const upperEl = container.querySelector(
      `[data-stacked-mod="${upperMod}"]`
    ) as HTMLElement | null;
    const lowerEl = container.querySelector(
      `[data-stacked-mod="${lowerMod}"]`
    ) as HTMLElement | null;
    if (!upperEl || !lowerEl) return;

    const startY = e.clientY;
    const startUpperH = upperEl.getBoundingClientRect().height;
    const startLowerH = lowerEl.getBoundingClientRect().height;
    const totalH = Math.max(160, startUpperH + startLowerH);
    const prevUpperW = config.sectionWeights?.[upperMod] ?? 1;
    const prevLowerW = config.sectionWeights?.[lowerMod] ?? 1;
    const totalW = prevUpperW + prevLowerW;

    document.body.style.cursor = "row-resize";
    document.body.style.userSelect = "none";

    let rafId = 0;
    let pendingWeights: { upper: number; lower: number } | null = null;

    const flushWeights = () => {
      rafId = 0;
      if (!pendingWeights) return;
      const { upper, lower } = pendingWeights;
      pendingWeights = null;
      onUpdateDock((prev) => ({
        ...prev,
        sectionWeights: {
          ...(prev.sectionWeights || {}),
          [upperMod]: upper,
          [lowerMod]: lower,
        },
      }));
    };

    const onMove = (ev: MouseEvent) => {
      const dy = ev.clientY - startY;
      const minPx = 76;
      const nextUpperH = Math.max(minPx, Math.min(totalH - minPx, startUpperH + dy));
      const ratio = nextUpperH / totalH;
      pendingWeights = {
        upper: Number((totalW * ratio).toFixed(3)),
        lower: Number((totalW * (1 - ratio)).toFixed(3)),
      };
      if (!rafId) rafId = requestAnimationFrame(flushWeights);
    };

    const onUp = () => {
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
        flushWeights();
      }
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      window.removeEventListener("blur", onUp);
      activeDragCleanupRef.current = null;
    };

    activeDragCleanupRef.current = onUp;
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    window.addEventListener("blur", onUp);
  };

  const closeModule = (mod: PanelModuleId) => {
    onUpdateDock((prev) => {
      const nextMods = prev.modules.filter((m) => m !== mod);
      const nextActive =
        prev.activeTab === mod ? nextMods[0] || prev.activeTab : prev.activeTab;
      return { ...prev, modules: nextMods, activeTab: nextActive };
    });
  };

  const reorderModule = (mod: PanelModuleId, delta: -1 | 1) => {
    onUpdateDock((prev) => {
      const idx = prev.modules.indexOf(mod);
      const target = idx + delta;
      if (idx === -1 || target < 0 || target >= prev.modules.length) return prev;
      const next = [...prev.modules];
      [next[idx], next[target]] = [next[target], next[idx]];
      return { ...prev, modules: next };
    });
  };

  const toggleCollapse = (mod: PanelModuleId) => {
    onUpdateDock((prev) => {
      const exists = prev.collapsed.includes(mod);
      return {
        ...prev,
        collapsed: exists
          ? prev.collapsed.filter((m) => m !== mod)
          : [...prev.collapsed, mod],
      };
    });
  };

  const startModulePointerDrag = (e: React.MouseEvent, mod: PanelModuleId) => {
    if (e.button !== 0) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest("button")) return;

    e.preventDefault();

    const startX = e.clientX;
    const startY = e.clientY;
    let isDragging = false;
    let ghostEl: HTMLDivElement | null = null;
    let lastDockEl: HTMLElement | null = null;
    let lastModEl: HTMLElement | null = null;

    const clearHighlights = () => {
      if (lastDockEl) {
        lastDockEl.classList.remove("drag-over");
        lastDockEl = null;
      }
      if (lastModEl) {
        lastModEl.classList.remove("drop-target");
        lastModEl = null;
      }
    };

    const finishDrag = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      window.removeEventListener("blur", onCancel);
      activeDragCleanupRef.current = null;

      document.body.classList.remove("is-dragging-panel");
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
      if (ghostEl) {
        ghostEl.remove();
        ghostEl = null;
      }
      clearHighlights();
    };

    const onCancel = () => {
      finishDrag();
    };

    const onMove = (ev: MouseEvent) => {
      if (!isDragging) {
        if (Math.hypot(ev.clientX - startX, ev.clientY - startY) < 6) return;
        isDragging = true;
        window.getSelection()?.removeAllRanges();
        document.body.classList.add("is-dragging-panel");
        document.body.style.cursor = "grabbing";
        document.body.style.userSelect = "none";

        ghostEl = document.createElement("div");
        ghostEl.className = "dock-drag-ghost";
        ghostEl.textContent = MODULE_META[mod].label;
        document.body.appendChild(ghostEl);
      }

      ev.preventDefault();

      if (ghostEl) {
        ghostEl.style.left = `${ev.clientX + 12}px`;
        ghostEl.style.top = `${ev.clientY - 14}px`;
      }

      clearHighlights();
      const els = document.elementsFromPoint(ev.clientX, ev.clientY) as HTMLElement[];
      const dockEl = els.find((el) => el.hasAttribute("data-drop-dock")) || null;
      const modEl = els.find((el) => el.hasAttribute("data-drop-mod")) || null;

      if (dockEl) {
        dockEl.classList.add("drag-over");
        lastDockEl = dockEl;
      }
      if (modEl && modEl.getAttribute("data-drop-mod") !== mod) {
        modEl.classList.add("drop-target");
        lastModEl = modEl;
      }
    };

    const onUp = (ev: MouseEvent) => {
      const wasDragging = isDragging;
      finishDrag();

      if (!wasDragging) return;

      suppressNextClickRef.current = true;
      setTimeout(() => {
        suppressNextClickRef.current = false;
      }, 60);

      const els = document.elementsFromPoint(ev.clientX, ev.clientY) as HTMLElement[];
      const dockEl = els.find((el) => el.hasAttribute("data-drop-dock"));
      if (!dockEl) return;

      const targetSide = dockEl.getAttribute("data-drop-dock") as DockSide | null;
      if (!targetSide) return;

      const modEl = els.find((el) => el.hasAttribute("data-drop-mod"));
      const targetMod = (modEl?.getAttribute("data-drop-mod") as PanelModuleId | null) || undefined;

      if (targetSide === side && targetMod === mod) return;
      onMoveModuleToSide(mod, side, targetSide, targetMod);
    };

    activeDragCleanupRef.current = finishDrag;
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    window.addEventListener("blur", onCancel);
  };

  const moduleIcon = (mod: PanelModuleId) => {
    switch (mod) {
      case "files":
        return <Folder size={12} />;
      case "tags":
        return <Hash size={12} />;
      case "bookmarks":
        return <Bookmark size={12} />;
      case "backlinks":
        return <ArrowDownLeft size={12} />;
      case "outline":
        return <ListTree size={12} />;
      case "graph":
        return <Network size={12} />;
    }
  };

  const moduleCount = (mod: PanelModuleId): string => {
    if (mod === "tags") return ` (${Object.keys(tags).length})`;
    if (mod === "bookmarks" && bookmarkItems.length > 0) return ` (${bookmarkItems.length})`;
    if (mod === "backlinks") return ` (${backlinks.length})`;
    if (mod === "outline" && headings.length > 0) return ` (${headings.length})`;
    return "";
  };

  const vaultName = vaultPath.split("/").filter(Boolean).pop() || "Vault";

  const tagTree = useMemo<TagTreeNode[]>(() => {
    if (!hasTagsModule) return [];
    const q = tagFilter.trim().toLowerCase().replace(/^#/, "");
    const filtered = Object.entries(tags).filter(
      ([tag]) => !q || tag.toLowerCase().includes(q)
    );
    const rootMap = new Map<string, MutableTagTreeNode>();

    const ensureNode = (
      map: Map<string, MutableTagTreeNode>,
      segment: string,
      fullPath: string
    ): MutableTagTreeNode => {
      let node = map.get(segment);
      if (!node) {
        node = {
          segment,
          fullPath,
          directNotes: [],
          allNotes: [],
          children: [],
          _childMap: new Map(),
          _noteSet: new Set<string>(),
        };
        map.set(segment, node);
      }
      return node;
    };

    for (const [tag, notePaths] of filtered) {
      const parts = tag.split("/").filter(Boolean);
      if (parts.length === 0) continue;
      let curMap: Map<string, MutableTagTreeNode> = rootMap;
      let acc = "";
      let lastNode: MutableTagTreeNode | null = null;
      for (const seg of parts) {
        acc = acc ? `${acc}/${seg}` : seg;
        const node = ensureNode(curMap, seg, acc);
        for (const p of notePaths) node._noteSet.add(p);
        lastNode = node;
        curMap = node._childMap;
      }
      if (lastNode) {
        lastNode.directNotes = notePaths;
      }
    }

    const finalize = (map: Map<string, MutableTagTreeNode>): TagTreeNode[] => {
      const list: TagTreeNode[] = Array.from(map.values()).map((n) => ({
        segment: n.segment,
        fullPath: n.fullPath,
        directNotes: n.directNotes,
        allNotes: Array.from(n._noteSet),
        children: finalize(n._childMap),
      }));
      if (tagSort === "alpha") {
        list.sort((a, b) => a.segment.localeCompare(b.segment));
      } else {
        list.sort((a, b) => b.allNotes.length - a.allNotes.length || a.segment.localeCompare(b.segment));
      }
      return list;
    };

    return finalize(rootMap);
  }, [hasTagsModule, tags, tagFilter, tagSort]);
  const hiddenModules = ALL_MODULES.filter(
    (m) => !config.modules.includes(m) && !otherSideModules.includes(m)
  );
  const activeTab = config.modules.includes(config.activeTab)
    ? config.activeTab
    : config.modules[0];

  const renderModuleBody = (mod: PanelModuleId) => {
    if (mod === "files") {
      return (
        <div className="dock-module-body">
          <div className="vault-mini-bar">
            <div className="vault-switcher-anchor" ref={vaultMenuRef}>
              <button
                type="button"
                className={`vault-switcher ${showVaultMenu ? "active" : ""}`}
                onClick={() => setShowVaultMenu((v) => !v)}
                aria-expanded={showVaultMenu}
                aria-haspopup="menu"
                title={t("dock.vaultTitle", { path: vaultPath })}
                data-shortcut="⌘O"
              >
                <FolderInput size={13} />
                <span className="truncate">{vaultName}</span>
                <ChevronDown size={11} className="vault-switcher-caret" />
              </button>
              {showVaultMenu && (
                <div className="topbar-popover-menu vault-switcher-menu" role="menu">
                  <div className="topbar-popover-header">{t("vault.switchTitle")}</div>
                  {knownVaults.map((vp) => {
                    const label = vp.split("/").filter(Boolean).pop() || vp;
                    const isCurrent = vp === vaultPath;
                    const shortPath = vp.replace(/^\/Users\/[^/]+/, "~");
                    return (
                      <button
                        key={vp}
                        type="button"
                        role="menuitem"
                        className={`topbar-popover-item vault-menu-item ${isCurrent ? "active" : ""}`}
                        onClick={() => {
                          setShowVaultMenu(false);
                          if (!isCurrent) onSwitchVaultPath(vp);
                        }}
                        title={vp}
                      >
                        <div className="vault-menu-text">
                          <span className="vault-menu-name truncate">{label}</span>
                          <span className="vault-menu-path truncate">{shortPath}</span>
                        </div>
                        {isCurrent && <Check size={12} className="vault-menu-check" />}
                      </button>
                    );
                  })}
                  <div className="tab-context-sep" />
                  <button
                    type="button"
                    role="menuitem"
                    className="topbar-popover-item"
                    onClick={() => {
                      setShowVaultMenu(false);
                      onChangeVault();
                    }}
                  >
                    <FolderOpen size={13} />
                    <span>{t("vault.openOtherFolder")}</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className="topbar-popover-item"
                    onClick={() => {
                      setShowVaultMenu(false);
                      onOpenCloudSettings();
                    }}
                  >
                    <Cloud size={13} />
                    <span>{t("vault.manageCloud")}</span>
                  </button>
                </div>
              )}
            </div>
            <div className="sidebar-actions">
              <button
                className="icon-btn"
                onClick={() => onCreateNote()}
                title={t("dock.newNote")}
                data-shortcut={shortcuts?.newNote ? formatShortcut(shortcuts.newNote) : undefined}
              >
                <FilePlus size={13} />
              </button>
              {onCreateCanvas && (
                <button
                  className="icon-btn"
                  onClick={() => onCreateCanvas()}
                  title={t("canvas.newCanvas")}
                  data-shortcut={shortcuts?.newCanvas ? formatShortcut(shortcuts.newCanvas) : undefined}
                >
                  <LayoutGrid size={13} />
                </button>
              )}
              <button
                className="icon-btn"
                onClick={() => onCreateFolder()}
                title={t("dock.newFolder")}
                data-shortcut={shortcuts?.newFolder ? formatShortcut(shortcuts.newFolder) : undefined}
              >
                <FolderPlus size={13} />
              </button>
            </div>
          </div>
          {bookmarks.length > 0 && (
            <div className="bookmarks-section">
              <button
                type="button"
                className="bookmarks-header"
                onClick={() => setBookmarksOpen((v) => !v)}
              >
                {bookmarksOpen ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
                <span>{t("dock.bookmarksLabel")}</span>
                <span className="bookmarks-count">{bookmarks.length}</span>
              </button>
              {bookmarksOpen && (
                <div className="bookmarks-list">
                  {bookmarks.map((bmPath) => {
                    const bmName = bmPath.split("/").pop()?.replace(/\.md$/i, "") || bmPath;
                    const isAct = bmPath === activePath;
                    const bmNode: FileNode = {
                      name: bmName,
                      path: bmPath,
                      is_dir: false,
                      children: [],
                    };
                    const isCtxTarget =
                      treeCtxMenu?.kind === "node" && treeCtxMenu.node.path === bmPath;
                    return (
                      <div
                        key={bmPath}
                        className={`tree-row bookmark-row ${isAct ? "selected" : ""} ${isCtxTarget ? "ctx-active" : ""}`}
                        onClick={() => onSelectNote(bmPath)}
                        onContextMenu={(e) =>
                          openTreeContextMenu(e, { kind: "node", node: bmNode })
                        }
                        title={bmPath}
                      >
                        <span className="tree-icon">
                          <FileText size={13} />
                        </span>
                        <span className="tree-label truncate">{bmName}</span>
                        <button
                          type="button"
                          className="bookmark-remove-btn"
                          title={t("dock.unbookmark")}
                          aria-label={t("dock.unbookmark")}
                          onClick={(e) => {
                            e.stopPropagation();
                            onToggleBookmark(bmPath);
                          }}
                        >
                          <Star size={11} className="bookmark-star-filled bookmark-remove-star" />
                          <X size={12} className="bookmark-remove-x" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
          <div
            ref={treeRef}
            tabIndex={0}
            className={`tree-list ${dropFolderTarget === "" ? "tree-root-drop" : ""}`}
            onKeyDown={handleTreeKeyDown}
            onContextMenu={(e) => openTreeContextMenu(e, { kind: "root" })}
            onDragOver={(e) => {
              if (!draggingEntryPath) return;
              e.preventDefault();
              e.dataTransfer.dropEffect = "move";
              if (dropFolderTarget !== "") setDropFolderTarget("");
            }}
            onDragLeave={(e) => {
              if (e.currentTarget === e.target && dropFolderTarget === "") {
                setDropFolderTarget(null);
              }
            }}
            onDrop={(e) => {
              e.preventDefault();
              const src =
                draggingEntryPath || e.dataTransfer.getData("application/x-monomd-path");
              setDraggingEntryPath(null);
              setDropFolderTarget(null);
              if (src && src.includes("/")) {
                onMoveEntry(src, "");
              }
            }}
            aria-label={t("dock.treeAria")}
          >
            {flatItems.length === 0 ? (
              <div className="empty-hint">{t("dock.noNotes")}</div>
            ) : (
              flatItems.map(({ node, depth }, idx) => {
                const isSelected = node.path === activePath;
                const isCursor = focused && idx === cursorIdx;
                const isOpen = expandedDirs.has(node.path);
                const isBookmarked = !node.is_dir && bookmarkSet.has(node.path);
                const isDropHere =
                  node.is_dir &&
                  dropFolderTarget === node.path &&
                  draggingEntryPath !== node.path &&
                  !(draggingEntryPath && node.path.startsWith(`${draggingEntryPath}/`));
                const isCtxTarget =
                  treeCtxMenu?.kind === "node" && treeCtxMenu.node.path === node.path;
                return (
                  <div
                    key={node.path}
                    draggable
                    onContextMenu={(e) =>
                      openTreeContextMenu(e, { kind: "node", node })
                    }
                    onDragStart={(e) => {
                      setDraggingEntryPath(node.path);
                      e.dataTransfer.effectAllowed = "move";
                      e.dataTransfer.setData("application/x-monomd-path", node.path);
                    }}
                    onDragOver={(e) => {
                      if (!draggingEntryPath || !node.is_dir) return;
                      if (
                        draggingEntryPath === node.path ||
                        node.path.startsWith(`${draggingEntryPath}/`)
                      ) {
                        return;
                      }
                      e.preventDefault();
                      e.stopPropagation();
                      e.dataTransfer.dropEffect = "move";
                      if (dropFolderTarget !== node.path) setDropFolderTarget(node.path);
                    }}
                    onDragLeave={(e) => {
                      if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
                      if (dropFolderTarget === node.path) setDropFolderTarget(null);
                    }}
                    onDrop={(e) => {
                      if (!node.is_dir) return;
                      e.preventDefault();
                      e.stopPropagation();
                      const src =
                        draggingEntryPath || e.dataTransfer.getData("application/x-monomd-path");
                      setDraggingEntryPath(null);
                      setDropFolderTarget(null);
                      if (
                        src &&
                        src !== node.path &&
                        !node.path.startsWith(`${src}/`)
                      ) {
                        onMoveEntry(src, node.path);
                      }
                    }}
                    onDragEnd={() => {
                      setDraggingEntryPath(null);
                      setDropFolderTarget(null);
                    }}
                    className={`tree-row ${isSelected ? "selected" : ""} ${isCursor ? "kb-cursor" : ""} ${isDropHere ? "tree-drop-target" : ""} ${isCtxTarget ? "ctx-active" : ""}`}
                    style={{ paddingLeft: 10 + depth * 14 }}
                    onClick={() => {
                      setCursorIdx(idx);
                      if (node.is_dir) onToggleDir(node.path);
                      else onSelectNote(node.path);
                    }}
                  >
                    <span className="tree-chevron">
                      {node.is_dir ? (
                        isOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />
                      ) : null}
                    </span>
                    <span className="tree-icon">
                      {node.is_dir ? (
                        isOpen ? <FolderOpen size={14} /> : <Folder size={14} />
                      ) : node.path.toLowerCase().endsWith(".canvas") ? (
                        <LayoutGrid size={14} />
                      ) : (
                        <FileText size={14} />
                      )}
                    </span>
                    <span className="tree-label truncate">{node.name}</span>
                    {isBookmarked && (
                      <button
                        type="button"
                        className="tree-bookmark-indicator"
                        title={t("dock.unbookmark")}
                        aria-label={t("dock.unbookmark")}
                        onClick={(e) => {
                          e.stopPropagation();
                          onToggleBookmark(node.path);
                        }}
                      >
                        <Star size={11} className="bookmark-star-filled" />
                      </button>
                    )}
                    <span className="tree-row-actions" onClick={(e) => e.stopPropagation()}>
                      {node.is_dir && (
                        <>
                          <button
                            type="button"
                            className="mini-btn"
                            title={t("dock.ctx.newNoteHere")}
                            onClick={() => onCreateNote(node.path)}
                          >
                            <FilePlus size={11} />
                          </button>
                          <button
                            type="button"
                            className="mini-btn"
                            title={t("dock.ctx.newSubfolder")}
                            onClick={() => onCreateFolder(node.path)}
                          >
                            <FolderPlus size={11} />
                          </button>
                        </>
                      )}
                      {!node.is_dir && (
                        <button
                          type="button"
                          className={`mini-btn ${isBookmarked ? "active" : ""}`}
                          title={isBookmarked ? t("dock.unbookmark") : t("dock.bookmark")}
                          data-shortcut={shortcuts?.toggleBookmark ? formatShortcut(shortcuts.toggleBookmark) : undefined}
                          onClick={() => onToggleBookmark(node.path)}
                        >
                          <Star size={11} className={isBookmarked ? "bookmark-star-filled" : ""} />
                        </button>
                      )}
                      <button
                        type="button"
                        className="mini-btn"
                        title={t("dock.rename")}
                        data-shortcut="F2"
                        onClick={() => onRenameEntry(node)}
                      >
                        <Edit3 size={11} />
                      </button>
                      <button
                        type="button"
                        className="mini-btn danger"
                        title={t("dock.delete")}
                        data-shortcut="⌘⌫"
                        onClick={() => onDeleteEntry(node)}
                      >
                        <Trash2 size={11} />
                      </button>
                    </span>
                  </div>
                );
              })
            )}
          </div>
        </div>
      );
    }

    if (mod === "tags") {
      return (
        <div className="tags-panel-wrap">
          <div className="tags-toolbar">
            <div className="tags-search">
              <Search size={12} />
              <input
                value={tagFilter}
                onChange={(e) => setTagFilter(e.target.value)}
                placeholder={t("dock.filterTags")}
              />
              {tagFilter && (
                <button
                  className="micro-btn"
                  onClick={() => setTagFilter("")}
                  title={t("dock.clearFilter")}
                >
                  <X size={11} />
                </button>
              )}
            </div>
            <button
              className="mini-btn"
              onClick={() => setTagSort((s) => (s === "count" ? "alpha" : "count"))}
              title={tagSort === "count" ? t("dock.sortAZ") : t("dock.sortCount")}
            >
              {tagSort === "count" ? (
                <ArrowDownWideNarrow size={13} />
              ) : (
                <ArrowDownAZ size={13} />
              )}
            </button>
          </div>
          <div className="tag-list">
            {tagTree.length === 0 ? (
              <div className="empty-hint">
                {tagFilter
                  ? t("dock.noTagsFor", { filter: tagFilter })
                  : t("dock.noTagsHint")}
              </div>
            ) : (
              (() => {
                const renderTagNode = (node: TagTreeNode, depth: number): React.ReactNode => {
                  const hasChildren = node.children.length > 0;
                  const isCollapsed = collapsedTagGroups.has(node.fullPath) && !tagFilter.trim();
                  const isSelected = activeTag === node.fullPath;
                  const displayNotes = node.directNotes.length > 0 ? node.directNotes : node.allNotes;
                  return (
                    <div key={node.fullPath} className="tag-group">
                      <div
                        className={`tag-row ${isSelected ? "selected" : ""} ${depth > 0 ? "nested" : ""}`}
                        style={{ paddingLeft: `${8 + depth * 14}px` }}
                      >
                        {hasChildren ? (
                          <button
                            type="button"
                            className="tag-chevron-btn"
                            onClick={(e) => {
                              e.stopPropagation();
                              setCollapsedTagGroups((prev) => {
                                const next = new Set(prev);
                                if (next.has(node.fullPath)) next.delete(node.fullPath);
                                else next.add(node.fullPath);
                                return next;
                              });
                            }}
                            aria-label={node.fullPath}
                            aria-expanded={!isCollapsed}
                          >
                            {isCollapsed ? <ChevronRight size={12} /> : <ChevronDown size={12} />}
                          </button>
                        ) : (
                          <Hash size={12} />
                        )}
                        <button
                          type="button"
                          className="tag-label-btn truncate"
                          onClick={() => onSelectTag(isSelected ? null : node.fullPath)}
                        >
                          <span className="truncate">{depth > 0 ? node.segment : `#${node.segment}`}</span>
                        </button>
                        {onRenameTag && (
                          <button
                            type="button"
                            className="tag-rename-btn"
                            title={t("dock.renameTag")}
                            aria-label={t("dock.renameTag")}
                            onClick={(e) => {
                              e.stopPropagation();
                              onRenameTag(node.fullPath);
                            }}
                          >
                            <Pencil size={11} />
                          </button>
                        )}
                        <span className="badge">{node.allNotes.length}</span>
                      </div>
                      {isSelected && (
                        <div className="tag-notes" style={{ paddingLeft: `${12 + depth * 12}px` }}>
                          {displayNotes.map((p) => (
                            <button
                              key={p}
                              className={`tag-note-item ${p === activePath ? "selected" : ""}`}
                              onClick={() => onSelectNote(p)}
                            >
                              <FileText size={12} />
                              <span className="truncate">
                                {p.split("/").pop()?.replace(/\.md$/i, "")}
                              </span>
                            </button>
                          ))}
                        </div>
                      )}
                      {hasChildren && !isCollapsed && (
                        <div className="tag-children">
                          {node.children.map((child) => renderTagNode(child, depth + 1))}
                        </div>
                      )}
                    </div>
                  );
                };
                return tagTree.map((node) => renderTagNode(node, 0));
              })()
            )}
          </div>
        </div>
      );
    }

    if (mod === "bookmarks") {
      const q = bmFilter.trim().toLowerCase();
      const filteredItems = bookmarkItems.filter(
        (item) =>
          !q ||
          item.title.toLowerCase().includes(q) ||
          (item.snippet && item.snippet.toLowerCase().includes(q)) ||
          (item.query && item.query.toLowerCase().includes(q))
      );

      const toggleSmartFolder = (id: string) =>
        setOpenSmartFolders((prev) => {
          const next = new Set(prev);
          if (!next.delete(id)) next.add(id);
          return next;
        });

      const activateBookmarkItem = (item: BookmarkItem) => {
        if (item.kind === "note" && item.path) {
          onSelectNote(item.path);
          onFocusEditor();
        } else if (item.kind === "heading" && item.path) {
          onSelectNote(item.path, item.line);
          onFocusEditor();
        } else if (item.kind === "search" && item.query) {
          toggleSmartFolder(item.id);
        } else if (item.kind === "snippet" && item.snippet) {
          if (onInsertSnippet) onInsertSnippet(item.snippet);
          else onCopyText(item.snippet);
        }
      };

      return (
        <div
          className="dock-module-body bookmarks-panel"
          tabIndex={0}
          onKeyDown={(e) => {
            if ((e.target as HTMLElement).tagName === "INPUT") return;
            if (filteredItems.length === 0) return;
            if (e.key === "ArrowDown" || e.key === "j") {
              e.preventDefault();
              setBmCursorIdx((i) => Math.min(i + 1, filteredItems.length - 1));
            } else if (e.key === "ArrowUp" || e.key === "k") {
              e.preventDefault();
              setBmCursorIdx((i) => Math.max(i - 1, 0));
            } else if (e.key === "Enter") {
              e.preventDefault();
              const clampedIdx = Math.min(bmCursorIdx, filteredItems.length - 1);
              const cur = filteredItems[clampedIdx];
              if (cur) activateBookmarkItem(cur);
            } else if (e.key === "Backspace" && (e.metaKey || e.ctrlKey)) {
              e.preventDefault();
              const clampedIdx = Math.min(bmCursorIdx, filteredItems.length - 1);
              const cur = filteredItems[clampedIdx];
              if (cur) onRemoveBookmarkItem?.(cur.id);
            } else if (e.key === "Escape") {
              e.preventDefault();
              onFocusEditor();
            }
          }}
        >
          <div className="tag-filter-bar">
            <Search size={12} />
            <input
              className="tag-filter-input"
              value={bmFilter}
              onChange={(e) => {
                setBmFilter(e.target.value);
                setBmCursorIdx(0);
              }}
              placeholder={t("bookmarks.filterPlaceholder")}
            />
            {bmFilter && (
              <button
                type="button"
                className="tag-filter-clear"
                onClick={() => setBmFilter("")}
              >
                <X size={11} />
              </button>
            )}
          </div>

          <div className="bm-quick-actions">
            {activePath && (
              <button
                type="button"
                className="bm-action-chip"
                onClick={() => onToggleBookmark(activePath)}
                title={t("bookmarks.toggleActiveNote")}
              >
                <Star size={11} />
                <span>{t("bookmarks.addNote")}</span>
              </button>
            )}
            {activePath && onBookmarkActiveHeading && (
              <button
                type="button"
                className="bm-action-chip"
                onClick={onBookmarkActiveHeading}
                title={t("bookmarks.addHeadingTitle")}
              >
                <Heading size={11} />
                <span>{t("bookmarks.addHeading")}</span>
              </button>
            )}
            <button
              type="button"
              className="bm-action-chip"
              onClick={() => {
                setShowNewSearch((v) => !v);
                setShowNewBmGroup(false);
              }}
              title={t("bookmarks.addSearchTitle")}
            >
              <Search size={11} />
              <span>{t("bookmarks.addSearch")}</span>
            </button>
            <button
              type="button"
              className="bm-action-chip"
              onClick={() => {
                setShowNewBmGroup((v) => !v);
                setShowNewSearch(false);
              }}
              title={t("bookmarks.addGroupTitle")}
            >
              <FolderPlus size={11} />
              <span>{t("bookmarks.addGroup")}</span>
            </button>
          </div>

          {showNewBmGroup && (
            <form
              className="bm-inline-form"
              onSubmit={(e) => {
                e.preventDefault();
                if (newBmGroupName.trim()) {
                  onAddBookmarkGroup?.(newBmGroupName.trim());
                  setNewBmGroupName("");
                  setShowNewBmGroup(false);
                }
              }}
            >
              <input
                className="bm-inline-input"
                value={newBmGroupName}
                autoFocus
                placeholder={t("bookmarks.newGroupPlaceholder")}
                onChange={(e) => setNewBmGroupName(e.target.value)}
              />
              <button type="submit" className="mini-btn">
                <Check size={12} />
              </button>
            </form>
          )}

          {showNewSearch && (
            <form
              className="bm-inline-form"
              onSubmit={(e) => {
                e.preventDefault();
                if (newSavedSearch.trim()) {
                  onBookmarkSearch?.(newSavedSearch.trim());
                  setNewSavedSearch("");
                  setShowNewSearch(false);
                }
              }}
            >
              <input
                className="bm-inline-input"
                value={newSavedSearch}
                autoFocus
                placeholder={t("bookmarks.newSearchPlaceholder")}
                onChange={(e) => setNewSavedSearch(e.target.value)}
              />
              <button type="submit" className="mini-btn">
                <Check size={12} />
              </button>
            </form>
          )}

          <div className="panel-scroll bm-groups-list">
            {bookmarkGroups.map((group) => {
              const groupItems = filteredItems.filter((i) => i.groupId === group.id);
              const collapsed = Boolean(group.collapsed) && !q;
              return (
                <div key={group.id} className="bm-group">
                  <div className="bm-group-header">
                    <button
                      type="button"
                      className="bm-group-toggle"
                      onClick={() => onToggleBookmarkGroup?.(group.id)}
                    >
                      {collapsed ? <ChevronRight size={12} /> : <ChevronDown size={12} />}
                      <span className="truncate">{group.name}</span>
                      <span className="badge">{groupItems.length}</span>
                    </button>
                    {bookmarkGroups.length > 1 && onDeleteBookmarkGroup && (
                      <button
                        type="button"
                        className="bm-remove-btn"
                        title={t("bookmarks.deleteGroup")}
                        onClick={() => onDeleteBookmarkGroup(group.id)}
                      >
                        <Trash2 size={11} />
                      </button>
                    )}
                  </div>
                  {!collapsed && (
                    <div className="bm-group-items">
                      {groupItems.length === 0 ? (
                        <div className="bm-empty-group">{t("bookmarks.emptyGroup")}</div>
                      ) : (
                        groupItems.map((item) => {
                          const flatIdx = filteredItems.indexOf(item);
                          const effectiveBmCursor = Math.min(
                            bmCursorIdx,
                            Math.max(0, filteredItems.length - 1)
                          );
                          const isCursor = flatIdx === effectiveBmCursor;
                          return (
                            <Fragment key={item.id}>
                            <div
                              className={`bm-item-row ${isCursor ? "kb-cursor" : ""}`}
                              onClick={() => {
                                setBmCursorIdx(flatIdx);
                                activateBookmarkItem(item);
                              }}
                              title={
                                item.kind === "snippet"
                                  ? item.snippet
                                  : item.kind === "search"
                                    ? item.query
                                    : item.path
                              }
                            >
                              <span className="bm-item-icon">
                                {item.kind === "note" && <FileText size={12} />}
                                {item.kind === "heading" && <Heading size={12} />}
                                {item.kind === "search" &&
                                  (openSmartFolders.has(item.id) ? (
                                    <FolderOpen size={12} />
                                  ) : (
                                    <FolderSearch size={12} />
                                  ))}
                                {item.kind === "snippet" && <Quote size={12} />}
                              </span>
                              <div className="bm-item-text">
                                <span className="truncate">{item.title}</span>
                                {item.kind === "snippet" && item.snippet && (
                                  <span className="bm-item-sub truncate">{item.snippet}</span>
                                )}
                              </div>
                              {item.kind === "snippet" && item.snippet && (
                                <button
                                  type="button"
                                  className="bm-remove-btn"
                                  title={t("preview.copy")}
                                  aria-label={t("preview.copy")}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    onCopyText(item.snippet!);
                                  }}
                                >
                                  <Copy size={11} />
                                </button>
                              )}
                              {item.kind === "search" && item.query && (
                                <button
                                  type="button"
                                  className="bm-remove-btn"
                                  title={t("smartFolder.openSearch")}
                                  aria-label={t("smartFolder.openSearch")}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    onRunSavedSearch?.(item.query!);
                                  }}
                                >
                                  <Search size={11} />
                                </button>
                              )}
                              <button
                                type="button"
                                className="bm-remove-btn"
                                title={t("bookmarks.removeItem")}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onRemoveBookmarkItem?.(item.id);
                                }}
                              >
                                <X size={11} />
                              </button>
                            </div>
                            {item.kind === "search" &&
                              item.query &&
                              openSmartFolders.has(item.id) && (
                                <SavedSearchResults
                                  query={item.query}
                                  indexRevision={indexRevision}
                                  activePath={activePath}
                                  onSearch={onSearchVault}
                                  onSelectNote={onSelectNote}
                                />
                              )}
                            </Fragment>
                          );
                        })
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      );
    }

    if (mod === "backlinks") {
      return (
        <div className="panel-scroll">
          <div className="section-label">
            <ArrowDownLeft size={12} /> {t("dock.backlinks", { count: backlinks.length })}
          </div>
          {backlinks.length === 0 ? (
            <div className="empty-hint">{t("dock.noBacklinks")}</div>
          ) : (
            backlinks.map((bl, idx) => (
              <button
                key={`${bl.source_path}-${bl.line}-${idx}`}
                className="backlink-card"
                onClick={() => onSelectNote(bl.source_path, bl.line)}
              >
                <div className="backlink-title">
                  <span>{bl.source_name}</span>
                  <span className="line-pill">L{bl.line}</span>
                </div>
                <div className="backlink-snippet">{bl.snippet}</div>
              </button>
            ))
          )}
          <div className="section-label" style={{ marginTop: 14 }}>
            <Link2 size={12} /> {t("dock.unlinkedMentions", { count: unlinkedMentions.length })}
          </div>
          {unlinkedMentions.length === 0 ? (
            <div className="empty-hint">{t("dock.noUnlinkedMentions")}</div>
          ) : (
            unlinkedMentions.map((um, idx) => (
              <div
                key={`um-${um.source_path}-${um.line}-${idx}`}
                className="backlink-card unlinked-card"
              >
                <div className="backlink-title">
                  <button
                    type="button"
                    className="unlinked-open-btn truncate"
                    onClick={() => onSelectNote(um.source_path, um.line)}
                  >
                    {um.source_name}
                  </button>
                  <span className="line-pill">L{um.line}</span>
                  <button
                    type="button"
                    className="unlinked-link-btn"
                    title={t("dock.linkMentionTip", { term: um.matched_text })}
                    onClick={() => onLinkUnlinkedMention(um)}
                  >
                    <Link2 size={11} />
                    <span>{t("dock.linkMention")}</span>
                  </button>
                </div>
                <div
                  className="backlink-snippet"
                  onClick={() => onSelectNote(um.source_path, um.line)}
                >
                  {um.snippet}
                </div>
              </div>
            ))
          )}
          <div className="section-label" style={{ marginTop: 14 }}>
            <Sparkles size={12} /> {t("dock.relatedNotes", { count: relatedNotes.length })}
          </div>
          {relatedNotes.length === 0 ? (
            <div className="empty-hint">{t("dock.noRelatedNotes")}</div>
          ) : (
            relatedNotes.map((rn) => (
              <div
                key={`rel-${rn.path}`}
                className="backlink-card related-card"
              >
                <div className="backlink-title">
                  <button
                    type="button"
                    className="unlinked-open-btn truncate"
                    onClick={() => onSelectNote(rn.path)}
                    title={rn.folder ? `${rn.folder}/${rn.name}` : rn.name}
                  >
                    {rn.name}
                  </button>
                  <span className="related-score">{rn.score}%</span>
                  {rn.already_linked ? (
                    <span className="related-linked-badge">
                      {t("dock.relatedLinkedBadge")}
                    </span>
                  ) : (
                    onInsertRelatedLink && (
                      <button
                        type="button"
                        className="unlinked-link-btn"
                        title={t("dock.insertRelatedLink", { name: rn.name })}
                        onClick={() => onInsertRelatedLink(rn.name)}
                      >
                        <Link2 size={11} />
                        <span>{t("dock.linkMention")}</span>
                      </button>
                    )
                  )}
                </div>
                {(rn.shared_tags.length > 0 || rn.shared_terms.length > 0) && (
                  <div
                    className="related-reasons"
                    onClick={() => onSelectNote(rn.path)}
                  >
                    {rn.shared_tags.map((tg) => (
                      <span key={`rt-${tg}`} className="related-tag-chip">
                        #{tg}
                      </span>
                    ))}
                    {rn.shared_terms.map((term) => (
                      <span key={`rw-${term}`} className="related-term-chip">
                        {term}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            ))
          )}
          <div className="section-label" style={{ marginTop: 14 }}>
            <ArrowUpRight size={12} /> {t("dock.outgoing", { count: outgoingLinks.length })}
          </div>
          {outgoingLinks.length === 0 ? (
            <div className="empty-hint">
              {t("dock.typeLinkBefore")}<code>[[{t("dock.term")}]]</code>{t("dock.typeLinkAfter")}
            </div>
          ) : (
            <div className="outgoing-list">
              {outgoingLinks.map((target) => {
                const noteKey = target.split("#")[0].trim().replace(/\.md$/i, "").toLowerCase();
                const exists = existingNoteKeys.has(noteKey);
                return (
                  <button
                    key={target}
                    className={`outgoing-pill ${exists ? "" : "ghost"}`}
                    onClick={() => onFollowLink(target)}
                    title={
                      exists
                        ? t("dock.openTarget", { target })
                        : t("dock.targetMissing", { target })
                    }
                  >
                    <span className="truncate">{target}</span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      );
    }

    if (mod === "outline") {
      return (
        <div className="panel-scroll">
          {headings.length === 0 ? (
            <div className="empty-hint">{t("dock.noHeadings")}</div>
          ) : (
            headings.map((h, i) => (
              <button
                key={`${h.line}-${i}`}
                className={`outline-item outline-lvl-${h.level}`}
                style={{ paddingLeft: 10 + (h.level - 1) * 12 }}
                onClick={() => onJumpToHeading(h.line)}
              >
                <span className="outline-dot" />
                <span className="truncate">{h.text}</span>
              </button>
            ))
          )}
        </div>
      );
    }

    return (
      <div className="panel-graph-wrap">
        <Suspense fallback={null}>
          <GraphView
            nodes={graphNodes}
            edges={graphEdges}
            activeNoteId={activePath}
            onSelectNode={onSelectGraphNode}
            onExpandModal={onOpenGlobalGraph}
          />
        </Suspense>
      </div>
    );
  };

  return (
    <aside
      ref={dockAsideRef}
      tabIndex={-1}
      className={`dock-panel dock-${side} ${focused ? "zone-focused" : ""}`}
      style={{ width: config.width }}
      data-drop-dock={side}
      onKeyDown={(e) => {
        if (e.key === "Escape" && !treeCtxMenu && !showVaultMenu && !showAddMenu) {
          e.preventDefault();
          onFocusEditor();
        }
      }}
    >
      <div className="dock-toolbar">
        {config.mode === "tabs" && config.modules.length > 0 ? (
          <div className="panel-tabs" role="tablist" aria-label={side === "left" ? t("dock.left") : t("dock.right")}>
            {config.modules.map((mod) => (
              <div
                key={mod}
                role="tab"
                aria-label={`${MODULE_META[mod].label}${moduleCount(mod)}`}
                aria-selected={activeTab === mod}
                tabIndex={activeTab === mod ? 0 : -1}
                data-drop-mod={mod}
                onMouseDown={(e) => startModulePointerDrag(e, mod)}
                className={`panel-tab ${activeTab === mod ? "active" : ""}`}
                onClick={() => {
                  if (suppressNextClickRef.current) return;
                  onUpdateDock((prev) => ({ ...prev, activeTab: mod }));
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    onUpdateDock((prev) => ({ ...prev, activeTab: mod }));
                  }
                }}
                title={t("dock.tabTitle", { label: MODULE_META[mod].label })}
              >
                {moduleIcon(mod)}
                {activeTab === mod && (
                  <>
                <span className="truncate">
                  {MODULE_META[mod].label}
                  {moduleCount(mod)}
                </span>
                <span className="tab-mod-actions" onClick={(e) => e.stopPropagation()}>
                  <button
                    className="micro-btn"
                    title={t("dock.moveOtherSide")}
                    onClick={() =>
                      onMoveModuleToSide(mod, side, side === "left" ? "right" : "left")
                    }
                  >
                    <ArrowLeftRight size={10} />
                  </button>
                  <button
                    className="micro-btn"
                    title={t("dock.closePanel")}
                    onClick={() => closeModule(mod)}
                  >
                    <X size={10} />
                  </button>
                </span>
                  </>
                )}
              </div>
            ))}
          </div>
        ) : (
        <span
          className="dock-title"
          title={side === "left" ? t("dock.left") : t("dock.right")}
          data-shortcut={
            side === "left"
              ? shortcuts?.toggleLeftDock
                ? formatShortcut(shortcuts.toggleLeftDock)
                : undefined
              : shortcuts?.toggleRightDock
                ? formatShortcut(shortcuts.toggleRightDock)
                : undefined
          }
        >
          {t("dock.panels")}
        </span>
        )}
        <div className="dock-toolbar-actions">
          <button
            className="mini-btn"
            onClick={() =>
              onUpdateDock((prev) => {
                const nextMode = prev.mode === "tabs" ? "stacked" : "tabs";
                return {
                  ...prev,
                  mode: nextMode,
                  collapsed: nextMode === "stacked" ? [] : prev.collapsed,
                };
              })
            }
            title={
              config.mode === "tabs"
                ? t("dock.stack")
                : t("dock.group")
            }
          >
            {config.mode === "tabs" ? <Rows2 size={13} /> : <Layers size={13} />}
          </button>

          <div className="dock-add-wrap" ref={addMenuRef}>
            <button
              className="mini-btn"
              onClick={() => setShowAddMenu((v) => !v)}
              title={t("dock.addHidden")}
            >
              <Plus size={13} />
            </button>
            {showAddMenu && (
              <div className="dock-add-menu">
                {hiddenModules.length === 0 ? (
                  <div className="dock-add-empty">{t("dock.allActive")}</div>
                ) : (
                  hiddenModules.map((mod) => (
                    <button
                      key={mod}
                      className="dock-add-item"
                      onClick={() => {
                        onAddModuleToDock(mod, side);
                        setShowAddMenu(false);
                      }}
                    >
                      {moduleIcon(mod)}
                      <span>{MODULE_META[mod].label}</span>
                    </button>
                  ))
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      {config.modules.length === 0 ? (
        <div className="empty-hint" style={{ padding: 14 }}>
          {t("dock.emptyBefore")}<strong>+</strong>{t("dock.emptyAfter")}
        </div>
      ) : config.mode === "tabs" ? (
        <div className="dock-tab-content">
          {activeTab && renderModuleBody(activeTab)}
        </div>
      ) : (
        <div className="dock-stacked" ref={stackedRef}>
          {config.modules.map((mod, idx) => {
            const isCollapsed = config.collapsed.includes(mod);
            const weight = config.sectionWeights?.[mod] ?? (mod === "graph" ? 1.35 : 1);
            const nextExpandedMod = !isCollapsed
              ? config.modules.slice(idx + 1).find((m) => !config.collapsed.includes(m))
              : undefined;

            return (
              <div
                key={mod}
                className={`stacked-slot ${isCollapsed ? "collapsed" : ""}`}
                style={isCollapsed ? undefined : { flexGrow: weight, flexBasis: 0 }}
                data-stacked-mod={mod}
              >
                <section
                  data-drop-mod={mod}
                  className={`stacked-section ${isCollapsed ? "collapsed" : ""} ${mod === "graph" && !isCollapsed ? "stacked-graph" : ""}`}
                >
                  <div
                    className="stacked-header"
                    onMouseDown={(e) => startModulePointerDrag(e, mod)}
                    onClick={() => {
                      if (suppressNextClickRef.current) return;
                      toggleCollapse(mod);
                    }}
                  >
                    <span className="stacked-grip" title={t("dock.dragReorder")}>
                      <GripVertical size={11} />
                    </span>
                    <span className="stacked-chevron">
                      {isCollapsed ? <ChevronRight size={12} /> : <ChevronDown size={12} />}
                    </span>
                    {moduleIcon(mod)}
                    <span className="stacked-title truncate">
                      {MODULE_META[mod].label}
                      {moduleCount(mod)}
                    </span>
                    <span
                      className="stacked-actions"
                      onClick={(e) => e.stopPropagation()}
                    >
                      {idx > 0 && (
                        <button
                          className="micro-btn"
                          title={t("dock.moveUp")}
                          onClick={() => reorderModule(mod, -1)}
                        >
                          <ArrowUp size={10} />
                        </button>
                      )}
                      {idx < config.modules.length - 1 && (
                        <button
                          className="micro-btn"
                          title={t("dock.moveDown")}
                          onClick={() => reorderModule(mod, 1)}
                        >
                          <ArrowDown size={10} />
                        </button>
                      )}
                      <button
                        className="micro-btn"
                        title={
                          side === "left" ? t("dock.moveRight") : t("dock.moveLeft")
                        }
                        onClick={() =>
                          onMoveModuleToSide(mod, side, side === "left" ? "right" : "left")
                        }
                      >
                        <ArrowLeftRight size={10} />
                      </button>
                      <button
                        className="micro-btn"
                        title={t("dock.closePanel")}
                        onClick={() => closeModule(mod)}
                      >
                        <X size={10} />
                      </button>
                    </span>
                  </div>
                  {!isCollapsed && (
                    <div className="stacked-body">{renderModuleBody(mod)}</div>
                  )}
                </section>
                {nextExpandedMod && (
                  <div
                    className="stacked-resizer"
                    onMouseDown={(e) => handleStackedResizeMouseDown(e, mod, nextExpandedMod)}
                    title={t("dock.dragHeight")}
                  />
                )}
              </div>
            );
          })}
        </div>
      )}

      {treeCtxMenu && (() => {
        if (treeCtxMenu.kind === "root") {
          return (
            <div
              ref={treeCtxMenuRef}
              className="tab-context-menu"
              style={{ left: treeCtxMenu.x, top: treeCtxMenu.y }}
              role="menu"
            >
              <button
                type="button"
                role="menuitem"
                className="tab-context-item"
                onClick={() => {
                  setTreeCtxMenu(null);
                  onCreateNote();
                }}
              >
                <FilePlus size={13} />
                <span>{t("dock.newNote")}</span>
              </button>
              <button
                type="button"
                role="menuitem"
                className="tab-context-item"
                onClick={() => {
                  setTreeCtxMenu(null);
                  onCreateFolder();
                }}
              >
                <FolderPlus size={13} />
                <span>{t("dock.newFolder")}</span>
              </button>
              <div className="tab-context-sep" />
              <button
                type="button"
                role="menuitem"
                className="tab-context-item"
                onClick={() => {
                  setTreeCtxMenu(null);
                  onRevealEntry("");
                }}
              >
                <FolderOpen size={13} />
                <span>{t("dock.ctx.revealVault")}</span>
              </button>
            </div>
          );
        }

        const targetNode = treeCtxMenu.node;
        if (targetNode.is_dir) {
          const isOpen = expandedDirs.has(targetNode.path);
          return (
            <div
              ref={treeCtxMenuRef}
              className="tab-context-menu"
              style={{ left: treeCtxMenu.x, top: treeCtxMenu.y }}
              role="menu"
            >
              <button
                type="button"
                role="menuitem"
                className="tab-context-item"
                onClick={() => {
                  setTreeCtxMenu(null);
                  onCreateNote(targetNode.path);
                }}
              >
                <FilePlus size={13} />
                <span>{t("dock.ctx.newNoteHere")}</span>
              </button>
              <button
                type="button"
                role="menuitem"
                className="tab-context-item"
                onClick={() => {
                  setTreeCtxMenu(null);
                  onCreateFolder(targetNode.path);
                }}
              >
                <FolderPlus size={13} />
                <span>{t("dock.ctx.newSubfolder")}</span>
              </button>
              <div className="tab-context-sep" />
              <button
                type="button"
                role="menuitem"
                className="tab-context-item"
                onClick={() => {
                  setTreeCtxMenu(null);
                  onToggleDir(targetNode.path);
                }}
              >
                {isOpen ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
                <span>
                  {isOpen ? t("dock.ctx.collapseFolder") : t("dock.ctx.expandFolder")}
                </span>
              </button>
              <button
                type="button"
                role="menuitem"
                className="tab-context-item"
                onClick={() => {
                  setTreeCtxMenu(null);
                  onRenameEntry(targetNode);
                }}
              >
                <Edit3 size={13} />
                <span>{t("dock.rename")}</span>
              </button>
              <button
                type="button"
                role="menuitem"
                className="tab-context-item"
                onClick={() => {
                  setTreeCtxMenu(null);
                  onCopyText(targetNode.path);
                }}
              >
                <Copy size={13} />
                <span>{t("dock.ctx.copyPath")}</span>
              </button>
              <button
                type="button"
                role="menuitem"
                className="tab-context-item"
                onClick={() => {
                  setTreeCtxMenu(null);
                  onRevealEntry(targetNode.path);
                }}
              >
                <FolderOpen size={13} />
                <span>{t("dock.ctx.revealInFinder")}</span>
              </button>
              <div className="tab-context-sep" />
              <button
                type="button"
                role="menuitem"
                className="tab-context-item danger"
                onClick={() => {
                  setTreeCtxMenu(null);
                  onDeleteEntry(targetNode);
                }}
              >
                <Trash2 size={13} />
                <span>{t("dock.ctx.deleteFolder")}</span>
              </button>
            </div>
          );
        }

        const isBookmarked = bookmarkSet.has(targetNode.path);
        const parentDir = targetNode.path.includes("/")
          ? targetNode.path.slice(0, targetNode.path.lastIndexOf("/"))
          : undefined;
        const noteBaseName =
          targetNode.path.split("/").pop()?.replace(/\.md$/i, "") || targetNode.name;

        return (
          <div
            ref={treeCtxMenuRef}
            className="tab-context-menu"
            style={{ left: treeCtxMenu.x, top: treeCtxMenu.y }}
            role="menu"
          >
            <button
              type="button"
              role="menuitem"
              className="tab-context-item"
              onClick={() => {
                setTreeCtxMenu(null);
                onOpenInSplit(targetNode.path);
              }}
            >
              <Columns2 size={13} />
              <span>{t("dock.ctx.openSplit")}</span>
            </button>
            <button
              type="button"
              role="menuitem"
              className="tab-context-item"
              onClick={() => {
                setTreeCtxMenu(null);
                onToggleBookmark(targetNode.path);
              }}
            >
              <Star size={13} className={isBookmarked ? "bookmark-star-filled" : ""} />
              <span>{isBookmarked ? t("dock.unbookmark") : t("dock.bookmark")}</span>
            </button>
            <div className="tab-context-sep" />
            <button
              type="button"
              role="menuitem"
              className="tab-context-item"
              onClick={() => {
                setTreeCtxMenu(null);
                onCreateNote(parentDir);
              }}
            >
              <FilePlus size={13} />
              <span>{t("dock.ctx.newNoteHere")}</span>
            </button>
            <button
              type="button"
              role="menuitem"
              className="tab-context-item"
              onClick={() => {
                setTreeCtxMenu(null);
                onDuplicateNote(targetNode.path);
              }}
            >
              <CopyPlus size={13} />
              <span>{t("dock.ctx.duplicateNote")}</span>
            </button>
            <button
              type="button"
              role="menuitem"
              className="tab-context-item"
              onClick={() => {
                setTreeCtxMenu(null);
                onRenameEntry(targetNode);
              }}
            >
              <Edit3 size={13} />
              <span>{t("dock.rename")}</span>
            </button>
            <div className="tab-context-sep" />
            <button
              type="button"
              role="menuitem"
              className="tab-context-item"
              onClick={() => {
                setTreeCtxMenu(null);
                onCopyText(`[[${noteBaseName}]]`);
              }}
            >
              <Link2 size={13} />
              <span>{t("dock.ctx.copyWikilink")}</span>
            </button>
            <button
              type="button"
              role="menuitem"
              className="tab-context-item"
              onClick={() => {
                setTreeCtxMenu(null);
                onCopyText(targetNode.path);
              }}
            >
              <Copy size={13} />
              <span>{t("dock.ctx.copyPath")}</span>
            </button>
            <button
              type="button"
              role="menuitem"
              className="tab-context-item"
              onClick={() => {
                setTreeCtxMenu(null);
                onRevealEntry(targetNode.path);
              }}
            >
              <FolderOpen size={13} />
              <span>{t("dock.ctx.revealInFinder")}</span>
            </button>
            <div className="tab-context-sep" />
            <button
              type="button"
              role="menuitem"
              className="tab-context-item danger"
              onClick={() => {
                setTreeCtxMenu(null);
                onDeleteEntry(targetNode);
              }}
            >
              <Trash2 size={13} />
              <span>{t("dock.ctx.deleteNote")}</span>
            </button>
          </div>
        );
      })()}

      <div
        className={`dock-resizer dock-resizer-${side}`}
        onMouseDown={handleResizeMouseDown}
        title={t("dock.dragResize")}
      />
    </aside>
  );
});
