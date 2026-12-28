import {
  EditorState,
  Extension,
  Range,
  StateEffect,
  StateField,
  Text,
} from "@codemirror/state";
import {
  Decoration,
  DecorationSet,
  EditorView,
  ViewPlugin,
  ViewUpdate,
} from "@codemirror/view";
import { pointerSelectingField } from "./livePreview";

export const setFocusModeEffect = StateEffect.define<boolean>();

export const focusModeField = StateField.define<boolean>({
  create: () => false,
  update(value, tr) {
    for (const e of tr.effects) {
      if (e.is(setFocusModeEffect)) return e.value;
    }
    return value;
  },
});

export function estimateReadingTimeMinutes(wordCount: number, wpm = 200): number {
  if (!Number.isFinite(wordCount) || wordCount <= 0) return 0;
  return Math.max(1, Math.round(wordCount / wpm));
}

export function computeActiveParagraphLines(
  doc: Text,
  headPos: number,
  minLine = 1,
  maxLine = doc.lines
): { startLine: number; endLine: number } {
  const clamped = Math.max(0, Math.min(headPos, doc.length));
  const curLine = doc.lineAt(clamped);
  if (curLine.text.trim() === "") {
    return { startLine: curLine.number, endLine: curLine.number };
  }

  const lowerBound = Math.max(1, minLine);
  const upperBound = Math.min(doc.lines, maxLine);

  let startLine = curLine.number;
  while (startLine > lowerBound && doc.line(startLine - 1).text.trim() !== "") {
    startLine--;
  }

  let endLine = curLine.number;
  while (endLine < upperBound && doc.line(endLine + 1).text.trim() !== "") {
    endLine++;
  }

  return { startLine, endLine };
}

const dimmedLineDeco = Decoration.line({ class: "cm-focus-dimmed" });

function buildFocusDecorations(view: EditorView): DecorationSet {
  const state: EditorState = view.state;
  if (!state.field(focusModeField, false)) {
    return Decoration.none;
  }
  const doc = state.doc;
  let visMin = doc.lines;
  let visMax = 1;
  for (const { from, to } of view.visibleRanges) {
    visMin = Math.min(visMin, doc.lineAt(from).number);
    visMax = Math.max(visMax, doc.lineAt(to).number);
  }
  const { startLine, endLine } = computeActiveParagraphLines(
    doc,
    state.selection.main.head,
    visMin,
    visMax
  );
  const decos: Range<Decoration>[] = [];
  const seenLines = new Set<number>();

  for (const { from, to } of view.visibleRanges) {
    const first = doc.lineAt(from).number;
    const last = doc.lineAt(to).number;
    for (let ln = first; ln <= last; ln++) {
      if (ln >= startLine && ln <= endLine) continue;
      if (seenLines.has(ln)) continue;
      seenLines.add(ln);
      decos.push(dimmedLineDeco.range(doc.line(ln).from));
    }
  }

  return Decoration.set(decos, true);
}

function centerActiveLine(view: EditorView, smooth: boolean): void {
  view.requestMeasure({
    key: "monomd-typewriter-center",
    read(v) {
      const head = Math.max(0, Math.min(v.state.selection.main.head, v.state.doc.length));
      const coords = v.coordsAtPos(head);
      if (!coords) return null;
      const scroller = v.scrollDOM;
      const scrollerRect = scroller.getBoundingClientRect();
      if (scrollerRect.height <= 0) return null;
      const targetY = scrollerRect.top + scrollerRect.height * 0.44;
      const delta = coords.top - targetY;
      if (Math.abs(delta) < 16) return null;
      return Math.max(0, scroller.scrollTop + delta);
    },
    write(nextScrollTop, v) {
      if (nextScrollTop === null) return;
      v.scrollDOM.scrollTo({
        top: nextScrollTop,
        behavior: smooth ? "smooth" : "auto",
      });
    },
  });
}

const focusModePlugin = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    lastCenteredLine: number;

    constructor(view: EditorView) {
      this.decorations = buildFocusDecorations(view);
      this.lastCenteredLine = view.state.doc.lineAt(view.state.selection.main.head).number;
      if (view.state.field(focusModeField, false)) {
        centerActiveLine(view, false);
      }
    }

    update(update: ViewUpdate) {
      const wasActive = update.startState.field(focusModeField, false);
      const isActive = update.state.field(focusModeField, false);
      if (
        wasActive !== isActive ||
        (isActive && (update.docChanged || update.selectionSet || update.viewportChanged))
      ) {
        this.decorations = buildFocusDecorations(update.view);
      }

      const pointerSelecting = update.state.field(pointerSelectingField, false);
      if (isActive && !pointerSelecting) {
        const curLine = update.state.doc.lineAt(update.state.selection.main.head).number;
        const modeJustEnabled = !wasActive && isActive;
        const lineChanged = curLine !== this.lastCenteredLine;
        if (modeJustEnabled || lineChanged) {
          this.lastCenteredLine = curLine;
          centerActiveLine(update.view, !update.docChanged && !modeJustEnabled);
        }
      }
    }
  },
  {
    decorations: (v) => v.decorations,
  }
);

export function createFocusModeExtensions(initialEnabled = false): Extension[] {
  return [
    focusModeField.init(() => initialEnabled),
    EditorView.editorAttributes.of((view) =>
      view.state.field(focusModeField, false)
        ? { class: "cm-focus-mode-active" }
        : null
    ),
    focusModePlugin,
  ];
}
