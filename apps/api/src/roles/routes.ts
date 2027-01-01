import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import { requireWorkspace } from "../http/access";
import { createRole, deleteRole, listRoles, updateRole } from "./service";

const wsParams = z.object({ workspaceId: z.string() });
const roleParams = wsParams.extend({ roleKey: z.string() });
const name = z.string().trim().min(1).max(50);
const grants = z.record(z.string(), z.enum(["all", "own"]));

const roleDto = z.object({
  key: z.string(),
  name: z.string(),
  builtIn: z.boolean(),
  grants,
  memberCount: z.number().int(),
  pendingInvitationCount: z.number().int(),
  canAssign: z.boolean(),
  canEdit: z.boolean(),
});

/** Les droits propres à chaque opération sont tranchés par le service, sous le verrou d'espace. */
export async function roleRoutes(root: FastifyInstance) {
  const app = root.withTypeProvider<ZodTypeProvider>();

  app.get(
    "/api/workspaces/:workspaceId/roles",
    {
      preHandler: requireWorkspace(),
      schema: {
        summary: "List the roles of a workspace, with their permissions",
        params: wsParams,
        response: { 200: z.array(roleDto) },
      },
    },
    async (request) => listRoles(app.deps.db, request.membership, request.user.isSuperAdmin),
  );

  app.post(
    "/api/workspaces/:workspaceId/roles",
    {
      preHandler: requireWorkspace(),
      schema: {
        summary: "Create a custom role",
        params: wsParams,
        body: z.object({ name, grants }),
        response: { 201: roleDto },
      },
    },
    async (request, reply) => {
      const created = await createRole(
        app.deps.db,
        request.user.id,
        request.params.workspaceId,
        request.body,
      );
      return reply.status(201).send(created);
    },
  );

  app.patch(
    "/api/workspaces/:workspaceId/roles/:roleKey",
    {
      preHandler: requireWorkspace(),
      schema: {
        summary: "Change the name or the permissions of a role",
        params: roleParams,
        body: z
          .object({ name: name.optional(), grants: grants.optional() })
          .refine((b) => b.name !== undefined || b.grants !== undefined, {
            message: "Provide a name or grants",
          }),
        response: { 200: roleDto },
      },
    },
    async (request) =>
      updateRole(
        app.deps.db,
        request.user.id,
        request.params.workspaceId,
        request.params.roleKey,
        request.body,
      ),
  );

  app.delete(
    "/api/workspaces/:workspaceId/roles/:roleKey",
    {
      preHandler: requireWorkspace(),
      schema: {
        summary: "Delete a custom role, moving its members to a replacement role",
        params: roleParams,
        querystring: z.object({ replacementKey: z.string().optional() }),
      },
    },
    async (request, reply) => {
      await deleteRole(
        app.deps.db,
        request.user.id,
        request.params.workspaceId,
        request.params.roleKey,
        request.query.replacementKey,
      );
      return reply.status(204).send();
    },
  );
}
