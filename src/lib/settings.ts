import { STORAGE_KEYS } from "./storageKeys";
import type {
  BookmarkGroup,
  BookmarkItem,
  CloudSyncConfig,
  EditorFontFamily,
  EditorMode,
  GitSyncConfig,
  GitSyncLogEntry,
  ThemeMode,
} from "../types";
import { DEFAULT_LANGUAGE, isLanguage, t } from "../i18n";
import type { Language } from "../i18n";

export type PanelModuleId = "files" | "tags" | "bookmarks" | "backlinks" | "outline" | "graph";
export type DockSide = "left" | "right";
export type DockLayoutMode = "tabs" | "stacked";

export interface DockConfig {
  visible: boolean;
  mode: DockLayoutMode;
  width: number;
  modules: PanelModuleId[];
  activeTab: PanelModuleId;
  collapsed: PanelModuleId[];
  sectionWeights: Partial<Record<PanelModuleId, number>>;
}

export type ShortcutActionId =
  | "switcher"
  | "commands"
  | "search"
  | "togglePreview"
  | "toggleLiveRaw"
  | "toggleSplitView"
  | "switchSplitFocus"
  | "openDailyNote"
  | "insertTemplate"
  | "graph"
  | "toggleLeftDock"
  | "toggleRightDock"
  | "cycleFocus"
  | "newNote"
  | "newFolder"
  | "renameNote"
  | "closeTab"
  | "nextTab"
  | "prevTab"
  | "pinTab"
  | "toggleBookmark"
  | "historyBack"
  | "historyForward"
  | "toggleFullWidth"
  | "zenMode"
  | "focusMode"
  | "propertiesTable"
  | "openTasks"
  | "openKanban"
  | "openAgenda"
  | "openVaultHealth"
  | "openNoteHistory"
  | "openSettings"
  | "shortcutsHelp"
  | "gitCommit"
  | "quickCapture"
  | "newCanvas"
  | "openFlashcards"
  | "extractSelection"
  | "openWritingStats";

export interface ThemePreset {
  id: ThemeMode;
  label: string;
  description: string;
  isLight: boolean;
  previewBg: string;
  previewPanel: string;
  previewText: string;
  previewAccent: string;
}

export const THEME_PRESETS: ThemePreset[] = [
  {
    id: "dark",
    label: "Midnight",
    get description() { return t("lib.theme.dark.description"); },
    isLight: false,
    previewBg: "#0e1015",
    previewPanel: "#141720",
    previewText: "#eef2f8",
    previewAccent: "#7aa2f7",
  },
  {
    id: "oled",
    label: "Obsidian Pitch",
    get description() { return t("lib.theme.oled.description"); },
    isLight: false,
    previewBg: "#050608",
    previewPanel: "#0c0e12",
    previewText: "#f3f6fb",
    previewAccent: "#8ab4f8",
  },
  {
    id: "nord",
    label: "Nord",
    get description() { return t("lib.theme.nord.description"); },
    isLight: false,
    previewBg: "#242933",
    previewPanel: "#2e3440",
    previewText: "#eceff4",
    previewAccent: "#88c0d0",
  },
  {
    id: "catppuccin",
    label: "Catppuccin Mocha",
    get description() { return t("lib.theme.catppuccin.description"); },
    isLight: false,
    previewBg: "#1e1e2e",
    previewPanel: "#181825",
    previewText: "#cdd6f4",
    previewAccent: "#cba6f7",
  },
  {
    id: "dracula",
    label: "Dracula",
    get description() { return t("lib.theme.dracula.description"); },
    isLight: false,
    previewBg: "#1d1e29",
    previewPanel: "#252736",
    previewText: "#f8f8f2",
    previewAccent: "#bd93f9",
  },
  {
    id: "solarized-dark",
    label: "Solarized Dark",
    get description() { return t("lib.theme.solarized_dark.description"); },
    isLight: false,
    previewBg: "#002b36",
    previewPanel: "#073642",
    previewText: "#eee8d5",
    previewAccent: "#2aa198",
  },
  {
    id: "light",
    label: "Paper",
    get description() { return t("lib.theme.light.description"); },
    isLight: true,
    previewBg: "#ffffff",
    previewPanel: "#f5f6f8",
    previewText: "#111827",
    previewAccent: "#2f6feb",
  },
  {
    id: "sepia",
    label: "Sepia",
    get description() { return t("lib.theme.sepia.description"); },
    isLight: true,
    previewBg: "#f8f3e8",
    previewPanel: "#efe8d8",
    previewText: "#2c241b",
    previewAccent: "#a15c27",
  },
];

