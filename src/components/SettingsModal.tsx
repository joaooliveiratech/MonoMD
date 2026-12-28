import { useEffect, useMemo, useState } from "react";
import {
  Cloud,
  Edit3,
  GitBranch,
  Keyboard,
  LayoutPanelLeft,
  Palette,
  Plus,
  RotateCcw,
  Search,
  Sliders,
  Sparkles,
  TextCursorInput,
  Trash2,
  X,
} from "lucide-react";
import { CloudSettingsTab, GitSettingsTab } from "./SyncSettingsTabs";
import {
  ACCENT_PRESETS,
  AppSettings,
  CURSOR_SHORTCUT_IDS,
  CustomShortcutAction,
  DEFAULT_EDITOR_SHORTCUTS,
  DEFAULT_SETTINGS,
  DEFAULT_SHORTCUTS,
  DockSide,
  EDITOR_SHORTCUT_LABELS,
  EditorShortcutId,
  eventToShortcut,
  formatShortcut,
  FORMATTING_SHORTCUT_IDS,
  isLightTheme,
  MODULE_META,
  NATIVE_SELECTION_TIPS,
  PanelModuleId,
  SHORTCUT_LABELS,
  ShortcutActionId,
  THEME_PRESETS,
} from "../lib/settings";
import { LANGUAGES, t, useLanguage } from "../i18n";
import type { EditorFontFamily, EditorMode, GitStatus, GitSyncLogEntry, NoteMeta } from "../types";

export type SettingsTab =
  | "appearance"
  | "editor"
  | "cloud"
  | "git"
  | "formatting"
  | "shortcuts"
  | "editorShortcuts"
  | "layout";

const ALL_MODULES: PanelModuleId[] = [
  "files",
  "tags",
  "bookmarks",
  "backlinks",
  "outline",
  "graph",
];
const SHORTCUT_IDS = Object.keys(SHORTCUT_LABELS) as ShortcutActionId[];
const ALL_EDITOR_SHORTCUT_IDS = Object.keys(EDITOR_SHORTCUT_LABELS) as EditorShortcutId[];

const getQuickCustomPresets = (): Omit<CustomShortcutAction, "id" | "shortcut">[] => [
  {
    name: t("settings.preset.sqlBlock"),
    kind: "wrap",
    before: "```sql\n",
    after: "\n```",
  },
  {
    name: t("settings.preset.tsBlock"),
    kind: "wrap",
    before: "```typescript\n",
    after: "\n```",
  },
  {
    name: t("settings.preset.table"),
    kind: "snippet",
    before: t("settings.tableCols"),
    after: "",
  },
  {
    name: t("settings.preset.callout"),
    kind: "wrap",
    before: "> [!WARNING]\n> ",
    after: "\n",
  },
  {
    name: t("settings.preset.collapsible"),
    kind: "snippet",
    before: "<details>\n<summary>$CURSOR</summary>\n\n$SELECTION\n</details>\n",
    after: "",
  },
];

interface SettingsModalProps {
  settings: AppSettings;
  vaultPath: string;
  lastGitSyncAt: string | null;
  gitSyncHistory: GitSyncLogEntry[];
  initialTab?: SettingsTab;
  templateNotes?: NoteMeta[];
  onChange: (updater: (prev: AppSettings) => AppSettings) => void;
  onAssignModuleLocation: (mod: PanelModuleId, location: DockSide | "hidden") => void;
  onSwitchVaultPath: (newVaultPath: string) => Promise<void>;
  onVaultRenamed: (oldPath: string, newPath: string) => Promise<void>;
  onVaultDeleted: (deletedPath: string) => Promise<void>;
  onPickFolder: () => Promise<void>;
  onOpenCommitModal: () => void;
  onGitStatusUpdated: (status: GitStatus) => void;
  onRecordGitSyncLog: (entry: Omit<GitSyncLogEntry, "id" | "timestamp">) => void;
  onClearGitSyncHistory: () => void;
  onAfterGitPull: () => Promise<void>;
  onClose: () => void;
}

