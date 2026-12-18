import {
  ChangeDesc,
  ChangeSet,
  EditorState,
  Facet,
  StateEffect,
  StateField,
  Range,
  Text,
} from "@codemirror/state";
import {
  Decoration,
  DecorationSet,
  EditorView,
  ViewPlugin,
  ViewUpdate,
  WidgetType,
} from "@codemirror/view";
import {
  codeFolding,
  foldEffect,
  foldedRanges,
  foldService,
  HighlightStyle,
  syntaxHighlighting,
  unfoldEffect,
} from "@codemirror/language";
import { tags as t } from "@lezer/highlight";
import { CompletionContext, CompletionResult } from "@codemirror/autocomplete";
import { CODE_LANGUAGES, formatCodeBlock } from "./codeUtils";
import { renderMermaidSvg } from "./mermaidRenderer";
import { INLINE_MATH_RE, renderMathBlock, renderMathInline } from "./mathRenderer";
import { isImageTarget, parseImageEmbedMeta, resolveImageSrc } from "../lib/vaultAssets";
import {
  inferFrontmatterFieldKind,
  serializeFrontmatterBlock,
} from "../lib/frontmatter";
import {
  parseTransclusionTarget,
  renderTranscludedMarkdownToHtml,
  type TransclusionLoader,
} from "../lib/transclusion";
import {
  collectVaultPropertyKeys,
  executeDataviewQuery,
  getNoteFieldValue,
  parseQueryBlock,
} from "../lib/dataview";
import type { EditorMode, NoteMeta } from "../types";
import { t as tr } from "../i18n";

export const setEditorModeEffect = StateEffect.define<EditorMode>();
export const setExistingNotesEffect = StateEffect.define<Set<string>>();
export const setVaultNotesEffect = StateEffect.define<NoteMeta[]>();
export const setVaultAssetsEffect = StateEffect.define<{
  assets: Record<string, string>;
  notePath: string;
}>();
export const setPointerSelectingEffect = StateEffect.define<boolean>();

export const transclusionLoaderFacet = Facet.define<
  TransclusionLoader | null,
  TransclusionLoader | null
>({
  combine: (vals) => vals[vals.length - 1] ?? null,
});

export const vaultNotesField = StateField.define<NoteMeta[]>({
  create: () => [],
  update(value, tr) {
    for (const e of tr.effects) {
      if (e.is(setVaultNotesEffect)) return e.value;
    }
    return value;
  },
});

export const editorModeField = StateField.define<EditorMode>({
  create: () => "live",
  update(value, tr) {
    for (const e of tr.effects) {
      if (e.is(setEditorModeEffect)) return e.value;
    }
    return value;
  },
});

export const existingNotesField = StateField.define<Set<string>>({
  create: () => new Set<string>(),
  update(value, tr) {
    for (const e of tr.effects) {
      if (e.is(setExistingNotesEffect)) return e.value;
    }
    return value;
  },
});

const existingNotesVersionField = StateField.define<number>({
  create: () => 0,
  update(value, tr) {
    for (const e of tr.effects) {
      if (e.is(setExistingNotesEffect)) return value + 1;
    }
    return value;
  },
});

export const pointerSelectingField = StateField.define<boolean>({
  create: () => false,
  update(value, tr) {
    for (const e of tr.effects) {
      if (e.is(setPointerSelectingEffect)) return e.value;
    }
    return value;
  },
});

export const vaultAssetsField = StateField.define<{
  assets: Record<string, string>;
  notePath: string;
}>({
  create: () => ({ assets: {}, notePath: "" }),
  update(value, tr) {
    for (const e of tr.effects) {
      if (e.is(setVaultAssetsEffect)) return e.value;
    }
    return value;
  },
});

export const monoHighlightStyle = HighlightStyle.define([
  { tag: [t.keyword, t.modifier, t.controlKeyword, t.moduleKeyword], color: "var(--syn-keyword)" },
  { tag: [t.string, t.special(t.string), t.regexp], color: "var(--syn-string)" },
  { tag: [t.number, t.bool, t.null, t.atom], color: "var(--syn-number)" },
  { tag: [t.comment, t.lineComment, t.blockComment], color: "var(--syn-comment)", fontStyle: "italic" },
  { tag: [t.function(t.variableName), t.function(t.propertyName)], color: "var(--syn-func)" },
  { tag: [t.typeName, t.className, t.namespace, t.tagName], color: "var(--syn-type)" },
  { tag: [t.propertyName, t.attributeName], color: "var(--syn-prop)" },
  { tag: [t.operator, t.punctuation, t.bracket, t.brace, t.squareBracket], color: "var(--syn-operator)" },
  { tag: [t.variableName, t.definition(t.variableName)], color: "var(--syn-var)" },
  { tag: t.invalid, color: "var(--danger)" },
]);

export function detectFenceOpen(
  text: string
): { char: string; len: number; lang: string } | null {
  const m = /^\s*(`{3,}|~{3,})(.*)$/.exec(text);
  if (!m) return null;
  const fence = m[1];
  const info = m[2].trim();
  if (fence[0] === "`" && info.includes("`")) return null;
  return { char: fence[0], len: fence.length, lang: info.split(/\s+/)[0] || "" };
}

export function isFenceClose(text: string, char: string, minLen: number): boolean {
  const trimmed = text.trim();
  if (trimmed.length < minLen) return false;
  for (let i = 0; i < trimmed.length; i++) {
    if (trimmed[i] !== char) return false;
  }
  return true;
}

export function findFrontmatterEndLine(doc: Text): number | null {
  if (doc.lines < 3) return null;
  if (doc.line(1).text.trim() !== "---") return null;
  const maxScan = Math.min(doc.lines, 120);
  for (let ln = 2; ln <= maxScan; ln++) {
    const t = doc.line(ln).text.trim();
    if (t === "---" || t === "...") {
      return ln;
    }
  }
  return null;
}

export interface FrontmatterEntry {
  key: string;
  values: string[];
  isList: boolean;
}

export function parseFrontmatterLines(rawLines: string[]): FrontmatterEntry[] {
  const entries: FrontmatterEntry[] = [];
  let current: FrontmatterEntry | null = null;

  for (const raw of rawLines) {
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;

    if (/^-\s+/.test(trimmed) && current) {
      current.isList = true;
      current.values.push(trimmed.replace(/^-\s+/, "").replace(/^["']|["']$/g, ""));
      continue;
    }

    const kv = /^([A-Za-z0-9À-ÿ_\-\s]+?):\s*(.*)$/.exec(trimmed);
    if (kv) {
      const key = kv[1].trim();
      const val = kv[2].trim();
      if (!val) {
        current = { key, values: [], isList: true };
      } else if (val.startsWith("[") && val.endsWith("]")) {
        const items = val
          .slice(1, -1)
          .split(",")
          .map((s) => s.trim().replace(/^["']|["']$/g, ""))
          .filter(Boolean);
        current = { key, values: items, isList: true };
      } else {
        current = {
          key,
          values: [val.replace(/^["']|["']$/g, "")],
          isList: false,
        };
      }
      entries.push(current);
    }
  }
  return entries;
}

/**
 * Computes the foldable range for a Markdown heading line (1-based).
 * Folds everything after the heading line until the line before the next heading
 * of equal or higher level (ignoring headings inside fenced code blocks).
 */
export function computeHeadingFoldRange(
  doc: Text,
  lineNumber: number
): { from: number; to: number } | null {
  if (lineNumber < 1 || lineNumber > doc.lines) return null;
  const fmEnd = findFrontmatterEndLine(doc);
  if (fmEnd && lineNumber <= fmEnd) return null;

  // Verify the target line is not inside a code fence
  let activeFence: { char: string; len: number } | null = null;
  for (let ln = (fmEnd ?? 0) + 1; ln < lineNumber; ln++) {
    const txt = doc.line(ln).text;
    if (activeFence) {
      if (isFenceClose(txt, activeFence.char, activeFence.len)) {
        activeFence = null;
      }
    } else {
      const open = detectFenceOpen(txt);
      if (open) activeFence = { char: open.char, len: open.len };
    }
  }
  if (activeFence) return null;

  const headingLine = doc.line(lineNumber);
  const hMatch = /^(#{1,6})\s+/.exec(headingLine.text);
  if (!hMatch) return null;
  const level = hMatch[1].length;

  let endLineNo = lineNumber;
  let scanFence: { char: string; len: number } | null = null;

  for (let ln = lineNumber + 1; ln <= doc.lines; ln++) {
    const txt = doc.line(ln).text;
    if (scanFence) {
      if (isFenceClose(txt, scanFence.char, scanFence.len)) {
        scanFence = null;
      }
      endLineNo = ln;
      continue;
    }
    const open = detectFenceOpen(txt);
    if (open) {
      scanFence = { char: open.char, len: open.len };
      endLineNo = ln;
      continue;
    }
    const nextH = /^(#{1,6})\s+/.exec(txt);
    if (nextH && nextH[1].length <= level) {
      break;
    }
    endLineNo = ln;
  }

  if (endLineNo <= lineNumber) return null;
  return { from: headingLine.to, to: doc.line(endLineNo).to };
}

function isLineFolded(state: EditorState, lineTo: number): boolean {
  const ranges = foldedRanges(state);
  let folded = false;
  ranges.between(lineTo, lineTo, (from) => {
    if (from === lineTo) folded = true;
  });
  return folded;
}

export function toggleFoldAtLine(view: EditorView, lineNumber: number): boolean {
  const doc = view.state.doc;
  if (lineNumber < 1 || lineNumber > doc.lines) return false;
  const line = doc.line(lineNumber);
  const ranges = foldedRanges(view.state);
  let existingRange: { from: number; to: number } | null = null;
  ranges.between(line.to, line.to, (from, to) => {
    if (from === line.to) existingRange = { from, to };
  });

  if (existingRange) {
    view.dispatch({ effects: unfoldEffect.of(existingRange) });
    return true;
  }

  const foldRange = computeHeadingFoldRange(doc, lineNumber);
  if (!foldRange) return false;
  view.dispatch({ effects: foldEffect.of(foldRange) });
  return true;
}

function canHeadingFold(doc: Text, lineNumber: number, level: number): boolean {
  if (lineNumber >= doc.lines) return false;
  const nextH = /^(#{1,6})\s+/.exec(doc.line(lineNumber + 1).text);
  if (nextH && nextH[1].length <= level) return false;
  return true;
}

/**
 * Single O(N) pass to compute foldable ranges for all Markdown headings in `doc`,
 * skipping YAML frontmatter and fenced code blocks.
 */
export function computeAllHeadingFoldRanges(
  doc: Text
): Map<number, { from: number; to: number }> {
  const result = new Map<number, { from: number; to: number }>();
  const fmEnd = findFrontmatterEndLine(doc) ?? 0;
  let activeFence: { char: string; len: number } | null = null;
  const openHeadings: { lineNo: number; level: number; from: number }[] = [];

  for (let ln = fmEnd + 1; ln <= doc.lines; ln++) {
    const line = doc.line(ln);
    const txt = line.text;
    if (activeFence) {
      if (isFenceClose(txt, activeFence.char, activeFence.len)) activeFence = null;
      continue;
    }
    const open = detectFenceOpen(txt);
    if (open) {
      activeFence = { char: open.char, len: open.len };
      continue;
    }
    const hMatch = /^(#{1,6})\s+/.exec(txt);
    if (hMatch) {
      const level = hMatch[1].length;
      const prevLineTo = ln > 1 ? doc.line(ln - 1).to : 0;
      while (openHeadings.length > 0 && openHeadings[openHeadings.length - 1].level >= level) {
        const closed = openHeadings.pop()!;
        if (ln - 1 > closed.lineNo) {
          result.set(closed.lineNo, { from: closed.from, to: prevLineTo });
        }
      }
      openHeadings.push({ lineNo: ln, level, from: line.to });
    }
  }

  const lastLineTo = doc.lines > 0 ? doc.line(doc.lines).to : 0;
  while (openHeadings.length > 0) {
    const closed = openHeadings.pop()!;
    if (doc.lines > closed.lineNo) {
      result.set(closed.lineNo, { from: closed.from, to: lastLineTo });
    }
  }

  return result;
}

export function getAllFoldableHeadingLines(doc: Text): number[] {
  return Array.from(computeAllHeadingFoldRanges(doc).keys()).sort((a, b) => a - b);
}

/**
 * Resolves a canonical list of folded heading lines (which may contain both
 * parent and nested child headings) into the top-level non-overlapping ranges
 * that CodeMirror 6 should actively fold.
 */
export function selectTopLevelFoldRanges(
  doc: Text,
  desiredLines: number[]
): { from: number; to: number }[] {
  if (!desiredLines || desiredLines.length === 0) return [];
  const allRanges = computeAllHeadingFoldRanges(doc);
  const candidates: { from: number; to: number }[] = [];
  const seen = new Set<number>();
  for (const ln of desiredLines) {
    if (seen.has(ln)) continue;
    seen.add(ln);
    const range = allRanges.get(ln);
    if (range) candidates.push(range);
  }
  candidates.sort((a, b) => a.from - b.from);

  const topLevel: { from: number; to: number }[] = [];
  let maxCoveredTo = -1;
  for (const range of candidates) {
    if (range.from <= maxCoveredTo) continue;
    topLevel.push(range);
    if (range.to > maxCoveredTo) maxCoveredTo = range.to;
  }
  return topLevel;
}

/**
 * Maps canonical folded heading line numbers across document edits so inserting
 * or deleting lines above folded headings keeps persisted line numbers accurate.
 */
export function mapFoldedLinesAcrossChanges(
  prevLines: number[],
  prevDoc: Text,
  changes: ChangeDesc,
  nextDoc: Text
): number[] {
  if (!prevLines || prevLines.length === 0) return [];
  const mapped = new Set<number>();
  for (const ln of prevLines) {
    if (ln < 1 || ln > prevDoc.lines) continue;
    const oldFrom = prevDoc.line(ln).from;
    const newPos = changes.mapPos(oldFrom, 1);
    const clampedPos = Math.max(0, Math.min(newPos, nextDoc.length));
    const nextLine = nextDoc.lineAt(clampedPos);
    if (/^(#{1,6})\s+/.test(nextLine.text)) {
      mapped.add(nextLine.number);
    }
  }
  return Array.from(mapped).sort((a, b) => a - b);
}

/**
 * Reconciles CodeMirror's active fold state with the canonical list of folded
 * heading lines, folding missing top-level ranges and unfolding stale ones.
 */
export function reconcileFoldedLines(view: EditorView, desiredLines: number[]): void {
  const targetRanges = selectTopLevelFoldRanges(view.state.doc, desiredLines);
  const targetKeys = new Set(targetRanges.map((r) => `${r.from}:${r.to}`));

  const effects: StateEffect<{ from: number; to: number }>[] = [];
  const currentKeys = new Set<string>();
  const currentRanges = foldedRanges(view.state);

  currentRanges.between(0, view.state.doc.length, (from, to) => {
    const key = `${from}:${to}`;
    currentKeys.add(key);
    if (!targetKeys.has(key)) {
      effects.push(unfoldEffect.of({ from, to }));
    }
  });

  for (const range of targetRanges) {
    const key = `${range.from}:${range.to}`;
    if (!currentKeys.has(key)) {
      effects.push(foldEffect.of(range));
    }
  }

  if (effects.length > 0) {
    view.dispatch({ effects });
  }
}

export function foldAllHeadings(view: EditorView): number[] {
  const allLines = getAllFoldableHeadingLines(view.state.doc);
  reconcileFoldedLines(view, allLines);
  return allLines;
}

export function unfoldAllHeadings(view: EditorView): void {
  const ranges = foldedRanges(view.state);
  const effects: StateEffect<{ from: number; to: number }>[] = [];
  ranges.between(0, view.state.doc.length, (from, to) => {
    effects.push(unfoldEffect.of({ from, to }));
  });
  if (effects.length > 0) {
    view.dispatch({ effects });
  }
}

export function unfoldPosition(view: EditorView, pos: number): void {
  const ranges = foldedRanges(view.state);
  const effects: StateEffect<{ from: number; to: number }>[] = [];
  ranges.between(0, view.state.doc.length, (from, to) => {
    if (pos >= from && pos <= to) {
      effects.push(unfoldEffect.of({ from, to }));
    }
  });
  if (effects.length > 0) {
    view.dispatch({ effects });
  }
}

export function getFoldedHeadingLines(state: EditorState): number[] {
  const ranges = foldedRanges(state);
  const lines: number[] = [];
  const doc = state.doc;
  ranges.between(0, doc.length, (from) => {
    const ln = doc.lineAt(from).number;
    if (!lines.includes(ln)) lines.push(ln);
  });
  return lines.sort((a, b) => a - b);
}

export function applyFoldedHeadingLines(view: EditorView, lines: number[]): void {
  reconcileFoldedLines(view, lines);
}

function normalizeKey(s: string): string {
  return s.trim().replace(/\.md$/i, "").toLowerCase();
}

/**
 * Returns true only when an empty caret (never a range selection or active mouse
 * drag) touches [from, to]. Keeping range/drag selections from revealing raw
 * Markdown syntax prevents layout shifts and jumping cursors while selecting.
 */
export function shouldRevealRange(
  state: EditorState,
  from: number,
  to: number
): boolean {
  if (state.field(pointerSelectingField, false)) return false;
  for (const range of state.selection.ranges) {
    if (!range.empty) return false;
  }
  for (const range of state.selection.ranges) {
    if (range.from <= to && range.to >= from) {
      return true;
    }
  }
  return false;
}

function entriesEqual(a: FrontmatterEntry[], b: FrontmatterEntry[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i].key !== b[i].key || a[i].isList !== b[i].isList) return false;
    if (a[i].values.length !== b[i].values.length) return false;
    for (let j = 0; j < a[i].values.length; j++) {
      if (a[i].values[j] !== b[i].values[j]) return false;
    }
  }
  return true;
}

function stringArraysEqual(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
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

const vaultPropertyKeysCache = new WeakMap<NoteMeta[], string[]>();
function getCachedVaultPropertyKeys(notes: NoteMeta[]): string[] {
  const cached = vaultPropertyKeysCache.get(notes);
  if (cached) return cached;
  const computed = collectVaultPropertyKeys(notes);
  vaultPropertyKeysCache.set(notes, computed);
  return computed;
}

function renderInlineMarkdownToHtml(raw: string, existingKeys: Set<string>): string {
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

  text = text.replace(/\[\[([^\]|\n]+)(?:\|([^\]\n]+))?\]\]/g, (_m, target, alias) => {
    const cleanTarget = unescapeHtml(target).trim();
    const label = (alias || target).trim();
    const exists = existingKeys.has(normalizeKey(cleanTarget));
    const cls = exists ? "cm-md-wikilink" : "cm-md-wikilink cm-md-wikilink-ghost";
    return stash(
      `<span class="${cls}" data-wikilink="${escapeHtml(cleanTarget)}">${label}</span>`
    );
  });

  text = text.replace(/\[([^\]\n]+)\]\(((?:https?:\/\/|mailto:)[^\s)]+)\)/gi, (_m, label, url) =>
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

  text = text.replace(/\*\*([^*\n]+)\*\*/g, `<strong class="cm-md-bold">$1</strong>`);
  text = text.replace(/(?<!\*)\*([^*\n]+)\*(?!\*)/g, `<em class="cm-md-italic">$1</em>`);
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

class HeadingFoldWidget extends WidgetType {
  constructor(
    readonly lineNumber: number,
    readonly folded: boolean
  ) {
    super();
  }

  eq(other: HeadingFoldWidget): boolean {
    return other.lineNumber === this.lineNumber && other.folded === this.folded;
  }

  toDOM(view: EditorView): HTMLElement {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `cm-md-heading-fold ${this.folded ? "is-folded" : ""}`;
    btn.setAttribute(
      "aria-label",
      this.folded ? tr("editor.expandSection") : tr("editor.collapseSection")
    );
    btn.title = this.folded ? tr("editor.expandSection") : tr("editor.collapseSection");
    btn.innerHTML = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="${
      this.folded ? "9 18 15 12 9 6" : "6 9 12 15 18 9"
    }"></polyline></svg>`;
    btn.onmousedown = (e) => {
      e.preventDefault();
      e.stopPropagation();
      toggleFoldAtLine(view, this.lineNumber);
    };
    return btn;
  }

  ignoreEvent(): boolean {
    return true;
  }
}

