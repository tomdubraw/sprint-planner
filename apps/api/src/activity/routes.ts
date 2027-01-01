import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import { requireProject } from "../http/access";
import { listActivity } from "./service";

export const activityDto = z.object({
  id: z.string(),
  type: z.string(),
  actorId: z.string(),
  actorIsSuperAdmin: z.boolean(),
  data: z.record(z.string(), z.unknown()),
  createdAt: z.string(),
});

export async function activityRoutes(root: FastifyInstance) {
  const app = root.withTypeProvider<ZodTypeProvider>();

  app.get(
    "/api/tasks/:taskId/activity",
    {
      preHandler: requireProject(),
      schema: {
        summary: "List the changes made to a task",
        params: z.object({ taskId: z.string() }),
        response: { 200: z.array(activityDto) },
      },
    },
    async (request) => listActivity(app.deps.db, request.membership, request.params.taskId),
  );
}
