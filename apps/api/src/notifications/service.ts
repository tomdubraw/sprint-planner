import { type Db, schema } from "@sp/db";
import { and, asc, desc, eq, inArray, isNull, lt, lte, max, type SQL, sql } from "drizzle-orm";
import { type AnyPgColumn, alias } from "drizzle-orm/pg-core";
import { memberProjects } from "../http/access";
import type { Tx } from "../tasks/done";

const { notification, project, sprint, task, user, workspace, workspaceMember } = schema;

const PAGE_SIZE = 30;
/** L'interface affiche « 99+ » au-delà de 99. */
const MAX_COUNT = 100;

/**
 * Condition SQL sur `notification` : celles de `userId` qu'il peut lire aujourd'hui. Il faut voir le
 * projet de l'événement et, pour une tâche, son projet actuel. `userId` : une valeur, ou une colonne
 * de la requête.
 */
export function readableNotifications(userId: string | AnyPgColumn): SQL {
  const visible = sql`(select ${project.id} from ${project} where ${memberProjects(userId)})`;
  return sql`(
    ${notification.userId} = ${userId}
    and ${notification.projectId} in ${visible}
    and (
      ${notification.taskId} is null
      or (select ${task.projectId} from ${task} where ${task.id} = ${notification.taskId})
        in ${visible}
    )
  )`;
}

const unreadBy = (userId: string) =>
  and(readableNotifications(userId), isNull(notification.readAt));

export type NotificationDto = {
  id: number;
  type: schema.NotificationType;
  createdAt: string;
  read: boolean;
  /** `name` : null pour un acteur qui n'est pas, ou plus, membre de l'espace. */
  actor: { name: string | null; isSuperAdmin: boolean };
  workspaceId: string;
  workspaceName: string;
  /** Projet de l'événement ; `task.projectId` est le projet actuel de la tâche. */
  projectId: string;
  projectName: string;
  task: { id: string; key: string; title: string; projectId: string } | null;
  sprint: { id: string; name: string } | null;
  data: { from?: string; to?: string };
};

/** Les notifications de `userId` qui répondent à `which`, les plus récentes d'abord. */
export async function describeNotifications(
  db: Pick<Db, "select">,
  userId: string,
  which: SQL | undefined,
  limit: number,
): Promise<NotificationDto[]> {
  const taskProject = alias(project, "task_project");
  const rows = await db
    .select({
      notification,
      actorName: user.name,
      actorIsSuperAdmin: user.isSuperAdmin,
      actorMemberId: workspaceMember.id,
      workspaceId: workspace.id,
      workspaceName: workspace.name,
      projectName: project.name,
      task: { id: task.id, number: task.number, title: task.title, projectId: task.projectId },
      taskProjectKey: taskProject.key,
      sprint: { id: sprint.id, name: sprint.name },
    })
    .from(notification)
    .innerJoin(user, eq(user.id, notification.actorId))
    .innerJoin(project, eq(project.id, notification.projectId))
    .innerJoin(workspace, eq(workspace.id, project.workspaceId))
    .leftJoin(
      workspaceMember,
      and(eq(workspaceMember.workspaceId, workspace.id), eq(workspaceMember.userId, user.id)),
    )
    .leftJoin(task, eq(task.id, notification.taskId))
    .leftJoin(taskProject, eq(taskProject.id, task.projectId))
    .leftJoin(sprint, eq(sprint.id, notification.sprintId))
    .where(and(readableNotifications(userId), which))
    .orderBy(desc(notification.id))
    .limit(limit);
  return rows.map((r) => ({
    id: r.notification.id,
    type: r.notification.type,
    createdAt: r.notification.createdAt.toISOString(),
    read: r.notification.readAt !== null,
    actor: {
      name: r.actorMemberId === null ? null : r.actorName,
      isSuperAdmin: r.actorIsSuperAdmin,
    },
    workspaceId: r.workspaceId,
    workspaceName: r.workspaceName,
    projectId: r.notification.projectId,
    projectName: r.projectName,
    task: r.task && {
      id: r.task.id,
      key: `${r.taskProjectKey}-${r.task.number}`,
      title: r.task.title,
      projectId: r.task.projectId,
    },
    sprint: r.sprint,
    data: r.notification.data,
  }));
}

/** 30 notifications, les plus récentes d'abord ; `nextBefore` demande la page suivante. */
export async function listNotifications(
  db: Db,
  userId: string,
  before?: number,
): Promise<{ items: NotificationDto[]; nextBefore: number | null }> {
  const which = before === undefined ? undefined : lt(notification.id, before);
  const found = await describeNotifications(db, userId, which, PAGE_SIZE + 1);
  const items = found.slice(0, PAGE_SIZE);
  return { items, nextBefore: found.length > PAGE_SIZE ? (items.at(-1)?.id ?? null) : null };
}

/** Nombre de non-lues, 100 au plus. */
export async function countUnread(db: Db, userId: string): Promise<number> {
  const unread = db
    .select({ id: notification.id })
    .from(notification)
    .where(unreadBy(userId))
    .limit(MAX_COUNT);
  return db.$count(unread.as("unread"));
}

/** Plus récente notification non lue de la tâche pour `userId`, hors commentaires. */
export async function unreadUpTo(
  db: Pick<Db, "select">,
  userId: string,
  taskId: string,
): Promise<number | null> {
  const [row] = await db
    .select({ id: max(notification.id) })
    .from(notification)
    .where(and(unreadBy(userId), eq(notification.taskId, taskId), isNull(notification.commentId)));
  return row?.id ?? null;
}

/** Un seul paramètre, quel que soit le nombre d'ids : PostgreSQL en refuse plus de 65 535. */
export const notificationIn = (ids: number[]) =>
  sql`${notification.id} = any(${sql.param(ids)}::bigint[])`;

/** Parmi les commentaires d'une tâche, condition de jointure : non lu par `userId`. */
export const unreadComment = (userId: string) =>
  and(eq(notification.commentId, schema.comment.id), unreadBy(userId));

/**
 * Date les notifications que désigne `which`. Lignes verrouillées d'abord, dans l'ordre des ids :
 * deux marquages simultanés s'attendent sans interblocage.
 */
export async function markNotifications(
  tx: Tx,
  which: SQL | undefined,
  column: "readAt" | "emailedAt",
) {
  const rows = await tx
    .select({ id: notification.id })
    .from(notification)
    .where(which)
    .orderBy(asc(notification.id))
    .for("update");
  if (rows.length === 0) return;
  await tx
    .update(notification)
    .set({ [column]: sql`now()` })
    .where(notificationIn(rows.map((r) => r.id)));
}

export type ReadTarget =
  | { id: number }
  | { upTo: number }
  | { taskId: string; upTo: number }
  | { taskId: string; commentIds: string[] };

/** Marque comme lu ce que `userId` peut lire parmi `target` ; le reste est ignoré. */
export async function markRead(db: Db, userId: string, target: ReadTarget) {
  const which = [unreadBy(userId)];
  if ("id" in target) which.push(eq(notification.id, target.id));
  if ("taskId" in target) which.push(eq(notification.taskId, target.taskId));
  if ("upTo" in target) {
    which.push(lte(notification.id, target.upTo));
    if ("taskId" in target) which.push(isNull(notification.commentId));
  }
  if ("commentIds" in target) which.push(inArray(notification.commentId, target.commentIds));
  await db.transaction((tx) => markNotifications(tx, and(...which), "readAt"));
}