class FrontmatterWidget extends WidgetType {
  constructor(
    readonly entries: FrontmatterEntry[],
    readonly existingKeys: Set<string>,
    readonly vaultPropertyKeys: string[],
    readonly notesVersion: number
  ) {
    super();
  }

  eq(other: FrontmatterWidget): boolean {
    return (
      other.notesVersion === this.notesVersion &&
      entriesEqual(other.entries, this.entries)
    );
  }

  private commitEntries(view: EditorView, nextEntries: FrontmatterEntry[]) {
    const doc = view.state.doc;
    const fmEnd = findFrontmatterEndLine(doc);
    if (!fmEnd) return;
    const endLine = doc.line(fmEnd);
    const serialized = serializeFrontmatterBlock(nextEntries);
    view.dispatch({
      changes: { from: 0, to: endLine.to, insert: serialized },
    });
  }

  toDOM(view: EditorView): HTMLElement {
    const card = document.createElement("div");
    card.className = "cm-md-frontmatter cm-md-frontmatter-interactive";

    const header = document.createElement("div");
    header.className = "cm-md-fm-header";
    const titleSpan = document.createElement("span");
    titleSpan.className = "cm-md-fm-title";
    titleSpan.textContent = tr("editor.properties");

    const editYamlBtn = document.createElement("button");
    editYamlBtn.type = "button";
    editYamlBtn.className = "cm-md-fm-edit-btn";
    editYamlBtn.textContent = tr("editor.editYaml");
    editYamlBtn.onmousedown = (e) => {
      e.preventDefault();
      e.stopPropagation();
      view.dispatch({
        selection: { anchor: 0 },
        effects: setPointerSelectingEffect.of(false),
      });
      view.focus();
    };
    header.appendChild(titleSpan);
    header.appendChild(editYamlBtn);
    card.appendChild(header);

    const grid = document.createElement("div");
    grid.className = "cm-md-fm-grid";

    const commit = (next: FrontmatterEntry[]) => this.commitEntries(view, next);

    this.entries.forEach((entry, idx) => {
      const row = document.createElement("div");
      row.className = "cm-md-fm-row";

      const keyEl = document.createElement("span");
      keyEl.className = "cm-md-fm-key";
      keyEl.textContent = entry.key;
      row.appendChild(keyEl);

      const valEl = document.createElement("div");
      valEl.className = "cm-md-fm-val";

      const kind = inferFrontmatterFieldKind(entry);

      if (kind === "tags" || kind === "list") {
        const isTags = kind === "tags";
        for (let vIdx = 0; vIdx < entry.values.length; vIdx++) {
          const rawV = entry.values[vIdx];
          const clean = isTags ? rawV.replace(/^#/, "").trim() : rawV.trim();
          if (!clean) continue;

          const chip = document.createElement("span");
          chip.className = isTags ? "cm-md-tag cm-md-fm-editable-chip" : "cm-md-fm-chip cm-md-fm-editable-chip";
          if (isTags) chip.setAttribute("data-tag", clean.toLowerCase());

          const txt = document.createElement("span");
          if (isTags) {
            txt.textContent = `#${clean}`;
          } else {
            txt.innerHTML = renderInlineMarkdownToHtml(clean, this.existingKeys);
          }
          chip.appendChild(txt);

          const rmChip = document.createElement("button");
          rmChip.type = "button";
          rmChip.className = "cm-md-fm-chip-rm";
          rmChip.textContent = "×";
          rmChip.title = tr("editor.fmRemoveValue");
          rmChip.onmousedown = (e) => {
            e.preventDefault();
            e.stopPropagation();
            const next = this.entries.map((ent, i) =>
              i === idx
                ? { ...ent, values: ent.values.filter((_, vi) => vi !== vIdx), isList: true }
                : ent
            );
            commit(next);
          };
          chip.appendChild(rmChip);
          valEl.appendChild(chip);
        }

        const addChipInput = document.createElement("input");
        addChipInput.type = "text";
        addChipInput.className = "cm-md-fm-chip-input";
        addChipInput.placeholder = isTags ? "+ tag" : "+";
        addChipInput.onmousedown = (e) => e.stopPropagation();
        addChipInput.onkeydown = (e) => {
          e.stopPropagation();
          if (e.key === "Enter") {
            e.preventDefault();
            const v = addChipInput.value.replace(/^#/, "").trim();
            if (!v) return;
            addChipInput.value = "";
            const next = this.entries.map((ent, i) =>
              i === idx
                ? { ...ent, values: [...ent.values, v], isList: true }
                : ent
            );
            commit(next);
          }
        };
        valEl.appendChild(addChipInput);
      } else if (kind === "boolean") {
        const checked = (entry.values[0] || "").trim().toLowerCase() === "true";
        const label = document.createElement("label");
        label.className = "cm-md-fm-bool";
        const cb = document.createElement("input");
        cb.type = "checkbox";
        cb.className = "cm-md-checkbox";
        cb.checked = checked;
        cb.onmousedown = (e) => e.stopPropagation();
        cb.onchange = (e) => {
          e.stopPropagation();
          const next = this.entries.map((ent, i) =>
            i === idx ? { ...ent, values: [cb.checked ? "true" : "false"], isList: false } : ent
          );
          commit(next);
        };
        const boolTxt = document.createElement("span");
        boolTxt.textContent = checked ? "true" : "false";
        label.appendChild(cb);
        label.appendChild(boolTxt);
        valEl.appendChild(label);
      } else if (kind === "date") {
        const input = document.createElement("input");
        input.type = "date";
        input.className = "cm-md-fm-input cm-md-fm-date";
        input.value = (entry.values[0] || "").trim();
        input.onmousedown = (e) => e.stopPropagation();
        input.onchange = (e) => {
          e.stopPropagation();
          const next = this.entries.map((ent, i) =>
            i === idx ? { ...ent, values: [input.value], isList: false } : ent
          );
          commit(next);
        };
        valEl.appendChild(input);
      } else {
        const input = document.createElement("input");
        input.type = "text";
        input.className = "cm-md-fm-input";
        input.value = entry.values[0] || "";
        input.placeholder = "—";
        const commitText = () => {
          const val = input.value;
          if (val === (entry.values[0] || "")) return;
          const next = this.entries.map((ent, i) =>
            i === idx ? { ...ent, values: [val], isList: false } : ent
          );
          commit(next);
        };
        input.onmousedown = (e) => e.stopPropagation();
        input.onblur = commitText;
        input.onkeydown = (e) => {
          e.stopPropagation();
          if (e.key === "Enter") {
            e.preventDefault();
            input.blur();
          } else if (e.key === "Escape") {
            input.value = entry.values[0] || "";
            input.blur();
          }
        };
        valEl.appendChild(input);
      }

      const rmRowBtn = document.createElement("button");
      rmRowBtn.type = "button";
      rmRowBtn.className = "cm-md-fm-row-rm";
      rmRowBtn.textContent = "×";
      rmRowBtn.title = tr("editor.fmRemoveProperty");
      rmRowBtn.onmousedown = (e) => {
        e.preventDefault();
        e.stopPropagation();
        const next = this.entries.filter((_, i) => i !== idx);
        commit(next);
      };

      row.appendChild(valEl);
      row.appendChild(rmRowBtn);
      grid.appendChild(row);
    });

    card.appendChild(grid);

    // Footer: "+ Add property" with datalist autocomplete of existing vault keys
    const footer = document.createElement("div");
    footer.className = "cm-md-fm-footer";

    const addBtn = document.createElement("button");
    addBtn.type = "button";
    addBtn.className = "cm-md-fm-add-btn";
    addBtn.textContent = `+ ${tr("editor.fmAddProperty")}`;

    const addForm = document.createElement("div");
    addForm.className = "cm-md-fm-add-form";
    addForm.style.display = "none";

    const listId = `monomd-fm-keys-${Math.random().toString(36).slice(2, 8)}`;
    const datalist = document.createElement("datalist");
    datalist.id = listId;
    const existingPropSet = new Set(this.entries.map((e) => e.key.toLowerCase()));
    const suggestions = Array.from(
      new Set(["tags", "status", "priority", "date", "aliases", ...this.vaultPropertyKeys])
    ).filter((k) => !existingPropSet.has(k.toLowerCase()));
    for (const key of suggestions) {
      const opt = document.createElement("option");
      opt.value = key;
      datalist.appendChild(opt);
    }

    const keyInput = document.createElement("input");
    keyInput.type = "text";
    keyInput.className = "cm-md-fm-input cm-md-fm-new-key";
    keyInput.setAttribute("list", listId);
    keyInput.placeholder = tr("editor.fmKeyPlaceholder");

    const valInput = document.createElement("input");
    valInput.type = "text";
    valInput.className = "cm-md-fm-input cm-md-fm-new-val";
    valInput.placeholder = tr("editor.fmValuePlaceholder");

    const confirmAdd = () => {
      const k = keyInput.value.trim();
      if (!k) return;
      const v = valInput.value.trim();
      const isList = k.toLowerCase() === "tags" || k.toLowerCase() === "aliases";
      const values = isList
        ? v
            .split(",")
            .map((s) => s.replace(/^#/, "").trim())
            .filter(Boolean)
        : [v];
      commit([...this.entries, { key: k, values, isList }]);
    };

    const confirmBtn = document.createElement("button");
    confirmBtn.type = "button";
    confirmBtn.className = "cm-md-fm-confirm-btn";
    confirmBtn.textContent = tr("editor.fmAddConfirm");
    confirmBtn.onmousedown = (e) => {
      e.preventDefault();
      e.stopPropagation();
      confirmAdd();
    };

    keyInput.onmousedown = (e) => e.stopPropagation();
    valInput.onmousedown = (e) => e.stopPropagation();
    keyInput.onkeydown = (e) => {
      e.stopPropagation();
      if (e.key === "Enter") {
        e.preventDefault();
        valInput.focus();
      } else if (e.key === "Escape") {
        addForm.style.display = "none";
        addBtn.style.display = "";
      }
    };
    valInput.onkeydown = (e) => {
      e.stopPropagation();
      if (e.key === "Enter") {
        e.preventDefault();
        confirmAdd();
      } else if (e.key === "Escape") {
        addForm.style.display = "none";
        addBtn.style.display = "";
      }
    };

    addForm.appendChild(datalist);
    addForm.appendChild(keyInput);
    addForm.appendChild(valInput);
    addForm.appendChild(confirmBtn);

    addBtn.onmousedown = (e) => {
      e.preventDefault();
      e.stopPropagation();
      addBtn.style.display = "none";
      addForm.style.display = "flex";
      setTimeout(() => keyInput.focus(), 0);
    };

    footer.appendChild(addBtn);
    footer.appendChild(addForm);
    card.appendChild(footer);

    return card;
  }

  ignoreEvent(event: Event): boolean {
    const target = event.target as HTMLElement | null;
    if (target?.closest("[data-wikilink], [data-tag], a")) {
      return false;
    }
    return true;
  }
}

class MathBlockWidget extends WidgetType {
  constructor(readonly tex: string) {
    super();
  }

  eq(other: MathBlockWidget): boolean {
    return other.tex === this.tex;
  }

  toDOM(view: EditorView): HTMLElement {
    const wrap = document.createElement("div");
    wrap.className = "cm-md-math-block";
    wrap.innerHTML = renderMathBlock(this.tex);
    wrap.onmousedown = (e) => {
      e.preventDefault();
      e.stopPropagation();
      const pos = view.posAtDOM(wrap);
      view.dispatch({
        selection: { anchor: pos },
        effects: setPointerSelectingEffect.of(false),
      });
      view.focus();
    };
    return wrap;
  }

  ignoreEvent(): boolean {
    return true;
  }
}

class MathInlineWidget extends WidgetType {
  constructor(readonly tex: string) {
    super();
  }

  eq(other: MathInlineWidget): boolean {
    return other.tex === this.tex;
  }

  toDOM(): HTMLElement {
    const span = document.createElement("span");
    span.className = "cm-md-math-inline";
    span.innerHTML = renderMathInline(this.tex);
    return span;
  }
}

class CheckboxWidget extends WidgetType {
  constructor(readonly checked: boolean) {
    super();
  }

  eq(other: CheckboxWidget): boolean {
    return other.checked === this.checked;
  }

  toDOM(view: EditorView): HTMLElement {
    const input = document.createElement("input");
    input.type = "checkbox";
    input.checked = this.checked;
    input.className = "cm-md-checkbox";
    input.setAttribute("aria-label", tr("editor.toggleTask"));
    input.onmousedown = (e) => {
      e.preventDefault();
      e.stopPropagation();
      const pos = view.posAtDOM(input);
      const line = view.state.doc.lineAt(pos);
      const match = /^(\s*[-*+]\s+)(\[[ xX]\])/.exec(line.text);
      if (!match) return;
      const boxStart = line.from + match[1].length;
      const next = this.checked ? "[ ]" : "[x]";
      view.dispatch({
        changes: { from: boxStart, to: boxStart + 3, insert: next },
      });
    };
    return input;
  }

  ignoreEvent(): boolean {
    return true;
  }
}

class BulletWidget extends WidgetType {
  eq(): boolean {
    return true;
  }

  toDOM(): HTMLElement {
    const span = document.createElement("span");
    span.className = "cm-md-bullet";
    span.textContent = "•";
    return span;
  }
}

const CALLOUT_ICONS: Record<string, string> = {
  note: `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>`,
  info: `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/></svg>`,
  tip: `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 14c.2-1 .7-1.7 1.5-2.5 1-.9 1.5-2.2 1.5-3.5A6 6 0 0 0 6 8c0 1 .2 2.2 1.5 3.5.7.7 1.3 1.5 1.5 2.5"/><path d="M9 18h6"/><path d="M10 22h4"/></svg>`,
  important: `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>`,
  warning: `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>`,
  caution: `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 0 0 2.5 2.5z"/></svg>`,
};

class CalloutBadgeWidget extends WidgetType {
  constructor(
    readonly kind: string,
    readonly hasTitle: boolean
  ) {
    super();
  }

  eq(other: CalloutBadgeWidget): boolean {
    return other.kind === this.kind && other.hasTitle === this.hasTitle;
  }

  toDOM(): HTMLElement {
    const badge = document.createElement("span");
    badge.className = `cm-md-callout-badge cm-md-callout-badge-${this.kind}${this.hasTitle ? " has-title" : ""}`;
    badge.innerHTML = `${CALLOUT_ICONS[this.kind] || CALLOUT_ICONS.note}<span>${this.kind.toUpperCase()}</span>`;
    return badge;
  }
}

class HrWidget extends WidgetType {
  eq(): boolean {
    return true;
  }

  toDOM(): HTMLElement {
    const wrap = document.createElement("div");
    wrap.className = "cm-md-hr-wrap";
    const hr = document.createElement("hr");
    hr.className = "cm-md-hr";
    wrap.appendChild(hr);
    return wrap;
  }
}

class ImageWidget extends WidgetType {
  constructor(
    readonly alt: string,
    readonly src: string | null,
    readonly rawTarget: string,
    readonly width?: number
  ) {
    super();
  }

  eq(other: ImageWidget): boolean {
    return (
      other.alt === this.alt &&
      other.src === this.src &&
      other.rawTarget === this.rawTarget &&
      other.width === this.width
    );
  }

  toDOM(view: EditorView): HTMLElement {
    const wrap = document.createElement("div");
    wrap.className = "cm-md-image-wrap";

    const editBtn = document.createElement("button");
    editBtn.type = "button";
    editBtn.className = "cm-md-image-edit-btn";
    editBtn.textContent = tr("editor.edit");
    editBtn.title = tr("editor.editImageSyntax");
    editBtn.onmousedown = (e) => {
      e.preventDefault();
      e.stopPropagation();
      const pos = view.posAtDOM(wrap);
      view.dispatch({
        selection: { anchor: pos },
        effects: setPointerSelectingEffect.of(false),
      });
      view.focus();
    };

    if (!this.src) {
      const missing = document.createElement("div");
      missing.className = "cm-md-image-missing";
      missing.textContent = tr("editor.imageNotInVault", { target: this.rawTarget });
      missing.onmousedown = (e) => {
        e.preventDefault();
        e.stopPropagation();
        const pos = view.posAtDOM(wrap);
        view.dispatch({
          selection: { anchor: pos },
          effects: setPointerSelectingEffect.of(false),
        });
        view.focus();
      };
      wrap.appendChild(missing);
      return wrap;
    }

    const frame = document.createElement("div");
    frame.className = "cm-md-image-frame";

    const img = document.createElement("img");
    img.src = this.src;
    img.alt = this.alt;
    img.loading = "lazy";
    img.decoding = "async";
    img.className = "cm-md-image";
    img.setAttribute("data-lightbox-src", this.src);
    img.setAttribute("data-lightbox-alt", this.alt);
    if (this.width) {
      img.style.width = `${this.width}px`;
    }
    img.onerror = () => {
      wrap.innerHTML = "";
      const missing = document.createElement("div");
      missing.className = "cm-md-image-missing";
      missing.textContent = tr("editor.imageLoadFailed", { target: this.rawTarget });
      wrap.appendChild(missing);
    };
    frame.appendChild(img);
    frame.appendChild(editBtn);
    wrap.appendChild(frame);
    return wrap;
  }

  ignoreEvent(event: Event): boolean {
    const target = event.target as HTMLElement | null;
    if (target?.closest(".cm-md-image-edit-btn, .cm-md-image-missing")) {
      return true;
    }
    return false;
  }
}

class CodeHeaderWidget extends WidgetType {
  constructor(
    readonly lang: string,
    readonly fencePrefix: string
  ) {
    super();
  }

  eq(other: CodeHeaderWidget): boolean {
    return (
      other.lang === this.lang &&
      other.fencePrefix === this.fencePrefix
    );
  }

  toDOM(view: EditorView): HTMLElement {
    const bar = document.createElement("div");
    bar.className = "cm-md-code-header";

    const select = document.createElement("select");
    select.className = "cm-md-code-lang-select";
    select.title = tr("editor.selectCodeLanguage");
    const currentLang = (this.lang || "text").toLowerCase();
    const options = CODE_LANGUAGES.includes(currentLang as (typeof CODE_LANGUAGES)[number])
      ? [...CODE_LANGUAGES]
      : [currentLang, ...CODE_LANGUAGES];
    for (const optLang of options) {
      const opt = document.createElement("option");
      opt.value = optLang;
      opt.textContent = optLang;
      if (optLang === currentLang) opt.selected = true;
      select.appendChild(opt);
    }
    select.onmousedown = (e) => {
      e.stopPropagation();
    };
    select.onchange = (e) => {
      e.stopPropagation();
      const pos = view.posAtDOM(bar);
      const startLine = view.state.doc.lineAt(pos);
      const chosen = select.value === "text" ? "" : select.value;
      view.dispatch({
        changes: {
          from: startLine.from,
          to: startLine.to,
          insert: `${this.fencePrefix}${chosen}`,
        },
      });
    };

    const actions = document.createElement("div");
    actions.className = "cm-md-code-actions";

    const formatBtn = document.createElement("button");
    formatBtn.type = "button";
    formatBtn.className = "cm-md-code-copy";
    formatBtn.textContent = tr("editor.format");
    formatBtn.title = tr("editor.formatCodeTitle");
    formatBtn.onmousedown = (e) => {
      e.preventDefault();
      e.stopPropagation();
      const pos = view.posAtDOM(bar);
      const doc = view.state.doc;
      const startLine = doc.lineAt(pos);
      const fenceOpen = detectFenceOpen(startLine.text);
      if (fenceOpen) {
        let endLineNo = startLine.number + 1;
        while (
          endLineNo <= doc.lines &&
          !isFenceClose(doc.line(endLineNo).text, fenceOpen.char, fenceOpen.len)
        ) {
          endLineNo++;
        }
        if (endLineNo <= doc.lines && startLine.number + 1 < endLineNo) {
          const bodyFrom = doc.line(startLine.number + 1).from;
          const bodyTo = doc.line(endLineNo - 1).to;
          const rawBody = doc.sliceString(bodyFrom, bodyTo);
          const formatted = formatCodeBlock(rawBody, this.lang || "text");
          if (formatted !== rawBody) {
            view.dispatch({
              changes: { from: bodyFrom, to: bodyTo, insert: formatted },
            });
          }
        }
      }
      formatBtn.textContent = tr("editor.formatted");
      formatBtn.classList.add("copied");
      setTimeout(() => {
        formatBtn.textContent = tr("editor.format");
        formatBtn.classList.remove("copied");
      }, 1200);
    };

    const copyBtn = document.createElement("button");
    copyBtn.type = "button";
    copyBtn.className = "cm-md-code-copy";
    copyBtn.textContent = tr("editor.copy");
    copyBtn.onmousedown = (e) => {
      e.preventDefault();
      e.stopPropagation();
      const pos = view.posAtDOM(bar);
      const doc = view.state.doc;
      const startLine = doc.lineAt(pos);
      const fenceOpen = detectFenceOpen(startLine.text);
      let rawBody = "";
      if (fenceOpen) {
        let endLineNo = startLine.number + 1;
        while (
          endLineNo <= doc.lines &&
          !isFenceClose(doc.line(endLineNo).text, fenceOpen.char, fenceOpen.len)
        ) {
          endLineNo++;
        }
        if (endLineNo <= doc.lines && startLine.number + 1 < endLineNo) {
          const bodyFrom = doc.line(startLine.number + 1).from;
          const bodyTo = doc.line(endLineNo - 1).to;
          rawBody = doc.sliceString(bodyFrom, bodyTo);
        }
      }
      navigator.clipboard?.writeText(rawBody);
      copyBtn.textContent = tr("editor.copied");
      copyBtn.classList.add("copied");
      setTimeout(() => {
        copyBtn.textContent = tr("editor.copy");
        copyBtn.classList.remove("copied");
      }, 1200);
    };

    actions.appendChild(formatBtn);
    actions.appendChild(copyBtn);
    bar.appendChild(select);
    bar.appendChild(actions);
    return bar;
  }

  ignoreEvent(): boolean {
    return true;
  }
}

class CodeFooterWidget extends WidgetType {
  eq(): boolean {
    return true;
  }

  toDOM(view: EditorView): HTMLElement {
    const cap = document.createElement("div");
    cap.className = "cm-md-code-footer";
    cap.title = tr("editor.continueAfterCode");
    cap.onmousedown = (e) => {
      e.preventDefault();
      e.stopPropagation();
      const pos = view.posAtDOM(cap);
      const closeLine = view.state.doc.lineAt(pos);
      if (closeLine.number < view.state.doc.lines) {
        const nextLine = view.state.doc.line(closeLine.number + 1);
        view.dispatch({
          selection: { anchor: nextLine.from },
          effects: setPointerSelectingEffect.of(false),
          scrollIntoView: true,
        });
      } else {
        const end = view.state.doc.length;
        view.dispatch({
          changes: { from: end, to: end, insert: "\n" },
          selection: { anchor: end + 1 },
          effects: setPointerSelectingEffect.of(false),
          scrollIntoView: true,
        });
      }
      view.focus();
    };
    return cap;
  }

  ignoreEvent(): boolean {
    return true;
  }
}

class MermaidWidget extends WidgetType {
  readonly theme: string;
  constructor(readonly code: string) {
    super();
    this.theme =
      typeof document !== "undefined"
        ? document.documentElement.dataset.theme || "dark"
        : "dark";
  }

  eq(other: MermaidWidget): boolean {
    return other.code === this.code && other.theme === this.theme;
  }

  toDOM(view: EditorView): HTMLElement {
    const wrap = document.createElement("div");
    wrap.className = "cm-md-mermaid-card";

    const bar = document.createElement("div");
    bar.className = "cm-md-code-header cm-md-mermaid-header";

    const badge = document.createElement("span");
    badge.className = "cm-md-mermaid-badge";
    badge.textContent = "Mermaid";

    const actions = document.createElement("div");
    actions.className = "cm-md-code-actions";

    const editBtn = document.createElement("button");
    editBtn.type = "button";
    editBtn.className = "cm-md-code-copy";
    editBtn.textContent = tr("editor.edit");
    editBtn.title = tr("editor.editMermaid");
    editBtn.onmousedown = (e) => {
      e.preventDefault();
      e.stopPropagation();
      const pos = view.posAtDOM(wrap);
      const startLine = view.state.doc.lineAt(pos);
      const editPos =
        startLine.number < view.state.doc.lines
          ? view.state.doc.line(startLine.number + 1).from
          : startLine.to;
      view.dispatch({
        selection: { anchor: editPos },
        effects: setPointerSelectingEffect.of(false),
      });
      view.focus();
    };

    const zoomBtn = document.createElement("button");
    zoomBtn.type = "button";
    zoomBtn.className = "cm-md-code-copy";
    zoomBtn.textContent = tr("editor.enlarge");
    zoomBtn.title = tr("editor.openLightbox");

    const copyBtn = document.createElement("button");
    copyBtn.type = "button";
    copyBtn.className = "cm-md-code-copy";
    copyBtn.textContent = tr("editor.copy");
    copyBtn.onmousedown = (e) => {
      e.preventDefault();
      e.stopPropagation();
      navigator.clipboard?.writeText(this.code);
      copyBtn.textContent = tr("editor.copied");
      copyBtn.classList.add("copied");
      setTimeout(() => {
        copyBtn.textContent = tr("editor.copy");
        copyBtn.classList.remove("copied");
      }, 1200);
    };

    actions.appendChild(editBtn);
    actions.appendChild(zoomBtn);
    actions.appendChild(copyBtn);
    bar.appendChild(badge);
    bar.appendChild(actions);

    const body = document.createElement("div");
    body.className = "cm-md-mermaid-body";
    body.innerHTML = `<div class="cm-md-mermaid-loading">${escapeHtml(tr("editor.mermaidLoading"))}</div>`;

    wrap.appendChild(bar);
    wrap.appendChild(body);

    void renderMermaidSvg(this.code).then((res) => {
      if (!wrap.isConnected) return;
      if ("svg" in res) {
        body.innerHTML = res.svg;
        // Store SVG once on parent wrapper so clicking body or zoomBtn opens lightbox without duplicating SVG strings in DOM
        wrap.setAttribute("data-mermaid-svg", res.svg);
        wrap.setAttribute("data-mermaid-title", tr("editor.mermaidTitle"));
      } else {
        body.innerHTML = `<div class="cm-md-mermaid-error">Mermaid: ${escapeHtml(res.error)}</div>`;
      }
    });

    return wrap;
  }

  ignoreEvent(event: Event): boolean {
    const target = event.target as HTMLElement | null;
    if (target?.closest("[data-mermaid-svg]")) {
      return false;
    }
    return true;
  }
}

class TransclusionWidget extends WidgetType {
  constructor(
    readonly rawTarget: string,
    readonly pipeAlias: string | undefined,
    readonly existingKeys: Set<string>,
    readonly assets: Record<string, string>,
    readonly notePath: string,
    readonly notesVersion: number
  ) {
    super();
  }

  eq(other: TransclusionWidget): boolean {
    return (
      other.rawTarget === this.rawTarget &&
      other.pipeAlias === this.pipeAlias &&
      other.notesVersion === this.notesVersion &&
      other.notePath === this.notePath &&
      other.assets === this.assets
    );
  }

  toDOM(view: EditorView): HTMLElement {
    const parsed = parseTransclusionTarget(this.rawTarget, this.pipeAlias);
    const wrap = document.createElement("div");
    wrap.className = "cm-md-transclusion";

    const header = document.createElement("div");
    header.className = "cm-md-transclusion-header";

    const titleWrap = document.createElement("div");
    titleWrap.className = "cm-md-transclusion-title";
    const nameSpan = document.createElement("span");
    nameSpan.className = "cm-md-transclusion-name";
    nameSpan.textContent = parsed.alias || parsed.noteName;
    titleWrap.appendChild(nameSpan);

    if (parsed.section) {
      const secSpan = document.createElement("span");
      secSpan.className = "cm-md-transclusion-section";
      secSpan.textContent = `#${parsed.section}`;
      titleWrap.appendChild(secSpan);
    }

    const actions = document.createElement("div");
    actions.className = "cm-md-code-actions";

    const openBtn = document.createElement("button");
    openBtn.type = "button";
    openBtn.className = "cm-md-code-copy cm-md-transclusion-open";
    openBtn.textContent = tr("transclusion.openOriginal");
    openBtn.title = tr("transclusion.openOriginalTitle", { target: this.rawTarget });
    openBtn.setAttribute("data-open-wikilink", this.rawTarget);

    const editBtn = document.createElement("button");
    editBtn.type = "button";
    editBtn.className = "cm-md-code-copy";
    editBtn.textContent = tr("editor.edit");
    editBtn.onmousedown = (e) => {
      e.preventDefault();
      e.stopPropagation();
      const pos = view.posAtDOM(wrap);
      view.dispatch({
        selection: { anchor: pos },
        effects: setPointerSelectingEffect.of(false),
      });
      view.focus();
    };

    actions.appendChild(openBtn);
    actions.appendChild(editBtn);
    header.appendChild(titleWrap);
    header.appendChild(actions);

    const body = document.createElement("div");
    body.className = "cm-md-transclusion-body";
    body.innerHTML = `<div class="cm-md-transclusion-status">${escapeHtml(
      tr("transclusion.loading")
    )}</div>`;

    wrap.appendChild(header);
    wrap.appendChild(body);

    const loader = view.state.facet(transclusionLoaderFacet);
    if (!loader) {
      body.innerHTML = `<div class="cm-md-transclusion-status">${escapeHtml(
        tr("transclusion.notFound", { target: this.rawTarget })
      )}</div>`;
      return wrap;
    }

    void loader(this.rawTarget).then((res) => {
      if (!wrap.isConnected) return;
      if (!res.found) {
        body.innerHTML = `<div class="cm-md-transclusion-status missing">${escapeHtml(
          tr("transclusion.notFound", { target: parsed.noteName })
        )}</div>`;
        return;
      }
      if (parsed.section && !res.sectionFound) {
        body.innerHTML = `<div class="cm-md-transclusion-status missing">${escapeHtml(
          tr("transclusion.sectionNotFound", {
            section: parsed.section,
            note: res.noteName,
          })
        )}</div>`;
        return;
      }
      const html = renderTranscludedMarkdownToHtml(
        res.markdown,
        this.existingKeys,
        this.assets,
        res.path || this.notePath
      );
      body.innerHTML =
        html ||
        `<div class="cm-md-transclusion-status">${escapeHtml(tr("transclusion.empty"))}</div>`;
    });

    return wrap;
  }

  ignoreEvent(event: Event): boolean {
    const target = event.target as HTMLElement | null;
    if (target?.closest("[data-open-wikilink], [data-wikilink], [data-tag], a")) {
      return false;
    }
    return true;
  }
}

class QueryWidget extends WidgetType {
  constructor(
    readonly source: string,
    readonly notes: NoteMeta[],
    readonly notesVersion: number
  ) {
    super();
  }

  eq(other: QueryWidget): boolean {
    return other.source === this.source && other.notesVersion === this.notesVersion;
  }

  toDOM(view: EditorView): HTMLElement {
    const query = parseQueryBlock(this.source);
    const result = executeDataviewQuery(this.notes, query);

    const wrap = document.createElement("div");
    wrap.className = "cm-md-query-card";

    const header = document.createElement("div");
    header.className = "cm-md-code-header cm-md-query-header";

    const badge = document.createElement("span");
    badge.className = "cm-md-query-badge";
    badge.textContent = tr("dataview.queryHeader", { count: result.totalMatched });

    const actions = document.createElement("div");
    actions.className = "cm-md-code-actions";

    const editBtn = document.createElement("button");
    editBtn.type = "button";
    editBtn.className = "cm-md-code-copy";
    editBtn.textContent = tr("editor.edit");
    editBtn.onmousedown = (e) => {
      e.preventDefault();
      e.stopPropagation();
      const pos = view.posAtDOM(wrap);
      const startLine = view.state.doc.lineAt(pos);
      const editPos =
        startLine.number < view.state.doc.lines
          ? view.state.doc.line(startLine.number + 1).from
          : startLine.to;
      view.dispatch({
        selection: { anchor: editPos },
        effects: setPointerSelectingEffect.of(false),
      });
      view.focus();
    };

    actions.appendChild(editBtn);
    header.appendChild(badge);
    header.appendChild(actions);
    wrap.appendChild(header);

    const body = document.createElement("div");
    body.className = "cm-md-query-body";

    if (result.notes.length === 0) {
      const empty = document.createElement("div");
      empty.className = "cm-md-query-empty";
      empty.textContent = tr("dataview.noResults");
      body.appendChild(empty);
    } else {
      const table = document.createElement("table");
      table.className = "cm-md-table cm-md-query-table";

      const thead = document.createElement("thead");
      const htr = document.createElement("tr");
      const noteTh = document.createElement("th");
      noteTh.textContent = tr("dataview.colNote");
      htr.appendChild(noteTh);
      for (const col of result.columns) {
        const th = document.createElement("th");
        th.textContent = col;
        htr.appendChild(th);
      }
      thead.appendChild(htr);
      table.appendChild(thead);

      const tbody = document.createElement("tbody");
      for (const note of result.notes) {
        const trEl = document.createElement("tr");
        const nameTd = document.createElement("td");
        const link = document.createElement("button");
        link.type = "button";
        link.className = "cm-md-query-note-link";
        link.textContent = note.name;
        link.setAttribute("data-open-wikilink", note.path.replace(/\.md$/i, ""));
        nameTd.appendChild(link);
        trEl.appendChild(nameTd);

        for (const col of result.columns) {
          const td = document.createElement("td");
          if (col === "tags") {
            td.innerHTML = note.tags
              .slice(0, 4)
              .map(
                (tg) =>
                  `<span class="cm-md-tag" data-tag="${escapeHtml(tg)}">#${escapeHtml(
                    tg
                  )}</span>`
              )
              .join(" ");
          } else {
            const val = getNoteFieldValue(note, col);
            if (val && (col === "status" || col === "priority")) {
              const pill = document.createElement("span");
              pill.className = `dv-badge dv-${col}-${val.toLowerCase().replace(/[^a-z0-9]/g, "")}`;
              pill.textContent = val;
              td.appendChild(pill);
            } else {
              td.textContent = val || "—";
            }
          }
          trEl.appendChild(td);
        }
        tbody.appendChild(trEl);
      }
      table.appendChild(tbody);
      body.appendChild(table);
    }

    wrap.appendChild(body);
    return wrap;
  }

  ignoreEvent(event: Event): boolean {
    const target = event.target as HTMLElement | null;
    if (target?.closest("[data-open-wikilink], [data-tag]")) {
      return false;
    }
    return true;
  }
}

interface ParsedTable {
  headers: string[];
  alignments: ("left" | "center" | "right")[];
  rows: string[][];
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

function isTableSeparator(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes("|")) return false;
  const cells = splitTableRow(trimmed);
  return cells.length > 0 && cells.every((c) => /^:?-{3,}:?$/.test(c));
}

function parseAlignments(line: string): ("left" | "center" | "right")[] {
  return splitTableRow(line).map((c) => {
    const left = c.startsWith(":");
    const right = c.endsWith(":");
    if (left && right) return "center";
    if (right) return "right";
    return "left";
  });
}

function tablesEqual(a: ParsedTable, b: ParsedTable): boolean {
  if (!stringArraysEqual(a.headers, b.headers)) return false;
  if (!stringArraysEqual(a.alignments, b.alignments)) return false;
  if (a.rows.length !== b.rows.length) return false;
  for (let i = 0; i < a.rows.length; i++) {
    if (!stringArraysEqual(a.rows[i], b.rows[i])) return false;
  }
  return true;
}

function serializeMarkdownTable(table: ParsedTable): string {
  const colCount = table.headers.length;
  const esc = (cell: string) => cell.replace(/\r?\n/g, " ").replace(/\|/g, "\\|").trim();
  const headerLine = `| ${table.headers.map(esc).join(" | ")} |`;
  const sepLine = `| ${Array.from({ length: colCount }, (_, idx) => {
    const a = table.alignments[idx] || "left";
    if (a === "center") return ":---:";
    if (a === "right") return "---:";
    return "---";
  }).join(" | ")} |`;
  const bodyLines = table.rows.map(
    (row) =>
      `| ${Array.from({ length: colCount }, (_, idx) => esc(row[idx] || "")).join(" | ")} |`
  );
  return [headerLine, sepLine, ...bodyLines].join("\n");
}

function findTableRangeAtPos(doc: Text, pos: number): { from: number; to: number } | null {
  const startLine = doc.lineAt(pos);
  if (!startLine.text.trim().includes("|")) return null;
  if (startLine.number + 1 > doc.lines || !isTableSeparator(doc.line(startLine.number + 1).text)) {
    return null;
  }
  let endLineNo = startLine.number + 1;
  let scan = startLine.number + 2;
  while (scan <= doc.lines) {
    const rowLine = doc.line(scan);
    if (!rowLine.text.trim().includes("|") || rowLine.text.trim() === "") break;
    endLineNo = scan;
    scan++;
  }
  return { from: startLine.from, to: doc.line(endLineNo).to };
}

class TableWidget extends WidgetType {
  constructor(
    readonly table: ParsedTable,
    readonly existingKeys: Set<string>,
    readonly notesVersion: number
  ) {
    super();
  }

  eq(other: TableWidget): boolean {
    return (
      other.notesVersion === this.notesVersion &&
      tablesEqual(other.table, this.table)
    );
  }

  private commitTable(view: EditorView, wrap: HTMLElement, nextTable: ParsedTable) {
    const pos = view.posAtDOM(wrap);
    const range = findTableRangeAtPos(view.state.doc, pos);
    if (!range) return;
    const serialized = serializeMarkdownTable(nextTable);
    view.dispatch({
      changes: { from: range.from, to: range.to, insert: serialized },
    });
  }

  toDOM(view: EditorView): HTMLElement {
    const wrap = document.createElement("div");
    wrap.className = "cm-md-table-wrap cm-md-table-live";

    const toolbar = document.createElement("div");
    toolbar.className = "cm-md-table-toolbar";

    const addRowBtn = document.createElement("button");
    addRowBtn.type = "button";
    addRowBtn.className = "cm-md-table-btn";
    addRowBtn.textContent = "+ Row";
    addRowBtn.onmousedown = (e) => {
      e.preventDefault();
      e.stopPropagation();
      const emptyRow = this.table.headers.map(() => "");
      this.commitTable(view, wrap, {
        headers: [...this.table.headers],
        alignments: [...this.table.alignments],
        rows: [...this.table.rows.map((r) => [...r]), emptyRow],
      });
    };

    const addColBtn = document.createElement("button");
    addColBtn.type = "button";
    addColBtn.className = "cm-md-table-btn";
    addColBtn.textContent = "+ Col";
    addColBtn.onmousedown = (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.commitTable(view, wrap, {
        headers: [...this.table.headers, "Column"],
        alignments: [...this.table.alignments, "left"],
        rows: this.table.rows.map((r) => [...r, ""]),
      });
    };

    const rawBtn = document.createElement("button");
    rawBtn.type = "button";
    rawBtn.className = "cm-md-table-btn";
    rawBtn.textContent = "MD";
    rawBtn.title = "Edit raw Markdown table";
    rawBtn.onmousedown = (e) => {
      e.preventDefault();
      e.stopPropagation();
      const pos = view.posAtDOM(wrap);
      view.dispatch({
        selection: { anchor: pos },
        effects: setPointerSelectingEffect.of(false),
      });
      view.focus();
    };

    toolbar.appendChild(addRowBtn);
    toolbar.appendChild(addColBtn);
    toolbar.appendChild(rawBtn);
    wrap.appendChild(toolbar);

    const scroller = document.createElement("div");
    scroller.className = "cm-md-table-scroll";

    const tableEl = document.createElement("table");
    tableEl.className = "cm-md-table";

    const startInlineCellEdit = (
      cellEl: HTMLTableCellElement,
      rawValue: string,
      onSave: (nextVal: string) => void
    ) => {
      if (cellEl.dataset.editing === "true") return;
      cellEl.dataset.editing = "true";
      const prevHtml = cellEl.innerHTML;
      const input = document.createElement("input");
      input.type = "text";
      input.className = "cm-md-table-cell-input";
      input.value = rawValue;

      let finished = false;
      const finish = (commit: boolean) => {
        if (finished) return;
        finished = true;
        delete cellEl.dataset.editing;
        const val = input.value;
        if (commit && val !== rawValue) {
          onSave(val);
        } else {
          cellEl.innerHTML = prevHtml;
        }
      };

      input.onmousedown = (ev) => ev.stopPropagation();
      input.onblur = () => finish(true);
      input.onkeydown = (ev) => {
        ev.stopPropagation();
        if (ev.key === "Enter") {
          ev.preventDefault();
          finish(true);
        } else if (ev.key === "Escape") {
          ev.preventDefault();
          finish(false);
        } else if (ev.key === "Tab") {
          ev.preventDefault();
          const allCells = Array.from(tableEl.querySelectorAll<HTMLTableCellElement>("th, td"));
          const curIdx = allCells.indexOf(cellEl);
          const nextIdx = ev.shiftKey ? curIdx - 1 : curIdx + 1;
          const targetCell = nextIdx >= 0 && nextIdx < allCells.length ? allCells[nextIdx] : null;
          let tablePos: number | null = null;
          try {
            tablePos = view.posAtDOM(wrap);
          } catch {
            tablePos = null;
          }
          finish(true);
          if (nextIdx >= 0 && nextIdx < allCells.length) {
            requestAnimationFrame(() => {
              let nextTarget: HTMLTableCellElement | null =
                targetCell && targetCell.isConnected ? targetCell : null;
              if (!nextTarget && tablePos !== null) {
                const domAt = view.domAtPos(Math.min(tablePos, view.state.doc.length));
                const node = domAt.node;
                const el =
                  node instanceof HTMLElement ? node : node.parentElement;
                const newWrap =
                  el?.closest(".cm-md-table-live") ||
                  el?.querySelector?.(".cm-md-table-live") ||
                  el?.nextElementSibling?.closest?.(".cm-md-table-live");
                const newCells = newWrap
                  ? Array.from(newWrap.querySelectorAll<HTMLTableCellElement>("th, td"))
                  : [];
                nextTarget = newCells[nextIdx] || null;
              }
              if (nextTarget && nextTarget.isConnected) {
                nextTarget.dispatchEvent(
                  new MouseEvent("mousedown", { bubbles: true, cancelable: true })
                );
              }
            });
          }
        }
      };

      cellEl.innerHTML = "";
      cellEl.appendChild(input);
      input.focus();
      input.select();
    };

    const thead = document.createElement("thead");
    const trHead = document.createElement("tr");
    this.table.headers.forEach((cell, idx) => {
      const th = document.createElement("th");
      th.style.textAlign = this.table.alignments[idx] || "left";
      th.innerHTML = renderInlineMarkdownToHtml(cell, this.existingKeys);
      th.onmousedown = (e) => {
        const target = e.target as HTMLElement | null;
        if (target?.closest("[data-wikilink], [data-tag], a, input")) return;
        e.preventDefault();
        e.stopPropagation();
        startInlineCellEdit(th, cell, (nextVal) => {
          const nextHeaders = [...this.table.headers];
          nextHeaders[idx] = nextVal;
          this.commitTable(view, wrap, {
            headers: nextHeaders,
            alignments: [...this.table.alignments],
            rows: this.table.rows.map((r) => [...r]),
          });
        });
      };
      trHead.appendChild(th);
    });
    thead.appendChild(trHead);
    tableEl.appendChild(thead);

    const tbody = document.createElement("tbody");
    this.table.rows.forEach((row, rIdx) => {
      const tr = document.createElement("tr");
      this.table.headers.forEach((_h, cIdx) => {
        const td = document.createElement("td");
        const cellRaw = row[cIdx] || "";
        td.style.textAlign = this.table.alignments[cIdx] || "left";
        td.innerHTML = renderInlineMarkdownToHtml(cellRaw, this.existingKeys);
        td.onmousedown = (e) => {
          const target = e.target as HTMLElement | null;
          if (target?.closest("[data-wikilink], [data-tag], a, input")) return;
          e.preventDefault();
          e.stopPropagation();
          startInlineCellEdit(td, cellRaw, (nextVal) => {
            const nextRows = this.table.rows.map((r) => [...r]);
            while (nextRows[rIdx].length < this.table.headers.length) {
              nextRows[rIdx].push("");
            }
            nextRows[rIdx][cIdx] = nextVal;
            this.commitTable(view, wrap, {
              headers: [...this.table.headers],
              alignments: [...this.table.alignments],
              rows: nextRows,
            });
          });
        };
        tr.appendChild(td);
      });
      tbody.appendChild(tr);
    });
    tableEl.appendChild(tbody);
    scroller.appendChild(tableEl);
    wrap.appendChild(scroller);
    return wrap;
  }

  ignoreEvent(event: Event): boolean {
    const target = event.target as HTMLElement | null;
    if (target?.closest("[data-wikilink], [data-tag], a")) {
      return false;
    }
    return true;
  }
}

type BlockDescriptor =
  | { kind: "frontmatter"; from: number; to: number; entries: FrontmatterEntry[] }
  | { kind: "mermaid"; from: number; to: number; code: string }
  | { kind: "math"; from: number; to: number; tex: string }
  | { kind: "query"; from: number; to: number; source: string }
  | {
      kind: "code-header";
      from: number;
      to: number;
      lang: string;
      fencePrefix: string;
    }
  | { kind: "code-footer"; from: number; to: number }
  | { kind: "table"; from: number; to: number; table: ParsedTable }
  | {
      kind: "image";
      from: number;
      to: number;
      alt: string;
      src: string | null;
      rawTarget: string;
      width?: number;
    }
  | {
      kind: "transclusion";
      from: number;
      to: number;
      rawTarget: string;
      pipeAlias?: string;
    }
  | { kind: "hr"; from: number; to: number };

interface FenceSpan {
  startLine: number;
  endLine: number; // doc.lines + 1 if unclosed
}

interface DocStructureCache {
  fmEnd: number | null;
  fences: FenceSpan[];
}

interface BlockPreviewState {
  descriptors: BlockDescriptor[];
  structure: DocStructureCache;
  revealMask: string;
  decorations: DecorationSet;
}

function parseDocumentBlocksAndStructure(state: EditorState): {
  descriptors: BlockDescriptor[];
  structure: DocStructureCache;
} {
  const isLive = state.field(editorModeField) === "live";
  const { assets, notePath } = state.field(vaultAssetsField);
  const doc = state.doc;
  const descriptors: BlockDescriptor[] = [];
  const fences: FenceSpan[] = [];

  let lineNo = 1;

  // 0. YAML Frontmatter at top of note
  const fmEnd = findFrontmatterEndLine(doc);
  if (fmEnd) {
    if (isLive) {
      const startLine = doc.line(1);
      const endLine = doc.line(fmEnd);
      const rawLines: string[] = [];
      for (let ln = 2; ln < fmEnd; ln++) {
        rawLines.push(doc.line(ln).text);
      }
      const entries = parseFrontmatterLines(rawLines);
      if (entries.length > 0) {
        descriptors.push({
          kind: "frontmatter",
          from: startLine.from,
          to: endLine.to,
          entries,
        });
      }
    }
    lineNo = fmEnd + 1;
  }

  while (lineNo <= doc.lines) {
    const line = doc.line(lineNo);
    const text = line.text;
    const trimmed = text.trim();

    // 1. Fenced code block
    const firstCh = trimmed[0];
    const fenceOpen = firstCh === "`" || firstCh === "~" ? detectFenceOpen(text) : null;
    if (fenceOpen) {
      const startLine = line;
      const langLow = fenceOpen.lang.toLowerCase();
      const isMermaid = isLive && langLow === "mermaid";
      const isQuery = isLive && (langLow === "query" || langLow === "dataview");
      const collectBody = isMermaid || isQuery;
      let endLineNo = lineNo + 1;
      const bodyLines: string[] = [];

      while (endLineNo <= doc.lines) {
        const cur = doc.line(endLineNo);
        if (isFenceClose(cur.text, fenceOpen.char, fenceOpen.len)) {
          break;
        }
        if (collectBody) {
          bodyLines.push(cur.text);
        }
        endLineNo++;
      }

      const hasClosing = endLineNo <= doc.lines;
      fences.push({
        startLine: lineNo,
        endLine: hasClosing ? endLineNo : doc.lines + 1,
      });

      if (isLive && hasClosing) {
        const endLine = doc.line(endLineNo);
        if (isMermaid) {
          descriptors.push({
            kind: "mermaid",
            from: startLine.from,
            to: endLine.to,
            code: bodyLines.join("\n"),
          });
        } else if (isQuery) {
          descriptors.push({
            kind: "query",
            from: startLine.from,
            to: endLine.to,
            source: bodyLines.join("\n"),
          });
        } else {
          const indentMatch = /^(\s*)/.exec(startLine.text);
          const fencePrefix =
            (indentMatch ? indentMatch[1] : "") + fenceOpen.char.repeat(fenceOpen.len);
          descriptors.push({
            kind: "code-header",
            from: startLine.from,
            to: startLine.to,
            lang: fenceOpen.lang,
            fencePrefix,
          });
          descriptors.push({
            kind: "code-footer",
            from: endLine.from,
            to: endLine.to,
          });
        }
      }

      lineNo = endLineNo + 1;
      continue;
    }

    if (!isLive) {
      lineNo++;
      continue;
    }

    // 1b. Block Math $$...$$ (single-line or multi-line)
    if (trimmed.startsWith("$$")) {
      const singleLineMatch = /^\$\$(.+?)\$\$$/.exec(trimmed);
      if (singleLineMatch && singleLineMatch[1].trim()) {
        descriptors.push({
          kind: "math",
          from: line.from,
          to: line.to,
          tex: singleLineMatch[1].trim(),
        });
        lineNo++;
        continue;
      }
      if (trimmed === "$$") {
        const startLine = line;
        let endLineNo = lineNo + 1;
        const mathLines: string[] = [];
        while (endLineNo <= doc.lines) {
          const cur = doc.line(endLineNo);
          if (cur.text.trim() === "$$") break;
          mathLines.push(cur.text);
          endLineNo++;
        }
        if (endLineNo <= doc.lines && mathLines.length > 0) {
          descriptors.push({
            kind: "math",
            from: startLine.from,
            to: doc.line(endLineNo).to,
            tex: mathLines.join("\n").trim(),
          });
          lineNo = endLineNo + 1;
          continue;
        }
      }
    }

    // 2. Markdown Table: header row + separator row + 0..N body rows
    if (
      trimmed.includes("|") &&
      lineNo + 1 <= doc.lines &&
      isTableSeparator(doc.line(lineNo + 1).text)
    ) {
      const startLine = line;
      const headers = splitTableRow(text);
      const alignments = parseAlignments(doc.line(lineNo + 1).text);
      const rows: string[][] = [];

      let endLineNo = lineNo + 1;
      let scan = lineNo + 2;
      while (scan <= doc.lines) {
        const rowLine = doc.line(scan);
        if (!rowLine.text.trim().includes("|") || rowLine.text.trim() === "") {
          break;
        }
        rows.push(splitTableRow(rowLine.text));
        endLineNo = scan;
        scan++;
      }

      const endLine = doc.line(endLineNo);
      descriptors.push({
        kind: "table",
        from: startLine.from,
        to: endLine.to,
        table: { headers, alignments, rows },
      });

      lineNo = endLineNo + 1;
      continue;
    }

    // 3. Horizontal rule (block-level so CodeMirror HeightMap stays accurate)
    if (trimmed.length >= 3 && /^(\s*[-*_]\s*){3,}$/.test(text)) {
      descriptors.push({ kind: "hr", from: line.from, to: line.to });
      lineNo++;
      continue;
    }

    // 4. Standalone Obsidian embed: image ![[image.webp]] OR note/section transclusion ![[Note#Section]]
    const wikiEmbedMatch = /^!\[\[([^\]|\n]+)(?:\|([^\]\n]+))?\]\]$/.exec(trimmed);
    if (wikiEmbedMatch) {
      if (isImageTarget(wikiEmbedMatch[1])) {
        const meta = parseImageEmbedMeta(wikiEmbedMatch[1], wikiEmbedMatch[2]);
        const resolved = resolveImageSrc(meta.target, assets, notePath);
        descriptors.push({
          kind: "image",
          from: line.from,
          to: line.to,
          alt: meta.alt,
          src: resolved,
          rawTarget: meta.target,
          width: meta.width,
        });
      } else {
        descriptors.push({
          kind: "transclusion",
          from: line.from,
          to: line.to,
          rawTarget: wikiEmbedMatch[1].trim(),
          pipeAlias: wikiEmbedMatch[2]?.trim(),
        });
      }
      lineNo++;
      continue;
    }

    // 5. Standalone Markdown image ![alt](src)
    const imgMatch = /^!\[([^\]]*)\]\(([^)\n]+)\)$/.exec(trimmed);
    if (imgMatch) {
      const rawSrc = imgMatch[2].trim();
      const resolved = resolveImageSrc(rawSrc, assets, notePath);
      descriptors.push({
        kind: "image",
        from: line.from,
        to: line.to,
        alt: imgMatch[1] || rawSrc,
        src: resolved,
        rawTarget: rawSrc,
      });
      lineNo++;
      continue;
    }

    lineNo++;
  }

