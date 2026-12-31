import { describe, expect, it } from "vitest";
import { inferFrontmatterFieldKind, serializeFrontmatterBlock, setFrontmatterScalar } from "./frontmatter";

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

describe("setFrontmatterScalar", () => {
  it("replaces a value and leaves every other line untouched", () => {
    const content = "---\n# nota\nStatus: doing\ntags:\n  - a\n---\n# T\nstatus: corpo\n";
    expect(setFrontmatterScalar(content, "status", "done")).toBe(
      "---\n# nota\nStatus: done\ntags:\n  - a\n---\n# T\nstatus: corpo\n"
    );
  });

  it("replaces list values, inserts missing keys and creates the block", () => {
    expect(setFrontmatterScalar("---\nstatus:\n  - a\n  - b\nx: 1\n---\n", "status", "c")).toBe(
      "---\nstatus: c\nx: 1\n---\n"
    );
    expect(setFrontmatterScalar("---\r\nx: 1\r\n---\r\nT", "status", "a: b")).toBe(
      '---\r\nx: 1\r\nstatus: "a: b"\r\n---\r\nT'
    );
    expect(setFrontmatterScalar("# T\n", "status", "todo")).toBe("---\nstatus: todo\n---\n# T\n");
  });
});
