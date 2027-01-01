import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import { fieldValue } from "../fields/routes";
import { requireProject } from "../http/access";
import { columnDto } from "../projects/routes";
import { sprintDto } from "../sprints/routes";
import { taskDto, taskRef } from "../tasks/routes";
import { getBacklog, getBoard } from "./service";

const projectParams = z.object({ projectId: z.string() });

/** Élément des vues backlog et board : la tâche, sa parente et le décompte de ses sous-tâches. */
const viewTaskDto = taskDto.extend({
  parent: taskRef.nullable(),
  subtasks: z.object({ total: z.number().int(), done: z.number().int() }),
  labelIds: z.array(z.string()),
  blocked: z.boolean(),
  fieldValues: z.record(z.string(), fieldValue),
});

export async function viewRoutes(root: FastifyInstance) {
  const app = root.withTypeProvider<ZodTypeProvider>();

  app.get(
    "/api/projects/:projectId/backlog",
    {
      preHandler: requireProject(),
      schema: {
        summary: "Get the backlog view: open sprints and the backlog, with their tasks",
        params: projectParams,
        response: {
          200: z.object({
            sprints: z.array(
              sprintDto.extend({
                tasks: z.array(viewTaskDto),
                counts: z.object({ total: z.number().int(), done: z.number().int() }),
              }),
            ),
            backlog: z.object({ tasks: z.array(viewTaskDto) }),
            closedSprints: z.array(
              sprintDto.pick({ id: true, number: true, name: true, closedAt: true }),
            ),
          }),
        },
      },
    },
    async (request) => getBacklog(app.deps.db, request.membership, request.project.id),
  );

  app.get(
    "/api/projects/:projectId/board",
    {
      preHandler: requireProject(),
      schema: {
        summary: "Get the board view: the active sprint and its tasks by column",
        params: projectParams,
        response: {
          200: z.object({
            sprint: sprintDto.nullable(),
            columns: z.array(columnDto.extend({ tasks: z.array(viewTaskDto) })),
          }),
        },
      },
    },
    async (request) => getBoard(app.deps.db, request.membership, request.project.id),
  );
}
