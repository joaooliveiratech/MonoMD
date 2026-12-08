import { useEffect, useMemo, useState } from "react";
import { Columns2, ExternalLink, FileText, X } from "lucide-react";
import { readNoteFile } from "../lib/vaultApi";
import {
  extractMarkdownSection,
  renderTranscludedMarkdownToHtml,
  stripFrontmatter,
} from "../lib/transclusion";
import { t, useLanguage } from "../i18n";
import type { NoteMeta } from "../types";

export interface WikilinkHoverState {
  target: string;
  rect: DOMRect;
}

interface WikilinkHoverPreviewProps {
  hover: WikilinkHoverState | null;
  vaultPath: string;
  notes: NoteMeta[];
  assets?: Record<string, string>;
  onMouseEnter: () => void;
  onMouseLeave: () => void;
  onOpenNote: (target: string) => void;
  onOpenInSplit: (relPath: string) => void;
  onClose: () => void;
}

const EMPTY_ASSETS: Record<string, string> = {};

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function WikilinkHoverPreview({
  hover,
  vaultPath,
  notes,
  assets = EMPTY_ASSETS,
  onMouseEnter,
  onMouseLeave,
  onOpenNote,
  onOpenInSplit,
  onClose,
}: WikilinkHoverPreviewProps) {
  useLanguage();
  const [content, setContent] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  // Close popover on Escape
  useEffect(() => {
    if (!hover) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [hover, onClose]);

  const existingKeys = useMemo(() => {
    const s = new Set<string>();
    for (const n of notes) {
      s.add(n.name.toLowerCase());
      s.add(n.path.replace(/\.md$/i, "").toLowerCase());
    }
    return s;
  }, [notes]);

  const parsed = useMemo(() => {
    if (!hover) return null;
    const hashIdx = hover.target.indexOf("#");
    const noteTarget = (hashIdx === -1 ? hover.target : hover.target.slice(0, hashIdx)).trim();
    const headingTarget = hashIdx === -1 ? "" : hover.target.slice(hashIdx + 1).trim();
    const key = noteTarget.replace(/\.md$/i, "").toLowerCase();
    const matched = notes.find(
      (n) =>
        n.name.toLowerCase() === key ||
        n.path.replace(/\.md$/i, "").toLowerCase() === key
    );
    return { noteTarget, headingTarget, matched };
  }, [hover, notes]);

  const matchedPath = parsed?.matched?.path ?? null;

  useEffect(() => {
    if (!matchedPath || !vaultPath) {
      setContent(null);
      setLoading(false);
      return;
    }
    let active = true;
    setLoading(true);
    readNoteFile(vaultPath, matchedPath)
      .then((txt) => {
        if (active) {
          setContent(txt);
          setLoading(false);
        }
      })
      .catch(() => {
        if (active) {
          setContent(null);
          setLoading(false);
        }
      });
    return () => {
      active = false;
    };
  }, [matchedPath, vaultPath]);

  const html = useMemo(() => {
    if (!content) return "";
    const sliced = parsed?.headingTarget
      ? extractMarkdownSection(content, parsed.headingTarget) ?? stripFrontmatter(content)
      : stripFrontmatter(content);
    // Cap preview to first ~80 lines so huge notes stay snappy
    const capped = sliced.split(/\r?\n/).slice(0, 80).join("\n");
    return renderTranscludedMarkdownToHtml(
      capped,
      existingKeys,
      assets,
      matchedPath || ""
    );
  }, [content, parsed?.headingTarget, existingKeys, assets, matchedPath]);

  if (!hover || !parsed) return null;

  const popW = 400;
  const margin = 12;
  const vw = typeof window !== "undefined" ? window.innerWidth : 1200;
  const vh = typeof window !== "undefined" ? window.innerHeight : 800;

  let left = hover.rect.left;
  if (left + popW > vw - margin) {
    left = Math.max(margin, vw - popW - margin);
  }
  const spaceBelow = vh - hover.rect.bottom - margin - 8;
  const spaceAbove = hover.rect.top - margin - 8;
  const openBelow = spaceBelow >= 200 || spaceBelow >= spaceAbove;
  const maxHeight = Math.max(180, Math.min(420, openBelow ? spaceBelow : spaceAbove));

  const style: React.CSSProperties = openBelow
    ? { left, top: hover.rect.bottom + 8, width: popW, maxHeight }
    : { left, bottom: vh - hover.rect.top + 8, width: popW, maxHeight };

  return (
    <div
      className="wikilink-hover-popover"
      role="dialog"
      aria-label={parsed.matched ? parsed.matched.name : parsed.noteTarget}
      style={style}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
    >
      <div className="wikilink-hover-header">
        <div className="wikilink-hover-title-wrap">
          <FileText size={13} />
          <span className="wikilink-hover-title truncate">
            {parsed.matched ? parsed.matched.name : parsed.noteTarget}
          </span>
          {parsed.matched?.folder && (
            <span className="wikilink-hover-folder truncate">
              {parsed.matched.folder}
            </span>
          )}
        </div>
        <div className="wikilink-hover-actions">
          {parsed.matched && (
            <button
              type="button"
              className="mini-btn"
              title={t("wikilink.openSplit")}
              onClick={() => {
                onOpenInSplit(parsed.matched!.path);
                onClose();
              }}
            >
              <Columns2 size={12} />
            </button>
          )}
          <button
            type="button"
            className="mini-btn"
            title={parsed.matched ? t("wikilink.openNote") : t("wikilink.createOpen")}
            onClick={() => {
              onOpenNote(hover.target);
              onClose();
            }}
          >
            <ExternalLink size={12} />
          </button>
          <button type="button" className="mini-btn" title={t("wikilink.close")} onClick={onClose}>
            <X size={12} />
          </button>
        </div>
      </div>

      <div className="wikilink-hover-body">
        {!parsed.matched ? (
          <div className="wikilink-hover-empty">
            {t("wikilink.noteBefore")}<strong>“{parsed.noteTarget}”</strong>{t("wikilink.noteAfter")}
            <br />
            {t("wikilink.holdBefore")}<kbd>⌘</kbd>{t("wikilink.holdAfter")}
          </div>
        ) : loading ? (
          <div className="wikilink-hover-empty">{t("wikilink.loading")}</div>
        ) : (
          <div
            className="wikilink-hover-content cm-md-transclusion-body"
            dangerouslySetInnerHTML={{ __html: html || `<p class='hover-p'>${escapeHtml(t("wikilink.empty"))}</p>` }}
          />
        )}
      </div>
    </div>
  );
}