export function isLightTheme(theme: ThemeMode): boolean {
  return THEME_PRESETS.find((t) => t.id === theme)?.isLight ?? false;
}

export interface AccentPreset {
  id: string;
  label: string;
  dark: string;
  light: string;
}

export const ACCENT_PRESETS: AccentPreset[] = [
  { id: "blue", get label() { return t("lib.accent.blue"); }, dark: "#7aa2f7", light: "#2f6feb" },
  { id: "cyan", get label() { return t("lib.accent.cyan"); }, dark: "#7dcfff", light: "#0284c7" },
  { id: "violet", get label() { return t("lib.accent.violet"); }, dark: "#bb9af7", light: "#7c3aed" },
  { id: "green", get label() { return t("lib.accent.green"); }, dark: "#9ece6a", light: "#1f7a3e" },
  { id: "teal", get label() { return t("lib.accent.teal"); }, dark: "#73daca", light: "#0f766e" },
  { id: "amber", get label() { return t("lib.accent.amber"); }, dark: "#e0af68", light: "#b45309" },
  { id: "rose", get label() { return t("lib.accent.rose"); }, dark: "#f7768e", light: "#d9385a" },
];

export const MODULE_META: Record<PanelModuleId, { label: string; description: string }> = {
  files: {
    get label() { return t("lib.module.files.label"); },
    get description() { return t("lib.module.files.description"); },
  },
  tags: {
    get label() { return t("lib.module.tags.label"); },
    get description() { return t("lib.module.tags.description"); },
  },
  bookmarks: {
    get label() { return t("lib.module.bookmarks.label"); },
    get description() { return t("lib.module.bookmarks.description"); },
  },
  backlinks: {
    get label() { return t("lib.module.backlinks.label"); },
    get description() { return t("lib.module.backlinks.description"); },
  },
  outline: {
    get label() { return t("lib.module.outline.label"); },
    get description() { return t("lib.module.outline.description"); },
  },
  graph: {
    get label() { return t("lib.module.graph.label"); },
    get description() { return t("lib.module.graph.description"); },
  },
};

export const SHORTCUT_LABELS: Record<ShortcutActionId, string> = {
  get switcher() { return t("lib.shortcut.switcher"); },
  get commands() { return t("lib.shortcut.commands"); },
  get search() { return t("lib.shortcut.search"); },
  get togglePreview() { return t("lib.shortcut.togglePreview"); },
  get toggleLiveRaw() { return t("lib.shortcut.toggleLiveRaw"); },
  get toggleSplitView() { return t("lib.shortcut.toggleSplitView"); },
  get switchSplitFocus() { return t("lib.shortcut.switchSplitFocus"); },
  get openDailyNote() { return t("lib.shortcut.openDailyNote"); },
  get insertTemplate() { return t("lib.shortcut.insertTemplate"); },
  get graph() { return t("lib.shortcut.graph"); },
  get toggleLeftDock() { return t("lib.shortcut.toggleLeftDock"); },
  get toggleRightDock() { return t("lib.shortcut.toggleRightDock"); },
  get cycleFocus() { return t("lib.shortcut.cycleFocus"); },
  get newNote() { return t("lib.shortcut.newNote"); },
  get newFolder() { return t("lib.shortcut.newFolder"); },
  get renameNote() { return t("lib.shortcut.renameNote"); },
  get closeTab() { return t("lib.shortcut.closeTab"); },
  get nextTab() { return t("lib.shortcut.nextTab"); },
  get prevTab() { return t("lib.shortcut.prevTab"); },
  get pinTab() { return t("lib.shortcut.pinTab"); },
  get toggleBookmark() { return t("lib.shortcut.toggleBookmark"); },
  get historyBack() { return t("lib.shortcut.historyBack"); },
  get historyForward() { return t("lib.shortcut.historyForward"); },
  get toggleFullWidth() { return t("lib.shortcut.toggleFullWidth"); },
  get zenMode() { return t("lib.shortcut.zenMode"); },
  get focusMode() { return t("lib.shortcut.focusMode"); },
  get propertiesTable() { return t("lib.shortcut.propertiesTable"); },
  get openTasks() { return t("lib.shortcut.openTasks"); },
  get openKanban() { return t("lib.shortcut.openKanban"); },
  get openAgenda() { return t("lib.shortcut.openAgenda"); },
  get openVaultHealth() { return t("lib.shortcut.openVaultHealth"); },
  get openNoteHistory() { return t("lib.shortcut.openNoteHistory"); },
  get openSettings() { return t("lib.shortcut.openSettings"); },
  get shortcutsHelp() { return t("lib.shortcut.shortcutsHelp"); },
  get gitCommit() { return t("lib.shortcut.gitCommit"); },
  get quickCapture() { return t("lib.shortcut.quickCapture"); },
  get newCanvas() { return t("lib.shortcut.newCanvas"); },
  get openFlashcards() { return t("lib.shortcut.openFlashcards"); },
  get extractSelection() { return t("lib.shortcut.extractSelection"); },
  get openWritingStats() { return t("lib.shortcut.openWritingStats"); },
};

