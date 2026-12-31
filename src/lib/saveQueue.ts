export interface PendingSave {
  vaultPath: string;
  relPath: string;
  content: string;
  base?: string;
}

export interface SaveOutcome {
  mtime_ms: number;
  conflicting_content: string | null;
}

type WriteFn = (pending: PendingSave, expected: string[] | null) => Promise<SaveOutcome>;
type SaveFn = (pending: PendingSave) => Promise<number>;
type SaveSlot = { current: PendingSave | null };

export class NoteConflictError extends Error {
  constructor(
    readonly pending: PendingSave,
    readonly diskContent: string
  ) {
    super(`Note changed on disk: ${pending.relPath}`);
    this.name = "NoteConflictError";
  }
}

export function createOrderedSaver(write: WriteFn): SaveFn {
  const lastByNote = new Map<string, Promise<unknown>>();
  const lastWritten = new Map<string, string>();
  return (pending) => {
    const key = `${pending.vaultPath}\n${pending.relPath}`;
    const previous = lastByNote.get(key) ?? Promise.resolve();
    const current = previous
      .catch(() => {})
      .then(async () => {
        const written = lastWritten.get(key);
        const expected =
          pending.base === undefined
            ? null
            : [pending.base, ...(written === undefined ? [] : [written])];
        const outcome = await write(pending, expected);
        if (outcome.conflicting_content !== null) {
          throw new NoteConflictError(pending, outcome.conflicting_content);
        }
        lastWritten.set(key, pending.content);
        return outcome.mtime_ms;
      });
    lastByNote.set(key, current);
    const release = () => {
      if (lastByNote.get(key) === current) lastByNote.delete(key);
    };
    current.then(release, release);
    return current;
  };
}

export function createPendingSave(
  slots: SaveSlot[],
  next: Omit<PendingSave, "base">,
  loadedContent: string | undefined
): PendingSave {
  const unsaved = slots
    .map((slot) => slot.current)
    .find((p) => p?.relPath === next.relPath && p.vaultPath === next.vaultPath);
  return { ...next, base: unsaved ? unsaved.base : loadedContent };
}

export async function commitPendingSave(
  slot: SaveSlot,
  save: SaveFn
): Promise<{ saved: PendingSave; mtimeMs: number } | null> {
  const pending = slot.current;
  if (!pending) return null;
  const mtimeMs = await save(pending);
  if (slot.current === pending) slot.current = null;
  return { saved: pending, mtimeMs };
}

export function conflictCopyPath(relPath: string, label: string, date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  const day = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  const time = `${pad(date.getHours())}-${pad(date.getMinutes())}-${pad(date.getSeconds())}`;
  const extension = /\.(md|canvas)$/i.exec(relPath)?.[0] ?? "";
  const stem = extension ? relPath.slice(0, -extension.length) : relPath;
  return `${stem} (${label} ${day} ${time})${extension}`;
}
