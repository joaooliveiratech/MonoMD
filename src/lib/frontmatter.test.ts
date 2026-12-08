import { describe, expect, it } from "vitest";
import { inferFrontmatterFieldKind, serializeFrontmatterBlock } from "./frontmatter";

describe("frontmatter helpers", () => {
  it("infers typed field kinds for tags, lists, booleans, dates, and text", () => {
    expect(inferFrontmatterFieldKind({ key: "tags", values: ["rust"], isList: true })).toBe("tags");
    expect(inferFrontmatterFieldKind({ key: "aliases", values: ["Home"], isList: false })).toBe("list");
    expect(inferFrontmatterFieldKind({ key: "published", values: ["true"], isList: false })).toBe("boolean");
    expect(inferFrontmatterFieldKind({ key: "date", values: ["2026-12-08"], isList: false })).toBe("date");
    expect(inferFrontmatterFieldKind({ key: "due", values: [""], isList: false })).toBe("date");
    expect(inferFrontmatterFieldKind({ key: "status", values: ["in-progress"], isList: false })).toBe("text");
  });

  it("serializes frontmatter entries back to valid YAML with safe quoting", () => {
    const yaml = serializeFrontmatterBlock([
      { key: "title", values: ["Nota: Teste"], isList: false },
      { key: "published", values: ["true"], isList: false },
      { key: "date", values: ["2026-12-08"], isList: false },
      { key: "tags", values: ["#rust", "tauri"], isList: true },
    ]);
    expect(yaml).toBe(
      [
        "---",
        'title: "Nota: Teste"',
        "published: true",
        "date: 2026-12-08",
        "tags: [rust, tauri]",
        "---",
      ].join("\n")
    );
  });
});
