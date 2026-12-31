import { lazy, Suspense, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import "katex/dist/katex.min.css";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { setLanguage, t, useLanguage } from "./i18n";
import {
  ArrowLeftRight,
  BarChart3,
  BookOpen,
  CalendarDays,
  CheckSquare,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  Cloud,
  Code2,
  Columns2,
  Edit3,
  Eye,
  FilePlus,
  FileText,
  Focus,
  FolderInput,
  GitBranch,
  HardDrive,
  HeartPulse,
  History,
  ImageOff,
  KanbanSquare,
  Layers,
  Link2,
  Maximize2,
  Minimize2,
  Minus,
  Moon,
  MoreHorizontal,
  MoveHorizontal,
  Network,
  PanelLeft,
  PanelRight,
  Pin,
  PinOff,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Settings,
  Star,
  Sun,
  Table2,
  Target,
  X,
  XCircle,
  Zap,
} from "lucide-react";
import { DockPanel } from "./components/DockPanel";
import { ModalKind, PaletteCommand, QuickModal } from "./components/QuickModal";
import type { SettingsTab } from "./components/SettingsModal";
import type { ConflictChoice } from "./components/ConflictModal";

const GitCommitModal = lazy(() =>
  import("./components/GitCommitModal").then((m) => ({ default: m.GitCommitModal }))
);
const GraphView = lazy(() =>
  import("./components/GraphView").then((m) => ({ default: m.GraphView }))
);
const PropertiesTableModal = lazy(() =>
  import("./components/PropertiesTableModal").then((m) => ({ default: m.PropertiesTableModal }))
);
const TasksModal = lazy(() =>
  import("./components/TasksModal").then((m) => ({ default: m.TasksModal }))
);
const KanbanModal = lazy(() =>
  import("./components/KanbanModal").then((m) => ({ default: m.KanbanModal }))
);
const AgendaModal = lazy(() =>
  import("./components/AgendaModal").then((m) => ({ default: m.AgendaModal }))
);
const VaultHealthModal = lazy(() =>
  import("./components/VaultHealthModal").then((m) => ({ default: m.VaultHealthModal }))
);
const ImportModal = lazy(() =>
  import("./components/ImportModal").then((m) => ({ default: m.ImportModal }))
);
const ConflictModal = lazy(() =>
  import("./components/ConflictModal").then((m) => ({ default: m.ConflictModal }))
);
const NoteHistoryModal = lazy(() =>
  import("./components/NoteHistoryModal").then((m) => ({ default: m.NoteHistoryModal }))
);
const OrphanAttachmentsModal = lazy(() =>
  import("./components/OrphanAttachmentsModal").then((m) => ({ default: m.OrphanAttachmentsModal }))
);
const SettingsModal = lazy(() =>
  import("./components/SettingsModal").then((m) => ({ default: m.SettingsModal }))
);
const CanvasView = lazy(() =>
  import("./components/CanvasView").then((m) => ({ default: m.CanvasView }))
);
const FlashcardsModal = lazy(() =>
  import("./components/FlashcardsModal").then((m) => ({ default: m.FlashcardsModal }))
);
const WritingStatsModal = lazy(() =>
  import("./components/WritingStatsModal").then((m) => ({ default: m.WritingStatsModal }))
);
import { DailyCalendarPopover } from "./components/DailyCalendarPopover";
import {
  WikilinkHoverPreview,
  WikilinkHoverState,
} from "./components/WikilinkHoverPreview";
import { HoverTooltip } from "./components/HoverTooltip";
import { MarkdownEditor, MarkdownEditorHandle } from "./editor/MarkdownEditor";
import type { VimModeLabel } from "./editor/keybindingModes";
import { MarkdownPreview, MarkdownPreviewHandle } from "./editor/MarkdownPreview";
import { estimateReadingTimeMinutes } from "./editor/focusMode";
import { clearMermaidCache } from "./editor/mermaidRenderer";
import {
  extractMarkdownSection,
  findBlockIdLine,
  parseTransclusionTarget,
  resolveNoteByTarget,
  stripFrontmatter,
  type TransclusionLoadResult,
} from "./lib/transclusion";
import {
  applyTemplateVariables,
  buildDailyNotePath,
  buildDefaultDailyNoteContent,
  buildDefaultMonthlyNoteContent,
  buildDefaultWeeklyNoteContent,
  buildMonthlyNotePath,
  buildPastedImageFilename,
  buildWeeklyNotePath,
  extractUnfinishedTasks,
  findTemplateNotes,
} from "./lib/templates";
import { expandCommitMessage, isGitAutoSyncDue } from "./lib/gitSchedule";
import { isImageTarget } from "./lib/vaultAssets";
import { isCanvasPath } from "./lib/canvas";
import {
  addHeadingBookmarkItem,
  addSearchBookmarkItem,
  addSnippetBookmarkItem,
  createBookmarkId,
  createDefaultBookmarkGroups,
  hydrateBookmarksFromLegacy,
  remapBookmarksAfterRename,
  toggleNoteBookmarkItem,
} from "./lib/bookmarks";
import {
  buildExtractedNoteContent,
  buildExtractedNotePath,
  buildReplacementLink,
  ensureBlockIdOnLine,
  suggestExtractedNoteTitle,
} from "./lib/extractNote";
import { computeGoalProgress } from "./lib/writingStats";
import { formatLocalYmd } from "./lib/dates";
import {
  buildNoteLookup,
  collectFilePaths,
  resolveNoteFromLookup,
  stripNoteExt,
} from "./lib/paths";
import { hasQueryBlock } from "./lib/dataview";
import {
  commitPendingSave,
  conflictCopyPath,
  createPendingSave,
  NoteConflictError,
  type PendingSave,
} from "./lib/saveQueue";
import { useVaultData } from "./hooks/useVaultData";
import { STORAGE_KEYS } from "./lib/storageKeys";
import { buildNoteKeySet } from "./markdown/html";
import { headingsEqual, parseHeadingsLocal } from "./markdown/structure";
import {
  ACCENT_PRESETS,
  AppSettings,
  DockConfig,
  DockSide,
  EDITOR_SHORTCUT_LABELS,
  formatShortcut,
  FORMATTING_SHORTCUT_IDS,
  isLightTheme,
  loadSettings,
  loadWorkspaceState,
  matchesShortcut,
  PanelModuleId,
  parsePersistedBundle,
  PersistedAppBundle,
  saveSettings,
  saveWorkspaceState,
  VaultWorkspaceState,
} from "./lib/settings";
import {
  closeAllUnpinnedTabs,
  closeOtherTabs,
  closeSingleTab,
  closeTabsToRight,
  getAdjacentTabPath,
  getTabNumberShortcut,
  getTabPathByNumber,
  isPathAffectedByDelete,
  normalizeTabsWithPinned,
  remapPathAfterRename,
  togglePinTab,
} from "./lib/tabs";
import {
  copyAttachmentFromPath,
  createNoteFile,
  createVaultFolder,
  deleteVaultEntry,
  findRelatedNotes,
  findUnlinkedMentions,
  getCloudStatus,
  getDefaultVault,
  getGitStatus,
  getNoteMtime,
  getWritingActivity,
  gitCommitAndPush,
  gitPull,
  isTauri,
  linkUnlinkedMention,
  listCloudProviders,
  openVault,
  pickVaultFolder,
  readNoteFile,
  readPersistedState,
  renameTagInVault,
  renameVaultEntry,
  replaceInVault,
  revealInFileManager,
  saveAttachmentBytes,
  saveExportFile,
  saveNoteFile,
  searchVaultAdvanced,
  semanticSearch,
  setMenuLanguage,
  setQuickCaptureHotkey,
  toggleQuickCaptureWindow,
  toggleVaultTask,
  writePersistedState,
} from "./lib/vaultApi";
import type {
  ActiveCloudStatus,
  BookmarkGroup,
  BookmarkItem,
  EditorMode,
  FileNode,
  FocusZone,
  GitStatus,
  GraphNode,
  HeadingItem,
  GitSyncLogEntry,
  NoteMeta,
  RelatedNote,
  ReplaceResult,
  SearchOptions,
  TaskItem,
  UnlinkedMention,
} from "./types";

interface PromptDialogState {
  title: string;
  placeholder: string;
  initialValue: string;
  confirmLabel: string;
  isDanger?: boolean;
  isConfirmOnly?: boolean;
  message?: string;
  onConfirm: (value: string) => void;
}

interface TabContextMenuState {
  tabPath: string;
  x: number;
  y: number;
}

type LightboxState =
  | { kind: "image"; src: string; alt: string }
  | { kind: "mermaid"; svg: string; title: string };

const EMPTY_FOLDED_LINES: number[] = [];

function countWordsFast(text: string): number {
  let count = 0;
  let inWord = false;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    const isSpace = code <= 32 || code === 160;
    if (isSpace) {
      inWord = false;
    } else if (!inWord) {
      inWord = true;
      count++;
    }
  }
  return count;
}

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace("#", "");
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export function App() {
  const lang = useLanguage();
  const [settings, setSettings] = useState<AppSettings>(() => {
    const loaded = loadSettings();
    setLanguage(loaded.language);
    return loaded;
  });
  const [vaultPath, setVaultPath] = useState<string>("");
  const [knownVaults, setKnownVaults] = useState<string[]>([]);
  const {
    tree,
    vaultIndex,
    refreshIndex,
    refreshVault,
    scheduleIndexRefresh,
    cancelScheduledRefresh,
  } = useVaultData();
  const noteLookup = useMemo(() => buildNoteLookup(vaultIndex.notes), [vaultIndex.notes]);

  const [openTabs, setOpenTabs] = useState<string[]>([]);
  const [pinnedTabs, setPinnedTabs] = useState<string[]>([]);
  const [bookmarks, setBookmarks] = useState<string[]>([]);
  const [bookmarkGroups, setBookmarkGroups] = useState<BookmarkGroup[]>(() =>
    createDefaultBookmarkGroups()
  );
  const [bookmarkItems, setBookmarkItems] = useState<BookmarkItem[]>([]);
  const [todayWordsBase, setTodayWordsBase] = useState<number>(0);
  const [recentNotes, setRecentNotes] = useState<string[]>([]);
  const [unlinkedMentions, setUnlinkedMentions] = useState<UnlinkedMention[]>([]);
  const [relatedNotes, setRelatedNotes] = useState<RelatedNote[]>([]);
  const [activePath, setActivePath] = useState<string | null>(null);
  const [noteContent, setNoteContent] = useState<string>("");
  const [headings, setHeadings] = useState<HeadingItem[]>([]);
  const [saveState, setSaveState] = useState<"saved" | "saving">("saved");
  const [tabContextMenu, setTabContextMenu] = useState<TabContextMenuState | null>(null);
  const [showTopbarMenu, setShowTopbarMenu] = useState(false);
  const [showDailyCalendar, setShowDailyCalendar] = useState(false);
  const [showTabsDropdown, setShowTabsDropdown] = useState(false);
  const [draggingTabPath, setDraggingTabPath] = useState<string | null>(null);
  const [dragOverTabPath, setDragOverTabPath] = useState<string | null>(null);
  const topbarMenuRef = useRef<HTMLDivElement | null>(null);
  const dailyCalRef = useRef<HTMLDivElement | null>(null);
  const tabsDropdownRef = useRef<HTMLDivElement | null>(null);

  const [history, setHistory] = useState<{ stack: string[]; idx: number }>({
    stack: [],
    idx: -1,
  });
  const historyStack = history.stack;
  const historyIdx = history.idx;

  const [editorMode, setEditorMode] = useState<EditorMode>(() => {
    const savedVault = localStorage.getItem(STORAGE_KEYS.activeVault);
    const savedMode = savedVault ? loadWorkspaceState(savedVault)?.editorMode : undefined;
    return savedMode || loadSettings().defaultMode;
  });
  const [lastEditMode, setLastEditMode] = useState<"live" | "raw">(() => {
    const savedVault = localStorage.getItem(STORAGE_KEYS.activeVault);
    const savedMode = savedVault ? loadWorkspaceState(savedVault)?.editorMode : undefined;
    const initial = savedMode || loadSettings().defaultMode;
    return initial === "raw" ? "raw" : "live";
  });
  const [expandedDirs, setExpandedDirs] = useState<Set<string>>(() => new Set());
  const [foldedHeadings, setFoldedHeadings] = useState<Record<string, number[]>>({});
  const [zenMode, setZenMode] = useState(false);
  const [activeTag, setActiveTag] = useState<string | null>(null);
  const [vimMode, setVimMode] = useState<VimModeLabel | null>(null);
  const [focusZone, setFocusZone] = useState<FocusZone>("editor");

  const [modalKind, setModalKind] = useState<ModalKind>(null);
  const [quickInitialQuery, setQuickInitialQuery] = useState("");
  const [quickInitialSemantic, setQuickInitialSemantic] = useState(false);
  const [showGlobalGraph, setShowGlobalGraph] = useState(false);
  const [showPropertiesTable, setShowPropertiesTable] = useState(false);
  useEffect(() => {
    if (showPropertiesTable && vaultPath) void refreshIndex(vaultPath, true).catch(() => {});
  }, [showPropertiesTable, vaultPath, refreshIndex]);
  const [showTasksModal, setShowTasksModal] = useState(false);
  const [showKanban, setShowKanban] = useState(false);
  const [showAgenda, setShowAgenda] = useState(false);
  const [showVaultHealth, setShowVaultHealth] = useState(false);
  const [showImport, setShowImport] = useState(false);
  const [noteConflict, setNoteConflict] = useState<NoteConflictError | null>(null);
  const [showNoteHistory, setShowNoteHistory] = useState(false);
  const [showFlashcards, setShowFlashcards] = useState(false);
  const [showWritingStats, setShowWritingStats] = useState(false);
  const [showOrphanAttachments, setShowOrphanAttachments] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [settingsInitialTab, setSettingsInitialTab] = useState<SettingsTab>("appearance");
  const [showGitCommit, setShowGitCommit] = useState(false);
  const [cloudStatus, setCloudStatus] = useState<ActiveCloudStatus | null>(null);
  const [gitStatus, setGitStatus] = useState<GitStatus | null>(null);
  const [gitSyncing, setGitSyncing] = useState(false);
  const [lastGitSyncAt, setLastGitSyncAt] = useState<string | null>(null);
  const [gitSyncHistory, setGitSyncHistory] = useState<GitSyncLogEntry[]>([]);

  const recordGitSyncLog = useCallback(
    (entry: Omit<GitSyncLogEntry, "id" | "timestamp">) => {
      const nowIso = new Date().toISOString();
      const item: GitSyncLogEntry = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        timestamp: nowIso,
        ...entry,
      };
      setGitSyncHistory((prev) => [item, ...prev].slice(0, 15));
      if (
        entry.status === "ok" &&
        (entry.action === "push" ||
          entry.action === "pull" ||
          entry.action === "auto" ||
          entry.action === "create")
      ) {
        setLastGitSyncAt(nowIso);
      }
    },
    []
  );
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [lightbox, setLightbox] = useState<LightboxState | null>(null);
  const [lightboxZoom, setLightboxZoom] = useState(1);
  const [wikilinkHover, setWikilinkHover] = useState<WikilinkHoverState | null>(null);
  const [promptDialog, setPromptDialog] = useState<PromptDialogState | null>(null);
  const [promptInput, setPromptInput] = useState("");
  const openPrompt = useCallback((cfg: PromptDialogState) => {
    setPromptInput(cfg.initialValue);
    setPromptDialog(cfg);
  }, []);
  const setHeadingsIfChanged = useCallback((next: HeadingItem[]) => {
    setHeadings((prev) => (headingsEqual(prev, next) ? prev : next));
  }, []);

  const [splitOpen, setSplitOpen] = useState(false);
  const [splitPath, setSplitPath] = useState<string | null>(null);
  const [splitContent, setSplitContent] = useState<string>("");
  const [splitMode, setSplitMode] = useState<EditorMode>("preview");
  const [splitRatio, setSplitRatio] = useState<number>(0.5);
  const [splitSaveState, setSplitSaveState] = useState<"saved" | "saving">("saved");
  const [splitSyncScroll, setSplitSyncScroll] = useState(true);
  const [activePane, setActivePane] = useState<"primary" | "secondary">("primary");
  const splitSyncScrollRef = useRef(true);
  const syncingScrollRef = useRef<"primary" | "secondary" | null>(null);
  const syncScrollUnlockTimerRef = useRef<number | null>(null);
  splitSyncScrollRef.current = splitSyncScroll;

  const editorRef = useRef<MarkdownEditorHandle | null>(null);
  const previewRef = useRef<MarkdownPreviewHandle | null>(null);
  const splitEditorRef = useRef<MarkdownEditorHandle | null>(null);
  const splitPreviewRef = useRef<MarkdownPreviewHandle | null>(null);
  const splitContainerRef = useRef<HTMLDivElement | null>(null);
  const splitSaveTimerRef = useRef<number | null>(null);
  const splitPendingSaveRef = useRef<{
    vaultPath: string;
    relPath: string;
    content: string;
  } | null>(null);
  const splitPathRef = useRef<string | null>(splitPath);
  const splitOpenRef = useRef<boolean>(splitOpen);
  const activePaneRef = useRef<"primary" | "secondary">(activePane);
  const hoverOpenTimerRef = useRef<number | null>(null);
  const hoverCloseTimerRef = useRef<number | null>(null);

  splitPathRef.current = splitPath;
  splitOpenRef.current = splitOpen;
  activePaneRef.current = activePane;
  const saveTimerRef = useRef<number | null>(null);
  const pendingSaveRef = useRef<{
    vaultPath: string;
    relPath: string;
    content: string;
  } | null>(null);
  const openRequestIdRef = useRef(0);
  const splitOpenRequestIdRef = useRef(0);
  const pendingLineRef = useRef<number | null>(null);
  const activePathRef = useRef<string | null>(activePath);
  const openTabsRef = useRef<string[]>(openTabs);
  const pinnedTabsRef = useRef<string[]>(pinnedTabs);
  const editorModeRef = useRef<EditorMode>(editorMode);
  const workspaceReadyRef = useRef(false);
  const persistedWorkspacesRef = useRef<Record<string, VaultWorkspaceState>>({});
  const diskSaveTimerRef = useRef<number | null>(null);
  const latestWorkspacePersistRef = useRef<{
    vaultPath: string;
    wsState: VaultWorkspaceState;
    bundle: PersistedAppBundle;
  } | null>(null);
  const tabMenuRef = useRef<HTMLDivElement | null>(null);
  const activeNoteMtimeRef = useRef<number>(0);
  const closeAnywayRef = useRef(false);
  const toastTimerRef = useRef<number | null>(null);
  const gitAutoSyncRunningRef = useRef(false);
  const gitAutoRetryAfterRef = useRef(0);
  const gitAutoErrorStreakRef = useRef(0);
  const gitStatusTimerRef = useRef<number | null>(null);
  const noteContentRef = useRef<string>(noteContent);
  const splitContentRef = useRef<string>(splitContent);
  const lastGitSyncAtRef = useRef<string | null>(lastGitSyncAt);

  noteContentRef.current = noteContent;
  splitContentRef.current = splitContent;
  lastGitSyncAtRef.current = lastGitSyncAt;

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => {
      setToastMsg(null);
      toastTimerRef.current = null;
    }, 3400);
  }, []);

  const openSettingsAt = useCallback((tab: SettingsTab = "appearance") => {
    setSettingsInitialTab(tab);
    setShowSettings(true);
  }, []);

  const effectiveAutoSaveMs = useMemo(
    () =>
      cloudStatus?.is_cloud && settings.cloudSync.cloudSafeMode
        ? Math.max(settings.autoSaveMs, settings.cloudSync.cloudAutoSaveMs)
        : settings.autoSaveMs,
    [cloudStatus?.is_cloud, settings.cloudSync.cloudSafeMode, settings.cloudSync.cloudAutoSaveMs, settings.autoSaveMs]
  );

  activePathRef.current = activePath;
  openTabsRef.current = openTabs;
  pinnedTabsRef.current = pinnedTabs;
  editorModeRef.current = editorMode;

  const showLeftDock = settings.leftDock.visible;
  const showRightDock = settings.rightDock.visible;

  const setShowLeftDock = useCallback(
    (next: boolean | ((v: boolean) => boolean)) => {
      setSettings((prev) => ({
        ...prev,
        leftDock: {
          ...prev.leftDock,
          visible: typeof next === "function" ? next(prev.leftDock.visible) : next,
        },
      }));
    },
    []
  );

  const setShowRightDock = useCallback(
    (next: boolean | ((v: boolean) => boolean)) => {
      setSettings((prev) => ({
        ...prev,
        rightDock: {
          ...prev.rightDock,
          visible: typeof next === "function" ? next(prev.rightDock.visible) : next,
        },
      }));
    },
    []
  );

  const toggleDir = useCallback((dirPath: string) => {
    setExpandedDirs((prev) => {
      const next = new Set(prev);
      if (next.has(dirPath)) next.delete(dirPath);
      else next.add(dirPath);
      return next;
    });
  }, []);

  const updateFoldedHeadingsForPath = useCallback(
    (targetPath: string | null, lines: number[]) => {
      if (!targetPath) return;
      setFoldedHeadings((prev) => {
        const current = prev[targetPath] || [];
        if (
          current.length === lines.length &&
          current.every((v, idx) => v === lines[idx])
        ) {
          return prev;
        }
        if (lines.length === 0) {
          const next = { ...prev };
          delete next[targetPath];
          return next;
        }
        return { ...prev, [targetPath]: lines };
      });
    },
    []
  );

  const handleFoldedLinesChange = useCallback(
    (lines: number[]) => {
      updateFoldedHeadingsForPath(activePath, lines);
    },
    [activePath, updateFoldedHeadingsForPath]
  );

  const handleSplitFoldedLinesChange = useCallback(
    (lines: number[]) => {
      updateFoldedHeadingsForPath(splitPath, lines);
    },
    [splitPath, updateFoldedHeadingsForPath]
  );

  useEffect(() => {
    if (!vaultPath || !workspaceReadyRef.current) return;
    const wsState: VaultWorkspaceState = {
      openTabs,
      pinnedTabs,
      bookmarks,
      bookmarkGroups,
      bookmarkItems,
      recentNotes,
      activePath,
      expandedDirs: Array.from(expandedDirs),
      editorMode,
      foldedHeadings,
      splitOpen,
      splitPath,
      splitMode,
      splitRatio,
      lastGitSyncAt,
      gitSyncHistory,
      savedAt: Date.now(),
    };
    persistedWorkspacesRef.current = {
      ...persistedWorkspacesRef.current,
      [vaultPath]: wsState,
    };
    const bundle: PersistedAppBundle = {
      version: 1,
      lastVaultPath: vaultPath,
      settings,
      workspaces: persistedWorkspacesRef.current,
    };
    latestWorkspacePersistRef.current = { vaultPath, wsState, bundle };
    if (diskSaveTimerRef.current) window.clearTimeout(diskSaveTimerRef.current);
    diskSaveTimerRef.current = window.setTimeout(() => {
      diskSaveTimerRef.current = null;
      saveWorkspaceState(vaultPath, wsState);
      saveSettings(settings);
      writePersistedState(JSON.stringify(bundle));
    }, 200);
    return () => {
      if (diskSaveTimerRef.current) {
        window.clearTimeout(diskSaveTimerRef.current);
      }
    };
  }, [
    vaultPath,
    openTabs,
    pinnedTabs,
    bookmarks,
    bookmarkGroups,
    bookmarkItems,
    recentNotes,
    activePath,
    expandedDirs,
    editorMode,
    foldedHeadings,
    splitOpen,
    splitPath,
    splitMode,
    splitRatio,
    lastGitSyncAt,
    gitSyncHistory,
    settings,
  ]);

  useEffect(() => {
    setLanguage(settings.language);
    if (isTauri()) {
      setMenuLanguage(settings.language).catch(() => {});
    }
  }, [settings.language]);

  useEffect(() => {
    if (!isTauri()) return;
    setQuickCaptureHotkey(
      settings.quickCaptureEnabled,
      settings.quickCaptureShortcut
    ).catch(() => {});
  }, [settings.quickCaptureEnabled, settings.quickCaptureShortcut]);

  useEffect(() => {
    if (!vaultPath || saveState !== "saved") return;
    getWritingActivity(vaultPath, 2)
      .then((rows) => {
        const todayStr = formatLocalYmd();
        const hit = rows.find((r) => r.date === todayStr);
        setTodayWordsBase(hit?.words ?? 0);
      })
      .catch(() => {});
  }, [vaultPath, saveState]);

  useEffect(() => {
    const root = document.documentElement;
    root.setAttribute("data-theme", settings.theme);
    root.setAttribute(
      "data-highlight-line",
      settings.highlightActiveLine ? "true" : "false"
    );
    root.setAttribute(
      "data-code-wrap",
      settings.codeWordWrap ? "true" : "false"
    );
    root.setAttribute(
      "data-full-width",
      settings.editorFullWidth ? "true" : "false"
    );
    const preset =
      ACCENT_PRESETS.find((p) => p.id === settings.accent) || ACCENT_PRESETS[0];
    const accentColor = isLightTheme(settings.theme) ? preset.light : preset.dark;
    root.style.setProperty("--accent", accentColor);
    root.style.setProperty("--accent-soft", hexToRgba(accentColor, 0.14));
    root.style.setProperty("--editor-font-size", `${settings.fontSize}px`);
    root.style.setProperty("--editor-line-height", `${settings.lineHeight}`);
    root.style.setProperty("--editor-max-width", `${settings.editorMaxWidth}px`);
    const fontVar =
      settings.fontFamily === "serif"
        ? "var(--font-serif)"
        : settings.fontFamily === "mono"
          ? "var(--font-mono)"
          : "var(--font-sans)";
    root.style.setProperty("--editor-font-family", fontVar);
  }, [
    settings.theme,
    settings.accent,
    settings.highlightActiveLine,
    settings.codeWordWrap,
    settings.editorFullWidth,
    settings.fontSize,
    settings.lineHeight,
    settings.editorMaxWidth,
    settings.fontFamily,
  ]);

  useEffect(() => {
    clearMermaidCache();
  }, [settings.theme, settings.accent]);

  const updateDock = useCallback(
    (side: DockSide, updater: (prev: DockConfig) => DockConfig) => {
      setSettings((prev) => ({
        ...prev,
        [side === "left" ? "leftDock" : "rightDock"]: updater(
          side === "left" ? prev.leftDock : prev.rightDock
        ),
      }));
    },
    []
  );

  const moveModuleToSide = useCallback(
    (
      mod: PanelModuleId,
      fromSide: DockSide,
      toSide: DockSide,
      targetMod?: PanelModuleId
    ) => {
      setSettings((prev) => {
        const srcKey = fromSide === "left" ? "leftDock" : "rightDock";
        const dstKey = toSide === "left" ? "leftDock" : "rightDock";

        if (fromSide === toSide) {
          const dock = prev[srcKey];
          const origIdx = dock.modules.indexOf(mod);
          const origTargetIdx = targetMod ? dock.modules.indexOf(targetMod) : -1;
          const without = dock.modules.filter((m) => m !== mod);
          if (targetMod && without.includes(targetMod)) {
            const targetIdx = without.indexOf(targetMod);
            const insertIdx =
              origIdx !== -1 && origTargetIdx !== -1 && origIdx < origTargetIdx
                ? targetIdx + 1
                : targetIdx;
            without.splice(insertIdx, 0, mod);
          } else {
            without.push(mod);
          }
          return {
            ...prev,
            [srcKey]: {
              ...dock,
              modules: without,
              collapsed: dock.collapsed.filter((m) => m !== mod),
            },
          };
        }

        const srcDock = prev[srcKey];
        const dstDock = prev[dstKey];

        const nextSrcModules = srcDock.modules.filter((m) => m !== mod);
        const nextDstModules = dstDock.modules.filter((m) => m !== mod);
        if (targetMod && nextDstModules.includes(targetMod)) {
          const targetIdx = nextDstModules.indexOf(targetMod);
          nextDstModules.splice(targetIdx, 0, mod);
        } else {
          nextDstModules.push(mod);
        }

        return {
          ...prev,
          [srcKey]: {
            ...srcDock,
            modules: nextSrcModules,
            activeTab:
              srcDock.activeTab === mod
                ? nextSrcModules[0] || srcDock.activeTab
                : srcDock.activeTab,
          },
          [dstKey]: {
            ...dstDock,
            visible: true,
            modules: nextDstModules,
            activeTab: mod,
            collapsed: dstDock.collapsed.filter((m) => m !== mod),
          },
        };
      });
    },
    []
  );

  const addModuleToDock = useCallback((mod: PanelModuleId, side: DockSide) => {
    setSettings((prev) => {
      const key = side === "left" ? "leftDock" : "rightDock";
      const otherKey = side === "left" ? "rightDock" : "leftDock";
      const targetDock = prev[key];
      const otherDock = prev[otherKey];
      const nextOtherModules = otherDock.modules.filter((m) => m !== mod);

      return {
        ...prev,
        [otherKey]: {
          ...otherDock,
          modules: nextOtherModules,
          activeTab:
            otherDock.activeTab === mod
              ? nextOtherModules[0] || otherDock.activeTab
              : otherDock.activeTab,
        },
        [key]: {
          ...targetDock,
          visible: true,
          modules: targetDock.modules.includes(mod)
            ? targetDock.modules
            : [...targetDock.modules, mod],
          activeTab: mod,
          collapsed: targetDock.collapsed.filter((m) => m !== mod),
        },
      };
    });
  }, []);

  const assignModuleLocation = useCallback(
    (mod: PanelModuleId, location: DockSide | "hidden") => {
      if (location === "hidden") {
        setSettings((prev) => ({
          ...prev,
          leftDock: {
            ...prev.leftDock,
            modules: prev.leftDock.modules.filter((m) => m !== mod),
          },
          rightDock: {
            ...prev.rightDock,
            modules: prev.rightDock.modules.filter((m) => m !== mod),
          },
        }));
      } else {
        addModuleToDock(mod, location);
      }
    },
    [addModuleToDock]
  );

  const selectMode = useCallback((next: EditorMode) => {
    const cur = editorModeRef.current;
    if (cur === next) return;
    const prevScrollRatio =
      cur === "preview"
        ? (previewRef.current?.getScrollRatio() ?? 0)
        : (editorRef.current?.getScrollRatio() ?? 0);
    if (cur !== "preview" && next === "preview") {
      editorRef.current?.flushContent();
    }
    setEditorMode(next);
    if (next === "live" || next === "raw") {
      setLastEditMode(next);
      if (cur === "preview") {
        requestAnimationFrame(() => {
          editorRef.current?.setScrollRatio(prevScrollRatio);
          editorRef.current?.focus();
        });
      } else {
        setTimeout(() => editorRef.current?.focus(), 20);
      }
    } else if (next === "preview") {
      requestAnimationFrame(() => {
        previewRef.current?.setScrollRatio(prevScrollRatio);
      });
    }
  }, []);

  const togglePreviewMode = useCallback(() => {
    const cur = editorModeRef.current;
    selectMode(cur === "preview" ? lastEditMode : "preview");
  }, [lastEditMode, selectMode]);

  const toggleLiveRawMode = useCallback(() => {
    const cur = editorModeRef.current;
    selectMode(cur === "raw" ? "live" : "raw");
  }, [selectMode]);

  const refreshSyncStatuses = useCallback(async (vPath: string) => {
    if (!vPath) return;
    try {
      const [cloud, git] = await Promise.all([
        getCloudStatus(vPath),
        getGitStatus(vPath),
      ]);
      setCloudStatus(cloud);
      setGitStatus(git);
    } catch {
    }
  }, []);

  const reportSaveError = useCallback(
    (err: unknown) => {
      if (err instanceof NoteConflictError) {
        setNoteConflict(err);
        return;
      }
      console.error("Failed to save note:", err);
      showToast(t("app.save.failed", { error: String(err) }));
    },
    [showToast]
  );

  const flushPendingSave = useCallback(async (): Promise<boolean> => {
    editorRef.current?.flushContent();
    if (saveTimerRef.current) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    try {
      const committed = await commitPendingSave(pendingSaveRef, saveNoteFile);
      if (!committed) return true;
      const { saved, mtimeMs } = committed;
      if (activePathRef.current === saved.relPath) {
        if (mtimeMs > 0) activeNoteMtimeRef.current = mtimeMs;
        if (!pendingSaveRef.current) setSaveState("saved");
      }
      scheduleIndexRefresh(saved.vaultPath, { forceIndex: hasQueryBlock(saved.content) });
      return true;
    } catch (err) {
      reportSaveError(err);
      return false;
    }
  }, [scheduleIndexRefresh, reportSaveError]);

  const flushSplitPendingSave = useCallback(async (): Promise<boolean> => {
    splitEditorRef.current?.flushContent();
    if (splitSaveTimerRef.current) {
      window.clearTimeout(splitSaveTimerRef.current);
      splitSaveTimerRef.current = null;
    }
    try {
      const committed = await commitPendingSave(splitPendingSaveRef, saveNoteFile);
      if (!committed) return true;
      const { saved, mtimeMs } = committed;
      if (activePathRef.current === saved.relPath && mtimeMs > 0) {
        activeNoteMtimeRef.current = mtimeMs;
      }
      if (splitPathRef.current === saved.relPath && !splitPendingSaveRef.current) {
        setSplitSaveState("saved");
      }
      scheduleIndexRefresh(saved.vaultPath, { forceIndex: hasQueryBlock(saved.content) });
      return true;
    } catch (err) {
      reportSaveError(err);
      return false;
    }
  }, [scheduleIndexRefresh, reportSaveError]);

  const flushAllPendingSaves = useCallback(async (): Promise<boolean> => {
    const primarySaved = await flushPendingSave();
    const splitSaved = await flushSplitPendingSave();
    return primarySaved && splitSaved;
  }, [flushPendingSave, flushSplitPendingSave]);

  useEffect(() => {
    const saveOrKeepConflictCopy = async (pending: PendingSave) => {
      try {
        return await saveNoteFile(pending);
      } catch (err) {
        if (!(err instanceof NoteConflictError)) throw err;
        const copyPath = conflictCopyPath(pending.relPath, t("conflict.copyLabel"), new Date());
        await createNoteFile(pending.vaultPath, copyPath, pending.content);
        return 0;
      }
    };
    const flushAllSyncBestEffort = () => {
      editorRef.current?.flushContent();
      splitEditorRef.current?.flushContent();
      const pending = pendingSaveRef.current;
      const tasks: Promise<unknown>[] = [];
      if (pending) {
        if (saveTimerRef.current) {
          window.clearTimeout(saveTimerRef.current);
          saveTimerRef.current = null;
        }
        tasks.push(commitPendingSave(pendingSaveRef, saveOrKeepConflictCopy));
      }
      const splitPending = splitPendingSaveRef.current;
      if (splitPending) {
        if (splitSaveTimerRef.current) {
          window.clearTimeout(splitSaveTimerRef.current);
          splitSaveTimerRef.current = null;
        }
        tasks.push(commitPendingSave(splitPendingSaveRef, saveOrKeepConflictCopy));
      }
      const latestWs = latestWorkspacePersistRef.current;
      if (latestWs) {
        if (diskSaveTimerRef.current) {
          window.clearTimeout(diskSaveTimerRef.current);
          diskSaveTimerRef.current = null;
        }
        saveWorkspaceState(latestWs.vaultPath, latestWs.wsState);
        saveSettings(latestWs.bundle.settings);
        tasks.push(writePersistedState(JSON.stringify(latestWs.bundle)));
      }
      return tasks;
    };

    const onBeforeUnload = () => {
      void Promise.allSettled(flushAllSyncBestEffort());
    };
    window.addEventListener("beforeunload", onBeforeUnload);

    let disposed = false;
    let unlistenClose: (() => void) | null = null;
    let isClosing = false;
    if (isTauri()) {
      const appWindow = getCurrentWindow();
      void appWindow
        .onCloseRequested(async (event) => {
          if (isClosing) return;
          const tasks = flushAllSyncBestEffort();
          if (tasks.length > 0) {
            isClosing = true;
            event.preventDefault();
            await Promise.race([
              Promise.allSettled(tasks),
              new Promise((resolve) => window.setTimeout(resolve, 3000)),
            ]);
            const hasUnsavedEdits = pendingSaveRef.current || splitPendingSaveRef.current;
            if (hasUnsavedEdits && !closeAnywayRef.current) {
              closeAnywayRef.current = true;
              isClosing = false;
              showToast(t("app.save.closeBlocked"));
              return;
            }
            await appWindow.destroy();
          }
        })
        .then((fn) => {
          if (disposed) {
            fn();
          } else {
            unlistenClose = fn;
          }
        })
        .catch(() => {});
    }

    return () => {
      disposed = true;
      window.removeEventListener("beforeunload", onBeforeUnload);
      unlistenClose?.();
    };
  }, [showToast]);

  const openNote = useCallback(
    async (
      relPath: string,
      opts?: { line?: number; pushHistory?: boolean; vaultOverride?: string }
    ) => {
      const vPath = opts?.vaultOverride ?? vaultPath;
      if (!vPath) return;
      const reqId = ++openRequestIdRef.current;
      if (activePathRef.current && activePathRef.current !== relPath) {
        editorRef.current?.flushContent();
      }
      if (
        pendingSaveRef.current &&
        (pendingSaveRef.current.relPath !== relPath ||
          pendingSaveRef.current.vaultPath !== vPath)
      ) {
        if (!(await flushPendingSave())) return;
        if (reqId !== openRequestIdRef.current) return;
      }
      try {
        const text = await readNoteFile(vPath, relPath);
        if (reqId !== openRequestIdRef.current) return;
        setActivePath(relPath);
        setNoteContent(text);
        getNoteMtime(vPath, relPath)
          .then((ms) => {
            if (activePathRef.current === relPath) activeNoteMtimeRef.current = ms;
          })
          .catch(() => {});
        setOpenTabs((prev) => (prev.includes(relPath) ? prev : [...prev, relPath]));
        setRecentNotes((prev) => [relPath, ...prev.filter((p) => p !== relPath)].slice(0, 15));
        setHeadingsIfChanged(parseHeadingsLocal(text));
        setSaveState("saved");

        if (opts?.pushHistory !== false) {
          setHistory((prev) => {
            const sliced = prev.stack.slice(0, prev.idx + 1);
            if (sliced[sliced.length - 1] === relPath) return prev;
            const nextStack = [...sliced, relPath];
            return { stack: nextStack, idx: nextStack.length - 1 };
          });
        }

        if (opts?.line) {
          pendingLineRef.current = opts.line;
          setTimeout(() => {
            if (pendingLineRef.current) {
              if (editorModeRef.current === "preview") {
                previewRef.current?.scrollToLine(pendingLineRef.current);
              } else {
                editorRef.current?.goToLine(pendingLineRef.current);
              }
              pendingLineRef.current = null;
            }
          }, 50);
        }
        if (hasQueryBlock(text)) void refreshIndex(vPath, true).catch(() => {});
      } catch (err) {
        console.error("Failed to open note:", err);
        showToast(String(err));
      }
    },
    [vaultPath, flushPendingSave, refreshIndex, showToast]
  );

  useEffect(() => {
    const init = async () => {
      try {
        const diskBundle = parsePersistedBundle(await readPersistedState());
        if (diskBundle) {
          setSettings(diskBundle.settings);
          persistedWorkspacesRef.current = diskBundle.workspaces;
        }
        const savedVault =
          diskBundle?.lastVaultPath || localStorage.getItem(STORAGE_KEYS.activeVault);
        const vPath = savedVault ? await openVault(savedVault) : await getDefaultVault();
        setVaultPath(vPath);
        localStorage.setItem(STORAGE_KEYS.activeVault, vPath);
        const { tree: vaultTree, index: idx } = await refreshVault(vPath);
        const validPaths = new Set(collectFilePaths(vaultTree));
        const diskWs = diskBundle?.workspaces[vPath] ?? null;
        const localWs = loadWorkspaceState(vPath);
        const savedWs =
          diskWs && localWs
            ? (localWs.savedAt ?? 0) > (diskWs.savedAt ?? 0)
              ? localWs
              : diskWs
            : diskWs || localWs;

        if (savedWs) {
          setExpandedDirs(new Set(savedWs.expandedDirs));
          setFoldedHeadings(savedWs.foldedHeadings || {});
          setLastGitSyncAt(savedWs.lastGitSyncAt ?? null);
          setGitSyncHistory(savedWs.gitSyncHistory ?? []);
          if (savedWs.editorMode) {
            setEditorMode(savedWs.editorMode);
            if (savedWs.editorMode === "live" || savedWs.editorMode === "raw") {
              setLastEditMode(savedWs.editorMode);
            }
          }
          if (typeof savedWs.splitRatio === "number") {
            setSplitRatio(savedWs.splitRatio);
          }
          if (savedWs.splitMode) {
            setSplitMode(savedWs.splitMode);
          }
          if (savedWs.splitOpen && savedWs.splitPath && validPaths.has(savedWs.splitPath)) {
            try {
              const splitText = await readNoteFile(vPath, savedWs.splitPath);
              setSplitOpen(true);
              setSplitPath(savedWs.splitPath);
              setSplitContent(splitText);
            } catch {
              setSplitOpen(false);
              setSplitPath(null);
            }
          }
          const validOpen = savedWs.openTabs.filter((p) => validPaths.has(p));
          const validPinned = (savedWs.pinnedTabs || []).filter((p) => validPaths.has(p));
          const validBookmarks = (savedWs.bookmarks || []).filter((p) => validPaths.has(p));
          const validRecent = (savedWs.recentNotes || []).filter((p) => validPaths.has(p));
          setBookmarks(validBookmarks);
          const hydratedBm = hydrateBookmarksFromLegacy(
            validBookmarks,
            savedWs.bookmarkGroups,
            savedWs.bookmarkItems
          );
          setBookmarkGroups(hydratedBm.groups);
          setBookmarkItems(hydratedBm.items);
          setRecentNotes(validRecent);
          const normalized = normalizeTabsWithPinned(validOpen, validPinned);
          if (normalized.openTabs.length > 0) setOpenTabs(normalized.openTabs);
          if (normalized.pinnedTabs.length > 0) setPinnedTabs(normalized.pinnedTabs);
          const restoredActive =
            savedWs.activePath && validPaths.has(savedWs.activePath)
              ? savedWs.activePath
              : normalized.openTabs[0] || null;
          if (restoredActive) {
            await openNote(restoredActive, { vaultOverride: vPath });
            void refreshSyncStatuses(vPath);
            workspaceReadyRef.current = true;
            return;
          }
        } else {
          setExpandedDirs(new Set(["Conceitos", "Concepts"]));
        }

        const welcome =
          idx.notes.find((n) => {
            const lower = n.name.toLowerCase();
            return lower.includes("bem-vindo") || lower.includes("welcome");
          }) || idx.notes[0];
        if (welcome) {
          await openNote(welcome.path, { vaultOverride: vPath });
        }
        void refreshSyncStatuses(vPath);
        workspaceReadyRef.current = true;
      } catch (err) {
        console.error("Failed to initialize vault:", err);
        workspaceReadyRef.current = true;
      }
    };
    init();
  }, []);

  const handleContentChange = useCallback(
    (next: string, sourceNotePath?: string) => {
      const targetPath = sourceNotePath ?? activePathRef.current;
      if (!targetPath) return;
      const isCurrentActive = targetPath === activePathRef.current;
      const pendingEntry = createPendingSave(
        [pendingSaveRef, splitPendingSaveRef],
        { vaultPath, relPath: targetPath, content: next },
        isCurrentActive ? noteContentRef.current : undefined
      );
      if (isCurrentActive) {
        setNoteContent(next);
      }
      if (splitOpenRef.current && splitPathRef.current === targetPath) {
        syncingScrollRef.current = "primary";
        if (syncScrollUnlockTimerRef.current) window.clearTimeout(syncScrollUnlockTimerRef.current);
        syncScrollUnlockTimerRef.current = window.setTimeout(() => {
          syncingScrollRef.current = null;
        }, 220);
        setSplitContent(next);
        if (splitSaveTimerRef.current) {
          window.clearTimeout(splitSaveTimerRef.current);
          splitSaveTimerRef.current = null;
        }
        if (splitPendingSaveRef.current?.relPath === targetPath) {
          splitPendingSaveRef.current = null;
        }
      }
      if (!vaultPath) return;
      if (isCurrentActive) {
        setSaveState((prev) => (prev === "saving" ? prev : "saving"));
      }
      if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
      const targetVault = vaultPath;
      pendingSaveRef.current = pendingEntry;
      saveTimerRef.current = window.setTimeout(async () => {
        saveTimerRef.current = null;
        const pending = pendingSaveRef.current;
        if (!pending || pending !== pendingEntry) {
          return;
        }
        try {
          const mtimeMs = await saveNoteFile(pendingEntry);
          if (pendingSaveRef.current === pendingEntry) {
            pendingSaveRef.current = null;
          }
          if (activePathRef.current === targetPath) {
            if (mtimeMs > 0) activeNoteMtimeRef.current = mtimeMs;
            setHeadingsIfChanged(parseHeadingsLocal(next));
            setSaveState("saved");
          }
          if (splitOpenRef.current && splitPathRef.current === targetPath) {
            setSplitSaveState("saved");
          }
          scheduleIndexRefresh(targetVault, { forceIndex: hasQueryBlock(next) });
          if (gitStatus?.is_repo) {
            if (gitStatusTimerRef.current) window.clearTimeout(gitStatusTimerRef.current);
            gitStatusTimerRef.current = window.setTimeout(() => {
              gitStatusTimerRef.current = null;
              getGitStatus(targetVault).then(setGitStatus).catch(() => {});
            }, 3500);
          }
        } catch (err) {
          reportSaveError(err);
        }
      }, effectiveAutoSaveMs);
    },
    [
      vaultPath,
      scheduleIndexRefresh,
      effectiveAutoSaveMs,
      gitStatus?.is_repo,
      setHeadingsIfChanged,
      reportSaveError,
    ]
  );

  const openInSplitPane = useCallback(
    async (relPath: string, modeOverride?: EditorMode) => {
      if (!vaultPath) return;
      const reqId = ++splitOpenRequestIdRef.current;
      if (splitPathRef.current && splitPathRef.current !== relPath) {
        splitEditorRef.current?.flushContent();
      }
      if (
        splitPendingSaveRef.current &&
        splitPendingSaveRef.current.relPath !== relPath
      ) {
        if (!(await flushSplitPendingSave())) return;
        if (reqId !== splitOpenRequestIdRef.current) return;
      }
      try {
        const text =
          relPath === activePathRef.current
            ? noteContentRef.current
            : await readNoteFile(vaultPath, relPath);
        if (reqId !== splitOpenRequestIdRef.current) return;
        setSplitOpen(true);
        setSplitPath(relPath);
        setSplitContent(text);
        if (modeOverride) {
          setSplitMode(modeOverride);
        } else if (relPath === activePathRef.current) {
          setSplitMode(editorModeRef.current === "preview" ? "live" : "preview");
        }
        setSplitSaveState("saved");
      } catch (err) {
        console.error("Failed to open note in split view:", err);
        showToast(String(err));
      }
    },
    [vaultPath, flushSplitPendingSave]
  );

  const toggleSplitView = useCallback(() => {
    if (splitOpenRef.current) {
      void flushSplitPendingSave();
      setSplitOpen(false);
      setActivePane("primary");
      return;
    }
    const target = activePathRef.current;
    if (!target) return;
    const defaultSplitMode: EditorMode =
      editorModeRef.current === "preview" ? "live" : "preview";
    void openInSplitPane(target, defaultSplitMode);
  }, [flushSplitPendingSave, openInSplitPane]);

  const handleSplitContentChange = useCallback(
    (next: string, sourceNotePath?: string) => {
      const targetPath = sourceNotePath ?? splitPathRef.current;
      if (!vaultPath || !targetPath) return;
      const pendingEntry = createPendingSave(
        [splitPendingSaveRef, pendingSaveRef],
        { vaultPath, relPath: targetPath, content: next },
        targetPath === splitPathRef.current ? splitContentRef.current : undefined
      );
      if (targetPath === splitPathRef.current) {
        setSplitContent(next);
      }
      if (activePathRef.current === targetPath) {
        setNoteContent(next);
        if (saveTimerRef.current) {
          window.clearTimeout(saveTimerRef.current);
          saveTimerRef.current = null;
        }
        if (pendingSaveRef.current?.relPath === targetPath) {
          pendingSaveRef.current = null;
        }
      }
      if (targetPath === splitPathRef.current) {
        setSplitSaveState("saving");
      }
      if (splitSaveTimerRef.current) window.clearTimeout(splitSaveTimerRef.current);
      const targetVault = vaultPath;
      splitPendingSaveRef.current = pendingEntry;
      splitSaveTimerRef.current = window.setTimeout(async () => {
        splitSaveTimerRef.current = null;
        const pending = splitPendingSaveRef.current;
        if (!pending || pending !== pendingEntry) {
          return;
        }
        try {
          const mtimeMs = await saveNoteFile(pendingEntry);
          if (splitPendingSaveRef.current === pendingEntry) {
            splitPendingSaveRef.current = null;
          }
          if (activePathRef.current === targetPath) {
            if (mtimeMs > 0) activeNoteMtimeRef.current = mtimeMs;
            setHeadingsIfChanged(parseHeadingsLocal(next));
            setSaveState("saved");
          }
          if (splitPathRef.current === targetPath) {
            setSplitSaveState("saved");
          }
          scheduleIndexRefresh(targetVault, { forceIndex: hasQueryBlock(next) });
        } catch (err) {
          reportSaveError(err);
        }
      }, effectiveAutoSaveMs);
    },
    [vaultPath, scheduleIndexRefresh, effectiveAutoSaveMs, setHeadingsIfChanged, reportSaveError]
  );

  const handleSwapSplitPanes = useCallback(async () => {
    if (!splitOpenRef.current || !activePathRef.current || !splitPathRef.current) return;
    if (!(await flushAllPendingSaves())) return;
    const prevPrimaryPath = activePathRef.current;
    const prevPrimaryContent = noteContentRef.current;
    const prevPrimaryMode = editorModeRef.current;
    const prevSplitPath = splitPathRef.current;
    const prevSplitContent = splitContentRef.current;
    const prevSplitMode = splitMode;

    setActivePath(prevSplitPath);
    setNoteContent(prevSplitContent);
    setEditorMode(prevSplitMode);
    setSplitPath(prevPrimaryPath);
    setSplitContent(prevPrimaryContent);
    setSplitMode(prevPrimaryMode);
    setHeadingsIfChanged(parseHeadingsLocal(prevSplitContent));
  }, [splitMode, flushAllPendingSaves, setHeadingsIfChanged]);

  const handleSplitResizeMouseDown = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    const container = splitContainerRef.current;
    if (!container) return;
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";

    let rafId = 0;
    let pendingRatio: number | null = null;

    const flushRatio = () => {
      rafId = 0;
      if (pendingRatio !== null) {
        const next = pendingRatio;
        pendingRatio = null;
        setSplitRatio(next);
      }
    };

    const onMove = (ev: MouseEvent) => {
      const rect = container.getBoundingClientRect();
      if (rect.width <= 0) return;
      const ratio = (ev.clientX - rect.left) / rect.width;
      pendingRatio = Math.max(0.22, Math.min(0.78, Number(ratio.toFixed(3))));
      if (!rafId) rafId = requestAnimationFrame(flushRatio);
    };

    const onUp = () => {
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
        flushRatio();
      }
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      window.removeEventListener("blur", onUp);
    };

    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    window.addEventListener("blur", onUp);
  }, []);

  const handlePasteImageFile = useCallback(
    async (file: File): Promise<string | null> => {
      if (!vaultPath) return null;
      try {
        const buffer = await file.arrayBuffer();
        const bytes = new Uint8Array(buffer);
        const filename = buildPastedImageFilename(file.name, file.type);
        const saved = await saveAttachmentBytes(
          vaultPath,
          settings.attachmentsFolder || "assets",
          filename,
          bytes
        );
        await refreshIndex(vaultPath);
        return saved.file_name;
      } catch (err) {
        console.error("Failed to save pasted image:", err);
        showToast(String(err));
        return null;
      }
    },
    [vaultPath, settings.attachmentsFolder, refreshIndex]
  );

  useEffect(() => {
    if (!isTauri() || !vaultPath) return;
    let disposed = false;
    let unlisten: (() => void) | null = null;
    getCurrentWebview()
      .onDragDropEvent((event) => {
        if (event.payload.type !== "drop") return;
        const paths = event.payload.paths.filter((p) => isImageTarget(p));
        if (paths.length === 0) return;
        void (async () => {
          const embeds: string[] = [];
          for (const srcPath of paths) {
            try {
              const saved = await copyAttachmentFromPath(
                vaultPath,
                settings.attachmentsFolder || "assets",
                srcPath
              );
              embeds.push(`![[${saved.file_name}]]`);
            } catch (err) {
              console.error("Failed to copy dropped image:", err);
              showToast(String(err));
            }
          }
          if (embeds.length > 0) {
            await refreshIndex(vaultPath);
            const targetRef =
              activePaneRef.current === "secondary" && splitOpenRef.current
                ? splitEditorRef.current
                : editorRef.current;
            targetRef?.insertText(embeds.join("\n"));
          }
        })();
      })
      .then((fn) => {
        if (disposed) {
          fn();
        } else {
          unlisten = fn;
        }
      })
      .catch(() => {});
    return () => {
      disposed = true;
      if (unlisten) unlisten();
    };
  }, [vaultPath, settings.attachmentsFolder, refreshIndex]);

  const templateNotes = useMemo(
    () => findTemplateNotes(vaultIndex.notes, settings.templatesFolder),
    [vaultIndex.notes, settings.templatesFolder]
  );

  const openOrCreateDailyNote = useCallback(async (targetDate?: Date) => {
    if (!vaultPath) return;
    const now = targetDate ?? new Date();
    const { relPath, title } = buildDailyNotePath(settings.dailyNotesFolder, now);
    const existing = vaultIndex.notes.find(
      (n) => n.path.toLowerCase() === relPath.toLowerCase()
    );
    if (existing) {
      await openNote(existing.path);
      return;
    }
    let initialContent = buildDefaultDailyNoteContent(now);
    if (settings.dailyNoteTemplate) {
      try {
        const rawTpl = await readNoteFile(vaultPath, settings.dailyNoteTemplate);
        initialContent = applyTemplateVariables(rawTpl, { title, date: now });
      } catch {
      }
    }
    try {
      const cleanDailyFolder = settings.dailyNotesFolder.trim().replace(/^\/+|\/+$/g, "").toLowerCase();
      const prevDailyNotes = vaultIndex.notes
        .filter((n) => {
          const nf = n.folder.replace(/^\/+|\/+$/g, "").toLowerCase();
          if (cleanDailyFolder && nf !== cleanDailyFolder) return false;
          return /^\d{4}-\d{2}-\d{2}$/.test(n.name) && n.name < title;
        })
        .sort((a, b) => b.name.localeCompare(a.name));
      if (prevDailyNotes.length > 0) {
        const prevNote = prevDailyNotes[0];
        const prevContent = await readNoteFile(vaultPath, prevNote.path);
        const unfinished = extractUnfinishedTasks(prevContent);
        if (unfinished.length > 0) {
          const rolloverSection = `\n## ${t("app.daily.rolloverHeading", { date: prevNote.name })}\n${unfinished.join("\n")}\n`;
          initialContent = `${initialContent.trimEnd()}\n${rolloverSection}`;
        }
      }
    } catch {
    }
    try {
      const created = await createNoteFile(vaultPath, relPath, initialContent);
      await refreshVault(vaultPath);
      await openNote(created);
      editorRef.current?.focus();
    } catch (err) {
      console.error("Failed to create daily note:", err);
    }
  }, [
    vaultPath,
    vaultIndex.notes,
    settings.dailyNotesFolder,
    settings.dailyNoteTemplate,
    openNote,
    refreshVault,
  ]);

  const openOrCreateWeeklyNote = useCallback(async () => {
    if (!vaultPath) return;
    const now = new Date();
    const { relPath } = buildWeeklyNotePath(settings.dailyNotesFolder, now);
    const existing = vaultIndex.notes.find(
      (n) => n.path.toLowerCase() === relPath.toLowerCase()
    );
    if (existing) {
      await openNote(existing.path);
      return;
    }
    try {
      const created = await createNoteFile(
        vaultPath,
        relPath,
        buildDefaultWeeklyNoteContent(now)
      );
      await refreshVault(vaultPath);
      await openNote(created);
      editorRef.current?.focus();
    } catch (err) {
      console.error("Failed to create weekly note:", err);
    }
  }, [vaultPath, vaultIndex.notes, settings.dailyNotesFolder, openNote, refreshVault]);

  const openOrCreateMonthlyNote = useCallback(async () => {
    if (!vaultPath) return;
    const now = new Date();
    const { relPath } = buildMonthlyNotePath(settings.dailyNotesFolder, now);
    const existing = vaultIndex.notes.find(
      (n) => n.path.toLowerCase() === relPath.toLowerCase()
    );
    if (existing) {
      await openNote(existing.path);
      return;
    }
    try {
      const created = await createNoteFile(
        vaultPath,
        relPath,
        buildDefaultMonthlyNoteContent(now)
      );
      await refreshVault(vaultPath);
      await openNote(created);
      editorRef.current?.focus();
    } catch (err) {
      console.error("Failed to create monthly note:", err);
    }
  }, [vaultPath, vaultIndex.notes, settings.dailyNotesFolder, openNote, refreshVault]);

  const handleRenameTag = useCallback(
    (oldTag: string) => {
      if (!vaultPath) return;
      openPrompt({
        title: t("app.dialog.renameTag.title", { tag: oldTag }),
        placeholder: t("app.dialog.renameTag.placeholder"),
        initialValue: oldTag,
        confirmLabel: t("app.dialog.rename"),
        onConfirm: async (rawNext) => {
          const nextTag = rawNext.trim().replace(/^#+/, "");
          if (!nextTag || nextTag === oldTag) return;
          try {
            if (!(await flushAllPendingSaves())) return;
            const res = await renameTagInVault(vaultPath, oldTag, nextTag);
            if (res.files_updated > 0) {
              if (activePathRef.current && res.updated_paths.includes(activePathRef.current)) {
                const reloaded = await readNoteFile(vaultPath, activePathRef.current);
                setNoteContent(reloaded);
              }
              if (
                splitOpenRef.current &&
                splitPathRef.current &&
                res.updated_paths.includes(splitPathRef.current)
              ) {
                const reloaded = await readNoteFile(vaultPath, splitPathRef.current);
                setSplitContent(reloaded);
              }
              if (activeTag === oldTag) setActiveTag(nextTag);
              await refreshVault(vaultPath);
            }
            showToast(
              t("app.renameTag.done", {
                old: oldTag,
                next: nextTag,
                count: res.replacements,
                files: res.files_updated,
              })
            );
          } catch (err) {
            showToast(String(err));
          }
        },
      });
    },
    [vaultPath, activeTag, flushAllPendingSaves, refreshVault, showToast]
  );

  const handleSelectTemplate = useCallback(
    async (tpl: NoteMeta, mode: "insert" | "new") => {
      if (!vaultPath) return;
      try {
        const rawTpl = await readNoteFile(vaultPath, tpl.path);
        if (mode === "insert") {
          const curPath =
            activePaneRef.current === "secondary" && splitOpenRef.current
              ? splitPathRef.current
              : activePathRef.current;
          const title =
            curPath?.split("/").pop()?.replace(/\.md$/i, "") || t("app.untitled");
          const expanded = applyTemplateVariables(rawTpl, { title });
          if (activePaneRef.current === "secondary" && splitOpenRef.current) {
            if (splitMode === "preview") setSplitMode("live");
            setTimeout(() => splitEditorRef.current?.insertText(expanded), 30);
          } else {
            if (editorModeRef.current === "preview") selectMode(lastEditMode);
            setTimeout(() => editorRef.current?.insertText(expanded), 30);
          }
        } else {
          setPromptInput("");
          setPromptDialog({
            title: t("app.dialog.newFromTemplate.title", { name: tpl.name }),
            placeholder: t("app.dialog.newFromTemplate.placeholder"),
            initialValue: "",
            confirmLabel: t("app.dialog.create"),
            onConfirm: async (val) => {
              const trimmed = val.trim();
              if (!trimmed) return;
              const title = trimmed.split("/").pop()?.replace(/\.md$/i, "") || trimmed;
              const expanded = applyTemplateVariables(rawTpl, { title });
              const rel = await createNoteFile(vaultPath, trimmed, expanded);
              await refreshVault(vaultPath);
              await openNote(rel);
              editorRef.current?.focus();
            },
          });
        }
      } catch (err) {
        console.error("Failed to apply template:", err);
        showToast(String(err));
      }
    },
    [vaultPath, splitMode, selectMode, lastEditMode, refreshVault, openNote]
  );

  const handleHoverWikilink = useCallback(
    (target: string, rect: DOMRect, metaKey: boolean) => {
      if (hoverCloseTimerRef.current) {
        window.clearTimeout(hoverCloseTimerRef.current);
        hoverCloseTimerRef.current = null;
      }
      if (hoverOpenTimerRef.current) {
        window.clearTimeout(hoverOpenTimerRef.current);
      }
      const delay = metaKey ? 60 : 340;
      hoverOpenTimerRef.current = window.setTimeout(() => {
        setWikilinkHover({ target, rect });
      }, delay);
    },
    []
  );

  const handleLeaveWikilink = useCallback(() => {
    if (hoverOpenTimerRef.current) {
      window.clearTimeout(hoverOpenTimerRef.current);
      hoverOpenTimerRef.current = null;
    }
    if (hoverCloseTimerRef.current) {
      window.clearTimeout(hoverCloseTimerRef.current);
    }
    hoverCloseTimerRef.current = window.setTimeout(() => {
      setWikilinkHover(null);
    }, 200);
  }, []);

  const handleHoverPopoverEnter = useCallback(() => {
    if (hoverCloseTimerRef.current) {
      window.clearTimeout(hoverCloseTimerRef.current);
      hoverCloseTimerRef.current = null;
    }
  }, []);

  const handleHoverPopoverLeave = useCallback(() => {
    if (hoverCloseTimerRef.current) {
      window.clearTimeout(hoverCloseTimerRef.current);
    }
    hoverCloseTimerRef.current = window.setTimeout(() => {
      setWikilinkHover(null);
    }, 140);
  }, []);

  const jumpToHeadingText = useCallback(
    (headingList: HeadingItem[], rawHeading: string) => {
      const targetNorm = rawHeading.trim().toLowerCase();
      if (!targetNorm) return;
      const found =
        headingList.find((h) => h.text.trim().toLowerCase() === targetNorm) ||
        headingList.find((h) => h.text.trim().toLowerCase().includes(targetNorm));
      if (!found) return;
      setTimeout(() => {
        if (editorModeRef.current === "preview") {
          previewRef.current?.scrollToLine(found.line);
        } else {
          editorRef.current?.goToLine(found.line);
        }
      }, 60);
    },
    []
  );

  const followWikilink = useCallback(
    async (rawTarget: string) => {
      if (!vaultPath) return;
      const hashIdx = rawTarget.indexOf("#");
      const noteTarget = (hashIdx === -1 ? rawTarget : rawTarget.slice(0, hashIdx)).trim();
      const headingTarget = hashIdx === -1 ? "" : rawTarget.slice(hashIdx + 1).trim();

      if (!noteTarget && headingTarget && activePathRef.current) {
        if (headingTarget.startsWith("^")) {
          const line = findBlockIdLine(noteContentRef.current, headingTarget);
          if (line) {
            if (editorModeRef.current === "preview") previewRef.current?.scrollToLine(line);
            else editorRef.current?.goToLine(line);
          }
        } else {
          jumpToHeadingText(headings, headingTarget);
        }
        return;
      }
      if (!noteTarget) return;

      const existing = resolveNoteFromLookup(noteLookup, noteTarget);
      if (existing) {
        if (existing.path === activePathRef.current && headingTarget) {
          if (headingTarget.startsWith("^")) {
            const line = findBlockIdLine(noteContentRef.current, headingTarget);
            if (line) {
              if (editorModeRef.current === "preview") previewRef.current?.scrollToLine(line);
              else editorRef.current?.goToLine(line);
            }
          } else {
            jumpToHeadingText(headings, headingTarget);
          }
          return;
        }
        let targetLine: number | undefined;
        if (headingTarget) {
          try {
            const targetText = await readNoteFile(vaultPath, existing.path);
            if (headingTarget.startsWith("^")) {
              targetLine = findBlockIdLine(targetText, headingTarget) ?? undefined;
            } else {
              const targetHeadings = parseHeadingsLocal(targetText);
              const norm = headingTarget.toLowerCase();
              const match =
                targetHeadings.find((h) => h.text.trim().toLowerCase() === norm) ||
                targetHeadings.find((h) => h.text.trim().toLowerCase().includes(norm));
              if (match) targetLine = match.line;
            }
          } catch {
          }
        }
        await openNote(existing.path, { line: targetLine });
        return;
      }
      try {
        const created = await createNoteFile(vaultPath, noteTarget);
        await refreshVault(vaultPath);
        await openNote(created);
      } catch (err) {
        console.error("Failed to create linked note:", err);
      }
    },
    [vaultPath, noteLookup, headings, jumpToHeadingText, openNote, refreshVault]
  );

  const createNoteByName = useCallback(
    async (name: string) => {
      if (!vaultPath || !name.trim()) return;
      try {
        const rel = await createNoteFile(vaultPath, name.trim());
        if (rel.includes("/")) {
          const parts = rel.split("/").slice(0, -1);
          setExpandedDirs((prev) => {
            const next = new Set(prev);
            let acc = "";
            for (const part of parts) {
              acc = acc ? `${acc}/${part}` : part;
              next.add(acc);
            }
            return next;
          });
        }
        await refreshVault(vaultPath);
        await openNote(rel);
        editorRef.current?.focus();
      } catch (err) {
        console.error("Failed to create note:", err);
        showToast(String(err));
      }
    },
    [vaultPath, refreshVault, openNote]
  );

  const openNewNotePrompt = useCallback(
    (folder?: string) => {
      const prefix = folder ? `${folder}/` : "";
      setPromptInput(prefix);
      setPromptDialog({
        title: t("app.dialog.newNote.title"),
        placeholder: t("app.dialog.newNote.placeholder"),
        initialValue: prefix,
        confirmLabel: t("app.dialog.create"),
        onConfirm: (val) => createNoteByName(val),
      });
    },
    [createNoteByName]
  );

  const openNewFolderPrompt = useCallback(
    (parentFolder?: string) => {
      const prefix = parentFolder ? `${parentFolder}/` : "";
      setPromptInput(prefix);
      setPromptDialog({
        title: t("app.dialog.newFolder.title"),
        placeholder: t("app.dialog.newFolder.placeholder"),
        initialValue: prefix,
        confirmLabel: t("app.dialog.create"),
        onConfirm: async (val) => {
          const trimmed = val.trim().replace(/^\/+|\/+$/g, "");
          if (!vaultPath || !trimmed) return;
          try {
            await createVaultFolder(vaultPath, trimmed);
            const parts = trimmed.split("/");
            setExpandedDirs((prev) => {
              const next = new Set(prev);
              let acc = "";
              for (const part of parts) {
                acc = acc ? `${acc}/${part}` : part;
                next.add(acc);
              }
              return next;
            });
            await refreshVault(vaultPath);
          } catch (err) {
            console.error("Failed to create folder:", err);
            showToast(String(err));
          }
        },
      });
    },
    [vaultPath, refreshVault]
  );

  const applyRenamedEntry = useCallback(
    async (oldRel: string, newRel: string, isDir: boolean) => {
      const remap = (p: string) => remapPathAfterRename(p, oldRel, newRel, isDir);
      setOpenTabs((prev) => prev.map(remap));
      setPinnedTabs((prev) => prev.map(remap));
      setBookmarks((prev) => prev.map(remap));
      setBookmarkItems((prev) => remapBookmarksAfterRename(prev, oldRel, newRel, isDir));
      setRecentNotes((prev) => prev.map(remap));
      setHistory((prev) => ({ ...prev, stack: prev.stack.map(remap) }));
      setExpandedDirs((prev) => new Set(Array.from(prev).map(remap)));
      setFoldedHeadings((prev) =>
        Object.fromEntries(Object.entries(prev).map(([path, lines]) => [remap(path), lines]))
      );

      const activeBefore = activePathRef.current;
      const splitBefore = splitOpenRef.current ? splitPathRef.current : null;
      const readFresh = (path: string | null) =>
        path ? readNoteFile(vaultPath, remap(path)).catch(() => null) : null;
      const [activeText, splitText] = await Promise.all([
        readFresh(activeBefore),
        readFresh(splitBefore),
      ]);
      if (activeBefore && activePathRef.current === activeBefore) {
        setActivePath(remap(activeBefore));
        if (activeText !== null && !pendingSaveRef.current) setNoteContent(activeText);
      }
      if (splitBefore && splitPathRef.current === splitBefore) {
        setSplitPath(remap(splitBefore));
        if (splitText !== null && !splitPendingSaveRef.current) setSplitContent(splitText);
      }
      for (const slot of [pendingSaveRef, splitPendingSaveRef]) {
        if (slot.current) {
          slot.current = { ...slot.current, relPath: remap(slot.current.relPath) };
        }
      }
      await flushAllPendingSaves();
      await refreshVault(vaultPath);
    },
    [vaultPath, flushAllPendingSaves, refreshVault]
  );

  const openRenamePrompt = useCallback(
    (node: FileNode) => {
      const initial = node.is_dir ? node.path : stripNoteExt(node.path);
      setPromptInput(initial);
      setPromptDialog({
        title: node.is_dir
          ? t("app.dialog.renameFolder.title")
          : t("app.dialog.renameNote.title"),
        placeholder: t("app.dialog.rename.placeholder"),
        initialValue: initial,
        confirmLabel: t("app.dialog.rename"),
        onConfirm: async (val) => {
          const target = val.trim();
          if (!vaultPath || !target || target === initial) return;
          try {
            if (!(await flushAllPendingSaves())) return;
            const updated = await renameVaultEntry(vaultPath, node.path, target);
            await applyRenamedEntry(node.path, updated, node.is_dir);
          } catch (err) {
            showToast(String(err));
          }
        },
      });
    },
    [vaultPath, flushAllPendingSaves, applyRenamedEntry, showToast]
  );

  const openRenamePath = useCallback(
    (relPath: string) => {
      const name = relPath.split("/").pop()?.replace(/\.md$/i, "") || relPath;
      openRenamePrompt({
        name,
        path: relPath,
        is_dir: false,
        children: [],
      });
    },
    [openRenamePrompt]
  );

  const openDeleteConfirm = useCallback(
    (node: FileNode) => {
      setPromptInput("");
      setPromptDialog({
        title: t("app.dialog.delete.title", { name: node.name }),
        placeholder: "",
        initialValue: "",
        confirmLabel: t("app.dialog.delete"),
        isDanger: true,
        isConfirmOnly: true,
        message: node.is_dir
          ? t("app.dialog.delete.folderMsg")
          : t("app.dialog.delete.noteMsg"),
        onConfirm: async () => {
          if (!vaultPath) return;
          try {
            const isAffected = (p: string) =>
              isPathAffectedByDelete(p, node.path, node.is_dir);
            if (activePathRef.current && isAffected(activePathRef.current)) {
              editorRef.current?.discardPendingChanges();
            }
            if (splitPathRef.current && isAffected(splitPathRef.current)) {
              splitEditorRef.current?.discardPendingChanges();
            }
            if (pendingSaveRef.current && isAffected(pendingSaveRef.current.relPath)) {
              if (saveTimerRef.current) {
                window.clearTimeout(saveTimerRef.current);
                saveTimerRef.current = null;
              }
              pendingSaveRef.current = null;
            }
            if (splitPendingSaveRef.current && isAffected(splitPendingSaveRef.current.relPath)) {
              if (splitSaveTimerRef.current) {
                window.clearTimeout(splitSaveTimerRef.current);
                splitSaveTimerRef.current = null;
              }
              splitPendingSaveRef.current = null;
            }
            await deleteVaultEntry(vaultPath, node.path);
            const nextTabs = openTabsRef.current.filter((t) => !isAffected(t));
            const nextPinned = pinnedTabsRef.current.filter((t) => !isAffected(t));
            setOpenTabs(nextTabs);
            setPinnedTabs(nextPinned);
            setBookmarks((prev) => prev.filter((p) => !isAffected(p)));
            setBookmarkItems((prev) =>
              prev.filter((item) => !item.path || !isAffected(item.path))
            );
            setRecentNotes((prev) => prev.filter((p) => !isAffected(p)));
            setHistory((prev) => {
              const nextStack = prev.stack.filter((p) => !isAffected(p));
              const nextIdx = Math.min(prev.idx, nextStack.length - 1);
              return { stack: nextStack, idx: nextIdx };
            });
            if (splitPathRef.current && isAffected(splitPathRef.current)) {
              setSplitOpen(false);
              setSplitPath(null);
              setSplitContent("");
              setActivePane("primary");
            }
            setExpandedDirs(
              (prev) => new Set(Array.from(prev).filter((d) => !isAffected(d)))
            );
            setFoldedHeadings((prev) => {
              const next: Record<string, number[]> = {};
              for (const [k, v] of Object.entries(prev)) {
                if (!isAffected(k)) next[k] = v;
              }
              return next;
            });
            const { index: idx } = await refreshVault(vaultPath);
            if (activePathRef.current && isAffected(activePathRef.current)) {
              const fallback = nextTabs[nextTabs.length - 1] || idx.notes[0]?.path || null;
              if (fallback) await openNote(fallback, { pushHistory: false });
              else {
                setActivePath(null);
                setNoteContent("");
                setHeadings([]);
                setSaveState("saved");
              }
            }
          } catch (err) {
            console.error("Failed to delete entry:", err);
            showToast(String(err));
          }
        },
      });
    },
    [vaultPath, refreshVault, openNote]
  );

  const switchToVaultPath = useCallback(
    async (targetVaultPath: string) => {
      if (!targetVaultPath) return;
      if (!(await flushAllPendingSaves())) return;
      cancelScheduledRefresh();
      workspaceReadyRef.current = false;
      const vPath = await openVault(targetVaultPath).catch((err) => {
        workspaceReadyRef.current = true;
        showToast(String(err));
        return null;
      });
      if (!vPath) return;
      setVaultPath(vPath);
      localStorage.setItem(STORAGE_KEYS.activeVault, vPath);
      setOpenTabs([]);
      setPinnedTabs([]);
      setBookmarks([]);
      setBookmarkGroups(createDefaultBookmarkGroups());
      setBookmarkItems([]);
      setRecentNotes([]);
      setActivePath(null);
      setNoteContent("");
      setHeadings([]);
      setSaveState("saved");
      setSplitOpen(false);
      setSplitPath(null);
      setSplitContent("");
      setActivePane("primary");
      setActiveTag(null);
      setHistory({ stack: [], idx: -1 });
      const { tree: vaultTree, index: idx } = await refreshVault(vPath);
      const validPaths = new Set(collectFilePaths(vaultTree));
      const savedWs =
        persistedWorkspacesRef.current[vPath] || loadWorkspaceState(vPath);
      if (savedWs) {
        setExpandedDirs(new Set(savedWs.expandedDirs));
        setFoldedHeadings(savedWs.foldedHeadings || {});
        setLastGitSyncAt(savedWs.lastGitSyncAt ?? null);
        setGitSyncHistory(savedWs.gitSyncHistory ?? []);
        const validBookmarks = (savedWs.bookmarks || []).filter((p) => validPaths.has(p));
        setBookmarks(validBookmarks);
        const hydratedBm = hydrateBookmarksFromLegacy(
          validBookmarks,
          savedWs.bookmarkGroups,
          savedWs.bookmarkItems
        );
        setBookmarkGroups(hydratedBm.groups);
        setBookmarkItems(
          hydratedBm.items.filter((item) => !item.path || validPaths.has(item.path))
        );
        setRecentNotes((savedWs.recentNotes || []).filter((p) => validPaths.has(p)).slice(0, 15));
        if (savedWs.editorMode) {
          setEditorMode(savedWs.editorMode);
          if (savedWs.editorMode === "live" || savedWs.editorMode === "raw") {
            setLastEditMode(savedWs.editorMode);
          }
        }
        if (typeof savedWs.splitRatio === "number") setSplitRatio(savedWs.splitRatio);
        if (savedWs.splitMode) setSplitMode(savedWs.splitMode);
        if (savedWs.splitOpen && savedWs.splitPath && validPaths.has(savedWs.splitPath)) {
          try {
            const splitText = await readNoteFile(vPath, savedWs.splitPath);
            setSplitOpen(true);
            setSplitPath(savedWs.splitPath);
            setSplitContent(splitText);
          } catch {
            setSplitOpen(false);
            setSplitPath(null);
          }
        }
        const validOpen = savedWs.openTabs.filter((p) => validPaths.has(p));
        const validPinned = (savedWs.pinnedTabs || []).filter((p) => validPaths.has(p));
        const normalized = normalizeTabsWithPinned(validOpen, validPinned);
        if (normalized.openTabs.length > 0) setOpenTabs(normalized.openTabs);
        if (normalized.pinnedTabs.length > 0) setPinnedTabs(normalized.pinnedTabs);
        const target =
          savedWs.activePath && validPaths.has(savedWs.activePath)
            ? savedWs.activePath
            : normalized.openTabs[0] || idx.notes[0]?.path;
        if (target) await openNote(target, { vaultOverride: vPath });
      } else {
        setExpandedDirs(new Set());
        setFoldedHeadings({});
        setLastGitSyncAt(null);
        if (idx.notes[0]) await openNote(idx.notes[0].path, { vaultOverride: vPath });
      }
      void refreshSyncStatuses(vPath);
      workspaceReadyRef.current = true;
    },
    [flushAllPendingSaves, refreshVault, openNote, refreshSyncStatuses]
  );

  const handleChangeVault = useCallback(async () => {
    const picked = await pickVaultFolder();
    if (!picked) return;
    await switchToVaultPath(picked);
  }, [switchToVaultPath]);

  const handleVaultRenamed = useCallback(
    async (oldPath: string, newPath: string) => {
      if (persistedWorkspacesRef.current[oldPath]) {
        persistedWorkspacesRef.current[newPath] = persistedWorkspacesRef.current[oldPath];
        delete persistedWorkspacesRef.current[oldPath];
      }
      if (oldPath === vaultPath) {
        await switchToVaultPath(newPath);
      }
    },
    [vaultPath, switchToVaultPath]
  );

  const handleVaultDeleted = useCallback(
    async (deletedPath: string) => {
      delete persistedWorkspacesRef.current[deletedPath];
      if (deletedPath === vaultPath) {
        const fallback = await getDefaultVault();
        await switchToVaultPath(fallback);
      }
    },
    [vaultPath, switchToVaultPath]
  );

  const discardPendingSave = useCallback((relPath: string) => {
    if (pendingSaveRef.current?.relPath === relPath) {
      if (saveTimerRef.current) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
      pendingSaveRef.current = null;
    }
    if (splitPendingSaveRef.current?.relPath === relPath) {
      if (splitSaveTimerRef.current) {
        window.clearTimeout(splitSaveTimerRef.current);
        splitSaveTimerRef.current = null;
      }
      splitPendingSaveRef.current = null;
    }
  }, []);

  const applyNoteUpdate = useCallback(
    (relPath: string, updatedContent: string) => {
      if (!vaultPath) return;
      discardPendingSave(relPath);
      if (activePathRef.current === relPath) {
        setNoteContent(updatedContent);
        setSaveState("saved");
        setHeadingsIfChanged(parseHeadingsLocal(updatedContent));
        getNoteMtime(vaultPath, relPath)
          .then((ms) => {
            if (activePathRef.current === relPath) activeNoteMtimeRef.current = ms;
          })
          .catch(() => {});
      }
      if (splitOpenRef.current && splitPathRef.current === relPath) {
        setSplitContent(updatedContent);
        setSplitSaveState("saved");
      }
      void refreshVault(vaultPath);
    },
    [vaultPath, discardPendingSave, refreshVault, setHeadingsIfChanged]
  );

  const editNoteOnDisk = useCallback(
    async (relPath: string, edit: (content: string) => string) => {
      if (!vaultPath || !(await flushAllPendingSaves())) return;
      const base = await readNoteFile(vaultPath, relPath);
      const content = edit(base);
      if (content === base) return;
      await saveNoteFile({ vaultPath, relPath, content, base });
      applyNoteUpdate(relPath, content);
    },
    [vaultPath, flushAllPendingSaves, applyNoteUpdate]
  );

  const toggleTaskOnDisk = useCallback(
    async (task: TaskItem) => {
      if (!vaultPath || !(await flushAllPendingSaves())) return;
      applyNoteUpdate(task.path, await toggleVaultTask(vaultPath, task.path, task.line));
    },
    [vaultPath, flushAllPendingSaves, applyNoteUpdate]
  );

  const resolveNoteConflict = useCallback(
    async (choice: ConflictChoice) => {
      if (!noteConflict) return;
      const { pending, diskContent } = noteConflict;
      if (choice === "disk") {
        applyNoteUpdate(pending.relPath, diskContent);
        setNoteConflict(null);
        return;
      }
      if (choice === "both") {
        const copyPath = conflictCopyPath(pending.relPath, t("conflict.copyLabel"), new Date());
        await createNoteFile(pending.vaultPath, copyPath, diskContent);
      }
      try {
        await saveNoteFile({ ...pending, base: diskContent });
      } catch (err) {
        if (!(err instanceof NoteConflictError)) throw err;
        setNoteConflict(err);
        return;
      }
      applyNoteUpdate(pending.relPath, pending.content);
      setNoteConflict(null);
      if (choice === "both") showToast(t("conflict.copySaved"));
    },
    [noteConflict, applyNoteUpdate, showToast]
  );

  const createMissingNote = useCallback(
    async (name: string) => {
      if (!vaultPath) return;
      await createNoteFile(vaultPath, name);
      await refreshVault(vaultPath);
    },
    [vaultPath, refreshVault]
  );

  const handleSemanticSearch = useCallback(
    (query: string) => semanticSearch(vaultPath, query),
    [vaultPath]
  );

  const handleImported = useCallback(async () => {
    if (vaultPath) await refreshVault(vaultPath);
  }, [vaultPath, refreshVault]);

  const handleAfterGitPull = useCallback(async () => {
    if (!vaultPath) return;
    await refreshVault(vaultPath);
    if (activePathRef.current && !pendingSaveRef.current) {
      try {
        const reloaded = await readNoteFile(vaultPath, activePathRef.current);
        setNoteContent(reloaded);
        setHeadingsIfChanged(parseHeadingsLocal(reloaded));
        const ms = await getNoteMtime(vaultPath, activePathRef.current);
        activeNoteMtimeRef.current = ms;
      } catch {
      }
    }
    if (
      splitOpenRef.current &&
      splitPathRef.current &&
      !splitPendingSaveRef.current
    ) {
      try {
        const reloadedSplit = await readNoteFile(vaultPath, splitPathRef.current);
        setSplitContent(reloadedSplit);
      } catch {
      }
    }
  }, [vaultPath, refreshVault, setHeadingsIfChanged]);

  useEffect(() => {
    if (!vaultPath || !isTauri()) {
      return;
    }
    const reloadExternalPath = async (targetPath: string, force = false) => {
      if (activePathRef.current === targetPath) editorRef.current?.flushContent();
      if (splitPathRef.current === targetPath) splitEditorRef.current?.flushContent();
      if (pendingSaveRef.current?.relPath === targetPath) {
        await flushPendingSave();
        return;
      }
      if (splitPendingSaveRef.current?.relPath === targetPath) {
        await flushSplitPendingSave();
        return;
      }
      try {
        const isPrimary = activePathRef.current === targetPath;
        const isSplit = splitOpenRef.current && splitPathRef.current === targetPath;
        if (!isPrimary && !isSplit) return;

        if (isPrimary) {
          const diskMtime = await getNoteMtime(vaultPath, targetPath);
          if (activePathRef.current !== targetPath || pendingSaveRef.current) return;
          if (!force && activeNoteMtimeRef.current > 0 && diskMtime <= activeNoteMtimeRef.current + 500) {
            return;
          }
          const fresh = await readNoteFile(vaultPath, targetPath);
          if (activePathRef.current !== targetPath || pendingSaveRef.current) return;
          activeNoteMtimeRef.current = diskMtime;
          if (noteContentRef.current !== fresh) {
            setNoteContent(fresh);
            showToast(t("app.externalReload"));
          }
          if (isSplit) {
            setSplitContent(fresh);
          }
          setHeadingsIfChanged(parseHeadingsLocal(fresh));
        } else if (isSplit) {
          const fresh = await readNoteFile(vaultPath, targetPath);
          if (splitPathRef.current !== targetPath || splitPendingSaveRef.current) return;
          if (splitContentRef.current !== fresh) {
            setSplitContent(fresh);
          }
        }
        scheduleIndexRefresh(vaultPath, { includeTree: true });
      } catch {
      }
    };

    const checkExternal = () => {
      const targetPath = activePathRef.current;
      if (targetPath) void reloadExternalPath(targetPath, false);
    };

    let disposed = false;
    let unlistenFs: (() => void) | null = null;
    void listen<string[]>("vault:external-change", (event) => {
      const changed = event.payload || [];
      if (changed.length === 0) return;
      const curActive = activePathRef.current;
      const curSplit = splitOpenRef.current ? splitPathRef.current : null;
      if (curActive && changed.includes(curActive)) {
        void reloadExternalPath(curActive, true);
      }
      if (curSplit && curSplit !== curActive && changed.includes(curSplit)) {
        void reloadExternalPath(curSplit, true);
      }
      if (!pendingSaveRef.current && !splitPendingSaveRef.current) {
        scheduleIndexRefresh(vaultPath, { includeTree: true });
      }
    })
      .then((fn) => {
        if (disposed) {
          fn();
        } else {
          unlistenFs = fn;
        }
      })
      .catch(() => {});

    let timer: number | null = null;
    if (settings.cloudSync.watchExternalChanges) {
      window.addEventListener("focus", checkExternal);
      timer = window.setInterval(() => {
        if (document.visibilityState === "visible" && document.hasFocus()) {
          checkExternal();
        }
      }, 60_000);
    }

    return () => {
      disposed = true;
      if (settings.cloudSync.watchExternalChanges) {
        window.removeEventListener("focus", checkExternal);
      }
      unlistenFs?.();
      if (timer !== null) window.clearInterval(timer);
    };
  }, [
    vaultPath,
    settings.cloudSync.watchExternalChanges,
    scheduleIndexRefresh,
    setHeadingsIfChanged,
    showToast,
    flushPendingSave,
    flushSplitPendingSave,
  ]);

  useEffect(() => {
    if (!vaultPath || !isTauri() || settings.gitSync.schedule === "off") return;

    const tick = async () => {
      if (gitAutoSyncRunningRef.current) return;
      if (Date.now() < gitAutoRetryAfterRef.current) return;
      if (!isGitAutoSyncDue(settings.gitSync, lastGitSyncAtRef.current)) return;
      gitAutoSyncRunningRef.current = true;
      try {
        const st = await getGitStatus(vaultPath);
        setGitStatus(st);
        if (!st.is_repo || !st.has_remote) return;
        if (st.changed_files.length === 0 && st.ahead === 0) {
          gitAutoErrorStreakRef.current = 0;
          gitAutoRetryAfterRef.current = 0;
          setLastGitSyncAt(new Date().toISOString());
          return;
        }
        if (!(await flushAllPendingSaves())) return;
        setGitSyncing(true);
        const msg = expandCommitMessage(settings.gitSync.commitTemplate, st.changed_files.length);
        const profile = settings.gitSync.profile;
        const res = await gitCommitAndPush(
          vaultPath,
          msg,
          true,
          settings.gitSync.pullBeforePush,
          st.branch,
          profile?.authorName,
          profile?.authorEmail,
          profile?.signingKey
        );
        const after = await getGitStatus(vaultPath);
        setGitStatus(after);
        gitAutoErrorStreakRef.current = 0;
        gitAutoRetryAfterRef.current = 0;
        recordGitSyncLog({
          action: "auto",
          status: "ok",
          summary: res.summary,
          commitHash: res.commit_hash,
          author: profile ? `${profile.authorName} <${profile.authorEmail}>` : null,
        });
        if (res.pulled) await handleAfterGitPull();
        showToast(t("git.msg.synced", { summary: res.summary }));
      } catch (err) {
        console.error("Git auto-sync failed:", err);
        gitAutoErrorStreakRef.current = Math.min(gitAutoErrorStreakRef.current + 1, 5);
        const backoffMs = Math.min(30 * 60_000, 2 * 60_000 * 2 ** (gitAutoErrorStreakRef.current - 1));
        gitAutoRetryAfterRef.current = Date.now() + backoffMs;
        recordGitSyncLog({
          action: "auto",
          status: "error",
          summary: String(err),
        });
      } finally {
        setGitSyncing(false);
        gitAutoSyncRunningRef.current = false;
      }
    };

    const bootTimer = window.setTimeout(() => void tick(), 6_000);
    const interval = window.setInterval(() => {
      if (document.visibilityState === "visible") void tick();
    }, 60_000);
    const onFocusTick = () => void tick();
    window.addEventListener("focus", onFocusTick);
    return () => {
      window.clearTimeout(bootTimer);
      window.clearInterval(interval);
      window.removeEventListener("focus", onFocusTick);
    };
  }, [
    vaultPath,
    settings.gitSync,
    recordGitSyncLog,
    flushAllPendingSaves,
    handleAfterGitPull,
    showToast,
  ]);

  const applyTabCloseResult = useCallback(
    async (res: {
      openTabs: string[];
      pinnedTabs: string[];
      nextActivePath: string | null;
      closed: boolean;
    }) => {
      if (!res.closed) return;
      if (activePathRef.current && !res.openTabs.includes(activePathRef.current)) {
        editorRef.current?.flushContent();
      }
      if (
        pendingSaveRef.current &&
        !res.openTabs.includes(pendingSaveRef.current.relPath)
      ) {
        if (!(await flushPendingSave())) return;
      }
      setOpenTabs(res.openTabs);
      setPinnedTabs(res.pinnedTabs);
      if (res.nextActivePath !== activePathRef.current) {
        if (res.nextActivePath) {
          await openNote(res.nextActivePath, { pushHistory: false });
        } else {
          setActivePath(null);
          setNoteContent("");
          setHeadings([]);
          setSaveState("saved");
        }
      }
    },
    [flushPendingSave, openNote]
  );

  const closeTab = useCallback(
    (tabPath: string) => {
      const res = closeSingleTab(
        openTabsRef.current,
        pinnedTabsRef.current,
        activePathRef.current,
        tabPath
      );
      void applyTabCloseResult(res);
    },
    [applyTabCloseResult]
  );

  const handleTogglePinTab = useCallback((tabPath: string) => {
    const res = togglePinTab(openTabsRef.current, pinnedTabsRef.current, tabPath);
    setOpenTabs(res.openTabs);
    setPinnedTabs(res.pinnedTabs);
  }, []);

  const handleCloseOtherTabs = useCallback(
    (keepPath: string) => {
      const res = closeOtherTabs(
        openTabsRef.current,
        pinnedTabsRef.current,
        activePathRef.current,
        keepPath
      );
      void applyTabCloseResult(res);
    },
    [applyTabCloseResult]
  );

  const handleCloseTabsToRight = useCallback(
    (anchorPath: string) => {
      const res = closeTabsToRight(
        openTabsRef.current,
        pinnedTabsRef.current,
        activePathRef.current,
        anchorPath
      );
      void applyTabCloseResult(res);
    },
    [applyTabCloseResult]
  );

  const handleCloseAllTabs = useCallback(() => {
    const res = closeAllUnpinnedTabs(
      openTabsRef.current,
      pinnedTabsRef.current,
      activePathRef.current
    );
    void applyTabCloseResult(res);
  }, [applyTabCloseResult]);

  const navigateHistory = useCallback(
    (delta: number) => {
      const nextIdx = historyIdx + delta;
      if (nextIdx < 0 || nextIdx >= historyStack.length) return;
      setHistory((prev) => ({ ...prev, idx: nextIdx }));
      openNote(historyStack[nextIdx], { pushHistory: false });
    },
    [historyIdx, historyStack, openNote]
  );

  const handleSelectGraphNode = useCallback(
    async (node: GraphNode) => {
      setShowGlobalGraph(false);
      if (node.exists) await openNote(node.id);
      else await followWikilink(node.label);
    },
    [openNote, followWikilink]
  );

  const handleClickTagInNote = useCallback(
    (tag: string) => {
      setActiveTag(tag);
      if (settings.leftDock.modules.includes("tags")) {
        setShowLeftDock(true);
        updateDock("left", (d) => ({
          ...d,
          activeTab: "tags",
          collapsed: d.collapsed.filter((m) => m !== "tags"),
        }));
      } else if (settings.rightDock.modules.includes("tags")) {
        setShowRightDock(true);
        updateDock("right", (d) => ({
          ...d,
          activeTab: "tags",
          collapsed: d.collapsed.filter((m) => m !== "tags"),
        }));
      } else {
        addModuleToDock("tags", "left");
      }
    },
    [settings.leftDock.modules, settings.rightDock.modules, updateDock, addModuleToDock]
  );

  const handleSearchVault = useCallback(
    async (options: SearchOptions) => {
      if (!vaultPath) return [];
      return searchVaultAdvanced(vaultPath, options);
    },
    [vaultPath]
  );

  const handleReplaceInVault = useCallback(
    async (options: SearchOptions, replacement: string): Promise<ReplaceResult> => {
      if (!vaultPath) {
        return { files_updated: 0, replacements: 0, updated_paths: [] };
      }
      if (!(await flushAllPendingSaves())) {
        return { files_updated: 0, replacements: 0, updated_paths: [] };
      }
      const res = await replaceInVault(vaultPath, options, replacement);
      if (res.files_updated > 0) {
        if (activePathRef.current && res.updated_paths.includes(activePathRef.current)) {
          const curActive = activePathRef.current;
          const reloaded = await readNoteFile(vaultPath, curActive);
          setNoteContent(reloaded);
          if (activePathRef.current === curActive) {
            setHeadingsIfChanged(parseHeadingsLocal(reloaded));
          }
          getNoteMtime(vaultPath, curActive)
            .then((ms) => {
              if (activePathRef.current === curActive) activeNoteMtimeRef.current = ms;
            })
            .catch(() => {});
        }
        if (
          splitOpenRef.current &&
          splitPathRef.current &&
          res.updated_paths.includes(splitPathRef.current)
        ) {
          const reloaded = await readNoteFile(vaultPath, splitPathRef.current);
          setSplitContent(reloaded);
        }
        await refreshVault(vaultPath);
      }
      return res;
    },
    [vaultPath, refreshVault, flushAllPendingSaves]
  );

  const commands = useMemo<PaletteCommand[]>(
    () => [
      {
        id: "new-note",
        label: t("app.cmd.newNote"),
        shortcut: formatShortcut(settings.shortcuts.newNote),
        action: () => openNewNotePrompt(),
      },
      {
        id: "daily-note",
        label: t("app.cmd.dailyNote"),
        shortcut: formatShortcut(settings.shortcuts.openDailyNote),
        action: () => void openOrCreateDailyNote(),
      },
      {
        id: "weekly-note",
        label: t("app.cmd.weeklyNote"),
        action: () => void openOrCreateWeeklyNote(),
      },
      {
        id: "monthly-note",
        label: t("app.cmd.monthlyNote"),
        action: () => void openOrCreateMonthlyNote(),
      },
      {
        id: "insert-template",
        label: t("app.cmd.insertTemplate"),
        shortcut: formatShortcut(settings.shortcuts.insertTemplate),
        action: () => setModalKind("template-insert"),
      },
      {
        id: "new-from-template",
        label: t("app.cmd.newFromTemplate"),
        action: () => setModalKind("template-new"),
      },
      {
        id: "toggle-split-view",
        label: splitOpen
          ? t("app.cmd.splitClose")
          : t("app.cmd.splitOpen"),
        shortcut: formatShortcut(settings.shortcuts.toggleSplitView),
        action: () => toggleSplitView(),
      },
      {
        id: "switch-split-focus",
        label: t("app.cmd.switchSplitFocus"),
        shortcut: formatShortcut(settings.shortcuts.switchSplitFocus),
        action: () => {
          if (!splitOpenRef.current) return;
          setActivePane((p) => {
            const next = p === "primary" ? "secondary" : "primary";
            setTimeout(() => {
              if (next === "secondary") splitEditorRef.current?.focus();
              else editorRef.current?.focus();
            }, 20);
            return next;
          });
        },
      },
      {
        id: "new-folder",
        label: t("app.cmd.newFolder"),
        shortcut: formatShortcut(settings.shortcuts.newFolder),
        action: () => openNewFolderPrompt(),
      },
      {
        id: "rename-note",
        label: t("app.cmd.renameNote"),
        shortcut: formatShortcut(settings.shortcuts.renameNote),
        action: () => {
          if (activePath) openRenamePath(activePath);
        },
      },
      {
        id: "toggle-full-width",
        label: settings.editorFullWidth
          ? t("app.cmd.fullWidthOff")
          : t("app.cmd.fullWidthOn"),
        shortcut: formatShortcut(settings.shortcuts.toggleFullWidth),
        action: () =>
          setSettings((p) => ({ ...p, editorFullWidth: !p.editorFullWidth })),
      },
      {
        id: "toggle-preview",
        label:
          editorMode === "preview"
            ? t("app.cmd.previewOff")
            : t("app.cmd.previewOn"),
        shortcut: formatShortcut(settings.shortcuts.togglePreview),
        action: togglePreviewMode,
      },
      {
        id: "toggle-live-raw",
        label:
          editorMode === "raw"
            ? t("app.cmd.rawOff")
            : t("app.cmd.rawOn"),
        shortcut: formatShortcut(settings.shortcuts.toggleLiveRaw),
        action: toggleLiveRawMode,
      },
      {
        id: "open-switcher",
        label: t("app.cmd.switcher"),
        shortcut: formatShortcut(settings.shortcuts.switcher),
        action: () => setModalKind("switcher"),
      },
      {
        id: "global-search",
        label: t("app.cmd.globalSearch"),
        shortcut: formatShortcut(settings.shortcuts.search),
        action: () => setModalKind("search"),
      },
      {
        id: "open-graph",
        label: t("app.cmd.openGraph"),
        shortcut: formatShortcut(settings.shortcuts.graph),
        action: () => setShowGlobalGraph((v) => !v),
      },
      {
        id: "open-properties-table",
        label: t("app.cmd.openPropertiesTable"),
        shortcut: formatShortcut(settings.shortcuts.propertiesTable),
        action: () => setShowPropertiesTable(true),
      },
      {
        id: "open-tasks-aggregator",
        label: t("tasks.cmdOpen"),
        shortcut: formatShortcut(settings.shortcuts.openTasks),
        action: () => setShowTasksModal(true),
      },
      {
        id: "open-kanban",
        label: t("kanban.cmdOpen"),
        shortcut: formatShortcut(settings.shortcuts.openKanban),
        action: () => setShowKanban(true),
      },
      {
        id: "open-agenda",
        label: t("agenda.cmdOpen"),
        shortcut: formatShortcut(settings.shortcuts.openAgenda),
        action: () => setShowAgenda(true),
      },
      {
        id: "open-vault-health",
        label: t("health.cmdOpen"),
        shortcut: formatShortcut(settings.shortcuts.openVaultHealth),
        action: () => setShowVaultHealth(true),
      },
      {
        id: "import-notes",
        label: t("import.cmdOpen"),
        action: () => setShowImport(true),
      },
      {
        id: "semantic-search",
        label: t("semantic.cmdOpen"),
        action: () => {
          setQuickInitialSemantic(true);
          setModalKind("search");
        },
      },
      {
        id: "open-note-history",
        label: t("history.cmdOpen"),
        shortcut: formatShortcut(settings.shortcuts.openNoteHistory),
        action: () => {
          if (activePathRef.current) setShowNoteHistory(true);
        },
      },
      {
        id: "quick-capture",
        label: t("quickCapture.cmdOpen"),
        shortcut: formatShortcut(settings.shortcuts.quickCapture),
        action: () => void toggleQuickCaptureWindow(),
      },
      {
        id: "new-canvas",
        label: t("canvas.newCanvas"),
        shortcut: formatShortcut(settings.shortcuts.newCanvas),
        action: () => openNewCanvasPrompt(),
      },
      {
        id: "open-flashcards",
        label: t("flashcards.cmdOpen"),
        shortcut: formatShortcut(settings.shortcuts.openFlashcards),
        action: () => setShowFlashcards(true),
      },
      {
        id: "open-writing-stats",
        label: t("stats.cmdOpen"),
        shortcut: formatShortcut(settings.shortcuts.openWritingStats),
        action: () => setShowWritingStats(true),
      },
      {
        id: "extract-selection-link",
        label: t("extract.cmdLink"),
        shortcut: formatShortcut(settings.shortcuts.extractSelection),
        action: () => handleExtractSelection(undefined, false),
      },
      {
        id: "extract-selection-embed",
        label: t("extract.cmdEmbed"),
        action: () => handleExtractSelection(undefined, true),
      },
      {
        id: "copy-block-link",
        label: t("extract.cmdBlockLink"),
        action: () => handleCopyBlockLink(),
      },
      {
        id: "bookmark-current-heading",
        label: t("bookmarks.cmdAddHeading"),
        action: () => handleBookmarkActiveHeading(),
      },
      {
        id: "open-orphan-attachments",
        label: t("orphans.cmdOpen"),
        action: () => setShowOrphanAttachments(true),
      },
      {
        id: "toggle-focus-mode",
        label: settings.focusMode
          ? t("app.cmd.focusModeOff")
          : t("app.cmd.focusModeOn"),
        shortcut: formatShortcut(settings.shortcuts.focusMode),
        action: () =>
          setSettings((p) => ({ ...p, focusMode: !p.focusMode })),
      },
      {
        id: "export-html",
        label: t("app.cmd.exportHtml"),
        action: () => void exportHandlersRef.current.html(),
      },
      {
        id: "export-pdf",
        label: t("app.cmd.exportPdf"),
        action: () => void exportHandlersRef.current.pdf(),
      },
      {
        id: "export-markdown",
        label: t("app.cmd.exportMarkdown"),
        action: () => void exportHandlersRef.current.md(),
      },
      {
        id: "toggle-left",
        label: t("app.cmd.toggleLeft"),
        shortcut: formatShortcut(settings.shortcuts.toggleLeftDock),
        action: () => setShowLeftDock((v) => !v),
      },
      {
        id: "toggle-right",
        label: t("app.cmd.toggleRight"),
        shortcut: formatShortcut(settings.shortcuts.toggleRightDock),
        action: () => setShowRightDock((v) => !v),
      },
      {
        id: "toggle-zen",
        label: zenMode ? t("app.cmd.zenOff") : t("app.cmd.zenOn"),
        shortcut: formatShortcut(settings.shortcuts.zenMode),
        action: () => setZenMode((v) => !v),
      },
      {
        id: "toggle-code-wrap",
        label: settings.codeWordWrap
          ? t("app.cmd.codeWrapOff")
          : t("app.cmd.codeWrapOn"),
        action: () =>
          setSettings((p) => ({ ...p, codeWordWrap: !p.codeWordWrap })),
      },
      {
        id: "toggle-theme",
        label: isLightTheme(settings.theme)
          ? t("app.cmd.themeToDark")
          : t("app.cmd.themeToLight"),
        action: () =>
          setSettings((p) => ({
            ...p,
            theme: isLightTheme(p.theme) ? "dark" : "light",
          })),
      },
      ...FORMATTING_SHORTCUT_IDS.map((fid) => ({
        id: `fmt-${fid}`,
        label: t("app.cmd.format", { label: EDITOR_SHORTCUT_LABELS[fid].label }),
        shortcut: formatShortcut(settings.editorShortcuts[fid]),
        action: () => {
          if (editorMode === "preview") selectMode(lastEditMode);
          setTimeout(() => editorRef.current?.runFormatAction(fid), 30);
        },
      })),
      ...settings.customShortcuts.map((cs) => ({
        id: `custom-${cs.id}`,
        label: t("app.cmd.custom", { name: cs.name }),
        shortcut: formatShortcut(cs.shortcut),
        action: () => {
          if (editorMode === "preview") selectMode(lastEditMode);
          setTimeout(() => editorRef.current?.runCustomShortcut(cs), 30);
        },
      })),
      {
        id: "open-settings",
        label: t("app.cmd.openSettings"),
        shortcut: formatShortcut(settings.shortcuts.openSettings),
        action: () => openSettingsAt("appearance"),
      },
      {
        id: "open-shortcuts-help",
        label: t("app.cmd.shortcutsHelp"),
        shortcut: formatShortcut(settings.shortcuts.shortcutsHelp),
        action: () => openSettingsAt("shortcuts"),
      },
      {
        id: "open-cloud-settings",
        label: t("app.cmd.cloudSettings"),
        action: () => openSettingsAt("cloud"),
      },
      {
        id: "open-git-settings",
        label: t("app.cmd.gitSettings"),
        action: () => openSettingsAt("git"),
      },
      {
        id: "git-commit-push",
        label: t("app.cmd.gitCommit"),
        shortcut: formatShortcut(settings.shortcuts.gitCommit),
        action: () => setShowGitCommit(true),
      },
      {
        id: "git-pull",
        label: t("app.cmd.gitPull"),
        action: async () => {
          if (!vaultPath) return;
          setGitSyncing(true);
          try {
            const res = await gitPull(vaultPath);
            await handleAfterGitPull();
            const st = await getGitStatus(vaultPath);
            setGitStatus(st);
            showToast(t("git.msg.synced", { summary: res.summary }));
          } catch (err) {
            showToast(t("git.msg.error", { error: String(err) }));
          } finally {
            setGitSyncing(false);
          }
        },
      },
      {
        id: "fold-all",
        label: t("app.cmd.foldAll"),
        action: () => {
          if (editorMode === "preview") previewRef.current?.foldAll();
          else editorRef.current?.foldAll();
        },
      },
      {
        id: "unfold-all",
        label: t("app.cmd.unfoldAll"),
        action: () => {
          if (editorMode === "preview") previewRef.current?.unfoldAll();
          else editorRef.current?.unfoldAll();
        },
      },
      {
        id: "next-tab",
        label: t("app.cmd.nextTab"),
        shortcut: formatShortcut(settings.shortcuts.nextTab),
        action: () => {
          const next = getAdjacentTabPath(openTabs, activePath, 1);
          if (next && next !== activePath) void openNote(next);
        },
      },
      {
        id: "prev-tab",
        label: t("app.cmd.prevTab"),
        shortcut: formatShortcut(settings.shortcuts.prevTab),
        action: () => {
          const prev = getAdjacentTabPath(openTabs, activePath, -1);
          if (prev && prev !== activePath) void openNote(prev);
        },
      },
      {
        id: "toggle-pin-tab",
        label:
          activePath && pinnedTabs.includes(activePath)
            ? t("app.cmd.unpinTab")
            : t("app.cmd.pinTab"),
        shortcut: formatShortcut(settings.shortcuts.pinTab),
        action: () => {
          if (activePath) handleTogglePinTab(activePath);
        },
      },
      {
        id: "close-other-tabs",
        label: t("app.cmd.closeOthers"),
        action: () => {
          if (activePath) handleCloseOtherTabs(activePath);
        },
      },
      {
        id: "close-all-tabs",
        label: t("app.cmd.closeAll"),
        action: () => handleCloseAllTabs(),
      },
      {
        id: "open-vault",
        label: t("app.cmd.openVault"),
        action: () => handleChangeVault(),
      },
    ],
    [
      lang,
      settings.shortcuts,
      settings.editorShortcuts,
      settings.customShortcuts,
      settings.theme,
      settings.codeWordWrap,
      settings.editorFullWidth,
      settings.focusMode,
      editorMode,
      lastEditMode,
      zenMode,
      splitOpen,
      activePath,
      openTabs,
      pinnedTabs,
      openNote,
      openNewNotePrompt,
      openOrCreateDailyNote,
      openOrCreateWeeklyNote,
      openOrCreateMonthlyNote,
      toggleSplitView,
      openNewFolderPrompt,
      openRenamePath,
      selectMode,
      togglePreviewMode,
      toggleLiveRawMode,
      handleTogglePinTab,
      handleCloseOtherTabs,
      handleCloseAllTabs,
      handleChangeVault,
      openSettingsAt,
      vaultPath,
      handleAfterGitPull,
      showToast,
    ]
  );

  useEffect(() => {
    if (!tabContextMenu) return;
    const onDocDown = (e: MouseEvent) => {
      if (tabMenuRef.current && !tabMenuRef.current.contains(e.target as Node)) {
        setTabContextMenu(null);
      }
    };
    const onBlur = () => setTabContextMenu(null);
    document.addEventListener("mousedown", onDocDown);
    window.addEventListener("blur", onBlur);
    return () => {
      document.removeEventListener("mousedown", onDocDown);
      window.removeEventListener("blur", onBlur);
    };
  }, [tabContextMenu]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || showSettings) return;

      const hasBlockingModal = Boolean(
        promptDialog ||
          lightbox ||
          showGitCommit ||
          showNoteHistory ||
          showTasksModal ||
          showKanban ||
          showAgenda ||
          showVaultHealth ||
          showImport ||
          noteConflict ||
          showOrphanAttachments ||
          showPropertiesTable ||
          showGlobalGraph ||
          showFlashcards ||
          showWritingStats ||
          modalKind
      );

      if (e.key === "Escape") {
        if (lightbox) setLightbox(null);
        else if (wikilinkHover) setWikilinkHover(null);
        else if (tabContextMenu) setTabContextMenu(null);
        else if (showTabsDropdown) setShowTabsDropdown(false);
        else if (showTopbarMenu) setShowTopbarMenu(false);
        else if (showDailyCalendar) setShowDailyCalendar(false);
        else if (promptDialog) setPromptDialog(null);
        else if (showGitCommit) setShowGitCommit(false);
        else if (showNoteHistory) setShowNoteHistory(false);
        else if (showTasksModal) setShowTasksModal(false);
        else if (showKanban) setShowKanban(false);
        else if (showAgenda) setShowAgenda(false);
        else if (showVaultHealth) setShowVaultHealth(false);
        else if (showImport) setShowImport(false);
        else if (showOrphanAttachments) setShowOrphanAttachments(false);
        else if (showPropertiesTable) setShowPropertiesTable(false);
        else if (showFlashcards) setShowFlashcards(false);
        else if (showWritingStats) setShowWritingStats(false);
        else if (showGlobalGraph) setShowGlobalGraph(false);
        else if (modalKind) {
          setModalKind(null);
          setQuickInitialQuery("");
          setQuickInitialSemantic(false);
        } else if (zenMode) setZenMode(false);
        return;
      }

      if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && !hasBlockingModal) {
        let digit = 0;
        if (e.code && e.code.startsWith("Digit") && e.code.length === 6) {
          digit = Number(e.code.slice(5));
        } else if (e.key >= "1" && e.key <= "9") {
          digit = Number(e.key);
        }
        if (digit >= 1 && digit <= 9) {
          const targetTab = getTabPathByNumber(openTabs, digit);
          if (targetTab) {
            e.preventDefault();
            if (targetTab !== activePath) {
              void openNote(targetTab);
            }
            setFocusZone("editor");
            setTimeout(() => editorRef.current?.focus(), 20);
            return;
          }
        }
      }

      if (e.ctrlKey && !e.metaKey && !e.altKey && e.key === "Tab" && !hasBlockingModal) {
        const targetTab = getAdjacentTabPath(openTabs, activePath, e.shiftKey ? -1 : 1);
        if (targetTab) {
          e.preventDefault();
          if (targetTab !== activePath) void openNote(targetTab);
          return;
        }
      }

      const sc = settings.shortcuts;
      if (matchesShortcut(e, sc.openSettings)) {
        e.preventDefault();
        openSettingsAt("appearance");
      } else if (matchesShortcut(e, sc.shortcutsHelp)) {
        e.preventDefault();
        openSettingsAt("shortcuts");
      } else if (matchesShortcut(e, sc.gitCommit)) {
        e.preventDefault();
        setShowGitCommit((v) => !v);
      } else if (matchesShortcut(e, sc.switcher)) {
        e.preventDefault();
        setModalKind((k) => (k === "switcher" ? null : "switcher"));
      } else if (matchesShortcut(e, sc.commands)) {
        e.preventDefault();
        setModalKind((k) => (k === "commands" ? null : "commands"));
      } else if (matchesShortcut(e, sc.search)) {
        e.preventDefault();
        setModalKind("search");
      } else if (matchesShortcut(e, sc.openDailyNote)) {
        e.preventDefault();
        void openOrCreateDailyNote();
      } else if (matchesShortcut(e, sc.insertTemplate)) {
        e.preventDefault();
        setModalKind((k) => (k === "template-insert" ? null : "template-insert"));
      } else if (matchesShortcut(e, sc.toggleSplitView)) {
        e.preventDefault();
        toggleSplitView();
      } else if (matchesShortcut(e, sc.switchSplitFocus)) {
        e.preventDefault();
        if (splitOpenRef.current) {
          setActivePane((p) => {
            const next = p === "primary" ? "secondary" : "primary";
            setTimeout(() => {
              if (next === "secondary") splitEditorRef.current?.focus();
              else editorRef.current?.focus();
            }, 20);
            return next;
          });
        }
      } else if (matchesShortcut(e, sc.togglePreview)) {
        e.preventDefault();
        togglePreviewMode();
      } else if (matchesShortcut(e, sc.toggleLiveRaw)) {
        e.preventDefault();
        toggleLiveRawMode();
      } else if (matchesShortcut(e, sc.graph)) {
        e.preventDefault();
        setShowGlobalGraph((v) => !v);
      } else if (matchesShortcut(e, sc.toggleLeftDock)) {
        e.preventDefault();
        setShowLeftDock((v) => !v);
      } else if (matchesShortcut(e, sc.toggleRightDock)) {
        e.preventDefault();
        setShowRightDock((v) => !v);
      } else if (matchesShortcut(e, sc.cycleFocus)) {
        e.preventDefault();
        setFocusZone((z) => {
          if (z === "editor") {
            if (showLeftDock) return "sidebar";
            if (showRightDock) return "right";
            setShowLeftDock(true);
            return "sidebar";
          }
          if (z === "sidebar") {
            if (showRightDock) return "right";
            editorRef.current?.focus();
            return "editor";
          }
          editorRef.current?.focus();
          return "editor";
        });
      } else if (matchesShortcut(e, sc.newNote)) {
        e.preventDefault();
        openNewNotePrompt();
      } else if (matchesShortcut(e, sc.newFolder)) {
        e.preventDefault();
        openNewFolderPrompt();
      } else if (matchesShortcut(e, sc.renameNote)) {
        e.preventDefault();
        if (activePath) openRenamePath(activePath);
      } else if (matchesShortcut(e, sc.toggleFullWidth)) {
        e.preventDefault();
        setSettings((p) => ({ ...p, editorFullWidth: !p.editorFullWidth }));
      } else if (matchesShortcut(e, sc.closeTab)) {
        e.preventDefault();
        if (activePath) closeTab(activePath);
      } else if (matchesShortcut(e, sc.nextTab)) {
        e.preventDefault();
        const next = getAdjacentTabPath(openTabs, activePath, 1);
        if (next && next !== activePath) void openNote(next);
      } else if (matchesShortcut(e, sc.prevTab)) {
        e.preventDefault();
        const prev = getAdjacentTabPath(openTabs, activePath, -1);
        if (prev && prev !== activePath) void openNote(prev);
      } else if (matchesShortcut(e, sc.pinTab)) {
        e.preventDefault();
        if (activePath) handleTogglePinTab(activePath);
      } else if (matchesShortcut(e, sc.toggleBookmark)) {
        e.preventDefault();
        if (activePath) {
          handleToggleBookmark(activePath);
        }
      } else if (matchesShortcut(e, sc.historyBack)) {
        e.preventDefault();
        navigateHistory(-1);
      } else if (matchesShortcut(e, sc.historyForward)) {
        e.preventDefault();
        navigateHistory(1);
      } else if (matchesShortcut(e, sc.zenMode)) {
        e.preventDefault();
        setZenMode((v) => !v);
      } else if (matchesShortcut(e, sc.focusMode)) {
        e.preventDefault();
        setSettings((p) => ({ ...p, focusMode: !p.focusMode }));
      } else if (matchesShortcut(e, sc.propertiesTable)) {
        e.preventDefault();
        setShowPropertiesTable((v) => !v);
      } else if (matchesShortcut(e, sc.openTasks)) {
        e.preventDefault();
        setShowTasksModal((v) => !v);
      } else if (matchesShortcut(e, sc.openKanban)) {
        e.preventDefault();
        setShowKanban((v) => !v);
      } else if (matchesShortcut(e, sc.openAgenda)) {
        e.preventDefault();
        setShowAgenda((v) => !v);
      } else if (matchesShortcut(e, sc.openVaultHealth)) {
        e.preventDefault();
        setShowVaultHealth((v) => !v);
      } else if (matchesShortcut(e, sc.openNoteHistory)) {
        e.preventDefault();
        if (activePath) setShowNoteHistory((v) => !v);
      } else if (matchesShortcut(e, sc.quickCapture)) {
        e.preventDefault();
        void toggleQuickCaptureWindow();
      } else if (matchesShortcut(e, sc.newCanvas)) {
        e.preventDefault();
        openNewCanvasPrompt();
      } else if (matchesShortcut(e, sc.openFlashcards)) {
        e.preventDefault();
        setShowFlashcards((v) => !v);
      } else if (matchesShortcut(e, sc.openWritingStats)) {
        e.preventDefault();
        setShowWritingStats((v) => !v);
      } else if (matchesShortcut(e, sc.extractSelection)) {
        e.preventDefault();
        handleExtractSelection(undefined, false);
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    settings.shortcuts,
    showSettings,
    lightbox,
    wikilinkHover,
    activePath,
    openTabs,
    openNote,
    closeTab,
    handleTogglePinTab,
    modalKind,
    navigateHistory,
    openNewNotePrompt,
    openNewFolderPrompt,
    openOrCreateDailyNote,
    toggleSplitView,
    openRenamePath,
    promptDialog,
    showGitCommit,
    showNoteHistory,
    showTasksModal,
    showKanban,
    showAgenda,
    showVaultHealth,
    showImport,
    noteConflict,
    showOrphanAttachments,
    showPropertiesTable,
    showFlashcards,
    showWritingStats,
    showDailyCalendar,
    showTopbarMenu,
    showTabsDropdown,
    showGlobalGraph,
    showLeftDock,
    showRightDock,
    tabContextMenu,
    zenMode,
    togglePreviewMode,
    toggleLiveRawMode,
    openSettingsAt,
  ]);

  const menuHandlerRef = useRef<(actionId: string) => void>(() => {});
  menuHandlerRef.current = (actionId: string) => {
    switch (actionId) {
      case "open-settings":
        openSettingsAt("appearance");
        break;
      case "open-shortcuts":
        openSettingsAt("shortcuts");
        break;
      case "open-cloud-settings":
        openSettingsAt("cloud");
        break;
      case "git-commit-push":
        setShowGitCommit(true);
        break;
      case "new-note":
        openNewNotePrompt();
        break;
      case "open-daily-note":
        void openOrCreateDailyNote();
        break;
      case "insert-template":
        setModalKind("template-insert");
        break;
      case "new-from-template":
        setModalKind("template-new");
        break;
      case "toggle-split":
        toggleSplitView();
        break;
      case "new-folder":
        openNewFolderPrompt();
        break;
      case "new-canvas":
        openNewCanvasPrompt();
        break;
      case "open-flashcards":
        setShowFlashcards(true);
        break;
      case "open-kanban":
        setShowKanban(true);
        break;
      case "open-agenda":
        setShowAgenda(true);
        break;
      case "open-vault-health":
        setShowVaultHealth(true);
        break;
      case "import-notes":
        setShowImport(true);
        break;
      case "open-writing-stats":
        setShowWritingStats(true);
        break;
      case "rename-note":
        if (activePath) openRenamePath(activePath);
        break;
      case "open-vault":
        handleChangeVault();
        break;
      case "open-switcher":
        setModalKind("switcher");
        break;
      case "open-commands":
        setModalKind("commands");
        break;
      case "global-search":
        setModalKind("search");
        break;
      case "toggle-pin-tab":
        if (activePath) handleTogglePinTab(activePath);
        break;
      case "close-tab":
        if (activePath) closeTab(activePath);
        break;
      case "close-other-tabs":
        if (activePath) handleCloseOtherTabs(activePath);
        break;
      case "close-all-tabs":
        handleCloseAllTabs();
        break;
      case "mode-live":
        selectMode("live");
        break;
      case "mode-raw":
        selectMode("raw");
        break;
      case "mode-preview":
        selectMode("preview");
        break;
      case "fold-all":
        if (editorMode === "preview") previewRef.current?.foldAll();
        else editorRef.current?.foldAll();
        break;
      case "unfold-all":
        if (editorMode === "preview") previewRef.current?.unfoldAll();
        else editorRef.current?.unfoldAll();
        break;
      case "toggle-left":
        setShowLeftDock((v) => !v);
        break;
      case "toggle-right":
        setShowRightDock((v) => !v);
        break;
      case "open-graph":
        setShowGlobalGraph((v) => !v);
        break;
      case "open-properties-table":
        setShowPropertiesTable((v) => !v);
        break;
      case "toggle-zen":
        setZenMode((v) => !v);
        break;
      case "toggle-focus-mode":
        setSettings((p) => ({ ...p, focusMode: !p.focusMode }));
        break;
      case "export-html":
        void handleExportHtml();
        break;
      case "export-pdf":
        void handleExportPdf();
        break;
      case "export-markdown":
        void handleExportMarkdown();
        break;
      case "toggle-theme":
        setSettings((p) => ({
          ...p,
          theme: isLightTheme(p.theme) ? "dark" : "light",
        }));
        break;
    }
  };

  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | null = null;
    listen<string>("menu-action", (event) => {
      menuHandlerRef.current(event.payload);
    })
      .then((fn) => {
        if (disposed) {
          fn();
        } else {
          unlisten = fn;
        }
      })
      .catch(() => {});
    return () => {
      disposed = true;
      if (unlisten) unlisten();
    };
  }, []);

  const activeNoteMeta = useMemo(() => {
    if (!activePath) return null;
    const hit = resolveNoteFromLookup(noteLookup, activePath);
    if (hit && hit.path === activePath) return hit;
    return vaultIndex.notes.find((n) => n.path === activePath) || null;
  }, [noteLookup, vaultIndex.notes, activePath]);

  const activeBacklinks = useMemo(
    () => (activePath ? vaultIndex.backlinks[activePath] || [] : []),
    [vaultIndex.backlinks, activePath]
  );

  const existingNoteKeys = useMemo(
    () => buildNoteKeySet(vaultIndex.notes),
    [vaultIndex.notes]
  );

  const allTags = useMemo(() => Object.keys(vaultIndex.tags), [vaultIndex.tags]);

  const deferredNoteContent = useDeferredValue(noteContent);
  const wordCount = useMemo(
    () => countWordsFast(deferredNoteContent),
    [deferredNoteContent]
  );
  const readingMinutes = useMemo(
    () => estimateReadingTimeMinutes(wordCount),
    [wordCount]
  );

  const handleLoadTransclusion = useCallback(
    async (rawTarget: string): Promise<TransclusionLoadResult> => {
      const parsed = parseTransclusionTarget(rawTarget);
      const hit = resolveNoteByTarget(parsed.noteName, vaultIndex.notes);
      if (!hit || !vaultPath) {
        return {
          found: false,
          sectionFound: false,
          path: null,
          noteName: parsed.noteName,
          section: parsed.section,
          markdown: "",
        };
      }
      try {
        const raw =
          hit.path === activePathRef.current
            ? noteContentRef.current
            : hit.path === splitPathRef.current
              ? splitContentRef.current
              : await readNoteFile(vaultPath, hit.path);
        if (parsed.section) {
          const sectionMd = extractMarkdownSection(raw, parsed.section);
          return {
            found: true,
            sectionFound: sectionMd !== null,
            path: hit.path,
            noteName: hit.name,
            section: parsed.section,
            markdown: sectionMd || "",
          };
        }
        return {
          found: true,
          sectionFound: true,
          path: hit.path,
          noteName: hit.name,
          section: null,
          markdown: stripFrontmatter(raw),
        };
      } catch {
        return {
          found: false,
          sectionFound: false,
          path: hit.path,
          noteName: hit.name,
          section: parsed.section,
          markdown: "",
        };
      }
    },
    [vaultIndex.notes, vaultPath]
  );

  const handleExportHtml = useCallback(async () => {
    const currentPath = activePathRef.current;
    if (!currentPath) return;
    const baseName = currentPath.split("/").pop()?.replace(/\.md$/i, "") || "note";
    try {
      const { buildStandaloneHtml } = await import("./lib/exportNote");
      const html = await buildStandaloneHtml({
        title: baseName,
        markdown: noteContentRef.current,
        theme: settings.theme,
        notes: vaultIndex.notes,
        assets: vaultIndex.assets,
        notePath: currentPath,
        loadTransclusion: handleLoadTransclusion,
      });
      const saved = await saveExportFile(`${baseName}.html`, "html", "HTML", html);
      if (saved) {
        showToast(t("export.savedHtml", { name: `${baseName}.html` }));
      }
    } catch (err) {
      showToast(t("export.failed", { error: String(err) }));
    }
  }, [settings.theme, vaultIndex.notes, vaultIndex.assets, handleLoadTransclusion, showToast]);

  const handleExportPdf = useCallback(async () => {
    const currentPath = activePathRef.current;
    if (!currentPath) return;
    const baseName = currentPath.split("/").pop()?.replace(/\.md$/i, "") || "note";
    try {
      const { buildStandaloneHtml, printStandaloneHtmlToPdf } = await import("./lib/exportNote");
      const html = await buildStandaloneHtml({
        title: baseName,
        markdown: noteContentRef.current,
        theme: settings.theme,
        notes: vaultIndex.notes,
        assets: vaultIndex.assets,
        notePath: currentPath,
        loadTransclusion: handleLoadTransclusion,
      });
      await printStandaloneHtmlToPdf(html);
    } catch (err) {
      showToast(t("export.failed", { error: String(err) }));
    }
  }, [settings.theme, vaultIndex.notes, vaultIndex.assets, handleLoadTransclusion, showToast]);

  const handleExportMarkdown = useCallback(async () => {
    const currentPath = activePathRef.current;
    if (!currentPath) return;
    const baseName = currentPath.split("/").pop()?.replace(/\.md$/i, "") || "note";
    try {
      const { buildCleanMarkdown } = await import("./lib/exportNote");
      const clean = await buildCleanMarkdown(noteContentRef.current, handleLoadTransclusion);
      const saved = await saveExportFile(`${baseName}.clean.md`, "md", "Markdown", clean);
      if (saved) {
        showToast(t("export.savedMarkdown", { name: `${baseName}.clean.md` }));
      }
    } catch (err) {
      showToast(t("export.failed", { error: String(err) }));
    }
  }, [handleLoadTransclusion, showToast]);

  const exportHandlersRef = useRef({
    html: handleExportHtml,
    pdf: handleExportPdf,
    md: handleExportMarkdown,
  });
  exportHandlersRef.current = {
    html: handleExportHtml,
    pdf: handleExportPdf,
    md: handleExportMarkdown,
  };

  const handlePrimaryScrollRatio = useCallback((ratio: number) => {
    if (
      !splitOpenRef.current ||
      !splitSyncScrollRef.current ||
      splitPathRef.current !== activePathRef.current ||
      syncingScrollRef.current === "secondary"
    ) {
      return;
    }
    syncingScrollRef.current = "primary";
    splitPreviewRef.current?.setScrollRatio(ratio);
    splitEditorRef.current?.setScrollRatio(ratio);
    if (syncScrollUnlockTimerRef.current) window.clearTimeout(syncScrollUnlockTimerRef.current);
    syncScrollUnlockTimerRef.current = window.setTimeout(() => {
      syncingScrollRef.current = null;
    }, 120);
  }, []);

  const handleSecondaryScrollRatio = useCallback((ratio: number) => {
    if (
      !splitOpenRef.current ||
      !splitSyncScrollRef.current ||
      splitPathRef.current !== activePathRef.current ||
      syncingScrollRef.current === "primary"
    ) {
      return;
    }
    syncingScrollRef.current = "secondary";
    previewRef.current?.setScrollRatio(ratio);
    editorRef.current?.setScrollRatio(ratio);
    if (syncScrollUnlockTimerRef.current) window.clearTimeout(syncScrollUnlockTimerRef.current);
    syncScrollUnlockTimerRef.current = window.setTimeout(() => {
      syncingScrollRef.current = null;
    }, 120);
  }, []);

  const handleSplitFollowLink = useCallback(
    (target: string) => {
      const rawTarget = target.split("#")[0].trim();
      const hit = resolveNoteFromLookup(noteLookup, rawTarget);
      if (hit) void openInSplitPane(hit.path);
      else void followWikilink(target);
    },
    [noteLookup, openInSplitPane, followWikilink]
  );

  const handleReorderTab = useCallback(
    (sourcePath: string, targetPath: string) => {
      if (!sourcePath || !targetPath || sourcePath === targetPath) return;
      setOpenTabs((prev) => {
        const fromIdx = prev.indexOf(sourcePath);
        const toIdx = prev.indexOf(targetPath);
        if (fromIdx === -1 || toIdx === -1) return prev;
        const next = [...prev];
        const [moved] = next.splice(fromIdx, 1);
        next.splice(toIdx, 0, moved);
        return normalizeTabsWithPinned(next, pinnedTabsRef.current).openTabs;
      });
    },
    []
  );

  const handleRevealBreadcrumbFolder = useCallback((folderPath: string) => {
    const parts = folderPath.split("/").filter(Boolean);
    setExpandedDirs((prev) => {
      const next = new Set(prev);
      let acc = "";
      for (const part of parts) {
        acc = acc ? `${acc}/${part}` : part;
        next.add(acc);
      }
      return next;
    });
    if (settings.leftDock.modules.includes("files")) {
      setShowLeftDock(true);
      setSettings((prev) => ({
        ...prev,
        leftDock: { ...prev.leftDock, activeTab: "files" },
      }));
    } else if (settings.rightDock.modules.includes("files")) {
      setShowRightDock(true);
      setSettings((prev) => ({
        ...prev,
        rightDock: { ...prev.rightDock, activeTab: "files" },
      }));
    } else {
      setShowLeftDock(true);
    }
  }, [settings.leftDock.modules, settings.rightDock.modules]);

  useEffect(() => {
    if (!showTopbarMenu && !showTabsDropdown && !showDailyCalendar) return;
    const onMouseDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (showTopbarMenu && topbarMenuRef.current && !topbarMenuRef.current.contains(target)) {
        setShowTopbarMenu(false);
      }
      if (showTabsDropdown && tabsDropdownRef.current && !tabsDropdownRef.current.contains(target)) {
        setShowTabsDropdown(false);
      }
      if (showDailyCalendar && dailyCalRef.current && !dailyCalRef.current.contains(target)) {
        setShowDailyCalendar(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setShowTopbarMenu(false);
        setShowTabsDropdown(false);
        setShowDailyCalendar(false);
      }
    };
    window.addEventListener("mousedown", onMouseDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("mousedown", onMouseDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [showTopbarMenu, showTabsDropdown, showDailyCalendar]);

  const handleSelectNoteFromDock = useCallback(
    (p: string, line?: number) => {
      if (splitOpenRef.current && activePaneRef.current === "secondary") {
        void openInSplitPane(p);
      } else {
        void openNote(p, { line });
      }
    },
    [openNote, openInSplitPane]
  );

  const handleJumpToHeading = useCallback((line: number) => {
    if (editorModeRef.current === "preview") previewRef.current?.scrollToLine(line);
    else editorRef.current?.goToLine(line);
  }, []);

  const handleOpenGlobalGraph = useCallback(() => setShowGlobalGraph(true), []);

  const handleFocusEditor = useCallback(() => {
    setFocusZone("editor");
    editorRef.current?.focus();
  }, []);

  const handleUpdateLeftDock = useCallback(
    (fn: (prev: DockConfig) => DockConfig) => updateDock("left", fn),
    [updateDock]
  );

  const handleUpdateRightDock = useCallback(
    (fn: (prev: DockConfig) => DockConfig) => updateDock("right", fn),
    [updateDock]
  );

  const handleOpenImage = useCallback((src: string, alt: string) => {
    setLightboxZoom(1);
    setLightbox({ kind: "image", src, alt });
  }, []);

  const handleOpenMermaid = useCallback((svg: string, title: string) => {
    setLightboxZoom(1);
    setLightbox({ kind: "mermaid", svg, title });
  }, []);

  const handleToggleBookmark = useCallback((relPath: string) => {
    setBookmarks((prev) =>
      prev.includes(relPath) ? prev.filter((p) => p !== relPath) : [relPath, ...prev]
    );
    setBookmarkItems((prev) => toggleNoteBookmarkItem(prev, relPath));
  }, []);

  const openNewCanvasPrompt = useCallback(
    (folder?: string) => {
      if (!vaultPath) return;
      const prefix = folder ? `${folder}/` : "";
      setPromptInput(prefix ? `${prefix}` : "");
      setPromptDialog({
        title: t("canvas.newCanvas"),
        placeholder: t("canvas.newCanvasPlaceholder"),
        initialValue: prefix,
        confirmLabel: t("app.dialog.create"),
        onConfirm: async (val) => {
          const clean = val.trim().replace(/\.canvas$/i, "");
          if (!clean) return;
          try {
            const rel = await createNoteFile(vaultPath, `${clean}.canvas`);
            await refreshVault(vaultPath);
            await openNote(rel);
          } catch (err) {
            showToast(String(err));
          }
        },
      });
    },
    [vaultPath, refreshVault, openNote, showToast]
  );

  const handleExtractSelection = useCallback(
    (explicitText?: string, embed = false) => {
      const curPath = activePathRef.current;
      if (!vaultPath || !curPath || isCanvasPath(curPath)) return;
      const selected = (explicitText ?? editorRef.current?.getSelectedText() ?? "").trim();
      if (!selected) {
        showToast(t("extract.noSelection"));
        return;
      }
      const suggested = suggestExtractedNoteTitle(selected, t("extract.defaultTitle"));
      setPromptInput(suggested);
      setPromptDialog({
        title: embed ? t("extract.modalTitleEmbed") : t("extract.modalTitleLink"),
        placeholder: t("extract.titlePlaceholder"),
        initialValue: suggested,
        confirmLabel: t("extract.confirmBtn"),
        onConfirm: async (val) => {
          const title = val.trim();
          if (!title) return;
          try {
            const targetRel = buildExtractedNotePath(curPath, title);
            const content = buildExtractedNoteContent(title, selected);
            const createdRel = await createNoteFile(vaultPath, targetRel, content);
            const createdName =
              createdRel.split("/").pop()?.replace(/\.md$/i, "") || title;
            const replacement = buildReplacementLink(createdName, embed);
            editorRef.current?.replaceSelection(replacement);
            await refreshVault(vaultPath);
            showToast(t("extract.successToast", { name: createdName }));
          } catch (err) {
            showToast(String(err));
          }
        },
      });
    },
    [vaultPath, refreshVault, showToast]
  );

  const handleCopyBlockLink = useCallback(() => {
    const curPath = activePathRef.current;
    if (!curPath || isCanvasPath(curPath)) return;
    editorRef.current?.flushContent();
    const cursorInfo = editorRef.current?.getCursorLine();
    if (!cursorInfo) return;
    const { nextLine, blockId, added } = ensureBlockIdOnLine(cursorInfo.text);
    if (added) {
      const lines = noteContentRef.current.split(/\r?\n/);
      if (cursorInfo.line >= 1 && cursorInfo.line <= lines.length) {
        lines[cursorInfo.line - 1] = nextLine;
        handleContentChange(lines.join("\n"), curPath);
      }
    }
    const noteName = curPath.split("/").pop()?.replace(/\.md$/i, "") || curPath;
    const wikilink = `[[${noteName}#^${blockId}]]`;
    if (navigator.clipboard) {
      void navigator.clipboard.writeText(wikilink);
    }
    showToast(t("extract.blockLinkCopied", { link: wikilink }));
  }, [handleContentChange, showToast]);

  const handleOpenNoteFromCanvas = useCallback(
    (rel: string) => {
      void openNote(rel);
    },
    [openNote]
  );

  const handleExtractFromEditor = useCallback(
    (txt: string) => {
      handleExtractSelection(txt, false);
    },
    [handleExtractSelection]
  );

  const handleCloseGlobalGraph = useCallback(() => setShowGlobalGraph(false), []);

  const handleToggleBookmarkGroup = useCallback((groupId: string) => {
    setBookmarkGroups((prev) =>
      prev.map((g) => (g.id === groupId ? { ...g, collapsed: !g.collapsed } : g))
    );
  }, []);

  const handleAddBookmarkGroup = useCallback((name: string) => {
    setBookmarkGroups((prev) => [
      ...prev,
      { id: createBookmarkId(), name, collapsed: false },
    ]);
  }, []);

  const handleDeleteBookmarkGroup = useCallback((groupId: string) => {
    setBookmarkGroups((prev) => {
      if (prev.length <= 1) return prev;
      const next = prev.filter((g) => g.id !== groupId);
      const fallbackId = next[0].id;
      setBookmarkItems((items) =>
        items.map((i) => (i.groupId === groupId ? { ...i, groupId: fallbackId } : i))
      );
      return next;
    });
  }, []);

  const handleRemoveBookmarkItem = useCallback((id: string) => {
    setBookmarkItems((prev) => {
      const target = prev.find((i) => i.id === id);
      if (target?.kind === "note" && target.path) {
        setBookmarks((b) => b.filter((p) => p !== target.path));
      }
      return prev.filter((i) => i.id !== id);
    });
  }, []);

  const handleBookmarkActiveHeading = useCallback(() => {
    const curPath = activePathRef.current;
    if (!curPath || isCanvasPath(curPath)) return;
    const cursorLine = editorRef.current?.getCursorLine()?.line ?? 1;
    let nearest = headings[0] || null;
    for (const h of headings) {
      if (h.line <= cursorLine) nearest = h;
      else break;
    }
    if (!nearest) {
      showToast(t("bookmarks.noHeadingFound"));
      return;
    }
    setBookmarkItems((prev) =>
      addHeadingBookmarkItem(prev, curPath, nearest.text, nearest.line, bookmarkGroups[0]?.id)
    );
    showToast(t("bookmarks.headingAdded", { heading: nearest.text }));
  }, [headings, bookmarkGroups, showToast]);

  const handleBookmarkSearch = useCallback(
    (query: string) => {
      setBookmarkItems((prev) =>
        addSearchBookmarkItem(prev, query, bookmarkGroups[0]?.id)
      );
      showToast(t("bookmarks.searchSaved"));
    },
    [bookmarkGroups, showToast]
  );

  const handleSaveSnippet = useCallback(
    (snippetText: string) => {
      const targetGroup =
        bookmarkGroups.find((g) => g.id === "snippets")?.id || bookmarkGroups[0]?.id;
      setBookmarkItems((prev) =>
        addSnippetBookmarkItem(prev, snippetText, activePathRef.current || undefined, targetGroup)
      );
      showToast(t("bookmarks.snippetSaved"));
    },
    [bookmarkGroups, showToast]
  );

  const handleInsertSnippet = useCallback((snippetText: string) => {
    if (editorRef.current) {
      editorRef.current.insertText(snippetText);
    } else if (navigator.clipboard) {
      void navigator.clipboard.writeText(snippetText);
    }
  }, []);

  const handleRunSavedSearch = useCallback((query: string) => {
    setQuickInitialQuery(query);
    setModalKind("search");
  }, []);

  const isBacklinksVisible =
    !zenMode &&
    ((showLeftDock &&
      settings.leftDock.modules.includes("backlinks") &&
      ((settings.leftDock.mode === "stacked" && !settings.leftDock.collapsed.includes("backlinks")) ||
        settings.leftDock.activeTab === "backlinks")) ||
      (showRightDock &&
        settings.rightDock.modules.includes("backlinks") &&
        ((settings.rightDock.mode === "stacked" &&
          !settings.rightDock.collapsed.includes("backlinks")) ||
          settings.rightDock.activeTab === "backlinks")));

  useEffect(() => {
    if (!vaultPath || !activePath || !isBacklinksVisible || isCanvasPath(activePath)) {
      if (!vaultPath || !activePath || isCanvasPath(activePath)) {
        setUnlinkedMentions([]);
        setRelatedNotes([]);
      }
      return;
    }
    let active = true;
    Promise.all([
      findUnlinkedMentions(vaultPath, activePath).catch(() => []),
      findRelatedNotes(vaultPath, activePath, 8).catch(() => []),
    ]).then(([mentions, related]) => {
      if (!active) return;
      setUnlinkedMentions(mentions);
      setRelatedNotes(related);
    });
    return () => {
      active = false;
    };
  }, [vaultPath, activePath, vaultIndex, isBacklinksVisible]);

  const handleInsertRelatedLink = useCallback(
    (noteName: string) => {
      const link = `[[${noteName}]]`;
      if (editorRef.current && editorModeRef.current !== "preview") {
        editorRef.current.insertText(link);
        editorRef.current.focus();
      } else if (navigator.clipboard) {
        void navigator.clipboard.writeText(link);
        showToast(t("dock.copiedToClipboard", { text: link }));
      }
    },
    [showToast]
  );

  const handleLinkUnlinkedMention = useCallback(
    async (mention: UnlinkedMention) => {
      if (!vaultPath || !activePath) return;
      const targetName =
        activePath.split("/").pop()?.replace(/\.md$/i, "") || activePath;
      try {
        await linkUnlinkedMention(
          vaultPath,
          mention.source_path,
          mention.line,
          mention.matched_text,
          targetName
        );
        await refreshVault(vaultPath);
        if (splitOpenRef.current && splitPathRef.current === mention.source_path) {
          const reloaded = await readNoteFile(vaultPath, mention.source_path);
          setSplitContent(reloaded);
        }
        showToast(t("dock.mentionLinked", { name: mention.source_name }));
      } catch (err) {
        showToast(String(err));
      }
    },
    [vaultPath, activePath, refreshVault, showToast]
  );

  const handleMoveEntry = useCallback(
    async (oldRel: string, targetFolder: string) => {
      if (!vaultPath) return;
      const base = oldRel.split("/").pop() || oldRel;
      const targetRel = targetFolder ? `${targetFolder}/${base}` : base;
      if (targetRel === oldRel) return;
      try {
        if (!(await flushAllPendingSaves())) return;
        const updatedRel = await renameVaultEntry(vaultPath, oldRel, targetRel);
        const findNodeIsDir = (nodes: FileNode[], p: string): boolean | null => {
          for (const n of nodes) {
            if (n.path === p) return n.is_dir;
            if (n.children.length > 0) {
              const found = findNodeIsDir(n.children, p);
              if (found !== null) return found;
            }
          }
          return null;
        };
        const isDir =
          findNodeIsDir(tree, oldRel) ??
          (!oldRel.endsWith(".md") && !oldRel.endsWith(".canvas"));
        await applyRenamedEntry(oldRel, updatedRel, isDir);
        if (targetFolder) setExpandedDirs((prev) => new Set(prev).add(targetFolder));
        showToast(t("dock.movedTo", { name: base, folder: targetFolder || "/" }));
      } catch (err) {
        showToast(String(err));
      }
    },
    [vaultPath, tree, flushAllPendingSaves, applyRenamedEntry, showToast]
  );

  useEffect(() => {
    if (!vaultPath) return;
    let active = true;
    const baseSet = new Set<string>([
      vaultPath,
      ...Object.keys(persistedWorkspacesRef.current),
    ]);
    setKnownVaults(Array.from(baseSet));
    listCloudProviders(vaultPath)
      .then((providers) => {
        if (!active) return;
        for (const p of providers) {
          for (const v of p.existing_vaults) {
            baseSet.add(v);
          }
        }
        setKnownVaults(Array.from(baseSet));
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [vaultPath]);

  const handleDuplicateNote = useCallback(
    async (relPath: string) => {
      if (!vaultPath) return;
      try {
        if (!(await flushPendingSave())) return;
        const content = await readNoteFile(vaultPath, relPath);
        const dir = relPath.includes("/") ? relPath.slice(0, relPath.lastIndexOf("/")) : "";
        const base = (relPath.split("/").pop() || relPath).replace(/\.md$/i, "");
        const existingSet = new Set(vaultIndex.notes.map((n) => n.path.toLowerCase()));
        let candidateBase = `${base} copy`;
        let counter = 2;
        const makeRel = (name: string) => (dir ? `${dir}/${name}.md` : `${name}.md`);
        while (existingSet.has(makeRel(candidateBase).toLowerCase())) {
          candidateBase = `${base} copy ${counter++}`;
        }
        const created = await createNoteFile(vaultPath, makeRel(candidateBase), content);
        await refreshVault(vaultPath);
        await openNote(created);
        showToast(t("dock.noteDuplicated", { name: candidateBase }));
      } catch (err) {
        console.error("Failed to duplicate note:", err);
        showToast(String(err));
      }
    },
    [vaultPath, flushPendingSave, vaultIndex.notes, refreshVault, openNote, showToast]
  );

  const handleRevealEntry = useCallback(
    (relPath: string) => {
      if (!vaultPath) return;
      const fullPath = relPath ? `${vaultPath}/${relPath}` : vaultPath;
      void revealInFileManager(fullPath);
    },
    [vaultPath]
  );

  const handleCopyText = useCallback(
    (text: string) => {
      navigator.clipboard
        ?.writeText(text)
        .then(() => showToast(t("dock.copiedToClipboard", { text })))
        .catch(() => {});
    },
    [showToast]
  );

  const vaultFilePaths = useMemo(
    () =>
      showVaultHealth ? [...collectFilePaths(tree), ...Object.values(vaultIndex.assets)] : [],
    [showVaultHealth, tree, vaultIndex.assets]
  );

  const sharedDockProps = useMemo(
    () => ({
      vaultPath,
      knownVaults,
      tree,
      expandedDirs,
      tags: vaultIndex.tags,
      activePath,
      activeTag,
      backlinks: activeBacklinks,
      unlinkedMentions,
      relatedNotes,
      outgoingLinks: activeNoteMeta?.outgoing_links || [],
      existingNoteKeys,
      bookmarks,
      bookmarkGroups,
      bookmarkItems,
      headings,
      graphNodes: vaultIndex.graph_nodes,
      graphEdges: vaultIndex.graph_edges,
      onToggleDir: toggleDir,
      onMoveModuleToSide: moveModuleToSide,
      onAddModuleToDock: addModuleToDock,
      onSelectNote: handleSelectNoteFromDock,
      onSelectTag: setActiveTag,
      onRenameTag: handleRenameTag,
      onCreateNote: openNewNotePrompt,
      onCreateFolder: openNewFolderPrompt,
      onRenameEntry: openRenamePrompt,
      onMoveEntry: handleMoveEntry,
      onDeleteEntry: openDeleteConfirm,
      onToggleBookmark: handleToggleBookmark,
      onToggleBookmarkGroup: handleToggleBookmarkGroup,
      onAddBookmarkGroup: handleAddBookmarkGroup,
      onDeleteBookmarkGroup: handleDeleteBookmarkGroup,
      onRemoveBookmarkItem: handleRemoveBookmarkItem,
      onBookmarkActiveHeading: handleBookmarkActiveHeading,
      onBookmarkSearch: handleBookmarkSearch,
      onRunSavedSearch: handleRunSavedSearch,
      onSearchVault: handleSearchVault,
      indexRevision: vaultIndex.revision,
      onInsertSnippet: handleInsertSnippet,
      onCreateCanvas: openNewCanvasPrompt,
      onOpenInSplit: (p: string) => void openInSplitPane(p),
      onDuplicateNote: (p: string) => void handleDuplicateNote(p),
      onRevealEntry: handleRevealEntry,
      onCopyText: handleCopyText,
      onChangeVault: handleChangeVault,
      onSwitchVaultPath: (p: string) => void switchToVaultPath(p),
      onOpenCloudSettings: () => openSettingsAt("cloud"),
      onFollowLink: followWikilink,
      onLinkUnlinkedMention: handleLinkUnlinkedMention,
      onInsertRelatedLink: handleInsertRelatedLink,
      onJumpToHeading: handleJumpToHeading,
      onSelectGraphNode: handleSelectGraphNode,
      onOpenGlobalGraph: handleOpenGlobalGraph,
      onFocusEditor: handleFocusEditor,
      shortcuts: settings.shortcuts,
    }),
    [
      settings.shortcuts,
      vaultPath,
      knownVaults,
      tree,
      expandedDirs,
      vaultIndex.revision,
      handleSearchVault,
      vaultIndex.tags,
      vaultIndex.graph_nodes,
      vaultIndex.graph_edges,
      activePath,
      activeTag,
      activeBacklinks,
      unlinkedMentions,
      relatedNotes,
      activeNoteMeta?.outgoing_links,
      existingNoteKeys,
      bookmarks,
      bookmarkGroups,
      bookmarkItems,
      headings,
      toggleDir,
      moveModuleToSide,
      addModuleToDock,
      handleSelectNoteFromDock,
      openNewNotePrompt,
      openNewFolderPrompt,
      openRenamePrompt,
      handleMoveEntry,
      openDeleteConfirm,
      handleToggleBookmark,
      openInSplitPane,
      handleDuplicateNote,
      handleRevealEntry,
      handleCopyText,
      handleChangeVault,
      switchToVaultPath,
      openSettingsAt,
      followWikilink,
      handleLinkUnlinkedMention,
      handleInsertRelatedLink,
      handleJumpToHeading,
      handleSelectGraphNode,
      handleOpenGlobalGraph,
      handleFocusEditor,
      handleRenameTag,
    ]
  );

  const pinnedSet = useMemo(() => new Set(pinnedTabs), [pinnedTabs]);
  const hasClosableTabs = useMemo(
    () => openTabs.some((t) => !pinnedSet.has(t)),
    [openTabs, pinnedSet]
  );

  const openTabContextMenu = (e: React.MouseEvent, tabPath: string) => {
    e.preventDefault();
    e.stopPropagation();
    const menuW = 224;
    const menuH = 190;
    const x = Math.min(e.clientX, Math.max(8, window.innerWidth - menuW - 8));
    const y = Math.min(e.clientY, Math.max(8, window.innerHeight - menuH - 8));
    setTabContextMenu({ tabPath, x, y });
  };

  return (
    <div className={`app-shell ${zenMode ? "zen-mode" : ""}`}>
      {!zenMode && (
        <header className="topbar" data-tauri-drag-region>
          <div className="topbar-left" data-tauri-drag-region>
            <button
              className={`icon-btn ${showLeftDock ? "active" : ""}`}
              onClick={() => setShowLeftDock((v) => !v)}
              title={t("app.topbar.leftPanel", { shortcut: formatShortcut(settings.shortcuts.toggleLeftDock) })}
            >
              <PanelLeft size={15} />
            </button>
            <button
              className="icon-btn"
              disabled={historyIdx <= 0}
              onClick={() => navigateHistory(-1)}
              title={t("app.topbar.back", { shortcut: formatShortcut(settings.shortcuts.historyBack) })}
            >
              <ChevronLeft size={15} />
            </button>
            <button
              className="icon-btn"
              disabled={historyIdx >= historyStack.length - 1}
              onClick={() => navigateHistory(1)}
              title={t("app.topbar.forward", { shortcut: formatShortcut(settings.shortcuts.historyForward) })}
            >
              <ChevronRight size={15} />
            </button>
          </div>

          <div className="tabs-bar" role="tablist" aria-label={t("app.tabs.openTabs")} data-tauri-drag-region>
            {openTabs.map((tabPath, tabIdx) => {
              const title = tabPath.split("/").pop()?.replace(/\.md$/i, "") || tabPath;
              const isActive = tabPath === activePath;
              const isPinned = pinnedSet.has(tabPath);
              const isDragOver = dragOverTabPath === tabPath && draggingTabPath !== tabPath;
              const tabShortcut = getTabNumberShortcut(tabIdx, openTabs.length);
              return (
                <div
                  key={tabPath}
                  role="tab"
                  aria-selected={isActive}
                  tabIndex={isActive ? 0 : -1}
                  draggable
                  onDragStart={(e) => {
                    setDraggingTabPath(tabPath);
                    e.dataTransfer.effectAllowed = "move";
                    e.dataTransfer.setData("text/plain", tabPath);
                  }}
                  onDragOver={(e) => {
                    if (!draggingTabPath || draggingTabPath === tabPath) return;
                    e.preventDefault();
                    e.dataTransfer.dropEffect = "move";
                    if (dragOverTabPath !== tabPath) setDragOverTabPath(tabPath);
                  }}
                  onDragLeave={() => {
                    if (dragOverTabPath === tabPath) setDragOverTabPath(null);
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    const src = draggingTabPath || e.dataTransfer.getData("text/plain");
                    if (src && src !== tabPath) handleReorderTab(src, tabPath);
                    setDraggingTabPath(null);
                    setDragOverTabPath(null);
                  }}
                  onDragEnd={() => {
                    setDraggingTabPath(null);
                    setDragOverTabPath(null);
                  }}
                  className={`tab-pill ${isActive ? "active" : ""} ${isPinned ? "pinned" : ""} ${isDragOver ? "drag-over" : ""}`}
                  onClick={() => openNote(tabPath)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      void openNote(tabPath);
                    }
                  }}
                  onAuxClick={(e) => {
                    if (e.button === 1 && !isPinned) {
                      e.preventDefault();
                      closeTab(tabPath);
                    }
                  }}
                  onContextMenu={(e) => openTabContextMenu(e, tabPath)}
                  title={t("app.tab.title", {
                    title,
                    pinned: isPinned ? t("app.tab.pinnedSuffix") : "",
                  })}
                  data-shortcut={tabShortcut || undefined}
                >
                  {isPinned && (
                    <button
                      className="tab-pin-indicator"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleTogglePinTab(tabPath);
                      }}
                      title={t("app.tab.unpin")}
                      data-shortcut={formatShortcut(settings.shortcuts.pinTab) || undefined}
                    >
                      <Pin size={11} />
                    </button>
                  )}
                  <span className="truncate">{title}</span>
                  {!isPinned && (
                    <span className="tab-actions">
                      <button
                        className="tab-pin-btn"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleTogglePinTab(tabPath);
                        }}
                        title={t("app.tab.pin")}
                        data-shortcut={formatShortcut(settings.shortcuts.pinTab) || undefined}
                      >
                        <Pin size={10} />
                      </button>
                      <button
                        className="tab-close"
                        onClick={(e) => {
                          e.stopPropagation();
                          closeTab(tabPath);
                        }}
                        title={t("app.tab.close", { shortcut: formatShortcut(settings.shortcuts.closeTab) })}
                      >
                        <X size={11} />
                      </button>
                    </span>
                  )}
                </div>
              );
            })}
            <div className="tabs-drag-spacer" data-tauri-drag-region />
          </div>

          {openTabs.length > 1 && (
            <div className="topbar-popover-anchor" ref={tabsDropdownRef}>
              <button
                type="button"
                className={`icon-btn tabs-list-btn ${showTabsDropdown ? "active" : ""}`}
                onClick={() => setShowTabsDropdown((v) => !v)}
                aria-expanded={showTabsDropdown}
                aria-haspopup="menu"
                title={t("app.tabs.listAll", { count: openTabs.length })}
              >
                <ChevronDown size={13} />
              </button>
              {showTabsDropdown && (
                <div className="topbar-popover-menu tabs-dropdown-menu" role="menu">
                  <div className="topbar-popover-header">
                    {t("app.tabs.openTabs")} ({openTabs.length})
                  </div>
                  {openTabs.map((tabPath, tabIdx) => {
                    const tabTitle = tabPath.split("/").pop()?.replace(/\.md$/i, "") || tabPath;
                    const isAct = tabPath === activePath;
                    const isPin = pinnedSet.has(tabPath);
                    const tabShortcut = getTabNumberShortcut(tabIdx, openTabs.length);
                    return (
                      <button
                        key={tabPath}
                        type="button"
                        role="menuitem"
                        className={`topbar-popover-item ${isAct ? "active" : ""}`}
                        onClick={() => {
                          void openNote(tabPath);
                          setShowTabsDropdown(false);
                        }}
                      >
                        <span className="truncate">{tabTitle}</span>
                        {isPin && <Pin size={11} className="muted-icon" />}
                        {tabShortcut && <kbd>{tabShortcut}</kbd>}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {openTabs.length > 0 && (
            <button
              className="icon-btn tabs-close-all-btn"
              disabled={!hasClosableTabs}
              onClick={handleCloseAllTabs}
              title={
                hasClosableTabs
                  ? pinnedTabs.length > 0
                    ? t("app.tab.closeAllUnpinned")
                    : t("app.tab.closeAll")
                  : t("app.tab.onlyPinned")
              }
            >
              <XCircle size={14} />
            </button>
          )}

          <div className="topbar-right" data-tauri-drag-region>
            <div className="mode-segmented" role="group" aria-label={t("app.mode.group")}>
              <button
                className={editorMode === "live" ? "active" : ""}
                onClick={() => selectMode("live")}
                title={t("app.mode.live", { shortcut: formatShortcut(settings.shortcuts.toggleLiveRaw) })}
              >
                <Eye size={12} />
                <span>Live</span>
              </button>
              <button
                className={editorMode === "raw" ? "active" : ""}
                onClick={() => selectMode("raw")}
                title={t("app.mode.raw", { shortcut: formatShortcut(settings.shortcuts.toggleLiveRaw) })}
              >
                <Code2 size={12} />
                <span>Raw</span>
              </button>
              <button
                className={editorMode === "preview" ? "active" : ""}
                onClick={() => selectMode("preview")}
                title={t("app.mode.preview", { shortcut: formatShortcut(settings.shortcuts.togglePreview) })}
              >
                <BookOpen size={12} />
                <span>Preview</span>
              </button>
            </div>
            <button
              className={`icon-btn ${splitOpen ? "active" : ""}`}
              onClick={toggleSplitView}
              title={t("app.topbar.split", { shortcut: formatShortcut(settings.shortcuts.toggleSplitView) })}
            >
              <Columns2 size={15} />
            </button>
            <div className="topbar-popover-anchor" ref={dailyCalRef}>
              <button
                className={`icon-btn ${showDailyCalendar ? "active" : ""}`}
                onClick={() => setShowDailyCalendar((v) => !v)}
                aria-expanded={showDailyCalendar}
                title={t("app.topbar.daily", { shortcut: formatShortcut(settings.shortcuts.openDailyNote) })}
              >
                <CalendarDays size={15} />
              </button>
              {showDailyCalendar && (
                <DailyCalendarPopover
                  dailyFolder={settings.dailyNotesFolder}
                  notes={vaultIndex.notes}
                  onOpenDate={(d) => void openOrCreateDailyNote(d)}
                  onClose={() => setShowDailyCalendar(false)}
                />
              )}
            </div>
            <button
              className="icon-btn"
              onClick={() => setModalKind("search")}
              title={t("app.topbar.search", { shortcut: formatShortcut(settings.shortcuts.search) })}
            >
              <Search size={15} />
            </button>
            <button
              className="icon-btn"
              onClick={() => setShowGlobalGraph(true)}
              title={t("app.topbar.graph", { shortcut: formatShortcut(settings.shortcuts.graph) })}
            >
              <Network size={15} />
            </button>
            {gitStatus?.git_available && (() => {
              const pendingCount = gitStatus.is_repo
                ? gitStatus.changed_files.length + gitStatus.ahead
                : 0;
              return (
                <button
                  type="button"
                  className={`topbar-sync-btn ${
                    gitSyncing ? "syncing" : pendingCount > 0 ? "dirty" : ""
                  }`}
                  onClick={() =>
                    gitStatus.is_repo ? setShowGitCommit(true) : openSettingsAt("git")
                  }
                  title={
                    !gitStatus.is_repo
                      ? t("app.topbar.syncSetup")
                      : pendingCount > 0
                        ? t("app.topbar.syncPending", {
                            branch: gitStatus.branch,
                            count: pendingCount,
                          })
                        : t("app.topbar.sync", { branch: gitStatus.branch })
                  }
                  data-shortcut={
                    gitStatus.is_repo
                      ? formatShortcut(settings.shortcuts.gitCommit) || undefined
                      : formatShortcut(settings.shortcuts.openSettings) || undefined
                  }
                >
                  <RefreshCw size={13} className={gitSyncing ? "spin-icon" : ""} />
                  <span>Sync</span>
                  {pendingCount > 0 && (
                    <span className="topbar-sync-badge">{pendingCount}</span>
                  )}
                </button>
              );
            })()}
            <div className="topbar-popover-anchor" ref={topbarMenuRef}>
              <button
                type="button"
                className={`icon-btn ${
                  showTopbarMenu || showPropertiesTable || settings.focusMode ? "active" : ""
                }`}
                onClick={() => setShowTopbarMenu((v) => !v)}
                aria-expanded={showTopbarMenu}
                aria-haspopup="menu"
                title={t("app.topbar.more")}
                data-shortcut={formatShortcut(settings.shortcuts.commands) || undefined}
              >
                <MoreHorizontal size={15} />
              </button>
              {showTopbarMenu && (
                <div className="topbar-popover-menu" role="menu">
                  <button
                    type="button"
                    role="menuitem"
                    className={`topbar-popover-item ${showPropertiesTable ? "active" : ""}`}
                    onClick={() => {
                      setShowPropertiesTable(true);
                      setShowTopbarMenu(false);
                    }}
                  >
                    <Table2 size={14} />
                    <span>{t("dataview.modalTitle")}</span>
                    <kbd>{formatShortcut(settings.shortcuts.propertiesTable)}</kbd>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className={`topbar-popover-item ${showTasksModal ? "active" : ""}`}
                    onClick={() => {
                      setShowTasksModal(true);
                      setShowTopbarMenu(false);
                    }}
                  >
                    <CheckSquare size={14} />
                    <span>{t("tasks.modalTitle")}</span>
                    <kbd>{formatShortcut(settings.shortcuts.openTasks)}</kbd>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className={`topbar-popover-item ${showKanban ? "active" : ""}`}
                    onClick={() => {
                      setShowKanban(true);
                      setShowTopbarMenu(false);
                    }}
                  >
                    <KanbanSquare size={14} />
                    <span>{t("kanban.title")}</span>
                    <kbd>{formatShortcut(settings.shortcuts.openKanban)}</kbd>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className={`topbar-popover-item ${showAgenda ? "active" : ""}`}
                    onClick={() => {
                      setShowAgenda(true);
                      setShowTopbarMenu(false);
                    }}
                  >
                    <CalendarDays size={14} />
                    <span>{t("agenda.title")}</span>
                    <kbd>{formatShortcut(settings.shortcuts.openAgenda)}</kbd>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className={`topbar-popover-item ${showVaultHealth ? "active" : ""}`}
                    onClick={() => {
                      setShowVaultHealth(true);
                      setShowTopbarMenu(false);
                    }}
                  >
                    <HeartPulse size={14} />
                    <span>{t("health.title")}</span>
                    <kbd>{formatShortcut(settings.shortcuts.openVaultHealth)}</kbd>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className={`topbar-popover-item ${showImport ? "active" : ""}`}
                    onClick={() => {
                      setShowImport(true);
                      setShowTopbarMenu(false);
                    }}
                  >
                    <FolderInput size={14} />
                    <span>{t("import.title")}</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className={`topbar-popover-item ${showOrphanAttachments ? "active" : ""}`}
                    onClick={() => {
                      setShowOrphanAttachments(true);
                      setShowTopbarMenu(false);
                    }}
                  >
                    <ImageOff size={14} />
                    <span>{t("orphans.modalTitle")}</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className={`topbar-popover-item ${settings.focusMode ? "active" : ""}`}
                    onClick={() => {
                      setSettings((p) => ({ ...p, focusMode: !p.focusMode }));
                      setShowTopbarMenu(false);
                    }}
                  >
                    <Focus size={14} />
                    <span>{t("app.zen.focusTypewriter")}</span>
                    <kbd>{formatShortcut(settings.shortcuts.focusMode)}</kbd>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className="topbar-popover-item"
                    onClick={() => {
                      setZenMode(true);
                      setShowTopbarMenu(false);
                    }}
                  >
                    <Maximize2 size={14} />
                    <span>{t("app.topbar.zenLabel")}</span>
                    <kbd>{formatShortcut(settings.shortcuts.zenMode)}</kbd>
                  </button>
                  <div className="tab-context-sep" />
                  <button
                    type="button"
                    role="menuitem"
                    className="topbar-popover-item"
                    onClick={() => {
                      setSettings((p) => ({
                        ...p,
                        theme: isLightTheme(p.theme) ? "dark" : "light",
                      }));
                      setShowTopbarMenu(false);
                    }}
                  >
                    {isLightTheme(settings.theme) ? <Moon size={14} /> : <Sun size={14} />}
                    <span>{t("app.topbar.toggleTheme")}</span>
                  </button>
                </div>
              )}
            </div>
            <button
              className="icon-btn"
              onClick={() => openSettingsAt("appearance")}
              title={t("app.topbar.settings", { shortcut: formatShortcut(settings.shortcuts.openSettings) })}
            >
              <Settings size={15} />
            </button>
            <button
              className={`icon-btn ${showRightDock ? "active" : ""}`}
              onClick={() => setShowRightDock((v) => !v)}
              title={t("app.topbar.rightPanel", { shortcut: formatShortcut(settings.shortcuts.toggleRightDock) })}
            >
              <PanelRight size={15} />
            </button>
          </div>
        </header>
      )}

      <div className="workspace">
        {!zenMode && showLeftDock && (
          <DockPanel
            side="left"
            config={settings.leftDock}
            otherSideModules={settings.rightDock.modules}
            focused={focusZone === "sidebar"}
            onUpdateDock={handleUpdateLeftDock}
            {...sharedDockProps}
          />
        )}

        <main
          ref={splitContainerRef}
          className={`editor-pane ${splitOpen ? "split-active" : ""}`}
          onMouseDown={() => setFocusZone("editor")}
        >
          {zenMode && (
            <>
              <div className="zen-drag-strip" data-tauri-drag-region />
              <div className="zen-floating-controls">
                <button
                  type="button"
                  className={`zen-focus-btn ${settings.focusMode ? "active" : ""}`}
                  onClick={() =>
                    setSettings((p) => ({ ...p, focusMode: !p.focusMode }))
                  }
                  title={t("app.topbar.focusMode", {
                    shortcut: formatShortcut(settings.shortcuts.focusMode),
                  })}
                >
                  <Focus size={13} />
                  <span>{t("app.zen.focusTypewriter")}</span>
                </button>
                <button
                  type="button"
                  className="zen-exit-btn"
                  onClick={() => setZenMode(false)}
                  title={t("app.zen.exit")}
                >
                  <Minimize2 size={14} />
                </button>
              </div>
            </>
          )}

          {activePath ? (
            <div className="split-workspace">
              <div
                className={`editor-scroll-wrap split-pane ${
                  splitOpen && activePane === "primary" ? "pane-focused" : ""
                }`}
                style={splitOpen ? { flex: `0 0 ${splitRatio * 100}%` } : undefined}
                onMouseDown={() => setActivePane("primary")}
              >
                <div className="note-breadcrumb">
                  <div className="breadcrumb-path">
                    {activePath.split("/").map((seg, idx, arr) => {
                      const isLast = idx === arr.length - 1;
                      return (
                        <span key={`${seg}-${idx}`} className="breadcrumb-seg-wrap">
                          {idx > 0 && <span className="breadcrumb-sep">/</span>}
                          {isLast ? (
                            <button
                              type="button"
                              className="breadcrumb-file-btn"
                              onClick={() => openRenamePath(activePath)}
                              title={t("app.breadcrumb.rename", { shortcut: formatShortcut(settings.shortcuts.renameNote) })}
                            >
                              <span>{seg.replace(/\.md$/i, "")}</span>
                              <Edit3 size={11} className="breadcrumb-rename-icon" />
                            </button>
                          ) : (
                            <button
                              type="button"
                              className="breadcrumb-dir-btn"
                              onClick={() =>
                                handleRevealBreadcrumbFolder(arr.slice(0, idx + 1).join("/"))
                              }
                              title={t("app.breadcrumb.revealFolder", { folder: seg })}
                            >
                              {seg}
                            </button>
                          )}
                        </span>
                      );
                    })}
                  </div>
                  <div className="breadcrumb-right">
                    {gitStatus?.is_repo && (
                      <button
                        type="button"
                        className="icon-btn"
                        onClick={() => setShowNoteHistory(true)}
                        title={t("history.cmdOpen")}
                        data-shortcut={formatShortcut(settings.shortcuts.openNoteHistory) || undefined}
                      >
                        <History size={13} />
                      </button>
                    )}
                    <button
                      type="button"
                      className={`icon-btn ${bookmarks.includes(activePath) ? "active" : ""}`}
                      onClick={() => handleToggleBookmark(activePath)}
                      title={
                        bookmarks.includes(activePath)
                          ? t("dock.unbookmark")
                          : t("dock.bookmark")
                      }
                      data-shortcut={formatShortcut(settings.shortcuts.toggleBookmark) || undefined}
                    >
                      <Star
                        size={13}
                        className={bookmarks.includes(activePath) ? "bookmark-star-filled" : ""}
                      />
                    </button>
                    <button
                      type="button"
                      className={`icon-btn ${settings.editorFullWidth ? "active" : ""}`}
                      onClick={() =>
                        setSettings((p) => ({ ...p, editorFullWidth: !p.editorFullWidth }))
                      }
                      title={
                        settings.editorFullWidth
                          ? t("app.breadcrumb.fullWidthOff", { shortcut: formatShortcut(settings.shortcuts.toggleFullWidth) })
                          : t("app.breadcrumb.fullWidthOn", { shortcut: formatShortcut(settings.shortcuts.toggleFullWidth) })
                      }
                    >
                      <MoveHorizontal size={13} />
                    </button>
                    <span
                      className={`save-pill ${
                        editorMode === "preview"
                          ? "readonly"
                          : saveState === "saving"
                            ? "saving"
                            : "saved"
                      }`}
                    >
                      <span className="save-pill-dot" />
                      {editorMode === "preview"
                        ? t("app.save.readOnly")
                        : saveState === "saving"
                          ? t("app.save.saving")
                          : t("app.save.saved")}
                    </span>
                  </div>
                </div>
                {isCanvasPath(activePath) ? (
                  <Suspense fallback={<div className="dataview-empty">{t("wikilink.loading")}</div>}>
                    <CanvasView
                      vaultPath={vaultPath}
                      canvasPath={activePath}
                      content={noteContent}
                      notes={vaultIndex.notes}
                      assets={vaultIndex.assets}
                      onChange={handleContentChange}
                      onOpenNote={handleOpenNoteFromCanvas}
                    />
                  </Suspense>
                ) : editorMode === "preview" ? (
                  <MarkdownPreview
                    ref={previewRef}
                    notePath={activePath}
                    content={noteContent}
                    notes={vaultIndex.notes}
                    assets={vaultIndex.assets}
                    foldedLines={foldedHeadings[activePath] || EMPTY_FOLDED_LINES}
                    onFoldedLinesChange={handleFoldedLinesChange}
                    onUpdateContent={handleContentChange}
                    onFollowLink={followWikilink}
                    onClickTag={handleClickTagInNote}
                    onOpenImage={handleOpenImage}
                    onOpenMermaid={handleOpenMermaid}
                    onHoverWikilink={handleHoverWikilink}
                    onLeaveWikilink={handleLeaveWikilink}
                    onLoadTransclusion={handleLoadTransclusion}
                    onScrollRatioChange={handlePrimaryScrollRatio}
                  />
                ) : (
                  <MarkdownEditor
                    ref={editorRef}
                    notePath={activePath}
                    content={noteContent}
                    mode={editorMode}
                    notes={vaultIndex.notes}
                    tags={allTags}
                    assets={vaultIndex.assets}
                    foldedLines={foldedHeadings[activePath] || EMPTY_FOLDED_LINES}
                    focusMode={settings.focusMode}
                    smartPaste={settings.smartPaste}
                    editorKeymap={settings.editorKeymap}
                    onVimModeChange={setVimMode}
                    editorShortcuts={settings.editorShortcuts}
                    customShortcuts={settings.customShortcuts}
                    onChange={handleContentChange}
                    onFoldedLinesChange={handleFoldedLinesChange}
                    onFollowLink={followWikilink}
                    onClickTag={handleClickTagInNote}
                    onOpenImage={handleOpenImage}
                    onOpenMermaid={handleOpenMermaid}
                    onHoverWikilink={handleHoverWikilink}
                    onLeaveWikilink={handleLeaveWikilink}
                    onPasteImageFile={handlePasteImageFile}
                    onLoadTransclusion={handleLoadTransclusion}
                    onScrollRatioChange={handlePrimaryScrollRatio}
                    onExtractSelection={handleExtractFromEditor}
                    onSaveSnippet={handleSaveSnippet}
                  />
                )}
              </div>

              {splitOpen && splitPath && (
                <>
                  <div
                    className="split-resizer"
                    onMouseDown={handleSplitResizeMouseDown}
                    onDoubleClick={() => setSplitRatio(0.5)}
                    title={t("app.split.resizer")}
                  />
                  <div
                    className={`editor-scroll-wrap split-pane split-pane-secondary ${
                      activePane === "secondary" ? "pane-focused" : ""
                    }`}
                    onMouseDown={() => setActivePane("secondary")}
                  >
                    <div className="note-breadcrumb split-pane-header">
                      <div className="breadcrumb-path">
                        {splitPath.split("/").map((seg, idx, arr) => {
                          const isLast = idx === arr.length - 1;
                          return (
                            <span key={`split-${seg}-${idx}`} className="breadcrumb-seg-wrap">
                              {idx > 0 && <span className="breadcrumb-sep">/</span>}
                              {isLast ? (
                                <span className="split-pane-title truncate">
                                  {seg.replace(/\.md$/i, "")}
                                </span>
                              ) : (
                                <button
                                  type="button"
                                  className="breadcrumb-dir-btn"
                                  onClick={() =>
                                    handleRevealBreadcrumbFolder(arr.slice(0, idx + 1).join("/"))
                                  }
                                  title={t("app.breadcrumb.revealFolder", { folder: seg })}
                                >
                                  {seg}
                                </button>
                              )}
                            </span>
                          );
                        })}
                      </div>
                      <div className="breadcrumb-right">
                        <div className="mode-segmented mode-segmented-compact" role="group">
                          <button
                            className={splitMode === "live" ? "active" : ""}
                            onClick={() => setSplitMode("live")}
                            title={t("app.mode.live", { shortcut: formatShortcut(settings.shortcuts.toggleLiveRaw) })}
                          >
                            <Eye size={11} />
                          </button>
                          <button
                            className={splitMode === "raw" ? "active" : ""}
                            onClick={() => setSplitMode("raw")}
                            title={t("app.mode.raw", { shortcut: formatShortcut(settings.shortcuts.toggleLiveRaw) })}
                          >
                            <Code2 size={11} />
                          </button>
                          <button
                            className={splitMode === "preview" ? "active" : ""}
                            onClick={() => setSplitMode("preview")}
                            title={t("app.mode.preview", { shortcut: formatShortcut(settings.shortcuts.togglePreview) })}
                          >
                            <BookOpen size={11} />
                          </button>
                        </div>
                        {splitPath === activePath && (
                          <button
                            type="button"
                            className={`icon-btn ${splitSyncScroll ? "active" : ""}`}
                            onClick={() => setSplitSyncScroll((v) => !v)}
                            title={
                              splitSyncScroll
                                ? t("app.split.syncScrollOn")
                                : t("app.split.syncScrollOff")
                            }
                          >
                            <Link2 size={12} />
                          </button>
                        )}
                        <button
                          type="button"
                          className="icon-btn"
                          onClick={() => void handleSwapSplitPanes()}
                          title={t("app.split.swap")}
                        >
                          <ArrowLeftRight size={12} />
                        </button>
                        <span
                          className={`save-pill ${
                            splitMode === "preview"
                              ? "readonly"
                              : splitSaveState === "saving"
                                ? "saving"
                                : "saved"
                          }`}
                        >
                          <span className="save-pill-dot" />
                          {splitMode === "preview"
                            ? t("app.save.reading")
                            : splitSaveState === "saving"
                              ? t("app.save.saving")
                              : t("app.save.saved")}
                        </span>
                        <button
                          type="button"
                          className="icon-btn"
                          onClick={toggleSplitView}
                          title={t("app.split.close", { shortcut: formatShortcut(settings.shortcuts.toggleSplitView) })}
                        >
                          <X size={13} />
                        </button>
                      </div>
                    </div>
                    {isCanvasPath(splitPath) ? (
                      <Suspense fallback={<div className="dataview-empty">{t("wikilink.loading")}</div>}>
                        <CanvasView
                          vaultPath={vaultPath}
                          canvasPath={splitPath}
                          content={splitContent}
                          notes={vaultIndex.notes}
                          assets={vaultIndex.assets}
                          onChange={handleSplitContentChange}
                          onOpenNote={handleOpenNoteFromCanvas}
                        />
                      </Suspense>
                    ) : splitMode === "preview" ? (
                      <MarkdownPreview
                        ref={splitPreviewRef}
                        notePath={splitPath}
                        content={splitContent}
                        notes={vaultIndex.notes}
                        assets={vaultIndex.assets}
                        foldedLines={foldedHeadings[splitPath] || EMPTY_FOLDED_LINES}
                        autoFocus={false}
                        onFoldedLinesChange={handleSplitFoldedLinesChange}
                        onUpdateContent={handleSplitContentChange}
                        onFollowLink={handleSplitFollowLink}
                        onClickTag={handleClickTagInNote}
                        onOpenImage={handleOpenImage}
                        onOpenMermaid={handleOpenMermaid}
                        onHoverWikilink={handleHoverWikilink}
                        onLeaveWikilink={handleLeaveWikilink}
                        onLoadTransclusion={handleLoadTransclusion}
                        onScrollRatioChange={handleSecondaryScrollRatio}
                      />
                    ) : (
                      <MarkdownEditor
                        ref={splitEditorRef}
                        notePath={splitPath}
                        content={splitContent}
                        mode={splitMode}
                        notes={vaultIndex.notes}
                        tags={allTags}
                        assets={vaultIndex.assets}
                        foldedLines={foldedHeadings[splitPath] || EMPTY_FOLDED_LINES}
                        focusMode={settings.focusMode}
                        smartPaste={settings.smartPaste}
                        editorKeymap={settings.editorKeymap}
                    onVimModeChange={setVimMode}
                        editorShortcuts={settings.editorShortcuts}
                        customShortcuts={settings.customShortcuts}
                        autoFocus={false}
                        onChange={handleSplitContentChange}
                        onFoldedLinesChange={handleSplitFoldedLinesChange}
                        onLoadTransclusion={handleLoadTransclusion}
                        onFollowLink={handleSplitFollowLink}
                        onClickTag={handleClickTagInNote}
                        onOpenImage={handleOpenImage}
                        onOpenMermaid={handleOpenMermaid}
                        onHoverWikilink={handleHoverWikilink}
                        onLeaveWikilink={handleLeaveWikilink}
                        onPasteImageFile={handlePasteImageFile}
                        onScrollRatioChange={handleSecondaryScrollRatio}
                      />
                    )}
                  </div>
                </>
              )}
            </div>
          ) : (
            <div className="empty-workspace">
              <div className="empty-hero">
                <h2>MonoMD</h2>
                <p>{t("app.empty.tagline")}</p>
                <div className="empty-vault-stats">
                  <span>{t("app.empty.statNotes", { count: vaultIndex.notes.length })}</span>
                  <span>·</span>
                  <span>{t("app.empty.statTags", { count: Object.keys(vaultIndex.tags).length })}</span>
                  <span>·</span>
                  <span>{t("app.empty.statLinks", { count: vaultIndex.graph_edges.length })}</span>
                </div>
              </div>

              <div className="empty-shortcuts">
                <button type="button" onClick={() => void openOrCreateDailyNote()}>
                  <CalendarDays size={14} />
                  <span>{t("app.empty.dailyNote")}</span>
                </button>
                <button type="button" onClick={() => openNewNotePrompt()}>
                  <FilePlus size={14} />
                  <span>{t("dock.newNote")}</span>
                </button>
                <button type="button" onClick={() => setModalKind("switcher")}>
                  <kbd>{formatShortcut(settings.shortcuts.switcher)}</kbd> {t("app.empty.openOrCreate")}
                </button>
                <button type="button" onClick={() => setModalKind("commands")}>
                  <kbd>{formatShortcut(settings.shortcuts.commands)}</kbd> {t("app.empty.commands")}
                </button>
              </div>

              {(bookmarks.length > 0 || recentNotes.length > 0) && (
                <div className="empty-lists-grid">
                  {bookmarks.length > 0 && (
                    <div className="empty-list-card">
                      <div className="empty-list-title">
                        <Star size={13} className="bookmark-star-filled" />
                        <span>{t("app.empty.bookmarks")}</span>
                      </div>
                      <div className="empty-list-items">
                        {bookmarks.slice(0, 6).map((p) => {
                          const title = p.split("/").pop()?.replace(/\.md$/i, "") || p;
                          return (
                            <button
                              key={p}
                              type="button"
                              className="empty-note-item"
                              onClick={() => void openNote(p)}
                            >
                              <FileText size={13} />
                              <span className="truncate">{title}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                  {recentNotes.length > 0 && (
                    <div className="empty-list-card">
                      <div className="empty-list-title">
                        <Clock size={13} />
                        <span>{t("app.empty.recentNotes")}</span>
                      </div>
                      <div className="empty-list-items">
                        {recentNotes.slice(0, 6).map((p) => {
                          const title = p.split("/").pop()?.replace(/\.md$/i, "") || p;
                          return (
                            <button
                              key={p}
                              type="button"
                              className="empty-note-item"
                              onClick={() => void openNote(p)}
                            >
                              <FileText size={13} />
                              <span className="truncate">{title}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </main>

        {!zenMode && showRightDock && (
          <DockPanel
            side="right"
            config={settings.rightDock}
            otherSideModules={settings.leftDock.modules}
            focused={focusZone === "right"}
            onUpdateDock={handleUpdateRightDock}
            {...sharedDockProps}
          />
        )}
      </div>

      {!zenMode && settings.showStatusBar && (
        <footer className="statusbar">
          <div className="status-left">
            <span>
              {t(
                vaultIndex.notes.length === 1
                  ? "app.status.notes_one"
                  : "app.status.notes_other",
                { count: vaultIndex.notes.length }
              )}
            </span>
            <span>·</span>
            <span>
              {t(
                activeBacklinks.length === 1
                  ? "app.status.backlinks_one"
                  : "app.status.backlinks_other",
                { count: activeBacklinks.length }
              )}
            </span>
            <span>·</span>
            <span>
              {t(
                wordCount === 1
                  ? "app.status.words_one"
                  : "app.status.words_other",
                { count: wordCount }
              )}
            </span>
            {readingMinutes > 0 && (
              <>
                <span>·</span>
                <span className="status-reading-time" title={t("app.status.readingTimeTip")}>
                  {t("app.status.readingTime", { minutes: readingMinutes })}
                </span>
              </>
            )}
            {settings.showWordGoalInStatusBar &&
              (settings.noteWordGoal > 0 || settings.dailyWordGoal > 0) && (() => {
                const useNoteGoal = settings.noteWordGoal > 0;
                const curWords = useNoteGoal ? wordCount : Math.max(todayWordsBase, wordCount);
                const targetGoal = useNoteGoal ? settings.noteWordGoal : settings.dailyWordGoal;
                const prog = computeGoalProgress(curWords, targetGoal);
                return (
                  <>
                    <span>·</span>
                    <button
                      type="button"
                      className={`status-pill-btn status-goal-btn ${prog.reached ? "reached" : ""}`}
                      onClick={() => setShowWritingStats(true)}
                      title={t("stats.statusTooltip")}
                    >
                      <Target size={11} />
                      <span>
                        {curWords.toLocaleString()} / {targetGoal.toLocaleString()}{" "}
                        {t("stats.wordsShort")}
                      </span>
                      <span className="status-goal-mini-bar">
                        <span style={{ width: `${prog.percent}%` }} />
                      </span>
                    </button>
                  </>
                );
              })()}
            <span>·</span>
            <button
              type="button"
              className="status-pill-btn"
              onClick={() => setShowFlashcards(true)}
              title={t("flashcards.cmdOpen")}
              data-shortcut={formatShortcut(settings.shortcuts.openFlashcards) || undefined}
            >
              <Layers size={11} />
              <span>{t("flashcards.statusLabel")}</span>
            </button>
            <button
              type="button"
              className="status-pill-btn"
              onClick={() => setShowWritingStats(true)}
              title={t("stats.cmdOpen")}
              data-shortcut={formatShortcut(settings.shortcuts.openWritingStats) || undefined}
            >
              <BarChart3 size={11} />
            </button>
            {isTauri() && (
              <button
                type="button"
                className="status-pill-btn"
                onClick={() => void toggleQuickCaptureWindow()}
                title={t("quickCapture.cmdOpen")}
                data-shortcut={settings.quickCaptureShortcut}
              >
                <Zap size={11} />
              </button>
            )}
            {settings.editorKeymap === "vim" && vimMode && (
              <>
                <span>·</span>
                <span
                  className={`status-vim-badge ${
                    vimMode === "INSERT"
                      ? "vim-insert"
                      : vimMode === "REPLACE"
                        ? "vim-replace"
                        : vimMode.startsWith("V")
                          ? "vim-visual"
                          : "vim-normal"
                  }`}
                >
                  {vimMode}
                </span>
              </>
            )}
            {settings.focusMode && (
              <>
                <span>·</span>
                <button
                  type="button"
                  className="status-pill-btn cloud"
                  onClick={() => setSettings((p) => ({ ...p, focusMode: false }))}
                  title={t("app.topbar.focusMode", {
                    shortcut: formatShortcut(settings.shortcuts.focusMode),
                  })}
                >
                  <Focus size={11} />
                  <span>{t("app.status.focusActive")}</span>
                </button>
              </>
            )}
            {cloudStatus && (
              <>
                <span>·</span>
                <button
                  type="button"
                  className={`status-pill-btn ${cloudStatus.is_cloud ? "cloud" : ""}`}
                  onClick={() => openSettingsAt("cloud")}
                  title={t("app.status.cloudTip", { provider: cloudStatus.provider_name })}
                >
                  {cloudStatus.is_cloud ? <Cloud size={11} /> : <HardDrive size={11} />}
                  <span>{cloudStatus.provider_name}</span>
                </button>
              </>
            )}
            {gitStatus?.git_available && (
              <>
                <span>·</span>
                <button
                  type="button"
                  className={`status-pill-btn ${
                    gitSyncing
                      ? "syncing"
                      : gitStatus.is_repo &&
                          (gitStatus.changed_files.length > 0 || gitStatus.ahead > 0)
                        ? "dirty"
                        : gitStatus.is_repo
                          ? "cloud"
                          : ""
                  }`}
                  onClick={() =>
                    gitStatus.is_repo ? setShowGitCommit(true) : openSettingsAt("git")
                  }
                  title={t("app.status.gitTip", {
                    provider:
                      gitStatus.provider && gitStatus.provider !== "none"
                        ? t(`git.provider.${gitStatus.provider}`)
                        : "Git",
                  })}
                  data-shortcut={
                    gitStatus.is_repo
                      ? formatShortcut(settings.shortcuts.gitCommit) || undefined
                      : formatShortcut(settings.shortcuts.openSettings) || undefined
                  }
                >
                  <GitBranch size={11} />
                  <span>
                    {gitSyncing
                      ? t("app.status.gitSyncing")
                      : !gitStatus.is_repo
                        ? "Git"
                        : gitStatus.changed_files.length + gitStatus.ahead > 0
                          ? t("app.status.gitDirty", {
                              branch: gitStatus.branch,
                              count: gitStatus.changed_files.length + gitStatus.ahead,
                            })
                          : t("app.status.gitClean", { branch: gitStatus.branch })}
                  </span>
                </button>
              </>
            )}
          </div>
          <div className="status-right">
            {settings.shortcuts.switcher && (
              <button
                type="button"
                className="status-shortcut-btn"
                onClick={() => setModalKind("switcher")}
                title={t("lib.shortcut.switcher")}
                data-shortcut={formatShortcut(settings.shortcuts.switcher)}
              >
                <kbd>{formatShortcut(settings.shortcuts.switcher)}</kbd> {t("app.status.notes")}
              </button>
            )}
            {settings.shortcuts.commands && (
              <button
                type="button"
                className="status-shortcut-btn"
                onClick={() => setModalKind("commands")}
                title={t("lib.shortcut.commands")}
                data-shortcut={formatShortcut(settings.shortcuts.commands)}
              >
                <kbd>{formatShortcut(settings.shortcuts.commands)}</kbd> {t("app.status.commands")}
              </button>
            )}
            {settings.shortcuts.togglePreview && (
              <button
                type="button"
                className="status-shortcut-btn"
                onClick={togglePreviewMode}
                title={t("lib.shortcut.togglePreview")}
                data-shortcut={formatShortcut(settings.shortcuts.togglePreview)}
              >
                <kbd>{formatShortcut(settings.shortcuts.togglePreview)}</kbd>{" "}
                {editorMode === "preview" ? t("app.status.edit") : t("app.status.preview")}
              </button>
            )}
            {settings.shortcuts.shortcutsHelp && (
              <button
                type="button"
                className="status-shortcut-btn"
                onClick={() => openSettingsAt("shortcuts")}
                title={t("lib.shortcut.shortcutsHelp")}
                data-shortcut={formatShortcut(settings.shortcuts.shortcutsHelp)}
              >
                <kbd>{formatShortcut(settings.shortcuts.shortcutsHelp)}</kbd>
              </button>
            )}
            {settings.shortcuts.openSettings && (
              <button
                type="button"
                className="status-shortcut-btn"
                onClick={() => openSettingsAt("appearance")}
                title={t("lib.shortcut.openSettings")}
                data-shortcut={formatShortcut(settings.shortcuts.openSettings)}
              >
                <kbd>{formatShortcut(settings.shortcuts.openSettings)}</kbd> {t("app.status.config")}
              </button>
            )}
          </div>
        </footer>
      )}

      {modalKind && (
        <QuickModal
          kind={modalKind}
          initialQuery={quickInitialQuery}
          initialSemantic={quickInitialSemantic}
          notes={vaultIndex.notes}
          allTags={allTags}
          bookmarks={bookmarks}
          recentNotes={recentNotes}
          templateNotes={templateNotes}
          templatesFolder={settings.templatesFolder}
          commands={commands}
          onSearchVault={handleSearchVault}
          onSemanticSearch={handleSemanticSearch}
          onReplaceInVault={handleReplaceInVault}
          onSaveSearch={handleBookmarkSearch}
          onSelectNote={(p, line) => {
            if (splitOpenRef.current && activePaneRef.current === "secondary") {
              void openInSplitPane(p);
            } else {
              void openNote(p, { line });
            }
          }}
          onCreateNoteByName={createNoteByName}
          onSelectTemplate={(tpl, mode) => void handleSelectTemplate(tpl, mode)}
          onClose={() => {
            setModalKind(null);
            setQuickInitialQuery("");
            setQuickInitialSemantic(false);
          }}
        />
      )}

      {wikilinkHover && (
        <WikilinkHoverPreview
          hover={wikilinkHover}
          vaultPath={vaultPath}
          notes={vaultIndex.notes}
          assets={vaultIndex.assets}
          onMouseEnter={handleHoverPopoverEnter}
          onMouseLeave={handleHoverPopoverLeave}
          onOpenNote={(target) => void followWikilink(target)}
          onOpenInSplit={(relPath) => void openInSplitPane(relPath)}
          onClose={() => setWikilinkHover(null)}
        />
      )}

      {showGlobalGraph && (
        <Suspense fallback={null}>
          <GraphView
            nodes={vaultIndex.graph_nodes}
            edges={vaultIndex.graph_edges}
            activeNoteId={activePath}
            isModal
            onSelectNode={handleSelectGraphNode}
            onClose={handleCloseGlobalGraph}
          />
        </Suspense>
      )}

      {showPropertiesTable && (
        <Suspense fallback={null}>
          <PropertiesTableModal
            open={showPropertiesTable}
            notes={vaultIndex.notes}
            allTags={allTags}
            onClose={() => setShowPropertiesTable(false)}
            onSelectNote={(p) => void openNote(p)}
          />
        </Suspense>
      )}

      {showTasksModal && vaultPath && (
        <Suspense fallback={null}>
          <TasksModal
            open={showTasksModal}
            vaultPath={vaultPath}
            allTags={allTags}
            onClose={() => setShowTasksModal(false)}
            onSelectTask={(p, line) => void openNote(p, { line })}
            onTaskToggled={applyNoteUpdate}
          />
        </Suspense>
      )}

      {showKanban && vaultPath && (
        <Suspense fallback={null}>
          <KanbanModal
            vaultPath={vaultPath}
            notes={vaultIndex.notes}
            onEditNote={editNoteOnDisk}
            onToggleTask={toggleTaskOnDisk}
            onOpenNote={(p, line) => void openNote(p, { line })}
            onClose={() => setShowKanban(false)}
          />
        </Suspense>
      )}

      {showAgenda && vaultPath && (
        <Suspense fallback={null}>
          <AgendaModal
            vaultPath={vaultPath}
            notes={vaultIndex.notes}
            dailyFolder={settings.dailyNotesFolder}
            onEditNote={editNoteOnDisk}
            onToggleTask={toggleTaskOnDisk}
            onOpenNote={(p, line) => void openNote(p, { line })}
            onOpenDaily={(date) => void openOrCreateDailyNote(date)}
            onClose={() => setShowAgenda(false)}
          />
        </Suspense>
      )}

      {showVaultHealth && vaultPath && (
        <Suspense fallback={null}>
          <VaultHealthModal
            index={vaultIndex}
            filePaths={vaultFilePaths}
            templatesFolder={settings.templatesFolder}
            dailyFolder={settings.dailyNotesFolder}
            onOpenNote={(p, line) => void openNote(p, { line })}
            onCreateNote={createMissingNote}
            onClose={() => setShowVaultHealth(false)}
          />
        </Suspense>
      )}

      {showImport && vaultPath && (
        <Suspense fallback={null}>
          <ImportModal
            vaultPath={vaultPath}
            onImported={handleImported}
            onClose={() => setShowImport(false)}
          />
        </Suspense>
      )}

      {noteConflict && (
        <Suspense fallback={null}>
          <ConflictModal
            key={noteConflict.diskContent}
            notePath={noteConflict.pending.relPath}
            myContent={noteConflict.pending.content}
            diskContent={noteConflict.diskContent}
            onResolve={resolveNoteConflict}
            onClose={() => setNoteConflict(null)}
          />
        </Suspense>
      )}

      {showNoteHistory && vaultPath && activePath && (
        <Suspense fallback={null}>
          <NoteHistoryModal
            open={showNoteHistory}
            vaultPath={vaultPath}
            notePath={activePath}
            currentContent={noteContent}
            onCopySnippet={handleCopyText}
            onRestoreContent={(restored, shortHash) => {
              handleContentChange(restored);
              showToast(t("history.restoredToast", { hash: shortHash }));
            }}
            onClose={() => setShowNoteHistory(false)}
          />
        </Suspense>
      )}

      {showFlashcards && vaultPath && (
        <Suspense fallback={null}>
          <FlashcardsModal
            open={showFlashcards}
            vaultPath={vaultPath}
            activeNotePath={activePath}
            onOpenNote={(rel, line) => void openNote(rel, { line })}
            onClose={() => setShowFlashcards(false)}
          />
        </Suspense>
      )}

      {showWritingStats && vaultPath && (
        <Suspense fallback={null}>
          <WritingStatsModal
            open={showWritingStats}
            vaultPath={vaultPath}
            activeNoteWords={wordCount}
            dailyWordGoal={settings.dailyWordGoal}
            noteWordGoal={settings.noteWordGoal}
            showWordGoalInStatusBar={settings.showWordGoalInStatusBar}
            onUpdateGoals={(patch) => setSettings((prev) => ({ ...prev, ...patch }))}
            onClose={() => setShowWritingStats(false)}
          />
        </Suspense>
      )}

      {showOrphanAttachments && vaultPath && (
        <Suspense fallback={null}>
          <OrphanAttachmentsModal
            open={showOrphanAttachments}
            vaultPath={vaultPath}
            onChanged={() => void refreshVault(vaultPath)}
            onClose={() => setShowOrphanAttachments(false)}
          />
        </Suspense>
      )}

      {showSettings && (
        <Suspense fallback={null}>
          <SettingsModal
            settings={settings}
            vaultPath={vaultPath}
            lastGitSyncAt={lastGitSyncAt}
            gitSyncHistory={gitSyncHistory}
            initialTab={settingsInitialTab}
            templateNotes={templateNotes}
            onChange={setSettings}
            onAssignModuleLocation={assignModuleLocation}
            onSwitchVaultPath={switchToVaultPath}
            onVaultRenamed={handleVaultRenamed}
            onVaultDeleted={handleVaultDeleted}
            onPickFolder={handleChangeVault}
            onOpenCommitModal={() => setShowGitCommit(true)}
            onGitStatusUpdated={setGitStatus}
            onRecordGitSyncLog={recordGitSyncLog}
            onClearGitSyncHistory={() => setGitSyncHistory([])}
            onAfterGitPull={handleAfterGitPull}
            onClose={() => setShowSettings(false)}
          />
        </Suspense>
      )}

      {showGitCommit && vaultPath && (
        <Suspense fallback={null}>
          <GitCommitModal
            vaultPath={vaultPath}
            gitConfig={settings.gitSync}
            onSyncComplete={(st, syncedIso) => {
              setGitStatus(st);
              if (syncedIso) setLastGitSyncAt(syncedIso);
            }}
            onRecordSyncLog={recordGitSyncLog}
            onAfterPull={handleAfterGitPull}
            onOpenGitSettings={() => openSettingsAt("git")}
            onClose={() => setShowGitCommit(false)}
          />
        </Suspense>
      )}

      {toastMsg && (
        <div className="sync-toast" role="status" aria-live="polite">
          {toastMsg}
        </div>
      )}

      {tabContextMenu && (() => {
        const targetPath = tabContextMenu.tabPath;
        const isPinned = pinnedSet.has(targetPath);
        const targetIdx = openTabs.indexOf(targetPath);
        const hasOthersToClose = openTabs.some(
          (t) => t !== targetPath && !pinnedSet.has(t)
        );
        const hasRightToClose =
          targetIdx !== -1 &&
          openTabs.slice(targetIdx + 1).some((t) => !pinnedSet.has(t));
        return (
          <div
            ref={tabMenuRef}
            className="tab-context-menu"
            style={{ left: tabContextMenu.x, top: tabContextMenu.y }}
            role="menu"
          >
            <button
              className="tab-context-item"
              onClick={() => {
                void openInSplitPane(targetPath);
                setTabContextMenu(null);
              }}
            >
              <Columns2 size={13} />
              <span>{t("app.ctx.openSplit")}</span>
            </button>
            <button
              className="tab-context-item"
              onClick={() => {
                openRenamePath(targetPath);
                setTabContextMenu(null);
              }}
            >
              <Edit3 size={13} />
              <span>{t("app.ctx.rename")}</span>
            </button>
            <button
              className="tab-context-item"
              onClick={() => {
                handleTogglePinTab(targetPath);
                setTabContextMenu(null);
              }}
            >
              {isPinned ? <PinOff size={13} /> : <Pin size={13} />}
              <span>{isPinned ? t("app.ctx.unpin") : t("app.ctx.pin")}</span>
            </button>
            <div className="tab-context-sep" />
            <button
              className="tab-context-item"
              disabled={isPinned}
              onClick={() => {
                closeTab(targetPath);
                setTabContextMenu(null);
              }}
            >
              <X size={13} />
              <span>{t("app.ctx.close")}</span>
            </button>
            <button
              className="tab-context-item"
              disabled={!hasOthersToClose}
              onClick={() => {
                handleCloseOtherTabs(targetPath);
                setTabContextMenu(null);
              }}
            >
              <XCircle size={13} />
              <span>{t("app.ctx.closeOthers")}</span>
            </button>
            <button
              className="tab-context-item"
              disabled={!hasRightToClose}
              onClick={() => {
                handleCloseTabsToRight(targetPath);
                setTabContextMenu(null);
              }}
            >
              <ChevronRight size={13} />
              <span>{t("app.ctx.closeRight")}</span>
            </button>
            <div className="tab-context-sep" />
            <button
              className="tab-context-item danger"
              disabled={!hasClosableTabs}
              onClick={() => {
                handleCloseAllTabs();
                setTabContextMenu(null);
              }}
            >
              <XCircle size={13} />
              <span>
                {pinnedTabs.length > 0
                  ? t("app.ctx.closeAllExceptPinned")
                  : t("app.ctx.closeAll")}
              </span>
            </button>
          </div>
        );
      })()}

      {lightbox && (
        <div
          className="image-lightbox-backdrop"
          onClick={() => setLightbox(null)}
          onWheel={(e) => {
            e.preventDefault();
            setLightboxZoom((z) =>
              Math.max(0.5, Math.min(3.2, Number((z + (e.deltaY < 0 ? 0.15 : -0.15)).toFixed(2))))
            );
          }}
        >
          <div className="lightbox-stage" onClick={(e) => e.stopPropagation()}>
            {lightbox.kind === "image" ? (
              <img
                className="image-lightbox-img"
                src={lightbox.src}
                alt={lightbox.alt}
                style={{ transform: `scale(${lightboxZoom})` }}
              />
            ) : (
              <div
                className="mermaid-lightbox-svg"
                style={{ transform: `scale(${lightboxZoom})` }}
                dangerouslySetInnerHTML={{ __html: lightbox.svg }}
              />
            )}
          </div>
          <div className="image-lightbox-bar" onClick={(e) => e.stopPropagation()}>
            <span>{lightbox.kind === "image" ? lightbox.alt : lightbox.title}</span>
            <div className="lightbox-zoom-controls">
              <button
                type="button"
                className="image-lightbox-close"
                title={t("app.lightbox.zoomOut")}
                onClick={() =>
                  setLightboxZoom((z) => Math.max(0.5, Number((z - 0.25).toFixed(2))))
                }
              >
                <Minus size={12} />
              </button>
              <span className="lightbox-zoom-pct">{Math.round(lightboxZoom * 100)}%</span>
              <button
                type="button"
                className="image-lightbox-close"
                title={t("app.lightbox.zoomIn")}
                onClick={() =>
                  setLightboxZoom((z) => Math.min(3.2, Number((z + 0.25).toFixed(2))))
                }
              >
                <Plus size={12} />
              </button>
              <button
                type="button"
                className="image-lightbox-close"
                title={t("app.lightbox.zoomReset")}
                onClick={() => setLightboxZoom(1)}
              >
                <RotateCcw size={11} />
              </button>
            </div>
            <button
              type="button"
              className="image-lightbox-close"
              onClick={() => setLightbox(null)}
            >
              <X size={12} /> {t("app.lightbox.close")}
            </button>
          </div>
        </div>
      )}

      {promptDialog && (
        <div className="modal-backdrop" onMouseDown={() => setPromptDialog(null)}>
          <div className="prompt-modal" onMouseDown={(e) => e.stopPropagation()}>
            <h3>{promptDialog.title}</h3>
            {promptDialog.message && <p className="prompt-msg">{promptDialog.message}</p>}
            {!promptDialog.isConfirmOnly && (
              <input
                autoFocus
                value={promptInput}
                onChange={(e) => setPromptInput(e.target.value)}
                placeholder={promptDialog.placeholder}
                onKeyDown={(e) => {
                  if (e.key === "Escape") setPromptDialog(null);
                  if (e.key === "Enter") {
                    const cb = promptDialog.onConfirm;
                    const val = promptInput;
                    setPromptDialog(null);
                    cb(val);
                  }
                }}
              />
            )}
            <div className="prompt-actions">
              <button className="btn-secondary" onClick={() => setPromptDialog(null)}>
                {t("app.dialog.cancel")}
              </button>
              <button
                autoFocus={promptDialog.isConfirmOnly}
                className={promptDialog.isDanger ? "btn-danger" : "btn-primary"}
                onClick={() => {
                  const cb = promptDialog.onConfirm;
                  const val = promptInput;
                  setPromptDialog(null);
                  cb(val);
                }}
              >
                {promptDialog.confirmLabel}
              </button>
            </div>
          </div>
        </div>
      )}
      <HoverTooltip />
    </div>
  );
}
export default App;
