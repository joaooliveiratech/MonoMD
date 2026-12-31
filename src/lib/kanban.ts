import type { NoteMeta, TaskItem } from "../types";
import { isTaskInProgress } from "./taskLine";

export interface BoardColumn<Card> {
  id: string;
  label: string;
  cards: Card[];
}

type Stage = "todo" | "doing" | "done";

export const TASK_STAGES: readonly Stage[] = ["todo", "doing", "done"];
export const DEFAULT_BOARD_PROPERTY = "status";

const STAGE_VALUES: Record<Stage, string[]> = {
  todo: [
    "todo", "to do", "to-do", "backlog", "a fazer", "pendente", "pending", "inbox", "ideia",
    "idea", "not started", "não iniciado", "novo", "new", "planejado", "planned",
  ],
  doing: [
    "doing", "in progress", "in-progress", "em andamento", "fazendo", "wip", "ativo", "active",
    "review", "in review", "revisão", "em revisão",
  ],
  done: [
    "done", "feito", "concluído", "concluido", "completed", "complete", "finalizado", "closed",
    "arquivado", "archived", "cancelado", "cancelled", "publicado", "published",
  ],
};
const UNKNOWN_STAGE_RANK = 1.5;
const MAX_PROPERTY_VALUES = 12;
const IGNORED_PROPERTIES = new Set(["tags", "tag", "aliases", "alias", "title", "cssclasses"]);

function stageOf(value: string): Stage | null {
  return TASK_STAGES.find((stage) => STAGE_VALUES[stage].includes(value)) ?? null;
}

function valueRank(value: string): [number, number] {
  const stage = stageOf(value);
  return stage
    ? [TASK_STAGES.indexOf(stage), STAGE_VALUES[stage].indexOf(value)]
    : [UNKNOWN_STAGE_RANK, 0];
}

export function listBoardProperties(notes: NoteMeta[]): string[] {
  const valuesByKey = new Map<string, Set<string>>();
  for (const note of notes) {
    for (const [key, values] of Object.entries(note.frontmatter ?? {})) {
      if (IGNORED_PROPERTIES.has(key) || values.length !== 1 || !values[0].trim()) continue;
      const seen = valuesByKey.get(key) ?? new Set<string>();
      seen.add(values[0].trim().toLowerCase());
      valuesByKey.set(key, seen);
    }
  }
  const eligible = [...valuesByKey]
    .filter(([key, seen]) => {
      if (key === DEFAULT_BOARD_PROPERTY) return false;
      const isDate = [...seen].every((value) => /^\d{4}-\d{2}-\d{2}/.test(value));
      return !isDate && seen.size > 1 && seen.size <= MAX_PROPERTY_VALUES;
    })
    .map(([key]) => key)
    .sort();
  return [DEFAULT_BOARD_PROPERTY, ...eligible];
}

export function buildNoteBoard(
  notes: NoteMeta[],
  property: string,
  defaultLabels: Record<Stage, string>
): BoardColumn<NoteMeta>[] {
  const columns = new Map<string, BoardColumn<NoteMeta>>();
  for (const note of notes) {
    const label = note.frontmatter?.[property]?.[0]?.trim();
    if (!label) continue;
    const id = label.toLowerCase();
    const column = columns.get(id) ?? { id, label, cards: [] };
    column.cards.push(note);
    columns.set(id, column);
  }
  if (property === DEFAULT_BOARD_PROPERTY) {
    const covered = new Set([...columns.keys()].map(stageOf));
    for (const stage of TASK_STAGES) {
      if (covered.has(stage)) continue;
      const label = defaultLabels[stage];
      columns.set(label.toLowerCase(), { id: label.toLowerCase(), label, cards: [] });
    }
  }
  return [...columns.values()].sort((a, b) => {
    const [stageA, orderA] = valueRank(a.id);
    const [stageB, orderB] = valueRank(b.id);
    return stageA - stageB || orderA - orderB || a.id.localeCompare(b.id);
  });
}

export function taskStage(task: TaskItem): Stage {
  if (task.done) return "done";
  return isTaskInProgress(task.text) ? "doing" : "todo";
}

export function buildTaskBoard(
  tasks: TaskItem[],
  labels: Record<Stage, string>
): BoardColumn<TaskItem>[] {
  const byDueDate = (a: TaskItem, b: TaskItem) =>
    (a.due_date ?? "9999").localeCompare(b.due_date ?? "9999");
  return TASK_STAGES.map((stage) => ({
    id: stage,
    label: labels[stage],
    cards: tasks.filter((task) => taskStage(task) === stage).sort(byDueDate),
  }));
}
