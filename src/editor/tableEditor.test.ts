import { describe, expect, it } from "vitest";
import { EditorState } from "@codemirror/state";
import {
  deleteLiveTableColumn,
  deleteLiveTableRow,
  duplicateLiveTableRow,
  formatMarkdownTable,
  insertLiveTableColumn,
  insertLiveTableRow,
  isLiveTableColumnChecklist,
  moveLiveTableColumn,
  moveLiveTableRow,
  parseMarkdownTableAtPos,
  parseTableCellCheckbox,
  setLiveTableColumnAlignment,
  sortLiveTableByColumn,
  splitTableRow,
  toggleLiveTableColumnChecklist,
  toggleTableCellCheckbox,
  toggleTableCellCheckboxPresence,
  type LiveTableData,
} from "./tableEditor";

describe("Markdown visual table editor", () => {
  const sample = [
    "# Notes",
    "",
    "| Name | Score |",
    "| --- | ---: |",
    "| Beta | 20 |",
    "| Alpha | 5 |",
    "",
    "Footer",
  ].join("\n");

  it("parses table bounds, alignments, and cursor cell coordinates", () => {
    const state = EditorState.create({ doc: sample });
    const betaOffset = sample.indexOf("Beta");
    const parsed = parseMarkdownTableAtPos(state, betaOffset);
    expect(parsed).not.toBeNull();
    expect(parsed!.headers).toEqual(["Name", "Score"]);
    expect(parsed!.alignments).toEqual(["left", "right"]);
    expect(parsed!.rows).toEqual([
      ["Beta", "20"],
      ["Alpha", "5"],
    ]);
    expect(parsed!.cursorRow).toBe(2);
    expect(parsed!.cursorCol).toBe(0);
  });

  it("returns null outside a Markdown table", () => {
    const state = EditorState.create({ doc: sample });
    expect(parseMarkdownTableAtPos(state, 0)).toBeNull();
    expect(parseMarkdownTableAtPos(state, sample.indexOf("Footer"))).toBeNull();
  });

  it("formats Markdown tables with alignment tokens and padding", () => {
    const out = formatMarkdownTable(
      ["Item", "Qty", "Price"],
      ["left", "center", "right"],
      [
        ["Apple", "2", "3.50"],
        ["Watermelon", "12", "14.00"],
      ]
    );
    const lines = out.split("\n");
    expect(lines).toHaveLength(4);
    expect(lines[1]).toContain(":---");
    expect(lines[1]).toContain("---:");
    expect(splitTableRow(lines[2])).toEqual(["Apple", "2", "3.50"]);
  });

  it("parses and toggles interactive table cell checkboxes", () => {
    expect(parseTableCellCheckbox("[ ]")).toEqual({ checked: false, label: "" });
    expect(parseTableCellCheckbox("[x] Done")).toEqual({ checked: true, label: "Done" });
    expect(parseTableCellCheckbox("- [X] Study")).toEqual({ checked: true, label: "Study" });
    expect(parseTableCellCheckbox("Plain text")).toBeNull();

    expect(toggleTableCellCheckbox("[ ]")).toBe("[x]");
    expect(toggleTableCellCheckbox("[x] Study")).toBe("[ ] Study");
    expect(toggleTableCellCheckbox("Plain text")).toBe("Plain text");

    expect(toggleTableCellCheckboxPresence("")).toBe("[ ]");
    expect(toggleTableCellCheckboxPresence("Ingles")).toBe("[ ] Ingles");
    expect(toggleTableCellCheckboxPresence("[x] Ingles")).toBe("Ingles");
  });

  it("supports dynamic row, column, alignment, sort, and checklist mutations", () => {
    const base: LiveTableData = {
      headers: ["Objetivo", "Status"],
      alignments: ["left", "left"],
      rows: [
        ["Leitura", "Pendente"],
        ["Ingles", "Em andamento"],
      ],
    };

    const withChecklist = toggleLiveTableColumnChecklist(base, 1);
    expect(isLiveTableColumnChecklist(withChecklist, 1)).toBe(true);
    expect(withChecklist.rows).toEqual([
      ["Leitura", "[ ] Pendente"],
      ["Ingles", "[ ] Em andamento"],
    ]);

    // Adding a row auto-populates checkboxes in checklist columns
    const withNewRow = insertLiveTableRow(withChecklist, 2);
    expect(withNewRow.rows[2]).toEqual(["", "[ ]"]);

    // Removing checklist column strips checkboxes cleanly
    const stripped = toggleLiveTableColumnChecklist(withChecklist, 1);
    expect(isLiveTableColumnChecklist(stripped, 1)).toBe(false);
    expect(stripped.rows).toEqual(base.rows);

    const duped = duplicateLiveTableRow(base, 0);
    expect(duped.rows).toHaveLength(3);
    expect(duped.rows[1]).toEqual(["Leitura", "Pendente"]);

    const movedRow = moveLiveTableRow(base, 1, -1);
    expect(movedRow.rows[0][0]).toBe("Ingles");

    const deletedRow = deleteLiveTableRow(base, 0);
    expect(deletedRow.rows).toEqual([["Ingles", "Em andamento"]]);

    const addedCol = insertLiveTableColumn(base, 1, "Check");
    expect(addedCol.headers).toEqual(["Objetivo", "Check", "Status"]);
    expect(addedCol.rows[0]).toEqual(["Leitura", "", "Pendente"]);

    const movedCol = moveLiveTableColumn(addedCol, 1, 1);
    expect(movedCol.headers).toEqual(["Objetivo", "Status", "Check"]);

    const aligned = setLiveTableColumnAlignment(movedCol, 2, "center");
    expect(aligned.alignments[2]).toBe("center");

    const sorted = sortLiveTableByColumn(base, 0, "asc");
    expect(sorted.rows.map((r) => r[0])).toEqual(["Ingles", "Leitura"]);

    const deletedCol = deleteLiveTableColumn(addedCol, 1);
    expect(deletedCol.headers).toEqual(["Objetivo", "Status"]);

    // Never deletes the last remaining column
    const singleCol: LiveTableData = {
      headers: ["Only"],
      alignments: ["left"],
      rows: [["A"]],
    };
    expect(deleteLiveTableColumn(singleCol, 0).headers).toEqual(["Only"]);
  });

  it("rejects plain horizontal rules as table separators and ignores fenced code blocks", () => {
    const hrDoc = "a | b\n---\nc | d";
    const hrState = EditorState.create({ doc: hrDoc });
    expect(parseMarkdownTableAtPos(hrState, 0)).toBeNull();

    const fencedDoc = [
      "```markdown",
      "| Col A | Col B |",
      "| --- | --- |",
      "| 1 | 2 |",
      "```",
    ].join("\n");
    const fencedState = EditorState.create({ doc: fencedDoc });
    expect(parseMarkdownTableAtPos(fencedState, fencedDoc.indexOf("Col A"))).toBeNull();
  });
});
