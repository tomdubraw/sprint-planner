import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import { requireProject, requireWorkspace } from "../http/access";
import {
  createLabel,
  deleteLabel,
  LABEL_COLORS,
  listLabels,
  setTaskLabels,
  updateLabel,
} from "./service";

const workspaceParams = z.object({ workspaceId: z.string() });
const labelParams = workspaceParams.extend({ labelId: z.string() });
const color = z.enum(LABEL_COLORS);
const name = z.string().trim().min(1).max(50);

export const labelDto = z.object({
  id: z.string(),
  workspaceId: z.string(),
  name: z.string(),
  color,
});

export async function labelRoutes(root: FastifyInstance) {
  const app = root.withTypeProvider<ZodTypeProvider>();

  app.get(
    "/api/workspaces/:workspaceId/labels",
    {
      preHandler: requireWorkspace(),
      schema: {
        summary: "List the labels of a workspace",
        params: workspaceParams,
        response: { 200: z.array(labelDto) },
      },
    },
    async (request) => listLabels(app.deps.db, request.membership.workspaceId),
  );

  app.post(
    "/api/workspaces/:workspaceId/labels",
    {
      preHandler: requireWorkspace("label.create"),
      schema: {
        summary: "Create a label",
        params: workspaceParams,
        body: z.object({ name, color }),
        response: { 201: labelDto },
      },
    },
    async (request, reply) =>
      reply
        .status(201)
        .send(await createLabel(app.deps.db, request.membership.workspaceId, request.body)),
  );

  app.patch(
    "/api/workspaces/:workspaceId/labels/:labelId",
    {
      preHandler: requireWorkspace("label.update"),
      schema: {
        summary: "Change the name or the color of a label",
        params: labelParams,
        body: z.object({ name: name.optional(), color: color.optional() }),
        response: { 200: labelDto },
      },
    },
    async (request) =>
      updateLabel(
        app.deps.db,
        request.membership.workspaceId,
        request.params.labelId,
        request.body,
      ),
  );

  app.delete(
    "/api/workspaces/:workspaceId/labels/:labelId",
    {
      preHandler: requireWorkspace("label.delete"),
      schema: { summary: "Delete a label and take it off every task", params: labelParams },
    },
    async (request, reply) => {
      await deleteLabel(app.deps.db, request.membership.workspaceId, request.params.labelId);
      return reply.status(204).send();
    },
  );

  app.put(
    "/api/tasks/:taskId/labels",
    {
      preHandler: requireProject(),
      schema: {
        summary: "Replace the labels of a task",
        params: z.object({ taskId: z.string() }),
        body: z.object({ labelIds: z.array(z.string()).max(100) }),
        response: { 200: z.object({ labelIds: z.array(z.string()) }) },
      },
    },
    async (request) =>
      setTaskLabels(app.deps.db, request.membership, request.params.taskId, request.body.labelIds),
  );
}
