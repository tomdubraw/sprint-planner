import { createId } from "@paralleldrive/cuid2";
import { type Db, schema } from "@sp/db";
import { and, asc, eq, isNull, ne, sql } from "drizzle-orm";
import { recordActivity } from "../activity/service";
import { AppError, badRequest, conflict, notFound } from "../errors";
import { lockRecipients, notify } from "../notifications/notify";
import { groupByParent, isTaskDone, type Tx } from "../tasks/done";
import { lockProjects } from "../tasks/locks";
import { rankAtEnd } from "../tasks/ranking";
import { carrySubtasks, lastPlanRank } from "../tasks/service";

type SprintRow = typeof schema.sprint.$inferSelect;

export type SprintDto = Omit<SprintRow, "startedAt" | "closedAt"> & {
  startedAt: string | null;
  closedAt: string | null;
};

export type SnapshotRow = Omit<typeof schema.sprintSnapshot.$inferSelect, "sprintId">;

export type CloseDestination =
  { type: "backlog" } | { type: "sprint"; sprintId: string } | { type: "new-sprint" };

export type CloseResult = {
  closed: SprintDto;
  movedTaskIds: string[];
  createdSprint?: SprintDto;
};

const DAY_MS = 86_400_000;

export function toDto(row: SprintRow): SprintDto {
  return {
    ...row,
    startedAt: row.startedAt?.toISOString() ?? null,
    closedAt: row.closedAt?.toISOString() ?? null,
  };
}

function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

/**
 * Début : lendemain de la fin du dernier sprint non clôturé, sinon `today`.
 * Fin : début + `defaultSprintDays` − 1 jour. `today` est une date UTC `YYYY-MM-DD`.
 */
export function proposeDates(
  project: { defaultSprintDays: number },
  lastSprint: { endDate: string | null } | null,
  today: string,
): { startDate: string; endDate: string } {
  const startDate = lastSprint?.endDate ? addDays(lastSprint.endDate, 1) : today;
  return { startDate, endDate: addDays(startDate, project.defaultSprintDays - 1) };
}

function assertDates(startDate: string | null, endDate: string | null) {
  if (startDate && endDate && endDate < startDate) {
    throw badRequest("endDate must not be before startDate");
  }
}

async function loadSprint(db: Pick<Db, "select">, sprintId: string): Promise<SprintRow> {
  const [s] = await db.select().from(schema.sprint).where(eq(schema.sprint.id, sprintId));
  if (!s) throw notFound("Sprint not found");
  return s;
}

/** Dernier sprint non clôturé du projet (numéro le plus élevé). */
async function lastOpenSprint(tx: Tx, projectId: string): Promise<SprintRow | null> {
  const [s] = await tx
    .select()
    .from(schema.sprint)
    .where(and(eq(schema.sprint.projectId, projectId), ne(schema.sprint.status, "closed")))
    .orderBy(sql`${schema.sprint.number} DESC`)
    .limit(1);
  return s ?? null;
}

/** Crée un sprint `planned` ; le verrou du projet doit être tenu par `tx`. */
async function insertSprint(
  tx: Tx,
  projectId: string,
  input: { name?: string; goal?: string | null; startDate?: string; endDate?: string },
  today: string,
): Promise<SprintRow> {
  const [p] = await tx
    .select({ defaultSprintDays: schema.project.defaultSprintDays })
    .from(schema.project)
    .where(eq(schema.project.id, projectId));
  const project = p as { defaultSprintDays: number };
  const [max] = await tx
    .select({ max: sql<number | null>`max(${schema.sprint.number})` })
    .from(schema.sprint)
    .where(eq(schema.sprint.projectId, projectId));
  const number = (max?.max ?? 0) + 1;

  const proposed = proposeDates(project, await lastOpenSprint(tx, projectId), today);
  const startDate = input.startDate ?? proposed.startDate;
  const endDate =
    input.endDate ??
    (input.startDate ? addDays(startDate, project.defaultSprintDays - 1) : proposed.endDate);
  assertDates(startDate, endDate);

  const [row] = await tx
    .insert(schema.sprint)
    .values({
      id: createId(),
      projectId,
      number,
      name: input.name ?? `Sprint ${number}`,
      goal: input.goal ?? null,
      startDate,
      endDate,
    })
    .returning();
  return row as SprintRow;
}

