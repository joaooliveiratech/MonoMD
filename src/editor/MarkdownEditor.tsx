import { forwardRef, memo, useEffect, useImperativeHandle, useRef, useState } from "react";
import { Compartment, EditorSelection, EditorState } from "@codemirror/state";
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
import { languages } from "@codemirror/language-data";
import { autocompletion } from "@codemirror/autocomplete";
import { searchKeymap, selectNextOccurrence, selectSelectionMatches } from "@codemirror/search";
import { Bold, Italic, Code, Link2, Strikethrough, Highlighter } from "lucide-react";
import {
  applyFoldedHeadingLines,
  createLivePreviewExtensions,
  createVaultAutocomplete,
  exitBlockDown,
  exitCodeBlockModEnter,
  extractWikilinkAtPos,
  findEnclosingCodeBlock,
  foldAllHeadings,
  getFoldedHeadingLines,
  isTrailingBlockLine,
  setEditorModeEffect,
  setExistingNotesEffect,
  setPointerSelectingEffect,
  setVaultAssetsEffect,
  setVaultNotesEffect,
  toggleFoldAtLine,
  unfoldAllHeadings,
  unfoldPosition,
} from "./livePreview";
import { createFocusModeExtensions, setFocusModeEffect } from "./focusMode";
import { loadKeymapModeExtension, type EditorKeymapMode } from "./keybindingModes";
import { foldEffect, unfoldEffect } from "@codemirror/language";
import {
  CustomShortcutAction,
  EditorShortcutId,
  toCodeMirrorKey,
} from "../lib/settings";
import type { EditorMode, NoteMeta } from "../types";
import type { TransclusionLoader } from "../lib/transclusion";
import { t, useLanguage } from "../i18n";

export interface MarkdownEditorHandle {
  focus: () => void;
  goToLine: (line: number) => void;
  setScrollRatio: (ratio: number) => void;
  insertText: (text: string) => void;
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
  editorKeymap?: EditorKeymapMode;
  editorShortcuts: Record<EditorShortcutId, string>;
  customShortcuts: CustomShortcutAction[];
  autoFocus?: boolean;
  onChange: (next: string) => void;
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
}

interface SelectionToolbarState {
  visible: boolean;
  x: number;
  y: number;
}

