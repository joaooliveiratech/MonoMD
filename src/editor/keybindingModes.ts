import { EditorSelection, type Extension } from "@codemirror/state";
import { keymap } from "@codemirror/view";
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

export async function loadKeymapModeExtension(
  mode: EditorKeymapMode
): Promise<Extension> {
  if (mode === "emacs") {
    return emacsKeymapExtension;
  }
  if (mode === "vim") {
    const { vim } = await import("@replit/codemirror-vim");
    return vim();
  }
  return [];
}
