import { schema } from "@sp/db";
import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import { requireSession, requireSessionNoRefresh } from "../http/auth-hooks";
import { countUnread, listNotifications, markRead } from "./service";
import { getSettings, saveSettings } from "./settings";

const id = z.number().int().positive();

const notificationDto = z.object({
  id,
  type: z.enum(schema.NOTIFICATION_TYPES),
  createdAt: z.string(),
  read: z.boolean(),
  actor: z.object({ name: z.string().nullable(), isSuperAdmin: z.boolean() }),
  workspaceId: z.string(),
  workspaceName: z.string(),
  projectId: z.string(),
  projectName: z.string(),
  task: z
    .object({ id: z.string(), key: z.string(), title: z.string(), projectId: z.string() })
    .nullable(),
  sprint: z.object({ id: z.string(), name: z.string() }).nullable(),
  data: z.object({ from: z.string().optional(), to: z.string().optional() }),
});

const settingsDto = z.object({
  email: z.boolean(),
  types: z.object({
    assigned: z.boolean(),
    commented: z.boolean(),
    status_changed: z.boolean(),
    sprint_started: z.boolean(),
    sprint_closed: z.boolean(),
  }),
  workspaces: z.array(z.object({ id: z.string(), name: z.string(), enabled: z.boolean() })),
});

/**
 * Les notifications sont lues et marquées sans action de la personne : ces trois routes ne prolongent
 * pas la session. Les préférences, elles, sont une page que l'on ouvre.
 */
export async function notificationRoutes(root: FastifyInstance) {
  const app = root.withTypeProvider<ZodTypeProvider>();

  app.get(
    "/api/notifications",
    {
      preHandler: requireSessionNoRefresh,
      schema: {
        summary: "List your notifications, newest first",
        querystring: z.object({ before: z.coerce.number().int().positive().optional() }),
        response: {
          200: z.object({ items: z.array(notificationDto), nextBefore: id.nullable() }),
        },
      },
    },
    async (request) => listNotifications(app.deps.db, request.user.id, request.query.before),
  );

  app.get(
    "/api/notifications/unread-count",
    {
      preHandler: requireSessionNoRefresh,
      schema: {
        summary: "Count your unread notifications",
        response: { 200: z.object({ count: z.number().int() }) },
      },
    },
    async (request) => ({ count: await countUnread(app.deps.db, request.user.id) }),
  );

  app.post(
    "/api/notifications/read",
    {
      preHandler: requireSessionNoRefresh,
      schema: {
        summary: "Mark notifications as read",
        body: z.union([
          z.strictObject({ id }),
          z.strictObject({ upTo: id }),
          z.strictObject({ taskId: z.string(), upTo: id }),
          z.strictObject({ taskId: z.string(), commentIds: z.array(z.string()).min(1).max(1000) }),
        ]),
      },
    },
    async (request, reply) => {
      await markRead(app.deps.db, request.user.id, request.body);
      return reply.status(204).send();
    },
  );

  app.get(
    "/api/me/notification-settings",
    {
      preHandler: requireSession,
      schema: { summary: "Get your notification settings", response: { 200: settingsDto } },
    },
    async (request) => getSettings(app.deps.db, request.user.id),
  );

  app.put(
    "/api/me/notification-settings",
    {
      preHandler: requireSession,
      schema: {
        summary: "Replace your notification settings",
        body: z.object({
          email: z.boolean(),
          mutedTypes: z.array(z.enum(schema.NOTIFICATION_TYPES)),
          mutedWorkspaces: z.array(z.string()),
        }),
        response: { 200: settingsDto },
      },
    },
    async (request) => saveSettings(app.deps.db, request.user.id, request.body),
  );
}
