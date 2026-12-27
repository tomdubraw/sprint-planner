import { createId } from "@paralleldrive/cuid2";
import { type Db, schema } from "@sp/db";
import { and, asc, eq, inArray, type SQL, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { recordActivity } from "../activity/service";
import { isUniqueViolation } from "../db-errors";
import { badRequest, conflict, notFound } from "../errors";
import { assertCan, canSeeProject, type Membership } from "../http/access";
import { isTaskDone, type Tx } from "../tasks/done";
import { lockTaskProjects } from "../tasks/locks";

/** `blocked_by` n'existe pas en base : c'est un `blocks` lu depuis la cible. */
export type RelationType = "relates" | "blocks" | "blocked_by";

export type RelationDto = {
  id: string;
  type: RelationType;
  task: { id: string; key: string; title: string; done: boolean };
};

type TaskRef = {
  id: string;
  title: string;
  authorId: string;
  projectId: string;
  workspaceId: string;
  key: string;
  parentId: string | null;
};

async function loadRef(db: Pick<Db, "select">, taskId: string): Promise<TaskRef | undefined> {
  const [row] = await db
    .select({
      id: schema.task.id,
      title: schema.task.title,
      authorId: schema.task.authorId,
      projectId: schema.task.projectId,
      parentId: schema.task.parentId,
      workspaceId: schema.project.workspaceId,
      key: sql<string>`${schema.project.key} || '-' || ${schema.task.number}`,
    })
    .from(schema.task)
    .innerJoin(schema.project, eq(schema.project.id, schema.task.projectId))
    .where(eq(schema.task.id, taskId));
  return row;
}

/** Vue d'une relation stockée depuis la tâche `from`. */
function typeSeenFrom(stored: "relates" | "blocks", isSource: boolean): RelationType {
  if (stored === "relates") return "relates";
  return isSource ? "blocks" : "blocked_by";
}

/**
 * Terminée au sens de `isTaskDone` (colonne « terminé » et sous-tâches toutes terminées), pour chaque
 * tâche de `taskIds` : deux requêtes quel que soit leur nombre.
 */
export async function doneByTask(
  db: Pick<Db, "select">,
  taskIds: string[],
): Promise<Map<string, boolean>> {
  const out = new Map<string, boolean>();
  if (taskIds.length === 0) return out;
  const [own, subs] = await Promise.all([
    db
      .select({ id: schema.task.id, columnId: schema.task.columnId, isDone: schema.column.isDone })
      .from(schema.task)
      .innerJoin(schema.column, eq(schema.column.id, schema.task.columnId))
      .where(inArray(schema.task.id, taskIds)),
    db
      .select({
        parentId: schema.task.parentId,
        columnId: schema.task.columnId,
        isDone: schema.column.isDone,
      })
      .from(schema.task)
      .innerJoin(schema.column, eq(schema.column.id, schema.task.columnId))
      .where(inArray(schema.task.parentId, taskIds)),
  ]);
  const columnsById = new Map<string, { isDone: boolean }>();
  for (const r of [...own, ...subs]) columnsById.set(r.columnId, { isDone: r.isDone });
  const subsOf = new Map<string, { columnId: string }[]>();
  for (const s of subs) {
    const list = subsOf.get(s.parentId as string) ?? [];
    list.push(s);
    subsOf.set(s.parentId as string, list);
  }
  for (const t of own) out.set(t.id, isTaskDone(t, columnsById, subsOf.get(t.id)));
  return out;
}

/** Relations de `taskId` dont l'autre tâche est visible par `m`, de la plus ancienne à la plus récente. */
export async function listTaskRelations(
  db: Pick<Db, "select">,
  m: Membership,
  taskId: string,
): Promise<RelationDto[]> {
  const r = schema.taskRelation;
  const other = alias(schema.task, "other");
  const rows = await db
    .select({
      id: r.id,
      type: r.type,
      isSource: sql<boolean>`${r.sourceTaskId} = ${taskId}`,
      taskId: other.id,
      title: other.title,
      projectId: other.projectId,
      key: sql<string>`${schema.project.key} || '-' || ${other.number}`,
    })
    .from(r)
    .innerJoin(
      other,
      eq(
        other.id,
        sql`case when ${r.sourceTaskId} = ${taskId} then ${r.targetTaskId} else ${r.sourceTaskId} end`,
      ),
    )
    .innerJoin(schema.project, eq(schema.project.id, other.projectId))
    .where(
      and(
        sql`(${r.sourceTaskId} = ${taskId} or ${r.targetTaskId} = ${taskId})`,
        eq(schema.project.workspaceId, m.workspaceId),
      ),
    )
    .orderBy(asc(r.createdAt), asc(r.id));
  const visible = rows.filter((row) => canSeeProject(m, row.projectId));
  const done = await doneByTask(
    db,
    visible.map((row) => row.taskId),
  );
  return visible.map((row) => ({
    id: row.id,
    type: typeSeenFrom(row.type, row.isSource),
    task: { id: row.taskId, key: row.key, title: row.title, done: done.get(row.taskId) === true },
  }));
}

/**
 * Parmi les tâches qui satisfont `where`, celles qu'une tâche visible par `m` et non terminée bloque.
 * Une seule requête pour toute la vue (jointure sur le bloqueur et ses sous-tâches).
 */
export async function blockedTaskIds(
  db: Pick<Db, "select">,
  m: Membership,
  where: SQL,
): Promise<Set<string>> {
  const r = schema.taskRelation;
  const blocker = alias(schema.task, "blocker");
  const blockerColumn = alias(schema.column, "blocker_column");
  const child = alias(schema.task, "blocker_child");
  const childColumn = alias(schema.column, "blocker_child_column");
  const rows = await db
    .select({
      blockedId: r.targetTaskId,
      blockerId: blocker.id,
      blockerColumnId: blocker.columnId,
      projectId: blocker.projectId,
      blockerColumnDone: blockerColumn.isDone,
      childColumnId: child.columnId,
      childColumnDone: childColumn.isDone,
    })
    .from(r)
    .innerJoin(schema.task, eq(schema.task.id, r.targetTaskId))
    .innerJoin(blocker, eq(blocker.id, r.sourceTaskId))
    .innerJoin(blockerColumn, eq(blockerColumn.id, blocker.columnId))
    .leftJoin(child, eq(child.parentId, blocker.id))
    .leftJoin(childColumn, eq(childColumn.id, child.columnId))
    .where(and(eq(r.type, "blocks"), where));
  // Une ligne par (bloquée, bloqueur, sous-tâche) : on regroupe puis on applique `isTaskDone`.
  const columnsById = new Map<string, { isDone: boolean }>();
  const pairs = new Map<
    string,
    { blockedId: string; blocker: { columnId: string }; children: { columnId: string }[] }
  >();
  for (const row of rows) {
    if (!canSeeProject(m, row.projectId)) continue;
    columnsById.set(row.blockerColumnId, { isDone: row.blockerColumnDone });
    const key = `${row.blockedId}:${row.blockerId}`;
    let pair = pairs.get(key);
    if (!pair) {
      pair = {
        blockedId: row.blockedId,
        blocker: { columnId: row.blockerColumnId },
        children: [],
      };
      pairs.set(key, pair);
    }
    if (row.childColumnId !== null) {
      columnsById.set(row.childColumnId, { isDone: row.childColumnDone === true });
      pair.children.push({ columnId: row.childColumnId });
    }
  }
  const out = new Set<string>();
  for (const p of pairs.values()) {
    if (!isTaskDone(p.blocker, columnsById, p.children)) out.add(p.blockedId);
  }
  return out;
}

/**
 * Verrouille les projets des deux tâches puis les deux tâches, toujours dans l'ordre des ids : même
 * ordre que les écrivains du plan (projet puis tâches), pas d'interblocage avec eux ni entre deux appels croisés.
 */
async function lockTasks(tx: Tx, m: Membership, ids: string[]): Promise<number> {
  await lockTaskProjects(tx, m, ids);
  let found = 0;
  for (const id of [...ids].sort()) {
    const rows = await tx
      .select({ id: schema.task.id })
      .from(schema.task)
      .where(eq(schema.task.id, id))
      .for("update");
    found += rows.length;
  }
  return found;
}

/** Dans l'espace de `m` et dans un projet qu'il voit. */
function inScope(m: Membership, ref: TaskRef | undefined): ref is TaskRef {
  return ref !== undefined && ref.workspaceId === m.workspaceId && canSeeProject(m, ref.projectId);
}

export async function createRelation(
  db: Db,
  m: Membership,
  taskId: string,
  input: { targetTaskId: string; type: RelationType },
): Promise<RelationDto> {
  const first = await loadRef(db, taskId);
  if (!first) throw notFound("Task not found");
  assertCan(m, "task.update", first.authorId);
  if (input.targetTaskId === taskId) throw badRequest("A task cannot be related to itself");
  const second = await loadRef(db, input.targetTaskId);
  if (!inScope(m, second)) throw notFound("Task not found");
  // Une parente n'est terminée qu'avec ses sous-tâches : un blocage entre elles ne se lèverait jamais.
  // La parente d'une tâche ne change jamais : pas besoin du verrou.
  if (input.type !== "relates" && (first.parentId === second.id || second.parentId === first.id)) {
    throw badRequest("A parent and its subtask cannot block each other");
  }
  const stored = input.type === "blocked_by" ? "blocks" : input.type;

  return db.transaction(async (tx) => {
    if ((await lockTasks(tx, m, [taskId, input.targetTaskId])) !== 2) {
      throw notFound("Task not found");
    }
    // Sous verrou : une tâche a pu changer de projet depuis les lectures ci-dessus.
    const [self, target] = await Promise.all([
      loadRef(tx, taskId),
      loadRef(tx, input.targetTaskId),
    ]);
    if (!inScope(m, self) || !inScope(m, target)) throw notFound("Task not found");
    const [sourceId, targetId] =
      input.type === "blocked_by" ? [target.id, self.id] : [self.id, target.id];
    const id = createId();
    try {
      await tx.insert(schema.taskRelation).values({
        id,
        sourceTaskId: sourceId,
        targetTaskId: targetId,
        type: stored,
        createdBy: m.userId,
      });
    } catch (err) {
      // Index unique sur la paire non ordonnée : couvre le doublon, le sens inverse et le cycle de deux.
      if (isUniqueViolation(err)) throw conflict("These tasks are already related");
      throw err;
    }
    const reverse =
      input.type === "blocked_by" ? "blocks" : input.type === "blocks" ? "blocked_by" : "relates";
    await recordActivity(tx, [
      {
        taskId: self.id,
        actorId: m.userId,
        type: "relation_added",
        data: { type: input.type, key: target.key, projectId: target.projectId },
      },
      {
        taskId: target.id,
        actorId: m.userId,
        type: "relation_added",
        data: { type: reverse, key: self.key, projectId: self.projectId },
      },
    ]);
    const done = await doneByTask(tx, [target.id]);
    return {
      id,
      type: input.type,
      task: {
        id: target.id,
        key: target.key,
        title: target.title,
        done: done.get(target.id) === true,
      },
    };
  });
}

/**
 * Supprime la relation depuis l'une de ses deux tâches. La suppression d'une *tâche* supprime ses
 * relations en cascade, sans entrée d'historique sur l'autre tâche : ce n'est pas un changement de celle-ci.
 */
export async function deleteRelation(db: Db, m: Membership, taskId: string, relationId: string) {
  const first = await loadRef(db, taskId);
  if (!first) throw notFound("Task not found");
  const r = schema.taskRelation;
  const [rel] = await db
    .select()
    .from(r)
    .where(
      and(
        eq(r.id, relationId),
        sql`(${r.sourceTaskId} = ${taskId} or ${r.targetTaskId} = ${taskId})`,
      ),
    );
  if (!rel) throw notFound("Relation not found");
  const otherId = rel.sourceTaskId === taskId ? rel.targetTaskId : rel.sourceTaskId;
  if (!inScope(m, await loadRef(db, otherId))) throw notFound("Relation not found");
  assertCan(m, "task.update", first.authorId);

  await db.transaction(async (tx) => {
    await lockTasks(tx, m, [taskId, otherId]);
    const [self, other] = await Promise.all([loadRef(tx, taskId), loadRef(tx, otherId)]);
    if (!inScope(m, self) || !inScope(m, other)) throw notFound("Relation not found");
    const deleted = await tx.delete(r).where(eq(r.id, relationId)).returning({ id: r.id });
    if (deleted.length === 0) throw notFound("Relation not found");
    const isSource = rel.sourceTaskId === taskId;
    await recordActivity(tx, [
      {
        taskId: self.id,
        actorId: m.userId,
        type: "relation_removed",
        data: {
          type: typeSeenFrom(rel.type, isSource),
          key: other.key,
          projectId: other.projectId,
        },
      },
      {
        taskId: other.id,
        actorId: m.userId,
        type: "relation_removed",
        data: { type: typeSeenFrom(rel.type, !isSource), key: self.key, projectId: self.projectId },
      },
    ]);
  });
}
