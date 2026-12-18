import { highlightCodeToHtml } from "../editor/codeUtils";
import { isImageTarget, parseImageEmbedMeta, resolveImageSrc } from "./vaultAssets";
import type { NoteMeta } from "../types";

export interface ParsedTransclusion {
  rawTarget: string;
  noteName: string;
  section: string | null;
  alias: string | null;
}

export interface TransclusionLoadResult {
  found: boolean;
  sectionFound: boolean;
  path: string | null;
  noteName: string;
  section: string | null;
  markdown: string;
}

export type TransclusionLoader = (rawTarget: string) => Promise<TransclusionLoadResult>;

/**
 * Parses `![[Other Note]]`, `![[Other Note#Section]]`, or `![[Other Note#Section|Label]]`
 * from the inner target and optional pipe alias.
 */
export function parseTransclusionTarget(
  rawTarget: string,
  pipeAlias?: string
): ParsedTransclusion {
  const trimmed = rawTarget.trim();
  const hashIdx = trimmed.indexOf("#");
  const noteName = (hashIdx === -1 ? trimmed : trimmed.slice(0, hashIdx)).trim();
  const section = hashIdx === -1 ? null : trimmed.slice(hashIdx + 1).trim() || null;
  const alias = pipeAlias?.trim() || null;
  return { rawTarget: trimmed, noteName, section, alias };
}

export function resolveNoteByTarget(noteName: string, notes: NoteMeta[]): NoteMeta | null {
  const key = noteName.trim().replace(/\.md$/i, "").toLowerCase();
  if (!key) return null;
  return (
    notes.find(
      (n) =>
        n.path.replace(/\.md$/i, "").toLowerCase() === key ||
        n.name.toLowerCase() === key
    ) ?? null
  );
}

