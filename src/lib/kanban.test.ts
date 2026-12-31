import { describe, expect, it } from "vitest";
import { buildNoteBoard, buildTaskBoard, listBoardProperties } from "./kanban";
import type { NoteMeta, TaskItem } from "../types";

const labels = { todo: "A fazer", doing: "Fazendo", done: "Feito" };
const note = (name: string, frontmatter: Record<string, string[]>): NoteMeta => ({
  path: `${name}.md`,
  name,
  folder: "",
  outgoing_links: [],
  tags: [],
  word_count: 0,
  frontmatter,
});
const task = (text: string, done = false, due_date: string | null = null): TaskItem => ({
  path: "a.md",
  name: "a",
  folder: "",
  line: 1,
  text,
  done,
  tags: [],
  due_date,
});

describe("note board", () => {
  it("orders known stages and merges values that differ only by case", () => {
    const board = buildNoteBoard(
      [
        note("1", { status: ["Done"] }),
        note("2", { status: ["bloqueado"] }),
        note("3", { status: ["Backlog"] }),
        note("4", { status: ["done"] }),
        note("5", {}),
      ],
      "status",
      labels
    );
    expect(board.map((c) => [c.label, c.cards.length])).toEqual([
      ["Backlog", 1],
      ["Fazendo", 0],
      ["bloqueado", 1],
      ["Done", 2],
    ]);
  });

  it("offers status first and only properties with a few repeated values", () => {
    const notes = [
      note("1", { prioridade: ["alta"], data: ["2026-01-01"], tags: ["x"], unico: ["a"] }),
      note("2", { prioridade: ["baixa"], data: ["2026-01-02"], tags: ["y"] }),
    ];
    expect(listBoardProperties(notes)).toEqual(["status", "prioridade"]);
  });
});

describe("task board", () => {
  it("splits tasks by checkbox and progress tag, soonest first", () => {
    const board = buildTaskBoard(
      [
        task("sem data"),
        task("depois", false, "2026-02-01"),
        task("antes", false, "2026-01-01"),
        task("agora #fazendo"),
        task("fim #doing", true),
      ],
      labels
    );
    expect(board.map((c) => c.cards.map((card) => card.text))).toEqual([
      ["antes", "depois", "sem data"],
      ["agora #fazendo"],
      ["fim #doing"],
    ]);
  });
});
