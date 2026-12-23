import type { EditorState } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";

export type TableAlignment = "left" | "center" | "right";

export interface ParsedMarkdownTable {
  startLine: number; // 1-based header line
  endLine: number; // 1-based last body line (or delimiter line if no body)
  from: number; // char offset of table start
  to: number; // char offset of table end
  headers: string[];
  alignments: TableAlignment[];
  rows: string[][];
  cursorRow: number; // 0 = header, 1 = delimiter, 2+ = body rows (row index = cursorRow - 2)
  cursorCol: number;
}

const DELIMITER_CELL_RE = /^\s*:?-{2,}:?\s*$/;

export function splitTableRow(line: string): string[] {
  let trimmed = line.trim();
  if (trimmed.startsWith("|")) trimmed = trimmed.slice(1);
  if (trimmed.endsWith("|")) trimmed = trimmed.slice(0, -1);
  const cells: string[] = [];
  let cur = "";
  let escaped = false;
  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i];
    if (escaped) {
      cur += ch;
      escaped = false;
      continue;
    }
    if (ch === "\\") {
      cur += ch;
      escaped = true;
      continue;
    }
    if (ch === "|") {
      cells.push(cur.trim());
      cur = "";
    } else {
      cur += ch;
    }
  }
  cells.push(cur.trim());
  return cells;
}

export function isTableDelimiterLine(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes("|") && !trimmed.includes("-")) return false;
  const cells = splitTableRow(trimmed);
  if (cells.length === 0) return false;
  return cells.every((c) => DELIMITER_CELL_RE.test(c));
}

function isTableRowLine(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed) return false;
  return trimmed.includes("|");
}

function parseAlignment(cell: string): TableAlignment {
  const t = cell.trim();
  const left = t.startsWith(":");
  const right = t.endsWith(":");
  if (left && right) return "center";
  if (right) return "right";
  return "left";
}

function alignmentToken(align: TableAlignment, width: number): string {
  const dashes = "-".repeat(Math.max(3, width));
  if (align === "center") return `:${dashes.slice(0, Math.max(3, width - 2))}:`;
  if (align === "right") return `${dashes.slice(0, Math.max(3, width - 1))}:`;
  return dashes;
}

export function formatMarkdownTable(
  headers: string[],
  alignments: TableAlignment[],
  rows: string[][]
): string {
  const colCount = Math.max(
    1,
    headers.length,
    alignments.length,
    ...rows.map((r) => r.length)
  );
  const normHeaders = Array.from({ length: colCount }, (_, i) => (headers[i] ?? "").trim());
  const normAligns: TableAlignment[] = Array.from(
    { length: colCount },
    (_, i) => alignments[i] ?? "left"
  );
  const normRows = rows.map((r) =>
    Array.from({ length: colCount }, (_, i) => (r[i] ?? "").trim())
  );

  const widths = Array.from({ length: colCount }, (_, col) => {
    let max = Math.max(3, normHeaders[col].length);
    for (const r of normRows) {
      if (r[col].length > max) max = r[col].length;
    }
    return max;
  });

  const padCell = (val: string, width: number, align: TableAlignment): string => {
    const gap = Math.max(0, width - val.length);
    if (align === "right") return `${" ".repeat(gap)}${val}`;
    if (align === "center") {
      const left = Math.floor(gap / 2);
      const right = gap - left;
      return `${" ".repeat(left)}${val}${" ".repeat(right)}`;
    }
    return `${val}${" ".repeat(gap)}`;
  };

  const headerLine = `| ${normHeaders.map((h, i) => padCell(h, widths[i], normAligns[i])).join(" | ")} |`;
  const delimLine = `| ${normAligns.map((a, i) => alignmentToken(a, widths[i])).join(" | ")} |`;
  const bodyLines = normRows.map(
    (r) => `| ${r.map((c, i) => padCell(c, widths[i], normAligns[i])).join(" | ")} |`
  );

  return [headerLine, delimLine, ...bodyLines].join("\n");
}

function getColumnIndexInLine(lineText: string, offsetInLine: number, colCount: number): number {
  let pipes = 0;
  let escaped = false;
  const leadingTrim = lineText.length - lineText.trimStart().length;
  const hasLeadingPipe = lineText.trimStart().startsWith("|");

  for (let i = leadingTrim; i < Math.min(offsetInLine, lineText.length); i++) {
    const ch = lineText[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === "\\") {
      escaped = true;
      continue;
    }
    if (ch === "|") {
      pipes++;
    }
  }
  const col = hasLeadingPipe ? Math.max(0, pipes - 1) : pipes;
  return Math.max(0, Math.min(colCount - 1, col));
}

