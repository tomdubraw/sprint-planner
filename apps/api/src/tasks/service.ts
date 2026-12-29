import { createId } from "@paralleldrive/cuid2";
import { type Db, schema } from "@sp/db";
import { can } from "@sp/permissions";
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import { generateNKeysBetween } from "fractional-indexing";
import { type ActivityEntry, recordActivity } from "../activity/service";
import { badRequest, conflict, forbidden, notFound } from "../errors";
import { type FieldValues, fieldValuesByTask } from "../fields/service";
import { assertCan, canSeeProject, loadMembership, type Membership } from "../http/access";
import { labelIdsByTask } from "../labels/service";
import { lockRecipients, notify } from "../notifications/notify";
import { unreadUpTo } from "../notifications/service";
import { listTaskRelations, type RelationDto } from "../relations/service";
import { isTaskDone, type Tx } from "./done";
import { lockProjects, lockTaskInScope, lockTaskProjects } from "./locks";
import { rankAtEnd, rankBetween } from "./ranking";

type TaskRow = typeof schema.task.$inferSelect;
type Priority = TaskRow["priority"];

export type TaskDto = Omit<TaskRow, "createdAt" | "updatedAt"> & {
  key: string;
  createdAt: string;
  updatedAt: string;
};

export function toDto(row: TaskRow, projectKey: string): TaskDto {
  return {
    ...row,
    key: `${projectKey}-${row.number}`,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function projectKey(db: Pick<Db, "select">, projectId: string): Promise<string> {
  const [p] = await db
    .select({ key: schema.project.key })
    .from(schema.project)
    .where(eq(schema.project.id, projectId));
  return (p as { key: string }).key;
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
        isNull(schema.task.parentId),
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

/**
 * Comme `loadTask`, mais 404 si la tâche a quitté la portée de l'acteur depuis le contrôle de la
 * route : elle a pu changer de projet entre les deux.
 */
async function loadVisibleTask(db: Pick<Db, "select">, m: Membership, taskId: string) {
  const task = await loadTask(db, taskId);
  if (!canSeeProject(m, task.projectId)) throw notFound("Task not found");
  return task;
}

/**
 * Fige les appartenances de l'espace pendant une assignation : un retrait de membre attend, puis
 * désassigne aussi cette tâche. Partagé, et pris avant tout verrou de projet. Rend l'appartenance de
 * l'acteur relue sous ce verrou : il a pu perdre ses droits pendant l'attente.
 */
async function lockMembers(tx: Tx, m: Membership): Promise<Membership> {
  await tx
    .select({ id: schema.workspace.id })
    .from(schema.workspace)
    .where(eq(schema.workspace.id, m.workspaceId))
    .for("share");
  const actor = await loadMembership(tx, m.userId, m.workspaceId);
  if (!actor) throw notFound("Task not found");
  return actor;
}

async function hasProjectAccess(
  db: Pick<Db, "select">,
  userId: string,
  workspaceId: string,
  projectId: string,
) {
  const m = await loadMembership(db, userId, workspaceId);
  // Un super-admin extérieur à l'espace a une appartenance synthétique : il n'est pas assignable.
  return m !== null && m.memberId !== null && canSeeProject(m, projectId);
}

/**
 * 400 si `assigneeId` ne peut pas recevoir la tâche : pas d'accès au projet, ou compte désactivé.
 * `current` est l'assigné déjà en place : le garder reste permis même désactivé (l'accès au
 * projet, lui, est toujours exigé).
 */
async function assertAssignable(
  db: Pick<Db, "select">,
  assigneeId: string,
  workspaceId: string,
  projectId: string,
  current: string | null = null,
) {
  if (!(await hasProjectAccess(db, assigneeId, workspaceId, projectId))) {
    throw badRequest("Assignee has no access to this project");
  }
  if (assigneeId === current) return;
  const [u] = await db
    .select({ disabledAt: schema.user.disabledAt })
    .from(schema.user)
    .where(eq(schema.user.id, assigneeId));
  if (u?.disabledAt) throw badRequest("Assignee account is disabled");
}

/** Un sprint clôturé est figé : ses tâches ne bougent plus (ni plan, ni board, ni projet). */
async function assertNotInClosedSprint(tx: Pick<Db, "select">, sprintIds: (string | null)[]) {
  const ids = [...new Set(sprintIds.filter((id): id is string => id !== null))];
  if (ids.length === 0) return;
  const [closed] = await tx
    .select({ id: schema.sprint.id })
    .from(schema.sprint)
    .where(and(inArray(schema.sprint.id, ids), eq(schema.sprint.status, "closed")))
    .limit(1);
  if (closed) throw conflict("Task belongs to a closed sprint");
}

type Ref = { id: string; name: string };

async function columnRef(tx: Pick<Db, "select">, id: string): Promise<Ref> {
  const [c] = await tx
    .select({ id: schema.column.id, name: schema.column.name })
    .from(schema.column)
    .where(eq(schema.column.id, id));
  return c as Ref;
}

async function sprintRef(tx: Pick<Db, "select">, id: string | null): Promise<Ref | null> {
  if (id === null) return null;
  const [s] = await tx
    .select({ id: schema.sprint.id, name: schema.sprint.name })
    .from(schema.sprint)
    .where(eq(schema.sprint.id, id));
  return (s as Ref | undefined) ?? null;
}

async function loadTask(db: Pick<Db, "select">, taskId: string) {
  const [t] = await db.select().from(schema.task).where(eq(schema.task.id, taskId));
  if (!t) throw notFound("Task not found");
  return t;
}

export type TaskDetail = TaskDto & {
  parent: { id: string; key: string; title: string } | null;
  subtasks: Array<TaskDto & { done: boolean }>;
  labelIds: string[];
  relations: RelationDto[];
  fieldValues: FieldValues;
  /** Plus récente notification non lue de l'appelant sur cette tâche, hors commentaires. */
  unreadUpTo: number | null;
};

export async function getTaskDetail(db: Db, m: Membership, taskId: string): Promise<TaskDetail> {
  // Avant la tâche : tout changement que cet id annonce figure alors dans la réponse.
  const upTo = await unreadUpTo(db, m.userId, taskId);
  const t = await loadVisibleTask(db, m, taskId);
  const key = await projectKey(db, t.projectId);
  const [parent, subtasks, columns, labels, relations, fieldValues] = await Promise.all([
    t.parentId === null ? null : loadTask(db, t.parentId),
    db
      .select()
      .from(schema.task)
      .where(eq(schema.task.parentId, t.id))
      .orderBy(asc(schema.task.number)),
    db
      .select({ id: schema.column.id, isDone: schema.column.isDone })
      .from(schema.column)
      .where(eq(schema.column.projectId, t.projectId)),
    labelIdsByTask(db, [t.id]),
    listTaskRelations(db, m, t.id),
    fieldValuesByTask(db, [t.id]),
  ]);
  const columnsById = new Map(columns.map((c) => [c.id, c]));
  return {
    ...toDto(t, key),
    parent: parent ? { id: parent.id, key: `${key}-${parent.number}`, title: parent.title } : null,
    subtasks: subtasks.map((s) => ({ ...toDto(s, key), done: isTaskDone(s, columnsById) })),
    labelIds: labels.get(t.id) ?? [],
    relations,
    fieldValues: fieldValues.get(t.id) ?? {},
    unreadUpTo: upTo,
  };
}

export async function getTaskDetailByNumber(
  db: Db,
  m: Membership,
  projectId: string,
  number: number,
): Promise<TaskDetail> {
  const [t] = await db
    .select({ id: schema.task.id })
    .from(schema.task)
    .where(and(eq(schema.task.projectId, projectId), eq(schema.task.number, number)));
  if (!t) throw notFound("Task not found");
  return getTaskDetail(db, m, t.id);
}

export async function createSubtask(
  db: Db,
  m: Membership,
  parentId: string,
  input: { title: string; assigneeId?: string | null },
): Promise<TaskDto> {
  const assigneeId = input.assigneeId ?? null;
  return db.transaction(async (tx) => {
    const actor = assigneeId ? await lockMembers(tx, m) : m;
    const first = await loadVisibleTask(tx, actor, parentId);
    assertCan(actor, first.sprintId ? "task.create_sprint" : "task.create_backlog");
    if (assigneeId) assertCan(actor, "task.assign");
    await lockProjects(tx, [first.projectId]);
    const parent = await loadTask(tx, parentId);
    if (parent.projectId !== first.projectId) throw notFound("Task not found");
    let recipients: string[] = [];
    if (assigneeId) {
      recipients = await lockRecipients(tx, {
        actorId: m.userId,
        projectId: parent.projectId,
        candidates: [assigneeId],
      });
      await assertAssignable(tx, assigneeId, m.workspaceId, parent.projectId);
    }
    if (parent.parentId !== null) throw badRequest("A subtask cannot have subtasks");
    // Le sprint de la parente a pu changer depuis la première lecture.
    assertCan(actor, parent.sprintId ? "task.create_sprint" : "task.create_backlog");
    await assertNotInClosedSprint(tx, [parent.sprintId]);
    const number = await nextNumber(tx, parent.projectId);
    const columnId = await firstOpenColumn(tx, parent.projectId);
    const [created] = await tx
      .insert(schema.task)
      .values({
        id: createId(),
        projectId: parent.projectId,
        number,
        title: input.title,
        columnId,
        assigneeId,
        authorId: m.userId,
        sprintId: parent.sprintId,
        parentId: parent.id,
        // Hors des rangs du plan (seules les parentes y figurent) : le rang de la parente suffit.
        planRank: parent.planRank,
        boardRank: rankAtEnd(await lastBoardRank(tx, columnId)),
      })
      .returning();
    const row = created as TaskRow;
    const key = await projectKey(tx, parent.projectId);
    await recordActivity(tx, [
      { taskId: row.id, actorId: m.userId, type: "created", data: {} },
      {
        taskId: parent.id,
        actorId: m.userId,
        type: "subtask_added",
        data: { id: row.id, key: `${key}-${number}` },
      },
    ]);
    await notify(
      tx,
      { type: "assigned", actorId: m.userId, projectId: row.projectId, taskId: row.id },
      recipients,
    );
    return toDto(row, key);
  });
}

/** Sous-tâches des parentes données, dans l'ordre des numéros. */
async function subtasksOf(tx: Pick<Db, "select">, parentIds: string[]): Promise<TaskRow[]> {
  if (parentIds.length === 0) return [];
  return tx
    .select()
    .from(schema.task)
    .where(inArray(schema.task.parentId, parentIds))
    .orderBy(asc(schema.task.number));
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
  const assigneeId = input.assigneeId ?? null;
  const authorize = (actor: Membership) => {
    assertCan(actor, sprintId ? "task.create_sprint" : "task.create_backlog");
    if (assigneeId) assertCan(actor, "task.assign");
  };
  authorize(m);

  return db.transaction(async (tx) => {
    if (assigneeId) {
      const actor = await lockMembers(tx, m);
      if (!canSeeProject(actor, project.id)) throw notFound("Project not found");
      authorize(actor);
    }
    await lockProjects(tx, [project.id]);
    let recipients: string[] = [];
    if (assigneeId) {
      recipients = await lockRecipients(tx, {
        actorId: m.userId,
        projectId: project.id,
        candidates: [assigneeId],
      });
      await assertAssignable(tx, assigneeId, project.workspaceId, project.id);
    }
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
    const row = created as TaskRow;
    await recordActivity(tx, [{ taskId: row.id, actorId: m.userId, type: "created", data: {} }]);
    await notify(
      tx,
      { type: "assigned", actorId: m.userId, projectId: project.id, taskId: row.id },
      recipients,
    );
    return toDto(row, await projectKey(tx, project.id));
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
    /** Version de la description sur laquelle le client a travaillé ; jamais écrite comme colonne. */
    expectedDescriptionVersion?: number;
  },
): Promise<TaskDto> {
  const task = await loadVisibleTask(db, m, taskId);
  const { assigneeId, expectedDescriptionVersion, ...fields } = input;
  const hasFields = Object.values(fields).some((v) => v !== undefined);
  const authorize = (actor: Membership) => {
    if (hasFields) assertCan(actor, "task.update", task.authorId);
    if (assigneeId !== undefined) assertCan(actor, "task.assign", task.authorId);
  };
  authorize(m);
  const set = { ...fields, ...(assigneeId !== undefined ? { assigneeId } : {}) };
  const defined = Object.fromEntries(Object.entries(set).filter(([, v]) => v !== undefined));
  if (Object.keys(defined).length === 0) return toDto(task, await projectKey(db, task.projectId));
  return db.transaction(async (tx) => {
    const actor = assigneeId ? await lockMembers(tx, m) : m;
    const before = await lockTaskInScope(tx, actor, taskId, "update");
    // La demande visait la tâche dans son projet d'avant l'attente.
    if (before.projectId !== task.projectId) throw conflict("Task changed projects; retry");
    let recipients: string[] = [];
    if (assigneeId) {
      authorize(actor);
      if (assigneeId !== before.assigneeId) {
        recipients = await lockRecipients(tx, {
          actorId: m.userId,
          projectId: before.projectId,
          candidates: [assigneeId],
        });
      }
      await assertAssignable(tx, assigneeId, m.workspaceId, before.projectId, before.assigneeId);
    }
    const descriptionChanged =
      fields.description !== undefined && fields.description !== before.description;
    if (descriptionChanged && expectedDescriptionVersion !== before.descriptionVersion) {
      throw conflict("Description was modified");
    }
    const [row] = await tx
      .update(schema.task)
      .set(
        descriptionChanged
          ? { ...defined, descriptionVersion: sql`${schema.task.descriptionVersion} + 1` }
          : defined,
      )
      .where(eq(schema.task.id, taskId))
      .returning();
    const after = row as TaskRow;
    const changes: ActivityEntry[] = [];
    const push = (data: Record<string, unknown>) =>
      changes.push({ taskId, actorId: m.userId, type: "field_changed", data });
    if (after.title !== before.title) {
      push({ field: "title", from: before.title, to: after.title });
    }
    if (after.description !== before.description) push({ field: "description" });
    if (after.priority !== before.priority) {
      push({ field: "priority", from: before.priority, to: after.priority });
    }
    if (after.startDate !== before.startDate) {
      push({ field: "startDate", from: before.startDate, to: after.startDate });
    }
    if (after.dueDate !== before.dueDate) {
      push({ field: "dueDate", from: before.dueDate, to: after.dueDate });
    }
    if (after.assigneeId !== before.assigneeId) {
      push({ field: "assignee", from: before.assigneeId, to: after.assigneeId });
    }
    await recordActivity(tx, changes);
    await notify(
      tx,
      { type: "assigned", actorId: m.userId, projectId: after.projectId, taskId },
      recipients,
    );
    return toDto(after, await projectKey(tx, after.projectId));
  });
}

/**
 * La parente emporte ses sous-tâches (comme Jira), mais chacune doit pouvoir être supprimée par
 * l'acteur : en portée « les miennes », une sous-tâche d'un autre bloque la suppression.
 */
export async function deleteTask(db: Db, m: Membership, taskId: string) {
  const task = await loadVisibleTask(db, m, taskId);
  assertCan(m, "task.delete", task.authorId);
  await db.transaction(async (tx) => {
    // Sous le verrou du projet, aucune sous-tâche ne s'ajoute avant la suppression.
    await lockTaskProjects(tx, m, [taskId]);
    // La tâche a pu changer de projet depuis le contrôle d'accès de la route (déplacements dans l'espace).
    // Le numéro change avec le projet : la clé de `subtask_removed` se lit ici, pas avant la transaction.
    const [locked] = await tx
      .select({
        projectId: schema.task.projectId,
        number: schema.task.number,
        parentId: schema.task.parentId,
      })
      .from(schema.task)
      .where(eq(schema.task.id, taskId));
    if (!locked || !canSeeProject(m, locked.projectId)) throw notFound("Task not found");
    const subtasks = await tx
      .select({ authorId: schema.task.authorId })
      .from(schema.task)
      .where(eq(schema.task.parentId, taskId));
    if (
      subtasks.some(
        (s) => !can(m.grants, "task.delete", { actorId: m.userId, authorId: s.authorId }),
      )
    ) {
      throw forbidden("Subtasks of other members prevent deleting this task");
    }
    if (locked.parentId !== null) {
      const key = await projectKey(tx, locked.projectId);
      await recordActivity(tx, [
        {
          taskId: locked.parentId,
          actorId: m.userId,
          type: "subtask_removed",
          data: { key: `${key}-${locked.number}` },
        },
      ]);
    }
    await tx.delete(schema.task).where(eq(schema.task.id, taskId));
  });
}

export async function moveTaskToProject(
  db: Db,
  m: Membership,
  taskId: string,
  targetProjectId: string,
): Promise<TaskDto> {
  const task = await loadVisibleTask(db, m, taskId);
  assertCan(m, "task.move", task.authorId);
  if (task.parentId !== null) throw badRequest("A subtask moves with its parent");

  const [target] = await db
    .select({ id: schema.project.id, workspaceId: schema.project.workspaceId })
    .from(schema.project)
    .where(eq(schema.project.id, targetProjectId));
  if (!target || target.workspaceId !== m.workspaceId) throw notFound("Project not found");
  if (!canSeeProject(m, target.id)) throw notFound("Project not found");
  assertCan(m, "task.create_backlog");
  if (target.id === task.projectId) throw badRequest("Task is already in this project");

  // Un assigné garde sa tâche s'il a accès au projet cible (résultat mémorisé par assigné).
  const access = new Map<string, boolean>();
  const keeps = async (conn: Pick<Db, "select">, assigneeId: string | null) => {
    if (assigneeId === null) return false;
    if (!access.has(assigneeId)) {
      access.set(
        assigneeId,
        await hasProjectAccess(conn, assigneeId, target.workspaceId, target.id),
      );
    }
    return access.get(assigneeId) === true;
  };

  return db.transaction(async (tx) => {
    const actor = await lockMembers(tx, m);
    if (![task.projectId, target.id].every((id) => canSeeProject(actor, id))) {
      throw notFound("Task not found");
    }
    assertCan(actor, "task.move", task.authorId);
    assertCan(actor, "task.create_backlog");
    await lockProjects(tx, [task.projectId, target.id]);
    const current = await loadTask(tx, taskId);
    if (current.projectId !== task.projectId) throw notFound("Task not found");
    await assertNotInClosedSprint(tx, [current.sprintId]);
    const subtasks = await subtasksOf(tx, [taskId]);
    const fromKey = await projectKey(tx, current.projectId);
    const toKey = await projectKey(tx, target.id);
    const columnId = await firstOpenColumn(tx, target.id);
    let boardRank = await lastBoardRank(tx, columnId);
    const activity: ActivityEntry[] = [];
    let moved: TaskRow | undefined;
    for (const t of [current, ...subtasks]) {
      const assigneeId = (await keeps(tx, t.assigneeId)) ? t.assigneeId : null;
      const number = await nextNumber(tx, target.id);
      boardRank = rankAtEnd(boardRank);
      const [row] = await tx
        .update(schema.task)
        .set({
          projectId: target.id,
          number,
          sprintId: null,
          columnId,
          assigneeId,
          planRank:
            t.id === taskId ? rankAtEnd(await lastPlanRank(tx, target.id, null)) : undefined,
          boardRank,
        })
        .where(eq(schema.task.id, t.id))
        .returning();
      if (t.id === taskId) moved = row;
      activity.push({
        taskId: t.id,
        actorId: m.userId,
        type: "project_moved",
        data: {
          fromProjectId: current.projectId,
          fromKey: `${fromKey}-${t.number}`,
          toKey: `${toKey}-${number}`,
        },
      });
    }
    // Les champs sont ceux du projet d'origine : leurs valeurs ne suivent pas.
    await tx.delete(schema.taskFieldValue).where(
      inArray(
        schema.taskFieldValue.taskId,
        [current, ...subtasks].map((t) => t.id),
      ),
    );
    await recordActivity(tx, activity);
    return toDto(moved as TaskRow, toKey);
  });
}

type Neighbours = { afterTaskId?: string; beforeTaskId?: string };
type Ranked = { id: string; rank: string };

/**
 * Position d'insertion parmi `visible` (sans la tâche déplacée, triée) et rangs voisins.
 * `afterTaskId` précède immédiatement la tâche déplacée, `beforeTaskId` la suit.
 */
function locate(
  visible: Ranked[],
  movedId: string,
  { afterTaskId, beforeTaskId }: Neighbours,
): { index: number } {
  if (afterTaskId === movedId || beforeTaskId === movedId) {
    throw badRequest("A task cannot be its own neighbour");
  }
  const find = (id: string) => {
    const i = visible.findIndex((t) => t.id === id);
    if (i < 0) throw badRequest("Neighbour is not in the target section");
    return i;
  };
  const afterIdx = afterTaskId === undefined ? null : find(afterTaskId);
  const beforeIdx = beforeTaskId === undefined ? null : find(beforeTaskId);
  if (afterIdx !== null && beforeIdx !== null) {
    if (beforeIdx !== afterIdx + 1) throw badRequest("Neighbours are not adjacent");
    return { index: beforeIdx };
  }
  if (afterIdx !== null) return { index: afterIdx + 1 };
  if (beforeIdx !== null) return { index: beforeIdx };
  return { index: visible.length };
}

/**
 * Calcule le rang de la tâche déplacée. `full` est l'ordre complet de la section ou colonne
 * (sans la tâche) ; `visible` en est le sous-ensemble où se jugent voisins et adjacence
 * (mêmes objets). Des rangs voisins égaux ou inversés déclenchent un rééquilibrage de `full`.
 * `noop` : la position demandée est la position actuelle (rien à écrire).
 */
async function placeRank(
  full: Ranked[],
  visible: Ranked[],
  movedId: string,
  currentRank: string,
  neighbours: Neighbours,
  writeRank: (id: string, rank: string) => Promise<unknown>,
): Promise<{ rank: string; noop: boolean }> {
  const { index } = locate(visible, movedId, neighbours);
  const lower = visible[index - 1]?.rank ?? null;
  const upper = visible[index]?.rank ?? null;
  if (lower === null || upper === null || lower < upper) {
    const currentIndex = visible.filter((t) => t.rank < currentRank).length;
    return { rank: rankBetween(lower, upper), noop: currentIndex === index };
  }
  const keys = generateNKeysBetween(null, null, full.length);
  for (const [i, t] of full.entries()) {
    t.rank = keys[i] as string;
    await writeRank(t.id, t.rank);
  }
  return {
    rank: rankBetween(visible[index - 1]?.rank ?? null, visible[index]?.rank ?? null),
    noop: false,
  };
}

async function lockedTask(tx: Tx, m: Membership, taskId: string) {
  const first = await loadVisibleTask(tx, m, taskId);
  await lockProjects(tx, [first.projectId]);
  const task = await loadTask(tx, taskId);
  if (task.projectId !== first.projectId) throw notFound("Task not found");
  assertCan(m, "task.move", task.authorId);
  await assertNotInClosedSprint(tx, [task.sprintId]);
  return task;
}

/** Sprint cible : du même projet et non clôturé (`null` = backlog). */
async function assertOpenSprint(tx: Tx, projectId: string, sprintId: string | null) {
  if (sprintId === null) return;
  const [sp] = await tx
    .select({ projectId: schema.sprint.projectId, status: schema.sprint.status })
    .from(schema.sprint)
    .where(eq(schema.sprint.id, sprintId));
  if (!sp || sp.projectId !== projectId) throw badRequest("Sprint not found in this project");
  if (sp.status === "closed") throw badRequest("Sprint is closed");
}

function sectionTasks(tx: Tx, projectId: string, sprintId: string | null) {
  return tx
    .select({ id: schema.task.id, rank: schema.task.planRank })
    .from(schema.task)
    .where(
      and(
        eq(schema.task.projectId, projectId),
        isNull(schema.task.parentId),
        sprintId === null ? isNull(schema.task.sprintId) : eq(schema.task.sprintId, sprintId),
      ),
    )
    .orderBy(sql`${schema.task.planRank} COLLATE "C" ASC`, asc(schema.task.id));
}

/** Met toutes les sous-tâches des parentes dans `sprintId` ; renvoie ces sous-tâches. */
export async function carrySubtasks(
  tx: Tx,
  parentIds: string[],
  sprintId: string | null,
): Promise<TaskRow[]> {
  const subtasks = await subtasksOf(tx, parentIds);
  if (subtasks.length > 0) {
    await tx
      .update(schema.task)
      .set({ sprintId })
      .where(
        inArray(
          schema.task.id,
          subtasks.map((t) => t.id),
        ),
      );
  }
  return subtasks;
}

export async function moveTaskPlan(
  db: Db,
  m: Membership,
  taskId: string,
  input: Neighbours & { sprintId: string | null },
): Promise<TaskDto> {
  return db.transaction(async (tx) => {
    const task = await lockedTask(tx, m, taskId);
    if (task.parentId !== null) throw badRequest("A subtask moves with its parent");
    await assertOpenSprint(tx, task.projectId, input.sprintId);
    const section = await sectionTasks(tx, task.projectId, input.sprintId);
    const others = section.filter((t) => t.id !== taskId);
    const { rank, noop } = await placeRank(others, others, taskId, task.planRank, input, (id, r) =>
      tx.update(schema.task).set({ planRank: r }).where(eq(schema.task.id, id)),
    );
    const key = await projectKey(tx, task.projectId);
    if (task.sprintId === input.sprintId && noop) return toDto(task, key);
    const [row] = await tx
      .update(schema.task)
      .set({ sprintId: input.sprintId, planRank: rank })
      .where(eq(schema.task.id, taskId))
      .returning();
    if (task.sprintId !== input.sprintId) {
      const subtasks = await carrySubtasks(tx, [taskId], input.sprintId);
      const data = {
        from: await sprintRef(tx, task.sprintId),
        to: await sprintRef(tx, input.sprintId),
      };
      await recordActivity(
        tx,
        [taskId, ...subtasks.map((t) => t.id)].map((id) => ({
          taskId: id,
          actorId: m.userId,
          type: "sprint_changed" as const,
          data,
        })),
      );
    }
    return toDto(row as TaskRow, key);
  });
}

export async function moveTaskBoard(
  db: Db,
  m: Membership,
  taskId: string,
  input: Neighbours & { columnId: string },
): Promise<TaskDto> {
  return db.transaction(async (tx) => {
    const task = await lockedTask(tx, m, taskId);
    const [col] = await tx
      .select({ projectId: schema.column.projectId })
      .from(schema.column)
      .where(eq(schema.column.id, input.columnId));
    if (!col || col.projectId !== task.projectId)
      throw badRequest("Column not found in this project");
    const column = await tx
      .select({ id: schema.task.id, rank: schema.task.boardRank, sprintId: schema.task.sprintId })
      .from(schema.task)
      .where(eq(schema.task.columnId, input.columnId))
      .orderBy(sql`${schema.task.boardRank} COLLATE "C" ASC`, asc(schema.task.id));
    const others = column.filter((t) => t.id !== taskId);
    // Le board n'affiche que les tâches du sprint de la tâche déplacée.
    const visible = others.filter((t) => t.sprintId === task.sprintId);
    const statusChanged = task.columnId !== input.columnId;
    // Avant `placeRank`, qui peut réécrire des rangs.
    const recipients = statusChanged
      ? await lockRecipients(tx, {
          actorId: m.userId,
          projectId: task.projectId,
          candidates: [task.authorId, task.assigneeId].filter((id) => id !== null),
        })
      : [];
    const { rank, noop } = await placeRank(
      others,
      visible,
      taskId,
      task.boardRank,
      input,
      (id, r) => tx.update(schema.task).set({ boardRank: r }).where(eq(schema.task.id, id)),
    );
    const key = await projectKey(tx, task.projectId);
    if (!statusChanged && noop) return toDto(task, key);
    const [row] = await tx
      .update(schema.task)
      .set({ columnId: input.columnId, boardRank: rank })
      .where(eq(schema.task.id, taskId))
      .returning();
    if (statusChanged) {
      const from = await columnRef(tx, task.columnId);
      const to = await columnRef(tx, input.columnId);
      await recordActivity(tx, [
        { taskId, actorId: m.userId, type: "status_changed", data: { from, to } },
      ]);
      await notify(
        tx,
        {
          type: "status_changed",
          actorId: m.userId,
          projectId: task.projectId,
          taskId,
          data: { from: from.name, to: to.name },
        },
        recipients,
      );
    }
    return toDto(row as TaskRow, key);
  });
}

export async function bulkMoveTasksPlan(
  db: Db,
  m: Membership,
  projectId: string,
  input: { taskIds: string[]; sprintId: string | null },
): Promise<TaskDto[]> {
  if (new Set(input.taskIds).size !== input.taskIds.length) {
    throw badRequest("Duplicate task ids");
  }
  return db.transaction(async (tx) => {
    await lockProjects(tx, [projectId]);
    const rows = await tx
      .select()
      .from(schema.task)
      .where(and(eq(schema.task.projectId, projectId), inArray(schema.task.id, input.taskIds)));
    if (rows.length !== input.taskIds.length) throw badRequest("Unknown task in this project");
    if (rows.some((t) => t.parentId !== null)) throw badRequest("A subtask moves with its parent");
    for (const t of rows) assertCan(m, "task.move", t.authorId);
    await assertNotInClosedSprint(
      tx,
      rows.map((t) => t.sprintId),
    );
    await assertOpenSprint(tx, projectId, input.sprintId);

    const key = await projectKey(tx, projectId);
    let last = await lastPlanRank(tx, projectId, input.sprintId);
    const moved: TaskDto[] = [];
    const toRef = await sprintRef(tx, input.sprintId);
    const fromRefs = new Map<string | null, Ref | null>();
    const activity: ActivityEntry[] = [];
    const before = new Map(rows.map((t) => [t.id, t.sprintId]));
    for (const id of input.taskIds) {
      const from = before.get(id) as string | null;
      if (from !== input.sprintId) {
        if (!fromRefs.has(from)) fromRefs.set(from, await sprintRef(tx, from));
        activity.push({
          taskId: id,
          actorId: m.userId,
          type: "sprint_changed",
          data: { from: fromRefs.get(from), to: toRef },
        });
      }
    }
    const subtasks = await carrySubtasks(tx, input.taskIds, input.sprintId);
    for (const t of subtasks) {
      const from = before.get(t.parentId as string) as string | null;
      if (from !== input.sprintId) {
        activity.push({
          taskId: t.id,
          actorId: m.userId,
          type: "sprint_changed",
          data: { from: fromRefs.get(from), to: toRef },
        });
      }
    }
    await recordActivity(tx, activity);
    for (const id of input.taskIds) {
      last = rankAtEnd(last);
      const [row] = await tx
        .update(schema.task)
        .set({ sprintId: input.sprintId, planRank: last })
        .where(eq(schema.task.id, id))
        .returning();
      moved.push(toDto(row as TaskRow, key));
    }
    return moved;
  });
}