export async function createSprint(
  db: Db,
  projectId: string,
  input: { name?: string; goal?: string | null; startDate?: string; endDate?: string },
  today: string,
): Promise<SprintDto> {
  return db.transaction(async (tx) => {
    await lockProjects(tx, [projectId]);
    return toDto(await insertSprint(tx, projectId, input, today));
  });
}

export async function getSprint(
  db: Db,
  sprintId: string,
): Promise<SprintDto & { snapshot?: SnapshotRow[] }> {
  const sprint = await loadSprint(db, sprintId);
  const dto = toDto(sprint);
  if (sprint.status !== "closed") return dto;
  const t = schema.sprintSnapshot;
  const snapshot = await db
    .select({
      taskId: t.taskId,
      taskNumber: t.taskNumber,
      taskTitle: t.taskTitle,
      columnId: t.columnId,
      columnName: t.columnName,
      done: t.done,
      parentTaskId: t.parentTaskId,
    })
    .from(schema.sprintSnapshot)
    .where(eq(schema.sprintSnapshot.sprintId, sprintId))
    .orderBy(asc(schema.sprintSnapshot.taskNumber));
  return { ...dto, snapshot };
}

export async function updateSprint(
  db: Db,
  sprintId: string,
  input: { name?: string; goal?: string | null; startDate?: string; endDate?: string },
): Promise<SprintDto> {
  return db.transaction(async (tx) => {
    const sprint = await loadSprint(tx, sprintId);
    await lockProjects(tx, [sprint.projectId]);
    const current = await loadSprint(tx, sprintId);
    if (current.status === "closed") throw conflict("Sprint is closed");
    const set = Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined));
    assertDates(input.startDate ?? current.startDate, input.endDate ?? current.endDate);
    if (Object.keys(set).length === 0) return toDto(current);
    const [row] = await tx
      .update(schema.sprint)
      .set(set)
      .where(eq(schema.sprint.id, sprintId))
      .returning();
    return toDto(row as SprintRow);
  });
}

export async function deleteSprint(db: Db, sprintId: string, actorId: string): Promise<void> {
  await db.transaction(async (tx) => {
    const sprint = await loadSprint(tx, sprintId);
    await lockProjects(tx, [sprint.projectId]);
    const current = await loadSprint(tx, sprintId).catch((err) => {
      if (err instanceof AppError && err.code === "NOT_FOUND") return null;
      throw err;
    });
    if (!current) return;
    if (current.status !== "planned") throw conflict("Only a planned sprint can be deleted");
    const tasks = await tx
      .select({ id: schema.task.id })
      .from(schema.task)
      .where(and(eq(schema.task.sprintId, sprintId), isNull(schema.task.parentId)))
      .orderBy(sql`${schema.task.planRank} COLLATE "C" ASC`);
    let last = await lastPlanRank(tx, current.projectId, null);
    for (const t of tasks) {
      last = rankAtEnd(last);
      await tx
        .update(schema.task)
        .set({ sprintId: null, planRank: last })
        .where(eq(schema.task.id, t.id));
    }
    const subtasks = await carrySubtasks(
      tx,
      tasks.map((t) => t.id),
      null,
    );
    tasks.push(...subtasks);
    await recordActivity(
      tx,
      tasks.map((t) => ({
        taskId: t.id,
        actorId,
        type: "sprint_changed" as const,
        data: { from: { id: current.id, name: current.name }, to: null },
      })),
    );
    await tx.delete(schema.sprint).where(eq(schema.sprint.id, sprintId));
  });
}

/** SQLSTATE 23505 sur l'index « un sprint actif par projet » (Drizzle enrobe l'erreur pg dans `cause`). */
function isOneActiveViolation(err: unknown): boolean {
  for (let e: unknown = err; e instanceof Error; e = e.cause) {
    const { code, constraint } = e as Error & { code?: string; constraint?: string };
    if (code === "23505" && constraint === "sprint_one_active_per_project") return true;
  }
  return false;
}

export async function startSprint(
  db: Db,
  sprintId: string,
  input: { name?: string; goal?: string | null; startDate: string; endDate: string },
  actorId: string,
): Promise<SprintDto> {
  assertDates(input.startDate, input.endDate);
  const { projectId } = await loadSprint(db, sprintId);
  try {
    return await db.transaction(async (tx) => {
      await lockProjects(tx, [projectId]);
      const recipients = await lockRecipients(tx, { actorId, projectId, candidates: "members" });
      const [row] = await tx
        .update(schema.sprint)
        .set({
          status: "active",
          startedAt: new Date(),
          startDate: input.startDate,
          endDate: input.endDate,
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.goal !== undefined ? { goal: input.goal } : {}),
        })
        .where(and(eq(schema.sprint.id, sprintId), eq(schema.sprint.status, "planned")))
        .returning();
      if (!row) throw conflict("Only a planned sprint can be started");
      await notify(tx, { type: "sprint_started", actorId, projectId, sprintId }, recipients);
      return toDto(row);
    });
  } catch (err) {
    if (isOneActiveViolation(err)) throw conflict("Another sprint is already active");
    throw err;
  }
}

