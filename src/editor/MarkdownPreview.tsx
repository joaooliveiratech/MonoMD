import { forwardRef, memo, useDeferredValue, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
import { detectFenceOpen, isFenceClose, parseFrontmatterLines } from "./livePreview";
import { CODE_LANGUAGES, formatCodeBlock, highlightCodeToHtml } from "./codeUtils";
import { buildCleanPreviewClipboardData } from "./previewCopy";
import { parseTableCellCheckbox } from "./tableEditor";
import {
  getCachedMermaidSvg,
  getMermaidCacheVersion,
  renderMermaidSvg,
  subscribeMermaidCache,
} from "./mermaidRenderer";
import { INLINE_MATH_RE, renderMathBlock, renderMathInline } from "./mathRenderer";
import { isImageTarget, parseImageEmbedMeta, resolveImageSrc } from "../lib/vaultAssets";
import {
  parseTransclusionTarget,
  renderTranscludedMarkdownToHtml,
  type TransclusionLoader,
  type TransclusionLoadResult,
} from "../lib/transclusion";
import {
  executeDataviewQuery,
  getNoteFieldValue,
  parseQueryBlock,
} from "../lib/dataview";
import { openExternalUrl } from "../lib/vaultApi";
import type { NoteMeta } from "../types";
import { t, useLanguage } from "../i18n";

export interface MarkdownPreviewHandle {
  scrollToLine: (line: number) => void;
  getScrollRatio: () => number;
  setScrollRatio: (ratio: number) => void;
  foldAll: () => void;
  unfoldAll: () => void;
}

interface MarkdownPreviewProps {
  notePath: string;
  content: string;
  notes: NoteMeta[];
  assets: Record<string, string>;
  foldedLines: number[];
  autoFocus?: boolean;
  onFoldedLinesChange: (lines: number[]) => void;
  onUpdateContent?: (next: string) => void;
  onFollowLink: (target: string) => void;
  onClickTag: (tag: string) => void;
  onOpenImage?: (src: string, alt: string) => void;
  onOpenMermaid?: (svg: string, title: string) => void;
  onHoverWikilink?: (target: string, rect: DOMRect, metaKey: boolean) => void;
  onLeaveWikilink?: () => void;
  onLoadTransclusion?: TransclusionLoader;
  onScrollRatioChange?: (ratio: number) => void;
}

interface PreviewBlock {
  id: string;
  line: number;
  headingLevel?: number;
  mermaidCode?: string;
  querySource?: string;
  transclusion?: { rawTarget: string; pipeAlias?: string };
  html: string;
}

const PreviewTransclusionBlock = memo(function PreviewTransclusionBlock({
  rawTarget,
  pipeAlias,
  line,
  existingKeys,
  assets,
  notePath,
  onLoadTransclusion,
  onFollowLink,
}: {
  rawTarget: string;
  pipeAlias?: string;
  line: number;
  existingKeys: Set<string>;
  assets: Record<string, string>;
  notePath: string;
  onLoadTransclusion?: TransclusionLoader;
  onFollowLink: (target: string) => void;
}) {
  useLanguage();
  const parsed = useMemo(
    () => parseTransclusionTarget(rawTarget, pipeAlias),
    [rawTarget, pipeAlias]
  );
  const [result, setResult] = useState<TransclusionLoadResult | null>(null);

  useEffect(() => {
    let active = true;
    if (!onLoadTransclusion) {
      setResult({
        found: false,
        sectionFound: false,
        path: null,
        noteName: parsed.noteName,
        section: parsed.section,
        markdown: "",
      });
      return;
    }
    setResult(null);
    void onLoadTransclusion(rawTarget).then((res) => {
      if (active) setResult(res);
    });
    return () => {
      active = false;
    };
  }, [rawTarget, onLoadTransclusion, parsed.noteName, parsed.section]);

  const renderedHtml = useMemo(() => {
    if (!result || !result.found || (parsed.section && !result.sectionFound)) return null;
    return renderTranscludedMarkdownToHtml(
      result.markdown,
      existingKeys,
      assets,
      result.path || notePath
    );
  }, [result, parsed.section, existingKeys, assets, notePath]);

  return (
    <div className="cm-md-transclusion" data-line={line}>
      <div className="cm-md-transclusion-header" data-preview-ui="true">
        <div className="cm-md-transclusion-title">
          <span className="cm-md-transclusion-name">{parsed.alias || parsed.noteName}</span>
          {parsed.section && (
            <span className="cm-md-transclusion-section">#{parsed.section}</span>
          )}
        </div>
        <div className="cm-md-code-actions">
          <button
            type="button"
            className="cm-md-code-copy cm-md-transclusion-open"
            onClick={() => onFollowLink(rawTarget)}
            title={t("transclusion.openOriginalTitle", { target: rawTarget })}
          >
            {t("transclusion.openOriginal")}
          </button>
        </div>
      </div>
      <div className="cm-md-transclusion-body">
        {result === null ? (
          <div className="cm-md-transclusion-status">{t("transclusion.loading")}</div>
        ) : !result.found ? (
          <div className="cm-md-transclusion-status missing">
            {t("transclusion.notFound", { target: parsed.noteName })}
          </div>
        ) : parsed.section && !result.sectionFound ? (
          <div className="cm-md-transclusion-status missing">
            {t("transclusion.sectionNotFound", {
              section: parsed.section,
              note: result.noteName,
            })}
          </div>
        ) : renderedHtml ? (
          <div dangerouslySetInnerHTML={{ __html: renderedHtml }} />
        ) : (
          <div className="cm-md-transclusion-status">{t("transclusion.empty")}</div>
        )}
      </div>
    </div>
  );
});

const PreviewQueryBlock = memo(function PreviewQueryBlock({
  source,
  line,
  notes,
  onFollowLink,
  onClickTag,
}: {
  source: string;
  line: number;
  notes: NoteMeta[];
  onFollowLink: (target: string) => void;
  onClickTag: (tag: string) => void;
}) {
  useLanguage();
  const result = useMemo(() => {
    const q = parseQueryBlock(source);
    return executeDataviewQuery(notes, q);
  }, [source, notes]);

  return (
    <div className="cm-md-query-card" data-line={line}>
      <div className="cm-md-code-header cm-md-query-header" data-preview-ui="true">
        <span className="cm-md-query-badge">
          {t("dataview.queryHeader", { count: result.totalMatched })}
        </span>
      </div>
      <div className="cm-md-query-body">
        {result.notes.length === 0 ? (
          <div className="cm-md-query-empty">{t("dataview.noResults")}</div>
        ) : (
          <table className="cm-md-table cm-md-query-table">
            <thead>
              <tr>
                <th>{t("dataview.colNote")}</th>
                {result.columns.map((col) => (
                  <th key={col}>{col}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {result.notes.map((note) => (
                <tr key={note.path}>
                  <td>
                    <button
                      type="button"
                      className="cm-md-query-note-link"
                      onClick={() => onFollowLink(note.path.replace(/\.md$/i, ""))}
                    >
                      {note.name}
                    </button>
                  </td>
                  {result.columns.map((col) => {
                    if (col === "tags") {
                      return (
                        <td key={col}>
                          {note.tags.slice(0, 4).map((tg) => (
                            <span
                              key={tg}
                              className="cm-md-tag"
                              onClick={() => onClickTag(tg)}
                              style={{ marginRight: 4 }}
                            >
                              #{tg}
                            </span>
                          ))}
                        </td>
                      );
                    }
                    const val = getNoteFieldValue(note, col);
                    if (val && (col === "status" || col === "priority")) {
                      const slug = val.toLowerCase().replace(/[^a-z0-9]/g, "");
                      return (
                        <td key={col}>
                          <span className={`dv-badge dv-${col}-${slug}`}>{val}</span>
                        </td>
                      );
                    }
                    return <td key={col}>{val || "—"}</td>;
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
});

const PreviewMermaidBlock = memo(function PreviewMermaidBlock({
  code,
  line,
  onOpenMermaid,
}: {
  code: string;
  line: number;
  onOpenMermaid?: (svg: string, title: string) => void;
}) {
  const [svg, setSvg] = useState<string | null>(() => getCachedMermaidSvg(code));
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [cacheVer, setCacheVer] = useState(() => getMermaidCacheVersion());
  const copyTimerRef = useRef<number | null>(null);
  useLanguage();

  useEffect(() => subscribeMermaidCache(() => setCacheVer(getMermaidCacheVersion())), []);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    let active = true;
    setError(null);
    const cached = getCachedMermaidSvg(code);
    if (cached) {
      setSvg(cached);
      return;
    }
    void renderMermaidSvg(code).then((res) => {
      if (!active) return;
      if ("svg" in res) {
        setSvg(res.svg);
      } else {
        setSvg(null);
        setError(res.error);
      }
    });
    return () => {
      active = false;
    };
  }, [code, cacheVer]);

  return (
    <div className="cm-md-mermaid-card" data-line={line}>
      <div className="cm-md-code-header cm-md-mermaid-header" data-preview-ui="true">
        <span className="cm-md-mermaid-badge">Mermaid</span>
        <div className="cm-md-code-actions">
          {svg && onOpenMermaid && (
            <button
              type="button"
              className="cm-md-code-copy"
              onClick={() => onOpenMermaid(svg, t("preview.mermaidTitle"))}
              title={t("preview.openLightbox")}
            >
              {t("preview.enlarge")}
            </button>
          )}
          <button
            type="button"
            className={`cm-md-code-copy ${copied ? "copied" : ""}`}
            onClick={() => {
              navigator.clipboard?.writeText(code);
              setCopied(true);
              if (copyTimerRef.current !== null) {
                window.clearTimeout(copyTimerRef.current);
              }
              copyTimerRef.current = window.setTimeout(() => {
                copyTimerRef.current = null;
                setCopied(false);
              }, 1200);
            }}
          >
            {copied ? t("preview.copied") : t("preview.copy")}
          </button>
        </div>
      </div>
      <div
        className="cm-md-mermaid-body"
        onClick={() => {
          if (svg && onOpenMermaid) onOpenMermaid(svg, t("preview.mermaidTitle"));
        }}
      >
        {svg ? (
          <div dangerouslySetInnerHTML={{ __html: svg }} />
        ) : error ? (
          <div className="cm-md-mermaid-error">{t("preview.mermaidError", { error })}</div>
        ) : (
          <div className="cm-md-mermaid-loading">{t("preview.mermaidRendering")}</div>
        )}
      </div>
    </div>
  );
});

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function unescapeHtml(text: string): string {
  return text
    .replace(/&quot;/g, '"')
    .replace(/&gt;/g, ">")
    .replace(/&lt;/g, "<")
    .replace(/&amp;/g, "&");
}

function normalizeKey(s: string): string {
  return s.split("#")[0].trim().replace(/\.md$/i, "").toLowerCase();
}

interface InlineRenderContext {
  existingKeys: Set<string>;
  assets: Record<string, string>;
  notePath: string;
}

function renderImageHtml(
  rawTarget: string,
  alt: string,
  ctx: InlineRenderContext,
  width?: number
): string {
  const resolved = resolveImageSrc(rawTarget, ctx.assets, ctx.notePath);
  if (!resolved) {
    return `<span class="cm-md-image-missing">${escapeHtml(t("preview.imageNotFound", { target: rawTarget }))}</span>`;
  }
  const widthStyle = width ? ` style="width:${width}px"` : "";
  return `<span class="cm-md-image-wrap"><img class="cm-md-image" loading="lazy" decoding="async" src="${escapeHtml(resolved)}" alt="${escapeHtml(alt)}" data-lightbox-src="${escapeHtml(resolved)}" data-lightbox-alt="${escapeHtml(alt)}"${widthStyle} /></span>`;
}

function trimBareUrl(raw: string): string {
  let url = raw;
  while (url.length > 0) {
    const last = url[url.length - 1];
    if (/[.,;:!?'"`]/.test(last)) {
      url = url.slice(0, -1);
      continue;
    }
    if (last === ")") {
      const opens = (url.match(/\(/g) || []).length;
      const closes = (url.match(/\)/g) || []).length;
      if (closes > opens) {
        url = url.slice(0, -1);
        continue;
      }
    }
    if (last === "]") {
      const opens = (url.match(/\[/g) || []).length;
      const closes = (url.match(/\]/g) || []).length;
      if (closes > opens) {
        url = url.slice(0, -1);
        continue;
      }
    }
    break;
  }
  return url;
}

function renderInline(raw: string, ctx: InlineRenderContext): string {
  const codeTokens: string[] = [];
  const stash = (html: string): string => {
    const idx = codeTokens.length;
    codeTokens.push(html);
    return `\u0000CODE${idx}\u0000`;
  };

  let text = raw.replace(/`([^`\n]+)`/g, (_m, code) =>
    stash(`<code class="cm-md-inline-code">${escapeHtml(code)}</code>`)
  );

  if (text.includes("$")) {
    text = text.replace(new RegExp(INLINE_MATH_RE.source, "g"), (_m, tex) =>
      stash(`<span class="cm-md-math-inline">${renderMathInline(tex)}</span>`)
    );
  }

  text = escapeHtml(text);

  text = text.replace(
    /!\[\[([^\]|\n]+)(?:\|([^\]\n]+))?\]\]/g,
    (full, target, pipe) => {
      const rawTarget = unescapeHtml(target).trim();
      if (!isImageTarget(rawTarget)) return full;
      const meta = parseImageEmbedMeta(rawTarget, pipe ? unescapeHtml(pipe) : undefined);
      return stash(renderImageHtml(meta.target, meta.alt, ctx, meta.width));
    }
  );

  text = text.replace(
    /!\[([^\]]*)\]\(([^)\n]+)\)/g,
    (_m, alt, src) => {
      const rawSrc = unescapeHtml(src).trim();
      const altText = unescapeHtml(alt) || rawSrc;
      return stash(renderImageHtml(rawSrc, altText, ctx));
    }
  );

  text = text.replace(/\[\[([^\]|\n]+)(?:\|([^\]\n]+))?\]\]/g, (_m, target, alias) => {
    const rawTarget = unescapeHtml(target).trim();
    const noteTarget = rawTarget.split("#")[0].trim();
    const label = (alias || target).trim();
    const exists = ctx.existingKeys.has(normalizeKey(noteTarget));
    const cls = exists ? "cm-md-wikilink" : "cm-md-wikilink cm-md-wikilink-ghost";
    return stash(`<span class="${cls}" data-wikilink="${escapeHtml(rawTarget)}">${label}</span>`);
  });

  text = text.replace(
    /\[([^\]\n]+)\]\(((?:https?:\/\/|mailto:)[^\s)]+)\)/gi,
    (_m, label, url) =>
      stash(
        `<a class="cm-md-link" href="${url}" data-external-url="${url}" title="${url}">${label}</a>`
      )
  );

  if (text.includes("&lt;")) {
    text = text.replace(
      /&lt;((?:https?:\/\/|mailto:)(?:(?!&(?:lt|gt|quot);)[^\s<>"'`])+)&gt;/gi,
      (_m, url) =>
        stash(
          `<a class="cm-md-link" href="${url}" data-external-url="${url}" title="${url}">${url}</a>`
        )
    );
  }

  if (text.includes("http://") || text.includes("https://")) {
    text = text.replace(
      /https?:\/\/(?:(?!&(?:lt|gt|quot);)[^\s<>"'`])+/gi,
      (match) => {
        const decoded = unescapeHtml(match);
        const trimmed = trimBareUrl(decoded);
        if (!trimmed || trimmed === "http://" || trimmed === "https://") return match;
        const suffix = decoded.slice(trimmed.length);
        const escapedUrl = escapeHtml(trimmed);
        return `${stash(
          `<a class="cm-md-link" href="${escapedUrl}" data-external-url="${escapedUrl}" title="${escapedUrl}">${escapedUrl}</a>`
        )}${escapeHtml(suffix)}`;
      }
    );
  }

  text = text.replace(
    /\[\^([A-Za-z0-9_-]+)\]/g,
    (_m, id) =>
      stash(`<sup class="cm-md-footnote-ref" id="fnref-${id}"><a href="#fn-${id}">[${id}]</a></sup>`)
  );

  text = text.replace(/\*\*\*([^*\n]+)\*\*\*/g, `<strong class="cm-md-bold"><em class="cm-md-italic">$1</em></strong>`);
  text = text.replace(/(?<!\w)___([^_\n]+)___(?!\w)/g, `<strong class="cm-md-bold"><em class="cm-md-italic">$1</em></strong>`);
  text = text.replace(/\*\*([^*\n]+)\*\*/g, `<strong class="cm-md-bold">$1</strong>`);
  text = text.replace(/(?<!\w)__([^_\n]+)__(?!\w)/g, `<strong class="cm-md-bold">$1</strong>`);
  text = text.replace(/(?<!\*)\*(?!\s)([^*\n]+?)(?<!\s)\*(?!\*)/g, `<em class="cm-md-italic">$1</em>`);
  text = text.replace(/(?<!\w)_(?!\s|_)([^_\n]+?)(?<!\s|_)_(?!\w)/g, `<em class="cm-md-italic">$1</em>`);
  text = text.replace(/~~([^~\n]+)~~/g, `<del class="cm-md-strike">$1</del>`);
  text = text.replace(/==([^=\n]+)==/g, `<mark class="cm-md-highlight">$1</mark>`);

  text = text.replace(
    /(^|[\s(])(#[A-Za-zÀ-ÿ0-9][A-Za-zÀ-ÿ0-9_\-/]*)/g,
    (_m, pre, tag) =>
      `${pre}<span class="cm-md-tag" data-tag="${tag.slice(1).toLowerCase()}">${tag}</span>`
  );

  text = text.replace(/\u0000CODE(\d+)\u0000/g, (_m, idx) => codeTokens[Number(idx)] || "");
  return text;
}

export function splitPreviewTableRow(line: string): string[] {
  let trimmed = line.trim();
  if (trimmed.startsWith("|")) trimmed = trimmed.slice(1);
  if (trimmed.endsWith("|") && !trimmed.endsWith("\\|")) trimmed = trimmed.slice(0, -1);
  const cells: string[] = [];
  let cur = "";
  for (let i = 0; i < trimmed.length; i++) {
    if (trimmed[i] === "\\" && trimmed[i + 1] === "|") {
      cur += "|";
      i++;
    } else if (trimmed[i] === "|") {
      cells.push(cur.trim());
      cur = "";
    } else {
      cur += trimmed[i];
    }
  }
  cells.push(cur.trim());
  return cells;
}

function isTableSep(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes("|")) return false;
  const cells = splitPreviewTableRow(trimmed);
  return cells.length > 0 && cells.every((c) => /^:?-{3,}:?$/.test(c));
}

function parseAligns(line: string): string[] {
  return splitPreviewTableRow(line).map((c) => {
    const l = c.startsWith(":");
    const r = c.endsWith(":");
    if (l && r) return "center";
    if (r) return "right";
    return "left";
  });
}

function parseMarkdownBlocks(md: string, ctx: InlineRenderContext): PreviewBlock[] {
  const lines = md.split(/\r?\n/);
  const blocks: PreviewBlock[] = [];
  const footnotes: { id: string; text: string; line: number }[] = [];
  const simpleHash = (str: string): string => {
    let h = 2166136261;
    for (let k = 0; k < str.length; k++) {
      h ^= str.charCodeAt(k);
      h = Math.imul(h, 16777619);
    }
    return (h >>> 0).toString(36);
  };
  const keyCounts = new Map<string, number>();
  const nextId = (prefix: string): string => {
    const n = keyCounts.get(prefix) || 0;
    keyCounts.set(prefix, n + 1);
    return `${prefix}-${n}`;
  };
  let i = 0;

  if (lines.length >= 3 && lines[0].trim() === "---") {
    let closeIdx = -1;
    const maxScan = Math.min(lines.length, 120);
    for (let k = 1; k < maxScan; k++) {
      const t = lines[k].trim();
      if (t === "---" || t === "...") {
        closeIdx = k;
        break;
      }
    }
    if (closeIdx > 0) {
      const entries = parseFrontmatterLines(lines.slice(1, closeIdx));
      if (entries.length > 0) {
        const rowsHtml = entries
          .map((entry) => {
            const isTags = entry.key.toLowerCase() === "tags";
            let valHtml = "";
            if (isTags) {
              valHtml = entry.values
                .map((v) => {
                  const clean = v.replace(/^#/, "").trim();
                  return clean
                    ? `<span class="cm-md-tag" data-tag="${escapeHtml(clean.toLowerCase())}">#${escapeHtml(clean)}</span>`
                    : "";
                })
                .join("");
            } else if (entry.isList) {
              valHtml = entry.values
                .map((v) => `<span class="cm-md-fm-chip">${renderInline(v, ctx)}</span>`)
                .join("");
            } else {
              valHtml = renderInline(entry.values[0] || "", ctx);
            }
            return `<div class="cm-md-fm-row"><span class="cm-md-fm-key">${escapeHtml(entry.key)}</span><div class="cm-md-fm-val">${valHtml}</div></div>`;
          })
          .join("");
        blocks.push({
          id: "fm-1",
          line: 1,
          html: `<div class="cm-md-frontmatter"><div class="cm-md-fm-header" data-preview-ui="true"><span class="cm-md-fm-title">${escapeHtml(t("preview.properties"))}</span></div><div class="cm-md-fm-grid">${rowsHtml}</div></div>`,
        });
      }
      i = closeIdx + 1;
    }
  }

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();
    const lineNo = i + 1;

    if (!trimmed) {
      i++;
      continue;
    }

    const fenceOpen = detectFenceOpen(line);
    if (fenceOpen) {
      const startLineNo = lineNo;
      const body: string[] = [];
      i++;
      while (i < lines.length && !isFenceClose(lines[i], fenceOpen.char, fenceOpen.len)) {
        body.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++;
      const rawCode = body.join("\n");
      const currentLang = (fenceOpen.lang || "text").toLowerCase();
      if (currentLang === "mermaid") {
        blocks.push({
          id: nextId(`mermaid-${simpleHash(rawCode)}`),
          line: startLineNo,
          mermaidCode: rawCode,
          html: "",
        });
        continue;
      }
      if (currentLang === "query" || currentLang === "dataview") {
        blocks.push({
          id: nextId("query"),
          line: startLineNo,
          querySource: rawCode,
          html: "",
        });
        continue;
      }
      const highlighted = highlightCodeToHtml(rawCode, currentLang);
      const langOptions = CODE_LANGUAGES.includes(
        currentLang as (typeof CODE_LANGUAGES)[number]
      )
        ? [...CODE_LANGUAGES]
        : [currentLang, ...CODE_LANGUAGES];
      const optionsHtml = langOptions
        .map(
          (l) =>
            `<option value="${escapeHtml(l)}"${l === currentLang ? " selected" : ""}>${escapeHtml(l)}</option>`
        )
        .join("");

      const codeClassAttr =
        currentLang && currentLang !== "text"
          ? ` class="language-${escapeHtml(currentLang)}"`
          : "";

      blocks.push({
        id: nextId("code"),
        line: startLineNo,
        html:
          `<div class="preview-codeblock" data-line="${startLineNo}" data-code-start="${startLineNo}" data-code-lang="${escapeHtml(currentLang)}">` +
          `<div class="cm-md-code-header" data-preview-ui="true">` +
          `<select class="cm-md-code-lang-select" data-code-lang-select="${startLineNo}" title="${escapeHtml(t("preview.selectLanguage"))}">${optionsHtml}</select>` +
          `<div class="cm-md-code-actions">` +
          `<button type="button" class="cm-md-code-copy" data-format-btn="${startLineNo}" title="${escapeHtml(t("preview.formatCodeTitle"))}">${escapeHtml(t("preview.format"))}</button>` +
          `<button type="button" class="cm-md-code-copy" data-copy-btn="true">${escapeHtml(t("preview.copy"))}</button>` +
          `</div></div>` +
          `<pre><code${codeClassAttr}>${highlighted}</code></pre></div>`,
      });
      continue;
    }

    if (trimmed.startsWith("$$")) {
      const singleMath = /^\$\$(.+?)\$\$$/.exec(trimmed);
      if (singleMath && singleMath[1].trim()) {
        blocks.push({
          id: nextId("math"),
          line: lineNo,
          html: `<div class="cm-md-math-block" data-line="${lineNo}">${renderMathBlock(singleMath[1].trim())}</div>`,
        });
        i++;
        continue;
      }
      if (trimmed === "$$") {
        const startLineNo = lineNo;
        const mathBody: string[] = [];
        let scan = i + 1;
        while (scan < lines.length && lines[scan].trim() !== "$$") {
          mathBody.push(lines[scan]);
          scan++;
        }
        if (scan < lines.length && mathBody.length > 0) {
          blocks.push({
            id: nextId("math"),
            line: startLineNo,
            html: `<div class="cm-md-math-block" data-line="${startLineNo}">${renderMathBlock(mathBody.join("\n").trim())}</div>`,
          });
          i = scan + 1;
          continue;
        }
      }
    }

    const fnDefMatch = /^\[\^([A-Za-z0-9_-]+)\]:\s*(.+)$/.exec(trimmed);
    if (fnDefMatch) {
      footnotes.push({ id: fnDefMatch[1], text: fnDefMatch[2].trim(), line: lineNo });
      i++;
      continue;
    }

    const transMatch = /^!\[\[([^\]|\n]+)(?:\|([^\]\n]+))?\]\]$/.exec(trimmed);
    if (transMatch && !isImageTarget(transMatch[1])) {
      const rawTarget = transMatch[1].trim();
      blocks.push({
        id: nextId(`trans-${rawTarget}`),
        line: lineNo,
        transclusion: {
          rawTarget,
          pipeAlias: transMatch[2]?.trim(),
        },
        html: "",
      });
      i++;
      continue;
    }

    if (/^(\s*[-*_]\s*){3,}$/.test(line)) {
      blocks.push({
        id: nextId("hr"),
        line: lineNo,
        html: `<hr class="cm-md-hr" data-line="${lineNo}" />`,
      });
      i++;
      continue;
    }

    const hMatch = /^(#{1,6})\s+(.+?)\s*$/.exec(line);
    if (hMatch) {
      const lvl = hMatch[1].length;
      blocks.push({
        id: nextId(`h${lvl}`),
        line: lineNo,
        headingLevel: lvl,
        html: renderInline(hMatch[2], ctx),
      });
      i++;
      continue;
    }

    if (trimmed.includes("|") && i + 1 < lines.length && isTableSep(lines[i + 1])) {
      const headers = splitPreviewTableRow(line);
      const aligns = parseAligns(lines[i + 1]);
      i += 2;
      const bodyRows: string[][] = [];
      while (i < lines.length && lines[i].trim().includes("|") && lines[i].trim() !== "") {
        bodyRows.push(splitPreviewTableRow(lines[i]));
        i++;
      }
      const ths = headers
        .map(
          (h, idx) =>
            `<th style="text-align:${aligns[idx] || "left"}">${renderInline(h, ctx)}</th>`
        )
        .join("");
      const trs = bodyRows
        .map((row) => {
          const tds = headers
            .map((_h, idx) => {
              const rawCell = row[idx] || "";
              const cb = parseTableCellCheckbox(rawCell);
              const inner = cb
                ? `<div class="cm-md-table-check-cell${cb.checked ? " is-checked" : ""}${cb.label ? "" : " is-solo"}"><input type="checkbox" class="cm-md-checkbox cm-md-table-checkbox" disabled ${cb.checked ? "checked" : ""} />${cb.label ? `<span class="cm-md-table-check-label">${renderInline(cb.label, ctx)}</span>` : ""}</div>`
                : renderInline(rawCell, ctx);
              return `<td style="text-align:${aligns[idx] || "left"}">${inner}</td>`;
            })
            .join("");
          return `<tr>${tds}</tr>`;
        })
        .join("");
      blocks.push({
        id: nextId("tbl"),
        line: lineNo,
        html: `<div class="cm-md-table-wrap" data-line="${lineNo}"><table class="cm-md-table"><thead><tr>${ths}</tr></thead><tbody>${trs}</tbody></table></div>`,
      });
      continue;
    }

    if (trimmed.startsWith(">")) {
      const calloutMatch =
        /^>\s*\[!(NOTE|TIP|WARNING|IMPORTANT|INFO|CAUTION)\]\s*(.*)$/i.exec(trimmed);
      const qLines: string[] = [];
      if (calloutMatch) {
        const kind = calloutMatch[1].toLowerCase();
        const customTitle = calloutMatch[2]?.trim() || "";
        const calloutIcons: Record<string, string> = {
          note: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>`,
          tip: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 14c.2-1 .7-1.7 1.5-2.5 1-.9 1.5-2.2 1.5-3.5A6 6 0 0 0 6 8c0 1 .2 2.2 1.5 3.5.7.7 1.3 1.5 1.5 2.5"/><path d="M9 18h6"/><path d="M10 22h4"/></svg>`,
          warning: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"/><path d="M12 9v4"/><path d="M12 17h.01"/></svg>`,
          important: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M12 8v4"/><path d="M12 16h.01"/></svg>`,
          info: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/></svg>`,
          caution: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 0 0 2.5 2.5z"/></svg>`,
        };
        const iconSvg = calloutIcons[kind] || calloutIcons.note;
        i++;
        while (i < lines.length && lines[i].trim().startsWith(">")) {
          qLines.push(lines[i].trim().replace(/^>\s?/, ""));
          i++;
        }
        const titleHtml = customTitle
          ? `<span class="cm-md-callout-badge has-title">${iconSvg}<span>${calloutMatch[1].toUpperCase()}</span></span><span>${renderInline(customTitle, ctx)}</span>`
          : `<span class="cm-md-callout-badge">${iconSvg}<span>${calloutMatch[1].toUpperCase()}</span></span>`;
        const bodyHtml =
          qLines.length > 0
            ? `<p>${qLines.map((l) => renderInline(l, ctx)).join("<br/>")}</p>`
            : "";
        blocks.push({
          id: nextId("callout"),
          line: lineNo,
          html:
            `<div class="preview-callout cm-md-callout-${kind}" data-line="${lineNo}">` +
            `<div class="preview-callout-title">${titleHtml}</div>` +
            `${bodyHtml}</div>`,
        });
      } else {
        while (i < lines.length && lines[i].trim().startsWith(">")) {
          qLines.push(lines[i].trim().replace(/^>\s?/, ""));
          i++;
        }
        blocks.push({
          id: nextId("quote"),
          line: lineNo,
          html: `<blockquote class="preview-quote" data-line="${lineNo}">${qLines
            .map((l) => renderInline(l, ctx))
            .join("<br/>")}</blockquote>`,
        });
      }
      continue;
    }

    if (/^\s*[-*+]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) {
        const rawIndent = /^(\s*)/.exec(lines[i])?.[1] || "";
        const spaces = rawIndent.replace(/\t/g, "  ").length;
        const depth = Math.min(6, Math.floor(spaces / 2));
        const taskM = /^\s*[-*+]\s+\[([ xX])\]\s*(.*)$/.exec(lines[i]);
        if (taskM) {
          const checked = taskM[1].toLowerCase() === "x";
          const taskLineNo = i + 1;
          const indentAttr = depth > 0 ? ` style="padding-left:${depth * 18}px"` : "";
          items.push(
            `<li class="preview-task-item ${checked ? "done" : ""}"${indentAttr}>` +
              `<input type="checkbox" data-task-line="${taskLineNo}" ${checked ? "checked" : ""} class="cm-md-checkbox" />` +
              `<span>${renderInline(taskM[2], ctx)}</span></li>`
          );
        } else {
          const contentText = lines[i].replace(/^\s*[-*+]\s+/, "");
          const indentAttr = depth > 0 ? ` style="margin-left:${depth * 18}px"` : "";
          items.push(`<li${indentAttr}>${renderInline(contentText, ctx)}</li>`);
        }
        i++;
      }
      blocks.push({
        id: nextId("ul"),
        line: lineNo,
        html: `<ul class="preview-list" data-line="${lineNo}">${items.join("")}</ul>`,
      });
      continue;
    }

    if (/^\s*\d+\.\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        const rawIndent = /^(\s*)/.exec(lines[i])?.[1] || "";
        const spaces = rawIndent.replace(/\t/g, "  ").length;
        const depth = Math.min(6, Math.floor(spaces / 2));
        const indentAttr = depth > 0 ? ` style="margin-left:${depth * 18}px"` : "";
        const contentText = lines[i].replace(/^\s*\d+\.\s+/, "");
        items.push(`<li${indentAttr}>${renderInline(contentText, ctx)}</li>`);
        i++;
      }
      blocks.push({
        id: nextId("ol"),
        line: lineNo,
        html: `<ol class="preview-olist" data-line="${lineNo}">${items.join("")}</ol>`,
      });
      continue;
    }

    const paraLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() !== "" &&
      !/^(#{1,6}\s|>|\s*[-*+]\s|\s*\d+\.\s|(\s*[-*_]\s*){3,}$)/.test(lines[i]) &&
      !detectFenceOpen(lines[i])
    ) {
      const nextTrim = lines[i].trim();
      if (nextTrim.startsWith("$$")) break;
      if (/^\[\^[A-Za-z0-9_-]+\]:\s+/.test(nextTrim)) break;
      const nextTrans = /^!\[\[([^\]|\n]+)(?:\|([^\]\n]+))?\]\]$/.exec(nextTrim);
      if (nextTrans && !isImageTarget(nextTrans[1])) break;
      if (lines[i].includes("|") && i + 1 < lines.length && isTableSep(lines[i + 1])) {
        break;
      }
      paraLines.push(lines[i]);
      i++;
    }
    blocks.push({
      id: nextId("p"),
      line: lineNo,
      html: `<p class="preview-p" data-line="${lineNo}">${paraLines
        .map((l) => renderInline(l.replace(/\s+\^[A-Za-z0-9_-]+\s*$/, ""), ctx))
        .join("<br/>")}</p>`,
    });
  }

  if (footnotes.length > 0) {
    const itemsHtml = footnotes
      .map(
        (fn) =>
          `<li id="fn-${escapeHtml(fn.id)}" data-line="${fn.line}"><span class="preview-fn-id">[^${escapeHtml(fn.id)}]</span> ${renderInline(fn.text, ctx)}</li>`
      )
      .join("");
    blocks.push({
      id: "footnotes-section",
      line: footnotes[0].line,
      html: `<section class="preview-footnotes"><hr class="cm-md-hr" /><ol class="preview-footnotes-list">${itemsHtml}</ol></section>`,
    });
  }

  return blocks;
}

export const MarkdownPreview = memo(forwardRef<MarkdownPreviewHandle, MarkdownPreviewProps>(
  function MarkdownPreview(
    {
      notePath,
      content,
      notes,
      assets,
      foldedLines,
      autoFocus = true,
      onFoldedLinesChange,
      onUpdateContent,
      onFollowLink,
      onClickTag,
      onOpenImage,
      onOpenMermaid,
      onHoverWikilink,
      onLeaveWikilink,
      onLoadTransclusion,
      onScrollRatioChange,
    },
    ref
  ) {
    const lang = useLanguage();
    const containerRef = useRef<HTMLDivElement | null>(null);
    const programmaticScrollRef = useRef(false);
    const programmaticScrollTimerRef = useRef<number | null>(null);
    const collapsedHeadings = useMemo(() => new Set<number>(foldedLines), [foldedLines]);

    useEffect(() => {
      return () => {
        if (programmaticScrollTimerRef.current !== null) {
          window.clearTimeout(programmaticScrollTimerRef.current);
        }
      };
    }, []);

    useEffect(() => {
      if (autoFocus) {
        containerRef.current?.focus({ preventScroll: true });
      }
    }, [autoFocus]);

    const existingKeys = useMemo(() => {
      const set = new Set<string>();
      for (const n of notes) {
        set.add(n.name.toLowerCase());
        set.add(n.path.replace(/\.md$/i, "").toLowerCase());
      }
      return set;
    }, [notes]);

    const deferredContent = useDeferredValue(content);
    const blocks = useMemo(
      () => parseMarkdownBlocks(deferredContent, { existingKeys, assets, notePath }),
      [deferredContent, existingKeys, assets, notePath, lang]
    );

    useImperativeHandle(ref, () => ({
      scrollToLine(line: number) {
        const enclosing = new Set<number>();
        const stack: { line: number; level: number }[] = [];
        for (let i = 0; i < blocks.length; i++) {
          const b = blocks[i];
          if (b.line > line) break;
          if (b.headingLevel !== undefined) {
            while (stack.length > 0 && stack[stack.length - 1].level >= b.headingLevel) {
              stack.pop();
            }
            if (b.line < line) {
              stack.push({ line: b.line, level: b.headingLevel });
            }
          }
        }
        for (const h of stack) enclosing.add(h.line);
        if (enclosing.size > 0 && foldedLines.some((hLine) => enclosing.has(hLine))) {
          onFoldedLinesChange(foldedLines.filter((hLine) => !enclosing.has(hLine)));
        }
        setTimeout(() => {
          const container = containerRef.current;
          if (!container) return;
          let target = container.querySelector(`[data-line="${line}"]`);
          if (!target) {
            const all = container.querySelectorAll<HTMLElement>("[data-line]");
            let bestLine = -1;
            for (const el of all) {
              const elLine = Number(el.getAttribute("data-line"));
              if (Number.isFinite(elLine) && elLine <= line && elLine > bestLine) {
                bestLine = elLine;
                target = el;
              }
            }
          }
          if (target) {
            target.scrollIntoView({ behavior: "smooth", block: "center" });
          }
        }, 20);
      },
      getScrollRatio() {
        const el = containerRef.current;
        if (!el) return 0;
        const maxScroll = el.scrollHeight - el.clientHeight;
        return maxScroll > 0 ? Math.max(0, Math.min(1, el.scrollTop / maxScroll)) : 0;
      },
      setScrollRatio(ratio: number) {
        const el = containerRef.current;
        if (!el) return;
        const maxScroll = Math.max(0, el.scrollHeight - el.clientHeight);
        programmaticScrollRef.current = true;
        el.scrollTop = Math.max(0, Math.min(1, ratio)) * maxScroll;
        if (programmaticScrollTimerRef.current !== null) {
          window.clearTimeout(programmaticScrollTimerRef.current);
        }
        programmaticScrollTimerRef.current = window.setTimeout(() => {
          programmaticScrollRef.current = false;
          programmaticScrollTimerRef.current = null;
        }, 80);
      },
      foldAll() {
        const all: number[] = [];
        for (let idx = 0; idx < blocks.length; idx++) {
          const b = blocks[idx];
          if (b.headingLevel === undefined) continue;
          const hasChildren =
            idx + 1 < blocks.length &&
            (blocks[idx + 1].headingLevel === undefined ||
              blocks[idx + 1].headingLevel! > b.headingLevel);
          if (hasChildren) all.push(b.line);
        }
        onFoldedLinesChange(all);
      },
      unfoldAll() {
        onFoldedLinesChange([]);
      },
    }), [blocks, foldedLines, onFoldedLinesChange]);

    const toggleHeading = (line: number) => {
      const next = new Set(foldedLines);
      if (next.has(line)) next.delete(line);
      else next.add(line);
      onFoldedLinesChange(Array.from(next).sort((a, b) => a - b));
    };

    const updateFenceBlock = (
      startLineNo: number,
      opts: { newLang?: string; format?: boolean }
    ) => {
      if (!onUpdateContent) return;
      const lines = content.split(/\r?\n/);
      const idx = startLineNo - 1;
      if (idx < 0 || idx >= lines.length) return;
      const open = detectFenceOpen(lines[idx]);
      if (!open) return;

      let closeIdx = idx + 1;
      while (closeIdx < lines.length && !isFenceClose(lines[closeIdx], open.char, open.len)) {
        closeIdx++;
      }
      if (closeIdx >= lines.length) return;

      const indentMatch = /^(\s*)/.exec(lines[idx]);
      const prefix = (indentMatch ? indentMatch[1] : "") + open.char.repeat(open.len);

      if (opts.newLang !== undefined) {
        const cleanLang = opts.newLang === "text" ? "" : opts.newLang;
        lines[idx] = `${prefix}${cleanLang}`;
      }

      if (opts.format) {
        const body = lines.slice(idx + 1, closeIdx).join("\n");
        const lang = opts.newLang ?? open.lang;
        const formatted = formatCodeBlock(body, lang || "text");
        lines.splice(idx + 1, closeIdx - (idx + 1), ...formatted.split(/\r?\n/));
      }

      onUpdateContent(lines.join("\n"));
    };

    const toggleTaskLine = (lineNo: number) => {
      if (!onUpdateContent) return;
      const eol = content.includes("\r\n") ? "\r\n" : "\n";
      const lines = content.split(/\r?\n/);
      const idx = lineNo - 1;
      if (idx < 0 || idx >= lines.length) return;
      const line = lines[idx];
      const match = /^(\s*[-*+]\s+\[)([ xX])(\])/.exec(line);
      if (!match) return;
      const nextState = match[2] === " " ? "x" : " ";
      lines[idx] = `${match[1]}${nextState}${match[3]}${line.slice(match[0].length)}`;
      onUpdateContent(lines.join(eol));
    };

    const handleChange = (e: React.ChangeEvent<HTMLDivElement>) => {
      const target = e.target as HTMLElement | null;
      if (!target) return;
      const taskLineAttr = target.getAttribute("data-task-line");
      if (taskLineAttr && target instanceof HTMLInputElement) {
        toggleTaskLine(Number(taskLineAttr));
        return;
      }
      const lineAttr = target.getAttribute("data-code-lang-select");
      if (lineAttr && target instanceof HTMLSelectElement) {
        updateFenceBlock(Number(lineAttr), { newLang: target.value });
      }
    };

    const handleClick = (e: React.MouseEvent<HTMLDivElement>) => {
      const target = e.target as HTMLElement | null;
      if (!target) return;

      const formatBtn = target.closest("[data-format-btn]") as HTMLElement | null;
      if (formatBtn) {
        const startLine = Number(formatBtn.getAttribute("data-format-btn"));
        if (startLine > 0) {
          updateFenceBlock(startLine, { format: true });
          formatBtn.textContent = t("preview.formatted");
          formatBtn.classList.add("copied");
          setTimeout(() => {
            formatBtn.textContent = t("preview.format");
            formatBtn.classList.remove("copied");
          }, 1200);
        }
        return;
      }

      const copyBtn = target.closest("[data-copy-btn]") as HTMLElement | null;
      if (copyBtn) {
        const codeBlock = copyBtn.closest(".preview-codeblock");
        const codeText = codeBlock?.querySelector("pre code")?.textContent || "";
        navigator.clipboard?.writeText(codeText);
        copyBtn.textContent = t("preview.copied");
        copyBtn.classList.add("copied");
        setTimeout(() => {
          copyBtn.textContent = t("preview.copy");
          copyBtn.classList.remove("copied");
        }, 1200);
        return;
      }

      const imgEl = target.closest("[data-lightbox-src]") as HTMLElement | null;
      if (imgEl && onOpenImage) {
        const src = imgEl.getAttribute("data-lightbox-src");
        const alt = imgEl.getAttribute("data-lightbox-alt") || "";
        if (src) {
          e.preventDefault();
          onOpenImage(src, alt);
        }
        return;
      }

      const wikiEl = target.closest("[data-wikilink]") as HTMLElement | null;
      if (wikiEl) {
        const targetName = wikiEl.getAttribute("data-wikilink");
        if (targetName) {
          e.preventDefault();
          onFollowLink(targetName);
        }
        return;
      }

      const tagEl = target.closest("[data-tag]") as HTMLElement | null;
      if (tagEl) {
        const tag = tagEl.getAttribute("data-tag");
        if (tag) {
          e.preventDefault();
          onClickTag(tag);
        }
        return;
      }

      const fnAnchor = target.closest('a[href^="#fn-"]') as HTMLAnchorElement | null;
      if (fnAnchor && containerRef.current) {
        const targetId = fnAnchor.getAttribute("href")?.slice(1);
        if (targetId) {
          e.preventDefault();
          const fnEl = containerRef.current.querySelector(`[id="${CSS.escape(targetId)}"]`);
          fnEl?.scrollIntoView({ behavior: "smooth", block: "center" });
        }
        return;
      }

      const linkEl = target.closest("[data-external-url]") as HTMLElement | null;
      if (linkEl) {
        const url = linkEl.getAttribute("data-external-url");
        if (url) {
          e.preventDefault();
          void openExternalUrl(url);
        }
      }
    };

    let hiddenUnderLevel: number | null = null;
    const rendered: React.ReactNode[] = [];

    for (let idx = 0; idx < blocks.length; idx++) {
      const b = blocks[idx];
      if (b.headingLevel !== undefined) {
        if (hiddenUnderLevel !== null && b.headingLevel <= hiddenUnderLevel) {
          hiddenUnderLevel = null;
        }
        if (hiddenUnderLevel !== null) {
          continue;
        }
        const isCollapsed = collapsedHeadings.has(b.line);
        const hasChildren =
          idx + 1 < blocks.length &&
          (blocks[idx + 1].headingLevel === undefined ||
            blocks[idx + 1].headingLevel! > b.headingLevel);

        const Tag = `h${b.headingLevel}` as "h1" | "h2" | "h3" | "h4" | "h5" | "h6";
        rendered.push(
          <Tag
            key={b.id}
            className={`preview-heading preview-h${b.headingLevel} ${isCollapsed ? "is-collapsed" : ""}`}
            data-line={b.line}
          >
            {hasChildren && (
              <button
                type="button"
                className={`cm-md-heading-fold ${isCollapsed ? "is-folded" : ""}`}
                data-preview-ui="true"
                onClick={() => toggleHeading(b.line)}
                title={isCollapsed ? t("preview.expandSection") : t("preview.collapseSection")}
                aria-label={isCollapsed ? t("preview.expandSection") : t("preview.collapseSection")}
              >
                <svg
                  width="13"
                  height="13"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <polyline points={isCollapsed ? "9 18 15 12 9 6" : "6 9 12 15 18 9"} />
                </svg>
              </button>
            )}
            <span dangerouslySetInnerHTML={{ __html: b.html }} />
            {isCollapsed && (
              <button
                type="button"
                className="cm-md-fold-placeholder"
                data-preview-ui="true"
                onClick={() => toggleHeading(b.line)}
                title={t("preview.clickExpandSection")}
              >
                ···
              </button>
            )}
          </Tag>
        );

        if (isCollapsed) {
          hiddenUnderLevel = b.headingLevel;
        }
      } else {
        if (hiddenUnderLevel !== null) continue;
        if (b.mermaidCode !== undefined) {
          rendered.push(
            <PreviewMermaidBlock
              key={b.id}
              code={b.mermaidCode}
              line={b.line}
              onOpenMermaid={onOpenMermaid}
            />
          );
        } else if (b.querySource !== undefined) {
          rendered.push(
            <PreviewQueryBlock
              key={b.id}
              source={b.querySource}
              line={b.line}
              notes={notes}
              onFollowLink={onFollowLink}
              onClickTag={onClickTag}
            />
          );
        } else if (b.transclusion !== undefined) {
          rendered.push(
            <PreviewTransclusionBlock
              key={b.id}
              rawTarget={b.transclusion.rawTarget}
              pipeAlias={b.transclusion.pipeAlias}
              line={b.line}
              existingKeys={existingKeys}
              assets={assets}
              notePath={notePath}
              onLoadTransclusion={onLoadTransclusion}
              onFollowLink={onFollowLink}
            />
          );
        } else {
          rendered.push(
            <div key={b.id} dangerouslySetInnerHTML={{ __html: b.html }} />
          );
        }
      }
    }

    const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
      const el = containerRef.current;
      if (!el) return;
      const target = e.target as HTMLElement | null;
      if (target && ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName)) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;

      if (e.key === "ArrowDown" || e.key === "j") {
        e.preventDefault();
        el.scrollBy({ top: 72, behavior: "smooth" });
      } else if (e.key === "ArrowUp" || e.key === "k") {
        e.preventDefault();
        el.scrollBy({ top: -72, behavior: "smooth" });
      } else if (e.key === "PageDown" || (e.key === " " && !e.shiftKey)) {
        e.preventDefault();
        el.scrollBy({ top: el.clientHeight * 0.8, behavior: "smooth" });
      } else if (e.key === "PageUp" || (e.key === " " && e.shiftKey)) {
        e.preventDefault();
        el.scrollBy({ top: -el.clientHeight * 0.8, behavior: "smooth" });
      } else if (e.key === "Home") {
        e.preventDefault();
        el.scrollTo({ top: 0, behavior: "smooth" });
      } else if (e.key === "End") {
        e.preventDefault();
        el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
      } else if (e.key === "]" || e.key === "[") {
        e.preventDefault();
        const headingsEls = Array.from(el.querySelectorAll<HTMLElement>(".preview-heading"));
        if (headingsEls.length === 0) return;
        const curTop = el.scrollTop + 28;
        if (e.key === "]") {
          const next = headingsEls.find((h) => h.offsetTop > curTop + 4);
          if (next) next.scrollIntoView({ behavior: "smooth", block: "start" });
        } else {
          const prevs = headingsEls.filter((h) => h.offsetTop < curTop - 24);
          const prev = prevs[prevs.length - 1];
          if (prev) prev.scrollIntoView({ behavior: "smooth", block: "start" });
        }
      }
    };

    const handleMouseOver = (e: React.MouseEvent<HTMLDivElement>) => {
      if (!onHoverWikilink) return;
      const target = e.target as HTMLElement | null;
      const wikiEl = target?.closest("[data-wikilink]") as HTMLElement | null;
      if (wikiEl) {
        const targetName = wikiEl.getAttribute("data-wikilink");
        if (targetName) {
          onHoverWikilink(targetName, wikiEl.getBoundingClientRect(), e.metaKey || e.ctrlKey);
        }
      }
    };

    const handleMouseOut = (e: React.MouseEvent<HTMLDivElement>) => {
      if (!onLeaveWikilink) return;
      const target = e.target as HTMLElement | null;
      const wikiEl = target?.closest("[data-wikilink]") as HTMLElement | null;
      if (wikiEl) {
        const related = e.relatedTarget as HTMLElement | null;
        if (!related || !wikiEl.contains(related)) {
          onLeaveWikilink();
        }
      }
    };

    const handleCopy = (e: React.ClipboardEvent<HTMLDivElement>) => {
      const container = containerRef.current;
      if (!container || !e.clipboardData) return;
      const target = e.target as HTMLElement | null;
      if (target && ["INPUT", "TEXTAREA"].includes(target.tagName)) return;

      const selection = window.getSelection();
      if (!selection || selection.isCollapsed || selection.rangeCount === 0) return;

      const wrapper = document.createElement("div");
      let hasSelectionInPreview = false;
      for (let i = 0; i < selection.rangeCount; i++) {
        const range = selection.getRangeAt(i);
        if (
          container.contains(range.commonAncestorContainer) ||
          range.intersectsNode(container)
        ) {
          hasSelectionInPreview = true;
          wrapper.appendChild(range.cloneContents());
        }
      }
      if (!hasSelectionInPreview) return;

      const { html, text } = buildCleanPreviewClipboardData(wrapper);
      e.clipboardData.setData("text/html", html);
      e.clipboardData.setData("text/plain", text);
      e.preventDefault();
    };

    return (
      <div
        ref={containerRef}
        tabIndex={0}
        className="preview-readonly"
        onClick={handleClick}
        onChange={handleChange}
        onCopy={handleCopy}
        onKeyDown={handleKeyDown}
        onMouseOver={handleMouseOver}
        onMouseOut={handleMouseOut}
        onScroll={(e) => {
          if (programmaticScrollRef.current || !onScrollRatioChange) return;
          const el = e.currentTarget;
          const maxScroll = el.scrollHeight - el.clientHeight;
          onScrollRatioChange(maxScroll > 0 ? el.scrollTop / maxScroll : 0);
        }}
      >
        <div className="preview-inner">{rendered}</div>
      </div>
    );
  }
));