function getCellRangesInLine(lineText: string, lineFrom: number): { from: number; to: number }[] {
  const pipePositions: number[] = [];
  let escaped = false;
  for (let i = 0; i < lineText.length; i++) {
    const ch = lineText[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === "\\") {
      escaped = true;
      continue;
    }
    if (ch === "|") pipePositions.push(i);
  }
  if (pipePositions.length < 2) {
    return [{ from: lineFrom, to: lineFrom + lineText.length }];
  }
  const ranges: { from: number; to: number }[] = [];
  for (let i = 0; i < pipePositions.length - 1; i++) {
    const rawFrom = pipePositions[i] + 1;
    const rawTo = pipePositions[i + 1];
    const slice = lineText.slice(rawFrom, rawTo);
    const trimmed = slice.trim();
    if (!trimmed) {
      const mid = rawFrom + Math.min(1, rawTo - rawFrom);
      ranges.push({ from: lineFrom + mid, to: lineFrom + mid });
    } else {
      const lead = slice.indexOf(trimmed);
      ranges.push({
        from: lineFrom + rawFrom + lead,
        to: lineFrom + rawFrom + lead + trimmed.length,
      });
    }
  }
  return ranges;
}

export function parseMarkdownTableAtPos(
  state: EditorState,
  pos: number
): ParsedMarkdownTable | null {
  const doc = state.doc;
  const curLine = doc.lineAt(pos);
  if (!isTableRowLine(curLine.text)) return null;

  let startLine = curLine.number;
  while (startLine > 1 && isTableRowLine(doc.line(startLine - 1).text)) {
    startLine--;
  }
  let endLine = curLine.number;
  while (endLine < doc.lines && isTableRowLine(doc.line(endLine + 1).text)) {
    endLine++;
  }

  if (endLine - startLine < 1) return null;
  const headerLine = doc.line(startLine);
  const delimLine = doc.line(startLine + 1);
  if (!isTableDelimiterLine(delimLine.text)) return null;

  const headers = splitTableRow(headerLine.text);
  const delimCells = splitTableRow(delimLine.text);
  const colCount = Math.max(headers.length, delimCells.length);
  if (colCount === 0) return null;

  const normHeaders = Array.from({ length: colCount }, (_, i) => headers[i] ?? "");
  const alignments = Array.from({ length: colCount }, (_, i) =>
    parseAlignment(delimCells[i] ?? "---")
  );
  const rows: string[][] = [];
  for (let ln = startLine + 2; ln <= endLine; ln++) {
    const cells = splitTableRow(doc.line(ln).text);
    rows.push(Array.from({ length: colCount }, (_, i) => cells[i] ?? ""));
  }

  const cursorRow = curLine.number - startLine;
  const cursorCol = getColumnIndexInLine(curLine.text, pos - curLine.from, colCount);

  return {
    startLine,
    endLine,
    from: headerLine.from,
    to: doc.line(endLine).to,
    headers: normHeaders,
    alignments,
    rows,
    cursorRow,
    cursorCol,
  };
}

function selectTableCell(
  view: EditorView,
  tableStartLine: number,
  targetRow: number,
  targetCol: number
): void {
  const doc = view.state.doc;
  const lineNo = Math.max(1, Math.min(doc.lines, tableStartLine + targetRow));
  const line = doc.line(lineNo);
  const ranges = getCellRangesInLine(line.text, line.from);
  const cell = ranges[Math.max(0, Math.min(ranges.length - 1, targetCol))];
  if (!cell) return;
  view.dispatch({
    selection: { anchor: cell.from, head: cell.to },
    scrollIntoView: true,
  });
}

export function navigateTableCell(view: EditorView, direction: 1 | -1): boolean {
  const pos = view.state.selection.main.head;
  const table = parseMarkdownTableAtPos(view.state, pos);
  if (!table) return false;

  const colCount = table.headers.length;
  const totalLines = table.rows.length + 2; // 0: header, 1: delim, 2..N: rows

  let nextRow = table.cursorRow;
  let nextCol = table.cursorCol + direction;

  if (nextCol >= colCount) {
    nextCol = 0;
    nextRow = nextRow === 0 ? 2 : nextRow + 1;
  } else if (nextCol < 0) {
    nextCol = colCount - 1;
    nextRow = nextRow === 2 ? 0 : nextRow - 1;
  }

  // Skip delimiter row
  if (nextRow === 1) {
    nextRow = direction > 0 ? 2 : 0;
  }

  if (nextRow < 0) {
    return true;
  }

  if (nextRow >= totalLines) {
    // Auto-append a new row when tabbing past the last cell
    const nextRows = [...table.rows, Array.from({ length: colCount }, () => "")];
    const formatted = formatMarkdownTable(table.headers, table.alignments, nextRows);
    view.dispatch({
      changes: { from: table.from, to: table.to, insert: formatted },
    });
    selectTableCell(view, table.startLine, totalLines, 0);
    return true;
  }

  selectTableCell(view, table.startLine, nextRow, nextCol);
  return true;
}

