import { describe, expect, it } from "vitest";
import { EditorSelection, EditorState, Text } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { codeFolding, foldEffect, unfoldEffect } from "@codemirror/language";
import {
  computeAllHeadingFoldRanges,
  computeHeadingFoldRange,
  createLivePreviewExtensions,
  detectFenceOpen,
  findEnclosingCodeBlock,
  findFrontmatterEndLine,
  getAllFoldableHeadingLines,
  getFoldedHeadingLines,
  isFenceClose,
  isLineInCachedCodeBlock,
  isTrailingBlockLine,
  mapFoldedLinesAcrossChanges,
  parseFrontmatterLines,
  pointerSelectingField,
  selectTopLevelFoldRanges,
  setPointerSelectingEffect,
  shouldRevealRange,
} from "./livePreview";
import { formatCodeBlock, highlightCodeToHtml } from "./codeUtils";
import { splitPreviewTableRow } from "./MarkdownPreview";

describe("livePreview helpers", () => {
  it("detects fenced code block open/close accurately", () => {
    expect(detectFenceOpen("```json")).toEqual({ char: "`", len: 3, lang: "json" });
    expect(detectFenceOpen("````md")).toEqual({ char: "`", len: 4, lang: "md" });
    expect(detectFenceOpen("```inline`")).toBeNull();
    expect(isFenceClose("```", "`", 3)).toBe(true);
    expect(isFenceClose("```", "`", 4)).toBe(false);
    expect(isFenceClose("``` extra", "`", 3)).toBe(false);
  });

  it("parses YAML frontmatter entries including tag lists", () => {
    const doc = Text.of([
      "---",
      "Type: Prompt",
      'Hub: "[[0 - Idez Index]]"',
      "tags:",
      "  - prompt",
      "  - idez",
      "---",
      "",
      "## Castle",
    ]);
    expect(findFrontmatterEndLine(doc)).toBe(7);
    const entries = parseFrontmatterLines([
      "Type: Prompt",
      'Hub: "[[0 - Idez Index]]"',
      "tags:",
      "  - prompt",
      "  - idez",
    ]);
    expect(entries).toEqual([
      { key: "Type", values: ["Prompt"], isList: false },
      { key: "Hub", values: ["[[0 - Idez Index]]"], isList: false },
      { key: "tags", values: ["prompt", "idez"], isList: true },
    ]);
  });

  it("computes heading fold ranges while skipping headings inside code blocks", () => {
    const doc = Text.of([
      "# Title",
      "Intro",
      "## Section A",
      "```md",
      "## Not a heading",
      "```",
      "Body A",
      "",
      "## Section B",
      "Body B",
    ]);

    const secA = computeHeadingFoldRange(doc, 3);
    expect(secA).toEqual({
      from: doc.line(3).to,
      to: doc.line(8).to,
    });

    expect(computeHeadingFoldRange(doc, 5)).toBeNull();

    const top = computeHeadingFoldRange(doc, 1);
    expect(top).toEqual({
      from: doc.line(1).to,
      to: doc.line(10).to,
    });
  });

  it("tracks folded heading line numbers across fold and unfold transactions", () => {
    let state = EditorState.create({
      doc: ["# Title", "Intro", "## A", "Body A", "## B", "Body B"].join("\n"),
      extensions: [codeFolding()],
    });

    const rangeA = computeHeadingFoldRange(state.doc, 3)!;
    const rangeB = computeHeadingFoldRange(state.doc, 5)!;
    state = state.update({ effects: [foldEffect.of(rangeA), foldEffect.of(rangeB)] }).state;
    expect(getFoldedHeadingLines(state)).toEqual([3, 5]);

    state = state.update({ effects: [unfoldEffect.of(rangeA)] }).state;
    expect(getFoldedHeadingLines(state)).toEqual([5]);
  });

  it("formats JSON and YAML code blocks and highlights YAML tokens", () => {
    expect(formatCodeBlock('{"a":1,"b":[2,3]}', "json")).toBe(
      '{\n  "a": 1,\n  "b": [\n    2,\n    3\n  ]\n}'
    );
    expect(formatCodeBlock("version:1\n  name:   test  ", "yaml")).toBe(
      "version: 1\n  name:   test"
    );
    const html = highlightCodeToHtml("version: 1", "yaml");
    expect(html).toContain('class="tok-prop"');
    expect(html).toContain('class="tok-number"');
  });

  it("reveals syntax only on collapsed caret and never during drag or range selection", () => {
    let state = EditorState.create({
      doc: "Hello **world** and more",
      extensions: [pointerSelectingField],
      selection: EditorSelection.cursor(8),
    });

    expect(shouldRevealRange(state, 6, 15)).toBe(true);
    expect(shouldRevealRange(state, 0, 5)).toBe(false);

    state = state.update({
      selection: EditorSelection.range(0, 15),
    }).state;
    expect(shouldRevealRange(state, 6, 15)).toBe(false);

    state = state.update({
      selection: EditorSelection.cursor(8),
      effects: setPointerSelectingEffect.of(true),
    }).state;
    expect(shouldRevealRange(state, 6, 15)).toBe(false);

    state = state.update({
      effects: setPointerSelectingEffect.of(false),
    }).state;
    expect(shouldRevealRange(state, 6, 15)).toBe(true);
  });

  it("detects enclosing code blocks and trailing blocks at EOF", () => {
    const docAtEof = Text.of(["p2p", "", "```json", '{"a": 1}', "```"]);
    expect(findEnclosingCodeBlock(docAtEof, 1)).toBeNull();
    expect(findEnclosingCodeBlock(docAtEof, 3)).toEqual({ openLine: 3, closeLine: 5 });
    expect(findEnclosingCodeBlock(docAtEof, 4)).toEqual({ openLine: 3, closeLine: 5 });
    expect(findEnclosingCodeBlock(docAtEof, 5)).toEqual({ openLine: 3, closeLine: 5 });
    expect(isTrailingBlockLine(docAtEof)).toBe(true);

    const docWithTrailingLine = Text.of(["```json", '{"a": 1}', "```", ""]);
    expect(isTrailingBlockLine(docWithTrailingLine)).toBe(false);
  });

  it("computes all foldable heading ranges and resolves top-level vs nested folds", () => {
    const doc = Text.of([
      "## Codes",
      "### 1Password",
      "secret1",
      "### Doc",
      "doc body",
      "## Castle",
      "castle body",
      "## Empty",
    ]);

    expect(getAllFoldableHeadingLines(doc)).toEqual([1, 2, 4, 6]);
    const all = computeAllHeadingFoldRanges(doc);
    expect(all.get(1)).toEqual({ from: doc.line(1).to, to: doc.line(5).to });
    expect(all.get(2)).toEqual({ from: doc.line(2).to, to: doc.line(3).to });
    expect(all.get(4)).toEqual({ from: doc.line(4).to, to: doc.line(5).to });
    expect(all.get(6)).toEqual({ from: doc.line(6).to, to: doc.line(7).to });
    expect(all.has(8)).toBe(false);

    expect(selectTopLevelFoldRanges(doc, [1, 2, 4, 6])).toEqual([
      { from: doc.line(1).to, to: doc.line(5).to },
      { from: doc.line(6).to, to: doc.line(7).to },
    ]);

    expect(selectTopLevelFoldRanges(doc, [2, 4, 6])).toEqual([
      { from: doc.line(2).to, to: doc.line(3).to },
      { from: doc.line(4).to, to: doc.line(5).to },
      { from: doc.line(6).to, to: doc.line(7).to },
    ]);
  });

  it("maps folded heading lines accurately when lines are inserted or deleted above them", () => {
    let state = EditorState.create({
      doc: ["Intro", "## Codes", "body", "### Doc", "more", "## Castle", "end"].join("\n"),
    });
    const initialFolded = [2, 4, 6];

    const tr = state.update({ changes: { from: 0, to: 0, insert: "Line 1\nLine 2\n" } });
    const mapped = mapFoldedLinesAcrossChanges(initialFolded, state.doc, tr.changes, tr.state.doc);
    expect(mapped).toEqual([4, 6, 8]);

    state = tr.state;
    const docHeadingLine = state.doc.line(6);
    const trDel = state.update({
      changes: { from: docHeadingLine.from, to: docHeadingLine.to + 1, insert: "" },
    });
    const mappedAfterDel = mapFoldedLinesAcrossChanges(
      mapped,
      state.doc,
      trDel.changes,
      trDel.state.doc
    );
    expect(mappedAfterDel).toEqual([4, 7]);
  });

  it("uses cached fence spans for fast O(log F) code block detection and fast-maps prose edits", () => {
    let state = EditorState.create({
      doc: ["# Title", "hello", "```json", '{"a": 1}', "```", "footer"].join("\n"),
      extensions: createLivePreviewExtensions("live", new Set()),
    });

    expect(isLineInCachedCodeBlock(state, 2)).toBe(false);
    expect(isLineInCachedCodeBlock(state, 3)).toBe(true);
    expect(isLineInCachedCodeBlock(state, 4)).toBe(true);
    expect(isLineInCachedCodeBlock(state, 5)).toBe(true);
    expect(isLineInCachedCodeBlock(state, 6)).toBe(false);

    const line2 = state.doc.line(2);
    state = state.update({ changes: { from: line2.to, to: line2.to, insert: " world" } }).state;
    expect(isLineInCachedCodeBlock(state, 4)).toBe(true);
    expect(isLineInCachedCodeBlock(state, 6)).toBe(false);

    const line2After = state.doc.line(2);
    state = state.update({
      changes: { from: line2After.to, to: line2After.to, insert: "\nnew prose\nmore prose" },
    }).state;
    expect(isLineInCachedCodeBlock(state, 4)).toBe(false);
    expect(isLineInCachedCodeBlock(state, 5)).toBe(true);
    expect(isLineInCachedCodeBlock(state, 6)).toBe(true);
    expect(isLineInCachedCodeBlock(state, 7)).toBe(true);
    expect(isLineInCachedCodeBlock(state, 8)).toBe(false);
  });

  it("splits preview table rows while preserving escaped pipes", () => {
    expect(splitPreviewTableRow("| A | B \\| C | D |")).toEqual(["A", "B | C", "D"]);
    expect(splitPreviewTableRow("| a\\|b | c |")).toEqual(["a|b", "c"]);
  });

  it("keeps frontmatter and table rendered as widgets in live mode even when cursor is inside them", () => {
    const doc = [
      "---",
      "Type: Prompt",
      "---",
      "",
      "| A | B |",
      "| --- | --- |",
      "| [ ] Task | Val |",
    ].join("\n");

    const state = EditorState.create({
      doc,
      selection: EditorSelection.cursor(0),
      extensions: createLivePreviewExtensions("live", new Set()),
    });

    const decoSources = state.facet(EditorView.decorations);
    let blockWidgetCount = 0;
    for (const src of decoSources) {
      if (typeof src !== "function") {
        src.between(0, doc.length, (_from, _to, val) => {
          if (val.spec.block && val.spec.widget) blockWidgetCount++;
        });
      }
    }
    // Both frontmatter (even with cursor at pos 0) and table remain rendered
    expect(blockWidgetCount).toBe(2);
  });
});
