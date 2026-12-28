import { forwardRef, memo, useEffect, useImperativeHandle, useRef, useState } from "react";
import { Annotation, Compartment, EditorSelection, EditorState, Transaction } from "@codemirror/state";
import { EditorView, drawSelection, highlightActiveLine, keymap, placeholder } from "@codemirror/view";
import {
  copyLineDown,
  copyLineUp,
  defaultKeymap,
  deleteLine,
  history,
  historyKeymap,
  indentWithTab,
  moveLineDown,
  moveLineUp,
} from "@codemirror/commands";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { CURATED_CODE_LANGUAGES } from "./codeLanguages";
import { autocompletion } from "@codemirror/autocomplete";
import { searchKeymap, selectNextOccurrence, selectSelectionMatches } from "@codemirror/search";
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  ArrowDownAZ,
  ArrowUpZA,
  Bold,
  BookmarkPlus,
  Code,
  Columns2,
  FileOutput,
  Highlighter,
  Italic,
  Link2,
  Rows2,
  Strikethrough,
  Table2,
  Trash2,
} from "lucide-react";
import {
  deleteTableColumn,
  deleteTableRow,
  formatTableAtCursor,
  insertTableColumn,
  insertTableRow,
  navigateTableCell,
  parseMarkdownTableAtPos,
  setTableColumnAlignment,
  sortTableByColumn,
} from "./tableEditor";
import {
  computeAllHeadingFoldRanges,
  createLivePreviewExtensions,
  createVaultAutocomplete,
  exitBlockDown,
  exitCodeBlockModEnter,
  extractWikilinkAtPos,
  foldAllHeadings,
  getMermaidSvgForElement,
  hasQueryOrFrontmatterBlock,
  isLineInCachedCodeBlock,
  isTrailingBlockLine,
  mapFoldedLinesAcrossChanges,
  reconcileFoldedLines,
  setEditorModeEffect,
  setExistingNotesEffect,
  setPointerSelectingEffect,
  setVaultAssetsEffect,
  setVaultNotesEffect,
  toggleFoldAtLine,
  unfoldAllHeadings,
  unfoldPosition,
} from "./livePreview";
import { buildNoteKeySet } from "../markdown/html";
import { createFocusModeExtensions, setFocusModeEffect } from "./focusMode";
import {
  formatSmartUrlSelection,
  isPositionInsideCodeOrFrontmatter,
  resolveSmartPaste,
} from "./smartPaste";
import {
  loadKeymapModeExtension,
  type EditorKeymapMode,
  type VimModeLabel,
} from "./keybindingModes";
import { foldEffect, unfoldEffect } from "@codemirror/language";
import {
  CustomShortcutAction,
  EditorShortcutId,
  formatShortcut,
  toCodeMirrorKey,
} from "../lib/settings";
import type { EditorMode, NoteMeta } from "../types";
import type { TransclusionLoader } from "../lib/transclusion";
import { openExternalUrl } from "../lib/vaultApi";
import { t, useLanguage } from "../i18n";

const externalSyncAnnotation = Annotation.define<boolean>();

function extractExternalUrlFromTarget(targetEl: HTMLElement | null): string | null {
  const dataEl = targetEl?.closest?.("[data-external-url]") as HTMLElement | null;
  if (dataEl) {
    const url = dataEl.getAttribute("data-external-url");
    if (url && /^(https?:\/\/|mailto:)/i.test(url)) return url;
  }
  const anchorEl = targetEl?.closest?.("a[href]") as HTMLAnchorElement | null;
  if (anchorEl) {
    const href = anchorEl.getAttribute("href");
    if (href && /^(https?:\/\/|mailto:)/i.test(href)) return href;
  }
  return null;
}

export interface MarkdownEditorHandle {
  focus: () => void;
  goToLine: (line: number) => void;
  getScrollRatio: () => number;
  setScrollRatio: (ratio: number) => void;
  insertText: (text: string) => void;
  getSelectedText: () => string;
  replaceSelection: (text: string) => void;
  getCursorLine: () => { line: number; text: string } | null;
  getContent: () => string | null;
  flushContent: () => string | null;
  discardPendingChanges: () => void;
  foldAll: () => void;
  unfoldAll: () => void;
  toggleFold: () => void;
  runFormatAction: (actionId: EditorShortcutId) => void;
  runCustomShortcut: (action: CustomShortcutAction) => void;
}

interface MarkdownEditorProps {
  notePath: string;
  content: string;
  mode: EditorMode;
  notes: NoteMeta[];
  tags: string[];
  assets: Record<string, string>;
  foldedLines: number[];
  focusMode?: boolean;
  smartPaste?: boolean;
  editorKeymap?: EditorKeymapMode;
  onVimModeChange?: (mode: VimModeLabel | null) => void;
  editorShortcuts: Record<EditorShortcutId, string>;
  customShortcuts: CustomShortcutAction[];
  autoFocus?: boolean;
  onChange: (next: string, sourceNotePath?: string) => void;
  onFoldedLinesChange: (lines: number[]) => void;
  onFollowLink: (target: string) => void;
  onClickTag: (tag: string) => void;
  onOpenImage?: (src: string, alt: string) => void;
  onOpenMermaid?: (svg: string, title: string) => void;
  onHoverWikilink?: (target: string, rect: DOMRect, metaKey: boolean) => void;
  onLeaveWikilink?: () => void;
  onPasteImageFile?: (file: File) => Promise<string | null>;
  onLoadTransclusion?: TransclusionLoader;
  onScrollRatioChange?: (ratio: number) => void;
  onExtractSelection?: (selectedText: string) => void;
  onSaveSnippet?: (selectedText: string) => void;
}

interface SelectionToolbarState {
  visible: boolean;
  x: number;
  y: number;
}

const TOOLBAR_ACTIONS = [
  { id: "bold", shortcutId: "formatBold" as EditorShortcutId, get title() { return t("editor.tb.bold"); }, before: "**", after: "**", key: "b" },
  { id: "italic", shortcutId: "formatItalic" as EditorShortcutId, get title() { return t("editor.tb.italic"); }, before: "*", after: "*", key: "i" },
  { id: "strike", shortcutId: "formatStrike" as EditorShortcutId, get title() { return t("editor.tb.strike"); }, before: "~~", after: "~~", key: "s" },
  { id: "highlight", shortcutId: "formatHighlight" as EditorShortcutId, get title() { return t("editor.tb.highlight"); }, before: "==", after: "==", key: "h" },
  { id: "code", shortcutId: "formatInlineCode" as EditorShortcutId, get title() { return t("editor.tb.code"); }, before: "`", after: "`", key: "c" },
  { id: "link", shortcutId: "insertWikilink" as EditorShortcutId, get title() { return t("editor.tb.link"); }, before: "[[", after: "]]", key: "l" },
] as const;

function addCursorVertically(view: EditorView, direction: -1 | 1): boolean {
  const ranges = view.state.selection.ranges;
  const nextRanges = [...ranges];
  const doc = view.state.doc;
  let added = false;

  for (const range of ranges) {
    const curLine = doc.lineAt(range.head);
    const targetLineNo = curLine.number + direction;
    if (targetLineNo < 1 || targetLineNo > doc.lines) continue;
    const col = range.head - curLine.from;
    const targetLine = doc.line(targetLineNo);
    const newPos = Math.min(targetLine.from + col, targetLine.to);
    if (!nextRanges.some((r) => r.head === newPos && r.anchor === newPos)) {
      nextRanges.push(EditorSelection.cursor(newPos));
      added = true;
    }
  }

  if (!added) return false;
  view.dispatch({
    selection: EditorSelection.create(nextRanges, nextRanges.length - 1),
    scrollIntoView: true,
  });
  return true;
}

function setsEqual(a: Set<string>, b: Set<string>): boolean {
  if (a.size !== b.size) return false;
  for (const v of a) {
    if (!b.has(v)) return false;
  }
  return true;
}

function recordsShallowEqual(
  a: Record<string, string>,
  b: Record<string, string>
): boolean {
  if (a === b) return true;
  const aKeys = Object.keys(a);
  const bKeys = Object.keys(b);
  if (aKeys.length !== bKeys.length) return false;
  for (let i = 0; i < aKeys.length; i++) {
    const k = aKeys[i];
    if (a[k] !== b[k]) return false;
  }
  return true;
}

