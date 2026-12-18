import { detectFenceOpen, isFenceClose, parseFrontmatterLines } from "../editor/livePreview";
import { highlightCodeToHtml } from "../editor/codeUtils";
import { renderMermaidSvg } from "../editor/mermaidRenderer";
import { INLINE_MATH_RE, renderMathBlock, renderMathInline } from "../editor/mathRenderer";
import { isImageTarget, parseImageEmbedMeta, resolveImageSrc } from "./vaultAssets";
import {
  parseTransclusionTarget,
  renderTranscludedMarkdownToHtml,
  stripFrontmatter,
  type TransclusionLoader,
} from "./transclusion";
import { executeDataviewQuery, getNoteFieldValue, parseQueryBlock } from "./dataview";
import { isLightTheme } from "./settings";
import type { NoteMeta, ThemeMode } from "../types";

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

function splitTableRow(line: string): string[] {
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
  const cells = splitTableRow(trimmed);
  return cells.length > 0 && cells.every((c) => /^:?-{3,}:?$/.test(c));
}

function parseAligns(line: string): string[] {
  return splitTableRow(line).map((c) => {
    const l = c.startsWith(":");
    const r = c.endsWith(":");
    if (l && r) return "center";
    if (r) return "right";
    return "left";
  });
}

/**
 * Produces clean, standard, portable Markdown from a vault note:
 * strips YAML frontmatter, converts `[[Target|Alias]]` / `[[Target]]` to plain text,
 * and optionally expands note transclusions inline.
 */
