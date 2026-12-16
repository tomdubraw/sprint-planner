import { createId } from "@paralleldrive/cuid2";
import { type Db, schema } from "@sp/db";
import { can, type Permission } from "@sp/permissions";
import { and, asc, eq, isNull, sql } from "drizzle-orm";
import { badRequest, forbidden, notFound } from "../errors";
import { canSeeProject, loadMembership, type Membership } from "../http/access";
import { rankAtEnd } from "./ranking";

export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
type TaskRow = typeof schema.task.$inferSelect;
type Priority = TaskRow["priority"];

export type TaskDto = Omit<TaskRow, "createdAt" | "updatedAt"> & {
  key: string;
  createdAt: string;
  updatedAt: string;
};

function toDto(row: TaskRow, projectKey: string): TaskDto {
  return {
    ...row,
    key: `${projectKey}-${row.number}`,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

async function projectKey(db: Pick<Db, "select">, projectId: string): Promise<string> {
  const [p] = await db
    .select({ key: schema.project.key })
    .from(schema.project)
    .where(eq(schema.project.id, projectId));
  return (p as { key: string }).key;
}

export async function lockProjects(tx: Tx, ids: string[]) {
  for (const id of [...ids].sort()) {
    await tx
      .select({ id: schema.project.id })
      .from(schema.project)
      .where(eq(schema.project.id, id))
      .for("update");
  }
}

/** Prend le prochain numéro du projet (verrou de ligne déjà tenu par la transaction). */
async function nextNumber(tx: Tx, projectId: string): Promise<number> {
  const [p] = await tx
    .update(schema.project)
    .set({ nextTaskNumber: sql`${schema.project.nextTaskNumber} + 1` })
    .where(eq(schema.project.id, projectId))
    .returning({ next: schema.project.nextTaskNumber });
  return (p as { next: number }).next - 1;
}

async function firstOpenColumn(tx: Tx, projectId: string): Promise<string> {
  const [c] = await tx
    .select({ id: schema.column.id })
    .from(schema.column)
    .where(and(eq(schema.column.projectId, projectId), eq(schema.column.isDone, false)))
    .orderBy(asc(schema.column.position))
    .limit(1);
  if (!c) throw badRequest("Project has no non-done column");
  return c.id;
}

// Les rangs sont comparés octet par octet : collation "C" obligatoire.
export async function lastPlanRank(tx: Tx, projectId: string, sprintId: string | null) {
  const [r] = await tx
    .select({ rank: schema.task.planRank })
    .from(schema.task)
    .where(
      and(
        eq(schema.task.projectId, projectId),
        sprintId === null ? isNull(schema.task.sprintId) : eq(schema.task.sprintId, sprintId),
      ),
    )
    .orderBy(sql`${schema.task.planRank} COLLATE "C" DESC`)
    .limit(1);
  return r?.rank ?? null;
}

async function lastBoardRank(tx: Tx, columnId: string) {
  const [r] = await tx
    .select({ rank: schema.task.boardRank })
    .from(schema.task)
    .where(eq(schema.task.columnId, columnId))
    .orderBy(sql`${schema.task.boardRank} COLLATE "C" DESC`)
    .limit(1);
  return r?.rank ?? null;
}

function assertCan(m: Membership, permission: Permission, authorId?: string) {
  const ok = can(
    m.grants,
    permission,
    authorId === undefined ? undefined : { actorId: m.userId, authorId },
  );
  if (!ok) throw forbidden("Missing permission");
}

async function hasProjectAccess(db: Db, userId: string, workspaceId: string, projectId: string) {
  const m = await loadMembership(db, userId, workspaceId);
  return m !== null && canSeeProject(m, projectId);
}

async function loadTask(db: Pick<Db, "select">, taskId: string) {
  const [t] = await db.select().from(schema.task).where(eq(schema.task.id, taskId));
  if (!t) throw notFound("Task not found");
  return t;
}

export async function getTask(db: Db, taskId: string): Promise<TaskDto> {
  const t = await loadTask(db, taskId);
  return toDto(t, await projectKey(db, t.projectId));
}

export async function getTaskByNumber(db: Db, projectId: string, number: number) {
  const [t] = await db
    .select()
    .from(schema.task)
    .where(and(eq(schema.task.projectId, projectId), eq(schema.task.number, number)));
  if (!t) throw notFound("Task not found");
  return toDto(t, await projectKey(db, projectId));
}

export async function createTask(
  db: Db,
  m: Membership,
  project: { id: string; workspaceId: string },
  input: {
    title: string;
    description?: string | null;
    priority?: Priority;
    assigneeId?: string | null;
    sprintId?: string | null;
  },
): Promise<TaskDto> {
  const sprintId = input.sprintId ?? null;
  assertCan(m, sprintId ? "task.create_sprint" : "task.create_backlog");
  const assigneeId = input.assigneeId ?? null;
  if (assigneeId) {
    assertCan(m, "task.assign");
    if (!(await hasProjectAccess(db, assigneeId, project.workspaceId, project.id))) {
      throw badRequest("Assignee has no access to this project");
    }
  }

  return db.transaction(async (tx) => {
    await lockProjects(tx, [project.id]);
    if (sprintId) {
      const [sp] = await tx
        .select({ projectId: schema.sprint.projectId, status: schema.sprint.status })
        .from(schema.sprint)
        .where(eq(schema.sprint.id, sprintId));
      if (!sp || sp.projectId !== project.id) throw badRequest("Sprint not found in this project");
      if (sp.status === "closed") throw badRequest("Sprint is closed");
    }
    const number = await nextNumber(tx, project.id);
    const columnId = await firstOpenColumn(tx, project.id);
    const [created] = await tx
      .insert(schema.task)
      .values({
        id: createId(),
        projectId: project.id,
        number,
        title: input.title,
        description: input.description ?? null,
        columnId,
        priority: input.priority ?? "none",
        assigneeId,
        authorId: m.userId,
        sprintId,
        planRank: rankAtEnd(await lastPlanRank(tx, project.id, sprintId)),
        boardRank: rankAtEnd(await lastBoardRank(tx, columnId)),
      })
      .returning();
    return toDto(created as TaskRow, await projectKey(tx, project.id));
  });
}

export async function updateTask(
  db: Db,
  m: Membership,
  taskId: string,
  input: {
    title?: string;
    description?: string | null;
    priority?: Priority;
    startDate?: string | null;
    dueDate?: string | null;
    assigneeId?: string | null;
  },
): Promise<TaskDto> {
  const task = await loadTask(db, taskId);
  const { assigneeId, ...fields } = input;
  const hasFields = Object.values(fields).some((v) => v !== undefined);
  if (hasFields) assertCan(m, "task.update", task.authorId);
  if (assigneeId !== undefined) {
    assertCan(m, "task.assign", task.authorId);
    if (assigneeId !== null) {
      const [p] = await db
        .select({ workspaceId: schema.project.workspaceId })
        .from(schema.project)
        .where(eq(schema.project.id, task.projectId));
      if (
        !(await hasProjectAccess(
          db,
          assigneeId,
          (p as { workspaceId: string }).workspaceId,
          task.projectId,
        ))
      ) {
        throw badRequest("Assignee has no access to this project");
      }
    }
  }
  const set = { ...fields, ...(assigneeId !== undefined ? { assigneeId } : {}) };
  const defined = Object.fromEntries(Object.entries(set).filter(([, v]) => v !== undefined));
  if (Object.keys(defined).length === 0) return toDto(task, await projectKey(db, task.projectId));
  const [row] = await db
    .update(schema.task)
    .set(defined)
    .where(eq(schema.task.id, taskId))
    .returning();
  return toDto(row as TaskRow, await projectKey(db, task.projectId));
}

export async function deleteTask(db: Db, m: Membership, taskId: string) {
  const task = await loadTask(db, taskId);
  assertCan(m, "task.delete", task.authorId);
  await db.delete(schema.task).where(eq(schema.task.id, taskId));
}

export async function moveTaskToProject(
  db: Db,
  m: Membership,
  taskId: string,
  targetProjectId: string,
): Promise<TaskDto> {
  const task = await loadTask(db, taskId);
  assertCan(m, "task.move", task.authorId);

  const [target] = await db
    .select({ id: schema.project.id, workspaceId: schema.project.workspaceId })
    .from(schema.project)
    .where(eq(schema.project.id, targetProjectId));
  if (!target || target.workspaceId !== m.workspaceId) throw notFound("Project not found");
  if (!canSeeProject(m, target.id)) throw notFound("Project not found");
  assertCan(m, "task.create_backlog");
  if (target.id === task.projectId) throw badRequest("Task is already in this project");

  const keepAssignee =
    task.assigneeId !== null &&
    (await hasProjectAccess(db, task.assigneeId, target.workspaceId, target.id));

  return db.transaction(async (tx) => {
    await lockProjects(tx, [task.projectId, target.id]);
    const current = await loadTask(tx, taskId);
    if (current.projectId !== task.projectId) throw notFound("Task not found");
    const number = await nextNumber(tx, target.id);
    const columnId = await firstOpenColumn(tx, target.id);
    const [row] = await tx
      .update(schema.task)
      .set({
        projectId: target.id,
        number,
        sprintId: null,
        columnId,
        assigneeId: keepAssignee ? current.assigneeId : null,
        planRank: rankAtEnd(await lastPlanRank(tx, target.id, null)),
        boardRank: rankAtEnd(await lastBoardRank(tx, columnId)),
      })
      .where(eq(schema.task.id, taskId))
      .returning();
    return toDto(row as TaskRow, await projectKey(tx, target.id));
  });
}