function toggleWrapInView(view: EditorView, before: string, after: string): boolean {
  const doc = view.state.doc;
  const spec = view.state.changeByRange((range) => {
    const { from, to } = range;
    const selected = doc.sliceString(from, to);

    if (
      selected.startsWith(before) &&
      selected.endsWith(after) &&
      selected.length >= before.length + after.length
    ) {
      const inner = selected.slice(before.length, selected.length - after.length);
      return {
        changes: { from, to, insert: inner },
        range: EditorSelection.range(from, from + inner.length),
      };
    }

    if (
      from >= before.length &&
      to + after.length <= doc.length &&
      doc.sliceString(from - before.length, from) === before &&
      doc.sliceString(to, to + after.length) === after
    ) {
      return {
        changes: { from: from - before.length, to: to + after.length, insert: selected },
        range: EditorSelection.range(from - before.length, to - before.length),
      };
    }

    return {
      changes: { from, to, insert: `${before}${selected}${after}` },
      range: EditorSelection.range(from + before.length, to + before.length),
    };
  });
  view.dispatch(spec);
  return true;
}

function insertCodeBlockInView(view: EditorView): boolean {
  const { from, to } = view.state.selection.main;
  const selected = view.state.doc.sliceString(from, to);
  const line = view.state.doc.lineAt(from);
  const leadingNl = from > line.from ? "\n" : "";
  if (selected.length > 0) {
    const insert = `${leadingNl}\`\`\`\n${selected}\n\`\`\`\n`;
    view.dispatch({
      changes: { from, to, insert },
      selection: { anchor: from + leadingNl.length + 3 },
      scrollIntoView: true,
    });
  } else {
    const insert = `${leadingNl}\`\`\`\n\n\`\`\`\n`;
    view.dispatch({
      changes: { from, to, insert },
      selection: { anchor: from + leadingNl.length + 3 },
      scrollIntoView: true,
    });
  }
  return true;
}

function insertTableInView(view: EditorView): boolean {
  const { from, to } = view.state.selection.main;
  const line = view.state.doc.lineAt(from);
  const leadingNl = from > line.from ? "\n\n" : "";
  const table = `${leadingNl}| ${t("editor.table.col",{n:1})} | ${t("editor.table.col",{n:2})} | ${t("editor.table.col",{n:3})} |\n| --- | --- | --- |\n| ${t("editor.table.val",{n:1})} | ${t("editor.table.val",{n:2})} | ${t("editor.table.val",{n:3})} |\n`;
  view.dispatch({
    changes: { from, to, insert: table },
    selection: {
      anchor: from + leadingNl.length + 2,
      head: from + leadingNl.length + 2 + t("editor.table.col", { n: 1 }).length,
    },
    scrollIntoView: true,
  });
  return true;
}

function insertCalloutInView(view: EditorView): boolean {
  const { from, to } = view.state.selection.main;
  const selected = view.state.doc.sliceString(from, to);
  const line = view.state.doc.lineAt(from);
  const leadingNl = from > line.from ? "\n" : "";
  const body = selected || t("editor.calloutBody");
  const insert = `${leadingNl}> [!NOTE]\n> ${body}\n`;
  const bodyStart = from + leadingNl.length + "> [!NOTE]\n> ".length;
  view.dispatch({
    changes: { from, to, insert },
    selection: { anchor: bodyStart, head: bodyStart + body.length },
    scrollIntoView: true,
  });
  return true;
}

function toggleChecklistInView(view: EditorView): boolean {
  const doc = view.state.doc;
  const seenLines = new Set<number>();
  const spec = view.state.changeByRange((range) => {
    const line = doc.lineAt(range.head);
    if (seenLines.has(line.number)) {
      return { range };
    }
    seenLines.add(line.number);
    const match = /^(\s*)([-*+]\s+\[[ xX]\]\s+)/.exec(line.text);
    if (match) {
      const start = line.from + match[1].length;
      const end = start + match[2].length;
      return {
        changes: { from: start, to: end, insert: "" },
        range: EditorSelection.cursor(Math.max(start, range.head - match[2].length)),
      };
    }
    const indent = /^(\s*)/.exec(line.text)?.[1] || "";
    const pos = line.from + indent.length;
    return {
      changes: { from: pos, to: pos, insert: "- [ ] " },
      range: EditorSelection.cursor(range.head + 6),
    };
  });
  view.dispatch(spec);
  return true;
}

function executeCustomShortcutInView(view: EditorView, action: CustomShortcutAction): boolean {
  if (action.kind === "wrap") {
    return toggleWrapInView(view, action.before, action.after);
  }
  const { from, to } = view.state.selection.main;
  const selected = view.state.doc.sliceString(from, to);
  let text = action.before.replace(/\$SELECTION/g, () => selected);
  const cursorMarker = "$CURSOR";
  const cursorIdx = text.indexOf(cursorMarker);
  if (cursorIdx !== -1) {
    text = text.replace(cursorMarker, "");
    view.dispatch({
      changes: { from, to, insert: text },
      selection: { anchor: from + cursorIdx },
      scrollIntoView: true,
    });
  } else {
    view.dispatch({
      changes: { from, to, insert: text },
      selection: { anchor: from + text.length },
      scrollIntoView: true,
    });
  }
  return true;
}

function executeFormatActionInView(view: EditorView, actionId: EditorShortcutId): boolean {
  switch (actionId) {
    case "formatBold":
      return toggleWrapInView(view, "**", "**");
    case "formatItalic":
      return toggleWrapInView(view, "*", "*");
    case "formatStrike":
      return toggleWrapInView(view, "~~", "~~");
    case "formatHighlight":
      return toggleWrapInView(view, "==", "==");
    case "formatInlineCode":
      return toggleWrapInView(view, "`", "`");
    case "formatCodeBlock":
      return insertCodeBlockInView(view);
    case "insertTable":
      return insertTableInView(view);
    case "insertWikilink":
      return toggleWrapInView(view, "[[", "]]");
    case "insertCallout":
      return insertCalloutInView(view);
    case "insertChecklist":
      return toggleChecklistInView(view);
    default:
      return false;
  }
}

