import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowDown, ArrowUp, Copy, Check, Search, Table2, X } from "lucide-react";
import {
  collectVaultPropertyKeys,
  executeDataviewQuery,
  getNoteFieldValue,
} from "../lib/dataview";
import type { NoteMeta } from "../types";
import { t, useLanguage } from "../i18n";

interface PropertiesTableModalProps {
  open: boolean;
  notes: NoteMeta[];
  allTags: string[];
  onClose: () => void;
  onSelectNote: (path: string) => void;
}

export function PropertiesTableModal({
  open,
  notes,
  allTags,
  onClose,
  onSelectNote,
}: PropertiesTableModalProps) {
  useLanguage();
  const [search, setSearch] = useState("");
  const [folder, setFolder] = useState("");
  const [tag, setTag] = useState("");
  const [propKey, setPropKey] = useState("status");
  const [propVal, setPropVal] = useState("");
  const [sortBy, setSortBy] = useState("name");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("asc");
  const [copiedQuery, setCopiedQuery] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (open) {
      setTimeout(() => inputRef.current?.focus(), 20);
    }
  }, [open]);

  const folders = useMemo(() => {
    const set = new Set<string>();
    for (const n of notes) {
      if (n.folder) set.add(n.folder);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [notes]);

  const propertyKeys = useMemo(() => collectVaultPropertyKeys(notes), [notes]);

  const propertyValues = useMemo(() => {
    if (!propKey) return [];
    const set = new Set<string>();
    for (const n of notes) {
      for (const v of n.frontmatter?.[propKey] || []) {
        if (v.trim()) set.add(v.trim());
      }
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [notes, propKey]);

  const columns = useMemo(() => {
    const base = propertyKeys.slice(0, 4);
    const cols = [...base];
    if (!cols.includes("tags")) cols.push("tags");
    if (!cols.includes("folder")) cols.push("folder");
    cols.push("words");
    return cols;
  }, [propertyKeys]);

  const result = useMemo(() => {
    return executeDataviewQuery(notes, {
      tags: tag ? [tag] : [],
      folder: folder || null,
      search: search.trim() ? search.trim().toLowerCase() : null,
      filters:
        propKey && propVal
          ? [{ field: propKey, op: "eq", values: [propVal.toLowerCase()] }]
          : [],
      columns,
      sortBy,
      sortDir,
      limit: 300,
    });
  }, [notes, tag, folder, search, propKey, propVal, columns, sortBy, sortDir]);

  if (!open) return null;

  const toggleSort = (col: string) => {
    if (sortBy === col) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSortBy(col);
      setSortDir("asc");
    }
  };

  const handleCopyQueryBlock = () => {
    const lines: string[] = ["```query"];
    if (folder) lines.push(`folder: ${folder}`);
    if (tag) lines.push(`tag: #${tag}`);
    if (propKey && propVal) lines.push(`${propKey}: ${propVal}`);
    if (search.trim()) lines.push(`search: ${search.trim()}`);
    lines.push(`sort: ${sortBy} ${sortDir}`);
    lines.push(`columns: ${columns.filter((c) => c !== "words").join(", ")}`);
    lines.push("```");
    navigator.clipboard?.writeText(lines.join("\n"));
    setCopiedQuery(true);
    setTimeout(() => setCopiedQuery(false), 1400);
  };

  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <div
        className="modal-card dataview-modal"
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            onClose();
          }
        }}
      >
        <div className="dataview-modal-header">
          <div className="dataview-modal-title">
            <Table2 size={16} />
            <span>{t("dataview.modalTitle")}</span>
            <span className="dataview-count-badge">
              {t("dataview.count", { count: result.totalMatched })}
            </span>
          </div>
          <div className="dataview-modal-actions">
            <button
              type="button"
              className="dataview-copy-btn"
              onClick={handleCopyQueryBlock}
              title={t("dataview.copyQueryTip")}
            >
              {copiedQuery ? <Check size={13} /> : <Copy size={13} />}
              <span>{copiedQuery ? t("preview.copied") : t("dataview.copyQuery")}</span>
            </button>
            <button
              type="button"
              className="icon-btn"
              onClick={onClose}
              aria-label={t("app.modal.close")}
            >
              <X size={16} />
            </button>
          </div>
        </div>

        <div className="dataview-filters">
          <div className="dataview-search-box">
            <Search size={14} />
            <input
              ref={inputRef}
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t("dataview.searchPlaceholder")}
            />
          </div>

          <select
            className="dataview-select"
            value={folder}
            onChange={(e) => setFolder(e.target.value)}
            aria-label={t("dataview.filterFolder")}
          >
            <option value="">{t("dataview.allFolders")}</option>
            {folders.map((f) => (
              <option key={f} value={f}>
                {f}
              </option>
            ))}
          </select>

          <select
            className="dataview-select"
            value={tag}
            onChange={(e) => setTag(e.target.value)}
            aria-label={t("dataview.filterTag")}
          >
            <option value="">{t("dataview.allTags")}</option>
            {allTags.map((tg) => (
              <option key={tg} value={tg}>
                #{tg}
              </option>
            ))}
          </select>

          {propertyKeys.length > 0 && (
            <>
              <select
                className="dataview-select"
                value={propKey}
                onChange={(e) => {
                  setPropKey(e.target.value);
                  setPropVal("");
                }}
                aria-label={t("dataview.filterProperty")}
              >
                {propertyKeys.map((k) => (
                  <option key={k} value={k}>
                    {k}
                  </option>
                ))}
              </select>

              <select
                className="dataview-select"
                value={propVal}
                onChange={(e) => setPropVal(e.target.value)}
                aria-label={t("dataview.filterValue")}
              >
                <option value="">{t("dataview.anyValue")}</option>
                {propertyValues.map((v) => (
                  <option key={v} value={v}>
                    {v}
                  </option>
                ))}
              </select>
            </>
          )}
        </div>

        <div className="dataview-table-scroll">
          {result.notes.length === 0 ? (
            <div className="dataview-empty">{t("dataview.noResults")}</div>
          ) : (
            <table className="cm-md-table dataview-full-table">
              <thead>
                <tr>
                  <th onClick={() => toggleSort("name")} className="dv-sortable">
                    <span>{t("dataview.colNote")}</span>
                    {sortBy === "name" &&
                      (sortDir === "asc" ? <ArrowUp size={12} /> : <ArrowDown size={12} />)}
                  </th>
                  {columns.map((col) => (
                    <th key={col} onClick={() => toggleSort(col)} className="dv-sortable">
                      <span>{col}</span>
                      {sortBy === col &&
                        (sortDir === "asc" ? <ArrowUp size={12} /> : <ArrowDown size={12} />)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {result.notes.map((note) => (
                  <tr
                    key={note.path}
                    className="dv-row-clickable"
                    onClick={() => {
                      onSelectNote(note.path);
                      onClose();
                    }}
                  >
                    <td className="dv-note-cell">{note.name}</td>
                    {columns.map((col) => {
                      if (col === "tags") {
                        return (
                          <td key={col}>
                            {note.tags.slice(0, 4).map((tg) => (
                              <span key={tg} className="cm-md-tag" style={{ marginRight: 4 }}>
                                #{tg}
                              </span>
                            ))}
                          </td>
                        );
                      }
                      const val = getNoteFieldValue(note, col);
                      if (val && (col === "status" || col === "priority")) {
                        const slug = val.toLowerCase().replace(/[^a-z0-9]/g, "");
                        return (
                          <td key={col}>
                            <span className={`dv-badge dv-${col}-${slug}`}>{val}</span>
                          </td>
                        );
                      }
                      return <td key={col}>{val || "—"}</td>;
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
}
