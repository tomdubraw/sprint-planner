import { Readable } from "node:stream";
import { createId } from "@paralleldrive/cuid2";
import { type Db, schema } from "@sp/db";
import { asc, eq } from "drizzle-orm";
import type { FastifyBaseLogger } from "fastify";
import { recordActivity } from "../activity/service";
import { isForeignKeyViolation } from "../db-errors";
import { AppError, badRequest, forbidden, notFound, payloadTooLarge } from "../errors";
import {
  assertCan,
  canSeeProject,
  loadMembership,
  type Membership,
  superAdminIds,
} from "../http/access";
import { lockTaskProjects } from "../tasks/locks";
import { sanitizeFilename, sniffType } from "./file-type";
import { type Storage, StorageNotFoundError } from "./storage";

export type AttachmentSource = (typeof schema.ATTACHMENT_SOURCES)[number];
export type AttachmentRow = typeof schema.attachment.$inferSelect;

export type AttachmentDto = {
  id: string;
  taskId: string;
  source: AttachmentSource;
  uploaderId: string;
  uploaderIsSuperAdmin: boolean;
  filename: string;
  kind: AttachmentRow["kind"];
  mimeType: string;
  size: number;
  createdAt: string;
  /** Évalué pour l'appelant : auteur de l'envoi, ou `task.update` en portée « toutes ». */
  canDelete: boolean;
};

const HEAD_BYTES = 16;
const MAX_ATTEMPTS = 3;

function toDto(m: Membership, row: AttachmentRow, superAdmins: Set<string>): AttachmentDto {
  return {
    id: row.id,
    taskId: row.taskId,
    source: row.source,
    uploaderId: row.uploaderId,
    uploaderIsSuperAdmin: superAdmins.has(row.uploaderId),
    filename: row.filename,
    kind: row.kind,
    mimeType: row.mimeType,
    size: row.size,
    createdAt: row.createdAt.toISOString(),
    canDelete: row.uploaderId === m.userId || m.grants["task.update"] === "all",
  };
}

/** La permission suit l'endroit où l'on joint : description et liste → `task.update`, commentaire → `comment.create`. */
function assertCanAttach(m: Membership, source: AttachmentSource, taskAuthorId: string) {
  if (source === "comment") assertCan(m, "comment.create");
  else assertCan(m, "task.update", taskAuthorId);
}

/**
 * Lit les premiers octets sans les perdre : `body` rend le flux complet, tête comprise, et compte
 * les octets lus. Une erreur du flux source traverse telle quelle.
 */
async function peek(source: Readable, headBytes: number) {
  const iterator = source[Symbol.asyncIterator]() as AsyncIterator<Buffer>;
  const chunks: Buffer[] = [];
  let length = 0;
  while (length < headBytes) {
    const next = await iterator.next();
    if (next.done) break;
    chunks.push(next.value);
    length += next.value.length;
  }
  const head = Buffer.concat(chunks).subarray(0, headBytes);
  const counter = { size: 0 };
  async function* all() {
    for (const chunk of chunks) {
      counter.size += chunk.length;
      yield chunk;
    }
    for (;;) {
      const next = await iterator.next();
      if (next.done) return;
      counter.size += next.value.length;
      yield next.value;
    }
  }
  return { head, counter, body: Readable.from(all(), { objectMode: false }) };
}

/**
 * Retire un fichier écrit sans ligne. Si le retrait échoue, la clé va dans la corbeille : la
 * prochaine purge réessaie. L'erreur d'origine de l'appelant n'est jamais masquée.
 */
async function discardFile(db: Db, storage: Storage, log: FastifyBaseLogger, key: string) {
  try {
    await storage.delete(key);
  } catch (error) {
    log.error({ err: error, storageKey: key }, "orphan file cleanup failed, trashing its key");
    await db
      .insert(schema.storageGarbage)
      .values({ storageKey: key })
      .onConflictDoNothing()
      .catch((e) => log.error({ err: e, storageKey: key }, "could not trash orphan file key"));
  }
}

export async function uploadAttachment(
  db: Db,
  storage: Storage,
  m: Membership,
  taskId: string,
  source: AttachmentSource,
  file: { filename: string; stream: Readable },
  log: FastifyBaseLogger,
): Promise<AttachmentDto> {
  const filename = sanitizeFilename(file.filename);
  const [task] = await db
    .select({ projectId: schema.task.projectId, authorId: schema.task.authorId })
    .from(schema.task)
    .where(eq(schema.task.id, taskId));
  if (!task || !canSeeProject(m, task.projectId)) throw notFound("Task not found");
  assertCanAttach(m, source, task.authorId);

  const { head, body, counter } = await peek(file.stream, HEAD_BYTES);
  const type = sniffType(head, filename);
  if (type === "rejected") throw badRequest("This file type is not accepted");

  const id = createId();
  const storageKey = createId();
  try {
    await storage.put(storageKey, body);
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "FST_REQ_FILE_TOO_LARGE") {
      throw payloadTooLarge("File too large");
    }
    throw error;
  }

  try {
    return await insertRow(db, m, {
      id,
      taskId,
      source,
      uploaderId: m.userId,
      filename,
      kind: type.kind,
      mimeType: type.mimeType,
      size: counter.size,
      storageKey,
    });
  } catch (error) {
    // Le fichier est déjà écrit : il ne doit rester sans ligne. Un échec du retrait ne masque pas l'erreur d'origine.
    await discardFile(db, storage, log, storageKey);
    // La tâche a été supprimée entre sa lecture et l'insertion (suppression du projet ou de l'espace).
    if (isForeignKeyViolation(error)) throw notFound("Task not found");
    throw error;
  }
}