export async function closeSprint(
  db: Db,
  sprintId: string,
  destination: CloseDestination,
  today: string,
  actorId: string,
): Promise<CloseResult> {
  const { projectId } = await loadSprint(db, sprintId);
  return db.transaction(async (tx) => {
    await lockProjects(tx, [projectId]);
    const sprint = await loadSprint(tx, sprintId);
    if (sprint.status !== "active") throw conflict("Only an active sprint can be closed");

    let targetSprintId: string | null = null;
    let destRow: SprintRow | null = null;
    if (destination.type === "sprint") {
      const [dest] = await tx
        .select()
        .from(schema.sprint)
        .where(eq(schema.sprint.id, destination.sprintId));
      if (
        !dest ||
        dest.projectId !== projectId ||
        dest.id === sprintId ||
        dest.status !== "planned"
      ) {
        throw badRequest("Destination must be another planned sprint of the project");
      }
      targetSprintId = dest.id;
      destRow = dest;
    }

    const columns = await tx
      .select()
      .from(schema.column)
      .where(eq(schema.column.projectId, projectId));
    const columnsById = new Map(columns.map((c) => [c.id, c]));
    const tasks = await tx
      .select()
      .from(schema.task)
      .where(eq(schema.task.sprintId, sprintId))
      .orderBy(sql`${schema.task.planRank} COLLATE "C" ASC`);

    const subtasksByParent = groupByParent(tasks);
    const isDone = (t: (typeof tasks)[number]) =>
      isTaskDone(t, columnsById, subtasksByParent.get(t.id));

    const recipients = await lockRecipients(tx, { actorId, projectId, candidates: "members" });
    if (tasks.length > 0) {
      await tx.insert(schema.sprintSnapshot).values(
        tasks.map((t) => ({
          sprintId,
          taskId: t.id,
          taskNumber: t.number,
          taskTitle: t.title,
          columnId: t.columnId,
          columnName: columnsById.get(t.columnId)?.name ?? "",
          done: isDone(t),
          parentTaskId: t.parentId,
        })),
      );
    }

    const [closedRow] = await tx
      .update(schema.sprint)
      .set({ status: "closed", closedAt: new Date() })
      .where(eq(schema.sprint.id, sprintId))
      .returning();

    let createdSprint: SprintRow | undefined;
    if (destination.type === "new-sprint") {
      createdSprint = await insertSprint(tx, projectId, {}, today);
      targetSprintId = createdSprint.id;
    }

    // Une parente reportée emmène toutes ses sous-tâches, terminées ou non.
    const movedParents = tasks.filter((t) => t.parentId === null && !isDone(t));
    const moved = [
      ...movedParents,
      ...movedParents.flatMap((t) => subtasksByParent.get(t.id) ?? []),
    ];
    const toSprint = createdSprint ?? (destination.type === "sprint" ? destRow : null);
    await recordActivity(
      tx,
      moved.map((t) => ({
        taskId: t.id,
        actorId,
        type: "sprint_changed" as const,
        data: {
          from: { id: sprint.id, name: sprint.name },
          to: toSprint ? { id: toSprint.id, name: toSprint.name } : null,
        },
      })),
    );
    let last = await lastPlanRank(tx, projectId, targetSprintId);
    for (const t of movedParents) {
      last = rankAtEnd(last);
      await tx
        .update(schema.task)
        .set({ sprintId: targetSprintId, planRank: last })
        .where(eq(schema.task.id, t.id));
    }
    await carrySubtasks(
      tx,
      movedParents.map((t) => t.id),
      targetSprintId,
    );
    await notify(tx, { type: "sprint_closed", actorId, projectId, sprintId }, recipients);

    return {
      closed: toDto(closedRow as SprintRow),
      movedTaskIds: moved.map((t) => t.id),
      ...(createdSprint ? { createdSprint: toDto(createdSprint) } : {}),
    };
  });
}
