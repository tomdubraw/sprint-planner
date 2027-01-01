import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import { purgeStorageGarbage } from "../attachments/garbage";
import { requireProject, requireWorkspace } from "../http/access";
import { createColumn, deleteColumn, listColumns, updateColumn } from "./columns-service";
import {
  archiveProject,
  createProject,
  deleteProject,
  getProject,
  listProjects,
  updateProject,
} from "./service";

const workspaceParams = z.object({ workspaceId: z.string() });
const projectParams = z.object({ projectId: z.string() });
const columnParams = z.object({ columnId: z.string() });

const projectDto = z.object({
  id: z.string(),
  workspaceId: z.string(),
  key: z.string(),
  name: z.string(),
  defaultSprintDays: z.number().int(),
  archivedAt: z.string().nullable(),
});
export const columnDto = z.object({
  id: z.string(),
  projectId: z.string(),
  name: z.string(),
  isDone: z.boolean(),
  position: z.number().int(),
});

export async function projectRoutes(root: FastifyInstance) {
  const app = root.withTypeProvider<ZodTypeProvider>();

  app.post(
    "/api/workspaces/:workspaceId/projects",
    {
      preHandler: requireWorkspace("project.create"),
      schema: {
        summary: "Create a project",
        params: workspaceParams,
        body: z.object({
          name: z.string().trim().min(1),
          key: z.string().regex(/^[A-Z][A-Z0-9]{1,9}$/),
        }),
        response: { 201: projectDto },
      },
    },
    async (request, reply) =>
      reply.status(201).send(await createProject(app.deps.db, request.membership, request.body)),
  );

  app.get(
    "/api/workspaces/:workspaceId/projects",
    {
      preHandler: requireWorkspace(),
      schema: {
        summary: "List the projects you can see in a workspace",
        params: workspaceParams,
        response: { 200: z.array(projectDto) },
      },
    },
    async (request) => listProjects(app.deps.db, request.membership),
  );

  app.get(
    "/api/projects/:projectId",
    {
      preHandler: requireProject(),
      schema: { summary: "Get a project", params: projectParams, response: { 200: projectDto } },
    },
    async (request) => getProject(app.deps.db, request.project.id),
  );

  app.patch(
    "/api/projects/:projectId",
    {
      preHandler: requireProject("project.update"),
      schema: {
        summary: "Change the name or the default sprint length of a project",
        params: projectParams,
        body: z.object({
          name: z.string().trim().min(1).optional(),
          defaultSprintDays: z.number().int().min(1).max(365).optional(),
        }),
        response: { 200: projectDto },
      },
    },
    async (request) => updateProject(app.deps.db, request.project.id, request.body),
  );

  app.post(
    "/api/projects/:projectId/archive",
    {
      preHandler: requireProject("project.update"),
      schema: { summary: "Archive a project", params: projectParams },
    },
    async (request, reply) => {
      await archiveProject(app.deps.db, request.project.id);
      return reply.status(204).send();
    },
  );

  app.delete(
    "/api/projects/:projectId",
    {
      preHandler: requireProject("project.delete"),
      schema: { summary: "Delete a project and everything in it", params: projectParams },
    },
    async (request, reply) => {
      await deleteProject(app.deps.db, request.project.id);
      await purgeStorageGarbage(app.deps.db, app.deps.storage, request.log);
      return reply.status(204).send();
    },
  );

  app.get(
    "/api/projects/:projectId/columns",
    {
      preHandler: requireProject(),
      schema: {
        summary: "List the board columns of a project",
        params: projectParams,
        response: { 200: z.array(columnDto) },
      },
    },
    async (request) => listColumns(app.deps.db, request.project.id),
  );

  app.post(
    "/api/projects/:projectId/columns",
    {
      preHandler: requireProject("project.update"),
      schema: {
        summary: "Add a column to the board",
        params: projectParams,
        body: z.object({ name: z.string().trim().min(1), isDone: z.boolean() }),
        response: { 201: columnDto },
      },
    },
    async (request, reply) =>
      reply.status(201).send(await createColumn(app.deps.db, request.project.id, request.body)),
  );

  app.patch(
    "/api/columns/:columnId",
    {
      preHandler: requireProject("project.update"),
      schema: {
        summary: "Change a column: name, position or whether its tasks are done",
        params: columnParams,
        body: z.object({
          name: z.string().trim().min(1).optional(),
          isDone: z.boolean().optional(),
          position: z.number().int().min(0).optional(),
        }),
        response: { 200: columnDto },
      },
    },
    async (request) =>
      updateColumn(
        app.deps.db,
        request.project.id,
        request.params.columnId,
        request.body,
        request.user.id,
      ),
  );

  app.delete(
    "/api/columns/:columnId",
    {
      preHandler: requireProject("project.update"),
      schema: {
        summary: "Delete a column, moving its tasks to another one",
        params: columnParams,
        querystring: z.object({ moveTo: z.string().optional() }),
      },
    },
    async (request, reply) => {
      await deleteColumn(
        app.deps.db,
        request.project.id,
        request.params.columnId,
        request.query.moveTo,
        request.user.id,
      );
      return reply.status(204).send();
    },
  );
}
