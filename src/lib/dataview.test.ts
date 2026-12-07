import { describe, expect, it } from "vitest";
import { executeDataviewQuery, parseQueryBlock } from "./dataview";
import type { NoteMeta } from "../types";

const SAMPLE_NOTES: NoteMeta[] = [
  {
    path: "Projects/MonoMD Launch.md",
    name: "MonoMD Launch",
    folder: "Projects",
    outgoing_links: [],
    tags: ["roadmap", "work/release"],
    word_count: 540,
    frontmatter: {
      status: ["active"],
      priority: ["high"],
      due: ["2026-12-15"],
    },
  },
  {
    path: "Projects/Design System.md",
    name: "Design System",
    folder: "Projects",
    outgoing_links: [],
    tags: ["design", "work/ui"],
    word_count: 310,
    frontmatter: {
      status: ["done"],
      priority: ["medium"],
      due: ["2026-11-01"],
    },
  },
  {
    path: "Notes/Reading List.md",
    name: "Reading List",
    folder: "Notes",
    outgoing_links: [],
    tags: ["books"],
    word_count: 180,
    frontmatter: {
      status: ["active"],
      priority: ["low"],
    },
  },
];

describe("dataview query engine", () => {
  it("parses tags, folder, frontmatter filters, sort, and columns", () => {
    const q = parseQueryBlock(`
      tag: #work
      folder: Projects
      status: !done
      due: <= 2026-12-31
      sort: due asc
      columns: status, priority, due
    `);
    const res = executeDataviewQuery(SAMPLE_NOTES, q);
    expect(res.totalMatched).toBe(1);
    expect(res.notes[0].name).toBe("MonoMD Launch");
    expect(res.columns).toEqual(["status", "priority", "due"]);
  });

  it("supports OR filters and sorting by word count descending", () => {
    const q = parseQueryBlock(`
      status: active | done
      sort: words desc
    `);
    const res = executeDataviewQuery(SAMPLE_NOTES, q);
    expect(res.notes.map((n) => n.name)).toEqual([
      "MonoMD Launch",
      "Design System",
      "Reading List",
    ]);
  });
});