function detectFence(line: string): { char: string; len: number; lang: string } | null {
  const m = /^\s*(`{3,}|~{3,})(.*)$/.exec(line);
  if (!m) return null;
  const fence = m[1];
  const info = m[2].trim();
  if (fence[0] === "`" && info.includes("`")) return null;
  return { char: fence[0], len: fence.length, lang: info.split(/\s+/)[0] || "" };
}

function isCloseFence(line: string, char: string, minLen: number): boolean {
  const trimmed = line.trim();
  if (trimmed.length < minLen) return false;
  for (let i = 0; i < trimmed.length; i++) {
    if (trimmed[i] !== char) return false;
  }
  return true;
}

/**
 * Strips leading YAML frontmatter (`--- ... ---`) from a Markdown note.
 */
export function stripFrontmatter(markdown: string): string {
  const lines = markdown.split(/\r?\n/);
  if (lines.length < 3 || lines[0].trim() !== "---") return markdown;
  const maxScan = Math.min(lines.length, 120);
  for (let i = 1; i < maxScan; i++) {
    const t = lines[i].trim();
    if (t === "---" || t === "...") {
      return lines.slice(i + 1).join("\n").replace(/^\n+/, "");
    }
  }
  return markdown;
}

function normalizeHeading(text: string): string {
  return text
    .trim()
    .replace(/\s+#+\s*$/, "")
    .replace(/\s+/g, " ")
    .toLowerCase();
}

/**
 * Finds the 1-based line number of a block reference anchor (`^block-id`) in a Markdown note,
 * ignoring YAML frontmatter and fenced code blocks.
 */
export function findBlockIdLine(markdown: string, rawBlockId: string): number | null {
  const cleanId = rawBlockId.trim().replace(/^\^/, "").toLowerCase();
  if (!cleanId) return null;
  const lines = markdown.split(/\r?\n/);
  let i = 0;
  if (lines.length >= 3 && lines[0].trim() === "---") {
    for (let k = 1; k < Math.min(lines.length, 120); k++) {
      const t = lines[k].trim();
      if (t === "---" || t === "...") {
        i = k + 1;
        break;
      }
    }
  }
  let fence: { char: string; len: number } | null = null;
  const idRe = /(?:^|\s)\^([A-Za-z0-9_-]+)\s*$/;
  for (; i < lines.length; i++) {
    const line = lines[i];
    if (fence) {
      if (isCloseFence(line, fence.char, fence.len)) fence = null;
      continue;
    }
    const open = detectFence(line);
    if (open) {
      fence = { char: open.char, len: open.len };
      continue;
    }
    const m = idRe.exec(line);
    if (m && m[1].toLowerCase() === cleanId) {
      return i + 1;
    }
  }
  return null;
}

/**
 * Extracts either a block reference (`^block-id`) or a heading section (`# Heading`
 * through the line before the next heading of equal or higher level), ignoring YAML
 * frontmatter and fenced code blocks.
 */
export function extractMarkdownSection(
  markdown: string,
  sectionHeading: string
): string | null {
  const trimmedRef = sectionHeading.trim();
  if (!trimmedRef) return null;

  const body = stripFrontmatter(markdown);
  const lines = body.split(/\r?\n/);

  // Block reference: ^block-id
  if (trimmedRef.startsWith("^")) {
    const targetId = trimmedRef.slice(1).trim().toLowerCase();
    if (!targetId) return null;
    const idRe = /(?:^|\s)\^([A-Za-z0-9_-]+)\s*$/;
    let fence: { char: string; len: number } | null = null;
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (fence) {
        if (isCloseFence(line, fence.char, fence.len)) fence = null;
        continue;
      }
      const open = detectFence(line);
      if (open) {
        fence = { char: open.char, len: open.len };
        continue;
      }
      const m = idRe.exec(line);
      if (m && m[1].toLowerCase() === targetId) {
        const cleanedLine = line.replace(/\s*\^[A-Za-z0-9_-]+\s*$/, "").trimEnd();
        // If standalone `^id` on its own line, grab the preceding contiguous block
        if (!cleanedLine.trim()) {
          let end = i - 1;
          while (end >= 0 && lines[end].trim() === "") end--;
          if (end < 0) return "";
          let start = end;
          while (start > 0 && lines[start - 1].trim() !== "") start--;
          return lines.slice(start, end + 1).join("\n").trim();
        }
        // If list item or heading, return just that line; otherwise expand contiguous paragraph
        if (/^\s*([-*+]|\d+\.|#{1,6})\s+/.test(cleanedLine)) {
          return cleanedLine.trim();
        }
        let start = i;
        while (start > 0 && lines[start - 1].trim() !== "") {
          if (/^\s*(#{1,6}\s|[-*+]\s|\d+\.\s)/.test(lines[start - 1])) break;
          start--;
        }
        const blockLines = [...lines.slice(start, i), cleanedLine];
        return blockLines.join("\n").trim();
      }
    }
    return null;
  }

  const target = normalizeHeading(trimmedRef);
  if (!target) return null;

  let fence: { char: string; len: number } | null = null;
  let startIdx = -1;
  let matchedLevel = 0;
  let endIdx = lines.length;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (fence) {
      if (isCloseFence(line, fence.char, fence.len)) fence = null;
      continue;
    }
    const open = detectFence(line);
    if (open) {
      fence = { char: open.char, len: open.len };
      continue;
    }
    const hMatch = /^(#{1,6})\s+(.+?)\s*$/.exec(line);
    if (hMatch) {
      const level = hMatch[1].length;
      const headingText = normalizeHeading(hMatch[2]);
      if (startIdx === -1) {
        if (headingText === target) {
          startIdx = i;
          matchedLevel = level;
        }
      } else if (level <= matchedLevel) {
        endIdx = i;
        break;
      }
    }
  }

  if (startIdx === -1) return null;
  return lines.slice(startIdx, endIdx).join("\n").trim();
}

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

function renderInlineSnippet(
  raw: string,
  existingKeys: Set<string>,
  assets: Record<string, string>,
  notePath: string
): string {
  const codeTokens: string[] = [];
  const stash = (html: string): string => {
    const idx = codeTokens.length;
    codeTokens.push(html);
    return `\u0000CODE${idx}\u0000`;
  };

  let text = raw.replace(/`([^`\n]+)`/g, (_m, code) =>
    stash(`<code class="cm-md-inline-code">${escapeHtml(code)}</code>`)
  );

  text = escapeHtml(text);

  // Image embeds inside transcluded notes; non-image nested embeds become clickable chips (prevent cycles)
  text = text.replace(
    /!\[\[([^\]|\n]+)(?:\|([^\]\n]+))?\]\]/g,
    (_full, target, pipe) => {
      const rawTarget = unescapeHtml(target).trim();
      if (isImageTarget(rawTarget)) {
        const meta = parseImageEmbedMeta(rawTarget, pipe ? unescapeHtml(pipe) : undefined);
        const src = resolveImageSrc(meta.target, assets, notePath);
        if (src) {
          const widthStyle = meta.width ? ` style="width:${meta.width}px"` : "";
          return stash(
            `<span class="cm-md-image-wrap"><img class="cm-md-image" loading="lazy" src="${escapeHtml(src)}" alt="${escapeHtml(meta.alt)}"${widthStyle} /></span>`
          );
        }
      }
      const notePart = rawTarget.split("#")[0].trim();
      const label = (pipe ? unescapeHtml(pipe) : rawTarget).trim();
      const exists = existingKeys.has(notePart.replace(/\.md$/i, "").toLowerCase());
      const cls = exists ? "cm-md-wikilink" : "cm-md-wikilink cm-md-wikilink-ghost";
      return stash(
        `<span class="${cls}" data-wikilink="${escapeHtml(rawTarget)}">${escapeHtml(label)}</span>`
      );
    }
  );

  // Wikilinks
  text = text.replace(/\[\[([^\]|\n]+)(?:\|([^\]\n]+))?\]\]/g, (_m, target, alias) => {
    const rawTarget = unescapeHtml(target).trim();
    const notePart = rawTarget.split("#")[0].trim();
    const label = (alias ? unescapeHtml(alias) : rawTarget).trim();
    const exists = existingKeys.has(notePart.replace(/\.md$/i, "").toLowerCase());
    const cls = exists ? "cm-md-wikilink" : "cm-md-wikilink cm-md-wikilink-ghost";
    return stash(
      `<span class="${cls}" data-wikilink="${escapeHtml(rawTarget)}">${escapeHtml(label)}</span>`
    );
  });

  // External links: [label](https://... | http://... | mailto:...)
  text = text.replace(
    /\[([^\]\n]+)\]\(((?:https?:\/\/|mailto:)[^\s)]+)\)/gi,
    (_m, label, url) =>
      stash(
        `<a class="cm-md-link" href="${url}" data-external-url="${url}" title="${url}">${label}</a>`
      )
  );

  // Bare URLs: https://... or http://...
  if (text.includes("http://") || text.includes("https://")) {
    text = text.replace(
      /https?:\/\/(?:(?!&(?:lt|gt|quot);)[^\s<>"'`])+/gi,
      (match) => {
        const decoded = unescapeHtml(match);
        const trimmed = decoded.replace(/[.,;:!?'"`]+$/, "");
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
    /\*\*\*([^*\n]+)\*\*\*/g,
    `<strong class="cm-md-bold"><em class="cm-md-italic">$1</em></strong>`
  );
  text = text.replace(
    /(?<!\w)___([^_\n]+)___(?!\w)/g,
    `<strong class="cm-md-bold"><em class="cm-md-italic">$1</em></strong>`
  );
  text = text.replace(/\*\*([^*\n]+)\*\*/g, `<strong class="cm-md-bold">$1</strong>`);
  text = text.replace(/(?<!\w)__([^_\n]+)__(?!\w)/g, `<strong class="cm-md-bold">$1</strong>`);
  text = text.replace(/(?<!\*)\*([^*\n]+)\*(?!\*)/g, `<em class="cm-md-italic">$1</em>`);
  text = text.replace(/(?<!\w)_([^_\n]+)_(?!\w)/g, `<em class="cm-md-italic">$1</em>`);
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

/**
 * Lightweight, safe Markdown-to-HTML renderer for embedded transclusion bodies.
 */
export function renderTranscludedMarkdownToHtml(
  markdown: string,
  existingKeys: Set<string>,
  assets: Record<string, string>,
  notePath: string
): string {
  const clean = stripFrontmatter(markdown).trim();
  if (!clean) return "";

  const lines = clean.split(/\r?\n/);
  const parts: string[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();
    if (!trimmed) {
      i++;
      continue;
    }

    const fenceOpen = detectFence(line);
    if (fenceOpen) {
      const body: string[] = [];
      i++;
      while (i < lines.length && !isCloseFence(lines[i], fenceOpen.char, fenceOpen.len)) {
        body.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++;
      const highlighted = highlightCodeToHtml(body.join("\n"), fenceOpen.lang || "text");
      parts.push(`<pre class="transclusion-code"><code>${highlighted}</code></pre>`);
      continue;
    }

    if (/^(\s*[-*_]\s*){3,}$/.test(line)) {
      parts.push(`<hr class="cm-md-hr" />`);
      i++;
      continue;
    }

    const hMatch = /^(#{1,6})\s+(.+?)\s*$/.exec(line);
    if (hMatch) {
      const lvl = Math.min(6, Math.max(1, hMatch[1].length));
      parts.push(
        `<h${lvl} class="transclusion-h transclusion-h${lvl}">${renderInlineSnippet(
          hMatch[2],
          existingKeys,
          assets,
          notePath
        )}</h${lvl}>`
      );
      i++;
      continue;
    }

    if (trimmed.startsWith(">")) {
      const qLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith(">")) {
        qLines.push(lines[i].trim().replace(/^>\s?/, ""));
        i++;
      }
      parts.push(
        `<blockquote class="transclusion-quote">${qLines
          .map((l) => renderInlineSnippet(l, existingKeys, assets, notePath))
          .join("<br/>")}</blockquote>`
      );
      continue;
    }

    if (/^\s*[-*+]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) {
        const task = /^\s*[-*+]\s+\[([ xX])\]\s*(.*)$/.exec(lines[i]);
        if (task) {
          const checked = task[1].toLowerCase() === "x";
          items.push(
            `<li class="transclusion-task ${checked ? "done" : ""}"><span>${
              checked ? "☑" : "☐"
            }</span> ${renderInlineSnippet(task[2], existingKeys, assets, notePath)}</li>`
          );
        } else {
          const text = lines[i].replace(/^\s*[-*+]\s+/, "");
          items.push(`<li>${renderInlineSnippet(text, existingKeys, assets, notePath)}</li>`);
        }
        i++;
      }
      parts.push(`<ul class="transclusion-list">${items.join("")}</ul>`);
      continue;
    }

    if (/^\s*\d+\.\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        const text = lines[i].replace(/^\s*\d+\.\s+/, "");
        items.push(`<li>${renderInlineSnippet(text, existingKeys, assets, notePath)}</li>`);
        i++;
      }
      parts.push(`<ol class="transclusion-list">${items.join("")}</ol>`);
      continue;
    }

    const pLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() !== "" &&
      !detectFence(lines[i]) &&
      !/^(#{1,6})\s+/.test(lines[i]) &&
      !lines[i].trim().startsWith(">") &&
      !/^\s*[-*+]\s+/.test(lines[i]) &&
      !/^\s*\d+\.\s+/.test(lines[i])
    ) {
      pLines.push(lines[i]);
      i++;
    }
    parts.push(
      `<p>${pLines
        .map((l) => renderInlineSnippet(l, existingKeys, assets, notePath))
        .join("<br/>")}</p>`
    );
  }

  return parts.join("\n");
}