  return { descriptors, structure: { fmEnd, fences } };
}

function computeBlockRevealMask(
  state: EditorState,
  descriptors: BlockDescriptor[]
): string {
  if (descriptors.length === 0) return "";
  let mask = "";
  for (let i = 0; i < descriptors.length; i++) {
    const d = descriptors[i];
    mask += shouldRevealRange(state, d.from, d.to) ? "1" : "0";
  }
  return mask;
}

function materializeBlockDecorations(
  state: EditorState,
  descriptors: BlockDescriptor[],
  revealMask: string
): DecorationSet {
  if (descriptors.length === 0) return Decoration.none;
  const existingKeys = state.field(existingNotesField);
  const notesVersion = state.field(existingNotesVersionField);
  const vaultNotes = state.field(vaultNotesField);
  const { assets, notePath } = state.field(vaultAssetsField);
  const ranges: Range<Decoration>[] = [];

  for (let i = 0; i < descriptors.length; i++) {
    if (revealMask[i] === "1") continue;
    const d = descriptors[i];
    switch (d.kind) {
      case "frontmatter":
        ranges.push(
          Decoration.replace({
            block: true,
            widget: new FrontmatterWidget(
              d.entries,
              existingKeys,
              getCachedVaultPropertyKeys(vaultNotes),
              notesVersion
            ),
          }).range(d.from, d.to)
        );
        break;
      case "mermaid":
        ranges.push(
          Decoration.replace({
            block: true,
            widget: new MermaidWidget(d.code),
          }).range(d.from, d.to)
        );
        break;
      case "math":
        ranges.push(
          Decoration.replace({
            block: true,
            widget: new MathBlockWidget(d.tex),
          }).range(d.from, d.to)
        );
        break;
      case "query":
        ranges.push(
          Decoration.replace({
            block: true,
            widget: new QueryWidget(d.source, vaultNotes, notesVersion),
          }).range(d.from, d.to)
        );
        break;
      case "code-header":
        ranges.push(
          Decoration.replace({
            block: true,
            widget: new CodeHeaderWidget(d.lang, d.fencePrefix),
          }).range(d.from, d.to)
        );
        break;
      case "code-footer":
        ranges.push(
          Decoration.replace({
            block: true,
            widget: new CodeFooterWidget(),
          }).range(d.from, d.to)
        );
        break;
      case "table":
        ranges.push(
          Decoration.replace({
            block: true,
            widget: new TableWidget(d.table, existingKeys, notesVersion),
          }).range(d.from, d.to)
        );
        break;
      case "image":
        ranges.push(
          Decoration.replace({
            block: true,
            widget: new ImageWidget(d.alt, d.src, d.rawTarget, d.width),
          }).range(d.from, d.to)
        );
        break;
      case "transclusion":
        ranges.push(
          Decoration.replace({
            block: true,
            widget: new TransclusionWidget(
              d.rawTarget,
              d.pipeAlias,
              existingKeys,
              assets,
              notePath,
              notesVersion
            ),
          }).range(d.from, d.to)
        );
        break;
      case "hr":
        ranges.push(
          Decoration.replace({
            block: true,
            widget: new HrWidget(),
          }).range(d.from, d.to)
        );
        break;
    }
  }

  return Decoration.set(ranges, true);
}

