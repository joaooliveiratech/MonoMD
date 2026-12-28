import { EditorSelection, type Extension } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import {
  cursorCharBackward,
  cursorCharForward,
  cursorGroupLeft,
  cursorGroupRight,
  cursorLineBoundaryBackward,
  cursorLineBoundaryForward,
  cursorLineDown,
  cursorLineUp,
  cursorPageDown,
  cursorPageUp,
  deleteCharForward,
  deleteGroupForward,
  deleteToLineEnd,
} from "@codemirror/commands";

export type EditorKeymapMode = "default" | "vim" | "emacs";
export type VimModeLabel = "NORMAL" | "INSERT" | "VISUAL" | "V-LINE" | "V-BLOCK" | "REPLACE";

const emacsKeymapExtension: Extension = keymap.of([
  { key: "Ctrl-a", run: cursorLineBoundaryBackward },
  { key: "Ctrl-e", run: cursorLineBoundaryForward },
  { key: "Ctrl-f", run: cursorCharForward },
  { key: "Ctrl-b", run: cursorCharBackward },
  { key: "Ctrl-n", run: cursorLineDown },
  { key: "Ctrl-p", run: cursorLineUp },
  { key: "Ctrl-d", run: deleteCharForward },
  { key: "Ctrl-k", run: deleteToLineEnd },
  { key: "Ctrl-v", run: cursorPageDown },
  { key: "Alt-v", run: cursorPageUp },
  { key: "Alt-f", run: cursorGroupRight },
  { key: "Alt-b", run: cursorGroupLeft },
  { key: "Alt-d", run: deleteGroupForward },
  {
    key: "Ctrl-g",
    run: (view) => {
      const head = view.state.selection.main.head;
      view.dispatch({ selection: EditorSelection.cursor(head) });
      return true;
    },
  },
]);

export interface LoadedKeymapMode {
  extension: Extension;
  initialVimMode: VimModeLabel | null;
}

interface VimInternalState {
  insertMode?: boolean;
  visualMode?: boolean;
  visualLine?: boolean;
  visualBlock?: boolean;
  mode?: string;
}

export async function loadKeymapModeExtension(
  mode: EditorKeymapMode,
  onVimModeChange?: (label: VimModeLabel | null) => void
): Promise<LoadedKeymapMode> {
  if (mode === "emacs") {
    return { extension: emacsKeymapExtension, initialVimMode: null };
  }
  if (mode === "vim") {
    const { vim, getCM } = await import("@replit/codemirror-vim");
    let lastLabel: VimModeLabel | null = null;
    const detectMode = (view: EditorView) => {
      if (!onVimModeChange || !view.hasFocus) return;
      const cm = getCM(view);
      const vimState = cm?.state?.vim as VimInternalState | undefined;
      let next: VimModeLabel = "NORMAL";
      if (vimState) {
        if (vimState.mode === "replace") next = "REPLACE";
        else if (vimState.insertMode) next = "INSERT";
        else if (vimState.visualBlock) next = "V-BLOCK";
        else if (vimState.visualLine) next = "V-LINE";
        else if (vimState.visualMode) next = "VISUAL";
      }
      if (next !== lastLabel) {
        lastLabel = next;
        onVimModeChange(next);
      }
    };
    return {
      initialVimMode: "NORMAL",
      extension: [
        vim(),
        EditorView.updateListener.of((update) => {
          detectMode(update.view);
        }),
      ],
    };
  }
  return { extension: [], initialVimMode: null };
}
