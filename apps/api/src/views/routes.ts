import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import { requireProject } from "../http/access";
import { columnDto } from "../projects/routes";
import { sprintDto } from "../sprints/routes";
import { taskDto } from "../tasks/routes";
import { getBacklog, getBoard } from "./service";

const projectParams = z.object({ projectId: z.string() });

export async function viewRoutes(root: FastifyInstance) {
  const app = root.withTypeProvider<ZodTypeProvider>();

  app.get(
    "/api/projects/:projectId/backlog",
    {
      preHandler: requireProject(),
      schema: {
        params: projectParams,
        response: {
          200: z.object({
            sprints: z.array(
              sprintDto.extend({
                tasks: z.array(taskDto),
                counts: z.object({ total: z.number().int(), done: z.number().int() }),
              }),
            ),
            backlog: z.object({ tasks: z.array(taskDto) }),
            closedSprints: z.array(
              sprintDto.pick({ id: true, number: true, name: true, closedAt: true }),
            ),
          }),
        },
      },
    },
    async (request) => getBacklog(app.deps.db, request.project.id),
  );

  app.get(
    "/api/projects/:projectId/board",
    {
      preHandler: requireProject(),
      schema: {
        params: projectParams,
        response: {
          200: z.object({
            sprint: sprintDto.nullable(),
            columns: z.array(columnDto.extend({ tasks: z.array(taskDto) })),
          }),
        },
      },
    },
    async (request) => getBoard(app.deps.db, request.project.id),
  );
}