export const DEFAULT_SHORTCUTS: Record<ShortcutActionId, string> = {
  switcher: "Mod+P",
  commands: "Mod+K",
  search: "Mod+Shift+F",
  togglePreview: "Mod+E",
  toggleLiveRaw: "Mod+Shift+E",
  toggleSplitView: "Mod+Alt+\\",
  switchSplitFocus: "Mod+Shift+\\",
  openDailyNote: "Mod+Shift+D",
  insertTemplate: "Mod+Shift+T",
  graph: "Mod+G",
  toggleLeftDock: "Mod+B",
  toggleRightDock: "Mod+Shift+B",
  cycleFocus: "Mod+\\",
  newNote: "Mod+N",
  newFolder: "Mod+Shift+N",
  renameNote: "Mod+Shift+R",
  closeTab: "Mod+W",
  nextTab: "Mod+Shift+]",
  prevTab: "Mod+Shift+[",
  pinTab: "Mod+Alt+P",
  toggleBookmark: "Mod+Shift+M",
  historyBack: "Mod+[",
  historyForward: "Mod+]",
  toggleFullWidth: "Mod+Alt+W",
  zenMode: "Mod+Shift+Z",
  focusMode: "Mod+Shift+Y",
  propertiesTable: "Mod+Shift+P",
  openTasks: "Mod+Shift+A",
  openKanban: "Mod+Alt+J",
  openAgenda: "Mod+Alt+A",
  openVaultHealth: "Mod+Alt+Y",
  openNoteHistory: "Mod+Alt+G",
  openSettings: "Mod+,",
  shortcutsHelp: "Mod+/",
  gitCommit: "Mod+Shift+G",
  quickCapture: "Mod+Shift+Space",
  newCanvas: "Mod+Alt+N",
  openFlashcards: "Mod+Alt+F",
  extractSelection: "Mod+Alt+X",
  openWritingStats: "Mod+Alt+S",
};

export type EditorShortcutId =
  | "formatBold"
  | "formatItalic"
  | "formatStrike"
  | "formatHighlight"
  | "formatInlineCode"
  | "formatCodeBlock"
  | "insertTable"
  | "insertWikilink"
  | "insertCallout"
  | "insertChecklist"
  | "selectNextWord"
  | "selectAllOccurrences"
  | "addCursorAbove"
  | "addCursorBelow"
  | "deleteLine"
  | "moveLineUp"
  | "moveLineDown"
  | "copyLineUp"
  | "copyLineDown"
  | "followWikilink";

export const FORMATTING_SHORTCUT_IDS: EditorShortcutId[] = [
  "formatBold",
  "formatItalic",
  "formatStrike",
  "formatHighlight",
  "formatInlineCode",
  "formatCodeBlock",
  "insertTable",
  "insertWikilink",
  "insertCallout",
  "insertChecklist",
];

export const CURSOR_SHORTCUT_IDS: EditorShortcutId[] = [
  "selectNextWord",
  "selectAllOccurrences",
  "addCursorAbove",
  "addCursorBelow",
  "deleteLine",
  "moveLineUp",
  "moveLineDown",
  "copyLineUp",
  "copyLineDown",
  "followWikilink",
];

export const EDITOR_SHORTCUT_LABELS: Record<
  EditorShortcutId,
  { label: string; hint: string }