export function insertTableRow(view: EditorView, where: "above" | "below"): boolean {
  const pos = view.state.selection.main.head;
  const table = parseMarkdownTableAtPos(view.state, pos);
  if (!table) return false;

  const colCount = table.headers.length;
  const emptyRow = Array.from({ length: colCount }, () => "");
  const nextRows = [...table.rows];
  let insertIdx: number;
  if (table.cursorRow <= 1) {
    insertIdx = 0;
  } else {
    const bodyIdx = table.cursorRow - 2;
    insertIdx = where === "above" ? bodyIdx : bodyIdx + 1;
  }
  nextRows.splice(insertIdx, 0, emptyRow);

  const formatted = formatMarkdownTable(table.headers, table.alignments, nextRows);
  view.dispatch({
    changes: { from: table.from, to: table.to, insert: formatted },
  });
  selectTableCell(view, table.startLine, insertIdx + 2, 0);
  return true;
}

export function deleteTableRow(view: EditorView): boolean {
  const pos = view.state.selection.main.head;
  const table = parseMarkdownTableAtPos(view.state, pos);
  if (!table || table.cursorRow < 2 || table.rows.length === 0) return false;

  const bodyIdx = table.cursorRow - 2;
  const nextRows = table.rows.filter((_, idx) => idx !== bodyIdx);
  const formatted = formatMarkdownTable(table.headers, table.alignments, nextRows);
  view.dispatch({
    changes: { from: table.from, to: table.to, insert: formatted },
  });
  const targetRow = nextRows.length === 0 ? 0 : Math.min(bodyIdx, nextRows.length - 1) + 2;
  selectTableCell(view, table.startLine, targetRow, table.cursorCol);
  return true;
}

export function insertTableColumn(view: EditorView, where: "left" | "right"): boolean {
  const pos = view.state.selection.main.head;
  const table = parseMarkdownTableAtPos(view.state, pos);
  if (!table) return false;

  const insertCol = where === "left" ? table.cursorCol : table.cursorCol + 1;
  const nextHeaders = [...table.headers];
  nextHeaders.splice(insertCol, 0, `Col ${nextHeaders.length + 1}`);
  const nextAligns = [...table.alignments];
  nextAligns.splice(insertCol, 0, "left");
  const nextRows = table.rows.map((r) => {
    const copy = [...r];
    copy.splice(insertCol, 0, "");
    return copy;
  });

  const formatted = formatMarkdownTable(nextHeaders, nextAligns, nextRows);
  view.dispatch({
    changes: { from: table.from, to: table.to, insert: formatted },
  });
  selectTableCell(view, table.startLine, table.cursorRow === 1 ? 0 : table.cursorRow, insertCol);
  return true;
}

export function deleteTableColumn(view: EditorView): boolean {
  const pos = view.state.selection.main.head;
  const table = parseMarkdownTableAtPos(view.state, pos);
  if (!table || table.headers.length <= 1) return false;

  const col = table.cursorCol;
  const nextHeaders = table.headers.filter((_, i) => i !== col);
  const nextAligns = table.alignments.filter((_, i) => i !== col);
  const nextRows = table.rows.map((r) => r.filter((_, i) => i !== col));

  const formatted = formatMarkdownTable(nextHeaders, nextAligns, nextRows);
  view.dispatch({
    changes: { from: table.from, to: table.to, insert: formatted },
  });
  selectTableCell(
    view,
    table.startLine,
    table.cursorRow === 1 ? 0 : table.cursorRow,
    Math.min(col, nextHeaders.length - 1)
  );
  return true;
}