export function SettingsModal({
  settings,
  vaultPath,
  lastGitSyncAt,
  gitSyncHistory,
  initialTab = "appearance",
  templateNotes = [],
  onChange,
  onAssignModuleLocation,
  onSwitchVaultPath,
  onVaultRenamed,
  onVaultDeleted,
  onPickFolder,
  onOpenCommitModal,
  onGitStatusUpdated,
  onRecordGitSyncLog,
  onClearGitSyncHistory,
  onAfterGitPull,
  onClose,
}: SettingsModalProps) {
  useLanguage();
  const [tab, setTab] = useState<SettingsTab>(initialTab);
  const [shortcutFilter, setShortcutFilter] = useState("");
  const [recordingApp, setRecordingApp] = useState<ShortcutActionId | null>(null);
  const [recordingEditor, setRecordingEditor] = useState<EditorShortcutId | null>(null);
  const [recordingCustomId, setRecordingCustomId] = useState<string | null>(null);
  const [recordingDraft, setRecordingDraft] = useState(false);
  const [conflictMsg, setConflictMsg] = useState<string | null>(null);

  const [showCustomForm, setShowCustomForm] = useState(false);
  const [editingCustomId, setEditingCustomId] = useState<string | null>(null);
  const [draftName, setDraftName] = useState("");
  const [draftShortcut, setDraftShortcut] = useState("");
  const [draftKind, setDraftKind] = useState<"wrap" | "snippet">("wrap");
  const [draftBefore, setDraftBefore] = useState("");
  const [draftAfter, setDraftAfter] = useState("");

  const findConflictLabel = (
    combo: string,
    ignore?: { app?: ShortcutActionId; editor?: EditorShortcutId; custom?: string }
  ): string | null => {
    if (!combo) return null;
    const appHit = SHORTCUT_IDS.find(
      (id) => id !== ignore?.app && settings.shortcuts[id] === combo
    );
    if (appHit) return SHORTCUT_LABELS[appHit];

    const editorHit = ALL_EDITOR_SHORTCUT_IDS.find(
      (id) => id !== ignore?.editor && settings.editorShortcuts[id] === combo
    );
    if (editorHit) return EDITOR_SHORTCUT_LABELS[editorHit].label;

    const customHit = settings.customShortcuts.find(
      (c) => c.id !== ignore?.custom && c.shortcut === combo
    );
    if (customHit) return customHit.name;

    return null;
  };

  useEffect(() => {
    const isRecordingAny = Boolean(
      recordingApp || recordingEditor || recordingCustomId || recordingDraft
    );

    const onKeyDown = (e: KeyboardEvent) => {
      if (isRecordingAny) {
        e.preventDefault();
        e.stopPropagation();
        if (e.key === "Escape") {
          setRecordingApp(null);
          setRecordingEditor(null);
          setRecordingCustomId(null);
          setRecordingDraft(false);
          setConflictMsg(null);
          return;
        }
        if (
          (e.key === "Backspace" || e.key === "Delete") &&
          !e.metaKey &&
          !e.ctrlKey &&
          !e.altKey &&
          !e.shiftKey
        ) {
          if (recordingApp) {
            onChange((prev) => ({
              ...prev,
              shortcuts: { ...prev.shortcuts, [recordingApp]: "" },
            }));
            setRecordingApp(null);
          } else if (recordingEditor) {
            onChange((prev) => ({
              ...prev,
              editorShortcuts: { ...prev.editorShortcuts, [recordingEditor]: "" },
            }));
            setRecordingEditor(null);
          } else if (recordingCustomId) {
            onChange((prev) => ({
              ...prev,
              customShortcuts: prev.customShortcuts.map((c) =>
                c.id === recordingCustomId ? { ...c, shortcut: "" } : c
              ),
            }));
            setRecordingCustomId(null);
          } else if (recordingDraft) {
            setDraftShortcut("");
            setRecordingDraft(false);
          }
          setConflictMsg(null);
          return;
        }
        const combo = eventToShortcut(e);
        if (!combo) return;

        if (recordingApp) {
          const conflict = findConflictLabel(combo, { app: recordingApp });
          if (conflict) {
            setConflictMsg(t("settings.conflict", { shortcut: formatShortcut(combo), label: conflict }));
            return;
          }
          onChange((prev) => ({
            ...prev,
            shortcuts: { ...prev.shortcuts, [recordingApp]: combo },
          }));
          setRecordingApp(null);
          setConflictMsg(null);
          return;
        }

        if (recordingEditor) {
          const conflict = findConflictLabel(combo, { editor: recordingEditor });
          if (conflict) {
            setConflictMsg(t("settings.conflict", { shortcut: formatShortcut(combo), label: conflict }));
            return;
          }
          onChange((prev) => ({
            ...prev,
            editorShortcuts: { ...prev.editorShortcuts, [recordingEditor]: combo },
          }));
          setRecordingEditor(null);
          setConflictMsg(null);
          return;
        }

        if (recordingCustomId) {
          const conflict = findConflictLabel(combo, { custom: recordingCustomId });
          if (conflict) {
            setConflictMsg(t("settings.conflict", { shortcut: formatShortcut(combo), label: conflict }));
            return;
          }
          onChange((prev) => ({
            ...prev,
            customShortcuts: prev.customShortcuts.map((c) =>
              c.id === recordingCustomId ? { ...c, shortcut: combo } : c
            ),
          }));
          setRecordingCustomId(null);
          setConflictMsg(null);
          return;
        }

        if (recordingDraft) {
          const conflict = findConflictLabel(combo, {
            custom: editingCustomId ?? undefined,
          });
          if (conflict) {
            setConflictMsg(t("settings.conflict", { shortcut: formatShortcut(combo), label: conflict }));
            return;
          }
          setDraftShortcut(combo);
          setRecordingDraft(false);
          setConflictMsg(null);
          return;
        }
      }

      if (e.key === "Escape") {
        if (e.defaultPrevented) return;
        e.preventDefault();
        if (showCustomForm) {
          setShowCustomForm(false);
          setEditingCustomId(null);
          setConflictMsg(null);
        } else {
          onClose();
        }
      }
    };

    window.addEventListener("keydown", onKeyDown, isRecordingAny);
    return () => window.removeEventListener("keydown", onKeyDown, isRecordingAny);
  }, [
    recordingApp,
    recordingEditor,
    recordingCustomId,
    recordingDraft,
    editingCustomId,
    showCustomForm,
    settings.shortcuts,
    settings.editorShortcuts,
    settings.customShortcuts,
    onChange,
    onClose,
  ]);

  const stopAllRecording = () => {
    setRecordingApp(null);
    setRecordingEditor(null);
    setRecordingCustomId(null);
    setRecordingDraft(false);
    setConflictMsg(null);
  };

  const openNewCustomForm = (preset?: Omit<CustomShortcutAction, "id" | "shortcut">) => {
    stopAllRecording();
    setEditingCustomId(null);
    setDraftName(preset?.name ?? "");
    setDraftShortcut("");
    setDraftKind(preset?.kind ?? "wrap");
    setDraftBefore(preset?.before ?? "");
    setDraftAfter(preset?.after ?? "");
    setShowCustomForm(true);
  };

  const openEditCustomForm = (item: CustomShortcutAction) => {
    stopAllRecording();
    setEditingCustomId(item.id);
    setDraftName(item.name);
    setDraftShortcut(item.shortcut);
    setDraftKind(item.kind);
    setDraftBefore(item.before);
    setDraftAfter(item.after);
    setShowCustomForm(true);
  };

  const saveCustomShortcut = () => {
    const cleanName = draftName.trim();
    if (!cleanName || !draftBefore) {
      setConflictMsg(t("settings.fillNameContent"));
      return;
    }
    if (draftShortcut) {
      const conflict = findConflictLabel(draftShortcut, {
        custom: editingCustomId ?? undefined,
      });
      if (conflict) {
        setConflictMsg(t("settings.conflict", { shortcut: formatShortcut(draftShortcut), label: conflict }));
        return;
      }
    }
    const payload: CustomShortcutAction = {
      id: editingCustomId || `custom-${Date.now()}`,
      name: cleanName,
      shortcut: draftShortcut,
      kind: draftKind,
      before: draftBefore,
      after: draftKind === "wrap" ? draftAfter : "",
    };
    onChange((prev) => ({
      ...prev,
      customShortcuts: editingCustomId
        ? prev.customShortcuts.map((c) => (c.id === editingCustomId ? payload : c))
        : [...prev.customShortcuts, payload],
    }));
    setShowCustomForm(false);
    setEditingCustomId(null);
    setConflictMsg(null);
  };

  const deleteCustomShortcut = (id: string) => {
    onChange((prev) => ({
      ...prev,
      customShortcuts: prev.customShortcuts.filter((c) => c.id !== id),
    }));
  };

  const getModuleLocation = (mod: PanelModuleId): DockSide | "hidden" => {
    if (settings.leftDock.modules.includes(mod)) return "left";
    if (settings.rightDock.modules.includes(mod)) return "right";
    return "hidden";
  };

  const lightMode = isLightTheme(settings.theme);
  const q = shortcutFilter.trim().toLowerCase();
  const filteredAppShortcuts = useMemo(
    () =>
      SHORTCUT_IDS.filter(
        (id) => !q || SHORTCUT_LABELS[id].toLowerCase().includes(q)
      ),
    [q, settings.language]
  );
  const filteredFormatShortcuts = useMemo(
    () =>
      FORMATTING_SHORTCUT_IDS.filter(
        (id) =>
          !q ||
          EDITOR_SHORTCUT_LABELS[id].label.toLowerCase().includes(q) ||
          EDITOR_SHORTCUT_LABELS[id].hint.toLowerCase().includes(q)
      ),
    [q, settings.language]
  );
  const filteredCursorShortcuts = useMemo(
    () =>
      CURSOR_SHORTCUT_IDS.filter(
        (id) =>
          !q ||
          EDITOR_SHORTCUT_LABELS[id].label.toLowerCase().includes(q) ||
          EDITOR_SHORTCUT_LABELS[id].hint.toLowerCase().includes(q)
      ),
    [q, settings.language]
  );

  const switchTab = (next: SettingsTab) => {
    setTab(next);
    setShortcutFilter("");
    stopAllRecording();
  };

  return (
    <div className="modal-backdrop settings-backdrop" onMouseDown={onClose}>
      <div
        className="settings-modal"
        role="dialog"
        aria-modal="true"
        aria-label={t("app.status.config")}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="settings-sidebar">
          <div className="settings-brand">MonoMD</div>

          <div className="settings-nav-section">{t("settings.sec.prefs")}</div>
          <button
            className={`settings-nav-btn ${tab === "appearance" ? "active" : ""}`}
            onClick={() => switchTab("appearance")}
          >
            <Palette size={14} />
            <span>{t("settings.nav.appearance")}</span>
          </button>
          <button
            className={`settings-nav-btn ${tab === "editor" ? "active" : ""}`}
            onClick={() => switchTab("editor")}
          >
            <Sliders size={14} />
            <span>{t("settings.nav.editor")}</span>
          </button>
          <button
            className={`settings-nav-btn ${tab === "layout" ? "active" : ""}`}
            onClick={() => switchTab("layout")}
          >
            <LayoutPanelLeft size={14} />
            <span>{t("settings.nav.layout")}</span>
          </button>

          <div className="settings-nav-section" style={{ marginTop: 12 }}>
            {t("settings.sec.sync")}
          </div>
          <button
            className={`settings-nav-btn ${tab === "cloud" ? "active" : ""}`}
            onClick={() => switchTab("cloud")}
          >
            <Cloud size={14} />
            <span>{t("settings.nav.cloud")}</span>
          </button>
          <button
            className={`settings-nav-btn ${tab === "git" ? "active" : ""}`}
            onClick={() => switchTab("git")}
          >
            <GitBranch size={14} />
            <span>{t("settings.nav.git")}</span>
          </button>

          <div className="settings-nav-section" style={{ marginTop: 12 }}>
            {t("settings.sec.shortcuts")}
          </div>
          <button
            className={`settings-nav-btn ${tab === "formatting" ? "active" : ""}`}
            onClick={() => switchTab("formatting")}
          >
            <Sparkles size={14} />
            <span>{t("settings.nav.formatting")}</span>
          </button>
          <button
            className={`settings-nav-btn ${tab === "shortcuts" ? "active" : ""}`}
            onClick={() => switchTab("shortcuts")}
          >
            <Keyboard size={14} />
            <span>{t("settings.nav.shortcuts")}</span>
          </button>
          <button
            className={`settings-nav-btn ${tab === "editorShortcuts" ? "active" : ""}`}
            onClick={() => switchTab("editorShortcuts")}
          >
            <TextCursorInput size={14} />
            <span>{t("settings.nav.editorShortcuts")}</span>
          </button>
        </div>

        <div className="settings-content">
          <div className="settings-header">
            <h3>
              {tab === "appearance" && t("settings.nav.appearance")}
              {tab === "editor" && t("settings.h.editor")}
              {tab === "cloud" && t("settings.h.cloud")}
              {tab === "git" && t("settings.h.git")}
              {tab === "formatting" && t("settings.h.formatting")}
              {tab === "shortcuts" && t("settings.nav.shortcuts")}
              {tab === "editorShortcuts" && t("settings.h.editorShortcuts")}
              {tab === "layout" && t("settings.nav.layout")}
            </h3>
            <button className="icon-btn" onClick={onClose} title={t("settings.close")}>
              <X size={15} />
            </button>
          </div>

          <div className="settings-body">
            {tab === "cloud" && (
              <CloudSettingsTab
                vaultPath={vaultPath}
                settings={settings}
                onChange={onChange}
                onSwitchVaultPath={onSwitchVaultPath}
                onVaultRenamed={onVaultRenamed}
                onVaultDeleted={onVaultDeleted}
                onPickFolder={onPickFolder}
              />
            )}

            {tab === "git" && (
              <GitSettingsTab
                vaultPath={vaultPath}
                settings={settings}
                lastGitSyncAt={lastGitSyncAt}
                syncHistory={gitSyncHistory}
                onChange={onChange}
                onOpenCommitModal={() => {
                  onClose();
                  onOpenCommitModal();
                }}
                onGitStatusUpdated={onGitStatusUpdated}
                onRecordSyncLog={onRecordGitSyncLog}
                onClearSyncHistory={onClearGitSyncHistory}
                onAfterPull={onAfterGitPull}
              />
            )}

            {tab === "appearance" && (
              <div className="settings-group">
                <div className="setting-row">
                  <div>
                    <div className="setting-title">{t("settings.lang.title")}</div>
                    <div className="setting-sub">{t("settings.lang.sub")}</div>
                  </div>
                  <div className="segmented-inline">
                    {LANGUAGES.map((l) => (
                      <button
                        key={l.id}
                        className={settings.language === l.id ? "active" : ""}
                        onClick={() => onChange((p) => ({ ...p, language: l.id }))}
                      >
                        {l.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <div className="setting-title">{t("settings.theme.title")}</div>
                  <div className="setting-sub">
                    {t("settings.theme.sub")}
                  </div>
                  <div className="theme-grid">
                    {THEME_PRESETS.map((preset) => (
                      <button
                        key={preset.id}
                        className={`theme-card ${settings.theme === preset.id ? "active" : ""}`}
                        onClick={() => onChange((p) => ({ ...p, theme: preset.id }))}
                      >
                        <div className="theme-preview">
                          <div
                            className="theme-preview-side"
                            style={{ background: preset.previewPanel }}
                          >
                            <span
                              className="theme-preview-bar"
                              style={{ background: preset.previewText, width: "75%" }}
                            />
                            <span
                              className="theme-preview-bar"
                              style={{ background: preset.previewAccent, width: "55%" }}
                            />
                            <span
                              className="theme-preview-bar"
                              style={{ background: preset.previewText, width: "65%" }}
                            />
                          </div>
                          <div
                            className="theme-preview-main"
                            style={{ background: preset.previewBg }}
                          >
                            <span
                              className="theme-preview-bar"
                              style={{ background: preset.previewAccent, width: "52%", height: 5 }}
                            />
                            <span
                              className="theme-preview-bar"
                              style={{ background: preset.previewText, width: "90%" }}
                            />
                            <span
                              className="theme-preview-bar"
                              style={{ background: preset.previewText, width: "76%" }}
                            />
                            <span
                              className="theme-preview-bar"
                              style={{ background: preset.previewText, width: "60%" }}
                            />
                          </div>
                        </div>
                        <div>
                          <div className="theme-card-name">{preset.label}</div>
                          <div className="theme-card-desc">{preset.description}</div>
                        </div>
                      </button>
                    ))}
                  </div>
                </div>

                <div className="setting-row" style={{ marginTop: 6 }}>
                  <div>
                    <div className="setting-title">{t("settings.accent.title")}</div>
                    <div className="setting-sub">{t("settings.accent.sub")}</div>
                  </div>
                  <div className="accent-swatches">
                    {ACCENT_PRESETS.map((preset) => (
                      <button
                        key={preset.id}
                        className={`accent-dot ${settings.accent === preset.id ? "active" : ""}`}
                        style={{
                          background: lightMode ? preset.light : preset.dark,
                        }}
                        title={preset.label}
                        onClick={() => onChange((p) => ({ ...p, accent: preset.id }))}
                      />
                    ))}
                  </div>
                </div>

                <div className="setting-row">
                  <div>
                    <div className="setting-title">{t("settings.font.title")}</div>
                    <div className="setting-sub">{t("settings.font.sub")}</div>
                  </div>
                  <div className="segmented-inline">
                    {(
                      [
                        { id: "sans", label: "Sans" },
                        { id: "serif", label: "Serif" },
                        { id: "mono", label: "Mono" },
                      ] as { id: EditorFontFamily; label: string }[]
                    ).map((f) => (
                      <button
                        key={f.id}
                        className={settings.fontFamily === f.id ? "active" : ""}
                        onClick={() => onChange((p) => ({ ...p, fontFamily: f.id }))}
                      >
                        {f.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="setting-row">
                  <div>
                    <div className="setting-title">
                      {t("settings.fontSize")} <span className="value-chip">{settings.fontSize}px</span>
                    </div>
                    <div className="setting-sub">{t("settings.size.sub")}</div>
                  </div>
                  <input
                    className="modern-slider"
                    type="range"
                    aria-label={t("settings.fontSize")}
                    min={13}
                    max={21}
                    step={0.5}
                    value={settings.fontSize}
                    onChange={(e) =>
                      onChange((p) => ({ ...p, fontSize: Number(e.target.value) }))
                    }
                  />
                </div>

                <div className="setting-row">
                  <div>
                    <div className="setting-title">
                      {t("settings.lineHeight")} <span className="value-chip">{settings.lineHeight.toFixed(2)}</span>
                    </div>
                    <div className="setting-sub">{t("settings.lh.sub")}</div>
                  </div>
                  <input
                    className="modern-slider"
                    type="range"
                    aria-label={t("settings.lineHeight")}
                    min={1.45}
                    max={2.0}
                    step={0.05}
                    value={settings.lineHeight}
                    onChange={(e) =>
                      onChange((p) => ({ ...p, lineHeight: Number(e.target.value) }))
                    }
                  />
                </div>

                <div className="setting-row">
                  <div>
                    <div className="setting-title">{t("settings.fw.title")}</div>
                    <div className="setting-sub">
                      {t("settings.fw.sub")}
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={settings.editorFullWidth}
                    aria-label={t("settings.fw.title")}
                    className={`toggle-switch ${settings.editorFullWidth ? "on" : ""}`}
                    onClick={() =>
                      onChange((p) => ({ ...p, editorFullWidth: !p.editorFullWidth }))
                    }
                  />
                </div>

                {!settings.editorFullWidth && (
                  <div className="setting-row">
                    <div>
                      <div className="setting-title">
                        {t("settings.readWidth")}{" "}
                        <span className="value-chip">{settings.editorMaxWidth}px</span>
                      </div>
                      <div className="setting-sub">
                        {t("settings.mw.sub")}
                      </div>
                    </div>
                    <input
                      className="modern-slider"
                      type="range"
                      aria-label={t("settings.readWidth")}
                      min={680}
                      max={1400}
                      step={20}
                      value={settings.editorMaxWidth}
                      onChange={(e) =>
                        onChange((p) => ({
                          ...p,
                          editorMaxWidth: Number(e.target.value),
                        }))
                      }
                    />
                  </div>
                )}
              </div>
            )}

            {tab === "formatting" && (
              <>
                <div className="settings-hint-row">
                  <div className="settings-search">
                    <Search size={13} />
                    <input
                      value={shortcutFilter}
                      onChange={(e) => setShortcutFilter(e.target.value)}
                      placeholder={t("settings.filter.formatting")}
                    />
                  </div>
                  <button
                    className="btn-primary"
                    onClick={() => openNewCustomForm()}
                    style={{ display: "inline-flex", alignItems: "center", gap: 5 }}
                  >
                    <Plus size={13} /> {t("settings.newShortcut")}
                  </button>
                </div>

                {conflictMsg && <div className="settings-alert">{conflictMsg}</div>}

                {showCustomForm && (
                  <div className="custom-shortcut-form">
                    <div className="custom-shortcut-form-grid">
                      <input
                        className="custom-shortcut-input"
                        value={draftName}
                        onChange={(e) => setDraftName(e.target.value)}
                        placeholder={t("settings.custom.namePh")}
                      />
                      <div className="shortcut-controls">
                        <button
                          type="button"
                          className={`shortcut-recorder ${recordingDraft ? "recording" : ""} ${!recordingDraft && !draftShortcut ? "empty" : ""}`}
                          onClick={() => {
                            stopAllRecording();
                            setRecordingDraft((v) => !v);
                          }}
                          title={t("settings.rec.clickDraft")}
                        >
                          {recordingDraft
                            ? t("settings.rec.pressKeys")
                            : draftShortcut
                              ? formatShortcut(draftShortcut)
                              : t("settings.rec.none")}
                        </button>
                        {draftShortcut && (
                          <button
                            type="button"
                            className="mini-btn danger"
                            title={t("settings.rec.removeShortcut")}
                            onClick={() => setDraftShortcut("")}
                          >
                            <X size={12} />
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="custom-shortcut-form-grid">
                      <div className="segmented-inline">
                        <button
                          type="button"
                          className={draftKind === "wrap" ? "active" : ""}
                          onClick={() => setDraftKind("wrap")}
                        >
                          {t("settings.kind.wrap")}
                        </button>
                        <button
                          type="button"
                          className={draftKind === "snippet" ? "active" : ""}
                          onClick={() => setDraftKind("snippet")}
                        >
                          {t("settings.kind.snippet")}
                        </button>
                      </div>
                      <span className="setting-sub">
                        {draftKind === "wrap"
                          ? t("settings.custom.wrapHint")
                          : t("settings.custom.snippetHint")}
                      </span>
                    </div>

                    {draftKind === "wrap" ? (
                      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                        <textarea
                          className="custom-shortcut-textarea"
                          value={draftBefore}
                          onChange={(e) => setDraftBefore(e.target.value)}
                          placeholder={t("settings.custom.beforePh")}
                        />
                        <textarea
                          className="custom-shortcut-textarea"
                          value={draftAfter}
                          onChange={(e) => setDraftAfter(e.target.value)}
                          placeholder={t("settings.custom.afterPh")}
                        />
                      </div>
                    ) : (
                      <textarea
                        className="custom-shortcut-textarea"
                        value={draftBefore}
                        onChange={(e) => setDraftBefore(e.target.value)}
                        placeholder={t("settings.custom.templatePh")}
                      />
                    )}

                    <div className="prompt-actions">
                      <button
                        type="button"
                        className="btn-secondary"
                        onClick={() => {
                          setShowCustomForm(false);
                          setEditingCustomId(null);
                          setConflictMsg(null);
                        }}
                      >
                        {t("settings.cancel")}
                      </button>
                      <button
                        type="button"
                        className="btn-primary"
                        onClick={saveCustomShortcut}
                      >
                        {editingCustomId ? t("settings.custom.saveChanges") : t("settings.custom.create")}
                      </button>
                    </div>
                  </div>
                )}

                <div className="section-label">
                  {t("settings.custom.yours", { count: settings.customShortcuts.length })}
                </div>

                {settings.customShortcuts.length === 0 ? (
                  <div className="setting-row" style={{ flexDirection: "column", alignItems: "flex-start", gap: 8 }}>
                    <div className="setting-sub">
                      {t("settings.custom.empty")}
                    </div>
                    <div className="custom-shortcut-presets">
                      {getQuickCustomPresets().map((preset) => (
                        <button
                          key={preset.name}
                          className="preset-chip"
                          onClick={() => openNewCustomForm(preset)}
                        >
                          + {preset.name}
                        </button>
                      ))}
                    </div>
                  </div>
                ) : (
                  <div className="shortcut-list" style={{ marginBottom: 14 }}>
                    {settings.customShortcuts.map((item) => {
                      const isRecording = recordingCustomId === item.id;
                      return (
                        <div key={item.id} className="shortcut-row">
                          <div style={{ minWidth: 0 }}>
                            <div className="shortcut-label">{item.name}</div>
                            <div className="custom-shortcut-code-preview truncate">
                              {item.kind === "wrap"
                                ? `${JSON.stringify(item.before)} … ${JSON.stringify(item.after)}`
                                : JSON.stringify(item.before)}
                            </div>
                          </div>
                          <div className="shortcut-controls">
                            <button
                              className={`shortcut-recorder ${isRecording ? "recording" : ""} ${!isRecording && !item.shortcut ? "empty" : ""}`}
                              onClick={() => {
                                stopAllRecording();
                                setRecordingCustomId(isRecording ? null : item.id);
                              }}
                              title={t("settings.rec.click")}
                            >
                              {isRecording
                                ? t("settings.rec.press")
                                : item.shortcut
                                  ? formatShortcut(item.shortcut)
                                  : t("settings.rec.none")}
                            </button>
                            {item.shortcut && (
                              <button
                                className="mini-btn"
                                title={t("settings.rec.removeShortcut")}
                                onClick={() =>
                                  onChange((prev) => ({
                                    ...prev,
                                    customShortcuts: prev.customShortcuts.map((c) =>
                                      c.id === item.id ? { ...c, shortcut: "" } : c
                                    ),
                                  }))
                                }
                              >
                                <X size={12} />
                              </button>
                            )}
                            <button
                              className="mini-btn"
                              title={t("settings.custom.editTitle")}
                              onClick={() => openEditCustomForm(item)}
                            >
                              <Edit3 size={12} />
                            </button>
                            <button
                              className="mini-btn danger"
                              title={t("settings.custom.deleteTitle")}
                              onClick={() => deleteCustomShortcut(item.id)}
                            >
                              <Trash2 size={12} />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                <div
                  className="settings-hint-row"
                  style={{ marginTop: 18, marginBottom: 8 }}
                >
                  <div className="section-label" style={{ padding: 0 }}>
                    {t("settings.builtinFmt")}
                  </div>
                  <button
                    className="btn-secondary"
                    onClick={() => {
                      setConflictMsg(null);
                      onChange((prev) => {
                        const next = { ...prev.editorShortcuts };
                        for (const id of FORMATTING_SHORTCUT_IDS) {
                          next[id] = DEFAULT_EDITOR_SHORTCUTS[id];
                        }
                        return { ...prev, editorShortcuts: next };
                      });
                    }}
                  >
                    <RotateCcw size={12} /> {t("settings.restoreDefaults")}
                  </button>
                </div>

                <div className="shortcut-list">
                  {filteredFormatShortcuts.map((id) => {
                    const isRecording = recordingEditor === id;
                    const current = settings.editorShortcuts[id];
                    const isCustom = current !== DEFAULT_EDITOR_SHORTCUTS[id];
                    const meta = EDITOR_SHORTCUT_LABELS[id];
                    return (
                      <div key={id} className="shortcut-row">
                        <div>
                          <div className="shortcut-label">{meta.label}</div>
                          <div className="setting-sub">{meta.hint}</div>
                        </div>
                        <div className="shortcut-controls">
                          <button
                            className={`shortcut-recorder ${isRecording ? "recording" : ""} ${!isRecording && !current ? "empty" : ""}`}
                            onClick={() => {
                              stopAllRecording();
                              setRecordingEditor(isRecording ? null : id);
                            }}
                            title={t("settings.rec.click")}
                          >
                            {isRecording
                              ? t("settings.rec.pressKeys")
                              : current
                                ? formatShortcut(current)
                                : t("settings.rec.none")}
                          </button>
                          {current && (
                            <button
                              className="mini-btn danger"
                              title={t("settings.rec.removeShortcut")}
                              onClick={() =>
                                onChange((prev) => ({
                                  ...prev,
                                  editorShortcuts: {
                                    ...prev.editorShortcuts,
                                    [id]: "",
                                  },
                                }))
                              }
                            >
                              <X size={12} />
                            </button>
                          )}
                          {isCustom && (
                            <button
                              className="mini-btn"
                              title={t("settings.rec.restoreDefault")}
                              onClick={() =>
                                onChange((prev) => ({
                                  ...prev,
                                  editorShortcuts: {
                                    ...prev.editorShortcuts,
                                    [id]: DEFAULT_EDITOR_SHORTCUTS[id],
                                  },
                                }))
                              }
                            >
                              <RotateCcw size={12} />
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </>
            )}

            {tab === "shortcuts" && (
              <>
                <div className="settings-hint-row">
                  <div className="settings-search">
                    <Search size={13} />
                    <input
                      value={shortcutFilter}
                      onChange={(e) => setShortcutFilter(e.target.value)}
                      placeholder={t("settings.filter.app")}
                    />
                  </div>
                  <button
                    className="btn-secondary"
                    onClick={() => {
                      setConflictMsg(null);
                      onChange((prev) => ({
                        ...prev,
                        shortcuts: { ...DEFAULT_SHORTCUTS },
                      }));
                    }}
                  >
                    <RotateCcw size={12} /> {t("settings.restore")}
                  </button>
                </div>

                {conflictMsg && <div className="settings-alert">{conflictMsg}</div>}

                <div className="shortcut-list">
                  {filteredAppShortcuts.map((id) => {
                    const isRecording = recordingApp === id;
                    const current = settings.shortcuts[id];
                    const isCustom = current !== DEFAULT_SHORTCUTS[id];
                    return (
                      <div key={id} className="shortcut-row">
                        <span className="shortcut-label">{SHORTCUT_LABELS[id]}</span>
                        <div className="shortcut-controls">
                          <button
                            className={`shortcut-recorder ${isRecording ? "recording" : ""} ${!isRecording && !current ? "empty" : ""}`}
                            onClick={() => {
                              stopAllRecording();
                              setRecordingApp(isRecording ? null : id);
                            }}
                            title={t("settings.rec.click")}
                          >
                            {isRecording
                              ? t("settings.rec.pressKeys")
                              : current
                                ? formatShortcut(current)
                                : t("settings.rec.none")}
                          </button>
                          {current && (
                            <button
                              className="mini-btn danger"
                              title={t("settings.rec.removeShortcut")}
                              onClick={() =>
                                onChange((prev) => ({
                                  ...prev,
                                  shortcuts: {
                                    ...prev.shortcuts,
                                    [id]: "",
                                  },
                                }))
                              }
                            >
                              <X size={12} />
                            </button>
                          )}
                          {isCustom && (
                            <button
                              className="mini-btn"
                              title={t("settings.rec.restoreDefault")}
                              onClick={() =>
                                onChange((prev) => ({
                                  ...prev,
                                  shortcuts: {
                                    ...prev.shortcuts,
                                    [id]: DEFAULT_SHORTCUTS[id],
                                  },
                                }))
                              }
                            >
                              <RotateCcw size={12} />
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </>
            )}

            {tab === "editorShortcuts" && (
              <>
                <div className="settings-hint-row">
                  <div className="settings-search">
                    <Search size={13} />
                    <input
                      value={shortcutFilter}
                      onChange={(e) => setShortcutFilter(e.target.value)}
                      placeholder={t("settings.filter.editor")}
                    />
                  </div>
                  <button
                    className="btn-secondary"
                    onClick={() => {
                      setConflictMsg(null);
                      onChange((prev) => {
                        const next = { ...prev.editorShortcuts };
                        for (const id of CURSOR_SHORTCUT_IDS) {
                          next[id] = DEFAULT_EDITOR_SHORTCUTS[id];
                        }
                        return { ...prev, editorShortcuts: next };
                      });
                    }}
                  >
                    <RotateCcw size={12} /> {t("settings.restore")}
                  </button>
                </div>

                {conflictMsg && <div className="settings-alert">{conflictMsg}</div>}

                <div className="shortcut-list">
                  {filteredCursorShortcuts.map((id) => {
                    const isRecording = recordingEditor === id;
                    const current = settings.editorShortcuts[id];
                    const isCustom = current !== DEFAULT_EDITOR_SHORTCUTS[id];
                    const meta = EDITOR_SHORTCUT_LABELS[id];
                    return (
                      <div key={id} className="shortcut-row">
                        <div>
                          <div className="shortcut-label">{meta.label}</div>
                          <div className="setting-sub">{meta.hint}</div>
                        </div>
                        <div className="shortcut-controls">
                          <button
                            className={`shortcut-recorder ${isRecording ? "recording" : ""} ${!isRecording && !current ? "empty" : ""}`}
                            onClick={() => {
                              stopAllRecording();
                              setRecordingEditor(isRecording ? null : id);
                            }}
                            title={t("settings.rec.click")}
                          >
                            {isRecording
                              ? t("settings.rec.pressKeys")
                              : current
                                ? formatShortcut(current)
                                : t("settings.rec.none")}
                          </button>
                          {current && (
                            <button
                              className="mini-btn danger"
                              title={t("settings.rec.removeShortcut")}
                              onClick={() =>
                                onChange((prev) => ({
                                  ...prev,
                                  editorShortcuts: {
                                    ...prev.editorShortcuts,
                                    [id]: "",
                                  },
                                }))
                              }
                            >
                              <X size={12} />
                            </button>
                          )}
                          {isCustom && (
                            <button
                              className="mini-btn"
                              title={t("settings.rec.restoreDefault")}
                              onClick={() =>
                                onChange((prev) => ({
                                  ...prev,
                                  editorShortcuts: {
                                    ...prev.editorShortcuts,
                                    [id]: DEFAULT_EDITOR_SHORTCUTS[id],
                                  },
                                }))
                              }
                            >
                              <RotateCcw size={12} />
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>

                <div className="section-label" style={{ marginTop: 18 }}>
                  {t("settings.nativeTips")}
                </div>
                <div className="shortcut-list">
                  {NATIVE_SELECTION_TIPS.map((tip) => (
                    <div key={tip.label} className="shortcut-row native-tip-row">
                      <span className="shortcut-label">{tip.label}</span>
                      <kbd className="kbd-pill">{tip.combo}</kbd>
                    </div>
                  ))}
                </div>
              </>
            )}

            {tab === "editor" && (
              <div className="settings-group">
                <div className="setting-row">
                  <div>
                    <div className="setting-title">{t("settings.mode.title")}</div>
                    <div className="setting-sub">
                      {t("settings.mode.sub")}
                    </div>
                  </div>
                  <div className="segmented-inline">
                    {(["live", "raw", "preview"] as EditorMode[]).map((m) => (
                      <button
                        key={m}
                        className={settings.defaultMode === m ? "active" : ""}
                        onClick={() => onChange((p) => ({ ...p, defaultMode: m }))}
                      >
                        {m === "live" ? "Live" : m === "raw" ? "Raw" : "Preview"}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="setting-row">
                  <div>
                    <div className="setting-title">{t("settings.keymapMode.title")}</div>
                    <div className="setting-sub">
                      {t("settings.keymapMode.sub")}
                    </div>
                  </div>
                  <div className="segmented-inline">
                    {(["default", "vim", "emacs"] as const).map((km) => (
                      <button
                        key={km}
                        className={(settings.editorKeymap || "default") === km ? "active" : ""}
                        onClick={() => onChange((p) => ({ ...p, editorKeymap: km }))}
                      >
                        {km === "default" ? t("settings.keymapMode.default") : km === "vim" ? "Vim" : "Emacs"}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="setting-row">
                  <div>
                    <div className="setting-title">{t("settings.hl.title")}</div>
                    <div className="setting-sub">
                      {t("settings.hl.sub")}
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={settings.highlightActiveLine}
                    aria-label={t("settings.hl.title")}
                    className={`toggle-switch ${settings.highlightActiveLine ? "on" : ""}`}
                    onClick={() =>
                      onChange((p) => ({
                        ...p,
                        highlightActiveLine: !p.highlightActiveLine,
                      }))
                    }
                  />
                </div>

                <div className="setting-row">
                  <div>
                    <div className="setting-title">{t("settings.wrap.title")}</div>
                    <div className="setting-sub">
                      {t("settings.wrap.sub")}
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={settings.codeWordWrap}
                    aria-label={t("settings.wrap.title")}
                    className={`toggle-switch ${settings.codeWordWrap ? "on" : ""}`}
                    onClick={() =>
                      onChange((p) => ({
                        ...p,
                        codeWordWrap: !p.codeWordWrap,
                      }))
                    }
                  />
                </div>

                <div className="setting-row">
                  <div>
                    <div className="setting-title">{t("settings.smartPaste.title")}</div>
                    <div className="setting-sub">
                      {t("settings.smartPaste.sub")}
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={settings.smartPaste}
                    aria-label={t("settings.smartPaste.title")}
                    className={`toggle-switch ${settings.smartPaste ? "on" : ""}`}
                    onClick={() =>
                      onChange((p) => ({
                        ...p,
                        smartPaste: !p.smartPaste,
                      }))
                    }
                  />
                </div>

                <div className="setting-row">
                  <div>
                    <div className="setting-title">{t("settings.sb.title")}</div>
                    <div className="setting-sub">
                      {t("settings.sb.sub")}
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={settings.showStatusBar}
                    aria-label={t("settings.sb.title")}
                    className={`toggle-switch ${settings.showStatusBar ? "on" : ""}`}
                    onClick={() =>
                      onChange((p) => ({ ...p, showStatusBar: !p.showStatusBar }))
                    }
                  />
                </div>

                <div className="setting-row">
                  <div>
                    <div className="setting-title">
                      {t("settings.autoSave")} <span className="value-chip">{settings.autoSaveMs}ms</span>
                    </div>
                    <div className="setting-sub">
                      {t("settings.as.sub")}
                    </div>
                  </div>
                  <input
                    className="modern-slider"
                    type="range"
                    aria-label={t("settings.autoSave")}
                    min={150}
                    max={1200}
                    step={50}
                    value={settings.autoSaveMs}
                    onChange={(e) =>
                      onChange((p) => ({ ...p, autoSaveMs: Number(e.target.value) }))
                    }
                  />
                </div>

                <div className="setting-row">
                  <div>
                    <div className="setting-title">{t("settings.att.title")}</div>
                    <div className="setting-sub">
                      {t("settings.att.sub")}
                    </div>
                  </div>
                  <input
                    className="settings-text-input"
                    value={settings.attachmentsFolder}
                    onChange={(e) =>
                      onChange((p) => ({ ...p, attachmentsFolder: e.target.value }))
                    }
                    placeholder="assets"
                  />
                </div>

                <div className="setting-row">
                  <div>
                    <div className="setting-title">{t("settings.tpl.title")}</div>
                    <div className="setting-sub">
                      {t("settings.tpl.sub")}
                    </div>
                  </div>
                  <input
                    className="settings-text-input"
                    value={settings.templatesFolder}
                    onChange={(e) =>
                      onChange((p) => ({ ...p, templatesFolder: e.target.value }))
                    }
                    placeholder="99 - Templates"
                  />
                </div>

                <div className="setting-row">
                  <div>
                    <div className="setting-title">{t("settings.daily.title")}</div>
                    <div className="setting-sub">
                      {t("settings.daily.sub")}
                    </div>
                  </div>
                  <input
                    className="settings-text-input"
                    value={settings.dailyNotesFolder}
                    onChange={(e) =>
                      onChange((p) => ({ ...p, dailyNotesFolder: e.target.value }))
                    }
                    placeholder="Daily Notes"
                  />
                </div>

                <div className="setting-row">
                  <div>
                    <div className="setting-title">{t("settings.dailyTpl.title")}</div>
                    <div className="setting-sub">
                      {t("settings.dailyVars")}
                    </div>
                  </div>
                  <select
                    className="settings-select"
                    value={settings.dailyNoteTemplate}
                    onChange={(e) =>
                      onChange((p) => ({ ...p, dailyNoteTemplate: e.target.value }))
                    }
                  >
                    <option value="">{t("settings.dailyTpl.builtin")}</option>
                    {templateNotes.map((t) => (
                      <option key={t.path} value={t.path}>
                        {t.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            )}

            {tab === "layout" && (
              <div className="settings-group">
                <div className="settings-hint-row">
                  <p className="settings-desc">
                    {t("settings.layoutDesc")}
                  </p>
                  <button
                    className="btn-secondary"
                    onClick={() =>
                      onChange((p) => ({
                        ...p,
                        leftDock: structuredClone(DEFAULT_SETTINGS.leftDock),
                        rightDock: structuredClone(DEFAULT_SETTINGS.rightDock),
                      }))
                    }
                  >
                    <RotateCcw size={12} /> {t("settings.restoreLayout")}
                  </button>
                </div>

                <div className="setting-row">
                  <div>
                    <div className="setting-title">{t("settings.left.title")}</div>
                    <div className="setting-sub">{t("settings.dock.sub")}</div>
                  </div>
                  <div className="segmented-inline">
                    <button
                      className={settings.leftDock.mode === "tabs" ? "active" : ""}
                      onClick={() =>
                        onChange((p) => ({
                          ...p,
                          leftDock: { ...p.leftDock, mode: "tabs" },
                        }))
                      }
                    >
                      {t("settings.tabs")}
                    </button>
                    <button
                      className={settings.leftDock.mode === "stacked" ? "active" : ""}
                      onClick={() =>
                        onChange((p) => ({
                          ...p,
                          leftDock: { ...p.leftDock, mode: "stacked" },
                        }))
                      }
                    >
                      {t("settings.stacked")}
                    </button>
                  </div>
                </div>

                <div className="setting-row">
                  <div>
                    <div className="setting-title">{t("settings.right.title")}</div>
                    <div className="setting-sub">{t("settings.dock.sub")}</div>
                  </div>
                  <div className="segmented-inline">
                    <button
                      className={settings.rightDock.mode === "tabs" ? "active" : ""}
                      onClick={() =>
                        onChange((p) => ({
                          ...p,
                          rightDock: { ...p.rightDock, mode: "tabs" },
                        }))
                      }
                    >
                      {t("settings.tabs")}
                    </button>
                    <button
                      className={settings.rightDock.mode === "stacked" ? "active" : ""}
                      onClick={() =>
                        onChange((p) => ({
                          ...p,
                          rightDock: { ...p.rightDock, mode: "stacked" },
                        }))
                      }
                    >
                      {t("settings.stacked")}
                    </button>
                  </div>
                </div>

                <div className="section-label" style={{ marginTop: 10 }}>
                  {t("settings.modPos")}
                </div>
                {ALL_MODULES.map((mod) => {
                  const loc = getModuleLocation(mod);
                  return (
                    <div key={mod} className="setting-row">
                      <div>
                        <div className="setting-title">{MODULE_META[mod].label}</div>
                        <div className="setting-sub">{MODULE_META[mod].description}</div>
                      </div>
                      <div className="segmented-inline">
                        <button
                          className={loc === "left" ? "active" : ""}
                          onClick={() => onAssignModuleLocation(mod, "left")}
                        >
                          {t("settings.left")}
                        </button>
                        <button
                          className={loc === "right" ? "active" : ""}
                          onClick={() => onAssignModuleLocation(mod, "right")}
                        >
                          {t("settings.right")}
                        </button>
                        <button
                          className={loc === "hidden" ? "active" : ""}
                          onClick={() => onAssignModuleLocation(mod, "hidden")}
                        >
                          {t("settings.hidden")}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