> = {
  formatBold: {
    get label() { return t("lib.editorShortcut.formatBold.label"); },
    get hint() { return t("lib.editorShortcut.formatBold.hint"); },
  },
  formatItalic: {
    get label() { return t("lib.editorShortcut.formatItalic.label"); },
    get hint() { return t("lib.editorShortcut.formatItalic.hint"); },
  },
  formatStrike: {
    get label() { return t("lib.editorShortcut.formatStrike.label"); },
    get hint() { return t("lib.editorShortcut.formatStrike.hint"); },
  },
  formatHighlight: {
    get label() { return t("lib.editorShortcut.formatHighlight.label"); },
    get hint() { return t("lib.editorShortcut.formatHighlight.hint"); },
  },
  formatInlineCode: {
    get label() { return t("lib.editorShortcut.formatInlineCode.label"); },
    get hint() { return t("lib.editorShortcut.formatInlineCode.hint"); },
  },
  formatCodeBlock: {
    get label() { return t("lib.editorShortcut.formatCodeBlock.label"); },
    get hint() { return t("lib.editorShortcut.formatCodeBlock.hint"); },
  },
  insertTable: {
    get label() { return t("lib.editorShortcut.insertTable.label"); },
    get hint() { return t("lib.editorShortcut.insertTable.hint"); },
  },
  insertWikilink: {
    get label() { return t("lib.editorShortcut.insertWikilink.label"); },
    get hint() { return t("lib.editorShortcut.insertWikilink.hint"); },
  },
  insertCallout: {
    get label() { return t("lib.editorShortcut.insertCallout.label"); },
    get hint() { return t("lib.editorShortcut.insertCallout.hint"); },
  },
  insertChecklist: {
    get label() { return t("lib.editorShortcut.insertChecklist.label"); },
    get hint() { return t("lib.editorShortcut.insertChecklist.hint"); },
  },
  selectNextWord: {
    get label() { return t("lib.editorShortcut.selectNextWord.label"); },
    get hint() { return t("lib.editorShortcut.selectNextWord.hint"); },
  },
  selectAllOccurrences: {
    get label() { return t("lib.editorShortcut.selectAllOccurrences.label"); },
    get hint() { return t("lib.editorShortcut.selectAllOccurrences.hint"); },
  },
  addCursorAbove: {
    get label() { return t("lib.editorShortcut.addCursorAbove.label"); },
    get hint() { return t("lib.editorShortcut.addCursorAbove.hint"); },
  },
  addCursorBelow: {
    get label() { return t("lib.editorShortcut.addCursorBelow.label"); },
    get hint() { return t("lib.editorShortcut.addCursorBelow.hint"); },
  },
  deleteLine: {
    get label() { return t("lib.editorShortcut.deleteLine.label"); },
    get hint() { return t("lib.editorShortcut.deleteLine.hint"); },
  },
  moveLineUp: {
    get label() { return t("lib.editorShortcut.moveLineUp.label"); },
    get hint() { return t("lib.editorShortcut.moveLineUp.hint"); },
  },
  moveLineDown: {
    get label() { return t("lib.editorShortcut.moveLineDown.label"); },
    get hint() { return t("lib.editorShortcut.moveLineDown.hint"); },
  },
  copyLineUp: {
    get label() { return t("lib.editorShortcut.copyLineUp.label"); },
    get hint() { return t("lib.editorShortcut.copyLineUp.hint"); },
  },
  copyLineDown: {
    get label() { return t("lib.editorShortcut.copyLineDown.label"); },
    get hint() { return t("lib.editorShortcut.copyLineDown.hint"); },
  },
  followWikilink: {
    get label() { return t("lib.editorShortcut.followWikilink.label"); },
    get hint() { return t("lib.editorShortcut.followWikilink.hint"); },
  },
};

export const DEFAULT_EDITOR_SHORTCUTS: Record<EditorShortcutId, string> = {
  formatBold: "Mod+Alt+B",
  formatItalic: "Mod+I",
  formatStrike: "Mod+Shift+X",
  formatHighlight: "Mod+Shift+H",
  formatInlineCode: "Mod+Shift+C",
  formatCodeBlock: "Mod+Alt+C",
  insertTable: "Mod+Alt+T",
  insertWikilink: "Mod+Alt+L",
  insertCallout: "Mod+Alt+Q",
  insertChecklist: "Mod+Alt+K",
  selectNextWord: "Mod+D",
  selectAllOccurrences: "Mod+Shift+L",
  addCursorAbove: "Mod+Alt+ArrowUp",
  addCursorBelow: "Mod+Alt+ArrowDown",
  deleteLine: "Mod+Shift+K",
  moveLineUp: "Alt+ArrowUp",
  moveLineDown: "Alt+ArrowDown",
  copyLineUp: "Shift+Alt+ArrowUp",
  copyLineDown: "Shift+Alt+ArrowDown",
  followWikilink: "Mod+Enter",
};

