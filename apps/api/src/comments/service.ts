import { createId } from "@paralleldrive/cuid2";
import { type Db, schema } from "@sp/db";
import { and, asc, eq } from "drizzle-orm";
import { recordActivity } from "../activity/service";
import { notFound } from "../errors";
import { assertCan, canSeeProject, type Membership, superAdminIds } from "../http/access";
import { lockRecipients, notify } from "../notifications/notify";
import { unreadComment } from "../notifications/service";
import { lockTaskInScope } from "../tasks/locks";

export const COMMENT_MAX_LENGTH = 20_000;

export type CommentDto = {
  id: string;
  taskId: string;
  authorId: string;
  authorIsSuperAdmin: boolean;
  body: string;
  createdAt: string;
  editedAt: string | null;
};

function toDto(row: typeof schema.comment.$inferSelect, superAdmins: Set<string>): CommentDto {
  return {
    id: row.id,
    taskId: row.taskId,
    authorId: row.authorId,
    authorIsSuperAdmin: superAdmins.has(row.authorId),
    body: row.body,
    createdAt: row.createdAt.toISOString(),
    editedAt: row.editedAt?.toISOString() ?? null,
  };
}

/**
 * Du plus ancien au plus récent ; `seq` départage deux commentaires de la même milliseconde.
 * `unread` : l'appelant en est notifié et ne l'a pas encore lu. Le projet de la tâche est lu dans la
 * même requête : elle a pu en changer depuis le contrôle de la route.
 */
export async function listComments(
  db: Db,
  m: Membership,
  taskId: string,
): Promise<(CommentDto & { unread: boolean })[]> {
  const rows = await db
    .select({
      projectId: schema.task.projectId,
      comment: schema.comment,
      notificationId: schema.notification.id,
    })
    .from(schema.task)
    .leftJoin(schema.comment, eq(schema.comment.taskId, schema.task.id))
    .leftJoin(schema.notification, unreadComment(m.userId))
    .where(eq(schema.task.id, taskId))
    .orderBy(asc(schema.comment.createdAt), asc(schema.comment.seq));
  if (!rows[0] || !canSeeProject(m, rows[0].projectId)) throw notFound("Task not found");
  const comments = rows.flatMap(({ comment, notificationId }) =>
    comment ? [{ comment, unread: notificationId !== null }] : [],
  );
  const superAdmins = await superAdminIds(
    db,
    comments.map((c) => c.comment.authorId),
  );
  return comments.map(({ comment, unread }) => ({ ...toDto(comment, superAdmins), unread }));
}

/** Vue d'un seul commentaire. */
async function oneDto(db: Pick<Db, "select">, row: typeof schema.comment.$inferSelect) {
  return toDto(row, await superAdminIds(db, [row.authorId]));
}

/**
 * Commenter reste possible dans un sprint clôturé. L'activité `comment_added` ne porte pas le texte ;
 * modifier ou supprimer un commentaire n'écrit rien dans l'historique.
 */
export async function createComment(
  db: Db,
  m: Membership,
  taskId: string,
  body: string,
): Promise<CommentDto> {
  assertCan(m, "comment.create");
  return db.transaction(async (tx) => {
    // Exclusif : de deux premiers commentaires simultanés, le second doit voir l'auteur du premier.
    const task = await lockTaskInScope(tx, m, taskId, "update");
    const commenters = await tx
      .selectDistinct({ id: schema.comment.authorId })
      .from(schema.comment)
      .where(eq(schema.comment.taskId, taskId));
    const recipients = await lockRecipients(tx, {
      actorId: m.userId,
      projectId: task.projectId,
      candidates: [task.authorId, task.assigneeId, ...commenters.map((c) => c.id)].filter(
        (id) => id !== null,
      ),
    });
    const [row] = await tx
      .insert(schema.comment)
      .values({ id: createId(), taskId, authorId: m.userId, body })
      .returning();
    if (!row) throw new Error("comment insert returned no row");
    await recordActivity(tx, [{ taskId, actorId: m.userId, type: "comment_added", data: {} }]);
    await notify(
      tx,
      {
        type: "commented",
        actorId: m.userId,
        projectId: task.projectId,
        taskId,
        commentId: row.id,
      },
      recipients,
    );
    return oneDto(tx, row);
  });
}

/** Le commentaire doit appartenir à `taskId`, sinon 404 : aucun sondage d'identifiants d'une autre tâche. */
async function loadComment(
  db: Pick<Db, "select">,
  taskId: string,
  commentId: string,
  lock?: "update",
) {
  const query = db
    .select()
    .from(schema.comment)
    .where(and(eq(schema.comment.id, commentId), eq(schema.comment.taskId, taskId)));
  const [row] = await (lock ? query.for(lock) : query);
  if (!row) throw notFound("Comment not found");
  return row;
}

/** La portée « les miennes » se juge sur l'auteur du commentaire, pas sur celui de la tâche. */
export async function updateComment(
  db: Db,
  m: Membership,
  taskId: string,
  commentId: string,
  body: string,
): Promise<CommentDto> {
  return db.transaction(async (tx) => {
    await lockTaskInScope(tx, m, taskId, "share");
    const row = await loadComment(tx, taskId, commentId, "update");
    assertCan(m, "comment.update", row.authorId);
    // Même texte : rien ne change, `editedAt` non plus.
    if (row.body === body) return oneDto(tx, row);
    const [updated] = await tx
      .update(schema.comment)
      .set({ body, editedAt: new Date() })
      .where(eq(schema.comment.id, commentId))
      .returning();
    if (!updated) throw notFound("Comment not found");
    return oneDto(tx, updated);
  });
}

export async function deleteComment(
  db: Db,
  m: Membership,
  taskId: string,
  commentId: string,
): Promise<void> {
  await db.transaction(async (tx) => {
    await lockTaskInScope(tx, m, taskId, "share");
    const row = await loadComment(tx, taskId, commentId);
    assertCan(m, "comment.delete", row.authorId);
    await tx.delete(schema.comment).where(eq(schema.comment.id, commentId));
  });
}
