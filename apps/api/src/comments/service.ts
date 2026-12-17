import { createId } from "@paralleldrive/cuid2";
import { type Db, schema } from "@sp/db";
import { and, asc, eq } from "drizzle-orm";
import { recordActivity } from "../activity/service";
import { notFound } from "../errors";
import { assertCan, type Membership } from "../http/access";

export const COMMENT_MAX_LENGTH = 20_000;

export type CommentDto = {
  id: string;
  taskId: string;
  authorId: string;
  body: string;
  createdAt: string;
  editedAt: string | null;
};

function toDto(row: typeof schema.comment.$inferSelect): CommentDto {
  return {
    id: row.id,
    taskId: row.taskId,
    authorId: row.authorId,
    body: row.body,
    createdAt: row.createdAt.toISOString(),
    editedAt: row.editedAt?.toISOString() ?? null,
  };
}

/** Du plus ancien au plus récent ; `seq` départage deux commentaires de la même milliseconde. */
export async function listComments(db: Db, taskId: string): Promise<CommentDto[]> {
  const rows = await db
    .select()
    .from(schema.comment)
    .where(eq(schema.comment.taskId, taskId))
    .orderBy(asc(schema.comment.createdAt), asc(schema.comment.seq));
  return rows.map(toDto);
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
    // Verrou partagé : la tâche ne peut pas être supprimée avant la fin de la transaction.
    const [task] = await tx
      .select({ id: schema.task.id })
      .from(schema.task)
      .where(eq(schema.task.id, taskId))
      .for("share");
    if (!task) throw notFound("Task not found");
    const [row] = await tx
      .insert(schema.comment)
      .values({ id: createId(), taskId, authorId: m.userId, body })
      .returning();
    if (!row) throw new Error("comment insert returned no row");
    await recordActivity(tx, [{ taskId, actorId: m.userId, type: "comment_added", data: {} }]);
    return toDto(row);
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
    const row = await loadComment(tx, taskId, commentId, "update");
    assertCan(m, "comment.update", row.authorId);
    // Même texte : rien ne change, `editedAt` non plus.
    if (row.body === body) return toDto(row);
    const [updated] = await tx
      .update(schema.comment)
      .set({ body, editedAt: new Date() })
      .where(eq(schema.comment.id, commentId))
      .returning();
    if (!updated) throw notFound("Comment not found");
    return toDto(updated);
  });
}

export async function deleteComment(
  db: Db,
  m: Membership,
  taskId: string,
  commentId: string,
): Promise<void> {
  const row = await loadComment(db, taskId, commentId);
  assertCan(m, "comment.delete", row.authorId);
  await db.delete(schema.comment).where(eq(schema.comment.id, commentId));
}