function arraysEqual(a: number[], b: number[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function continueMarkdownListOnEnter(view: EditorView): boolean {
  const sel = view.state.selection.main;
  if (!sel.empty) return false;
  const line = view.state.doc.lineAt(sel.head);
  if (isLineInCachedCodeBlock(view.state, line.number)) return false;

  const quoteMatch = /^(\s*>\s?)(.*)$/.exec(line.text);
  if (quoteMatch && sel.head >= line.from + quoteMatch[1].length) {
    if (quoteMatch[2].trim() === "") {
      view.dispatch({
        changes: { from: line.from, to: line.to, insert: "" },
        selection: { anchor: line.from },
      });
      return true;
    }
    const prefix = quoteMatch[1].endsWith(" ") ? quoteMatch[1] : `${quoteMatch[1]} `;
    const insert = `\n${prefix}`;
    view.dispatch({
      changes: { from: sel.head, to: sel.head, insert },
      selection: { anchor: sel.head + insert.length },
      scrollIntoView: true,
    });
    return true;
  }

  const taskMatch = /^(\s*)([-*+])\s+\[[ xX]\]\s+(.*)$/.exec(line.text);
  if (taskMatch && sel.head >= line.from + taskMatch[1].length + 6) {
    if (taskMatch[3].trim() === "") {
      view.dispatch({
        changes: { from: line.from, to: line.to, insert: "" },
        selection: { anchor: line.from },
      });
      return true;
    }
    const insert = `\n${taskMatch[1]}${taskMatch[2]} [ ] `;
    view.dispatch({
      changes: { from: sel.head, to: sel.head, insert },
      selection: { anchor: sel.head + insert.length },
      scrollIntoView: true,
    });
    return true;
  }

  const ulMatch = /^(\s*)([-*+])\s+(.*)$/.exec(line.text);
  if (ulMatch && sel.head >= line.from + ulMatch[1].length + 2) {
    if (ulMatch[3].trim() === "") {
      view.dispatch({
        changes: { from: line.from, to: line.to, insert: "" },
        selection: { anchor: line.from },
      });
      return true;
    }
    const insert = `\n${ulMatch[1]}${ulMatch[2]} `;
    view.dispatch({
      changes: { from: sel.head, to: sel.head, insert },
      selection: { anchor: sel.head + insert.length },
      scrollIntoView: true,
    });
    return true;
  }

  const olMatch = /^(\s*)(\d+)\.\s+(.*)$/.exec(line.text);
  if (olMatch && sel.head >= line.from + olMatch[1].length + olMatch[2].length + 2) {
    if (olMatch[3].trim() === "") {
      view.dispatch({
        changes: { from: line.from, to: line.to, insert: "" },
        selection: { anchor: line.from },
      });
      return true;
    }
    const nextNum = Number(olMatch[2]) + 1;
    const insert = `\n${olMatch[1]}${nextNum}. `;
    view.dispatch({
      changes: { from: sel.head, to: sel.head, insert },
      selection: { anchor: sel.head + insert.length },
      scrollIntoView: true,
    });
    return true;
  }

  return false;
}

export const MarkdownEditor = memo(forwardRef<MarkdownEditorHandle, MarkdownEditorProps>(
  function MarkdownEditor(
    {
      notePath,
      content,
      mode,
      notes,
      tags,
      assets,
      foldedLines,
      focusMode = false,
      smartPaste = true,
      editorKeymap = "default",
      onVimModeChange,
      editorShortcuts,
      customShortcuts,
      autoFocus = true,
      onChange,
      onFoldedLinesChange,
      onFollowLink,
      onClickTag,
      onOpenImage,
      onOpenMermaid,
      onHoverWikilink,
      onLeaveWikilink,
      onPasteImageFile,
      onLoadTransclusion,
      onScrollRatioChange,
      onExtractSelection,
      onSaveSnippet,
    },
    ref
  ) {
    const containerRef = useRef<HTMLDivElement | null>(null);
    const viewRef = useRef<EditorView | null>(null);
    const lang = useLanguage();
    const keymapCompartment = useRef(new Compartment());
    const keymapModeCompartment = useRef(new Compartment());
    const placeholderCompartment = useRef(new Compartment());
    const modeRef = useRef<EditorMode>(mode);
    const focusModeRef = useRef<boolean>(focusMode);
    const smartPasteRef = useRef<boolean>(smartPaste);
    const bypassSmartPasteRef = useRef<boolean>(false);
    const notesRef = useRef<NoteMeta[]>(notes);
    const tagsRef = useRef<string[]>(tags);
    const assetsRef = useRef<Record<string, string>>(assets);
    const foldedLinesRef = useRef<number[]>(foldedLines);
    const canonicalFoldedLinesRef = useRef<number[]>(foldedLines);
    const restoringFoldsRef = useRef(false);
    const isPointerSelectingRef = useRef(false);
    const lastEmittedContentRef = useRef<string | null>(null);
    const recentEmittedContentsRef = useRef<string[]>([]);
    const lastPropContentRef = useRef<string>(content);
    const pendingContentEmitRef = useRef<number | null>(null);
    const hasUnemittedDocRef = useRef(false);
    const lastDispatchedNoteKeysRef = useRef<Set<string> | null>(null);
    const lastDispatchedAssetsRef = useRef<{
      assets: Record<string, string>;
      notePath: string;
    } | null>(null);
    const programmaticScrollRef = useRef(false);
    const programmaticScrollTimerRef = useRef<number | null>(null);

    const recordEmittedContent = (text: string) => {
      lastEmittedContentRef.current = text;
      const list = recentEmittedContentsRef.current;
      if (list[list.length - 1] !== text) {
        list.push(text);
        if (list.length > 8) list.shift();
      }
    };
    const shortcutsRef = useRef(editorShortcuts);
    const customShortcutsRef = useRef(customShortcuts);
    const onChangeRef = useRef(onChange);
    const onFoldedLinesChangeRef = useRef(onFoldedLinesChange);
    const onFollowLinkRef = useRef(onFollowLink);
    const onClickTagRef = useRef(onClickTag);
    const onOpenImageRef = useRef(onOpenImage);
    const onOpenMermaidRef = useRef(onOpenMermaid);
    const onHoverWikilinkRef = useRef(onHoverWikilink);
    const onLeaveWikilinkRef = useRef(onLeaveWikilink);
    const onPasteImageFileRef = useRef(onPasteImageFile);
    const onLoadTransclusionRef = useRef(onLoadTransclusion);
    const onScrollRatioChangeRef = useRef(onScrollRatioChange);
    const pendingExternalLinkRef = useRef<{ url: string; x: number; y: number } | null>(null);

    const [isDragOver, setIsDragOver] = useState(false);
    const [toolbar, setToolbar] = useState<SelectionToolbarState>({
      visible: false,
      x: 0,
      y: 0,
    });
    const [tableBar, setTableBar] = useState<{
      visible: boolean;
      x: number;
      y: number;
      col: number;
      colCount: number;
      align: "left" | "center" | "right";
    }>({ visible: false, x: 0, y: 0, col: 0, colCount: 0, align: "left" });
    const [toolbarFocused, setToolbarFocused] = useState(false);
    const [toolbarIdx, setToolbarIdx] = useState(0);
    const toolbarVisibleRef = useRef(false);
    const toolbarFocusedRef = useRef(false);
    const toolbarIdxRef = useRef(0);

    toolbarVisibleRef.current = toolbar.visible;
    toolbarFocusedRef.current = toolbarFocused;
    toolbarIdxRef.current = toolbarIdx;

    modeRef.current = mode;
    focusModeRef.current = focusMode;
    smartPasteRef.current = smartPaste;
    notesRef.current = notes;
    tagsRef.current = tags;
    assetsRef.current = assets;
    foldedLinesRef.current = foldedLines;
    shortcutsRef.current = editorShortcuts;
    customShortcutsRef.current = customShortcuts;
    const onVimModeChangeRef = useRef(onVimModeChange);
    onVimModeChangeRef.current = onVimModeChange;
    const activeMountedNotePathRef = useRef(notePath);
    onChangeRef.current = onChange;
    onFoldedLinesChangeRef.current = onFoldedLinesChange;
    onFollowLinkRef.current = onFollowLink;
    onClickTagRef.current = onClickTag;
    onOpenImageRef.current = onOpenImage;
    onOpenMermaidRef.current = onOpenMermaid;
    onHoverWikilinkRef.current = onHoverWikilink;
    onLeaveWikilinkRef.current = onLeaveWikilink;
    onPasteImageFileRef.current = onPasteImageFile;
    onLoadTransclusionRef.current = onLoadTransclusion;
    onScrollRatioChangeRef.current = onScrollRatioChange;

    const buildCustomKeymap = (
      sc: Record<EditorShortcutId, string>,
      customList: CustomShortcutAction[]
    ) => {
      const formatIds: EditorShortcutId[] = [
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

      const formatBindings = formatIds
        .filter((id) => Boolean(sc[id]))
        .map((id) => ({
          key: toCodeMirrorKey(sc[id]),
          run: (view: EditorView) => executeFormatActionInView(view, id),
        }));

      const userCustomBindings = customList
        .filter((act) => Boolean(act.shortcut))
        .map((act) => ({
          key: toCodeMirrorKey(act.shortcut),
          run: (view: EditorView) => executeCustomShortcutInView(view, act),
        }));

      const editorActionBindings: { key: string; run: (view: EditorView) => boolean }[] = [
        ...(sc.followWikilink
          ? [
              {
                key: toCodeMirrorKey(sc.followWikilink),
                run: (view: EditorView) => {
                  const target = extractWikilinkAtPos(view, view.state.selection.main.head);
                  if (target) {
                    onFollowLinkRef.current(target);
                    return true;
                  }
                  return false;
                },
              },
            ]
          : []),
        ...(sc.addCursorAbove
          ? [{ key: toCodeMirrorKey(sc.addCursorAbove), run: (view: EditorView) => addCursorVertically(view, -1) }]
          : []),
        ...(sc.addCursorBelow
          ? [{ key: toCodeMirrorKey(sc.addCursorBelow), run: (view: EditorView) => addCursorVertically(view, 1) }]
          : []),
        ...(sc.selectNextWord
          ? [{ key: toCodeMirrorKey(sc.selectNextWord), run: selectNextOccurrence }]
          : []),
        ...(sc.selectAllOccurrences
          ? [{ key: toCodeMirrorKey(sc.selectAllOccurrences), run: selectSelectionMatches }]
          : []),
        ...(sc.deleteLine
          ? [{ key: toCodeMirrorKey(sc.deleteLine), run: deleteLine }]
          : []),
        ...(sc.moveLineUp
          ? [{ key: toCodeMirrorKey(sc.moveLineUp), run: moveLineUp }]
          : []),
        ...(sc.moveLineDown
          ? [{ key: toCodeMirrorKey(sc.moveLineDown), run: moveLineDown }]
          : []),
        ...(sc.copyLineUp
          ? [{ key: toCodeMirrorKey(sc.copyLineUp), run: copyLineUp }]
          : []),
        ...(sc.copyLineDown
          ? [{ key: toCodeMirrorKey(sc.copyLineDown), run: copyLineDown }]
          : []),
      ];

      return keymap.of([
        ...userCustomBindings,
        ...formatBindings,
        ...editorActionBindings,
        {
          key: "Mod-Alt-[",
          run: (view) => {
            const ln = view.state.doc.lineAt(view.state.selection.main.head).number;
            return toggleFoldAtLine(view, ln);
          },
        },
        {
          key: "Mod-Alt-]",
          run: (view) => {
            const ln = view.state.doc.lineAt(view.state.selection.main.head).number;
            return toggleFoldAtLine(view, ln);
          },
        },
        {
          key: "Mod-Shift-v",
          run: (view) => {
            if (typeof navigator !== "undefined" && navigator.clipboard?.readText) {
              void navigator.clipboard
                .readText()
                .then((plain) => {
                  if (!plain || viewRef.current !== view) return;
                  const normalized = plain.replace(/\r\n?/g, "\n");
                  const spec = view.state.changeByRange((range) => ({
                    changes: { from: range.from, to: range.to, insert: normalized },
                    range: EditorSelection.cursor(range.from + normalized.length),
                  }));
                  view.dispatch(spec, {
                    scrollIntoView: true,
                    annotations: Transaction.userEvent.of("input.paste"),
                  });
                })
                .catch(() => {});
              return true;
            }
            bypassSmartPasteRef.current = true;
            return false;
          },
        },
        {
          key: "Mod-.",
          run: () => {
            if (!toolbarVisibleRef.current) return false;
            setToolbarFocused(true);
            setToolbarIdx(0);
            return true;
          },
        },
        {
          key: "ArrowUp",
          run: () => {
            if (toolbarFocusedRef.current) return true;
            return false;
          },
        },
        {
          key: "ArrowDown",
          run: (view) => {
            if (toolbarFocusedRef.current) {
              setToolbarFocused(false);
              return true;
            }
            return exitBlockDown(view);
          },
        },
        {
          key: "Mod-Enter",
          run: (view) => exitCodeBlockModEnter(view),
        },
        {
          key: "ArrowLeft",
          run: () => {
            if (!toolbarFocusedRef.current) return false;
            setToolbarIdx((i) => (i - 1 + TOOLBAR_ACTIONS.length) % TOOLBAR_ACTIONS.length);
            return true;
          },
        },
        {
          key: "ArrowRight",
          run: () => {
            if (!toolbarFocusedRef.current) return false;
            setToolbarIdx((i) => (i + 1) % TOOLBAR_ACTIONS.length);
            return true;
          },
        },
        {
          key: "Enter",
          run: (view) => {
            if (toolbarFocusedRef.current) {
              const act = TOOLBAR_ACTIONS[toolbarIdxRef.current];
              if (act) wrapSelection(act.before, act.after);
              return true;
            }
            return continueMarkdownListOnEnter(view);
          },
        },
        {
          key: "Space",
          run: () => {
            if (!toolbarFocusedRef.current) return false;
            const act = TOOLBAR_ACTIONS[toolbarIdxRef.current];
            if (act) wrapSelection(act.before, act.after);
            return true;
          },
        },
        {
          key: "Escape",
          run: (view) => {
            if (toolbarFocusedRef.current) {
              setToolbarFocused(false);
              return true;
            }
            if (view.state.selection.ranges.length > 1) {
              view.dispatch({
                selection: EditorSelection.single(view.state.selection.main.head),
              });
              return true;
            }
            return false;
          },
        },
        {
          key: "Tab",
          run: (view) => navigateTableCell(view, 1),
        },
        {
          key: "Shift-Tab",
          run: (view) => navigateTableCell(view, -1),
        },
        {
          key: "Alt-Shift-ArrowDown",
          run: (view) => insertTableRow(view, "below"),
        },
        {
          key: "Alt-Shift-ArrowUp",
          run: (view) => insertTableRow(view, "above"),
        },
        {
          key: "Alt-Shift-ArrowRight",
          run: (view) => insertTableColumn(view, "right"),
        },
        {
          key: "Alt-Shift-ArrowLeft",
          run: (view) => insertTableColumn(view, "left"),
        },
        {
          key: "Alt-Shift-Backspace",
          run: (view) => deleteTableRow(view),
        },
        indentWithTab,
        ...defaultKeymap,
        ...historyKeymap,
        ...searchKeymap,
      ]);
    };

    useImperativeHandle(ref, () => ({
      focus() {
        viewRef.current?.focus();
      },
      goToLine(lineNumber: number) {
        const view = viewRef.current;
        if (!view) return;
        const clamped = Math.max(1, Math.min(lineNumber, view.state.doc.lines));
        const line = view.state.doc.line(clamped);
        const allRanges = computeAllHeadingFoldRanges(view.state.doc);
        const enclosingLines = new Set<number>();
        for (const hLine of canonicalFoldedLinesRef.current) {
          const r = allRanges.get(hLine);
          if (r && line.from >= r.from && line.from <= r.to) {
            enclosingLines.add(hLine);
          }
        }
        if (enclosingLines.size > 0) {
          const nextCanonical = canonicalFoldedLinesRef.current.filter(
            (ln) => !enclosingLines.has(ln)
          );
          canonicalFoldedLinesRef.current = nextCanonical;
          restoringFoldsRef.current = true;
          reconcileFoldedLines(view, nextCanonical);
          restoringFoldsRef.current = false;
          onFoldedLinesChangeRef.current(nextCanonical);
        } else {
          unfoldPosition(view, line.from);
        }
        view.dispatch({
          selection: { anchor: line.from },
          effects: EditorView.scrollIntoView(line.from, { y: "center" }),
        });
        view.focus();
      },
      getScrollRatio() {
        const view = viewRef.current;
        if (!view) return 0;
        const el = view.scrollDOM;
        const maxScroll = el.scrollHeight - el.clientHeight;
        return maxScroll > 0 ? Math.max(0, Math.min(1, el.scrollTop / maxScroll)) : 0;
      },
      setScrollRatio(ratio: number) {
        const view = viewRef.current;
        if (!view) return;
        const el = view.scrollDOM;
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
      insertText(text: string) {
        const view = viewRef.current;
        if (!view) return;
        const pos = view.state.selection.main.head;
        view.dispatch({
          changes: { from: pos, to: pos, insert: text },
          selection: { anchor: pos + text.length },
        });
        view.focus();
      },
      getSelectedText() {
        const view = viewRef.current;
        if (!view) return "";
        const { from, to } = view.state.selection.main;
        if (from === to) return "";
        return view.state.doc.sliceString(from, to);
      },
      getCursorLine() {
        const view = viewRef.current;
        if (!view) return null;
        const line = view.state.doc.lineAt(view.state.selection.main.head);
        return { line: line.number, text: line.text };
      },
      replaceSelection(text: string) {
        const view = viewRef.current;
        if (!view) return;
        const { from, to } = view.state.selection.main;
        view.dispatch({
          changes: { from, to, insert: text },
          selection: { anchor: from + text.length },
          scrollIntoView: true,
        });
        view.focus();
      },
      getContent() {
        return viewRef.current ? viewRef.current.state.doc.toString() : null;
      },
      flushContent() {
        if (pendingContentEmitRef.current !== null) {
          window.clearTimeout(pendingContentEmitRef.current);
          pendingContentEmitRef.current = null;
        }
        const view = viewRef.current;
        if (!view) return null;
        const text = view.state.doc.toString();
        if (hasUnemittedDocRef.current || text !== lastEmittedContentRef.current) {
          hasUnemittedDocRef.current = false;
          recordEmittedContent(text);
          onChangeRef.current(text, activeMountedNotePathRef.current);
        }
        return text;
      },
      discardPendingChanges() {
        if (pendingContentEmitRef.current !== null) {
          window.clearTimeout(pendingContentEmitRef.current);
          pendingContentEmitRef.current = null;
        }
        hasUnemittedDocRef.current = false;
      },
      foldAll() {
        const view = viewRef.current;
        if (!view) return;
        restoringFoldsRef.current = true;
        const allLines = foldAllHeadings(view);
        restoringFoldsRef.current = false;
        canonicalFoldedLinesRef.current = allLines;
        onFoldedLinesChangeRef.current(allLines);
      },
      unfoldAll() {
        const view = viewRef.current;
        if (!view) return;
        restoringFoldsRef.current = true;
        unfoldAllHeadings(view);
        restoringFoldsRef.current = false;
        canonicalFoldedLinesRef.current = [];
        onFoldedLinesChangeRef.current([]);
      },
      toggleFold() {
        const view = viewRef.current;
        if (!view) return;
        const ln = view.state.doc.lineAt(view.state.selection.main.head).number;
        toggleFoldAtLine(view, ln);
      },
      runFormatAction(actionId: EditorShortcutId) {
        const view = viewRef.current;
        if (!view) return;
        executeFormatActionInView(view, actionId);
        view.focus();
      },
      runCustomShortcut(action: CustomShortcutAction) {
        const view = viewRef.current;
        if (!view) return;
        executeCustomShortcutInView(view, action);
        view.focus();
      },
    }));

    const wrapSelection = (before: string, after: string) => {
      const view = viewRef.current;
      if (!view) return;
      toggleWrapInView(view, before, after);
      view.focus();
      setToolbarFocused(false);
      setToolbar((t) => ({ ...t, visible: false }));
    };

    const scheduleTableBarMeasure = (view: EditorView) => {
      if (modeRef.current === "live") {
        setTableBar((prev) => (prev.visible ? { ...prev, visible: false } : prev));
        return;
      }
      const sel = view.state.selection.main;
      const parsed = parseMarkdownTableAtPos(view.state, sel.head);
      if (!parsed) {
        setTableBar((prev) => (prev.visible ? { ...prev, visible: false } : prev));
        return;
      }
      view.requestMeasure({
        read(v) {
          const curParsed = parseMarkdownTableAtPos(v.state, v.state.selection.main.head);
          if (!curParsed) return null;
          const coords = v.coordsAtPos(curParsed.from);
          const containerRect = containerRef.current?.getBoundingClientRect();
          if (!coords || !containerRect) return null;
          return { coords, containerRect, parsed: curParsed };
        },
        write(measured) {
          if (!measured) {
            setTableBar((prev) => (prev.visible ? { ...prev, visible: false } : prev));
            return;
          }
          const { coords, containerRect, parsed: p } = measured;
          const topSpace = coords.top - containerRect.top;
          const y = topSpace < 44 ? Math.max(8, coords.bottom - containerRect.top + 8) : topSpace - 38;
          const nextX = Math.max(16, Math.min(coords.left - containerRect.left, containerRect.width - 340));
          const nextY = Math.max(8, y);
          const nextAlign = p.alignments[p.cursorCol] || "left";
          setTableBar((prev) =>
            prev.visible &&
            prev.x === nextX &&
            prev.y === nextY &&
            prev.col === p.cursorCol &&
            prev.colCount === p.headers.length &&
            prev.align === nextAlign
              ? prev
              : {
                  visible: true,
                  x: nextX,
                  y: nextY,
                  col: p.cursorCol,
                  colCount: p.headers.length,
                  align: nextAlign,
                }
          );
        },
      });
    };

    const scheduleToolbarMeasure = (view: EditorView) => {
      if (isPointerSelectingRef.current) return;
      const sel = view.state.selection.main;
      if (sel.empty || sel.to - sel.from <= 0) {
        setToolbarFocused(false);
        setToolbar((prev) => (prev.visible ? { ...prev, visible: false } : prev));
        return;
      }
      const startLineNo = view.state.doc.lineAt(sel.from).number;
      if (isLineInCachedCodeBlock(view.state, startLineNo)) {
        setToolbarFocused(false);
        setToolbar((prev) => (prev.visible ? { ...prev, visible: false } : prev));
        return;
      }
      view.requestMeasure({
        read(v) {
          if (isPointerSelectingRef.current) return null;
          const curSel = v.state.selection.main;
          if (curSel.empty || curSel.to - curSel.from <= 0) return null;
          const coords = v.coordsAtPos(curSel.from);
          const containerRect = containerRef.current?.getBoundingClientRect();
          if (!coords || !containerRect) return null;
          return { coords, containerRect };
        },
        write(measured) {
          if (!measured) {
            setToolbarFocused(false);
            setToolbar((prev) => (prev.visible ? { ...prev, visible: false } : prev));
            return;
          }
          const { coords, containerRect } = measured;
          const topSpace = coords.top - containerRect.top;
          const y =
            topSpace < 48
              ? Math.min(containerRect.height - 40, coords.bottom - containerRect.top + 8)
              : topSpace - 42;
          const nextX = Math.max(
            16,
            Math.min(coords.left - containerRect.left, containerRect.width - 216)
          );
          const nextY = Math.max(8, y);
          setToolbar((prev) =>
            prev.visible && prev.x === nextX && prev.y === nextY
              ? prev
              : { visible: true, x: nextX, y: nextY }
          );
        },
      });
    };

    useEffect(() => {
      if (!toolbarFocused) return;
      const onKey = (e: KeyboardEvent) => {
        if (e.metaKey || e.ctrlKey || e.altKey) return;
        const k = e.key.toLowerCase();
        if (k >= "1" && k <= String(TOOLBAR_ACTIONS.length)) {
          e.preventDefault();
          e.stopPropagation();
          const act = TOOLBAR_ACTIONS[Number(k) - 1];
          if (act) wrapSelection(act.before, act.after);
          return;
        }
        const byKey = TOOLBAR_ACTIONS.find((a) => a.key === k);
        if (byKey) {
          e.preventDefault();
          e.stopPropagation();
          wrapSelection(byKey.before, byKey.after);
        }
      };
      window.addEventListener("keydown", onKey, true);
      return () => window.removeEventListener("keydown", onKey, true);
    }, [toolbarFocused]);

    useEffect(() => {
      if (!containerRef.current) return;
      const mountedNotePath = notePath;
      const mountedOnChange = onChangeRef.current;
      activeMountedNotePathRef.current = mountedNotePath;
      setToolbarFocused(false);
      setToolbar((prev) => (prev.visible ? { ...prev, visible: false } : prev));
      setTableBar((prev) => (prev.visible ? { ...prev, visible: false } : prev));
      setIsDragOver(false);

      const startState = EditorState.create({
        doc: content,
        extensions: [
          EditorState.allowMultipleSelections.of(true),
          keymapModeCompartment.current.of([]),
          history(),
          drawSelection({ cursorBlinkRate: 900 }),
          highlightActiveLine(),
          EditorView.lineWrapping,
          placeholderCompartment.current.of(placeholder(t("editor.placeholder"))),
          markdown({ base: markdownLanguage, codeLanguages: CURATED_CODE_LANGUAGES }),
          autocompletion({
            override: [
              createVaultAutocomplete(
                () => notesRef.current,
                () => tagsRef.current
              ),
            ],
            activateOnTyping: true,
          }),
          ...createLivePreviewExtensions(
            modeRef.current,
            buildNoteKeySet(notesRef.current),
            assetsRef.current,
            notePath,
            notesRef.current,
            (rawTarget) =>
              onLoadTransclusionRef.current
                ? onLoadTransclusionRef.current(rawTarget)
                : Promise.resolve({
                    found: false,
                    sectionFound: false,
                    path: null,
                    noteName: rawTarget,
                    section: null,
                    markdown: "",
                  })
          ),
          ...createFocusModeExtensions(focusModeRef.current),
          keymapCompartment.current.of(
            buildCustomKeymap(shortcutsRef.current, customShortcutsRef.current)
          ),
          EditorView.domEventHandlers({
            mousedown: (event, view) => {
              const targetEl = event.target as HTMLElement | null;
              const mermaidSvg = getMermaidSvgForElement(targetEl);
              if (mermaidSvg && onOpenMermaidRef.current) {
                const triggerEl = targetEl?.closest?.("[data-mermaid-trigger]") as HTMLElement | null;
                const title =
                  triggerEl?.getAttribute("data-mermaid-title") || t("editor.mermaidTitle");
                event.preventDefault();
                onOpenMermaidRef.current(mermaidSvg, title);
                return true;
              }
              const openWikiEl = targetEl?.closest?.("[data-open-wikilink]") as HTMLElement | null;
              if (openWikiEl) {
                const targetName = openWikiEl.getAttribute("data-open-wikilink");
                if (targetName) {
                  event.preventDefault();
                  event.stopPropagation();
                  onFollowLinkRef.current(targetName);
                  return true;
                }
              }
              const wikiEl = targetEl?.closest?.("[data-wikilink]") as HTMLElement | null;
              if (wikiEl && (event.metaKey || event.ctrlKey)) {
                const targetName = wikiEl.getAttribute("data-wikilink");
                if (targetName) {
                  event.preventDefault();
                  onFollowLinkRef.current(targetName);
                  return true;
                }
              }
              const tagEl = targetEl?.closest?.("[data-tag]") as HTMLElement | null;
              if (tagEl && (event.metaKey || event.ctrlKey)) {
                const tagName = tagEl.getAttribute("data-tag");
                if (tagName) {
                  event.preventDefault();
                  onClickTagRef.current(tagName);
                  return true;
                }
              }
              const externalUrl = extractExternalUrlFromTarget(targetEl);
              if (externalUrl) {
                if (event.metaKey || event.ctrlKey) {
                  pendingExternalLinkRef.current = null;
                  event.preventDefault();
                  void openExternalUrl(externalUrl);
                  return true;
                }
                if (event.button === 0 && modeRef.current === "live" && !event.altKey) {
                  pendingExternalLinkRef.current = {
                    url: externalUrl,
                    x: event.clientX,
                    y: event.clientY,
                  };
                } else {
                  pendingExternalLinkRef.current = null;
                }
              } else {
                pendingExternalLinkRef.current = null;
              }
              if (
                event.button === 0 &&
                modeRef.current === "live" &&
                (targetEl === view.scrollDOM || targetEl === view.contentDOM)
              ) {
                const lastChild = view.contentDOM.lastElementChild;
                const bottomEdge =
                  lastChild?.getBoundingClientRect().bottom ??
                  view.contentDOM.getBoundingClientRect().bottom;
                if (event.clientY > bottomEdge - 2 && isTrailingBlockLine(view.state.doc)) {
                  event.preventDefault();
                  const end = view.state.doc.length;
                  view.dispatch({
                    changes: { from: end, to: end, insert: "\n" },
                    selection: { anchor: end + 1 },
                    effects: setPointerSelectingEffect.of(false),
                    scrollIntoView: true,
                  });
                  view.focus();
                  return true;
                }
              }
              if (event.button === 0 && !targetEl?.closest?.("[data-lightbox-src]")) {
                isPointerSelectingRef.current = true;
                setToolbarFocused(false);
                setToolbar((prev) => (prev.visible ? { ...prev, visible: false } : prev));
                view.dispatch({ effects: setPointerSelectingEffect.of(true) });
              }
              return false;
            },
            click: (event, view) => {
              const targetEl = event.target as HTMLElement | null;
              const anchorEl = targetEl?.closest?.("a[href]") as HTMLAnchorElement | null;
              if (anchorEl) {
                const href = anchorEl.getAttribute("href") || "";
                if (/^(https?:\/\/|mailto:)/i.test(href)) {
                  event.preventDefault();
                }
              }
              const pendingLink = pendingExternalLinkRef.current;
              pendingExternalLinkRef.current = null;
              if (
                pendingLink &&
                !event.altKey &&
                view.state.selection.main.empty &&
                Math.hypot(event.clientX - pendingLink.x, event.clientY - pendingLink.y) < 6
              ) {
                event.preventDefault();
                void openExternalUrl(pendingLink.url);
                return true;
              }
              if (!view.state.selection.main.empty) return false;
              const imgEl = targetEl?.closest?.("[data-lightbox-src]") as HTMLElement | null;
              if (imgEl && onOpenImageRef.current) {
                const src = imgEl.getAttribute("data-lightbox-src");
                const alt = imgEl.getAttribute("data-lightbox-alt") || "";
                if (src) {
                  event.preventDefault();
                  onOpenImageRef.current(src, alt);
                  return true;
                }
              }
              return false;
            },
            mouseover: (event) => {
              const targetEl = event.target as HTMLElement | null;
              const wikiEl = targetEl?.closest?.("[data-wikilink]") as HTMLElement | null;
              if (wikiEl && onHoverWikilinkRef.current) {
                const targetName = wikiEl.getAttribute("data-wikilink");
                if (targetName) {
                  onHoverWikilinkRef.current(
                    targetName,
                    wikiEl.getBoundingClientRect(),
                    event.metaKey || event.ctrlKey
                  );
                }
              }
              return false;
            },
            mouseout: (event) => {
              const targetEl = event.target as HTMLElement | null;
              const wikiEl = targetEl?.closest?.("[data-wikilink]") as HTMLElement | null;
              if (wikiEl && onLeaveWikilinkRef.current) {
                const related = event.relatedTarget as HTMLElement | null;
                if (!related || !wikiEl.contains(related)) {
                  onLeaveWikilinkRef.current();
                }
              }
              return false;
            },
            paste: (event, view) => {
              const clip = event.clipboardData;
              if (!clip) return false;

              // 1. Prioritize pasted image files
              const items = clip.items;
              if (onPasteImageFileRef.current && items) {
                const imageFiles: File[] = [];
                for (let i = 0; i < items.length; i++) {
                  const item = items[i];
                  if (item.kind === "file" && item.type.startsWith("image/")) {
                    const file = item.getAsFile();
                    if (file) imageFiles.push(file);
                  }
                }
                if (imageFiles.length > 0) {
                  event.preventDefault();
                  void (async () => {
                    try {
                      const embeds: string[] = [];
                      for (const f of imageFiles) {
                        const fileName = await onPasteImageFileRef.current?.(f);
                        if (fileName) embeds.push(`![[${fileName}]]`);
                      }
                      if (embeds.length > 0 && viewRef.current === view) {
                        const insert = embeds.join("\n");
                        const { from, to } = view.state.selection.main;
                        view.dispatch({
                          changes: { from, to, insert },
                          selection: { anchor: from + insert.length },
                          scrollIntoView: true,
                        });
                      }
                    } catch (err) {
                      console.error("Image paste failed:", err);
                    }
                  })();
                  return true;
                }
              }

              // 2. Respect explicit plain-text paste bypass
              if (bypassSmartPasteRef.current) {
                bypassSmartPasteRef.current = false;
                return false;
              }
              if (!smartPasteRef.current) return false;

              const plainText = clip.getData("text/plain") || "";
              const html = clip.getData("text/html") || "";
              const docText = view.state.doc.toString();
              const ranges = view.state.selection.ranges;

              // 3. Multi-cursor URL wrap over multiple selections
              if (ranges.length > 1 && plainText && ranges.some((r) => r.from !== r.to)) {
                let anyWrapped = false;
                const spec = view.state.changeByRange((range) => {
                  if (
                    range.from !== range.to &&
                    !isPositionInsideCodeOrFrontmatter(docText, range.from, range.to)
                  ) {
                    const wrapped = formatSmartUrlSelection(
                      docText.slice(range.from, range.to),
                      plainText
                    );
                    if (wrapped !== null) {
                      anyWrapped = true;
                      return {
                        changes: { from: range.from, to: range.to, insert: wrapped },
                        range: EditorSelection.cursor(range.from + wrapped.length),
                      };
                    }
                  }
                  const fallback = plainText.replace(/\r\n?/g, "\n");
                  return {
                    changes: { from: range.from, to: range.to, insert: fallback },
                    range: EditorSelection.cursor(range.from + fallback.length),
                  };
                });
                if (anyWrapped) {
                  event.preventDefault();
                  view.dispatch(spec, {
                    scrollIntoView: true,
                    annotations: Transaction.userEvent.of("input.paste"),
                  });
                  return true;
                }
              }

              // 4. Single-cursor Smart Paste (URL wrap or HTML → Markdown)
              const { from, to } = view.state.selection.main;
              const smart = resolveSmartPaste({
                docText,
                from,
                to,
                plainText,
                html,
                enabled: smartPasteRef.current,
              });
              if (!smart) return false;

              event.preventDefault();
              view.dispatch({
                changes: { from, to, insert: smart.text },
                selection: { anchor: from + smart.text.length },
                scrollIntoView: true,
                annotations: Transaction.userEvent.of("input.paste"),
              });
              return true;
            },
            dragover: (event) => {
              if (event.dataTransfer?.types?.includes("Files")) {
                event.preventDefault();
                setIsDragOver(true);
                return true;
              }
              return false;
            },
            dragleave: (event) => {
              const related = event.relatedTarget as Node | null;
              if (!related || !containerRef.current?.contains(related)) {
                setIsDragOver(false);
              }
              return false;
            },
            drop: (event, view) => {
              setIsDragOver(false);
              if (!onPasteImageFileRef.current) return false;
              const files = event.dataTransfer?.files;
              if (!files || files.length === 0) return false;
              const imageFiles = Array.from(files).filter((f) =>
                f.type.startsWith("image/") || /\.(png|jpe?g|gif|webp|svg|avif|bmp|ico)$/i.test(f.name)
              );
              if (imageFiles.length === 0) return false;
              event.preventDefault();
              const dropPos =
                view.posAtCoords({ x: event.clientX, y: event.clientY }) ??
                view.state.selection.main.head;
              void (async () => {
                try {
                  const embeds: string[] = [];
                  for (const f of imageFiles) {
                    const fileName = await onPasteImageFileRef.current?.(f);
                    if (fileName) embeds.push(`![[${fileName}]]`);
                  }
                  if (embeds.length > 0 && viewRef.current === view) {
                    const insert = embeds.join("\n");
                    const safePos = Math.min(dropPos, view.state.doc.length);
                    view.dispatch({
                      changes: { from: safePos, to: safePos, insert },
                      selection: { anchor: safePos + insert.length },
                      scrollIntoView: true,
                    });
                  }
                } catch (err) {
                  console.error("Image drop failed:", err);
                }
              })();
              return true;
            },
          }),
          EditorView.updateListener.of((update) => {
            const isExternalSync = update.transactions.every((tr) =>
              tr.annotation(externalSyncAnnotation)
            );
            if (update.docChanged && !isExternalSync) {
              hasUnemittedDocRef.current = true;
              if (pendingContentEmitRef.current !== null) {
                window.clearTimeout(pendingContentEmitRef.current);
              }
              pendingContentEmitRef.current = window.setTimeout(() => {
                pendingContentEmitRef.current = null;
                const currentView = viewRef.current;
                if (!currentView || !hasUnemittedDocRef.current) return;
                hasUnemittedDocRef.current = false;
                const nextDoc = currentView.state.doc.toString();
                recordEmittedContent(nextDoc);
                mountedOnChange(nextDoc, mountedNotePath);
              }, 90);

              if (canonicalFoldedLinesRef.current.length > 0) {
                const mapped = mapFoldedLinesAcrossChanges(
                  canonicalFoldedLinesRef.current,
                  update.startState.doc,
                  update.changes,
                  update.state.doc
                );
                if (!arraysEqual(mapped, canonicalFoldedLinesRef.current)) {
                  canonicalFoldedLinesRef.current = mapped;
                  onFoldedLinesChangeRef.current(mapped);
                }
              }
            }

            if (!restoringFoldsRef.current) {
              let sawFold = false;
              let sawUnfold = false;
              const nextSet = new Set(canonicalFoldedLinesRef.current);
              for (const tr of update.transactions) {
                for (const e of tr.effects) {
                  if (e.is(foldEffect)) {
                    sawFold = true;
                    const ln = update.state.doc.lineAt(
                      Math.min(e.value.from, update.state.doc.length)
                    ).number;
                    nextSet.add(ln);
                  } else if (e.is(unfoldEffect)) {
                    sawUnfold = true;
                    const ln = update.state.doc.lineAt(
                      Math.min(e.value.from, update.state.doc.length)
                    ).number;
                    nextSet.delete(ln);
                  }
                }
              }
              if (sawFold || sawUnfold) {
                const nextLines = Array.from(nextSet).sort((a, b) => a - b);
                canonicalFoldedLinesRef.current = nextLines;
                onFoldedLinesChangeRef.current(nextLines);
                if (sawUnfold && nextLines.length > 0) {
                  const targetView = update.view;
                  queueMicrotask(() => {
                    if (viewRef.current !== targetView) return;
                    restoringFoldsRef.current = true;
                    reconcileFoldedLines(targetView, canonicalFoldedLinesRef.current);
                    restoringFoldsRef.current = false;
                  });
                }
              }
            }

            if (update.selectionSet || update.docChanged) {
              scheduleToolbarMeasure(update.view);
              scheduleTableBarMeasure(update.view);
            }
          }),
        ],
      });

      const view = new EditorView({
        state: startState,
        parent: containerRef.current,
      });
      viewRef.current = view;
      lastEmittedContentRef.current = content;
      recentEmittedContentsRef.current = [content];
      lastPropContentRef.current = content;
      hasUnemittedDocRef.current = false;
      lastDispatchedNoteKeysRef.current = buildNoteKeySet(notesRef.current);
      lastDispatchedAssetsRef.current = { assets: assetsRef.current, notePath };
      canonicalFoldedLinesRef.current = foldedLinesRef.current;

      const finishPointerSelection = () => {
        if (!isPointerSelectingRef.current) return;
        isPointerSelectingRef.current = false;
        if (viewRef.current === view) {
          view.dispatch({ effects: setPointerSelectingEffect.of(false) });
          scheduleToolbarMeasure(view);
        }
      };

      const onScroll = () => {
        if (toolbarVisibleRef.current) {
          setToolbarFocused(false);
          setToolbar((prev) => (prev.visible ? { ...prev, visible: false } : prev));
        }
        if (programmaticScrollRef.current) return;
        if (onScrollRatioChangeRef.current) {
          const el = view.scrollDOM;
          const maxScroll = el.scrollHeight - el.clientHeight;
          onScrollRatioChangeRef.current(maxScroll > 0 ? el.scrollTop / maxScroll : 0);
        }
      };

      const onFocusOut = () => {
        if (pendingContentEmitRef.current !== null) {
          window.clearTimeout(pendingContentEmitRef.current);
          pendingContentEmitRef.current = null;
        }
        if (hasUnemittedDocRef.current && viewRef.current === view) {
          hasUnemittedDocRef.current = false;
          const nextDoc = view.state.doc.toString();
          recordEmittedContent(nextDoc);
          onChangeRef.current(nextDoc);
        }
      };

      window.addEventListener("mouseup", finishPointerSelection);
      window.addEventListener("blur", finishPointerSelection);
      view.scrollDOM.addEventListener("scroll", onScroll, { passive: true });
      view.dom.addEventListener("focusout", onFocusOut);

      if (canonicalFoldedLinesRef.current.length > 0) {
        restoringFoldsRef.current = true;
        reconcileFoldedLines(view, canonicalFoldedLinesRef.current);
        restoringFoldsRef.current = false;
      }
      if (autoFocus) {
        view.focus();
      }

      return () => {
        if (programmaticScrollTimerRef.current !== null) {
          window.clearTimeout(programmaticScrollTimerRef.current);
          programmaticScrollTimerRef.current = null;
        }
        programmaticScrollRef.current = false;
        if (pendingContentEmitRef.current !== null) {
          window.clearTimeout(pendingContentEmitRef.current);
          pendingContentEmitRef.current = null;
        }
        if (hasUnemittedDocRef.current) {
          hasUnemittedDocRef.current = false;
          const nextDoc = view.state.doc.toString();
          recordEmittedContent(nextDoc);
          mountedOnChange(nextDoc, mountedNotePath);
        }
        isPointerSelectingRef.current = false;
        window.removeEventListener("mouseup", finishPointerSelection);
        window.removeEventListener("blur", finishPointerSelection);
        view.scrollDOM.removeEventListener("scroll", onScroll);
        view.dom.removeEventListener("focusout", onFocusOut);
        view.destroy();
        viewRef.current = null;
      };
    }, [notePath]);

    useEffect(() => {
      const prevProp = lastPropContentRef.current;
      lastPropContentRef.current = content;
      if (content === lastEmittedContentRef.current) return;
      const recentIdx = recentEmittedContentsRef.current.indexOf(content);
      if (recentIdx !== -1) {
        recentEmittedContentsRef.current.splice(0, recentIdx + 1);
        return;
      }
      if (hasUnemittedDocRef.current && content === prevProp) return;
      const view = viewRef.current;
      if (!view) return;
      const cur = view.state.doc.toString();
      if (cur !== content) {
        if (pendingContentEmitRef.current !== null) {
          window.clearTimeout(pendingContentEmitRef.current);
          pendingContentEmitRef.current = null;
        }
        hasUnemittedDocRef.current = false;
        lastEmittedContentRef.current = content;
        recentEmittedContentsRef.current = [content];
        const prevHead = Math.min(view.state.selection.main.head, content.length);
        view.dispatch({
          changes: { from: 0, to: cur.length, insert: content },
          selection: { anchor: prevHead },
          annotations: [externalSyncAnnotation.of(true), Transaction.addToHistory.of(false)],
        });
        if (canonicalFoldedLinesRef.current.length > 0) {
          restoringFoldsRef.current = true;
          reconcileFoldedLines(view, canonicalFoldedLinesRef.current);
          restoringFoldsRef.current = false;
        }
      }
    }, [content]);

    useEffect(() => {
      if (arraysEqual(foldedLines, canonicalFoldedLinesRef.current)) return;
      canonicalFoldedLinesRef.current = foldedLines;
      const view = viewRef.current;
      if (!view) return;
      restoringFoldsRef.current = true;
      reconcileFoldedLines(view, foldedLines);
      restoringFoldsRef.current = false;
    }, [foldedLines]);

    useEffect(() => {
      const view = viewRef.current;
      if (!view) return;
      let active = true;
      void loadKeymapModeExtension(editorKeymap, (lbl) => {
        if (active && viewRef.current === view) {
          onVimModeChangeRef.current?.(lbl);
        }
      }).then(({ extension, initialVimMode }) => {
        if (!active || viewRef.current !== view) return;
        onVimModeChangeRef.current?.(initialVimMode);
        view.dispatch({
          effects: keymapModeCompartment.current.reconfigure(extension),
        });
      });
      return () => {
        active = false;
      };
    }, [editorKeymap, notePath]);

    const prevModeForEffectRef = useRef<EditorMode>(mode);
    useEffect(() => {
      if (prevModeForEffectRef.current === mode) return;
      prevModeForEffectRef.current = mode;
      const view = viewRef.current;
      if (!view) return;
      const head = view.state.selection.main.head;
      view.dispatch({ effects: setEditorModeEffect.of(mode) });
      view.requestMeasure();
      requestAnimationFrame(() => {
        if (viewRef.current !== view) return;
        view.dispatch({
          effects: EditorView.scrollIntoView(
            Math.min(head, view.state.doc.length),
            { y: "nearest" }
          ),
        });
      });
    }, [mode]);

    const prevFocusForEffectRef = useRef<boolean>(focusMode);
    useEffect(() => {
      if (prevFocusForEffectRef.current === focusMode) return;
      prevFocusForEffectRef.current = focusMode;
      const view = viewRef.current;
      if (!view) return;
      view.dispatch({ effects: setFocusModeEffect.of(focusMode) });
    }, [focusMode]);

    useEffect(() => {
      const view = viewRef.current;
      if (!view) return;
      const nextKeys = buildNoteKeySet(notes);
      const prevKeys = lastDispatchedNoteKeysRef.current;
      const keysChanged = !prevKeys || !setsEqual(prevKeys, nextKeys);
      lastDispatchedNoteKeysRef.current = nextKeys;
      const needsVaultNotes = keysChanged || hasQueryOrFrontmatterBlock(view.state);
      if (!keysChanged && !needsVaultNotes) return;
      const effects = keysChanged
        ? [setExistingNotesEffect.of(nextKeys), setVaultNotesEffect.of(notes)]
        : [setVaultNotesEffect.of(notes)];
      view.dispatch({ effects });
    }, [notes]);

    useEffect(() => {
      const view = viewRef.current;
      if (!view) return;
      const prev = lastDispatchedAssetsRef.current;
      if (prev && prev.notePath === notePath && recordsShallowEqual(prev.assets, assets)) {
        return;
      }
      lastDispatchedAssetsRef.current = { assets, notePath };
      view.dispatch({ effects: setVaultAssetsEffect.of({ assets, notePath }) });
    }, [assets, notePath]);

    const prevLangForEffectRef = useRef(lang);
    useEffect(() => {
      if (prevLangForEffectRef.current === lang) return;
      prevLangForEffectRef.current = lang;
      const view = viewRef.current;
      if (!view) return;
      view.dispatch({
        effects: placeholderCompartment.current.reconfigure(placeholder(t("editor.placeholder"))),
      });
    }, [lang]);

    const prevShortcutsRef = useRef({ editorShortcuts, customShortcuts });
    useEffect(() => {
      if (
        prevShortcutsRef.current.editorShortcuts === editorShortcuts &&
        prevShortcutsRef.current.customShortcuts === customShortcuts
      ) {
        return;
      }
      prevShortcutsRef.current = { editorShortcuts, customShortcuts };
      const view = viewRef.current;
      if (!view) return;
      view.dispatch({
        effects: keymapCompartment.current.reconfigure(
          buildCustomKeymap(editorShortcuts, customShortcuts)
        ),
      });
    }, [editorShortcuts, customShortcuts]);

    const renderToolbarIcon = (id: (typeof TOOLBAR_ACTIONS)[number]["id"]) => {
      switch (id) {
        case "bold":
          return <Bold size={13} />;
        case "italic":
          return <Italic size={13} />;
        case "strike":
          return <Strikethrough size={13} />;
        case "highlight":
          return <Highlighter size={13} />;
        case "code":
          return <Code size={13} />;
        case "link":
          return <Link2 size={13} />;
      }
    };

    return (
      <div className={`editor-host mode-${mode} ${isDragOver ? "is-drag-over" : ""}`} ref={containerRef}>
        {isDragOver && (
          <div className="editor-drop-overlay">
            <span>{t("editor.dropImage")}</span>
          </div>
        )}
        {toolbar.visible && (
          <div
            className={`selection-toolbar ${toolbarFocused ? "kb-focused" : ""}`}
            style={{ left: toolbar.x, top: toolbar.y }}
            onMouseDown={(e) => e.preventDefault()}
          >
            {TOOLBAR_ACTIONS.map((act, idx) => (
              <button
                key={act.id}
                className={toolbarFocused && toolbarIdx === idx ? "kb-active" : ""}
                title={act.title}
                data-shortcut={formatShortcut(editorShortcuts[act.shortcutId]) || undefined}
                onMouseEnter={() => {
                  if (toolbarFocused) setToolbarIdx(idx);
                }}
                onClick={() => wrapSelection(act.before, act.after)}
              >
                {renderToolbarIcon(act.id)}
              </button>
            ))}
            {onExtractSelection && (
              <button
                type="button"
                title={t("extract.toolbarTitle")}
                onClick={() => {
                  const view = viewRef.current;
                  if (!view) return;
                  const { from, to } = view.state.selection.main;
                  const txt = view.state.doc.sliceString(from, to);
                  if (txt.trim()) onExtractSelection(txt);
                }}
              >
                <FileOutput size={13} />
              </button>
            )}
            {onSaveSnippet && (
              <button
                type="button"
                title={t("bookmarks.saveSnippetTitle")}
                onClick={() => {
                  const view = viewRef.current;
                  if (!view) return;
                  const { from, to } = view.state.selection.main;
                  const txt = view.state.doc.sliceString(from, to);
                  if (txt.trim()) onSaveSnippet(txt);
                }}
              >
                <BookmarkPlus size={13} />
              </button>
            )}
            <span
              className="selection-toolbar-hint"
              title={t("editor.toolbarHint")}
            >
              {toolbarFocused ? "←→ ↵" : "⌘."}
            </span>
          </div>
        )}
        {tableBar.visible && !toolbar.visible && (
          <div
            className="table-floating-toolbar"
            style={{ left: tableBar.x, top: tableBar.y }}
            onMouseDown={(e) => e.preventDefault()}
          >
            <button
              type="button"
              title={t("table.addRowBelow")}
              onClick={() => {
                const v = viewRef.current;
                if (v) {
                  insertTableRow(v, "below");
                  v.focus();
                }
              }}
            >
              <Rows2 size={13} />
              <span>+R</span>
            </button>
            <button
              type="button"
              title={t("table.deleteRow")}
              onClick={() => {
                const v = viewRef.current;
                if (v) {
                  deleteTableRow(v);
                  v.focus();
                }
              }}
            >
              <Trash2 size={12} />
              <span>R</span>
            </button>
            <button
              type="button"
              title={t("table.addColRight")}
              onClick={() => {
                const v = viewRef.current;
                if (v) {
                  insertTableColumn(v, "right");
                  v.focus();
                }
              }}
            >
              <Columns2 size={13} />
              <span>+C</span>
            </button>
            {tableBar.colCount > 1 && (
              <button
                type="button"
                title={t("table.deleteCol")}
                onClick={() => {
                  const v = viewRef.current;
                  if (v) {
                    deleteTableColumn(v);
                    v.focus();
                  }
                }}
              >
                <Trash2 size={12} />
                <span>C</span>
              </button>
            )}
            <span className="table-toolbar-sep" />
            <button
              type="button"
              className={tableBar.align === "left" ? "active" : ""}
              title={t("table.alignLeft")}
              onClick={() => {
                const v = viewRef.current;
                if (v) {
                  setTableColumnAlignment(v, "left");
                  v.focus();
                }
              }}
            >
              <AlignLeft size={13} />
            </button>
            <button
              type="button"
              className={tableBar.align === "center" ? "active" : ""}
              title={t("table.alignCenter")}
              onClick={() => {
                const v = viewRef.current;
                if (v) {
                  setTableColumnAlignment(v, "center");
                  v.focus();
                }
              }}
            >
              <AlignCenter size={13} />
            </button>
            <button
              type="button"
              className={tableBar.align === "right" ? "active" : ""}
              title={t("table.alignRight")}
              onClick={() => {
                const v = viewRef.current;
                if (v) {
                  setTableColumnAlignment(v, "right");
                  v.focus();
                }
              }}
            >
              <AlignRight size={13} />
            </button>
            <span className="table-toolbar-sep" />
            <button
              type="button"
              title={t("table.sortAsc")}
              onClick={() => {
                const v = viewRef.current;
                if (v) {
                  sortTableByColumn(v, "asc");
                  v.focus();
                }
              }}
            >
              <ArrowDownAZ size={13} />
            </button>
            <button
              type="button"
              title={t("table.sortDesc")}
              onClick={() => {
                const v = viewRef.current;
                if (v) {
                  sortTableByColumn(v, "desc");
                  v.focus();
                }
              }}
            >
              <ArrowUpZA size={13} />
            </button>
            <button
              type="button"
              title={t("table.format")}
              onClick={() => {
                const v = viewRef.current;
                if (v) {
                  formatTableAtCursor(v);
                  v.focus();
                }
              }}
            >
              <Table2 size={13} />
            </button>
          </div>
        )}
      </div>
    );
  }
));
