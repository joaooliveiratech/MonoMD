import { lazy, memo, Suspense, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDown,
  ArrowDownAZ,
  ArrowDownLeft,
  ArrowDownWideNarrow,
  ArrowLeftRight,
  ArrowUp,
  ArrowUpRight,
  Check,
  ChevronDown,
  ChevronRight,
  Cloud,
  Edit3,
  FilePlus,
  FileText,
  Folder,
  FolderInput,
  FolderOpen,
  FolderPlus,
  GripVertical,
  Hash,
  Layers,
  Link2,
  ListTree,
  Network,
  Plus,
  Rows2,
  Search,
  Star,
  Trash2,
  X,
} from "lucide-react";
const GraphView = lazy(() =>
  import("./GraphView").then((m) => ({ default: m.GraphView }))
);
import { t, useLanguage } from "../i18n";
import {
  DockConfig,
  DockSide,
  MODULE_META,
  PanelModuleId,
} from "../lib/settings";
import type {
  BacklinkItem,
  FileNode,
  GraphEdge,
  GraphNode,
  HeadingItem,
  UnlinkedMention,
} from "../types";

const ALL_MODULES: PanelModuleId[] = ["files", "tags", "backlinks", "outline", "graph"];

interface FlatItem {
  node: FileNode;
  depth: number;
}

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
  outgoingLinks: string[];
  existingNoteKeys: Set<string>;
  bookmarks: string[];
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
  onCreateNote: (folder?: string) => void;
  onCreateFolder: () => void;
  onRenameEntry: (node: FileNode) => void;
  onMoveEntry: (oldRel: string, targetFolder: string) => void;
  onDeleteEntry: (node: FileNode) => void;
  onToggleBookmark: (relPath: string) => void;
  onChangeVault: () => void;
  onSwitchVaultPath: (path: string) => void;
  onOpenCloudSettings: () => void;
  onFollowLink: (target: string) => void;
  onLinkUnlinkedMention: (mention: UnlinkedMention) => void;
  onJumpToHeading: (line: number) => void;
  onSelectGraphNode: (node: GraphNode) => void;
  onOpenGlobalGraph: () => void;
  onFocusEditor: () => void;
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
  outgoingLinks,
  existingNoteKeys,
  bookmarks,
  headings,
  graphNodes,
  graphEdges,
  onToggleDir,
  onUpdateDock,
  onMoveModuleToSide,
  onAddModuleToDock,
  onSelectNote,
  onSelectTag,
  onCreateNote,
  onCreateFolder,
  onRenameEntry,
  onMoveEntry,
  onDeleteEntry,
  onToggleBookmark,
  onChangeVault,
  onSwitchVaultPath,
  onOpenCloudSettings,
  onFollowLink,
  onLinkUnlinkedMention,
  onJumpToHeading,
  onSelectGraphNode,
  onOpenGlobalGraph,
  onFocusEditor,
}: DockPanelProps) {
  useLanguage();
  const [cursorIdx, setCursorIdx] = useState(0);
  const [showAddMenu, setShowAddMenu] = useState(false);
  const [tagFilter, setTagFilter] = useState("");
  const [tagSort, setTagSort] = useState<"count" | "alpha">("count");
  const [bookmarksOpen, setBookmarksOpen] = useState(true);
  const [showVaultMenu, setShowVaultMenu] = useState(false);
  const vaultMenuRef = useRef<HTMLDivElement | null>(null);
  const [draggingEntryPath, setDraggingEntryPath] = useState<string | null>(null);
  const [dropFolderTarget, setDropFolderTarget] = useState<string | null>(null);
  const bookmarkSet = useMemo(() => new Set(bookmarks), [bookmarks]);

  useEffect(() => {
    if (!showVaultMenu) return;
    const onDown = (e: MouseEvent) => {
      if (vaultMenuRef.current && !vaultMenuRef.current.contains(e.target as Node)) {
        setShowVaultMenu(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setShowVaultMenu(false);
    };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [showVaultMenu]);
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

  useEffect(() => {
    if (!showAddMenu) return;
    const onDocDown = (e: MouseEvent) => {
      if (addMenuRef.current && !addMenuRef.current.contains(e.target as Node)) {
        setShowAddMenu(false);
      }
    };
    document.addEventListener("mousedown", onDocDown);
    return () => document.removeEventListener("mousedown", onDocDown);
  }, [showAddMenu]);

  const flatItems = useMemo<FlatItem[]>(() => {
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
  }, [tree, expandedDirs]);

  useEffect(() => {
    if (focused && treeRef.current) {
      treeRef.current.focus();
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
        // Jump cursor to parent folder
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
      activeDragCleanupRef.current = null;
    };

    activeDragCleanupRef.current = onUp;
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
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
      activeDragCleanupRef.current = null;
    };

    activeDragCleanupRef.current = onUp;
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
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

    const onMove = (ev: MouseEvent) => {
      if (!isDragging) {
        if (Math.hypot(ev.clientX - startX, ev.clientY - startY) < 6) return;
        isDragging = true;
        document.body.style.cursor = "grabbing";
        document.body.style.userSelect = "none";

        ghostEl = document.createElement("div");
        ghostEl.className = "dock-drag-ghost";
        ghostEl.textContent = MODULE_META[mod].label;
        document.body.appendChild(ghostEl);
      }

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
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);

      if (!isDragging) return;

      suppressNextClickRef.current = true;
      setTimeout(() => {
        suppressNextClickRef.current = false;
      }, 60);

      document.body.style.cursor = "";
      document.body.style.userSelect = "";
      if (ghostEl) {
        ghostEl.remove();
        ghostEl = null;
      }
      clearHighlights();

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

    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  const moduleIcon = (mod: PanelModuleId) => {
    switch (mod) {
      case "files":
        return <Folder size={12} />;
      case "tags":
        return <Hash size={12} />;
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
    if (mod === "backlinks") return ` (${backlinks.length})`;
    if (mod === "outline" && headings.length > 0) return ` (${headings.length})`;
    return "";
  };

  const vaultName = vaultPath.split("/").filter(Boolean).pop() || "Vault";
  const tagEntries = useMemo(() => {
    const q = tagFilter.trim().toLowerCase().replace(/^#/, "");
    const list = Object.entries(tags).filter(
      ([tag]) => !q || tag.toLowerCase().includes(q)
    );
    if (tagSort === "alpha") {
      list.sort((a, b) => a[0].localeCompare(b[0]));
    } else {
      list.sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]));
    }
    return list;
  }, [tags, tagFilter, tagSort]);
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
              <button className="icon-btn" onClick={() => onCreateNote()} title={t("dock.newNote")}>
                <FilePlus size={13} />
              </button>
              <button className="icon-btn" onClick={onCreateFolder} title={t("dock.newFolder")}>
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
                <Star size={11} className="bookmark-star-filled" />
                <span>{t("dock.bookmarks", { count: bookmarks.length })}</span>
              </button>
              {bookmarksOpen && (
                <div className="bookmarks-list">
                  {bookmarks.map((bmPath) => {
                    const bmName = bmPath.split("/").pop()?.replace(/\.md$/i, "") || bmPath;
                    const isAct = bmPath === activePath;
                    return (
                      <div
                        key={bmPath}
                        className={`tree-row bookmark-row ${isAct ? "selected" : ""}`}
                        onClick={() => onSelectNote(bmPath)}
                        title={bmPath}
                      >
                        <Star size={12} className="bookmark-star-filled" />
                        <span className="tree-label truncate">{bmName}</span>
                        <span className="tree-row-actions" onClick={(e) => e.stopPropagation()}>
                          <button
                            type="button"
                            className="mini-btn"
                            title={t("dock.unbookmark")}
                            onClick={() => onToggleBookmark(bmPath)}
                          >
                            <X size={11} />
                          </button>
                        </span>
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
                return (
                  <div
                    key={node.path}
                    draggable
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
                    onDragLeave={() => {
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
                    className={`tree-row ${isSelected ? "selected" : ""} ${isCursor ? "kb-cursor" : ""} ${isDropHere ? "tree-drop-target" : ""}`}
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
                      ) : (
                        <FileText size={14} />
                      )}
                    </span>
                    <span className="tree-label truncate">{node.name}</span>
                    <span className="tree-row-actions" onClick={(e) => e.stopPropagation()}>
                      {!node.is_dir && (
                        <button
                          className={`mini-btn ${isBookmarked ? "active" : ""}`}
                          title={isBookmarked ? t("dock.unbookmark") : t("dock.bookmark")}
                          onClick={() => onToggleBookmark(node.path)}
                        >
                          <Star size={11} className={isBookmarked ? "bookmark-star-filled" : ""} />
                        </button>
                      )}
                      <button
                        className="mini-btn"
                        title={t("dock.rename")}
                        onClick={() => onRenameEntry(node)}
                      >
                        <Edit3 size={11} />
                      </button>
                      <button
                        className="mini-btn danger"
                        title={t("dock.delete")}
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
            {tagEntries.length === 0 ? (
              <div className="empty-hint">
                {tagFilter
                  ? t("dock.noTagsFor", { filter: tagFilter })
                  : t("dock.noTagsHint")}
              </div>
            ) : (
              tagEntries.map(([tag, notePaths]) => {
                const isSelected = activeTag === tag;
                const isNested = tag.includes("/");
                return (
                  <div key={tag} className="tag-group">
                    <button
                      className={`tag-row ${isSelected ? "selected" : ""} ${isNested ? "nested" : ""}`}
                      onClick={() => onSelectTag(isSelected ? null : tag)}
                    >
                      <Hash size={12} />
                      <span className="truncate">{tag}</span>
                      <span className="badge">{notePaths.length}</span>
                    </button>
                    {isSelected && (
                      <div className="tag-notes">
                        {notePaths.map((p) => (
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
                  </div>
                );
              })
            )}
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
      className={`dock-panel dock-${side} ${focused ? "zone-focused" : ""}`}
      style={{ width: config.width }}
      data-drop-dock={side}
    >
      {/* Dock Header */}
      <div className="dock-toolbar">
        <span className="dock-title">
          {side === "left" ? t("dock.left") : t("dock.right")}
        </span>
        <div className="dock-toolbar-actions">
          <button
            className="mini-btn"
            onClick={() =>
              onUpdateDock((prev) => ({
                ...prev,
                mode: prev.mode === "tabs" ? "stacked" : "tabs",
              }))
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

      {/* Empty Dock Hint */}
      {config.modules.length === 0 ? (
        <div className="empty-hint" style={{ padding: 14 }}>
          {t("dock.emptyBefore")}<strong>+</strong>{t("dock.emptyAfter")}
        </div>
      ) : config.mode === "tabs" ? (
        <>
          <div className="panel-tabs" role="tablist" aria-label={side === "left" ? t("dock.left") : t("dock.right")}>
            {config.modules.map((mod) => (
              <div
                key={mod}
                role="tab"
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
              </div>
            ))}
          </div>
          <div className="dock-tab-content">
            {activeTab && renderModuleBody(activeTab)}
          </div>
        </>
      ) : (
        /* Stacked mode: modules stacked vertically with draggable headers and vertical splitters */
        <div className="dock-stacked" ref={stackedRef}>
          {config.modules.map((mod, idx) => {
            const isCollapsed = config.collapsed.includes(mod);
            const weight = config.sectionWeights?.[mod] ?? (mod === "graph" ? 1.35 : 1);
            // Find next non-collapsed module to show a vertical resizer between them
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

      {/* Resize handle */}
      <div
        className={`dock-resizer dock-resizer-${side}`}
        onMouseDown={handleResizeMouseDown}
        title={t("dock.dragResize")}
      />
    </aside>
  );
});