export interface CustomShortcutAction {
  id: string;
  name: string;
  shortcut: string;
  kind: "wrap" | "snippet";
  before: string;
  after: string;
}

export const NATIVE_SELECTION_TIPS: { label: string; combo: string }[] = [
  { get label() { return t("lib.nativeTip.tabNumber"); }, combo: "⌘1 – ⌘9" },
  { get label() { return t("lib.nativeTip.tabCycle"); }, combo: "⌃Tab / ⌃⇧Tab" },
  { get label() { return t("lib.nativeTip.0"); }, combo: "⌥⇧← / ⌥⇧→" },
  { get label() { return t("lib.nativeTip.1"); }, combo: "⌘⇧← / ⌘⇧→" },
  { get label() { return t("lib.nativeTip.2"); }, combo: "⌥⌫" },
  { get label() { return t("lib.nativeTip.3"); }, combo: "⌘⌫" },
  { get label() { return t("lib.nativeTip.4"); }, combo: "⌘ + Clique" },
  { get label() { return t("lib.nativeTip.5"); }, combo: "Esc" },
  { get label() { return t("lib.nativeTip.pastePlain"); }, combo: "⌘⇧V" },
];

export interface AppSettings {
  theme: ThemeMode;
  accent: string;
  fontSize: number;
  lineHeight: number;
  fontFamily: EditorFontFamily;
  editorMaxWidth: number;
  editorFullWidth: boolean;
  defaultMode: EditorMode;
  editorKeymap: "default" | "vim" | "emacs";
  highlightActiveLine: boolean;
  focusMode: boolean;
  codeWordWrap: boolean;
  smartPaste: boolean;
  showStatusBar: boolean;
  autoSaveMs: number;
  attachmentsFolder: string;
  templatesFolder: string;
  dailyNotesFolder: string;
  dailyNoteTemplate: string;
  shortcuts: Record<ShortcutActionId, string>;
  editorShortcuts: Record<EditorShortcutId, string>;
  customShortcuts: CustomShortcutAction[];
  leftDock: DockConfig;
  rightDock: DockConfig;
  language: Language;
  cloudSync: CloudSyncConfig;
  gitSync: GitSyncConfig;
  quickCaptureEnabled: boolean;
  quickCaptureShortcut: string;
  quickCaptureTarget: "daily" | "inbox";
  quickCaptureInboxPath: string;
  quickCaptureTimestamp: boolean;
  dailyWordGoal: number;
  noteWordGoal: number;
  showWordGoalInStatusBar: boolean;
}

export const DEFAULT_CLOUD_SYNC: CloudSyncConfig = {
  cloudSafeMode: true,
  cloudAutoSaveMs: 900,
  watchExternalChanges: true,
};

export const DEFAULT_GIT_SYNC: GitSyncConfig = {
  schedule: "off",
  intervalMinutes: 60,
  dailyTime: "21:00",
  weeklyDay: 0,
  weeklyTime: "20:00",
  pullBeforePush: true,
  commitTemplate: "vault backup: {{date}} {{time}}",
  defaultBranch: "main",
  profile: null,
};

export const DEFAULT_SETTINGS: AppSettings = {
  theme: "dark",
  accent: "blue",
  fontSize: 15.5,
  lineHeight: 1.72,
  fontFamily: "sans",
  editorMaxWidth: 920,
  editorFullWidth: false,
  defaultMode: "live",
  editorKeymap: "default",
  highlightActiveLine: true,
  focusMode: false,
  codeWordWrap: true,
  smartPaste: true,
  showStatusBar: true,
  autoSaveMs: 320,
  attachmentsFolder: "assets",
  templatesFolder: "99 - Templates",
  dailyNotesFolder: "Daily Notes",
  dailyNoteTemplate: "",
  shortcuts: { ...DEFAULT_SHORTCUTS },
  editorShortcuts: { ...DEFAULT_EDITOR_SHORTCUTS },
  customShortcuts: [],
  leftDock: {
    visible: true,
    mode: "tabs",
    width: 244,
    modules: ["files", "tags", "bookmarks"],
    activeTab: "files",
    collapsed: [],
    sectionWeights: {},
  },
  rightDock: {
    visible: true,
    mode: "stacked",
    width: 276,
    modules: ["backlinks", "outline", "graph"],
    activeTab: "backlinks",
    collapsed: [],
    sectionWeights: { backlinks: 1, outline: 1, graph: 1.35 },
  },
  language: DEFAULT_LANGUAGE,
  cloudSync: { ...DEFAULT_CLOUD_SYNC },
  gitSync: { ...DEFAULT_GIT_SYNC },
  quickCaptureEnabled: true,
  quickCaptureShortcut: "Cmd+Shift+Space",
  quickCaptureTarget: "daily",
  quickCaptureInboxPath: "Inbox.md",
  quickCaptureTimestamp: true,
  dailyWordGoal: 500,
  noteWordGoal: 0,
  showWordGoalInStatusBar: true,
};

