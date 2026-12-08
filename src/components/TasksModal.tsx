import { useEffect, useMemo, useRef, useState } from "react";
import { Calendar, CheckSquare, Search, X } from "lucide-react";
import { listVaultTasks, toggleVaultTask } from "../lib/vaultApi";
import type { TaskItem } from "../types";
import { t, useLanguage } from "../i18n";

interface TasksModalProps {
  open: boolean;
  vaultPath: string;
  allTags: string[];
  onClose: () => void;
  onSelectTask: (relPath: string, line: number) => void;
  onTaskToggled: (relPath: string, updatedContent: string) => void;
}

export function TasksModal({
  open,
  vaultPath,
  allTags,
  onClose,
  onSelectTask,
  onTaskToggled,
}: TasksModalProps) {
  useLanguage();
  const [tasks, setTasks] = useState<TaskItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [statusFilter, setStatusFilter] = useState<"open" | "done" | "all">("open");
  const [search, setSearch] = useState("");
  const [folder, setFolder] = useState("");
  const [tag, setTag] = useState("");
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open || !vaultPath) return;
    let active = true;
    setLoading(true);
    listVaultTasks(vaultPath)
      .then((res) => {
        if (active) {
          setTasks(res);
          setLoading(false);
        }
      })
      .catch(() => {
        if (active) {
          setTasks([]);
          setLoading(false);
        }
      });
    setTimeout(() => inputRef.current?.focus(), 20);
    return () => {
      active = false;
    };
  }, [open, vaultPath]);

  const folders = useMemo(() => {
    const set = new Set<string>();
    for (const item of tasks) {
      if (item.folder) set.add(item.folder);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [tasks]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return tasks.filter((item) => {
      if (statusFilter === "open" && item.done) return false;
      if (statusFilter === "done" && !item.done) return false;
      if (folder && item.folder !== folder) return false;
      if (tag && !item.tags.includes(tag.toLowerCase())) return false;
      if (
        q &&
        !item.text.toLowerCase().includes(q) &&
        !item.name.toLowerCase().includes(q) &&
        !item.folder.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [tasks, statusFilter, folder, tag, search]);

  const openCount = useMemo(() => tasks.filter((x) => !x.done).length, [tasks]);
  const doneCount = tasks.length - openCount;

  if (!open) return null;

  const handleToggle = async (item: TaskItem) => {
    try {
      const updated = await toggleVaultTask(vaultPath, item.path, item.line);
      setTasks((prev) =>
        prev.map((x) =>
          x.path === item.path && x.line === item.line ? { ...x, done: !x.done } : x
        )
      );
      onTaskToggled(item.path, updated);
    } catch (err) {
      console.error("Failed to toggle task:", err);
    }
  };

  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <div
        className="modal-card dataview-modal tasks-modal"
        role="dialog"
        aria-modal="true"
        aria-label={t("tasks.modalTitle")}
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
            <CheckSquare size={16} />
            <span>{t("tasks.modalTitle")}</span>
            <span className="dataview-count-badge">
              {t("tasks.summary", { open: openCount, done: doneCount })}
            </span>
          </div>
          <div className="dataview-modal-actions">
            <div className="mode-segmented mode-segmented-compact" role="group">
              <button
                type="button"
                className={statusFilter === "open" ? "active" : ""}
                onClick={() => setStatusFilter("open")}
              >
                {t("tasks.filterOpen")}
              </button>
              <button
                type="button"
                className={statusFilter === "done" ? "active" : ""}
                onClick={() => setStatusFilter("done")}
              >
                {t("tasks.filterDone")}
              </button>
              <button
                type="button"
                className={statusFilter === "all" ? "active" : ""}
                onClick={() => setStatusFilter("all")}
              >
                {t("tasks.filterAll")}
              </button>
            </div>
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
              placeholder={t("tasks.searchPlaceholder")}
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
        </div>

        <div className="tasks-list-scroll">
          {loading ? (
            <div className="dataview-empty">{t("wikilink.loading")}</div>
          ) : filtered.length === 0 ? (
            <div className="dataview-empty">{t("tasks.noResults")}</div>
          ) : (
            filtered.map((item) => (
              <div
                key={`${item.path}:${item.line}`}
                className={`task-agg-row ${item.done ? "done" : ""}`}
              >
                <input
                  type="checkbox"
                  className="cm-md-checkbox"
                  checked={item.done}
                  onChange={() => void handleToggle(item)}
                  aria-label={item.text}
                />
                <div className="task-agg-body">
                  <div className="task-agg-text">{item.text}</div>
                  <div className="task-agg-meta">
                    <button
                      type="button"
                      className="task-agg-note-btn"
                      onClick={() => {
                        onSelectTask(item.path, item.line);
                        onClose();
                      }}
                    >
                      {item.name} · L{item.line}
                    </button>
                    {item.folder && <span className="task-agg-folder">{item.folder}</span>}
                    {item.due_date && (
                      <span className="task-agg-due">
                        <Calendar size={11} />
                        <span>{item.due_date}</span>
                      </span>
                    )}
                  </div>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