const BLOCK_TRIGGER_RE = /(?:`{3,}|~{3,})|\||\$\$|!\[|^(\s*[-*_]\s*){3,}$/;

function tryFastMapBlockState(
  value: BlockPreviewState,
  tr: {
    startState: EditorState;
    state: EditorState;
    changes: ChangeSet;
    selection: unknown;
  }
): BlockPreviewState | null {
  const prevDoc = tr.startState.doc;
  const nextDoc = tr.state.doc;
  if (prevDoc.lines !== nextDoc.lines) return null;

  let changeCount = 0;
  let editFromA = 0;
  let editToA = 0;
  let editLineNo = 0;
  let multiLine = false;

  tr.changes.iterChanges((fromA, toA, fromB, toB) => {
    changeCount++;
    if (changeCount > 1) return;
    editFromA = fromA;
    editToA = toA;
    const startLnA = prevDoc.lineAt(fromA).number;
    const endLnA = prevDoc.lineAt(toA).number;
    const startLnB = nextDoc.lineAt(fromB).number;
    const endLnB = nextDoc.lineAt(toB).number;
    if (startLnA !== endLnA || startLnB !== endLnB || startLnA !== startLnB) {
      multiLine = true;
      return;
    }
    editLineNo = startLnA;
  });

  if (changeCount !== 1 || multiLine || editLineNo < 1) return null;
  if (editLineNo === 1) return null;
  if (value.structure.fmEnd !== null && editLineNo <= value.structure.fmEnd) return null;

  const oldText = prevDoc.line(editLineNo).text;
  const newText = nextDoc.line(editLineNo).text;
  if (BLOCK_TRIGGER_RE.test(oldText) || BLOCK_TRIGGER_RE.test(newText)) return null;

  for (let i = 0; i < value.descriptors.length; i++) {
    const d = value.descriptors[i];
    if (d.from <= editToA && d.to >= editFromA) return null;
  }

  const mappedDescriptors = value.descriptors.map((d) => ({
    ...d,
    from: tr.changes.mapPos(d.from),
    to: tr.changes.mapPos(d.to),
  }));

  const nextMask = computeBlockRevealMask(tr.state, mappedDescriptors);
  if (nextMask === value.revealMask) {
    return {
      descriptors: mappedDescriptors,
      structure: value.structure,
      revealMask: nextMask,
      decorations: value.decorations.map(tr.changes),
    };
  }
  return {
    descriptors: mappedDescriptors,
    structure: value.structure,
    revealMask: nextMask,
    decorations: materializeBlockDecorations(tr.state, mappedDescriptors, nextMask),
  };
}

/**
 * StateField for multi-line & block-level decorations (Frontmatter, Fenced Code
 * headers/footers, Mermaid, Tables, Standalone Images, Horizontal Rules).
 * Caches parsed descriptors so cursor movement never re-scans the document,
 * fast-maps simple single-line edits in O(1), and freezes layout completely
 * while pointer selection is active.
 */
const blockLivePreviewField = StateField.define<BlockPreviewState>({
  create(state) {
    const { descriptors, structure } = parseDocumentBlocksAndStructure(state);
    const revealMask = computeBlockRevealMask(state, descriptors);
    return {
      descriptors,
      structure,
      revealMask,
      decorations: materializeBlockDecorations(state, descriptors, revealMask),
    };
  },
  update(value, tr) {
    let forceReparse = false;
    let needsRebuild = false;
    let pointerToggled = false;

    for (const e of tr.effects) {
      if (e.is(setEditorModeEffect) || e.is(setVaultAssetsEffect)) {
        forceReparse = true;
      } else if (e.is(setExistingNotesEffect) || e.is(setVaultNotesEffect)) {
        needsRebuild = true;
      } else if (e.is(setPointerSelectingEffect)) {
        pointerToggled = true;
      }
    }

    if (tr.docChanged && !forceReparse && !needsRebuild) {
      const fast = tryFastMapBlockState(value, tr);
      if (fast) return fast;
    }

    if (forceReparse || tr.docChanged) {
      const { descriptors, structure } = parseDocumentBlocksAndStructure(tr.state);
      const revealMask = computeBlockRevealMask(tr.state, descriptors);
      return {
        descriptors,
        structure,
        revealMask,
        decorations: materializeBlockDecorations(tr.state, descriptors, revealMask),
      };
    }

    if (needsRebuild) {
      const revealMask = computeBlockRevealMask(tr.state, value.descriptors);
      return {
        descriptors: value.descriptors,
        structure: value.structure,
        revealMask,
        decorations: materializeBlockDecorations(
          tr.state,
          value.descriptors,
          revealMask
        ),
      };
    }

    // Freeze block layout completely during mouse drag selection
    if (tr.state.field(pointerSelectingField)) {
      return value;
    }

    if (tr.selection || pointerToggled) {
      const nextMask = computeBlockRevealMask(tr.state, value.descriptors);
      if (nextMask === value.revealMask) return value;
      return {
        descriptors: value.descriptors,
        structure: value.structure,
        revealMask: nextMask,
        decorations: materializeBlockDecorations(
          tr.state,
          value.descriptors,
          nextMask
        ),
      };
    }

    return value;
  },
  provide: (f) => EditorView.decorations.from(f, (s) => s.decorations),
});

/**
 * O(log F) lookup using the cached fence spans in blockLivePreviewField.
 */
export function isLineInCachedCodeBlock(state: EditorState, lineNumber: number): boolean {
  const blockState = state.field(blockLivePreviewField, false);
  if (!blockState) {
    return findEnclosingCodeBlock(state.doc, lineNumber) !== null;
  }
  const fences = blockState.structure.fences;
  let lo = 0;
  let hi = fences.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    const f = fences[mid];
    if (lineNumber < f.startLine) {
      hi = mid - 1;
    } else if (lineNumber > f.endLine) {
      lo = mid + 1;
    } else {
      return true;
    }
  }
  return false;
}

const INLINE_SYNTAX_CHAR_RE = /[*_`~=\[!#>$\\\-+]/;

function getSelectionLineSignature(state: EditorState): {
  key: string;
  hasInlineSyntax: boolean;
} {
  const doc = state.doc;
  const parts: string[] = [];
  let hasInlineSyntax = false;
  for (const r of state.selection.ranges) {
    const startLn = doc.lineAt(r.from).number;
    const endLn = r.to === r.from ? startLn : doc.lineAt(r.to).number;
    parts.push(`${startLn}:${endLn}`);
    if (!hasInlineSyntax) {
      for (let ln = startLn; ln <= endLn; ln++) {
        if (INLINE_SYNTAX_CHAR_RE.test(doc.line(ln).text)) {
          hasInlineSyntax = true;
          break;
        }
      }
    }
  }
  return { key: parts.join(","), hasInlineSyntax };
}

/**
 * ViewPlugin for single-line, heading fold toggles & inline Live Preview decorations.
 */
const inlineLivePreviewPlugin = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    lastSelectionLineKey: string;

    constructor(view: EditorView) {
      this.decorations = this.buildDecorations(view);
      this.lastSelectionLineKey = getSelectionLineSignature(view.state).key;
    }

    update(update: ViewUpdate) {
      let hasStructuralEffect = false;
      let pointerToggled = false;
      for (const tr of update.transactions) {
        for (const e of tr.effects) {
          if (
            e.is(setEditorModeEffect) ||
            e.is(setExistingNotesEffect) ||
            e.is(setVaultAssetsEffect) ||
            e.is(foldEffect) ||
            e.is(unfoldEffect)
          ) {
            hasStructuralEffect = true;
          } else if (e.is(setPointerSelectingEffect)) {
            pointerToggled = true;
          }
        }
      }

      if (update.docChanged || update.viewportChanged || hasStructuralEffect) {
        this.decorations = this.buildDecorations(update.view);
        this.lastSelectionLineKey = getSelectionLineSignature(update.state).key;
        return;
      }

      // Freeze inline syntax reveal while dragging with the mouse so text never shifts
      if (update.state.field(pointerSelectingField)) {
        return;
      }

      if (update.selectionSet || pointerToggled) {
        // In raw mode, cursor movement never changes inline decorations
        if (update.state.field(editorModeField) !== "live") {
          return;
        }
        const sig = getSelectionLineSignature(update.state);
        if (
          !pointerToggled &&
          sig.key === this.lastSelectionLineKey &&
          !sig.hasInlineSyntax
        ) {
          return;
        }
        this.lastSelectionLineKey = sig.key;
        this.decorations = this.buildDecorations(update.view);
      }
    }

    buildDecorations(view: EditorView): DecorationSet {
      const state = view.state;
      const mode = state.field(editorModeField);
      const existingKeys = state.field(existingNotesField);
      const isLive = mode === "live";
      const decos: Range<Decoration>[] = [];
      const doc = state.doc;

      const { fmEnd, fences } = state.field(blockLivePreviewField).structure;

      // Determine visible line window for inline decoration optimization
      const visFromLine = Math.max(1, doc.lineAt(view.viewport.from).number - 8);
      const visToLine = Math.min(doc.lines, doc.lineAt(view.viewport.to).number + 8);

      // Advance fence cursor to the first fence that could overlap [visFromLine, visToLine]
      let fenceIdx = 0;
      while (fenceIdx < fences.length && fences[fenceIdx].endLine < visFromLine) {
        fenceIdx++;
      }

      // Determine active callout context above visFromLine (scan up to 20 quote lines back)
      let activeCalloutKind: string | null = null;
      if (visFromLine > 1) {
        const scanStart = Math.max(1, visFromLine - 20);
        for (let ln = visFromLine - 1; ln >= scanStart; ln--) {
          const prevText = doc.line(ln).text;
          const prevCallout =
            /^(\s*>\s*)\[!(NOTE|TIP|WARNING|IMPORTANT|INFO|CAUTION)\](?:\s+(.*))?$/i.exec(
              prevText
            );
          if (prevCallout) {
            activeCalloutKind = prevCallout[2].toLowerCase();
            break;
          }
          if (!/^\s*>/.test(prevText)) {
            break;
          }
        }
      }

      for (let lineNo = visFromLine; lineNo <= visToLine; lineNo++) {
        const line = doc.line(lineNo);
        const text = line.text;

        // Style raw YAML frontmatter lines cleanly when editing them
        if (fmEnd && lineNo <= fmEnd) {
          activeCalloutKind = null;
          decos.push(Decoration.line({ class: "cm-md-fm-raw-line" }).range(line.from));
          continue;
        }

        // Advance fence pointer if we passed the current fence
        while (fenceIdx < fences.length && fences[fenceIdx].endLine < lineNo) {
          fenceIdx++;
        }
        const curFence = fenceIdx < fences.length ? fences[fenceIdx] : null;
        if (curFence && lineNo >= curFence.startLine && lineNo <= curFence.endLine) {
          activeCalloutKind = null;
          if (lineNo === curFence.startLine) {
            decos.push(
              Decoration.line({ class: "cm-md-codefence cm-md-codefence-start" }).range(
                line.from
              )
            );
          } else if (lineNo === curFence.endLine) {
            decos.push(
              Decoration.line({ class: "cm-md-codefence cm-md-codefence-end" }).range(
                line.from
              )
            );
          } else {
            decos.push(
              Decoration.line({ class: "cm-md-codeblock" }).range(line.from)
            );
          }
          continue;
        }

        if (text.length === 0) {
          activeCalloutKind = null;
          continue;
        }

        // Headings (with expand/collapse chevron)
        const headingMatch = text.charCodeAt(0) === 35 ? /^(#{1,6})(\s+)(.*)$/.exec(text) : null;
        if (headingMatch) {
          activeCalloutKind = null;
          const level = headingMatch[1].length;
          const folded = isLineFolded(state, line.to);
          const canFold = folded || canHeadingFold(doc, lineNo, level);
          decos.push(
            Decoration.line({
              class: `cm-md-heading cm-md-h${level}${folded ? " cm-md-heading-folded" : ""}`,
            }).range(line.from)
          );
          if (canFold) {
            decos.push(
              Decoration.widget({
                widget: new HeadingFoldWidget(lineNo, folded),
                side: -1,
              }).range(line.from)
            );
          }
          const markerEnd = line.from + headingMatch[1].length + headingMatch[2].length;
          const headingMarkerTouched = shouldRevealRange(state, line.from, markerEnd);
          if (isLive && !headingMarkerTouched) {
            decos.push(Decoration.replace({}).range(line.from, markerEnd));
          } else {
            decos.push(
              Decoration.mark({ class: "cm-md-syntax" }).range(line.from, markerEnd)
            );
          }
        }

        // Callouts & Blockquotes (multi-line unified callout cards, no-jump prefix reveal)
        const calloutMatch =
          /^(\s*>\s*)(\[!(NOTE|TIP|WARNING|IMPORTANT|INFO|CAUTION)\])(\s*)(.*)$/i.exec(text);
        const quoteMatch = /^(\s*>\s?)/.exec(text);
        const nextLineIsQuote =
          lineNo < doc.lines && /^\s*>/.test(doc.line(lineNo + 1).text);
        const nextLineIsNewCallout =
          lineNo < doc.lines &&
          /^\s*>\s*\[!(NOTE|TIP|WARNING|IMPORTANT|INFO|CAUTION)\]/i.test(
            doc.line(lineNo + 1).text
          );
        const continuesCalloutNext = nextLineIsQuote && !nextLineIsNewCallout;

        if (calloutMatch) {
          const kind = calloutMatch[3].toLowerCase();
          activeCalloutKind = kind;
          const posCls = continuesCalloutNext
            ? "cm-md-callout-head"
            : "cm-md-callout-single";
          decos.push(
            Decoration.line({
              class: `cm-md-callout cm-md-callout-${kind} ${posCls}`,
            }).range(line.from)
          );
          const prefixEnd =
            line.from +
            calloutMatch[1].length +
            calloutMatch[2].length +
            calloutMatch[4].length;
          const prefixTouched = shouldRevealRange(state, line.from, prefixEnd);
          const hasTitle = calloutMatch[5].trim().length > 0;
          if (isLive && !prefixTouched) {
            decos.push(
              Decoration.replace({
                widget: new CalloutBadgeWidget(kind, hasTitle),
              }).range(line.from, prefixEnd)
            );
          } else {
            decos.push(
              Decoration.mark({ class: "cm-md-syntax" }).range(line.from, prefixEnd)
            );
          }
        } else if (quoteMatch && activeCalloutKind) {
          const posCls = continuesCalloutNext
            ? "cm-md-callout-mid"
            : "cm-md-callout-tail";
          decos.push(
            Decoration.line({
              class: `cm-md-callout-body cm-md-callout-${activeCalloutKind} ${posCls}`,
            }).range(line.from)
          );
          const prefixEnd = line.from + quoteMatch[1].length;
          const prefixTouched = shouldRevealRange(state, line.from, prefixEnd);
          if (isLive && !prefixTouched) {
            decos.push(Decoration.replace({}).range(line.from, prefixEnd));
          } else {
            decos.push(
              Decoration.mark({ class: "cm-md-syntax" }).range(line.from, prefixEnd)
            );
          }
        } else if (quoteMatch) {
          activeCalloutKind = null;
          decos.push(Decoration.line({ class: "cm-md-quote" }).range(line.from));
          const prefixEnd = line.from + quoteMatch[1].length;
          const prefixTouched = shouldRevealRange(state, line.from, prefixEnd);
          if (isLive && !prefixTouched) {
            decos.push(Decoration.replace({}).range(line.from, prefixEnd));
          } else {
            decos.push(
              Decoration.mark({ class: "cm-md-syntax" }).range(line.from, prefixEnd)
            );
          }
        } else {
          activeCalloutKind = null;
        }

        // Task checklist: - [ ] or - [x]
        const taskMatch = /^(\s*)([-*+]\s+)(\[[ xX]\])/.exec(text);
        if (taskMatch) {
          const indentLen = taskMatch[1].length;
          const bulletStart = line.from + indentLen;
          const boxStart = bulletStart + taskMatch[2].length;
          const boxEnd = boxStart + 3;
          const isChecked = taskMatch[3].toLowerCase() === "[x]";
          const boxTouched = shouldRevealRange(state, bulletStart, boxEnd);
          if (isLive && !boxTouched) {
            decos.push(
              Decoration.replace({
                widget: new CheckboxWidget(isChecked),
              }).range(bulletStart, boxEnd)
            );
          } else if (isLive) {
            decos.push(
              Decoration.mark({ class: "cm-md-syntax" }).range(bulletStart, boxEnd)
            );
          }
          if (isLive && isChecked && boxEnd < line.to) {
            decos.push(
              Decoration.mark({ class: "cm-md-done-task" }).range(boxEnd, line.to)
            );
          }
        } else {
          const bulletMatch = /^(\s*)([-*+])(\s+)/.exec(text);
          if (bulletMatch) {
            const markStart = line.from + bulletMatch[1].length;
            const markEnd = markStart + 1;
            const bulletTouched = shouldRevealRange(state, markStart, markEnd + 1);
            if (isLive && !bulletTouched) {
              decos.push(
                Decoration.replace({ widget: new BulletWidget() }).range(
                  markStart,
                  markEnd
                )
              );
            } else if (isLive) {
              decos.push(
                Decoration.mark({ class: "cm-md-syntax" }).range(markStart, markEnd)
              );
            }
          }
          const orderedMatch = /^(\s*)(\d+\.)(\s+)/.exec(text);
          if (orderedMatch) {
            const numStart = line.from + orderedMatch[1].length;
            const numEnd = numStart + orderedMatch[2].length;
            decos.push(
              Decoration.mark({ class: "cm-md-list-num" }).range(numStart, numEnd)
            );
          }
        }

        const replacedRanges: [number, number][] = [];
        const addSafeReplace = (from: number, to: number) => {
          if (from >= to) return;
          for (const [rs, re] of replacedRanges) {
            if (from < re && to > rs) return;
          }
          replacedRanges.push([from, to]);
          decos.push(Decoration.replace({}).range(from, to));
        };

        const addSyntaxMark = (from: number, to: number) => {
          if (from >= to) return;
          decos.push(Decoration.mark({ class: "cm-md-syntax" }).range(from, to));
        };

        // Inline code: `code`
        const inlineCodeRanges: [number, number][] = [];
        let m: RegExpExecArray | null;
        if (text.includes("`")) {
          const codeRe = /`([^`\n]+)`/g;
          while ((m = codeRe.exec(text)) !== null) {
            const start = line.from + m.index;
            const end = start + m[0].length;
            inlineCodeRanges.push([start, end]);
            const touched = shouldRevealRange(state, start, end);
            decos.push(Decoration.mark({ class: "cm-md-inline-code" }).range(start, end));
            if (isLive && !touched) {
              addSafeReplace(start, start + 1);
              addSafeReplace(end - 1, end);
            } else if (isLive) {
              addSyntaxMark(start, start + 1);
              addSyntaxMark(end - 1, end);
            }
          }
        }

        const inInlineCode = (pos: number) =>
          inlineCodeRanges.length > 0 &&
          inlineCodeRanges.some(([s, e]) => pos >= s && pos < e);

        // Wikilinks: [[Target]] or [[Target#Heading|Alias]] (skip image embeds ![[img.webp]])
        if (text.includes("[[")) {
          const wikiRe = /(!)?\[\[([^\]|\n]+)(?:\|([^\]\n]+))?\]\]/g;
          while ((m = wikiRe.exec(text)) !== null) {
            const isEmbed = Boolean(m[1]);
            const rawTarget = m[2].trim();
            if (isEmbed && isImageTarget(rawTarget)) continue;
            const start = line.from + m.index + (isEmbed ? 1 : 0);
            const end = line.from + m.index + m[0].length;
            if (inInlineCode(start)) continue;

            const alias = m[3];
            const notePart = rawTarget.split("#")[0].trim();
            const exists = existingKeys.has(normalizeKey(notePart));
            const touched = shouldRevealRange(state, start, end);
            const cls = exists ? "cm-md-wikilink" : "cm-md-wikilink cm-md-wikilink-ghost";

            decos.push(
              Decoration.mark({
                class: cls,
                attributes: { "data-wikilink": rawTarget },
              }).range(start, end)
            );

            if (isLive && !touched) {
              if (alias) {
                const pipeIdx = m[0].indexOf("|") - (isEmbed ? 1 : 0);
                addSafeReplace(start, start + pipeIdx + 1);
              } else {
                addSafeReplace(start, start + 2);
              }
              addSafeReplace(end - 2, end);
            } else if (isLive) {
              if (alias) {
                const pipeIdx = m[0].indexOf("|") - (isEmbed ? 1 : 0);
                addSyntaxMark(start, start + pipeIdx + 1);
              } else {
                addSyntaxMark(start, start + 2);
              }
              addSyntaxMark(end - 2, end);
            }
          }
        }

        // Footnote definition: [^id]: ...
        if (text.startsWith("[^")) {
          const fnDefMatch = /^\[\^([A-Za-z0-9_-]+)\]:/.exec(text);
          if (fnDefMatch) {
            decos.push(
              Decoration.mark({ class: "cm-md-footnote-def" }).range(
                line.from,
                line.from + fnDefMatch[0].length
              )
            );
          }
        }

        // Inline footnote references: [^id] (excluding definition prefix)
        if (text.includes("[^")) {
          const fnRefRe = /\[\^([A-Za-z0-9_-]+)\](?!:)/g;
          while ((m = fnRefRe.exec(text)) !== null) {
            const start = line.from + m.index;
            const end = start + m[0].length;
            if (inInlineCode(start)) continue;
            decos.push(Decoration.mark({ class: "cm-md-footnote-ref" }).range(start, end));
          }
        }

        // Trailing block ID anchor: ^block-id
        if (text.includes("^")) {
          const blockIdMatch = /(?:^|\s)(\^[A-Za-z0-9_-]+)\s*$/.exec(text);
          if (blockIdMatch) {
            const idStart = line.from + text.lastIndexOf(blockIdMatch[1]);
            const idEnd = idStart + blockIdMatch[1].length;
            if (!inInlineCode(idStart)) {
              decos.push(Decoration.mark({ class: "cm-md-block-id" }).range(idStart, idEnd));
            }
          }
        }

        // Standard Markdown links: [label](https://... | http://... | mailto:...)
        const linkRanges: [number, number][] = [];
        if (text.includes("](")) {
          const linkRe = /(?<!!)\[([^\]\n]+)\]\(((?:https?:\/\/|mailto:)[^\s)]+)\)/gi;
          while ((m = linkRe.exec(text)) !== null) {
            const start = line.from + m.index;
            const end = start + m[0].length;
            if (inInlineCode(start)) continue;
            linkRanges.push([start, end]);
            const touched = shouldRevealRange(state, start, end);
            const labelEnd = start + 1 + m[1].length;
            decos.push(
              Decoration.mark({
                class: "cm-md-link",
                attributes: { "data-external-url": m[2], title: m[2] },
              }).range(start, end)
            );
            if (isLive && !touched) {
              addSafeReplace(start, start + 1);
              addSafeReplace(labelEnd, end);
            } else if (isLive) {
              addSyntaxMark(start, start + 1);
              addSyntaxMark(labelEnd, end);
            }
          }
        }

        const inLink = (pos: number) =>
          linkRanges.length > 0 && linkRanges.some(([s, e]) => pos >= s && pos < e);

        // Autolinks: <https://...>, <http://...>, <mailto:...>
        if (text.includes("<") && (text.includes("://") || text.includes("mailto:"))) {
          const autoLinkRe = /<((?:https?:\/\/|mailto:)[^\s<>]+)>/gi;
          while ((m = autoLinkRe.exec(text)) !== null) {
            const start = line.from + m.index;
            const end = start + m[0].length;
            if (inInlineCode(start) || inLink(start)) continue;
            const url = m[1];
            linkRanges.push([start, end]);
            const touched = shouldRevealRange(state, start, end);
            decos.push(
              Decoration.mark({
                class: "cm-md-link",
                attributes: { "data-external-url": url, title: url },
              }).range(start, end)
            );
            if (isLive && !touched) {
              addSafeReplace(start, start + 1);
              addSafeReplace(end - 1, end);
            } else if (isLive) {
              addSyntaxMark(start, start + 1);
              addSyntaxMark(end - 1, end);
            }
          }
        }

        // Bare URLs: https://... or http://...
        if (text.includes("http://") || text.includes("https://")) {
          const bareUrlRe = /https?:\/\/[^\s<>"'`]+/gi;
          while ((m = bareUrlRe.exec(text)) !== null) {
            const url = trimBareUrl(m[0]);
            if (!url || url === "http://" || url === "https://") continue;
            const start = line.from + m.index;
            const end = start + url.length;
            if (inInlineCode(start) || inLink(start)) continue;
            linkRanges.push([start, end]);
            decos.push(
              Decoration.mark({
                class: "cm-md-link",
                attributes: { "data-external-url": url, title: url },
              }).range(start, end)
            );
          }
        }

        // Inline LaTeX Math: $expr$
        const inlineMathRanges: [number, number][] = [];
        if (text.includes("$")) {
          const mathRe = new RegExp(INLINE_MATH_RE.source, "g");
          while ((m = mathRe.exec(text)) !== null) {
            const start = line.from + m.index;
            const end = start + m[0].length;
            if (inInlineCode(start) || inLink(start)) continue;
            inlineMathRanges.push([start, end]);
            const touched = shouldRevealRange(state, start, end);
            if (isLive && !touched) {
              decos.push(
                Decoration.replace({
                  widget: new MathInlineWidget(m[1]),
                }).range(start, end)
              );
            } else {
              decos.push(Decoration.mark({ class: "cm-md-math-raw" }).range(start, end));
            }
          }
        }
        const inInlineMath = (pos: number) =>
          inlineMathRanges.length > 0 &&
          inlineMathRanges.some(([s, e]) => pos >= s && pos < e);

        // Highlight: ==text==
        if (text.includes("==")) {
          const hlRe = /==([^=\n]+)==/g;
          while ((m = hlRe.exec(text)) !== null) {
            const start = line.from + m.index;
            const end = start + m[0].length;
            if (inInlineCode(start) || inInlineMath(start) || inLink(start)) continue;
            const touched = shouldRevealRange(state, start, end);
            decos.push(Decoration.mark({ class: "cm-md-highlight" }).range(start, end));
            if (isLive && !touched) {
              addSafeReplace(start, start + 2);
              addSafeReplace(end - 2, end);
            } else if (isLive) {
              addSyntaxMark(start, start + 2);
              addSyntaxMark(end - 2, end);
            }
          }
        }

        // Bold + Italic / Bold / Italic (guard on * or _)
        const hasStarOrUnderscore = text.includes("*") || text.includes("_");
        if (hasStarOrUnderscore) {
          const boldItalicRanges: [number, number][] = [];
          if (text.includes("***") || text.includes("___")) {
            const boldItalicRe =
              /\*\*\*([^*\n]+)\*\*\*|(?<![A-Za-z0-9_])___([^_\n]+)___(?![A-Za-z0-9_])/g;
            while ((m = boldItalicRe.exec(text)) !== null) {
              const start = line.from + m.index;
              const end = start + m[0].length;
              if (inInlineCode(start) || inInlineMath(start) || inLink(start)) continue;
              boldItalicRanges.push([start, end]);
              const touched = shouldRevealRange(state, start, end);
              decos.push(Decoration.mark({ class: "cm-md-bold cm-md-italic" }).range(start, end));
              if (isLive && !touched) {
                addSafeReplace(start, start + 3);
                addSafeReplace(end - 3, end);
              } else if (isLive) {
                addSyntaxMark(start, start + 3);
                addSyntaxMark(end - 3, end);
              }
            }
          }

          const inBoldItalic = (pos: number) =>
            boldItalicRanges.length > 0 &&
            boldItalicRanges.some(([s, e]) => pos >= s && pos < e);

          // Bold: **text** or __text__
          if (text.includes("**") || text.includes("__")) {
            const boldRe =
              /(?<!\*)\*\*([^*\n]+)\*\*(?!\*)|(?<![A-Za-z0-9_])__([^_\n]+)__(?![A-Za-z0-9_])/g;
            while ((m = boldRe.exec(text)) !== null) {
              const start = line.from + m.index;
              const end = start + m[0].length;
              if (
                inInlineCode(start) ||
                inInlineMath(start) ||
                inLink(start) ||
                inBoldItalic(start)
              ) {
                continue;
              }
              const touched = shouldRevealRange(state, start, end);
              decos.push(Decoration.mark({ class: "cm-md-bold" }).range(start, end));
              if (isLive && !touched) {
                addSafeReplace(start, start + 2);
                addSafeReplace(end - 2, end);
              } else if (isLive) {
                addSyntaxMark(start, start + 2);
                addSyntaxMark(end - 2, end);
              }
            }
          }

          // Italic: *text* or _text_ (avoid matching spaced math or snake_case)
          const italicRe =
            /(?<!\*)\*(?!\s)([^*\n]+?)(?<!\s)\*(?!\*)|(?<![A-Za-z0-9_])_(?!\s|_)([^_\n]+?)(?<!\s|_)_(?![A-Za-z0-9_])/g;
          while ((m = italicRe.exec(text)) !== null) {
            const start = line.from + m.index;
            const end = start + m[0].length;
            if (
              inInlineCode(start) ||
              inInlineMath(start) ||
              inLink(start) ||
              inBoldItalic(start)
            ) {
              continue;
            }
            const touched = shouldRevealRange(state, start, end);
            decos.push(Decoration.mark({ class: "cm-md-italic" }).range(start, end));
            if (isLive && !touched) {
              addSafeReplace(start, start + 1);
              addSafeReplace(end - 1, end);
            } else if (isLive) {
              addSyntaxMark(start, start + 1);
              addSyntaxMark(end - 1, end);
            }
          }
        }

        // Strikethrough: ~~text~~
        if (text.includes("~~")) {
          const strikeRe = /~~([^~\n]+)~~/g;
          while ((m = strikeRe.exec(text)) !== null) {
            const start = line.from + m.index;
            const end = start + m[0].length;
            if (inInlineCode(start) || inInlineMath(start) || inLink(start)) continue;
            const touched = shouldRevealRange(state, start, end);
            decos.push(Decoration.mark({ class: "cm-md-strike" }).range(start, end));
            if (isLive && !touched) {
              addSafeReplace(start, start + 2);
              addSafeReplace(end - 2, end);
            } else if (isLive) {
              addSyntaxMark(start, start + 2);
              addSyntaxMark(end - 2, end);
            }
          }
        }

        // Tags: #tag
        if (!headingMatch && text.includes("#")) {
          const tagRe = /(?:^|[\s(])(#[A-Za-zÀ-ÿ0-9][A-Za-zÀ-ÿ0-9_\-/]*)/g;
          while ((m = tagRe.exec(text)) !== null) {
            const fullIdx = m.index + m[0].indexOf("#");
            const start = line.from + fullIdx;
            const end = start + m[1].length;
            if (inInlineCode(start) || inLink(start)) continue;
            decos.push(
              Decoration.mark({
                class: "cm-md-tag",
                attributes: { "data-tag": m[1].slice(1).toLowerCase() },
              }).range(start, end)
            );
          }
        }
      }

      return Decoration.set(decos, true);
    }
  },
  {
    decorations: (v) => v.decorations,
  }
);