/**
 * Insère la ligne et l'activité. La tâche a pu changer de projet (ou disparaître) pendant
 * l'écriture : l'accès et la permission sont revérifiés sous le verrou de son projet, comme `deleteTask`.
 */
async function insertRow(
  db: Db,
  m: Membership,
  values: typeof schema.attachment.$inferInsert,
): Promise<AttachmentDto> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await db.transaction(async (tx) => {
        await lockTaskProjects(tx, m, [values.taskId]);
        const [locked] = await tx
          .select({ projectId: schema.task.projectId, authorId: schema.task.authorId })
          .from(schema.task)
          .where(eq(schema.task.id, values.taskId));
        // Le membership de la requête date d'avant l'écriture : accès et rôle sont relus sous le verrou.
        const current = await loadMembership(tx, m.userId, m.workspaceId);
        if (!locked || !current || !canSeeProject(current, locked.projectId)) {
          throw notFound("Task not found");
        }
        assertCanAttach(current, values.source, locked.authorId);
        const [row] = await tx.insert(schema.attachment).values(values).returning();
        if (!row) throw new Error("attachment insert returned no row");
        await recordActivity(tx, [
          {
            taskId: values.taskId,
            actorId: m.userId,
            type: "attachment_added",
            data: { filename: values.filename },
          },
        ]);
        return toDto(current, row, await superAdminIds(tx, [row.uploaderId]));
      });
    } catch (error) {
      // « Task changed projects » : le verrou pris ne la protégeait plus, on recommence.
      if (attempt < MAX_ATTEMPTS && error instanceof AppError && error.code === "CONFLICT")
        continue;
      throw error;
    }
  }
}

/** Du plus ancien au plus récent. L'accès au projet de la tâche est contrôlé par la route. */
export async function listAttachments(
  db: Db,
  m: Membership,
  taskId: string,
): Promise<AttachmentDto[]> {
  const rows = await db
    .select()
    .from(schema.attachment)
    .where(eq(schema.attachment.taskId, taskId))
    .orderBy(asc(schema.attachment.createdAt), asc(schema.attachment.id));
  const superAdmins = await superAdminIds(
    db,
    rows.map((r) => r.uploaderId),
  );
  return rows.map((row) => toDto(m, row, superAdmins));
}

/** L'accès au projet de la tâche est contrôlé par la route. */
export async function openAttachment(
  db: Db,
  storage: Storage,
  attachmentId: string,
): Promise<{ row: AttachmentRow; stream: Readable }> {
  const [row] = await db
    .select()
    .from(schema.attachment)
    .where(eq(schema.attachment.id, attachmentId));
  if (!row) throw notFound("Attachment not found");
  try {
    return { row, stream: await storage.get(row.storageKey) };
  } catch (error) {
    if (error instanceof StorageNotFoundError) throw notFound("Attachment not found");
    throw error;
  }
}

/**
 * Supprime la ligne ; le fichier part à la purge de la corbeille que la route lance une fois la
 * transaction validée. L'accès au projet de la tâche est contrôlé par la route. Renvoie la tâche
 * qui portait la pièce jointe.
 */
export async function deleteAttachment(
  db: Db,
  m: Membership,
  attachmentId: string,
): Promise<string> {
  const [found] = await db
    .select({ taskId: schema.attachment.taskId })
    .from(schema.attachment)
    .where(eq(schema.attachment.id, attachmentId));
  if (!found) throw notFound("Attachment not found");
  await db.transaction(async (tx) => {
    // Comme `deleteTask` : sous le verrou du projet, l'activité ne vise jamais une tâche en cours de suppression.
    await lockTaskProjects(tx, m, [found.taskId]);
    const [row] = await tx
      .select({
        uploaderId: schema.attachment.uploaderId,
        filename: schema.attachment.filename,
        projectId: schema.task.projectId,
      })
      .from(schema.attachment)
      .innerJoin(schema.task, eq(schema.task.id, schema.attachment.taskId))
      .where(eq(schema.attachment.id, attachmentId));
    if (!row || !canSeeProject(m, row.projectId)) throw notFound("Attachment not found");
    if (row.uploaderId !== m.userId && m.grants["task.update"] !== "all") {
      throw forbidden("Missing permission");
    }
    await tx.delete(schema.attachment).where(eq(schema.attachment.id, attachmentId));
    await recordActivity(tx, [
      {
        taskId: found.taskId,
        actorId: m.userId,
        type: "attachment_removed",
        data: { filename: row.filename },
      },
    ]);
  });
  return found.taskId;
}
