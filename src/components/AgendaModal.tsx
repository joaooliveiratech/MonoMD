import { useCallback, useEffect, useMemo, useState } from "react";
import { CalendarDays, ChevronLeft, ChevronRight, FileText, X } from "lucide-react";
import { buildMonthDays, findDailyNotes, groupTasksByDueDate } from "../lib/agenda";
import { formatLocalYmd } from "../lib/dates";
import { editTaskLine, withDueDate } from "../lib/taskLine";
import { listVaultTasks } from "../lib/vaultApi";
import type { NoteMeta, TaskItem } from "../types";
import { ModalShell } from "./ui/ModalShell";
import { dateLocale, t, useLanguage } from "../i18n";

const TASKS_PER_CELL = 3;

interface AgendaModalProps {
  vaultPath: string;
  notes: NoteMeta[];
  dailyFolder: string;
  onEditNote: (relPath: string, edit: (content: string) => string) => Promise<void>;
  onToggleTask: (task: TaskItem) => Promise<void>;
  onOpenNote: (relPath: string, line?: number) => void;
  onOpenDaily: (date: Date) => void;
  onClose: () => void;
}

const taskKey = (task: TaskItem) => `${task.path}:${task.line}`;

export function AgendaModal({
  vaultPath,
  notes,
  dailyFolder,
  onEditNote,
  onToggleTask,
  onOpenNote,
  onOpenDaily,
  onClose,
}: AgendaModalProps) {
  useLanguage();
  const todayYmd = formatLocalYmd();
  const [selected, setSelected] = useState(() => new Date());
  const [visible, setVisible] = useState(() => new Date());
  const [tasks, setTasks] = useState<TaskItem[]>([]);
  const [draggedTask, setDraggedTask] = useState<TaskItem | null>(null);
  const [dropDay, setDropDay] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const reloadTasks = useCallback(async () => {
    try {
      setTasks(await listVaultTasks(vaultPath));
    } catch (err) {
      setError(String(err));
    }
  }, [vaultPath]);

  useEffect(() => {
    void reloadTasks();
  }, [reloadTasks]);

  const year = visible.getFullYear();
  const month = visible.getMonth();
  const days = useMemo(() => buildMonthDays(year, month), [year, month]);
  const tasksByDay = useMemo(() => groupTasksByDueDate(tasks), [tasks]);
  const dailyNotes = useMemo(
    () => findDailyNotes(notes, dailyFolder, days),
    [notes, dailyFolder, days]
  );
  const overdue = useMemo(
    () =>
      tasks
        .filter((task) => !task.done && task.due_date && task.due_date < todayYmd)
        .sort((a, b) => a.due_date!.localeCompare(b.due_date!)),
    [tasks, todayYmd]
  );
  const locale = dateLocale();
  const monthLabel = useMemo(
    () =>
      new Intl.DateTimeFormat(locale, { month: "long", year: "numeric" }).format(
        new Date(year, month, 1)
      ),
    [locale, year, month]
  );
  const weekdayLabels = useMemo(() => {
    const format = new Intl.DateTimeFormat(locale, { weekday: "short" });
    return days.slice(0, 7).map((day) => format.format(day.date));
  }, [locale, days]);
  const selectedYmd = formatLocalYmd(selected);
  const selectedTasks = tasksByDay.get(selectedYmd) ?? [];
  const selectedLabel = new Intl.DateTimeFormat(locale, {
    weekday: "long",
    day: "numeric",
    month: "long",
  }).format(selected);

  const select = (date: Date) => {
    setSelected(date);
    if (date.getMonth() !== month || date.getFullYear() !== year) setVisible(date);
  };

  const run = async (work: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (err) {
      setError(String(err));
    } finally {
      await reloadTasks();
      setBusy(false);
    }
  };

  const reschedule = (task: TaskItem, ymd: string) => {
    if (task.due_date === ymd) return;
    void run(() =>
      onEditNote(task.path, (content) =>
        editTaskLine(content, task.line, task.text, (text) => withDueDate(text, ymd))
      )
    );
  };

  const onGridKeyDown = (e: React.KeyboardEvent) => {
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key];
    if (step) {
      e.preventDefault();
      select(
        new Date(selected.getFullYear(), selected.getMonth(), selected.getDate() + step)
      );
    } else if (e.key === "Enter") {
      e.preventDefault();
      onOpenDaily(selected);
      onClose();
    }
  };

  const renderTask = (task: TaskItem) => (
    <div
      key={taskKey(task)}
      className={`agenda-task ${task.done ? "done" : ""}`}
      draggable
      onDragStart={(e) => {
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData("text/plain", task.text);
        setDraggedTask(task);
      }}
      onDragEnd={() => {
        setDraggedTask(null);
        setDropDay(null);
      }}
    >
      <input
        type="checkbox"
        className="cm-md-checkbox"
        checked={task.done}
        disabled={busy}
        aria-label={task.text}
        onChange={() => void run(() => onToggleTask(task))}
      />
      <button
        type="button"
        className="agenda-task-body"
        onClick={() => {
          onOpenNote(task.path, task.line);
          onClose();
        }}
      >
        <span className="agenda-task-text">{task.text}</span>
        <span className="agenda-task-note truncate">{task.name}</span>
      </button>
    </div>
  );

  return (
    <ModalShell
      open
      onClose={onClose}
      ariaLabel={t("agenda.title")}
      cardClassName="modal-card dataview-modal agenda-modal"
    >
      <div className="dataview-modal-header">
        <div className="dataview-modal-title">
          <CalendarDays size={16} />
          <span className="agenda-month">{monthLabel}</span>
        </div>
        <div className="dataview-modal-actions">
          <button
            type="button"
            className="icon-btn"
            onClick={() => setVisible(new Date(year, month - 1, 1))}
            aria-label={t("daily.prevMonth")}
          >
            <ChevronLeft size={16} />
          </button>
          <button type="button" className="dataview-copy-btn" onClick={() => select(new Date())}>
            {t("tasks.agendaToday")}
          </button>
          <button
            type="button"
            className="icon-btn"
            onClick={() => setVisible(new Date(year, month + 1, 1))}
            aria-label={t("daily.nextMonth")}
          >
            <ChevronRight size={16} />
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
      {error && (
        <div className="sync-banner err conflict-error">
          <span>{error}</span>
        </div>
      )}
      <div className="agenda-body">
        <div className="agenda-calendar">
          <div className="agenda-weekdays">
            {weekdayLabels.map((label) => (
              <span key={label}>{label}</span>
            ))}
          </div>
          <div
            className="agenda-grid"
            role="grid"
            tabIndex={0}
            aria-label={monthLabel}
            onKeyDown={onGridKeyDown}
          >
            {days.map((day) => {
              const dayTasks = tasksByDay.get(day.ymd) ?? [];
              const classes = [
                "agenda-day",
                day.inMonth ? "" : "outside",
                day.ymd === todayYmd ? "today" : "",
                day.ymd === selectedYmd ? "selected" : "",
                day.ymd === dropDay ? "drop-target" : "",
              ];
              return (
                <div
                  key={day.ymd}
                  role="gridcell"
                  aria-selected={day.ymd === selectedYmd}
                  className={classes.filter(Boolean).join(" ")}
                  onClick={() => select(day.date)}
                  onDoubleClick={() => {
                    onOpenDaily(day.date);
                    onClose();
                  }}
                  onDragOver={(e) => {
                    if (!draggedTask) return;
                    e.preventDefault();
                    setDropDay(day.ymd);
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    if (draggedTask) reschedule(draggedTask, day.ymd);
                    setDropDay(null);
                  }}
                >
                  <div className="agenda-day-top">
                    <span className="agenda-day-number">{day.date.getDate()}</span>
                    {dailyNotes.has(day.ymd) && <FileText size={11} />}
                  </div>
                  {dayTasks.slice(0, TASKS_PER_CELL).map((task) => (
                    <div
                      key={taskKey(task)}
                      className={`agenda-chip truncate ${task.done ? "done" : ""} ${
                        !task.done && day.ymd < todayYmd ? "overdue" : ""
                      }`}
                    >
                      {task.text}
                    </div>
                  ))}
                  {dayTasks.length > TASKS_PER_CELL && (
                    <div className="agenda-more">+{dayTasks.length - TASKS_PER_CELL}</div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
        <aside className="agenda-side">
          <h3 className="agenda-side-title">{selectedLabel}</h3>
          <button
            type="button"
            className="dataview-copy-btn"
            onClick={() => {
              onOpenDaily(selected);
              onClose();
            }}
          >
            <FileText size={13} />
            <span>
              {dailyNotes.has(selectedYmd) ? t("agenda.openDaily") : t("agenda.createDaily")}
            </span>
          </button>
          {selectedTasks.length === 0 ? (
            <p className="agenda-empty">{t("agenda.noTasks")}</p>
          ) : (
            selectedTasks.map(renderTask)
          )}
          {overdue.length > 0 && (
            <>
              <h3 className="agenda-side-title overdue">
                {t("tasks.agendaOverdue")} · {overdue.length}
              </h3>
              {overdue.map(renderTask)}
            </>
          )}
          <p className="agenda-hint">{t("agenda.hint")}</p>
        </aside>
      </div>
    </ModalShell>
  );
}