const headingFoldService = foldService.of((state, lineStart) => {
  const line = state.doc.lineAt(lineStart);
  return computeHeadingFoldRange(state.doc, line.number);
});

export function createLivePreviewExtensions(
  initialMode: EditorMode,
  initialNotes: Set<string>,
  initialAssets: Record<string, string> = {},
  initialNotePath = "",
  initialNoteMetas: NoteMeta[] = [],
  transclusionLoader: TransclusionLoader | null = null
) {
  return [
    editorModeField.init(() => initialMode),
    existingNotesField.init(() => initialNotes),
    vaultNotesField.init(() => initialNoteMetas),
    existingNotesVersionField,
    pointerSelectingField,
    vaultAssetsField.init(() => ({ assets: initialAssets, notePath: initialNotePath })),
    transclusionLoaderFacet.of(transclusionLoader),
    syntaxHighlighting(monoHighlightStyle),
    headingFoldService,
    codeFolding({
      placeholderDOM(_view, onclick) {
        const pill = document.createElement("button");
        pill.type = "button";
        pill.className = "cm-md-fold-placeholder";
        pill.textContent = "···";
        pill.title = tr("editor.clickExpandSection");
        pill.onmousedown = (e) => {
          e.preventDefault();
          e.stopPropagation();
          onclick(e);
        };
        return pill;
      },
    }),
    blockLivePreviewField,
    inlineLivePreviewPlugin,
  ];
}

