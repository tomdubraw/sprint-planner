import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import { requireSuperAdmin } from "../http/auth-hooks";
import { listAdminUsers, listAdminWorkspaces, updateAdminUser } from "./service";

const workspaceDto = z.object({
  id: z.string(),
  name: z.string(),
  createdAt: z.string(),
  memberCount: z.number().int(),
  projectCount: z.number().int(),
  owner: z
    .object({ userId: z.string(), name: z.string(), email: z.string(), disabled: z.boolean() })
    .nullable(),
  pendingOwnerEmail: z.string().nullable(),
});

const userDto = z.object({
  id: z.string(),
  name: z.string(),
  email: z.string(),
  isSuperAdmin: z.boolean(),
  disabled: z.boolean(),
  createdAt: z.string(),
  workspaces: z.array(
    z.object({ id: z.string(), name: z.string(), roleKey: z.string(), roleName: z.string() }),
  ),
});

export async function adminRoutes(root: FastifyInstance) {
  const app = root.withTypeProvider<ZodTypeProvider>();

  app.get(
    "/api/admin/workspaces",
    {
      preHandler: requireSuperAdmin,
      schema: {
        summary: "List every workspace of the instance",
        security: [{ session: [] }],
        response: { 200: z.array(workspaceDto) },
      },
    },
    async () => listAdminWorkspaces(app.deps.db),
  );

  app.get(
    "/api/admin/users",
    {
      preHandler: requireSuperAdmin,
      schema: {
        summary: "List every account of the instance",
        security: [{ session: [] }],
        response: { 200: z.array(userDto) },
      },
    },
    async () => listAdminUsers(app.deps.db),
  );

  app.post(
    "/api/admin/users/:userId/password-reset",
    {
      preHandler: requireSuperAdmin,
      schema: {
        summary: "Send a password reset email to a user",
        security: [{ session: [] }],
        params: z.object({ userId: z.string() }),
      },
    },
    async (request, reply) => {
      await app.passwordReset.sendFromConsole(request.params.userId);
      return reply.status(204).send();
    },
  );

  app.patch(
    "/api/admin/users/:userId",
    {
      preHandler: requireSuperAdmin,
      schema: {
        summary: "Disable or enable an account, or change its super-admin right",
        security: [{ session: [] }],
        params: z.object({ userId: z.string() }),
        body: z
          .object({ disabled: z.boolean().optional(), isSuperAdmin: z.boolean().optional() })
          .refine((b) => b.disabled !== undefined || b.isSuperAdmin !== undefined, {
            message: "Provide disabled or isSuperAdmin",
          }),
        response: { 200: userDto },
      },
    },
    async (request) =>
      updateAdminUser(app.deps.db, request.user.id, request.params.userId, request.body),
  );
}