const STORAGE_KEY = "monomd-settings-v1";

export function mergeSettings(parsed: Partial<AppSettings> | null | undefined): AppSettings {
  if (!parsed) return structuredClone(DEFAULT_SETTINGS);
  const customShortcuts = Array.isArray(parsed.customShortcuts)
    ? parsed.customShortcuts.filter(
        (c): c is CustomShortcutAction =>
          Boolean(c) &&
          typeof c.id === "string" &&
          typeof c.name === "string" &&
          typeof c.shortcut === "string" &&
          (c.kind === "wrap" || c.kind === "snippet") &&
          typeof c.before === "string" &&
          typeof c.after === "string"
      )
    : [];
  return {
    ...DEFAULT_SETTINGS,
    ...parsed,
    shortcuts: {
      ...DEFAULT_SHORTCUTS,
      ...(parsed.shortcuts || {}),
    },
    editorShortcuts: {
      ...DEFAULT_EDITOR_SHORTCUTS,
      ...(parsed.editorShortcuts || {}),
    },
    customShortcuts,
    language: isLanguage(parsed.language) ? parsed.language : DEFAULT_LANGUAGE,
    leftDock: {
      ...DEFAULT_SETTINGS.leftDock,
      ...(parsed.leftDock || {}),
      sectionWeights: {
        ...DEFAULT_SETTINGS.leftDock.sectionWeights,
        ...(parsed.leftDock?.sectionWeights || {}),
      },
    },
    rightDock: {
      ...DEFAULT_SETTINGS.rightDock,
      ...(parsed.rightDock || {}),
      sectionWeights: {
        ...DEFAULT_SETTINGS.rightDock.sectionWeights,
        ...(parsed.rightDock?.sectionWeights || {}),
      },
    },
    cloudSync: {
      ...DEFAULT_CLOUD_SYNC,
      ...(parsed.cloudSync || {}),
    },
    gitSync: {
      ...DEFAULT_GIT_SYNC,
      ...(parsed.gitSync || {}),
    },
  };
}

export function loadSettings(): AppSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return structuredClone(DEFAULT_SETTINGS);
    const parsed = JSON.parse(raw) as Partial<AppSettings>;
    return mergeSettings(parsed);
  } catch {
    return structuredClone(DEFAULT_SETTINGS);
  }
}

export function saveSettings(settings: AppSettings): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
  }
}

export interface VaultWorkspaceState {
  openTabs: string[];
  pinnedTabs?: string[];
  bookmarks?: string[];
  bookmarkGroups?: BookmarkGroup[];
  bookmarkItems?: BookmarkItem[];
  recentNotes?: string[];
  activePath: string | null;
  expandedDirs: string[];
  editorMode?: EditorMode;
  foldedHeadings?: Record<string, number[]>;
  splitOpen?: boolean;
  splitPath?: string | null;
  splitMode?: EditorMode;
  splitRatio?: number;
  lastGitSyncAt?: string | null;
  gitSyncHistory?: GitSyncLogEntry[];
  savedAt?: number;
}

const WORKSPACE_STORAGE_PREFIX = STORAGE_KEYS.workspacePrefix;

function sanitizeBookmarkGroups(raw: unknown): BookmarkGroup[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const groups: BookmarkGroup[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const g = item as Partial<BookmarkGroup>;
    if (typeof g.id === "string" && typeof g.name === "string" && g.id.trim()) {
      groups.push({
        id: g.id,
        name: g.name,
        collapsed: Boolean(g.collapsed),
      });
    }
  }
  return groups.length > 0 ? groups : undefined;
}