export function extractWikilinkAtPos(view: EditorView, pos: number): string | null {
  const line = view.state.doc.lineAt(pos);
  const offset = pos - line.from;
  const wikiRe = /\[\[([^\]|\n]+)(?:\|([^\]\n]+))?\]\]/g;
  let m: RegExpExecArray | null;
  while ((m = wikiRe.exec(line.text)) !== null) {
    if (offset >= m.index && offset <= m.index + m[0].length) {
      return m[1].trim();
    }
  }
  return null;
}

export function findEnclosingCodeBlock(
  doc: Text,
  lineNumber: number
): { openLine: number; closeLine: number } | null {
  if (lineNumber < 1 || lineNumber > doc.lines) return null;
  const fmEnd = findFrontmatterEndLine(doc) ?? 0;
  let activeFence: { char: string; len: number; openLine: number } | null = null;

  for (let ln = fmEnd + 1; ln <= doc.lines; ln++) {
    const text = doc.line(ln).text;
    if (activeFence) {
      if (isFenceClose(text, activeFence.char, activeFence.len)) {
        const block = { openLine: activeFence.openLine, closeLine: ln };
        activeFence = null;
        if (lineNumber >= block.openLine && lineNumber <= block.closeLine) {
          return block;
        }
        if (ln >= lineNumber) return null;
      }
    } else {
      const open = detectFenceOpen(text);
      if (open) {
        activeFence = { char: open.char, len: open.len, openLine: ln };
      } else if (ln >= lineNumber) {
        return null;
      }
    }
  }
  return null;
}

