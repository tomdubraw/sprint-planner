import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import { requireProject } from "../http/access";
import { deleteFilter, listFilters, saveFilter } from "./service";

const projectParams = z.object({ projectId: z.string() });
const filterParams = projectParams.extend({ filterId: z.string() });

// PostgreSQL refuse le caractère nul et les demi-paires Unicode : 400 plutôt qu'une erreur 500.
export const storable = z
  .string()
  .max(200)
  .refine((v) => !v.includes("\u0000") && !/\p{Surrogate}/u.test(v), "Invalid characters");

const PERIODS = ["overdue", "today", "next7"];
const date = z.iso.date();
/** Mot-clé, ou `YYYY-MM-DD..YYYY-MM-DD`. */
function isPeriod(value: string): boolean {
  if (PERIODS.includes(value)) return true;
  const bounds = value.split("..");
  return bounds.length === 2 && bounds.every((b) => date.safeParse(b).success);
}

// Les références (colonne, membre, label, champ…) ne sont pas vérifiées : elles peuvent disparaître ensuite.
const condition = z
  .object({
    field: storable.regex(
      /^(status|assignee|priority|label|sprint|startDate|dueDate|field:.+)$/,
      "Unknown field",
    ),
    op: z.enum(["is", "isNot"]),
    values: z.array(storable).max(50),
    empty: z.literal(true).optional(),
  })
  .refine(
    (c) => (c.field !== "startDate" && c.field !== "dueDate") || c.values.every(isPeriod),
    "Invalid period",
  );
const taskFilter = z.object({ text: storable, conditions: z.array(condition).max(20) });

const savedFilterDto = z.object({ id: z.string(), name: z.string(), filter: taskFilter });

/** Filtres personnels : voir le projet suffit, et chacun n'atteint que les siens. */
export async function filterRoutes(root: FastifyInstance) {
  const app = root.withTypeProvider<ZodTypeProvider>();

  app.get(
    "/api/projects/:projectId/filters",
    {
      preHandler: requireProject(),
      schema: {
        summary: "List your saved filters in a project",
        params: projectParams,
        response: { 200: z.array(savedFilterDto) },
      },
    },
    async (request) => listFilters(app.deps.db, request.user.id, request.project.id),
  );

  app.put(
    "/api/projects/:projectId/filters",
    {
      preHandler: requireProject(),
      schema: {
        summary: "Save a filter, replacing yours of the same name",
        params: projectParams,
        body: z.object({ name: storable.trim().min(1).max(50), filter: taskFilter }),
        response: { 200: savedFilterDto },
      },
    },
    async (request) => saveFilter(app.deps.db, request.user.id, request.project.id, request.body),
  );

  app.delete(
    "/api/projects/:projectId/filters/:filterId",
    {
      preHandler: requireProject(),
      schema: { summary: "Delete one of your saved filters", params: filterParams },
    },
    async (request, reply) => {
      await deleteFilter(app.deps.db, request.user.id, request.project.id, request.params.filterId);
      return reply.status(204).send();
    },
  );
}
