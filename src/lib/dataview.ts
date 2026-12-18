import type { NoteMeta } from "../types";

export interface DataviewFilter {
  field: string; // lowercase frontmatter key
  op: "eq" | "neq" | "contains" | "lte" | "gte" | "lt" | "gt";
  values: string[]; // OR-matched values for eq/contains, single value for comparisons
}

export interface DataviewQuery {
  tags: string[];
  folder: string | null;
  search: string | null;
  filters: DataviewFilter[];
  columns: string[] | null;
  sortBy: string;
  sortDir: "asc" | "desc";
  limit: number;
}

export interface DataviewResult {
  notes: NoteMeta[];
  columns: string[];
  totalMatched: number;
}

const PRIORITY_COLUMNS = ["status", "priority", "due", "type", "owner", "tags", "folder"];

export function parseQueryBlock(source: string): DataviewQuery {
  const query: DataviewQuery = {
    tags: [],
    folder: null,
    search: null,
    filters: [],
    columns: null,
    sortBy: "name",
    sortDir: "asc",
    limit: 100,
  };

  for (const rawLine of source.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#") || line.startsWith("//")) continue;
    const colonIdx = line.indexOf(":");
    if (colonIdx <= 0) continue;

    const key = line.slice(0, colonIdx).trim().toLowerCase();
    const val = line.slice(colonIdx + 1).trim();
    if (!val) continue;

    if (key === "tag" || key === "tags") {
      const parts = val
        .split(/[,\s]+/)
        .map((s) => s.trim().replace(/^#/, "").toLowerCase())
        .filter(Boolean);
      query.tags.push(...parts);
    } else if (key === "folder" || key === "from" || key === "path") {
      query.folder = val.replace(/^["']|["']$/g, "").replace(/^\/+|\/+$/g, "");
    } else if (key === "search" || key === "contains" || key === "text") {
      query.search = val.replace(/^["']|["']$/g, "").toLowerCase();
    } else if (key === "columns" || key === "cols" || key === "fields") {
      query.columns = val
        .split(",")
        .map((c) => c.trim().toLowerCase())
        .filter(Boolean);
    } else if (key === "sort" || key === "order") {
      const parts = val.split(/\s+/);
      query.sortBy = (parts[0] || "name").toLowerCase();
      query.sortDir = parts[1]?.toLowerCase() === "desc" ? "desc" : "asc";
    } else if (key === "limit") {
      const n = Number(val);
      if (Number.isFinite(n) && n > 0) {
        query.limit = Math.min(500, Math.floor(n));
      }
    } else {
      // Frontmatter property filter
      if (val.startsWith("<=")) {
        query.filters.push({ field: key, op: "lte", values: [val.slice(2).trim()] });
      } else if (val.startsWith(">=")) {
        query.filters.push({ field: key, op: "gte", values: [val.slice(2).trim()] });
      } else if (val.startsWith("<")) {
        query.filters.push({ field: key, op: "lt", values: [val.slice(1).trim()] });
      } else if (val.startsWith(">")) {
        query.filters.push({ field: key, op: "gt", values: [val.slice(1).trim()] });
      } else if (val.startsWith("~")) {
        const vals = val
          .slice(1)
          .split("|")
          .map((s) => s.trim().toLowerCase())
          .filter(Boolean);
        query.filters.push({ field: key, op: "contains", values: vals });
      } else if (val.startsWith("!")) {
        const vals = val
          .slice(1)
          .split("|")
          .map((s) => s.trim().toLowerCase())
          .filter(Boolean);
        query.filters.push({ field: key, op: "neq", values: vals });
      } else {
        const vals = val
          .split("|")
          .map((s) => s.trim().toLowerCase())
          .filter(Boolean);
        query.filters.push({ field: key, op: "eq", values: vals });
      }
    }
  }

  return query;
}

export function getNoteFieldValue(note: NoteMeta, field: string): string {
  const f = field.toLowerCase();
  if (f === "name" || f === "title" || f === "note") return note.name;
  if (f === "folder" || f === "path") return note.folder || "/";
  if (f === "words" || f === "word_count") return String(note.word_count);
  if (f === "tags") return note.tags.map((t) => `#${t}`).join(", ");
  const vals = note.frontmatter?.[f];
  return vals && vals.length > 0 ? vals.join(", ") : "";
}

function compareOrderedValues(actual: string, expected: string): number {
  const numA = Number(actual);
  const numB = Number(expected);
  if (actual !== "" && expected !== "" && Number.isFinite(numA) && Number.isFinite(numB)) {
    return numA - numB;
  }
  const lowA = actual.toLowerCase();
  const lowB = expected.toLowerCase();
  return lowA < lowB ? -1 : lowA > lowB ? 1 : 0;
}

function matchesFilter(note: NoteMeta, filter: DataviewFilter): boolean {
  const rawVals = (note.frontmatter?.[filter.field] || []).map((v) => v.trim().toLowerCase());
  const first = rawVals[0] || "";

  switch (filter.op) {
    case "eq":
      if (rawVals.length === 0) return false;
      return filter.values.some((target) => rawVals.some((rv) => rv === target));
    case "neq":
      if (rawVals.length === 0) return true;
      return !filter.values.some((target) => rawVals.some((rv) => rv === target));
    case "contains":
      return filter.values.some((target) => rawVals.some((rv) => rv.includes(target)));
    case "lte":
      return Boolean(first) && compareOrderedValues(first, filter.values[0]) <= 0;
    case "gte":
      return Boolean(first) && compareOrderedValues(first, filter.values[0]) >= 0;
    case "lt":
      return Boolean(first) && compareOrderedValues(first, filter.values[0]) < 0;
    case "gt":
      return Boolean(first) && compareOrderedValues(first, filter.values[0]) > 0;
    default:
      return true;
  }
}

export function collectVaultPropertyKeys(notes: NoteMeta[]): string[] {
  const counts = new Map<string, number>();
  for (const n of notes) {
    if (!n.frontmatter) continue;
    for (const k of Object.keys(n.frontmatter)) {
      const low = k.toLowerCase();
      if (low === "tags") continue;
      counts.set(low, (counts.get(low) || 0) + 1);
    }
  }
  return Array.from(counts.entries())
    .sort((a, b) => {
      const pa = PRIORITY_COLUMNS.indexOf(a[0]);
      const pb = PRIORITY_COLUMNS.indexOf(b[0]);
      if (pa !== -1 && pb !== -1) return pa - pb;
      if (pa !== -1) return -1;
      if (pb !== -1) return 1;
      return b[1] - a[1] || a[0].localeCompare(b[0]);
    })
    .map(([k]) => k);
}

export function executeDataviewQuery(
  notes: NoteMeta[],
  query: DataviewQuery
): DataviewResult {
  const matched = notes.filter((note) => {
    if (query.folder) {
      const folderLow = note.folder.toLowerCase();
      const targetLow = query.folder.toLowerCase();
      if (folderLow !== targetLow && !folderLow.startsWith(targetLow + "/")) {
        return false;
      }
    }

    if (query.tags.length > 0) {
      for (const reqTag of query.tags) {
        const has = note.tags.some(
          (nt) => nt === reqTag || nt.startsWith(reqTag + "/")
        );
        if (!has) return false;
      }
    }

    if (query.search) {
      const q = query.search;
      const inName = note.name.toLowerCase().includes(q);
      const inPath = note.path.toLowerCase().includes(q);
      const inTags = note.tags.some((tg) => tg.includes(q));
      const inFm = note.frontmatter
        ? Object.entries(note.frontmatter).some(
            ([k, vs]) => k.includes(q) || vs.some((v) => v.toLowerCase().includes(q))
          )
        : false;
      if (!inName && !inPath && !inTags && !inFm) return false;
    }

    for (const filter of query.filters) {
      if (!matchesFilter(note, filter)) return false;
    }

    return true;
  });

  const sorted = [...matched].sort((a, b) => {
    const dir = query.sortDir === "desc" ? -1 : 1;
    if (query.sortBy === "words" || query.sortBy === "word_count") {
      return (a.word_count - b.word_count) * dir;
    }
    const va = getNoteFieldValue(a, query.sortBy).toLowerCase();
    const vb = getNoteFieldValue(b, query.sortBy).toLowerCase();
    if (!va && vb) return 1;
    if (va && !vb) return -1;
    return va.localeCompare(vb, undefined, { numeric: true }) * dir;
  });

  const limited = sorted.slice(0, query.limit);

  let columns = query.columns;
  if (!columns || columns.length === 0) {
    const discovered = collectVaultPropertyKeys(limited).slice(0, 4);
    columns = [...discovered];
    if (!columns.includes("tags") && limited.some((n) => n.tags.length > 0)) {
      columns.push("tags");
    }
    if (columns.length < 2) {
      columns.push("folder");
    }
  }

  return {
    notes: limited,
    columns,
    totalMatched: matched.length,
  };
}
