import { schema } from "@sp/db";
import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import { requireProject } from "../http/access";
import { createField, deleteField, listFields, setFieldValue, updateField } from "./service";

const projectParams = z.object({ projectId: z.string() });
const fieldParams = projectParams.extend({ fieldId: z.string() });
const name = z.string().trim().min(1).max(100);

export const fieldValue = z.union([z.string(), z.number(), z.boolean(), z.array(z.string())]);

export const fieldDto = z.object({
  id: z.string(),
  projectId: z.string(),
  name: z.string(),
  type: z.enum(schema.FIELD_TYPES),
  options: z.array(z.object({ id: z.string(), label: z.string() })),
  required: z.boolean(),
  position: z.number().int(),
});

export async function fieldRoutes(root: FastifyInstance) {
  const app = root.withTypeProvider<ZodTypeProvider>();

  app.get(
    "/api/projects/:projectId/fields",
    {
      preHandler: requireProject(),
      schema: {
        summary: "List the custom fields of a project",
        params: projectParams,
        response: { 200: z.array(fieldDto) },
      },
    },
    async (request) => listFields(app.deps.db, request.project.id),
  );

  app.post(
    "/api/projects/:projectId/fields",
    {
      preHandler: requireProject("project.update"),
      schema: {
        summary: "Add a custom field to a project",
        params: projectParams,
        body: z.object({
          name,
          type: z.enum(schema.FIELD_TYPES),
          options: z.array(z.string()).optional(),
          required: z.boolean().optional(),
        }),
        response: { 201: fieldDto },
      },
    },
    async (request, reply) =>
      reply.status(201).send(await createField(app.deps.db, request.project.id, request.body)),
  );

  app.patch(
    "/api/projects/:projectId/fields/:fieldId",
    {
      preHandler: requireProject("project.update"),
      schema: {
        summary: "Change a custom field: name, options, position or whether it is required",
        params: fieldParams,
        body: z.object({
          name: name.optional(),
          required: z.boolean().optional(),
          position: z.number().int().min(0).optional(),
          options: z.array(z.object({ id: z.string().optional(), label: z.string() })).optional(),
        }),
        response: { 200: fieldDto },
      },
    },
    async (request) =>
      updateField(app.deps.db, request.project.id, request.params.fieldId, request.body),
  );

  app.delete(
    "/api/projects/:projectId/fields/:fieldId",
    {
      preHandler: requireProject("project.update"),
      schema: { summary: "Delete a custom field and its values", params: fieldParams },
    },
    async (request, reply) => {
      await deleteField(app.deps.db, request.project.id, request.params.fieldId);
      return reply.status(204).send();
    },
  );

  // `task.update` (portée « les miennes » via l'auteur) est tranché par le service.
  app.put(
    "/api/tasks/:taskId/fields/:fieldId",
    {
      preHandler: requireProject(),
      schema: {
        summary: "Set or clear the value of a custom field on a task",
        params: z.object({ taskId: z.string(), fieldId: z.string() }),
        body: z.object({ value: fieldValue.nullable() }),
        response: { 200: z.object({ value: fieldValue.nullable() }) },
      },
    },
    async (request) =>
      setFieldValue(
        app.deps.db,
        request.membership,
        request.params.taskId,
        request.params.fieldId,
        request.body.value,
      ),
  );
}