export function setTableColumnAlignment(
  view: EditorView,
  align: TableAlignment,
  explicitCol?: number
): boolean {
  const pos = view.state.selection.main.head;
  const table = parseMarkdownTableAtPos(view.state, pos);
  if (!table) return false;

  const col = explicitCol ?? table.cursorCol;
  if (col < 0 || col >= table.alignments.length) return false;
  const nextAligns = [...table.alignments];
  nextAligns[col] = align;

  const formatted = formatMarkdownTable(table.headers, nextAligns, table.rows);
  view.dispatch({
    changes: { from: table.from, to: table.to, insert: formatted },
  });
  return true;
}

function compareTableCellValues(a: string, b: string): number {
  const cleanA = a.replace(/[*_`~[\]]/g, "").trim();
  const cleanB = b.replace(/[*_`~[\]]/g, "").trim();
  const numA = Number(cleanA.replace(/,/g, ""));
  const numB = Number(cleanB.replace(/,/g, ""));
  if (cleanA !== "" && cleanB !== "" && !Number.isNaN(numA) && !Number.isNaN(numB)) {
    return numA - numB;
  }
  return cleanA.localeCompare(cleanB, undefined, { numeric: true, sensitivity: "base" });
}

export function sortTableByColumn(
  view: EditorView,
  direction: "asc" | "desc",
  explicitCol?: number
): boolean {
  const pos = view.state.selection.main.head;
  const table = parseMarkdownTableAtPos(view.state, pos);
  if (!table || table.rows.length < 2) return false;

  const col = explicitCol ?? table.cursorCol;
  const mult = direction === "asc" ? 1 : -1;
  const nextRows = [...table.rows].sort(
    (ra, rb) => mult * compareTableCellValues(ra[col] ?? "", rb[col] ?? "")
  );

  const formatted = formatMarkdownTable(table.headers, table.alignments, nextRows);
  view.dispatch({
    changes: { from: table.from, to: table.to, insert: formatted },
  });
  return true;
}

export function formatTableAtCursor(view: EditorView): boolean {
  const pos = view.state.selection.main.head;
  const table = parseMarkdownTableAtPos(view.state, pos);
  if (!table) return false;
  const formatted = formatMarkdownTable(table.headers, table.alignments, table.rows);
  view.dispatch({
    changes: { from: table.from, to: table.to, insert: formatted },
  });
  return true;
}

export interface LiveTableData {
  headers: string[];
  alignments: TableAlignment[];
  rows: string[][];
}

export interface TableCellCheckbox {
  checked: boolean;
  label: string;
}

const TABLE_CELL_CHECKBOX_RE = /^(?:-\s+)?\[([ xX])\](?:\s+(.*))?$/;

export function parseTableCellCheckbox(raw: string): TableCellCheckbox | null {
  const m = TABLE_CELL_CHECKBOX_RE.exec(raw.trim());
  if (!m) return null;
  return {
    checked: m[1].toLowerCase() === "x",
    label: (m[2] ?? "").trim(),
  };
}

export function toggleTableCellCheckbox(raw: string): string {
  const parsed = parseTableCellCheckbox(raw);
  if (!parsed) return raw;
  const mark = parsed.checked ? "[ ]" : "[x]";
  return parsed.label ? `${mark} ${parsed.label}` : mark;
}

export function toggleTableCellCheckboxPresence(raw: string): string {
  const parsed = parseTableCellCheckbox(raw);
  if (parsed) return parsed.label;
  const trimmed = raw.trim();
  return trimmed ? `[ ] ${trimmed}` : "[ ]";
}

function normalizeLiveTable(table: LiveTableData): LiveTableData {
  const colCount = Math.max(1, table.headers.length);
  return {
    headers: Array.from({ length: colCount }, (_, i) => table.headers[i] ?? ""),
    alignments: Array.from({ length: colCount }, (_, i) => table.alignments[i] ?? "left"),
    rows: table.rows.map((r) => Array.from({ length: colCount }, (_, i) => r[i] ?? "")),
  };
}

export function insertLiveTableRow(table: LiveTableData, index: number): LiveTableData {
  const norm = normalizeLiveTable(table);
  const clamped = Math.max(0, Math.min(norm.rows.length, index));
  const emptyRow = norm.headers.map((_, cIdx) =>
    isLiveTableColumnChecklist(norm, cIdx) ? "[ ]" : ""
  );
  const rows = [...norm.rows];
  rows.splice(clamped, 0, emptyRow);
  return { ...norm, rows };
}

export function duplicateLiveTableRow(table: LiveTableData, index: number): LiveTableData {
  const norm = normalizeLiveTable(table);
  if (index < 0 || index >= norm.rows.length) return norm;
  const rows = [...norm.rows];
  rows.splice(index + 1, 0, [...norm.rows[index]]);
  return { ...norm, rows };
}