function sanitizeBookmarkItems(raw: unknown): BookmarkItem[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const validKinds = new Set(["note", "heading", "search", "snippet"]);
  const items: BookmarkItem[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== "object") continue;
    const b = entry as Partial<BookmarkItem>;
    if (
      typeof b.id === "string" &&
      typeof b.kind === "string" &&
      validKinds.has(b.kind) &&
      typeof b.title === "string" &&
      typeof b.groupId === "string"
    ) {
      items.push({
        id: b.id,
        kind: b.kind as BookmarkItem["kind"],
        title: b.title,
        groupId: b.groupId,
        path: typeof b.path === "string" ? b.path : undefined,
        heading: typeof b.heading === "string" ? b.heading : undefined,
        line: typeof b.line === "number" ? b.line : undefined,
        query: typeof b.query === "string" ? b.query : undefined,
        snippet: typeof b.snippet === "string" ? b.snippet : undefined,
        createdAt: typeof b.createdAt === "number" ? b.createdAt : Date.now(),
      });
    }
  }
  return items;
}

function sanitizeWorkspaceState(raw: unknown): VaultWorkspaceState | null {
  if (!raw || typeof raw !== "object") return null;
  const parsed = raw as Partial<VaultWorkspaceState>;
  const validMode =
    parsed.editorMode === "live" ||
    parsed.editorMode === "raw" ||
    parsed.editorMode === "preview"
      ? parsed.editorMode
      : undefined;
  const foldedHeadings: Record<string, number[]> = {};
  if (parsed.foldedHeadings && typeof parsed.foldedHeadings === "object") {
    for (const [k, v] of Object.entries(parsed.foldedHeadings)) {
      if (Array.isArray(v)) {
        foldedHeadings[k] = v.filter((n): n is number => typeof n === "number");
      }
    }
  }
  return {
    openTabs: Array.isArray(parsed.openTabs)
      ? parsed.openTabs.filter((p): p is string => typeof p === "string")
      : [],
    pinnedTabs: Array.isArray(parsed.pinnedTabs)
      ? parsed.pinnedTabs.filter((p): p is string => typeof p === "string")
      : [],
    bookmarks: Array.isArray(parsed.bookmarks)
      ? parsed.bookmarks.filter((p): p is string => typeof p === "string")
      : [],
    bookmarkGroups: sanitizeBookmarkGroups(parsed.bookmarkGroups),
    bookmarkItems: sanitizeBookmarkItems(parsed.bookmarkItems),
    recentNotes: Array.isArray(parsed.recentNotes)
      ? parsed.recentNotes.filter((p): p is string => typeof p === "string").slice(0, 20)
      : [],
    activePath: typeof parsed.activePath === "string" ? parsed.activePath : null,
    expandedDirs: Array.isArray(parsed.expandedDirs)
      ? parsed.expandedDirs.filter((p): p is string => typeof p === "string")
      : [],
    editorMode: validMode,
    foldedHeadings,
    splitOpen: typeof parsed.splitOpen === "boolean" ? parsed.splitOpen : false,
    splitPath: typeof parsed.splitPath === "string" ? parsed.splitPath : null,
    splitMode:
      parsed.splitMode === "live" ||
      parsed.splitMode === "raw" ||
      parsed.splitMode === "preview"
        ? parsed.splitMode
        : undefined,
    splitRatio:
      typeof parsed.splitRatio === "number" &&
      parsed.splitRatio >= 0.2 &&
      parsed.splitRatio <= 0.8
        ? parsed.splitRatio
        : 0.5,
    lastGitSyncAt:
      typeof parsed.lastGitSyncAt === "string" ? parsed.lastGitSyncAt : null,
    gitSyncHistory: Array.isArray(parsed.gitSyncHistory)
      ? parsed.gitSyncHistory.slice(0, 15)
      : [],
    savedAt: typeof parsed.savedAt === "number" ? parsed.savedAt : undefined,
  };
}

export function loadWorkspaceState(vaultPath: string): VaultWorkspaceState | null {
  if (!vaultPath) return null;
  try {
    const raw = localStorage.getItem(WORKSPACE_STORAGE_PREFIX + vaultPath);
    if (!raw) return null;
    return sanitizeWorkspaceState(JSON.parse(raw));
  } catch {
    return null;
  }
}

export interface PersistedAppBundle {
  version: 1;
  lastVaultPath: string | null;
  settings: AppSettings;
  workspaces: Record<string, VaultWorkspaceState>;
}

