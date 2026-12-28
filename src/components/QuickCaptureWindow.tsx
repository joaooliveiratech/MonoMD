import { useEffect, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { CalendarDays, CheckSquare, Clock, Inbox, List, Send, Type, X } from "lucide-react";
import { setLanguage, t, useLanguage } from "../i18n";
import { formatLocalHm } from "../lib/dates";
import { getNoteDisplayName } from "../lib/paths";
import { ACCENT_PRESETS, isLightTheme, loadSettings } from "../lib/settings";
import { buildDailyNotePath, buildDefaultDailyNoteContent } from "../lib/templates";
import { appendQuickCapture, getActiveVaultPath, isTauri } from "../lib/vaultApi";

type CaptureKind = "bullet" | "task" | "plain";

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace("#", "");
  if (clean.length !== 6) return `rgba(124, 156, 255, ${alpha})`;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export function formatQuickCaptureEntry(
  rawText: string,
  kind: CaptureKind,
  includeTimestamp: boolean,
  now = new Date()
): string {
  const trimmed = rawText.trim();
  if (!trimmed) return "";
  const hm = formatLocalHm(now);
  const ts = includeTimestamp ? `${hm} ` : "";
  const lines = trimmed.split("\n");
  if (kind === "task") {
    return lines
      .map((line, idx) => (idx === 0 ? `- [ ] ${ts}${line}` : `  ${line}`))
      .join("\n");
  }
  if (kind === "bullet") {
    return lines
      .map((line, idx) => (idx === 0 ? `- ${ts}${line}` : `  ${line}`))
      .join("\n");
  }
  return includeTimestamp ? `**${hm}** — ${trimmed}` : trimmed;
}

export function QuickCaptureWindow() {
  useLanguage();
  const [settings, setSettings] = useState(() => {
    const s = loadSettings();
    setLanguage(s.language);
    return s;
  });
  const [vaultPath, setVaultPath] = useState<string>("");
  const [target, setTarget] = useState<"daily" | "inbox">(settings.quickCaptureTarget);
  const [kind, setKind] = useState<CaptureKind>("bullet");
  const [includeTimestamp, setIncludeTimestamp] = useState<boolean>(
    settings.quickCaptureTimestamp
  );
  const [text, setText] = useState("");
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const focusTimerRef = useRef<number | null>(null);

  const syncThemeAndState = async () => {
    const fresh = loadSettings();
    setLanguage(fresh.language);
    setSettings(fresh);
    setTarget(fresh.quickCaptureTarget);
    setIncludeTimestamp(fresh.quickCaptureTimestamp);

    document.documentElement.setAttribute("data-theme", fresh.theme);
    const preset = ACCENT_PRESETS.find((p) => p.id === fresh.accent) || ACCENT_PRESETS[0];
    const light = isLightTheme(fresh.theme);
    const accentHex = light ? preset.light : preset.dark;
    document.documentElement.style.setProperty("--accent", accentHex);
    document.documentElement.style.setProperty(
      "--accent-soft",
      hexToRgba(accentHex, light ? 0.14 : 0.16)
    );

    const vp = await getActiveVaultPath();
    if (vp) setVaultPath(vp);
    if (focusTimerRef.current !== null) window.clearTimeout(focusTimerRef.current);
    focusTimerRef.current = window.setTimeout(() => {
      focusTimerRef.current = null;
      textareaRef.current?.focus();
    }, 20);
  };

  useEffect(() => {
    void syncThemeAndState();
    if (!isTauri()) {
      return () => {
        if (focusTimerRef.current !== null) {
          window.clearTimeout(focusTimerRef.current);
          focusTimerRef.current = null;
        }
      };
    }
    let disposed = false;
    let unlisten: (() => void) | null = null;
    void listen("quick-capture:open", () => {
      setFeedback(null);
      void syncThemeAndState();
    }).then((fn) => {
      if (disposed) {
        fn();
      } else {
        unlisten = fn;
      }
    });
    return () => {
      disposed = true;
      unlisten?.();
      if (focusTimerRef.current !== null) {
        window.clearTimeout(focusTimerRef.current);
        focusTimerRef.current = null;
      }
    };
  }, []);

  const hideWindow = async () => {
    if (!isTauri()) return;
    try {
      await getCurrentWindow().hide();
    } catch {
      // ignore
    }
  };

  const handleSubmit = async () => {
    const formatted = formatQuickCaptureEntry(text, kind, includeTimestamp);
    if (!formatted || saving) return;
    const vp = vaultPath || (await getActiveVaultPath()) || "";
    if (!vp) {
      setFeedback(t("quickCapture.noVault"));
      return;
    }
    setSaving(true);
    setFeedback(null);
    try {
      const today = new Date();
      const relPath =
        target === "daily"
          ? buildDailyNotePath(settings.dailyNotesFolder, today).relPath
          : settings.quickCaptureInboxPath.trim() || "Inbox.md";
      const header =
        target === "daily"
          ? buildDefaultDailyNoteContent(today)
          : `# ${getNoteDisplayName(relPath) || "Inbox"}\n\n`;
      await appendQuickCapture(vp, relPath, formatted, header);
      setText("");
      setSaving(false);
      await hideWindow();
    } catch (err) {
      setSaving(false);
      setFeedback(String(err));
    }
  };

  return (
    <div
      className="qc-shell"
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          void hideWindow();
        } else if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
          e.preventDefault();
          void handleSubmit();
        }
      }}
    >
      <div
        className="qc-header"
        onMouseDown={(e) => {
          if ((e.target as HTMLElement).closest("button")) return;
          if (isTauri()) void getCurrentWindow().startDragging();
        }}
      >
        <div className="qc-title">
          <span className="qc-dot" />
          <span>{t("quickCapture.title")}</span>
        </div>
        <div className="qc-target-pills">
          <button
            type="button"
            className={`qc-pill ${target === "daily" ? "active" : ""}`}
            onClick={() => setTarget("daily")}
          >
            <CalendarDays size={12} />
            <span>{t("quickCapture.targetDaily")}</span>
          </button>
          <button
            type="button"
            className={`qc-pill ${target === "inbox" ? "active" : ""}`}
            onClick={() => setTarget("inbox")}
          >
            <Inbox size={12} />
            <span>{t("quickCapture.targetInbox")}</span>
          </button>
        </div>
        <button
          type="button"
          className="icon-btn"
          onClick={() => void hideWindow()}
          aria-label={t("app.modal.close")}
        >
          <X size={14} />
        </button>
      </div>

      <textarea
        ref={textareaRef}
        className="qc-textarea"
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder={t("quickCapture.placeholder")}
        autoFocus
      />

      <div className="qc-footer">
        <div className="qc-kind-group">
          <button
            type="button"
            className={`qc-kind-btn ${kind === "bullet" ? "active" : ""}`}
            onClick={() => setKind("bullet")}
            title={t("quickCapture.kindBullet")}
          >
            <List size={13} />
          </button>
          <button
            type="button"
            className={`qc-kind-btn ${kind === "task" ? "active" : ""}`}
            onClick={() => setKind("task")}
            title={t("quickCapture.kindTask")}
          >
            <CheckSquare size={13} />
          </button>
          <button
            type="button"
            className={`qc-kind-btn ${kind === "plain" ? "active" : ""}`}
            onClick={() => setKind("plain")}
            title={t("quickCapture.kindPlain")}
          >
            <Type size={13} />
          </button>
          <button
            type="button"
            className={`qc-kind-btn ${includeTimestamp ? "active" : ""}`}
            onClick={() => setIncludeTimestamp((v) => !v)}
            title={t("quickCapture.timestamp")}
          >
            <Clock size={13} />
          </button>
        </div>

        <div className="qc-actions">
          {feedback && <span className="qc-feedback">{feedback}</span>}
          <span className="qc-hint">⌘↵ {t("quickCapture.saveHint")} · Esc</span>
          <button
            type="button"
            className="btn-primary qc-send-btn"
            disabled={saving || !text.trim()}
            onClick={() => void handleSubmit()}
          >
            <Send size={12} />
            <span>{t("quickCapture.captureBtn")}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