export function deleteLiveTableRow(table: LiveTableData, index: number): LiveTableData {
  const norm = normalizeLiveTable(table);
  if (index < 0 || index >= norm.rows.length) return norm;
  return { ...norm, rows: norm.rows.filter((_, i) => i !== index) };
}

export function moveLiveTableRow(
  table: LiveTableData,
  index: number,
  delta: -1 | 1
): LiveTableData {
  const norm = normalizeLiveTable(table);
  const target = index + delta;
  if (index < 0 || index >= norm.rows.length || target < 0 || target >= norm.rows.length) {
    return norm;
  }
  const rows = [...norm.rows];
  const [moved] = rows.splice(index, 1);
  rows.splice(target, 0, moved);
  return { ...norm, rows };
}

export function insertLiveTableColumn(
  table: LiveTableData,
  index: number,
  defaultHeader: string
): LiveTableData {
  const norm = normalizeLiveTable(table);
  const clamped = Math.max(0, Math.min(norm.headers.length, index));
  const headers = [...norm.headers];
  headers.splice(clamped, 0, defaultHeader);
  const alignments = [...norm.alignments];
  alignments.splice(clamped, 0, "left");
  const rows = norm.rows.map((r) => {
    const copy = [...r];
    copy.splice(clamped, 0, "");
    return copy;
  });
  return { headers, alignments, rows };
}

export function deleteLiveTableColumn(table: LiveTableData, index: number): LiveTableData {
  const norm = normalizeLiveTable(table);
  if (norm.headers.length <= 1 || index < 0 || index >= norm.headers.length) return norm;
  return {
    headers: norm.headers.filter((_, i) => i !== index),
    alignments: norm.alignments.filter((_, i) => i !== index),
    rows: norm.rows.map((r) => r.filter((_, i) => i !== index)),
  };
}

export function moveLiveTableColumn(
  table: LiveTableData,
  index: number,
  delta: -1 | 1
): LiveTableData {
  const norm = normalizeLiveTable(table);
  const target = index + delta;
  if (
    index < 0 ||
    index >= norm.headers.length ||
    target < 0 ||
    target >= norm.headers.length
  ) {
    return norm;
  }
  const swap = <T,>(arr: T[]): T[] => {
    const copy = [...arr];
    const [moved] = copy.splice(index, 1);
    copy.splice(target, 0, moved);
    return copy;
  };
  return {
    headers: swap(norm.headers),
    alignments: swap(norm.alignments),
    rows: norm.rows.map(swap),
  };
}

export function setLiveTableColumnAlignment(
  table: LiveTableData,
  colIdx: number,
  align: TableAlignment
): LiveTableData {
  const norm = normalizeLiveTable(table);
  if (colIdx < 0 || colIdx >= norm.alignments.length) return norm;
  const alignments = [...norm.alignments];
  alignments[colIdx] = align;
  return { ...norm, alignments };
}

export function sortLiveTableByColumn(
  table: LiveTableData,
  colIdx: number,
  direction: "asc" | "desc"
): LiveTableData {
  const norm = normalizeLiveTable(table);
  if (norm.rows.length < 2 || colIdx < 0 || colIdx >= norm.headers.length) return norm;
  const mult = direction === "asc" ? 1 : -1;
  const rows = [...norm.rows].sort(
    (ra, rb) => mult * compareTableCellValues(ra[colIdx] ?? "", rb[colIdx] ?? "")
  );
  return { ...norm, rows };
}

export function isLiveTableColumnChecklist(table: LiveTableData, colIdx: number): boolean {
  if (table.rows.length === 0 || colIdx < 0 || colIdx >= table.headers.length) return false;
  return table.rows.every((r) => parseTableCellCheckbox(r[colIdx] ?? "") !== null);
}

export function toggleLiveTableColumnChecklist(
  table: LiveTableData,
  colIdx: number
): LiveTableData {
  const norm = normalizeLiveTable(table);
  if (colIdx < 0 || colIdx >= norm.headers.length) return norm;
  const allChecks = isLiveTableColumnChecklist(norm, colIdx);
  const rows = norm.rows.map((r) => {
    const copy = [...r];
    const cur = copy[colIdx] ?? "";
    const parsed = parseTableCellCheckbox(cur);
    if (allChecks) {
      copy[colIdx] = parsed ? parsed.label : cur;
    } else if (!parsed) {
      copy[colIdx] = cur.trim() ? `[ ] ${cur.trim()}` : "[ ]";
    }
    return copy;
  });
  return { ...norm, rows };
}
