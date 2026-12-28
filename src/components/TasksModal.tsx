import { useEffect, useMemo, useRef, useState } from "react";
import { Calendar, CheckSquare, Repeat, Search, X } from "lucide-react";
import { listVaultTasks, toggleVaultTask } from "../lib/vaultApi";
import { extractSortedFolders } from "../lib/paths";
import { formatLocalYmd } from "../lib/dates";
import { ModalShell } from "./ui/ModalShell";
import type { TaskItem } from "../types";
import { t, useLanguage } from "../i18n";

type AgendaFilter = "all" | "overdue" | "today" | "upcoming" | "noDate";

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
  const [error, setError] = useState<string | null>(null);
  const [busyPaths, setBusyPaths] = useState<Set<string>>(() => new Set());
  const busyPathsRef = useRef<Set<string>>(new Set());
  const [statusFilter, setStatusFilter] = useState<"open" | "done" | "all">("open");
  const [agendaFilter, setAgendaFilter] = useState<AgendaFilter>("all");
  const [search, setSearch] = useState("");
  const [folder, setFolder] = useState("");
  const [tag, setTag] = useState("");
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open || !vaultPath) return;
    let active = true;
    setLoading(true);
    setError(null);
    listVaultTasks(vaultPath)
      .then((res) => {
        if (active) {
          setTasks(res);
          setLoading(false);
        }
      })
      .catch((err) => {
        if (active) {
          setTasks([]);
          setError(String(err));
          setLoading(false);
        }
      });
    const timer = window.setTimeout(() => inputRef.current?.focus(), 20);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [open, vaultPath]);

  const folders = useMemo(() => (open ? extractSortedFolders(tasks) : []), [open, tasks]);

  const { todayYmd, next7Ymd } = useMemo(() => {
    const now = new Date();
    const plus7 = new Date(now);
    plus7.setDate(plus7.getDate() + 7);
    return {
      todayYmd: formatLocalYmd(now),
      next7Ymd: formatLocalYmd(plus7),
    };
  }, [open]);

  const baseFiltered = useMemo(() => {
    if (!open) return [];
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
  }, [open, tasks, statusFilter, folder, tag, search]);

  const agendaCounts = useMemo(() => {
    let overdue = 0;
    let today = 0;
    let upcoming = 0;
    let noDate = 0;
    for (const item of baseFiltered) {
      const due = item.due_date;
      if (!due) {
        noDate += 1;
      } else if (!item.done && due < todayYmd) {
        overdue += 1;
      } else if (due === todayYmd) {
        today += 1;
      } else if (due > todayYmd && due <= next7Ymd) {
        upcoming += 1;
      }
    }
    return { all: baseFiltered.length, overdue, today, upcoming, noDate };
  }, [baseFiltered, todayYmd, next7Ymd]);

  const filtered = useMemo(() => {
    if (!open) return [];
    const matched = baseFiltered.filter((item) => {
      const due = item.due_date;
      if (agendaFilter === "overdue") return Boolean(!item.done && due && due < todayYmd);
      if (agendaFilter === "today") return due === todayYmd;
      if (agendaFilter === "upcoming") return Boolean(due && due > todayYmd && due <= next7Ymd);
      if (agendaFilter === "noDate") return !due;
      return true;
    });
    return [...matched].sort((a, b) => {
      if (a.done !== b.done) return a.done ? 1 : -1;
      const aDue = a.due_date || "";
      const bDue = b.due_date || "";
      if (aDue && bDue && aDue !== bDue) return aDue.localeCompare(bDue);
      if (aDue && !bDue) return -1;
      if (!aDue && bDue) return 1;
      const nameCmp = a.name.localeCompare(b.name);
      return nameCmp !== 0 ? nameCmp : a.line - b.line;
    });
  }, [open, baseFiltered, agendaFilter, todayYmd, next7Ymd]);

  const openCount = useMemo(
    () => (open ? tasks.filter((x) => !x.done).length : 0),
    [open, tasks]
  );
  const doneCount = open ? tasks.length - openCount : 0;

  if (!open) return null;

  const handleToggle = async (item: TaskItem) => {
    if (busyPathsRef.current.has(item.path)) return;
    busyPathsRef.current.add(item.path);
    setBusyPaths(new Set(busyPathsRef.current));
    setError(null);
    try {
      const updated = await toggleVaultTask(vaultPath, item.path, item.line);
      onTaskToggled(item.path, updated);
      if (!item.done && item.recurrence) {
        const refreshed = await listVaultTasks(vaultPath);
        setTasks(refreshed);
      } else {
        setTasks((prev) =>
          prev.map((x) =>
            x.path === item.path && x.line === item.line ? { ...x, done: !x.done } : x
          )
        );
      }
    } catch (err) {
      setError(String(err));
    } finally {
      busyPathsRef.current.delete(item.path);
      setBusyPaths(new Set(busyPathsRef.current));
    }
  };

  return (
    <ModalShell
      open={open}
      onClose={onClose}
      ariaLabel={t("tasks.modalTitle")}
      cardClassName="modal-card dataview-modal tasks-modal"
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

        <div className="tasks-agenda-bar" role="tablist">
          {(
            [
              { id: "all", label: t("tasks.agendaAll"), count: agendaCounts.all, cls: "" },
              {
                id: "overdue",
                label: t("tasks.agendaOverdue"),
                count: agendaCounts.overdue,
                cls: `overdue ${agendaCounts.overdue > 0 ? "has-items" : ""}`,
              },
              { id: "today", label: t("tasks.agendaToday"), count: agendaCounts.today, cls: "" },
              {
                id: "upcoming",
                label: t("tasks.agendaUpcoming"),
                count: agendaCounts.upcoming,
                cls: "",
              },
              { id: "noDate", label: t("tasks.agendaNoDate"), count: agendaCounts.noDate, cls: "" },
            ] as const
          ).map((chip) => (
            <button
              key={chip.id}
              type="button"
              role="tab"
              aria-selected={agendaFilter === chip.id}
              className={`tasks-agenda-chip ${chip.cls} ${agendaFilter === chip.id ? "active" : ""}`}
              onClick={() => setAgendaFilter(chip.id)}
            >
              <span>{chip.label}</span>
              <span className="tasks-agenda-count">{chip.count}</span>
            </button>
          ))}
        </div>

        <div className="tasks-list-scroll">
          {error && (
            <div className="sync-banner err" style={{ margin: "8px 12px" }}>
              <span>{error}</span>
            </div>
          )}
          {loading ? (
            <div className="dataview-empty">{t("wikilink.loading")}</div>
          ) : filtered.length === 0 ? (
            <div className="dataview-empty">{t("tasks.noResults")}</div>
          ) : (
            filtered.map((item) => {
              const dueTone =
                item.due_date && !item.done
                  ? item.due_date < todayYmd
                    ? "is-overdue"
                    : item.due_date === todayYmd
                      ? "is-today"
                      : item.due_date <= next7Ymd
                        ? "is-upcoming"
                        : ""
                  : "";
              return (
                <div
                  key={`${item.path}:${item.line}`}
                  className={`task-agg-row ${item.done ? "done" : ""}`}
                >
                  <input
                    type="checkbox"
                    className="cm-md-checkbox"
                    checked={item.done}
                    disabled={busyPaths.has(item.path)}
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
                        <span className={`task-agg-due ${dueTone}`}>
                          <Calendar size={11} />
                          <span>{item.due_date}</span>
                        </span>
                      )}
                      {item.recurrence && (
                        <span className="task-agg-recurrence" title={t("tasks.recurrenceTip")}>
                          <Repeat size={11} />
                          <span>{item.recurrence}</span>
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
    </ModalShell>
  );
}
