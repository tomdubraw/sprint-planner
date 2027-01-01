import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import { requireWorkspace } from "../http/access";
import { LOCALES } from "../mails";
import {
  acceptInvitation,
  createInvitation,
  describeInvitation,
  listPendingInvitations,
  resendInvitation,
  revokeInvitation,
} from "./service";

const wsParams = z.object({ workspaceId: z.string() });
const invitationParams = wsParams.extend({ id: z.string() });
const tokenParams = z.object({ token: z.string() });

export async function invitationRoutes(root: FastifyInstance) {
  const app = root.withTypeProvider<ZodTypeProvider>();

  app.post(
    "/api/workspaces/:workspaceId/invitations",
    {
      preHandler: requireWorkspace("member.invite"),
      schema: {
        summary: "Invite someone to a workspace by email",
        params: wsParams,
        body: z.object({
          email: z.email(),
          roleKey: z.string().min(1),
          projectIds: z.array(z.string()).nullable(),
        }),
        response: { 201: z.object({ id: z.string() }) },
      },
    },
    async (request, reply) => {
      const created = await createInvitation(app.deps, {
        ...request.body,
        workspaceId: request.params.workspaceId,
        invitedBy: request.user.id,
        actorId: request.user.id,
      });
      return reply.status(201).send(created);
    },
  );

  app.get(
    "/api/workspaces/:workspaceId/invitations",
    {
      preHandler: requireWorkspace("member.invite"),
      schema: {
        summary: "List the pending invitations of a workspace",
        params: wsParams,
        response: {
          200: z.array(
            z.object({
              id: z.string(),
              email: z.string(),
              roleKey: z.string(),
              roleName: z.string(),
              projectIds: z.array(z.string()).nullable(),
              hasHiddenProjects: z.boolean(),
              expiresAt: z.string(),
            }),
          ),
        },
      },
    },
    async (request) => listPendingInvitations(app.deps.db, request.membership),
  );

  app.delete(
    "/api/workspaces/:workspaceId/invitations/:id",
    {
      preHandler: requireWorkspace("member.invite"),
      schema: { summary: "Revoke a pending invitation", params: invitationParams },
    },
    async (request, reply) => {
      await revokeInvitation(
        app.deps.db,
        request.user.id,
        request.params.workspaceId,
        request.params.id,
      );
      return reply.status(204).send();
    },
  );

  app.post(
    "/api/workspaces/:workspaceId/invitations/:id/resend",
    {
      preHandler: requireWorkspace("member.invite"),
      schema: { summary: "Send an invitation again, with a new link", params: invitationParams },
    },
    async (request, reply) => {
      await resendInvitation(
        app.deps,
        request.user.id,
        request.params.workspaceId,
        request.params.id,
      );
      return reply.status(204).send();
    },
  );

  app.get(
    "/api/invitations/:token",
    {
      schema: {
        summary: "Read an invitation from its link",
        security: [],
        params: tokenParams,
        response: {
          200: z.object({
            workspaceName: z.string(),
            email: z.string(),
            accountExists: z.boolean(),
          }),
        },
      },
    },
    async (request) => describeInvitation(app.deps.db, request.params.token),
  );

  app.post(
    "/api/invitations/:token/accept",
    {
      schema: {
        summary: "Accept an invitation, creating the account if needed",
        security: [],
        params: tokenParams,
        body: z
          .object({
            name: z.string().optional(),
            password: z.string().optional(),
            locale: z.enum(LOCALES).optional(),
          })
          .nullish(),
        response: { 200: z.object({ ok: z.literal(true) }) },
      },
    },
    async (request, reply) => {
      const { setCookie, workspaceId } = await acceptInvitation(
        { ...app.deps, auth: app.auth },
        { token: request.params.token, body: request.body, request },
      );
      app.live.signalWorkspace(workspaceId);
      if (setCookie.length > 0) reply.header("set-cookie", setCookie);
      return { ok: true as const };
    },
  );
}