export function isTrailingBlockLine(doc: Text): boolean {
  if (doc.lines === 0) return false;
  const lastLine = doc.line(doc.lines);
  const trimmed = lastLine.text.trim();
  if (!trimmed) return false;

  const fmEnd = findFrontmatterEndLine(doc);
  if (fmEnd && fmEnd === doc.lines) return true;

  if (findEnclosingCodeBlock(doc, doc.lines) !== null) return true;

  if (trimmed.length >= 3 && /^(\s*[-*_]\s*){3,}$/.test(lastLine.text)) return true;
  if (/^!\[\[([^\]|\n]+)(?:\|([^\]\n]+))?\]\]$/.test(trimmed)) return true;
  if (/^!\[([^\]]*)\]\(([^)\n]+)\)$/.test(trimmed)) return true;
  if (trimmed.startsWith("|") && trimmed.endsWith("|") && trimmed.length >= 3) return true;

  return false;
}

function jumpAfterLineOrCreate(view: EditorView, lineNumber: number): boolean {
  const doc = view.state.doc;
  if (lineNumber < doc.lines) {
    const nextLine = doc.line(lineNumber + 1);
    view.dispatch({
      selection: { anchor: nextLine.from },
      effects: setPointerSelectingEffect.of(false),
      scrollIntoView: true,
    });
    return true;
  }
  const end = doc.length;
  view.dispatch({
    changes: { from: end, to: end, insert: "\n" },
    selection: { anchor: end + 1 },
    effects: setPointerSelectingEffect.of(false),
    scrollIntoView: true,
  });
  return true;
}

