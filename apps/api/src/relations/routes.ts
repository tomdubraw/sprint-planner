import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import { requireProject } from "../http/access";
import { createRelation, deleteRelation } from "./service";

const taskParams = z.object({ taskId: z.string() });

const relationType = z.enum(["relates", "blocks", "blocked_by"]);

/** Relation vue depuis une tâche : son type de ce côté et l'autre tâche. */
export const relationDto = z.object({
  id: z.string(),
  type: relationType,
  task: z.object({ id: z.string(), key: z.string(), title: z.string(), done: z.boolean() }),
});

export async function relationRoutes(root: FastifyInstance) {
  const app = root.withTypeProvider<ZodTypeProvider>();

  // `task.update` (portée « les miennes » via l'auteur) est tranché par le service.
  app.post(
    "/api/tasks/:taskId/relations",
    {
      preHandler: requireProject(),
      schema: {
        summary: "Link a task to another one",
        params: taskParams,
        body: z.object({ targetTaskId: z.string(), type: relationType }),
        response: { 201: relationDto },
      },
    },
    async (request, reply) =>
      reply
        .status(201)
        .send(
          await createRelation(
            app.deps.db,
            request.membership,
            request.params.taskId,
            request.body,
          ),
        ),
  );

  app.delete(
    "/api/tasks/:taskId/relations/:relationId",
    {
      preHandler: requireProject(),
      schema: {
        summary: "Remove a link between two tasks",
        params: taskParams.extend({ relationId: z.string() }),
      },
    },
    async (request, reply) => {
      await deleteRelation(
        app.deps.db,
        request.membership,
        request.params.taskId,
        request.params.relationId,
      );
      return reply.status(204).send();
    },
  );
}