const TOOLBAR_ACTIONS = [
  { id: "bold", get title() { return t("editor.tb.bold"); }, before: "**", after: "**", key: "b" },
  { id: "italic", get title() { return t("editor.tb.italic"); }, before: "*", after: "*", key: "i" },
  { id: "strike", get title() { return t("editor.tb.strike"); }, before: "~~", after: "~~", key: "s" },
  { id: "highlight", get title() { return t("editor.tb.highlight"); }, before: "==", after: "==", key: "h" },
  { id: "code", get title() { return t("editor.tb.code"); }, before: "`", after: "`", key: "c" },
  { id: "link", get title() { return t("editor.tb.link"); }, before: "[[", after: "]]", key: "l" },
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

function buildNoteKeySet(notes: NoteMeta[]): Set<string> {
  const set = new Set<string>();
  for (const n of notes) {
    set.add(n.name.toLowerCase());
    set.add(n.path.replace(/\.md$/i, "").toLowerCase());
  }
  return set;
}

function toggleWrapInView(view: EditorView, before: string, after: string): boolean {
  const { from, to } = view.state.selection.main;
  const doc = view.state.doc;
  const selected = doc.sliceString(from, to);

  // If already wrapped inside or right outside selection, unwrap cleanly
  if (
    selected.startsWith(before) &&
    selected.endsWith(after) &&
    selected.length >= before.length + after.length
  ) {
    const inner = selected.slice(before.length, selected.length - after.length);
    view.dispatch({
      changes: { from, to, insert: inner },
      selection: { anchor: from, head: from + inner.length },
    });
    return true;
  }

  if (
    from >= before.length &&
    to + after.length <= doc.length &&
    doc.sliceString(from - before.length, from) === before &&
    doc.sliceString(to, to + after.length) === after
  ) {
    view.dispatch({
      changes: { from: from - before.length, to: to + after.length, insert: selected },
      selection: { anchor: from - before.length, head: to - before.length },
    });
    return true;
  }

  view.dispatch({
    changes: { from, to, insert: `${before}${selected}${after}` },
    selection: { anchor: from + before.length, head: to + before.length },
  });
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
  const line = view.state.doc.lineAt(view.state.selection.main.head);
  const match = /^(\s*)([-*+]\s+\[[ xX]\]\s+)/.exec(line.text);
  if (match) {
    view.dispatch({
      changes: {
        from: line.from + match[1].length,
        to: line.from + match[1].length + match[2].length,
        insert: "",
      },
    });
    return true;
  }
  const indent = /^(\s*)/.exec(line.text)?.[1] || "";
  view.dispatch({
    changes: { from: line.from + indent.length, to: line.from + indent.length, insert: "- [ ] " },
    selection: { anchor: line.to + 6 },
  });
  return true;
}

function executeCustomShortcutInView(view: EditorView, action: CustomShortcutAction): boolean {
  if (action.kind === "wrap") {
    return toggleWrapInView(view, action.before, action.after);
  }
  const { from, to } = view.state.selection.main;
  const selected = view.state.doc.sliceString(from, to);
  let text = action.before.replace(/\$SELECTION/g, selected);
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

function continueMarkdownListOnEnter(view: EditorView): boolean {
  const sel = view.state.selection.main;
  if (!sel.empty) return false;
  const line = view.state.doc.lineAt(sel.head);

  // Task list: - [ ] item or - [x] item
  const taskMatch = /^(\s*)([-*+])\s+\[[ xX]\]\s+(.*)$/.exec(line.text);
  if (taskMatch && sel.head >= line.from + taskMatch[1].length + 6) {
    if (taskMatch[3].trim() === "") {
      // Clear empty task item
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

  // Unordered list: - item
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

  // Ordered list: 1. item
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
      editorKeymap = "default",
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
    const notesRef = useRef<NoteMeta[]>(notes);
    const tagsRef = useRef<string[]>(tags);
    const assetsRef = useRef<Record<string, string>>(assets);
    const foldedLinesRef = useRef<number[]>(foldedLines);
    const restoringFoldsRef = useRef(false);
    const isPointerSelectingRef = useRef(false);
    const lastEmittedContentRef = useRef<string | null>(null);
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

    const [isDragOver, setIsDragOver] = useState(false);
    const [toolbar, setToolbar] = useState<SelectionToolbarState>({
      visible: false,
      x: 0,
      y: 0,
    });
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
    notesRef.current = notes;
    tagsRef.current = tags;
    assetsRef.current = assets;
    foldedLinesRef.current = foldedLines;
    shortcutsRef.current = editorShortcuts;
    customShortcutsRef.current = customShortcuts;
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
        unfoldPosition(view, line.from);
        view.dispatch({
          selection: { anchor: line.from },
          effects: EditorView.scrollIntoView(line.from, { y: "center" }),
        });
        view.focus();
      },
      setScrollRatio(ratio: number) {
        const view = viewRef.current;
        if (!view) return;
        const el = view.scrollDOM;
        const maxScroll = Math.max(0, el.scrollHeight - el.clientHeight);
        el.scrollTop = Math.max(0, Math.min(1, ratio)) * maxScroll;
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
      foldAll() {
        if (viewRef.current) foldAllHeadings(viewRef.current);
      },
      unfoldAll() {
        if (viewRef.current) unfoldAllHeadings(viewRef.current);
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

    const scheduleToolbarMeasure = (view: EditorView) => {
      if (isPointerSelectingRef.current) return;
      const sel = view.state.selection.main;
      if (sel.empty || sel.to - sel.from <= 0) {
        setToolbarFocused(false);
        setToolbar((prev) => (prev.visible ? { ...prev, visible: false } : prev));
        return;
      }
      const startLineNo = view.state.doc.lineAt(sel.from).number;
      if (findEnclosingCodeBlock(view.state.doc, startLineNo) !== null) {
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
          setToolbar({
            visible: true,
            x: Math.max(
              16,
              Math.min(coords.left - containerRect.left, containerRect.width - 216)
            ),
            y: Math.max(8, y),
          });
        },
      });
    };

    // Quick-key handling while selection toolbar is keyboard-focused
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
          markdown({ base: markdownLanguage, codeLanguages: languages }),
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
              const mermaidEl = targetEl?.closest?.("[data-mermaid-svg]") as HTMLElement | null;
              if (mermaidEl && onOpenMermaidRef.current) {
                const svg = mermaidEl.getAttribute("data-mermaid-svg");
                const title = mermaidEl.getAttribute("data-mermaid-title") || "Diagrama Mermaid";
                if (svg) {
                  event.preventDefault();
                  onOpenMermaidRef.current(svg, title);
                  return true;
                }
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
              const linkEl = targetEl?.closest?.("[data-external-url]") as HTMLElement | null;
              if (linkEl && (event.metaKey || event.ctrlKey)) {
                const url = linkEl.getAttribute("data-external-url");
                if (url) {
                  event.preventDefault();
                  window.open(url, "_blank", "noopener,noreferrer");
                  return true;
                }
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
              if (!view.state.selection.main.empty) return false;
              const targetEl = event.target as HTMLElement | null;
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
              if (wikiEl && onLeaveWikilinkRef.current) {
                const related = event.relatedTarget as HTMLElement | null;
                if (!related || !wikiEl.contains(related)) {
                  onLeaveWikilinkRef.current();
                }
              }
              return false;
            },
            paste: (event, view) => {
              if (!onPasteImageFileRef.current) return false;
              const items = event.clipboardData?.items;
              if (!items) return false;
              const imageFiles: File[] = [];
              for (let i = 0; i < items.length; i++) {
                const item = items[i];
                if (item.kind === "file" && item.type.startsWith("image/")) {
                  const file = item.getAsFile();
                  if (file) imageFiles.push(file);
                }
              }
              if (imageFiles.length === 0) return false;
              event.preventDefault();
              void (async () => {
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
              })();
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
            dragleave: () => {
              setIsDragOver(false);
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
              })();
              return true;
            },
          }),
          EditorView.updateListener.of((update) => {
            if (update.docChanged) {
              const nextDoc = update.state.doc.toString();
              lastEmittedContentRef.current = nextDoc;
              onChangeRef.current(nextDoc);
            }
            if (
              !restoringFoldsRef.current &&
              update.transactions.some((tr) =>
                tr.effects.some((e) => e.is(foldEffect) || e.is(unfoldEffect))
              )
            ) {
              onFoldedLinesChangeRef.current(getFoldedHeadingLines(update.state));
            }
            if (update.selectionSet || update.docChanged) {
              scheduleToolbarMeasure(update.view);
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
        if (onScrollRatioChangeRef.current) {
          const el = view.scrollDOM;
          const maxScroll = el.scrollHeight - el.clientHeight;
          onScrollRatioChangeRef.current(maxScroll > 0 ? el.scrollTop / maxScroll : 0);
        }
      };

      window.addEventListener("mouseup", finishPointerSelection);
      window.addEventListener("blur", finishPointerSelection);
      view.scrollDOM.addEventListener("scroll", onScroll, { passive: true });

      if (foldedLinesRef.current.length > 0) {
        restoringFoldsRef.current = true;
        applyFoldedHeadingLines(view, foldedLinesRef.current);
        restoringFoldsRef.current = false;
      }
      if (autoFocus) {
        view.focus();
      }

      return () => {
        isPointerSelectingRef.current = false;
        window.removeEventListener("mouseup", finishPointerSelection);
        window.removeEventListener("blur", finishPointerSelection);
        view.scrollDOM.removeEventListener("scroll", onScroll);
        view.destroy();
        viewRef.current = null;
      };
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [notePath]);

    // Sync external content changes (e.g., Split View same-note sync, template insert, reload)
    useEffect(() => {
      if (content === lastEmittedContentRef.current) return;
      const view = viewRef.current;
      if (!view) return;
      const cur = view.state.doc.toString();
      if (cur !== content) {
        lastEmittedContentRef.current = content;
        const prevHead = Math.min(view.state.selection.main.head, content.length);
        view.dispatch({
          changes: { from: 0, to: cur.length, insert: content },
          selection: { anchor: prevHead },
        });
      }
    }, [content]);

    useEffect(() => {
      const view = viewRef.current;
      if (!view) return;
      let active = true;
      void loadKeymapModeExtension(editorKeymap).then((ext) => {
        if (!active || viewRef.current !== view) return;
        view.dispatch({
          effects: keymapModeCompartment.current.reconfigure(ext),
        });
      });
      return () => {
        active = false;
      };
    }, [editorKeymap, notePath]);

    useEffect(() => {
      const view = viewRef.current;
      if (!view) return;
      view.dispatch({ effects: setEditorModeEffect.of(mode) });
    }, [mode]);

    useEffect(() => {
      const view = viewRef.current;
      if (!view) return;
      view.dispatch({ effects: setFocusModeEffect.of(focusMode) });
    }, [focusMode]);

    useEffect(() => {
      const view = viewRef.current;
      if (!view) return;
      view.dispatch({
        effects: [
          setExistingNotesEffect.of(buildNoteKeySet(notes)),
          setVaultNotesEffect.of(notes),
        ],
      });
    }, [notes]);

    useEffect(() => {
      const view = viewRef.current;
      if (!view) return;
      view.dispatch({ effects: setVaultAssetsEffect.of({ assets, notePath }) });
    }, [assets, notePath]);

    useEffect(() => {
      const view = viewRef.current;
      if (!view) return;
      view.dispatch({
        effects: placeholderCompartment.current.reconfigure(placeholder(t("editor.placeholder"))),
      });
    }, [lang]);

    useEffect(() => {
      const view = viewRef.current;
      if (!view) return;
      view.dispatch({
        effects: keymapCompartment.current.reconfigure(
          buildCustomKeymap(editorShortcuts, customShortcuts)
        ),
      });
      // eslint-disable-next-line react-hooks/exhaustive-deps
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
                onMouseEnter={() => {
                  if (toolbarFocused) setToolbarIdx(idx);
                }}
                onClick={() => wrapSelection(act.before, act.after)}
              >
                {renderToolbarIcon(act.id)}
              </button>
            ))}
            <span
              className="selection-toolbar-hint"
              title={t("editor.toolbarHint")}
            >
              {toolbarFocused ? "←→ ↵" : "⌘."}
            </span>
          </div>
        )}
      </div>
    );
  }
));
