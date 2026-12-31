import { describe, expect, it } from "vitest";
import { checkVaultHealth } from "./vaultHealth";
import type { GraphNode, NoteMeta } from "../types";

const note = (path: string, frontmatter?: Record<string, string[]>): NoteMeta => ({
  path,
  name: path.split("/").pop()!.replace(/\.md$/, ""),
  folder: path.split("/").slice(0, -1).join("/"),
  outgoing_links: [],
  tags: [],
  word_count: 0,
  frontmatter,
});
const node = (id: string, link_count: number, exists = true): GraphNode => ({
  id,
  label: exists ? id : id.replace("ghost:", ""),
  exists,
  link_count,
  tags: [],
});
const link = (source_path: string) => ({ source_path, source_name: source_path, line: 1, snippet: "" });

describe("checkVaultHealth", () => {
  const notes = [
    note("A.md", { aliases: ["Apelido"] }),
    note("x/B.md"),
    note("y/b.md"),
    note("Templates/T.md"),
    note("Daily/2026-01-01.md"),
    note("Alone.md"),
  ];
  const health = checkVaultHealth(
    {
      notes,
      graph_nodes: [
        node("A.md", 2),
        node("x/B.md", 1),
        node("y/b.md", 1),
        node("Templates/T.md", 0),
        node("Daily/2026-01-01.md", 0),
        node("Alone.md", 0),
        node("ghost:missing", 1, false),
        node("ghost:apelido", 1, false),
        node("ghost:board", 1, false),
        node("ghost:manual.pdf", 1, false),
        node("ghost:{{title}}", 1, false),
      ],
      backlinks: {
        "ghost:missing": [link("A.md"), link("x/B.md")],
        "ghost:apelido": [link("A.md")],
        "ghost:board": [link("A.md")],
        "ghost:manual.pdf": [link("A.md")],
        "ghost:{{title}}": [link("Templates/T.md")],
      },
    },
    ["A.md", "maps/Board.canvas", "files/Manual.pdf"],
    { templates: "Templates", daily: "Daily" }
  );

  it("reports only links that resolve to nothing", () => {
    expect(health.brokenLinks.map((l) => [l.target, l.sources.length])).toEqual([["missing", 2]]);
  });

  it("skips templates and daily notes when listing orphans", () => {
    expect(health.orphanNotes.map((n) => n.path)).toEqual(["Alone.md"]);
  });

  it("groups notes that share a name regardless of case", () => {
    expect(health.duplicateNames.map((d) => d.notes.map((n) => n.path))).toEqual([
      ["x/B.md", "y/b.md"],
    ]);
  });
});
