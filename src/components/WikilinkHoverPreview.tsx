import { useEffect, useMemo, useState } from "react";
import { Columns2, ExternalLink, FileText, X } from "lucide-react";
import { readNoteFile } from "../lib/vaultApi";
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
  onMouseEnter: () => void;
  onMouseLeave: () => void;
  onOpenNote: (target: string) => void;
  onOpenInSplit: (relPath: string) => void;
  onClose: () => void;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function renderMiniMarkdown(md: string, headingFilter?: string): string {
  let lines = md.split(/\r?\n/);

  // Strip YAML frontmatter
  if (lines.length >= 3 && lines[0].trim() === "---") {
    for (let i = 1; i < Math.min(lines.length, 80); i++) {
      if (lines[i].trim() === "---" || lines[i].trim() === "...") {
        lines = lines.slice(i + 1);
        break;
      }
    }
  }

  // If targeting a specific heading [[Note#Heading]], slice from that heading
  if (headingFilter) {
    const norm = headingFilter.trim().toLowerCase();
    const idx = lines.findIndex((l) => {
      const m = /^#{1,6}\s+(.+)$/.exec(l.trim());
      return m && m[1].trim().toLowerCase().includes(norm);
    });
    if (idx !== -1) {
      lines = lines.slice(idx);
    }
  }

  const snippetLines = lines.slice(0, 48);
  const out: string[] = [];
  let inCode = false;

  for (const raw of snippetLines) {
    const trimmed = raw.trim();
    if (/^(`{3,}|~{3,})/.test(trimmed)) {
      inCode = !inCode;
      continue;
    }
    if (inCode) {
      out.push(`<div class="hover-code-line">${escapeHtml(raw)}</div>`);
      continue;
    }
    if (!trimmed) {
      out.push(`<div class="hover-spacer"></div>`);
      continue;
    }

    const h = /^(#{1,6})\s+(.+)$/.exec(trimmed);
    if (h) {
      const lvl = Math.min(4, h[1].length);
      out.push(`<div class="hover-h hover-h${lvl}">${formatMiniInline(h[2])}</div>`);
      continue;
    }

    const task = /^[-*+]\s+\[([ xX])\]\s*(.*)$/.exec(trimmed);
    if (task) {
      const done = task[1].toLowerCase() === "x";
      out.push(
        `<div class="hover-li ${done ? "done" : ""}">${done ? "☑" : "☐"} ${formatMiniInline(task[2])}</div>`
      );
      continue;
    }

    const ul = /^[-*+]\s+(.*)$/.exec(trimmed);
    if (ul) {
      out.push(`<div class="hover-li">• ${formatMiniInline(ul[1])}</div>`);
      continue;
    }

    if (trimmed.startsWith(">")) {
      out.push(
        `<div class="hover-quote">${formatMiniInline(trimmed.replace(/^>\s?/, ""))}</div>`
      );
      continue;
    }

    out.push(`<p class="hover-p">${formatMiniInline(trimmed)}</p>`);
  }

  return out.join("");
}

function formatMiniInline(raw: string): string {
  let s = escapeHtml(raw);
  s = s.replace(/`([^`]+)`/g, `<code class="cm-md-inline-code">$1</code>`);
  s = s.replace(/\*\*([^*]+)\*\*/g, `<strong>$1</strong>`);
  s = s.replace(/(?<!\*)\*([^*]+)\*(?!\*)/g, `<em>$1</em>`);
  s = s.replace(/~~([^~]+)~~/g, `<del>$1</del>`);
  s = s.replace(/==([^=]+)==/g, `<mark class="cm-md-highlight">$1</mark>`);
  s = s.replace(
    /\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g,
    (_m, t, a) => `<span class="cm-md-wikilink">${a || t}</span>`
  );
  return s;
}

export function WikilinkHoverPreview({
  hover,
  vaultPath,
  notes,
  onMouseEnter,
  onMouseLeave,
  onOpenNote,
  onOpenInSplit,
  onClose,
}: WikilinkHoverPreviewProps) {
  useLanguage();
  const [content, setContent] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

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
    return renderMiniMarkdown(content, parsed?.headingTarget);
  }, [content, parsed?.headingTarget]);

  if (!hover || !parsed) return null;

  const popW = 380;
  const popH = 290;
  const margin = 12;
  const vw = typeof window !== "undefined" ? window.innerWidth : 1200;
  const vh = typeof window !== "undefined" ? window.innerHeight : 800;

  let left = hover.rect.left;
  if (left + popW > vw - margin) {
    left = Math.max(margin, vw - popW - margin);
  }
  const spaceBelow = vh - hover.rect.bottom;
  const top =
    spaceBelow >= popH + 14
      ? hover.rect.bottom + 8
      : Math.max(margin, hover.rect.top - popH - 8);

  return (
    <div
      className="wikilink-hover-popover"
      style={{ left, top, width: popW }}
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
            className="wikilink-hover-content"
            dangerouslySetInnerHTML={{ __html: html || `<p class='hover-p'>${escapeHtml(t("wikilink.empty"))}</p>` }}
          />
        )}
      </div>
    </div>
  );
}
