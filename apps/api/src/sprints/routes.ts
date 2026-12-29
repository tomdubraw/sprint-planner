import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import { requireProject } from "../http/access";
import {
  closeSprint,
  createSprint,
  deleteSprint,
  getSprint,
  startSprint,
  updateSprint,
} from "./service";

const projectParams = z.object({ projectId: z.string() });
const sprintParams = z.object({ sprintId: z.string() });
const date = z.iso.date();

export const sprintDto = z.object({
  id: z.string(),
  projectId: z.string(),
  number: z.number().int(),
  name: z.string(),
  goal: z.string().nullable(),
  startDate: z.string().nullable(),
  endDate: z.string().nullable(),
  status: z.enum(["planned", "active", "closed"]),
  startedAt: z.string().nullable(),
  closedAt: z.string().nullable(),
});
const snapshotRow = z.object({
  taskId: z.string(),
  taskNumber: z.number().int(),
  taskTitle: z.string(),
  columnId: z.string(),
  columnName: z.string(),
  done: z.boolean(),
  parentTaskId: z.string().nullable(),
});

const today = () => new Date().toISOString().slice(0, 10);

export async function sprintRoutes(root: FastifyInstance) {
  const app = root.withTypeProvider<ZodTypeProvider>();

  app.post(
    "/api/projects/:projectId/sprints",
    {
      preHandler: requireProject("sprint.manage"),
      schema: {
        params: projectParams,
        body: z.object({
          name: z.string().trim().min(1).optional(),
          goal: z.string().nullish(),
          startDate: date.optional(),
          endDate: date.optional(),
        }),
        response: { 201: sprintDto },
      },
    },
    async (request, reply) =>
      reply
        .status(201)
        .send(await createSprint(app.deps.db, request.project.id, request.body, today())),
  );

  app.get(
    "/api/sprints/:sprintId",
    {
      preHandler: requireProject(),
      schema: {
        params: sprintParams,
        response: { 200: sprintDto.extend({ snapshot: z.array(snapshotRow).optional() }) },
      },
    },
    async (request) => getSprint(app.deps.db, request.params.sprintId),
  );

  app.patch(
    "/api/sprints/:sprintId",
    {
      preHandler: requireProject("sprint.manage"),
      schema: {
        params: sprintParams,
        body: z.object({
          name: z.string().trim().min(1).optional(),
          goal: z.string().nullable().optional(),
          startDate: date.optional(),
          endDate: date.optional(),
        }),
        response: { 200: sprintDto },
      },
    },
    async (request) => updateSprint(app.deps.db, request.params.sprintId, request.body),
  );

  app.delete(
    "/api/sprints/:sprintId",
    { preHandler: requireProject("sprint.delete"), schema: { params: sprintParams } },
    async (request, reply) => {
      await deleteSprint(app.deps.db, request.params.sprintId, request.user.id);
      return reply.status(204).send();
    },
  );

  app.post(
    "/api/sprints/:sprintId/start",
    {
      preHandler: requireProject("sprint.start"),
      schema: {
        params: sprintParams,
        body: z.object({
          name: z.string().trim().min(1).optional(),
          goal: z.string().nullish(),
          startDate: date,
          endDate: date,
        }),
        response: { 200: sprintDto },
      },
    },
    async (request) =>
      startSprint(app.deps.db, request.params.sprintId, request.body, request.user.id),
  );

  app.post(
    "/api/sprints/:sprintId/close",
    {
      preHandler: requireProject("sprint.close"),
      schema: {
        params: sprintParams,
        body: z.object({
          destination: z.discriminatedUnion("type", [
            z.object({ type: z.literal("backlog") }),
            z.object({ type: z.literal("sprint"), sprintId: z.string() }),
            z.object({ type: z.literal("new-sprint") }),
          ]),
        }),
        response: {
          200: z.object({
            closed: sprintDto,
            movedTaskIds: z.array(z.string()),
            createdSprint: sprintDto.optional(),
          }),
        },
      },
    },
    async (request) =>
      closeSprint(
        app.deps.db,
        request.params.sprintId,
        request.body.destination,
        today(),
        request.user.id,
      ),
  );
}