export function parsePersistedBundle(raw: string | null): PersistedAppBundle | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<PersistedAppBundle>;
    const workspaces: Record<string, VaultWorkspaceState> = {};
    if (parsed.workspaces && typeof parsed.workspaces === "object") {
      for (const [k, ws] of Object.entries(parsed.workspaces)) {
        const sanitized = sanitizeWorkspaceState(ws);
        if (sanitized) workspaces[k] = sanitized;
      }
    }
    return {
      version: 1,
      lastVaultPath: typeof parsed.lastVaultPath === "string" ? parsed.lastVaultPath : null,
      settings: mergeSettings(parsed.settings),
      workspaces,
    };
  } catch {
    return null;
  }
}

export function saveWorkspaceState(vaultPath: string, state: VaultWorkspaceState): void {
  if (!vaultPath) return;
  try {
    localStorage.setItem(WORKSPACE_STORAGE_PREFIX + vaultPath, JSON.stringify(state));
  } catch {
  }
}

export function formatShortcut(combo: string): string {
  if (!combo) return "";
  return combo
    .split("+")
    .map((part) => {
      switch (part) {
        case "Mod":
          return "⌘";
        case "Shift":
          return "⇧";
        case "Alt":
          return "⌥";
        case "Ctrl":
          return "⌃";
        case "ArrowUp":
          return "↑";
        case "ArrowDown":
          return "↓";
        case "ArrowLeft":
          return "←";
        case "ArrowRight":
          return "→";
        case "Enter":
          return "↵";
        default:
          return part.length === 1 ? part.toUpperCase() : part;
      }
    })
    .join("");
}

export function toCodeMirrorKey(combo: string): string {
  const parts = combo.split("+");
  const key = parts[parts.length - 1];
  const cmKey = key.length === 1 ? key.toLowerCase() : key;
  return [...parts.slice(0, -1), cmKey].join("-");
}

const CODE_TO_KEY: Record<string, string> = {
  Backslash: "\\",
  BracketLeft: "[",
  BracketRight: "]",
  Comma: ",",
  Period: ".",
  Slash: "/",
  Minus: "-",
  Equal: "=",
  Semicolon: ";",
  Quote: "'",
  Backquote: "`",
  Space: "Space",
};

function normalizeEventKey(e: KeyboardEvent): string {
  const code = e.code || "";
  if (e.altKey || e.shiftKey || e.key === "Dead" || e.key === "Unidentified") {
    if (CODE_TO_KEY[code]) {
      return CODE_TO_KEY[code];
    }
    if (e.altKey || e.key === "Dead" || e.key === "Unidentified") {
      if (code.startsWith("Key") && code.length === 4) {
        return code.slice(3).toUpperCase();
      }
      if (code.startsWith("Digit") && code.length === 6) {
        return code.slice(5);
      }
    }
  }
  const key = e.key;
  if (key === " ") return "Space";
  if (key.length === 1) return key.toUpperCase();
  return key;
}

export function eventToShortcut(e: KeyboardEvent): string | null {
  const key = e.key;
  if (["Meta", "Control", "Shift", "Alt"].includes(key)) return null;

  const parts: string[] = [];
  if (e.metaKey || e.ctrlKey) parts.push("Mod");
  if (e.shiftKey) parts.push("Shift");
  if (e.altKey) parts.push("Alt");

  parts.push(normalizeEventKey(e));
  return parts.join("+");
}

const IS_MAC_PLATFORM =
  typeof navigator === "undefined" ||
  /mac|iphone|ipad|ipod/i.test(navigator.platform || navigator.userAgent || "");

export function matchesShortcut(e: KeyboardEvent, combo: string): boolean {
  if (!combo) return false;
  const parts = combo.split("+");
  const needMod = parts.includes("Mod");
  const needShift = parts.includes("Shift");
  const needAlt = parts.includes("Alt");
  const targetKey = parts[parts.length - 1].toLowerCase();

  // On macOS, Mod is strictly Cmd (never Ctrl) so Vim/Emacs Ctrl+* bindings work cleanly.
  const hasMod = IS_MAC_PLATFORM ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
  if (IS_MAC_PLATFORM && !needMod && e.ctrlKey) return false;
  if (!IS_MAC_PLATFORM && !needMod && e.metaKey) return false;
  if (hasMod !== needMod) return false;
  if (e.shiftKey !== needShift) return false;
  if (e.altKey !== needAlt) return false;

  if (e.key.toLowerCase() === targetKey) return true;
  const normalized = normalizeEventKey(e).toLowerCase();
  return normalized === targetKey;
}
