import { useCallback, useEffect, useMemo, useState } from "react";
import { Calendar, KanbanSquare, X } from "lucide-react";
import {
  buildNoteBoard,
  buildTaskBoard,
  DEFAULT_BOARD_PROPERTY,
  listBoardProperties,
  taskStage,
  type BoardColumn,
} from "../lib/kanban";
import { setFrontmatterScalar } from "../lib/frontmatter";
import { editTaskLine, isTaskInProgress, withProgressTag } from "../lib/taskLine";
import { listVaultTasks } from "../lib/vaultApi";
import type { NoteMeta, TaskItem } from "../types";
import { ModalShell } from "./ui/ModalShell";
import { t, useLanguage } from "../i18n";

const MAX_CARDS_PER_COLUMN = 150;

type NoteEdit = (relPath: string, edit: (content: string) => string) => Promise<void>;

interface KanbanModalProps {
  vaultPath: string;
  notes: NoteMeta[];
  onEditNote: NoteEdit;
  onToggleTask: (task: TaskItem) => Promise<void>;
  onOpenNote: (relPath: string, line?: number) => void;
  onClose: () => void;
}

interface BoardCard {
  key: string;
  title: string;
  subtitle: string;
  due?: string | null;
  open: () => void;
  move: (columnId: string) => Promise<void>;
}

