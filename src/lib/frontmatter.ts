import { findFrontmatterEnd } from "../markdown/structure";

export interface FrontmatterField {
  key: string;
  values: string[];
  isList: boolean;
}

export type FrontmatterFieldKind = "tags" | "list" | "boolean" | "date" | "text";

const DATE_KEY_RE = /(?:^|[_-])(date|created|updated|due|deadline|published|start|end)(?:$|[_-])/i;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function inferFrontmatterFieldKind(field: FrontmatterField): FrontmatterFieldKind {
  const keyLow = field.key.trim().toLowerCase();
  if (keyLow === "tags" || keyLow === "tag") return "tags";
  if (field.isList || keyLow === "aliases" || keyLow === "alias") return "list";
  const val = (field.values[0] || "").trim();
  const valLow = val.toLowerCase();
  if (valLow === "true" || valLow === "false") return "boolean";
  if (ISO_DATE_RE.test(val) || (DATE_KEY_RE.test(keyLow) && (val === "" || ISO_DATE_RE.test(val)))) {
    return "date";
  }
  return "text";
}

const YAML_SPECIAL_KEYWORDS = new Set(["null", "~", "yes", "no", "on", "off"]);

function formatYamlScalar(raw: string): string {
  const val = raw.trim();
  if (!val) return '""';
  const low = val.toLowerCase();
  if (low === "true" || low === "false" || ISO_DATE_RE.test(val) || /^-?\d+(?:\.\d+)?$/.test(val)) {
    return val;
  }
  const needsQuotes =
    YAML_SPECIAL_KEYWORDS.has(low) ||
    /[:#\[\]{}&*!|>'"%@`]/.test(val) ||
    val.startsWith("-") ||
    val.startsWith("?") ||
    val.includes("\n") ||
    val.includes("\r");
  if (!needsQuotes) return val;
  return `"${val
    .replace(/\\/g, "\\\\")
    .replace(/"/g, '\\"')
    .replace(/\r/g, "\\r")
    .replace(/\n/g, "\\n")}"`;
}

export function serializeFrontmatterBlock(entries: FrontmatterField[]): string {
  const lines: string[] = ["---"];
  for (const entry of entries) {
    const key = entry.key.trim();
    if (!key) continue;
    const keyLow = key.toLowerCase();
    const isTags = keyLow === "tags" || keyLow === "tag";
    if (entry.isList || isTags) {
      const cleaned = entry.values
        .map((v) => (isTags ? v.replace(/^#/, "").trim() : v.trim()))
        .filter(Boolean);
      if (cleaned.length === 0) {
        lines.push(`${key}: []`);
      } else {
        lines.push(`${key}: [${cleaned.map(formatYamlScalar).join(", ")}]`);
      }
    } else {
      const scalar = entry.values[0] ?? "";
      lines.push(`${key}: ${formatYamlScalar(scalar)}`);
    }
  }
  lines.push("---");
  return lines.join("\n");
}

export function setFrontmatterScalar(content: string, key: string, value: string): string {
  const eol = content.includes("\r\n") ? "\r\n" : "\n";
  const lines = content.split(/\r?\n/);
  const end = findFrontmatterEnd(lines);
  const entry = `${key}: ${formatYamlScalar(value)}`;
  if (end === null) {
    return ["---", entry, "---", content].join(eol);
  }
  const wanted = key.trim().toLowerCase();
  const at = lines.findIndex(
    (line, i) =>
      i > 0 && i < end && !/^\s/.test(line) && line.split(":")[0].trim().toLowerCase() === wanted
  );
  if (at === -1) {
    lines.splice(end, 0, entry);
    return lines.join(eol);
  }
  let next = at + 1;
  while (next < end && /^\s*- |^\s+\S/.test(lines[next])) next++;
  const originalKey = lines[at].slice(0, lines[at].indexOf(":"));
  lines.splice(at, next - at, `${originalKey}: ${formatYamlScalar(value)}`);
  return lines.join(eol);
}
