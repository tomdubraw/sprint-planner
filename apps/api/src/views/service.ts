import { type Db, schema } from "@sp/db";
import { and, asc, eq, sql } from "drizzle-orm";
import { type FieldValues, fieldValuesWhere } from "../fields/service";
import type { Membership } from "../http/access";
import { labelIdsWhere } from "../labels/service";
import { blockedTaskIds } from "../relations/service";
import { type SprintDto, toDto as toSprintDto } from "../sprints/service";
import { groupByParent, isTaskDone } from "../tasks/done";
import { projectKey, type TaskDto, toDto as toTaskDto } from "../tasks/service";

type ColumnRow = typeof schema.column.$inferSelect;
type TaskRow = typeof schema.task.$inferSelect;

/** Élément des vues : la tâche avec sa parente et le décompte de ses sous-tâches. */
export type ViewTask = TaskDto & {
  parent: { id: string; key: string; title: string } | null;
  subtasks: { total: number; done: number };
  labelIds: string[];
  /** Une tâche visible et non terminée la bloque. */
  blocked: boolean;
  fieldValues: FieldValues;
};

export type BacklogView = {
  sprints: Array<SprintDto & { tasks: ViewTask[]; counts: { total: number; done: number } }>;
  backlog: { tasks: ViewTask[] };
  closedSprints: Array<Pick<SprintDto, "id" | "number" | "name" | "closedAt">>;
};

export type BoardView = {
  sprint: SprintDto | null;
  columns: Array<ColumnRow & { tasks: ViewTask[] }>;
};

/** Enrichit les tâches de `rows` ; `all` contient aussi leurs parentes et sous-tâches. */
function viewTasks(
  rows: TaskRow[],
  all: TaskRow[],
  subtasksOf: Map<string, TaskRow[]>,
  key: string,
  columnsById: Map<string, ColumnRow>,
  labelsOf: Map<string, string[]>,
  blocked: Set<string>,
  fieldsOf: Map<string, FieldValues>,
): Map<string, ViewTask> {
  const byId = new Map(all.map((t) => [t.id, t]));
  return new Map(
    rows.map((t) => {
      const parent = t.parentId === null ? undefined : byId.get(t.parentId);
      const subtasks = subtasksOf.get(t.id) ?? [];
      return [
        t.id,
        {
          ...toTaskDto(t, key),
          parent: parent
            ? { id: parent.id, key: `${key}-${parent.number}`, title: parent.title }
            : null,
          subtasks: {
            total: subtasks.length,
            done: subtasks.filter((s) => isTaskDone(s, columnsById)).length,
          },
          labelIds: labelsOf.get(t.id) ?? [],
          blocked: blocked.has(t.id),
          fieldValues: fieldsOf.get(t.id) ?? {},
        },
      ];
    }),
  );
}

function listColumns(db: Db, projectId: string) {
  return db
    .select()
    .from(schema.column)
    .where(eq(schema.column.projectId, projectId))
    .orderBy(asc(schema.column.position));
}

export async function getBacklog(db: Db, m: Membership, projectId: string): Promise<BacklogView> {
  const [key, columns, sprints, tasks] = await Promise.all([
    projectKey(db, projectId),
    listColumns(db, projectId),
    db
      .select()
      .from(schema.sprint)
      .where(eq(schema.sprint.projectId, projectId))
      .orderBy(asc(schema.sprint.number)),
    db
      .select()
      .from(schema.task)
      .where(eq(schema.task.projectId, projectId))
      .orderBy(sql`${schema.task.planRank} COLLATE "C" ASC`, asc(schema.task.id)),
  ]);
  const columnsById = new Map(columns.map((c) => [c.id, c]));
  // Les sections ne listent que les parentes ; les sous-tâches ne servent qu'aux décomptes.
  const parents = tasks.filter((t) => t.parentId === null);
  const subtasksOf = groupByParent(tasks);
  const [labelsOf, blocked, fieldsOf] = await Promise.all([
    labelIdsWhere(db, eq(schema.task.projectId, projectId)),
    blockedTaskIds(db, m, eq(schema.task.projectId, projectId)),
    fieldValuesWhere(db, eq(schema.task.projectId, projectId)),
  ]);
  const view = viewTasks(parents, tasks, subtasksOf, key, columnsById, labelsOf, blocked, fieldsOf);
  const bySprint = new Map<string | null, TaskRow[]>();
  for (const t of parents) {
    const list = bySprint.get(t.sprintId) ?? [];
    list.push(t);
    bySprint.set(t.sprintId, list);
  }
  const toView = (list: TaskRow[]) => list.map((t) => view.get(t.id) as ViewTask);

  const open = sprints.filter((s) => s.status !== "closed");
  const ordered = [
    ...open.filter((s) => s.status === "active"),
    ...open.filter((s) => s.status !== "active"),
  ];
  return {
    sprints: ordered.map((s) => {
      const list = bySprint.get(s.id) ?? [];
      return {
        ...toSprintDto(s),
        tasks: toView(list),
        counts: {
          total: list.length,
          done: list.filter((t) => isTaskDone(t, columnsById, subtasksOf.get(t.id))).length,
        },
      };
    }),
    backlog: { tasks: toView(bySprint.get(null) ?? []) },
    closedSprints: sprints
      .filter((s) => s.status === "closed")
      .sort((a, b) => b.number - a.number)
      .map(({ id, number, name, closedAt }) => ({
        id,
        number,
        name,
        closedAt: closedAt?.toISOString() ?? null,
      })),
  };
}

export async function getBoard(db: Db, m: Membership, projectId: string): Promise<BoardView> {
  const columns = await listColumns(db, projectId);
  const [active] = await db
    .select()
    .from(schema.sprint)
    .where(and(eq(schema.sprint.projectId, projectId), eq(schema.sprint.status, "active")));
  if (!active) return { sprint: null, columns: columns.map((c) => ({ ...c, tasks: [] })) };

  const key = await projectKey(db, projectId);
  const columnsById = new Map(columns.map((c) => [c.id, c]));
  const tasks = await db
    .select()
    .from(schema.task)
    .where(eq(schema.task.sprintId, active.id))
    .orderBy(sql`${schema.task.boardRank} COLLATE "C" ASC`, asc(schema.task.id));
  // Une sous-tâche est toujours dans le sprint de sa parente : `tasks` contient les deux.
  const [labelsOf, blocked, fieldsOf] = await Promise.all([
    labelIdsWhere(db, eq(schema.task.sprintId, active.id)),
    blockedTaskIds(db, m, eq(schema.task.sprintId, active.id)),
    fieldValuesWhere(db, eq(schema.task.sprintId, active.id)),
  ]);
  const view = viewTasks(
    tasks,
    tasks,
    groupByParent(tasks),
    key,
    columnsById,
    labelsOf,
    blocked,
    fieldsOf,
  );
  return {
    sprint: toSprintDto(active),
    columns: columns.map((c) => ({
      ...c,
      tasks: tasks.filter((t) => t.columnId === c.id).map((t) => view.get(t.id) as ViewTask),
    })),
  };
}
