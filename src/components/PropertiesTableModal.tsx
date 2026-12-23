import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  Check,
  Columns3,
  Copy,
  Plus,
  Search,
  Table2,
  X,
} from "lucide-react";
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

interface PropertyFilterRow {
  id: number;
  key: string;
  val: string;
}

const BUILTIN_COLUMNS = ["tags", "folder", "words"] as const;

export function PropertiesTableModal({
  open,
  notes,
  allTags,
  onClose,
  onSelectNote,
}: PropertiesTableModalProps) {
  useLanguage();
  const propertyKeys = useMemo(() => collectVaultPropertyKeys(notes), [notes]);
  const defaultPropKey = useMemo(() => {
    if (propertyKeys.includes("status")) return "status";
    return propertyKeys[0] || "";
  }, [propertyKeys]);

  const [search, setSearch] = useState("");
  const [folder, setFolder] = useState("");
  const [tag, setTag] = useState("");
  const [propFilters, setPropFilters] = useState<PropertyFilterRow[]>(() =>
    defaultPropKey ? [{ id: 1, key: defaultPropKey, val: "" }] : []
  );
  const [selectedColumns, setSelectedColumns] = useState<string[] | null>(null);
  const [showColumnPicker, setShowColumnPicker] = useState(false);
  const [sortBy, setSortBy] = useState("name");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("asc");
  const [selectedRowIdx, setSelectedRowIdx] = useState(0);
  const [copiedQuery, setCopiedQuery] = useState(false);
  const nextFilterIdRef = useRef(2);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const colPickerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (open) {
      setTimeout(() => inputRef.current?.focus(), 20);
      setSelectedRowIdx(0);
    } else {
      setShowColumnPicker(false);
    }
  }, [open]);

  useEffect(() => {
    if (propertyKeys.length === 0) {
      setPropFilters([]);
      return;
    }
    setPropFilters((prev) => {
      if (prev.length === 0) {
        return defaultPropKey ? [{ id: nextFilterIdRef.current++, key: defaultPropKey, val: "" }] : [];
      }
      return prev.map((f) =>
        propertyKeys.includes(f.key) ? f : { ...f, key: defaultPropKey, val: "" }
      );
    });
  }, [propertyKeys, defaultPropKey]);

  useEffect(() => {
    if (!showColumnPicker) return;
    const onDown = (e: MouseEvent) => {
      if (colPickerRef.current && !colPickerRef.current.contains(e.target as Node)) {
        setShowColumnPicker(false);
      }
    };
    window.addEventListener("mousedown", onDown);
    return () => window.removeEventListener("mousedown", onDown);
  }, [showColumnPicker]);

  const folders = useMemo(() => {
    const set = new Set<string>();
    for (const n of notes) {
      if (n.folder) set.add(n.folder);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [notes]);

  const valuesByProperty = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const key of propertyKeys) {
      const set = new Set<string>();
      for (const n of notes) {
        for (const v of n.frontmatter?.[key] || []) {
          if (v.trim()) set.add(v.trim());
        }
      }
      map.set(key, Array.from(set).sort((a, b) => a.localeCompare(b)));
    }
    return map;
  }, [notes, propertyKeys]);

  const allAvailableColumns = useMemo(() => {
    const cols = [...propertyKeys];
    for (const b of BUILTIN_COLUMNS) {
      if (!cols.includes(b)) cols.push(b);
    }
    return cols;
  }, [propertyKeys]);

  const columns = useMemo(() => {
    if (selectedColumns) {
      const valid = selectedColumns.filter((c) => allAvailableColumns.includes(c));
      if (valid.length > 0) return valid;
    }
    const base = propertyKeys.slice(0, 4);
    const cols = [...base];
    if (!cols.includes("tags")) cols.push("tags");
    if (!cols.includes("folder")) cols.push("folder");
    cols.push("words");
    return cols;
  }, [selectedColumns, allAvailableColumns, propertyKeys]);

  const activeFilters = useMemo(
    () =>
      propFilters
        .filter((f) => f.key && f.val)
        .map((f) => ({ field: f.key, op: "eq" as const, values: [f.val.toLowerCase()] })),
    [propFilters]
  );

  const result = useMemo(() => {
    return executeDataviewQuery(notes, {
      tags: tag ? [tag] : [],
      folder: folder || null,
      search: search.trim() ? search.trim().toLowerCase() : null,
      filters: activeFilters,
      columns,
      sortBy,
      sortDir,
      limit: 300,
    });
  }, [notes, tag, folder, search, activeFilters, columns, sortBy, sortDir]);

  useEffect(() => {
    setSelectedRowIdx((prev) =>
      result.notes.length === 0 ? 0 : Math.min(prev, result.notes.length - 1)
    );
  }, [result.notes.length]);

  if (!open) return null;

  const toggleSort = (col: string) => {
    if (sortBy === col) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSortBy(col);
      setSortDir("asc");
    }
  };

  const toggleColumn = (col: string) => {
    setSelectedColumns((prev) => {
      const current = prev ?? columns;
      if (current.includes(col)) {
        if (current.length <= 1) return current;
        return current.filter((c) => c !== col);
      }
      return [...current, col];
    });
  };

  const addPropertyFilter = () => {
    if (propertyKeys.length === 0) return;
    const used = new Set(propFilters.map((f) => f.key));
    const nextKey = propertyKeys.find((k) => !used.has(k)) || propertyKeys[0];
    setPropFilters((prev) => [
      ...prev,
      { id: nextFilterIdRef.current++, key: nextKey, val: "" },
    ]);
  };

  const copyQueryTimerRef = useRef<number | null>(null);
  useEffect(() => {
    return () => {
      if (copyQueryTimerRef.current !== null) {
        window.clearTimeout(copyQueryTimerRef.current);
      }
    };
  }, []);

  const handleCopyQueryBlock = () => {
    const lines: string[] = ["```query"];
    if (folder) lines.push(`folder: ${folder}`);
    if (tag) lines.push(`tag: #${tag}`);
    for (const f of propFilters) {
      if (f.key && f.val) lines.push(`${f.key}: ${f.val}`);
    }
    if (search.trim()) lines.push(`search: ${search.trim()}`);
    lines.push(`sort: ${sortBy} ${sortDir}`);
    lines.push(`columns: ${columns.filter((c) => c !== "words").join(", ")}`);
    lines.push("```");
    navigator.clipboard?.writeText(lines.join("\n"));
    setCopiedQuery(true);
    if (copyQueryTimerRef.current !== null) {
      window.clearTimeout(copyQueryTimerRef.current);
    }
    copyQueryTimerRef.current = window.setTimeout(() => {
      copyQueryTimerRef.current = null;
      setCopiedQuery(false);
    }, 1400);
  };

  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <div
        className="modal-card dataview-modal"
        role="dialog"
        aria-modal="true"
        aria-label={t("dataview.modalTitle")}
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            if (showColumnPicker) {
              setShowColumnPicker(false);
            } else {
              onClose();
            }
          } else if (e.key === "ArrowDown" && result.notes.length > 0) {
            if ((e.target as HTMLElement)?.tagName === "SELECT") return;
            e.preventDefault();
            setSelectedRowIdx((idx) => (idx + 1) % result.notes.length);
          } else if (e.key === "ArrowUp" && result.notes.length > 0) {
            if ((e.target as HTMLElement)?.tagName === "SELECT") return;
            e.preventDefault();
            setSelectedRowIdx((idx) => (idx - 1 + result.notes.length) % result.notes.length);
          } else if (e.key === "Enter" && result.notes.length > 0) {
            const tagName = (e.target as HTMLElement)?.tagName;
            if (tagName === "BUTTON" || tagName === "SELECT") return;
            e.preventDefault();
            const picked = result.notes[selectedRowIdx];
            if (picked) {
              onSelectNote(picked.path);
              onClose();
            }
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
            <div className="topbar-popover-anchor" ref={colPickerRef}>
              <button
                type="button"
                className={`dataview-copy-btn ${showColumnPicker ? "active" : ""}`}
                onClick={() => setShowColumnPicker((v) => !v)}
                aria-expanded={showColumnPicker}
                title={t("dataview.columnsTitle")}
              >
                <Columns3 size={13} />
                <span>{t("dataview.columns")}</span>
              </button>
              {showColumnPicker && (
                <div className="topbar-popover-menu dataview-col-picker" role="menu">
                  <div className="topbar-popover-header">{t("dataview.columnsTitle")}</div>
                  {allAvailableColumns.map((col) => {
                    const checked = columns.includes(col);
                    return (
                      <label key={col} className="dataview-col-option">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleColumn(col)}
                        />
                        <span>{col}</span>
                      </label>
                    );
                  })}
                </div>
              )}
            </div>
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

          {propertyKeys.length > 0 &&
            propFilters.map((filterRow) => {
              const vals = valuesByProperty.get(filterRow.key) || [];
              return (
                <div key={filterRow.id} className="dataview-prop-filter-group">
                  <select
                    className="dataview-select"
                    value={filterRow.key}
                    onChange={(e) => {
                      const nextKey = e.target.value;
                      setPropFilters((prev) =>
                        prev.map((f) =>
                          f.id === filterRow.id ? { ...f, key: nextKey, val: "" } : f
                        )
                      );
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
                    value={filterRow.val}
                    onChange={(e) => {
                      const nextVal = e.target.value;
                      setPropFilters((prev) =>
                        prev.map((f) =>
                          f.id === filterRow.id ? { ...f, val: nextVal } : f
                        )
                      );
                    }}
                    aria-label={t("dataview.filterValue")}
                  >
                    <option value="">{t("dataview.anyValue")}</option>
                    {vals.map((v) => (
                      <option key={v} value={v}>
                        {v}
                      </option>
                    ))}
                  </select>

                  {propFilters.length > 1 && (
                    <button
                      type="button"
                      className="icon-btn dataview-remove-filter-btn"
                      onClick={() =>
                        setPropFilters((prev) => prev.filter((f) => f.id !== filterRow.id))
                      }
                      aria-label={t("dataview.removeFilter")}
                      title={t("dataview.removeFilter")}
                    >
                      <X size={12} />
                    </button>
                  )}
                </div>
              );
            })}

          {propertyKeys.length > 0 && propFilters.length < 4 && (
            <button
              type="button"
              className="dataview-add-filter-btn"
              onClick={addPropertyFilter}
              title={t("dataview.addFilter")}
            >
              <Plus size={12} />
              <span>{t("dataview.addFilter")}</span>
            </button>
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
                {result.notes.map((note, idx) => (
                  <tr
                    key={note.path}
                    className={`dv-row-clickable ${idx === selectedRowIdx ? "dv-row-selected" : ""}`}
                    onMouseEnter={() => setSelectedRowIdx(idx)}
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
