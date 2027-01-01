import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import { requireWorkspace } from "../http/access";
import { requireSession } from "../http/auth-hooks";
import { DEFAULT_SEARCH_LIMIT, MAX_SEARCH_LIMIT } from "../tasks/search";
import { listMyTasks, searchWorkspace } from "./service";

const foundTask = z.object({
  id: z.string(),
  key: z.string(),
  title: z.string(),
  projectId: z.string(),
  projectName: z.string(),
  done: z.boolean(),
});

export async function searchRoutes(root: FastifyInstance) {
  const app = root.withTypeProvider<ZodTypeProvider>();

  app.get(
    "/api/workspaces/:workspaceId/tasks/search",
    {
      preHandler: requireWorkspace(),
      schema: {
        summary: "Search the tasks of every project you can see in a workspace",
        params: z.object({ workspaceId: z.string() }),
        querystring: z.object({
          // PostgreSQL refuse le caractère nul : 400 plutôt qu'une erreur 500.
          q: z
            .string()
            .trim()
            .min(1)
            .max(100)
            .refine((v) => !v.includes("\u0000"), "Invalid characters"),
          limit: z.coerce.number().int().min(1).max(MAX_SEARCH_LIMIT).default(DEFAULT_SEARCH_LIMIT),
        }),
        response: { 200: z.array(foundTask) },
      },
    },
    async (request) =>
      searchWorkspace(
        app.deps.db,
        request.user.id,
        request.params.workspaceId,
        request.query.q,
        request.query.limit,
      ),
  );

  app.get(
    "/api/me/tasks",
    {
      preHandler: requireSession,
      schema: {
        summary: "List the tasks assigned to you, in every workspace",
        querystring: z.object({ includeDone: z.enum(["true", "false"]).default("false") }),
        response: {
          200: z.array(
            foundTask.extend({
              workspaceId: z.string(),
              workspaceName: z.string(),
              status: z.string(),
              priority: z.enum(["none", "low", "medium", "high", "urgent"]),
              dueDate: z.string().nullable(),
            }),
          ),
        },
      },
    },
    async (request) =>
      listMyTasks(app.deps.db, request.user.id, request.query.includeDone === "true"),
  );
}