export async function buildCleanMarkdown(
  markdown: string,
  loadTransclusion?: TransclusionLoader
): Promise<string> {
  const body = stripFrontmatter(markdown);
  const lines = body.split(/\r?\n/);
  const out: string[] = [];
  let fence: { char: string; len: number } | null = null;

  for (const line of lines) {
    if (fence) {
      out.push(line);
      if (isFenceClose(line, fence.char, fence.len)) fence = null;
      continue;
    }
    const open = detectFenceOpen(line);
    if (open) {
      fence = { char: open.char, len: open.len };
      out.push(line);
      continue;
    }

    const trimmed = line.trim();
    const transMatch = /^!\[\[([^\]|\n]+)(?:\|([^\]\n]+))?\]\]$/.exec(trimmed);
    if (transMatch && !isImageTarget(transMatch[1]) && loadTransclusion) {
      const res = await loadTransclusion(transMatch[1].trim());
      if (res.found && res.markdown.trim()) {
        out.push(stripFrontmatter(res.markdown).trim());
        continue;
      }
    }

    // Convert wikilinks outside inline code to clean text
    const codeStash: string[] = [];
    const maskedLine = line.replace(/`[^`\n]+`/g, (m) => {
      const idx = codeStash.length;
      codeStash.push(m);
      return `\u0000IC${idx}\u0000`;
    });
    const converted = maskedLine
      .replace(/(?<!\!)\[\[([^\]|\n]+)(?:\|([^\]\n]+))?\]\]/g, (_m, target, alias) => {
        const label = (alias || target).trim();
        return label.includes("#") ? label.split("#")[0].trim() : label;
      })
      .replace(/\u0000IC(\d+)\u0000/g, (_m, idx) => codeStash[Number(idx)] || "");
    out.push(converted);
  }

  return out.join("\n").replace(/\n{3,}/g, "\n\n").trim() + "\n";
}

async function tryInlineImageAsDataUrl(url: string): Promise<string> {
  if (typeof fetch !== "function" || typeof FileReader === "undefined") return url;
  if (url.startsWith("data:") || url.startsWith("http://") || url.startsWith("https://")) {
    return url;
  }
  try {
    const resp = await fetch(url);
    if (!resp.ok) return url;
    const blob = await resp.blob();
    return await new Promise<string>((resolve) => {
      const reader = new FileReader();
      reader.onloadend = () => resolve(typeof reader.result === "string" ? reader.result : url);
      reader.onerror = () => resolve(url);
      reader.readAsDataURL(blob);
    });
  } catch {
    return url;
  }
}

function captureThemeCssVars(theme: ThemeMode): Record<string, string> {
  const light = isLightTheme(theme);
  const defaults: Record<string, string> = light
    ? {
        "--bg": "#ffffff",
        "--bg-elevated": "#f6f7f9",
        "--text": "#111827",
        "--text-muted": "#6b7280",
        "--border": "#e5e7eb",
        "--accent": "#2f6feb",
        "--syn-keyword": "#7c3aed",
        "--syn-string": "#15803d",
        "--syn-number": "#b45309",
        "--syn-comment": "#6b7280",
        "--syn-func": "#1d4ed8",
        "--syn-type": "#0f766e",
        "--syn-prop": "#be123c",
        "--syn-operator": "#374151",
        "--syn-var": "#111827",
      }
    : {
        "--bg": "#0e1015",
        "--bg-elevated": "#161a24",
        "--text": "#eef2f8",
        "--text-muted": "#9aa4b8",
        "--border": "#262c3a",
        "--accent": "#7aa2f7",
        "--syn-keyword": "#bb9af7",
        "--syn-string": "#9ece6a",
        "--syn-number": "#ff9e64",
        "--syn-comment": "#6c7693",
        "--syn-func": "#7aa2f7",
        "--syn-type": "#7dcfff",
        "--syn-prop": "#73daca",
        "--syn-operator": "#89ddff",
        "--syn-var": "#e2e8f0",
      };

  if (typeof window !== "undefined" && typeof document !== "undefined") {
    const cs = getComputedStyle(document.documentElement);
    for (const key of Object.keys(defaults)) {
      const val = cs.getPropertyValue(key).trim();
      if (val) defaults[key] = val;
    }
  }
  return defaults;
}

export interface ExportHtmlOptions {
  title: string;
  markdown: string;
  theme: ThemeMode;
  notes: NoteMeta[];
  assets: Record<string, string>;
  notePath: string;
  loadTransclusion?: TransclusionLoader;
  renderMermaid?: (code: string) => Promise<{ svg: string } | { error: string }>;
}

/**
 * Renders the note into a 100% offline, self-contained HTML document with:
 * - Active theme CSS tokens & print-ready pagination
 * - Syntax-highlighted code blocks
 * - Inline rendered Mermaid SVGs
 * - Expanded note/section transclusions
 * - Rendered Dataview query tables
 */
export async function buildStandaloneHtml(opts: ExportHtmlOptions): Promise<string> {
  const {
    title,
    markdown,
    theme,
    notes,
    assets,
    notePath,
    loadTransclusion,
    renderMermaid = renderMermaidSvg,
  } = opts;

  const existingKeys = new Set<string>();
  for (const n of notes) {
    existingKeys.add(n.name.toLowerCase());
    existingKeys.add(n.path.replace(/\.md$/i, "").toLowerCase());
  }

  const vars = captureThemeCssVars(theme);
  const imageCache = new Map<string, string>();

  const resolveExportImage = async (rawTarget: string): Promise<string | null> => {
    const resolved = resolveImageSrc(rawTarget, assets, notePath);
    if (!resolved) return null;
    if (imageCache.has(resolved)) return imageCache.get(resolved)!;
    const inlined = await tryInlineImageAsDataUrl(resolved);
    imageCache.set(resolved, inlined);
    return inlined;
  };

  // Pre-collect image references so inline rendering can stay synchronous
  const imageTargets = new Set<string>();
  for (const m of markdown.matchAll(/!\[\[([^\]|\n]+)(?:\|[^\]\n]+)?\]\]/g)) {
    if (isImageTarget(m[1])) imageTargets.add(m[1].trim());
  }
  for (const m of markdown.matchAll(/!\[[^\]]*\]\(([^)\n]+)\)/g)) {
    imageTargets.add(m[1].trim());
  }
  const resolvedImageMap = new Map<string, string>();
  for (const target of imageTargets) {
    const dataUrl = await resolveExportImage(target);
    if (dataUrl) resolvedImageMap.set(target, dataUrl);
  }

  const renderInline = (raw: string): string => {
    const codeTokens: string[] = [];
    let text = raw.replace(/`([^`\n]+)`/g, (_m, code) => {
      const idx = codeTokens.length;
      codeTokens.push(`<code class="inline-code">${escapeHtml(code)}</code>`);
      return `\u0000CODE${idx}\u0000`;
    });

    if (text.includes("$")) {
      text = text.replace(new RegExp(INLINE_MATH_RE.source, "g"), (_m, tex) => {
        const idx = codeTokens.length;
        codeTokens.push(`<span class="math-inline">${renderMathInline(tex)}</span>`);
        return `\u0000CODE${idx}\u0000`;
      });
    }

    text = escapeHtml(text);

    const stashHtml = (html: string): string => {
      const idx = codeTokens.length;
      codeTokens.push(html);
      return `\u0000CODE${idx}\u0000`;
    };

    text = text.replace(
      /!\[\[([^\]|\n]+)(?:\|([^\]\n]+))?\]\]/g,
      (full, target, pipe) => {
        const rawTarget = unescapeHtml(target).trim();
        if (!isImageTarget(rawTarget)) return full;
        const meta = parseImageEmbedMeta(rawTarget, pipe ? unescapeHtml(pipe) : undefined);
        const src = resolvedImageMap.get(meta.target) || resolveImageSrc(meta.target, assets, notePath);
        if (!src) return stashHtml(`<span class="missing">[${escapeHtml(rawTarget)}]</span>`);
        const w = meta.width ? ` style="width:${meta.width}px"` : "";
        return stashHtml(`<img class="md-img" src="${escapeHtml(src)}" alt="${escapeHtml(meta.alt)}"${w} />`);
      }
    );

    text = text.replace(/!\[([^\]]*)\]\(([^)\n]+)\)/g, (_m, alt, src) => {
      const rawSrc = unescapeHtml(src).trim();
      const resolved = resolvedImageMap.get(rawSrc) || resolveImageSrc(rawSrc, assets, notePath);
      if (!resolved) {
        return stashHtml(`<span class="missing">[${escapeHtml(unescapeHtml(alt) || rawSrc)}]</span>`);
      }
      return stashHtml(`<img class="md-img" src="${escapeHtml(resolved)}" alt="${escapeHtml(unescapeHtml(alt))}" />`);
    });

    text = text.replace(/\[\[([^\]|\n]+)(?:\|([^\]\n]+))?\]\]/g, (_m, target, alias) => {
      const label = (alias ? unescapeHtml(alias) : unescapeHtml(target)).trim();
      return stashHtml(`<span class="wikilink">${escapeHtml(label)}</span>`);
    });

    text = text.replace(
      /\[([^\]\n]+)\]\(((?:https?:\/\/|mailto:)[^\s)]+)\)/g,
      (_m, label, url) => stashHtml(`<a href="${url}" target="_blank" rel="noopener noreferrer">${label}</a>`)
    );

    text = text.replace(/\*\*\*([^*\n]+)\*\*\*/g, `<strong><em>$1</em></strong>`);
    text = text.replace(/\*\*([^*\n]+)\*\*/g, `<strong>$1</strong>`);
    text = text.replace(/(?<!\*)\*([^*\n]+)\*(?!\*)/g, `<em>$1</em>`);
    text = text.replace(/~~([^~\n]+)~~/g, `<del>$1</del>`);
    text = text.replace(/==([^=\n]+)==/g, `<mark>$1</mark>`);
    text = text.replace(
      /(^|[\s(])(#[A-Za-zÀ-ÿ0-9][A-Za-zÀ-ÿ0-9_\-/]*)/g,
      (_m, pre, tag) => `${pre}<span class="tag">${tag}</span>`
    );

    return text.replace(/\u0000CODE(\d+)\u0000/g, (_m, idx) => codeTokens[Number(idx)] || "");
  };

  const lines = markdown.split(/\r?\n/);
  const htmlBlocks: string[] = [];
  let i = 0;

  // Frontmatter
  if (lines.length >= 3 && lines[0].trim() === "---") {
    let closeIdx = -1;
    for (let k = 1; k < Math.min(lines.length, 120); k++) {
      const t = lines[k].trim();
      if (t === "---" || t === "...") {
        closeIdx = k;
        break;
      }
    }
    if (closeIdx > 0) {
      const entries = parseFrontmatterLines(lines.slice(1, closeIdx));
      if (entries.length > 0) {
        const rows = entries
          .map(
            (e) =>
              `<div class="fm-row"><span class="fm-key">${escapeHtml(e.key)}</span><span class="fm-val">${e.values
                .map((v) => escapeHtml(v))
                .join(", ")}</span></div>`
          )
          .join("");
        htmlBlocks.push(`<section class="frontmatter">${rows}</section>`);
      }
      i = closeIdx + 1;
    }
  }

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();
    if (!trimmed) {
      i++;
      continue;
    }

    const fenceOpen = detectFenceOpen(line);
    if (fenceOpen) {
      const body: string[] = [];
      i++;
      while (i < lines.length && !isFenceClose(lines[i], fenceOpen.char, fenceOpen.len)) {
        body.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++;
      const rawCode = body.join("\n");
      const langLow = (fenceOpen.lang || "text").toLowerCase();

      if (langLow === "mermaid") {
        const rendered = await renderMermaid(rawCode);
        if ("svg" in rendered) {
          htmlBlocks.push(`<div class="mermaid-block">${rendered.svg}</div>`);
        } else {
          htmlBlocks.push(`<pre class="code-block"><code>${escapeHtml(rawCode)}</code></pre>`);
        }
      } else if (langLow === "query" || langLow === "dataview") {
        const res = executeDataviewQuery(notes, parseQueryBlock(rawCode));
        const ths = [`<th>Note</th>`, ...res.columns.map((c) => `<th>${escapeHtml(c)}</th>`)].join("");
        const trs = res.notes
          .map((n) => {
            const tds = [
              `<td><strong>${escapeHtml(n.name)}</strong></td>`,
              ...res.columns.map((c) => `<td>${escapeHtml(getNoteFieldValue(n, c) || "—")}</td>`),
            ].join("");
            return `<tr>${tds}</tr>`;
          })
          .join("");
        htmlBlocks.push(`<div class="table-wrap"><table><thead><tr>${ths}</tr></thead><tbody>${trs}</tbody></table></div>`);
      } else {
        const highlighted = highlightCodeToHtml(rawCode, langLow);
        htmlBlocks.push(`<pre class="code-block"><code>${highlighted}</code></pre>`);
      }
      continue;
    }

    // Standalone transclusion
    const transMatch = /^!\[\[([^\]|\n]+)(?:\|([^\]\n]+))?\]\]$/.exec(trimmed);
    if (transMatch && !isImageTarget(transMatch[1])) {
      const parsed = parseTransclusionTarget(transMatch[1], transMatch[2]);
      if (loadTransclusion) {
        const res = await loadTransclusion(transMatch[1].trim());
        if (res.found && (!parsed.section || res.sectionFound)) {
          const bodyHtml = renderTranscludedMarkdownToHtml(
            res.markdown,
            existingKeys,
            assets,
            res.path || notePath
          );
          htmlBlocks.push(
            `<aside class="transclusion"><div class="transclusion-title">${escapeHtml(
              parsed.alias || parsed.noteName
            )}${parsed.section ? ` <span>#${escapeHtml(parsed.section)}</span>` : ""}</div>${bodyHtml}</aside>`
          );
          i++;
          continue;
        }
      }
    }

    // Block Math $$...$$
    if (trimmed.startsWith("$$")) {
      const singleMath = /^\$\$(.+?)\$\$$/.exec(trimmed);
      if (singleMath && singleMath[1].trim()) {
        htmlBlocks.push(`<div class="math-block">${renderMathBlock(singleMath[1].trim())}</div>`);
        i++;
        continue;
      }
      if (trimmed === "$$") {
        const mathBody: string[] = [];
        let scan = i + 1;
        while (scan < lines.length && lines[scan].trim() !== "$$") {
          mathBody.push(lines[scan]);
          scan++;
        }
        if (scan < lines.length && mathBody.length > 0) {
          htmlBlocks.push(
            `<div class="math-block">${renderMathBlock(mathBody.join("\n").trim())}</div>`
          );
          i = scan + 1;
          continue;
        }
      }
    }

    if (/^(\s*[-*_]\s*){3,}$/.test(line)) {
      htmlBlocks.push(`<hr />`);
      i++;
      continue;
    }

    const hMatch = /^(#{1,6})\s+(.+?)\s*$/.exec(line);
    if (hMatch) {
      const lvl = hMatch[1].length;
      htmlBlocks.push(`<h${lvl}>${renderInline(hMatch[2])}</h${lvl}>`);
      i++;
      continue;
    }

    if (trimmed.includes("|") && i + 1 < lines.length && isTableSep(lines[i + 1])) {
      const headers = splitTableRow(line);
      const aligns = parseAligns(lines[i + 1]);
      i += 2;
      const bodyRows: string[][] = [];
      while (i < lines.length && lines[i].trim().includes("|") && lines[i].trim() !== "") {
        bodyRows.push(splitTableRow(lines[i]));
        i++;
      }
      const ths = headers
        .map((h, idx) => `<th style="text-align:${aligns[idx] || "left"}">${renderInline(h)}</th>`)
        .join("");
      const trs = bodyRows
        .map(
          (row) =>
            `<tr>${headers
              .map(
                (_h, idx) =>
                  `<td style="text-align:${aligns[idx] || "left"}">${renderInline(row[idx] || "")}</td>`
              )
              .join("")}</tr>`
        )
        .join("");
      htmlBlocks.push(`<div class="table-wrap"><table><thead><tr>${ths}</tr></thead><tbody>${trs}</tbody></table></div>`);
      continue;
    }

    if (trimmed.startsWith(">")) {
      const calloutMatch =
        /^>\s*\[!(NOTE|TIP|WARNING|IMPORTANT|INFO|CAUTION)\]\s*(.*)$/i.exec(trimmed);
      const qLines: string[] = [];
      if (calloutMatch) {
        const kind = calloutMatch[1].toLowerCase();
        const customTitle = calloutMatch[2]?.trim();
        const titleText = customTitle
          ? renderInline(customTitle)
          : calloutMatch[1].toUpperCase();
        i++;
        while (i < lines.length && lines[i].trim().startsWith(">")) {
          qLines.push(lines[i].trim().replace(/^>\s?/, ""));
          i++;
        }
        const bodyHtml = qLines.length > 0 ? `<p>${qLines.map(renderInline).join("<br/>")}</p>` : "";
        htmlBlocks.push(
          `<div class="callout callout-${kind}"><div class="callout-title">${titleText}</div>${bodyHtml}</div>`
        );
      } else {
        while (i < lines.length && lines[i].trim().startsWith(">")) {
          qLines.push(lines[i].trim().replace(/^>\s?/, ""));
          i++;
        }
        htmlBlocks.push(`<blockquote>${qLines.map(renderInline).join("<br/>")}</blockquote>`);
      }
      continue;
    }

    if (/^\s*[-*+]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) {
        const taskM = /^\s*[-*+]\s+\[([ xX])\]\s*(.*)$/.exec(lines[i]);
        if (taskM) {
          const checked = taskM[1].toLowerCase() === "x";
          items.push(
            `<li class="task ${checked ? "done" : ""}">${checked ? "☑" : "☐"} ${renderInline(taskM[2])}</li>`
          );
        } else {
          items.push(`<li>${renderInline(lines[i].replace(/^\s*[-*+]\s+/, ""))}</li>`);
        }
        i++;
      }
      htmlBlocks.push(`<ul>${items.join("")}</ul>`);
      continue;
    }

    if (/^\s*\d+\.\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        items.push(`<li>${renderInline(lines[i].replace(/^\s*\d+\.\s+/, ""))}</li>`);
        i++;
      }
      htmlBlocks.push(`<ol>${items.join("")}</ol>`);
      continue;
    }

    const paraLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() !== "" &&
      !/^(#{1,6}\s|>|\s*[-*+]\s|\s*\d+\.\s|(\s*[-*_]\s*){3,}$)/.test(lines[i]) &&
      !detectFenceOpen(lines[i])
    ) {
      if (lines[i].includes("|") && i + 1 < lines.length && isTableSep(lines[i + 1])) break;
      paraLines.push(lines[i]);
      i++;
    }
    htmlBlocks.push(`<p>${paraLines.map(renderInline).join("<br/>")}</p>`);
  }

  const cssVarsDecl = Object.entries(vars)
    .map(([k, v]) => `  ${k}: ${v};`)
    .join("\n");

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${escapeHtml(title)}</title>
<style>
:root {
${cssVarsDecl}
}
* { box-sizing: border-box; }
body {
  margin: 0;
  padding: 40px 24px 72px;
  background: var(--bg);
  color: var(--text);
  font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Inter", system-ui, sans-serif;
  font-size: 16px;
  line-height: 1.7;
  -webkit-font-smoothing: antialiased;
}
main { max-width: 820px; margin: 0 auto; }
h1, h2, h3, h4, h5, h6 { margin: 1.5em 0 0.55em; line-height: 1.3; font-weight: 700; }
h1 { font-size: 2rem; border-bottom: 1px solid var(--border); padding-bottom: 0.3em; }
h2 { font-size: 1.45rem; }
h3 { font-size: 1.2rem; }
p { margin: 0.85em 0; }
a { color: var(--accent); text-decoration: none; }
a:hover { text-decoration: underline; }
hr { border: 0; border-top: 1px solid var(--border); margin: 2em 0; }
.inline-code, code {
  font-family: ui-monospace, "SF Mono", Menlo, monospace;
  font-size: 0.9em;
}
.inline-code {
  background: var(--bg-elevated);
  border: 1px solid var(--border);
  border-radius: 5px;
  padding: 0.12em 0.4em;
}
.code-block, .transclusion-code {
  background: var(--bg-elevated);
  border: 1px solid var(--border);
  border-radius: 10px;
  padding: 14px 16px;
  overflow-x: auto;
  line-height: 1.55;
}
.tok-keyword { color: var(--syn-keyword); }
.tok-string { color: var(--syn-string); }
.tok-number { color: var(--syn-number); }
.tok-comment { color: var(--syn-comment); font-style: italic; }
.tok-function { color: var(--syn-func); }
.tok-type, .tok-typeName { color: var(--syn-type); }
.tok-prop, .tok-propertyName { color: var(--syn-prop); }
.tok-operator { color: var(--syn-operator); }
.tok-variableName { color: var(--syn-var); }
.tok-diff-add { color: #22c55e; }
.tok-diff-del { color: #ef4444; }
.wikilink { color: var(--accent); font-weight: 500; }
.tag {
  display: inline-block;
  padding: 1px 7px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--accent) 16%, transparent);
  color: var(--accent);
  font-size: 0.85em;
}
mark {
  background: rgba(250, 204, 21, 0.28);
  color: inherit;
  padding: 0 3px;
  border-radius: 3px;
}
blockquote {
  margin: 1em 0;
  padding: 10px 16px;
  border-left: 3px solid var(--accent);
  background: var(--bg-elevated);
  border-radius: 0 8px 8px 0;
  color: var(--text-muted);
}
.callout {
  margin: 1em 0;
  padding: 12px 16px;
  border-left: 3px solid var(--accent);
  background: var(--bg-elevated);
  border-radius: 0 8px 8px 0;
}
.callout-title {
  font-size: 0.78rem;
  font-weight: 700;
  letter-spacing: 0.06em;
  color: var(--accent);
  margin-bottom: 4px;
}
.frontmatter {
  border: 1px solid var(--border);
  background: var(--bg-elevated);
  border-radius: 10px;
  padding: 10px 14px;
  margin-bottom: 1.4em;
  font-size: 0.88rem;
}
.fm-row { display: flex; gap: 12px; padding: 3px 0; }
.fm-key { color: var(--text-muted); min-width: 110px; font-weight: 600; }
.table-wrap { overflow-x: auto; margin: 1.2em 0; }
table { width: 100%; border-collapse: collapse; font-size: 0.92rem; }
th, td { border: 1px solid var(--border); padding: 8px 12px; text-align: left; }
th { background: var(--bg-elevated); font-weight: 600; }
.mermaid-block {
  margin: 1.2em 0;
  padding: 16px;
  background: var(--bg-elevated);
  border: 1px solid var(--border);
  border-radius: 10px;
  text-align: center;
}
.mermaid-block svg { max-width: 100%; height: auto; }
.math-block { margin: 1.2em 0; text-align: center; overflow-x: auto; }
.math-block .katex-html, .math-inline .katex-html { display: none; }
.math-block .katex-mathml, .math-inline .katex-mathml { position: static; width: auto; height: auto; clip: auto; overflow: visible; }
.math-block math { font-size: 1.15em; }
.transclusion {
  margin: 1.2em 0;
  padding: 12px 16px;
  border: 1px solid var(--border);
  border-left: 3px solid var(--accent);
  background: var(--bg-elevated);
  border-radius: 8px;
}
.transclusion-title {
  font-size: 0.85rem;
  font-weight: 600;
  color: var(--accent);
  margin-bottom: 8px;
}
.transclusion-title span { color: var(--text-muted); font-weight: 500; }
.md-img { max-width: 100%; height: auto; border-radius: 8px; display: block; margin: 1em 0; }
li.task { list-style: none; margin-left: -1.2em; }
li.task.done { text-decoration: line-through; opacity: 0.7; }
@media print {
  body { padding: 0; background: #ffffff; color: #111827; }
  main { max-width: none; }
  .code-block, .mermaid-block, .table-wrap, .transclusion, .callout {
    break-inside: avoid;
  }
}
</style>
</head>
<body>
<main>
${htmlBlocks.join("\n")}
</main>
</body>
</html>`;
}

/**
 * Opens the native macOS Print / Save as PDF dialog for a rendered standalone HTML document.
 */
export async function printStandaloneHtmlToPdf(html: string): Promise<void> {
  const iframe = document.createElement("iframe");
  // Disallow script execution inside the print iframe while allowing parent print()
  iframe.setAttribute("sandbox", "allow-same-origin allow-modals");
  iframe.style.position = "fixed";
  iframe.style.right = "0";
  iframe.style.bottom = "0";
  iframe.style.width = "0";
  iframe.style.height = "0";
  iframe.style.border = "0";
  iframe.setAttribute("aria-hidden", "true");
  document.body.appendChild(iframe);

  await new Promise<void>((resolve) => {
    iframe.onload = () => resolve();
    iframe.srcdoc = html;
  });

  await new Promise((r) => setTimeout(r, 80));
  const cleanup = () => {
    if (iframe.isConnected) iframe.remove();
  };
  iframe.contentWindow?.addEventListener("afterprint", cleanup, { once: true });
  try {
    iframe.contentWindow?.focus();
    iframe.contentWindow?.print();
  } finally {
    setTimeout(cleanup, 15000);
  }
}
