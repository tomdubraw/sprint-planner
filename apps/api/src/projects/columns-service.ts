import { createId } from "@paralleldrive/cuid2";
import { type Db, schema } from "@sp/db";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { recordActivity } from "../activity/service";
import { badRequest, notFound } from "../errors";
import { rankAtEnd } from "../tasks/ranking";

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
type Col = typeof schema.column.$inferSelect;

export async function listColumns(db: Db, projectId: string) {
  return db
    .select()
    .from(schema.column)
    .where(eq(schema.column.projectId, projectId))
    .orderBy(asc(schema.column.position));
}

/** Verrouille le projet puis renvoie ses colonnes triées : sérialise les modifications concurrentes. */
async function lockedColumns(tx: Tx, projectId: string): Promise<Col[]> {
  await tx
    .select({ id: schema.project.id })
    .from(schema.project)
    .where(eq(schema.project.id, projectId))
    .for("update");
  return listColumns(tx as unknown as Db, projectId);
}

function assertDoneInvariant(columns: Pick<Col, "isDone">[]) {
  if (!columns.some((c) => c.isDone)) {
    throw badRequest("A project needs at least one done column");
  }
  if (!columns.some((c) => !c.isDone)) {
    throw badRequest("A project needs at least one non-done column");
  }
}

/** Place les tâches de `fromColumnId` (toutes, ou celles des sprints clôturés) après la dernière de `toColumnId`, dans leur ordre. */
async function appendTasks(
  tx: Tx,
  fromColumnId: string,
  toColumnId: string,
  scope: "all" | "closedSprints",
): Promise<string[]> {
  const [last] = await tx
    .select({ rank: schema.task.boardRank })
    .from(schema.task)
    .where(eq(schema.task.columnId, toColumnId))
    .orderBy(sql`${schema.task.boardRank} COLLATE "C" DESC`)
    .limit(1);
  const fromColumn = eq(schema.task.columnId, fromColumnId);
  const moved = await tx
    .select({ id: schema.task.id })
    .from(schema.task)
    .where(
      scope === "all"
        ? fromColumn
        : and(
            fromColumn,
            inArray(
              schema.task.sprintId,
              tx
                .select({ id: schema.sprint.id })
                .from(schema.sprint)
                .where(eq(schema.sprint.status, "closed")),
            ),
          ),
    )
    .orderBy(sql`${schema.task.boardRank} COLLATE "C" ASC`, asc(schema.task.id));
  let rank = last?.rank ?? null;
  for (const t of moved) {
    rank = rankAtEnd(rank);
    await tx
      .update(schema.task)
      .set({ columnId: toColumnId, boardRank: rank })
      .where(eq(schema.task.id, t.id));
  }
  return moved.map((t) => t.id);
}

function recordMoved(tx: Tx, taskIds: string[], from: Col, to: Col, actorId: string) {
  return recordActivity(
    tx,
    taskIds.map((taskId) => ({
      taskId,
      actorId,
      type: "status_changed" as const,
      data: { from: { id: from.id, name: from.name }, to: { id: to.id, name: to.name } },
    })),
  );
}

/**
 * Une tâche terminée à la clôture le reste : quand sa colonne cesse d'être terminée, elle passe dans
 * la première autre colonne terminée (l'invariant des colonnes en garantit une).
 */
async function keepClosedSprintTasksDone(tx: Tx, from: Col, columns: Col[], actorId: string) {
  const done = columns.find((c) => c.isDone && c.id !== from.id) as Col;
  const moved = await appendTasks(tx, from.id, done.id, "closedSprints");
  await recordMoved(tx, moved, from, done, actorId);
}

async function renumber(tx: Tx, ordered: Col[]) {
  for (const [position, c] of ordered.entries()) {
    if (c.position !== position) {
      await tx.update(schema.column).set({ position }).where(eq(schema.column.id, c.id));
    }
  }
}

export async function createColumn(
  db: Db,
  projectId: string,
  input: { name: string; isDone: boolean },
) {
  return db.transaction(async (tx) => {
    const cols = await lockedColumns(tx, projectId);
    const [created] = await tx
      .insert(schema.column)
      .values({
        id: createId(),
        projectId,
        name: input.name,
        isDone: input.isDone,
        position: cols.length,
      })
      .returning();
    return created as Col;
  });
}

export async function updateColumn(
  db: Db,
  projectId: string,
  columnId: string,
  input: { name?: string; isDone?: boolean; position?: number },
  actorId: string,
) {
  return db.transaction(async (tx) => {
    const cols = await lockedColumns(tx, projectId);
    const target = cols.find((c) => c.id === columnId);
    if (!target) throw notFound("Column not found");
    const updated: Col = {
      ...target,
      name: input.name ?? target.name,
      isDone: input.isDone ?? target.isDone,
    };
    const next = cols.map((c) => (c.id === columnId ? updated : c));
    assertDoneInvariant(next);

    await tx
      .update(schema.column)
      .set({ name: updated.name, isDone: updated.isDone })
      .where(eq(schema.column.id, columnId));
    if (target.isDone && !updated.isDone)
      await keepClosedSprintTasksDone(tx, target, next, actorId);

    if (input.position !== undefined) {
      const without = next.filter((c) => c.id !== columnId);
      without.splice(Math.min(input.position, without.length), 0, updated);
      await renumber(tx, without);
    }
    const [row] = await tx.select().from(schema.column).where(eq(schema.column.id, columnId));
    return row as Col;
  });
}

export async function deleteColumn(
  db: Db,
  projectId: string,
  columnId: string,
  moveTo: string | undefined,
  actorId: string,
) {
  await db.transaction(async (tx) => {
    const cols = await lockedColumns(tx, projectId);
    const deleted = cols.find((c) => c.id === columnId);
    if (!deleted) throw notFound("Column not found");
    const remaining = cols.filter((c) => c.id !== columnId);
    assertDoneInvariant(remaining);

    const [hasTask] = await tx
      .select({ id: schema.task.id })
      .from(schema.task)
      .where(eq(schema.task.columnId, columnId))
      .limit(1);
    if (moveTo !== undefined && !remaining.some((c) => c.id === moveTo)) {
      throw badRequest("moveTo must be another column of the same project");
    }
    if (hasTask) {
      if (moveTo === undefined) throw badRequest("Column contains tasks: moveTo is required");
      await keepClosedSprintTasksDone(tx, deleted, remaining, actorId);
      // Les rangs sont propres à chaque colonne : les tâches déplacées passent après celles de la cible.
      const target = remaining.find((c) => c.id === moveTo) as Col;
      const moved = await appendTasks(tx, columnId, moveTo, "all");
      await recordMoved(tx, moved, deleted, target, actorId);
    }
    await tx.delete(schema.column).where(eq(schema.column.id, columnId));
    await renumber(tx, remaining);
  });
}
