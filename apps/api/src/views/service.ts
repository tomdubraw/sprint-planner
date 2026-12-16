import { type Db, schema } from "@sp/db";
import { and, asc, eq, sql } from "drizzle-orm";
import { isTaskDone, type SprintDto, toDto as toSprintDto } from "../sprints/service";
import { projectKey, type TaskDto, toDto as toTaskDto } from "../tasks/service";

type ColumnRow = typeof schema.column.$inferSelect;

export type BacklogView = {
  sprints: Array<SprintDto & { tasks: TaskDto[]; counts: { total: number; done: number } }>;
  backlog: { tasks: TaskDto[] };
  closedSprints: Array<Pick<SprintDto, "id" | "number" | "name" | "closedAt">>;
};

export type BoardView = {
  sprint: SprintDto | null;
  columns: Array<ColumnRow & { tasks: TaskDto[] }>;
};

function listColumns(db: Db, projectId: string) {
  return db
    .select()
    .from(schema.column)
    .where(eq(schema.column.projectId, projectId))
    .orderBy(asc(schema.column.position));
}

export async function getBacklog(db: Db, projectId: string): Promise<BacklogView> {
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
  const bySprint = new Map<string | null, TaskDto[]>();
  for (const t of tasks) {
    const list = bySprint.get(t.sprintId) ?? [];
    list.push(toTaskDto(t, key));
    bySprint.set(t.sprintId, list);
  }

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
        tasks: list,
        counts: { total: list.length, done: list.filter((t) => isTaskDone(t, columnsById)).length },
      };
    }),
    backlog: { tasks: bySprint.get(null) ?? [] },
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

export async function getBoard(db: Db, projectId: string): Promise<BoardView> {
  const columns = await listColumns(db, projectId);
  const [active] = await db
    .select()
    .from(schema.sprint)
    .where(and(eq(schema.sprint.projectId, projectId), eq(schema.sprint.status, "active")));
  if (!active) return { sprint: null, columns: columns.map((c) => ({ ...c, tasks: [] })) };

  const key = await projectKey(db, projectId);
  const tasks = await db
    .select()
    .from(schema.task)
    .where(eq(schema.task.sprintId, active.id))
    .orderBy(sql`${schema.task.boardRank} COLLATE "C" ASC`, asc(schema.task.id));
  return {
    sprint: toSprintDto(active),
    columns: columns.map((c) => ({
      ...c,
      tasks: tasks.filter((t) => t.columnId === c.id).map((t) => toTaskDto(t, key)),
    })),
  };
}