function findCachedEnclosingCodeBlock(
  state: EditorState,
  lineNumber: number
): { openLine: number; closeLine: number } | null {
  const blockState = state.field(blockLivePreviewField, false);
  if (!blockState) {
    return findEnclosingCodeBlock(state.doc, lineNumber);
  }
  const fences = blockState.structure.fences;
  let lo = 0;
  let hi = fences.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const f = fences[mid];
    if (lineNumber < f.startLine) {
      hi = mid - 1;
    } else if (lineNumber > f.endLine) {
      lo = mid + 1;
    } else {
      // Unclosed fence has endLine === doc.lines + 1
      if (f.endLine > state.doc.lines) return null;
      return { openLine: f.startLine, closeLine: f.endLine };
    }
  }
  return null;
}

/**
 * Handles ArrowDown in Live mode so the cursor exits code blocks (and trailing
 * block widgets at EOF) cleanly instead of getting trapped inside them.
 */
export function exitBlockDown(view: EditorView): boolean {
  const state = view.state;
  if (state.field(editorModeField, false) !== "live") return false;
  if (state.selection.ranges.length !== 1) return false;
  const sel = state.selection.main;
  if (!sel.empty) return false;

  const doc = state.doc;
  const curLine = doc.lineAt(sel.head);

  const codeBlock = findCachedEnclosingCodeBlock(state, curLine.number);
  if (
    codeBlock &&
    (curLine.number === codeBlock.closeLine || curLine.number === codeBlock.closeLine - 1)
  ) {
    return jumpAfterLineOrCreate(view, codeBlock.closeLine);
  }

  if (curLine.number === doc.lines && isTrailingBlockLine(doc)) {
    return jumpAfterLineOrCreate(view, doc.lines);
  }

  return false;
}

/**
 * Handles Mod-Enter to immediately jump out of a fenced code block to the line below.
 */
export function exitCodeBlockModEnter(view: EditorView): boolean {
  const state = view.state;
  const sel = state.selection.main;
  const curLine = state.doc.lineAt(sel.head);
  const codeBlock = findCachedEnclosingCodeBlock(state, curLine.number);
  if (!codeBlock) return false;
  return jumpAfterLineOrCreate(view, codeBlock.closeLine);
}

function getSlashCommands() {
  return [
    { label: "/h1", detail: tr("editor.slash.h1"), apply: "# " },
    { label: "/h2", detail: tr("editor.slash.h2"), apply: "## " },
    { label: "/h3", detail: tr("editor.slash.h3"), apply: "### " },
    { label: "/todo", detail: tr("editor.slash.todo"), apply: "- [ ] " },
    { label: "/quote", detail: tr("editor.slash.quote"), apply: "> " },
    { label: "/callout", detail: tr("editor.slash.callout"), apply: "> [!NOTE] " },
    { label: "/code", detail: tr("editor.slash.code"), apply: "```\n\n```\n" },
    {
      label: "/mermaid",
      detail: tr("editor.slash.mermaid"),
      apply: `\`\`\`mermaid\nflowchart LR\n  A[${tr("editor.slash.mermaidStart")}] --> B[${tr("editor.slash.mermaidProcess")}]\n  B --> C[${tr("editor.slash.mermaidEnd")}]\n\`\`\`\n`,
    },
    {
      label: "/table",
      detail: tr("editor.slash.table"),
      apply: `| ${tr("editor.table.col", { n: 1 })} | ${tr("editor.table.col", { n: 2 })} |\n| --- | --- |\n| ${tr("editor.table.valueShort")} | ${tr("editor.table.valueShort")} |\n`,
    },
    { label: "/hr", detail: tr("editor.slash.hr"), apply: "---\n" },
    { label: "/link", detail: tr("editor.slash.link"), apply: "[[]]" },
    { label: "/embed", detail: tr("editor.slash.embed"), apply: "![[]]" },
    {
      label: "/query",
      detail: tr("editor.slash.query"),
      apply: "```query\nstatus: active\nsort: due asc\ncolumns: status, priority, due, tags\n```\n",
    },
  ];
}

export function createVaultAutocomplete(
  getNotes: () => NoteMeta[],
  getTags: () => string[]
) {
  return (context: CompletionContext): CompletionResult | null => {
    const wikiMatch = context.matchBefore(/\[\[[^\]\n]*/);
    if (wikiMatch) {
      const rawInside = wikiMatch.text.slice(2);
      const hashIdx = rawInside.indexOf("#");
      const notes = getNotes();

      // Heading / block-id completion: [[Note#Heading]], [[#Heading]], [[#^block-id]]
      if (hashIdx !== -1) {
        const notePart = rawInside.slice(0, hashIdx).trim();
        const subQuery = rawInside.slice(hashIdx + 1).toLowerCase();
        const headingCandidates: { label: string; detail: string; insertSub: string }[] = [];

        if (!notePart) {
          // Same-note headings or block anchors from live doc
          const doc = context.state.doc;
          if (subQuery.startsWith("^")) {
            const blockQ = subQuery.slice(1);
            for (let ln = 1; ln <= doc.lines; ln++) {
              const m = /\s\^([A-Za-z0-9_-]{2,})\s*$/.exec(doc.line(ln).text);
              if (m && (!blockQ || m[1].toLowerCase().includes(blockQ))) {
                headingCandidates.push({
                  label: `^${m[1]}`,
                  detail: `L${ln}`,
                  insertSub: `^${m[1]}`,
                });
              }
            }
          } else {
            for (let ln = 1; ln <= doc.lines; ln++) {
              const m = /^(#{1,6})\s+(.+?)\s*$/.exec(doc.line(ln).text);
              if (m && (!subQuery || m[2].toLowerCase().includes(subQuery))) {
                headingCandidates.push({
                  label: m[2],
                  detail: `H${m[1].length}`,
                  insertSub: m[2],
                });
              }
            }
          }
        } else {
          const key = notePart.replace(/\.md$/i, "").toLowerCase();
          const targetNote =
            notes.find(
              (n) =>
                n.name.toLowerCase() === key ||
                n.path.replace(/\.md$/i, "").toLowerCase() === key
            ) ||
            notes.find((n) =>
              [...(n.frontmatter?.aliases || []), ...(n.frontmatter?.alias || [])].some(
                (a) => a.trim().toLowerCase() === key
              )
            );
          if (targetNote?.headings) {
            for (const h of targetNote.headings) {
              if (!subQuery || h.toLowerCase().includes(subQuery)) {
                headingCandidates.push({
                  label: h,
                  detail: targetNote.name,
                  insertSub: h,
                });
              }
            }
          }
        }

        if (headingCandidates.length > 0) {
          return {
            from: wikiMatch.from,
            filter: false,
            options: headingCandidates.slice(0, 15).map((cand) => ({
              label: notePart ? `${notePart}#${cand.label}` : `#${cand.label}`,
              detail: cand.detail,
              apply: (view: EditorView, _c: unknown, from: number, to: number) => {
                const after = view.state.doc.sliceString(to, to + 2);
                const prefix = notePart ? `${notePart}#${cand.insertSub}` : `#${cand.insertSub}`;
                const insert = after === "]]" ? `[[${prefix}` : `[[${prefix}]]`;
                view.dispatch({
                  changes: { from, to, insert },
                  selection: { anchor: from + insert.length + (after === "]]" ? 2 : 0) },
                });
              },
            })),
          };
        }
      }

      const query = rawInside.toLowerCase();
      const options: {
        label: string;
        detail: string;
        apply: (view: EditorView, _c: unknown, from: number, to: number) => void;
      }[] = [];

      for (const n of notes) {
        if (options.length >= 15) break;
        const nameMatches = !query || n.name.toLowerCase().includes(query);
        if (nameMatches) {
          options.push({
            label: n.name,
            detail: n.folder || tr("editor.vault"),
            apply: (view: EditorView, _c: unknown, from: number, to: number) => {
              const after = view.state.doc.sliceString(to, to + 2);
              const insert = after === "]]" ? `[[${n.name}` : `[[${n.name}]]`;
              view.dispatch({
                changes: { from, to, insert },
                selection: { anchor: from + insert.length + (after === "]]" ? 2 : 0) },
              });
            },
          });
          continue;
        }
        const aliases = [
          ...(n.frontmatter?.aliases || []),
          ...(n.frontmatter?.alias || []),
        ];
        const matchedAlias = aliases.find((a) => a.toLowerCase().includes(query));
        if (matchedAlias) {
          options.push({
            label: matchedAlias,
            detail: `→ ${n.name}`,
            apply: (view: EditorView, _c: unknown, from: number, to: number) => {
              const after = view.state.doc.sliceString(to, to + 2);
              const target = `${n.name}|${matchedAlias}`;
              const insert = after === "]]" ? `[[${target}` : `[[${target}]]`;
              view.dispatch({
                changes: { from, to, insert },
                selection: { anchor: from + insert.length + (after === "]]" ? 2 : 0) },
              });
            },
          });
        }
      }

      if (query && !notes.some((n) => n.name.toLowerCase() === query)) {
        const rawLabel = rawInside.trim();
        if (rawLabel) {
          options.push({
            label: rawLabel,
            detail: tr("editor.createNote"),
            apply: (view: EditorView, _c: unknown, from: number, to: number) => {
              const insert = `[[${rawLabel}]]`;
              view.dispatch({
                changes: { from, to, insert },
                selection: { anchor: from + insert.length },
              });
            },
          });
        }
      }

      return { from: wikiMatch.from, options, filter: false };
    }

    const tagMatch = context.matchBefore(/(?:^|\s)#[A-Za-zÀ-ÿ0-9_\-/]*/);
    if (tagMatch) {
      const hashOffset = tagMatch.text.indexOf("#");
      const from = tagMatch.from + hashOffset;
      const query = tagMatch.text.slice(hashOffset + 1).toLowerCase();
      const tags = getTags()
        .filter((t) => !query || t.toLowerCase().includes(query))
        .slice(0, 12);
      if (tags.length > 0) {
        return {
          from,
          options: tags.map((t) => ({
            label: `#${t}`,
            detail: tr("editor.tag"),
            apply: `#${t} `,
          })),
          filter: false,
        };
      }
    }

    const slashMatch = context.matchBefore(/^\/[a-z0-9]*/);
    if (slashMatch) {
      return {
        from: slashMatch.from,
        options: getSlashCommands().map((cmd) => ({
          label: cmd.label,
          detail: cmd.detail,
          apply: cmd.apply,
        })),
      };
    }

    return null;
  };
}
