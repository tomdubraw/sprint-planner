import type { BacklogTask } from "@/api/queries/backlog";
import type { Field, FieldValue } from "@/api/queries/fields";
import type { SavedFilter } from "@/api/queries/filters";
import { normalizeText } from "@/lib/normalize-text";
import { isoDay, parseDay } from "../backlog/sprint-date-field";

export type TaskFilter = SavedFilter["filter"];
export type Condition = TaskFilter["conditions"][number];
/** What the backlog, the board and the list all know about a task. */
export type ViewTask = Pick<
  BacklogTask,
  | "number"
  | "title"
  | "columnId"
  | "assigneeId"
  | "priority"
  | "labelIds"
  | "sprintId"
  | "startDate"
  | "dueDate"
  | "fieldValues"
>;
export type MatchContext = { projectKey: string; today: string; fields: Field[] };

export const EMPTY_FILTER: TaskFilter = { text: "", conditions: [] };

/** Separates the two days of a period: `YYYY-MM-DD..YYYY-MM-DD`, both included. */
export const PERIOD_SEPARATOR = "..";

export const customFieldKey = (fieldId: string) => `field:${fieldId}`;

/** A condition being written, without any value yet: it filters nothing. */
export const isBlank = (condition: Condition) => condition.values.length === 0 && !condition.empty;

export const withoutBlanks = (filter: TaskFilter): TaskFilter => ({
  ...filter,
  conditions: filter.conditions.filter((condition) => !isBlank(condition)),
});

/** The condition with a value added or removed; `null` stands for « no value ». */
export function withValue(condition: Condition, value: string | null, on: boolean): Condition {
  if (value === null) {
    const { empty: _, ...rest } = condition;
    return on ? { ...rest, empty: true } : rest;
  }
  const others = condition.values.filter((v) => v !== value);
  return { ...condition, values: on ? [...others, value] : others };
}

function current(
  task: ViewTask,
  field: string,
  custom: Field | undefined,
): FieldValue | null | undefined {
  switch (field) {
    case "status":
      return task.columnId;
    case "assignee":
      return task.assigneeId;
    case "priority":
      return task.priority;
    case "label":
      return task.labelIds;
    case "sprint":
      return task.sprintId;
    case "startDate":
      return task.startDate;
    case "dueDate":
      return task.dueDate;
    default:
      return custom && task.fieldValues[custom.id];
  }
}

function inPeriod(day: string, value: string, today: string): boolean {
  switch (value) {
    case "overdue":
      return day < today;
    case "today":
      return day === today;
    case "next7": {
      const last = parseDay(today) as Date;
      last.setDate(last.getDate() + 7);
      return day >= today && day <= isoDay(last);
    }
    default: {
      const [from, to] = value.split(PERIOD_SEPARATOR);
      return from !== undefined && to !== undefined && day >= from && day <= to;
    }
  }
}

function matchCondition(task: ViewTask, condition: Condition, ctx: MatchContext): boolean {
  if (isBlank(condition)) return true;
  const { field, op, values, empty } = condition;
  const custom = ctx.fields.find((f) => customFieldKey(f.id) === field);
  const type = field === "startDate" || field === "dueDate" ? "date" : custom?.type;
  const held = current(task, field, custom);
  const matches = (value: string) => {
    // A box never ticked reads as « no ».
    if (type === "checkbox") return String(held === true) === value;
    if (Array.isArray(held)) return held.includes(value);
    if (type === "number") return value !== "" && held === Number(value);
    if (typeof held !== "string") return false;
    if (type === "date") return inPeriod(held, value, ctx.today);
    if (type === "text") return normalizeText(held).includes(normalizeText(value));
    return held === value;
  };
  const isEmpty = held === null || held === undefined || (Array.isArray(held) && held.length === 0);
  return ((empty === true && isEmpty) || values.some(matches)) === (op === "is");
}

/**
 * The text matches `KEY-n` and the title, ignoring case and accents; every condition must hold, each
 * through at least one of its values (« is not »: none of them).
 */
export function matchTask(task: ViewTask, filter: TaskFilter, ctx: MatchContext): boolean {
  const text = normalizeText(filter.text.trim());
  if (
    text !== "" &&
    !normalizeText(`${ctx.projectKey}-${task.number} ${task.title}`).includes(text)
  )
    return false;
  return filter.conditions.every((condition) => matchCondition(task, condition, ctx));
}
