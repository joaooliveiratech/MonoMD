import { describe, expect, it, vi } from "vitest";
import {
  commitPendingSave,
  conflictCopyPath,
  createOrderedSaver,
  createPendingSave,
  NoteConflictError,
  type PendingSave,
} from "./saveQueue";

const note = (content: string, base?: string): PendingSave => ({
  vaultPath: "/v",
  relPath: "a.md",
  content,
  base,
});
const written = (mtime_ms: number) => ({ mtime_ms, conflicting_content: null });

describe("createOrderedSaver", () => {
  it("writes the newest content last even when the first save is slower", async () => {
    const order: string[] = [];
    let releaseFirst = () => {};
    const save = createOrderedSaver(async ({ content }) => {
      if (content === "old") {
        await new Promise<void>((resolve) => {
          releaseFirst = resolve;
        });
      }
      order.push(content);
      return written(1);
    });
    const first = save(note("old"));
    const second = save(note("new"));
    await Promise.resolve();
    await Promise.resolve();
    releaseFirst();
    await Promise.all([first, second]);
    expect(order).toEqual(["old", "new"]);
  });

  it("keeps saving after a failed save", async () => {
    const save = createOrderedSaver(async ({ content }) => {
      if (content === "bad") throw new Error("disk full");
      return written(7);
    });
    await expect(save(note("bad"))).rejects.toThrow("disk full");
    await expect(save(note("good"))).resolves.toBe(7);
  });
});

describe("commitPendingSave", () => {
  const entry: PendingSave = { vaultPath: "/v", relPath: "a.md", content: "text" };

  it("keeps the edit pending when the save fails", async () => {
    const slot = { current: entry as PendingSave | null };
    await expect(
      commitPendingSave(slot, async () => {
        throw new Error("disk full");
      })
    ).rejects.toThrow("disk full");
    expect(slot.current).toBe(entry);
  });

  it("does not drop an edit made while the save was running", async () => {
    const newer: PendingSave = { ...entry, content: "newer" };
    const slot = { current: entry as PendingSave | null };
    await commitPendingSave(slot, async () => {
      slot.current = newer;
      return 5;
    });
    expect(slot.current).toBe(newer);
  });

  it("does nothing without a pending edit", async () => {
    const save = vi.fn();
    expect(await commitPendingSave({ current: null }, save)).toBeNull();
    expect(save).not.toHaveBeenCalled();
  });
});

describe("conflict detection", () => {
  const diskBacked = (disk: { content: string }) =>
    createOrderedSaver(async (pending, expected) => {
      if (expected && !expected.includes(disk.content) && disk.content !== pending.content) {
        return { mtime_ms: 0, conflicting_content: disk.content };
      }
      disk.content = pending.content;
      return written(1);
    });

  it("refuses to overwrite a note changed elsewhere", async () => {
    const disk = { content: "edited elsewhere" };
    const save = diskBacked(disk);
    const error = await save(note("mine", "original")).catch((err) => err);
    expect(error).toBeInstanceOf(NoteConflictError);
    expect(error.diskContent).toBe("edited elsewhere");
    expect(disk.content).toBe("edited elsewhere");
  });

  it("accepts consecutive edits created from the same loaded content", async () => {
    const disk = { content: "original" };
    const save = diskBacked(disk);
    await save(note("one", "original"));
    await save(note("two", "original"));
    expect(disk.content).toBe("two");
  });

  it("keeps the first loaded content as base until the edit is saved", () => {
    const first = createPendingSave([{ current: null }], note("a"), "loaded");
    const second = createPendingSave([{ current: null }, { current: first }], note("ab"), "a");
    expect(second.base).toBe("loaded");
    expect(createPendingSave([{ current: null }], note("abc"), "ab").base).toBe("ab");
  });

  it("names conflict copies next to the note", () => {
    const date = new Date(2026, 11, 31, 9, 5, 7);
    expect(conflictCopyPath("Pasta/Nota.md", "conflito", date)).toBe(
      "Pasta/Nota (conflito 2026-12-31 09-05-07).md"
    );
    expect(conflictCopyPath("Mapa.canvas", "conflict", date)).toBe(
      "Mapa (conflict 2026-12-31 09-05-07).canvas"
    );
  });
});