export function KanbanModal({
  vaultPath,
  notes,
  onEditNote,
  onToggleTask,
  onOpenNote,
  onClose,
}: KanbanModalProps) {
  const language = useLanguage();
  const [source, setSource] = useState<"notes" | "tasks">("notes");
  const [property, setProperty] = useState(DEFAULT_BOARD_PROPERTY);
  const [tasks, setTasks] = useState<TaskItem[]>([]);
  const [draggedKey, setDraggedKey] = useState<string | null>(null);
  const [dropColumn, setDropColumn] = useState<string | null>(null);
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

  const labels = useMemo(
    () => ({ todo: t("kanban.todo"), doing: t("kanban.doing"), done: t("kanban.done") }),
    [language]
  );
  const properties = useMemo(() => listBoardProperties(notes), [notes]);

  const moveTask = async (task: TaskItem, stage: string) => {
    if (stage !== "done" && task.done) await onToggleTask(task);
    if (isTaskInProgress(task.text) !== (stage === "doing")) {
      await onEditNote(task.path, (content) =>
        editTaskLine(content, task.line, task.text, (text) =>
          withProgressTag(text, stage === "doing", t("kanban.doingTag"))
        )
      );
    }
    if (stage === "done" && !task.done) await onToggleTask(task);
    await reloadTasks();
  };

  const toNoteCard = (note: NoteMeta): BoardCard => ({
    key: note.path,
    title: note.name,
    subtitle: note.folder,
    due: note.frontmatter?.due?.[0],
    open: () => onOpenNote(note.path),
    move: (columnId) => {
      const label = noteColumns.find((column) => column.id === columnId)?.label ?? columnId;
      return onEditNote(note.path, (content) => setFrontmatterScalar(content, property, label));
    },
  });
  const toTaskCard = (task: TaskItem): BoardCard => ({
    key: `${task.path}:${task.line}`,
    title: task.text,
    subtitle: task.name,
    due: task.due_date,
    open: () => onOpenNote(task.path, task.line),
    move: (columnId) => (taskStage(task) === columnId ? Promise.resolve() : moveTask(task, columnId)),
  });

  const noteColumns = useMemo(
    () => buildNoteBoard(notes, property, labels),
    [notes, property, labels]
  );
  const taskColumns = useMemo(() => buildTaskBoard(tasks, labels), [tasks, labels]);
  const columns: BoardColumn<BoardCard>[] =
    source === "notes"
      ? noteColumns.map((column) => ({ ...column, cards: column.cards.map(toNoteCard) }))
      : taskColumns.map((column) => ({ ...column, cards: column.cards.map(toTaskCard) }));
  const cardCount = columns.reduce((total, column) => total + column.cards.length, 0);

  const moveCard = async (card: BoardCard, from: string, to: string) => {
    if (busy || from === to) return;
    setBusy(true);
    setError(null);
    try {
      await card.move(to);
    } catch (err) {
      setError(String(err));
      await reloadTasks();
    } finally {
      setBusy(false);
    }
  };

  const dropOn = (columnId: string) => {
    for (const column of columns) {
      const card = column.cards.find((candidate) => candidate.key === draggedKey);
      if (card) void moveCard(card, column.id, columnId);
    }
    setDraggedKey(null);
    setDropColumn(null);
  };

  const onCardKeyDown = (e: React.KeyboardEvent, card: BoardCard, columnIdx: number) => {
    if (e.key === "Enter") {
      e.preventDefault();
      card.open();
      onClose();
    } else if (e.altKey && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
      e.preventDefault();
      const target = columns[columnIdx + (e.key === "ArrowRight" ? 1 : -1)];
      if (target) void moveCard(card, columns[columnIdx].id, target.id);
    }
  };

  return (
    <ModalShell
      open
      onClose={onClose}
      ariaLabel={t("kanban.title")}
      cardClassName="modal-card dataview-modal kanban-modal"
    >
      <div className="dataview-modal-header">
        <div className="dataview-modal-title">
          <KanbanSquare size={16} />
          <span>{t("kanban.title")}</span>
          <span className="dataview-count-badge">{cardCount}</span>
        </div>
        <div className="dataview-modal-actions">
          {source === "notes" && properties.length > 1 && (
            <select
              className="dataview-select"
              value={property}
              onChange={(e) => setProperty(e.target.value)}
              aria-label={t("kanban.groupBy")}
              title={t("kanban.groupBy")}
            >
              {properties.map((key) => (
                <option key={key} value={key}>
                  {key}
                </option>
              ))}
            </select>
          )}
          <div className="mode-segmented mode-segmented-compact" role="group">
            {(["notes", "tasks"] as const).map((option) => (
              <button
                key={option}
                type="button"
                className={source === option ? "active" : ""}
                onClick={() => setSource(option)}
              >
                {option === "notes" ? t("kanban.notes") : t("kanban.tasks")}
              </button>
            ))}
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
      {error && (
        <div className="sync-banner err conflict-error">
          <span>{error}</span>
        </div>
      )}
      <div className={`kanban-board ${busy ? "busy" : ""}`}>
        {columns.map((column, columnIdx) => (
          <section
            key={column.id}
            className={`kanban-column ${dropColumn === column.id ? "drop-target" : ""}`}
            aria-label={column.label}
            onDragOver={(e) => {
              if (!draggedKey) return;
              e.preventDefault();
              setDropColumn(column.id);
            }}
            onDrop={(e) => {
              e.preventDefault();
              dropOn(column.id);
            }}
          >
            <header className="kanban-column-header">
              <span className="truncate">{column.label}</span>
              <span className="tasks-agenda-count">{column.cards.length}</span>
            </header>
            <div className="kanban-cards">
              {column.cards.slice(0, MAX_CARDS_PER_COLUMN).map((card) => (
                <div
                  key={card.key}
                  className={`kanban-card ${draggedKey === card.key ? "dragging" : ""}`}
                  role="button"
                  tabIndex={0}
                  draggable
                  onDragStart={(e) => {
                    e.dataTransfer.effectAllowed = "move";
                    e.dataTransfer.setData("text/plain", card.title);
                    setDraggedKey(card.key);
                  }}
                  onDragEnd={() => {
                    setDraggedKey(null);
                    setDropColumn(null);
                  }}
                  onClick={() => {
                    card.open();
                    onClose();
                  }}
                  onKeyDown={(e) => onCardKeyDown(e, card, columnIdx)}
                >
                  <div className="kanban-card-title">{card.title}</div>
                  {(card.subtitle || card.due) && (
                    <div className="kanban-card-meta">
                      <span className="truncate">{card.subtitle}</span>
                      {card.due && (
                        <span className="task-agg-due">
                          <Calendar size={11} />
                          {card.due}
                        </span>
                      )}
                    </div>
                  )}
                </div>
              ))}
              {column.cards.length > MAX_CARDS_PER_COLUMN && (
                <div className="kanban-more">
                  {t("kanban.more", { count: column.cards.length - MAX_CARDS_PER_COLUMN })}
                </div>
              )}
            </div>
          </section>
        ))}
      </div>
      <footer className="feature-modal-hint">
        {source === "notes" ? t("kanban.notesHint", { property }) : t("kanban.tasksHint")}
      </footer>
    </ModalShell>
  );
}
