import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import { requireProject } from "../http/access";
import {
  COMMENT_MAX_LENGTH,
  createComment,
  deleteComment,
  listComments,
  updateComment,
} from "./service";

const taskParams = z.object({ taskId: z.string() });
const commentParams = taskParams.extend({ commentId: z.string() });
export const commentBody = z.object({
  body: z.string().trim().min(1).max(COMMENT_MAX_LENGTH),
});

export const commentDto = z.object({
  id: z.string(),
  taskId: z.string(),
  authorId: z.string(),
  authorIsSuperAdmin: z.boolean(),
  body: z.string(),
  createdAt: z.string(),
  editedAt: z.string().nullable(),
});

export async function commentRoutes(root: FastifyInstance) {
  const app = root.withTypeProvider<ZodTypeProvider>();

  app.get(
    "/api/tasks/:taskId/comments",
    {
      preHandler: requireProject(),
      schema: {
        summary: "List the comments of a task",
        params: taskParams,
        response: { 200: z.array(commentDto.extend({ unread: z.boolean() })) },
      },
    },
    async (request) => listComments(app.deps.db, request.membership, request.params.taskId),
  );

  app.post(
    "/api/tasks/:taskId/comments",
    {
      preHandler: requireProject(),
      config: { live: "task" },
      schema: {
        summary: "Comment on a task",
        params: taskParams,
        body: commentBody,
        response: { 201: commentDto },
      },
    },
    async (request, reply) =>
      reply
        .status(201)
        .send(
          await createComment(
            app.deps.db,
            request.membership,
            request.params.taskId,
            request.body.body,
          ),
        ),
  );

  // `comment.update` / `comment.delete` (portée « les miens ») sont tranchés par le service.
  app.patch(
    "/api/tasks/:taskId/comments/:commentId",
    {
      preHandler: requireProject(),
      config: { live: "task" },
      schema: {
        summary: "Edit a comment",
        params: commentParams,
        body: commentBody,
        response: { 200: commentDto },
      },
    },
    async (request) =>
      updateComment(
        app.deps.db,
        request.membership,
        request.params.taskId,
        request.params.commentId,
        request.body.body,
      ),
  );

  app.delete(
    "/api/tasks/:taskId/comments/:commentId",
    {
      preHandler: requireProject(),
      config: { live: "task" },
      schema: { summary: "Delete a comment", params: commentParams },
    },
    async (request, reply) => {
      await deleteComment(
        app.deps.db,
        request.membership,
        request.params.taskId,
        request.params.commentId,
      );
      return reply.status(204).send();
    },
  );
}
