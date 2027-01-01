import { can } from "@sp/permissions";
import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import { purgeStorageGarbage } from "../attachments/garbage";
import { forbidden } from "../errors";
import { requireWorkspace } from "../http/access";
import { refuseApiKeys, requireSession, requireSuperAdmin } from "../http/auth-hooks";
import {
  createWorkspace,
  deleteWorkspace,
  listMembers,
  listWorkspaces,
  removeMember,
  renameWorkspace,
  transferOwnership,
  updateMember,
} from "./service";

const idParams = z.object({ workspaceId: z.string() });
const memberParams = idParams.extend({ userId: z.string() });
const projectAccess = z.union([z.literal("all"), z.object({ projectIds: z.array(z.string()) })]);

export async function workspaceRoutes(root: FastifyInstance) {
  const app = root.withTypeProvider<ZodTypeProvider>();

  app.post(
    "/api/workspaces",
    {
      preHandler: requireSuperAdmin,
      schema: {
        summary: "Create a workspace for an owner, invited by email if they have no account",
        security: [{ session: [] }],
        body: z.object({ name: z.string().trim().min(1), ownerEmail: z.email() }),
        response: { 201: z.object({ id: z.string() }) },
      },
    },
    async (request, reply) => {
      const created = await createWorkspace(app.deps, {
        ...request.body,
        createdBy: request.user.id,
      });
      return reply.status(201).send(created);
    },
  );

  app.get(
    "/api/workspaces",
    {
      preHandler: requireSession,
      schema: {
        summary: "List the workspaces you can open",
        response: {
          200: z.array(
            z.object({
              id: z.string(),
              name: z.string(),
              roleKey: z.string(),
              roleName: z.string(),
            }),
          ),
        },
      },
    },
    async (request) => listWorkspaces(app.deps.db, request.user.id, request.user.isSuperAdmin),
  );

  app.get(
    "/api/workspaces/:workspaceId/members",
    {
      preHandler: requireWorkspace(),
      schema: {
        summary: "List the members of a workspace, with their role and project access",
        params: idParams,
        response: {
          200: z.array(
            z.object({
              userId: z.string(),
              name: z.string(),
              image: z.string().nullable(),
              roleKey: z.string(),
              roleName: z.string(),
              projectAccess,
              hasHiddenProjects: z.boolean(),
              disabled: z.boolean(),
              /** L'appelant détient tous les droits de ce rôle : sinon, modifier ou retirer est refusé. */
              roleCovered: z.boolean(),
              email: z.string().optional(),
            }),
          ),
        },
      },
    },
    async (request) => {
      const withEmail =
        request.user.isSuperAdmin || can(request.membership.grants, "member.update");
      return listMembers(app.deps.db, request.membership, withEmail);
    },
  );

  app.get(
    "/api/workspaces/:workspaceId/capabilities",
    {
      preHandler: requireWorkspace(),
      schema: {
        summary: "Get your role and permissions in a workspace",
        params: idParams,
        response: {
          200: z.object({
            roleKey: z.string(),
            grants: z.record(z.string(), z.enum(["all", "own"])),
          }),
        },
      },
    },
    async (request) => ({
      roleKey: request.membership.roleKey,
      grants: request.membership.grants,
    }),
  );

  app.patch(
    "/api/workspaces/:workspaceId",
    {
      preHandler: requireWorkspace("workspace.update"),
      schema: {
        summary: "Rename a workspace",
        params: idParams,
        body: z.object({ name: z.string().trim().min(1) }),
        response: { 200: z.object({ id: z.string(), name: z.string() }) },
      },
    },
    async (request) => renameWorkspace(app.deps.db, request.params.workspaceId, request.body.name),
  );

  app.delete(
    "/api/workspaces/:workspaceId",
    {
      preHandler: requireWorkspace("workspace.delete"),
      schema: { summary: "Delete a workspace and everything in it", params: idParams },
    },
    async (request, reply) => {
      await deleteWorkspace(app.deps.db, request.params.workspaceId);
      await purgeStorageGarbage(app.deps.db, app.deps.storage, request.log);
      return reply.status(204).send();
    },
  );

  app.delete(
    "/api/workspaces/:workspaceId/members/:userId",
    {
      preHandler: requireWorkspace("member.remove"),
      schema: { summary: "Remove a member from a workspace", params: memberParams },
    },
    async (request, reply) => {
      await removeMember(
        app.deps.db,
        request.user.id,
        request.params.workspaceId,
        request.params.userId,
      );
      return reply.status(204).send();
    },
  );

  app.post(
    "/api/workspaces/:workspaceId/transfer-ownership",
    {
      preHandler: [refuseApiKeys, requireWorkspace()],
      schema: {
        summary: "Transfer the ownership of a workspace to another member",
        security: [{ session: [] }],
        params: idParams,
        body: z.object({ userId: z.string() }),
      },
    },
    async (request, reply) => {
      if (request.membership.roleKey !== "owner" && !request.user.isSuperAdmin)
        throw forbidden("Owner only");
      await transferOwnership(
        app.deps.db,
        request.user.id,
        request.params.workspaceId,
        request.body.userId,
      );
      return reply.status(204).send();
    },
  );

  app.patch(
    "/api/workspaces/:workspaceId/members/:userId",
    {
      preHandler: requireWorkspace("member.update"),
      schema: {
        summary: "Change the role or the project access of a member",
        params: memberParams,
        body: z.object({ roleKey: z.string().optional(), projectAccess: projectAccess.optional() }),
      },
    },
    async (request, reply) => {
      await updateMember(
        app.deps.db,
        request.user.id,
        request.params.workspaceId,
        request.params.userId,
        request.body,
      );
      return reply.status(204).send();
    },
  );
}
