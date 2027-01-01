import { Transform } from "node:stream";
import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import { badRequest } from "../errors";
import { requireProject } from "../http/access";
import { contentDisposition } from "./file-type";
import { purgeStorageGarbage } from "./garbage";
import {
  type AttachmentDto,
  deleteAttachment,
  listAttachments,
  openAttachment,
  uploadAttachment,
} from "./service";

const taskParams = z.object({ taskId: z.string() });
const attachmentParams = z.object({ attachmentId: z.string() });
const sourceSchema = z.enum(["description", "comment"]);

export const attachmentDto = z.object({
  id: z.string(),
  taskId: z.string(),
  source: sourceSchema,
  uploaderId: z.string(),
  uploaderIsSuperAdmin: z.boolean(),
  filename: z.string(),
  kind: z.enum(["image", "pdf", "file"]),
  mimeType: z.string(),
  size: z.number(),
  createdAt: z.string(),
  canDelete: z.boolean(),
});

/** `If-None-Match` désigne `etag` : liste d'étiquettes (faibles ou non) ou `*`. */
function matchesEtag(header: string | undefined, etag: string): boolean {
  if (!header) return false;
  return header.split(",").some((tag) => {
    const t = tag.trim().replace(/^W\//, "");
    return t === "*" || t === etag;
  });
}

export async function attachmentRoutes(root: FastifyInstance) {
  const app = root.withTypeProvider<ZodTypeProvider>();

  /**
   * Au-delà de la limite, busboy tronque sans erreur : le flux doit échouer pour que `put` ne garde
   * rien. Le fichier est relié par `pipe` et non lu par itérateur : un itérateur poserait un écouteur
   * `readable` qui rend `resume()` sans effet, et un refus laisserait le corps à moitié lu.
   */
  function guardedStream(file: NodeJS.ReadableStream & { truncated: boolean }) {
    const guard = new Transform({
      transform(chunk, _encoding, callback) {
        callback(null, chunk);
      },
      flush(callback) {
        callback(file.truncated ? new app.multipartErrors.RequestFileTooLargeError() : null);
      },
    });
    file.on("error", (error) => guard.destroy(error));
    return file.pipe(guard);
  }

  app.get(
    "/api/tasks/:taskId/attachments",
    {
      preHandler: requireProject(),
      schema: {
        summary: "List the attachments of a task",
        params: taskParams,
        response: { 200: z.array(attachmentDto) },
      },
    },
    async (request) => listAttachments(app.deps.db, request.membership, request.params.taskId),
  );

  // Le champ texte `source` précède le champ fichier `file` ; la permission suit `source` (service).
  app.post(
    "/api/tasks/:taskId/attachments",
    {
      preHandler: requireProject(),
      config: {
        live: "task",
        openapi: {
          body: {
            description: "Send `source` before `file`: the upload is refused otherwise.",
            type: "object",
            required: ["source", "file"],
            properties: {
              source: { type: "string", enum: sourceSchema.options },
              file: { type: "string", format: "binary" },
            },
          },
        },
      },
      schema: {
        summary: "Attach a file to a task",
        consumes: ["multipart/form-data"],
        params: taskParams,
        response: { 201: attachmentDto },
      },
    },
    async (request, reply) => {
      const part = await request.file();
      if (part?.fieldname !== "file") throw badRequest("Missing file field");
      const field = part.fields.source;
      const value = field && !Array.isArray(field) && field.type === "field" ? field.value : null;
      const source = sourceSchema.safeParse(value);
      if (!source.success) {
        part.file.resume();
        throw badRequest("Field source must be description or comment");
      }
      let dto: AttachmentDto;
      const stream = guardedStream(part.file);
      try {
        dto = await uploadAttachment(
          app.deps.db,
          app.deps.storage,
          request.membership,
          request.params.taskId,
          source.data,
          {
            filename: part.filename,
            stream,
          },
          request.log,
        );
      } catch (error) {
        // Refus avant l'écriture : le corps de la requête ne reste jamais à moitié lu.
        part.file.unpipe(stream);
        stream.destroy();
        part.file.resume();
        throw error;
      }
      return reply.status(201).send(dto);
    },
  );

  // Chaque lecture revérifie l'accès au projet actuel de la tâche (preHandler) ; le 304 vient après.
  app.get(
    "/api/attachments/:attachmentId",
    {
      preHandler: requireProject(),
      config: {
        openapi: {
          response: {
            200: {
              description: "The file",
              content: { "*/*": { schema: { type: "string", format: "binary" } } },
            },
            304: {
              type: "null",
              description: "Unchanged since the `ETag` sent in `If-None-Match`",
            },
          },
        },
      },
      schema: { summary: "Download an attachment", params: attachmentParams },
    },
    async (request, reply) => {
      const { attachmentId } = request.params;
      const etag = `"${attachmentId}"`;
      reply
        .header("etag", etag)
        .header("cache-control", "private, no-cache")
        .header("x-content-type-options", "nosniff")
        .header("content-security-policy", "sandbox; default-src 'none'");
      if (matchesEtag(request.headers["if-none-match"], etag)) {
        return reply.status(304).send();
      }
      const { row, stream } = await openAttachment(app.deps.db, app.deps.storage, attachmentId);
      return reply
        .header("content-type", row.mimeType)
        .header("content-disposition", contentDisposition(row.kind, row.filename))
        .header("content-length", row.size)
        .send(stream);
    },
  );

  app.delete(
    "/api/attachments/:attachmentId",
    {
      preHandler: requireProject(),
      config: { live: "task" },
      schema: { summary: "Delete an attachment", params: attachmentParams },
    },
    async (request, reply) => {
      // La route n'a pas l'identifiant de la tâche : le service le rend pour le signal.
      const taskId = await deleteAttachment(
        app.deps.db,
        request.membership,
        request.params.attachmentId,
      );
      if (request.live) request.live.taskId = taskId;
      await purgeStorageGarbage(app.deps.db, app.deps.storage, request.log);
      return reply.status(204).send();
    },
  );
}
