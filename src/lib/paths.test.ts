import { describe, expect, it } from "vitest";
import { collectFilePaths } from "./paths";

describe("collectFilePaths", () => {
  it("lists nested notes and canvases but not folders", () => {
    const file = (path: string) => ({ name: path, path, is_dir: false, children: [] });
    const tree = [
      { name: "a", path: "a", is_dir: true, children: [file("a/Map.canvas"), file("a/x.md")] },
      file("Root.md"),
    ];
    expect(collectFilePaths(tree)).toEqual(["a/Map.canvas", "a/x.md", "Root.md"]);
  });
});
