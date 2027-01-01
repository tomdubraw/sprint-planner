import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import { conflict } from "../errors";
import { storable } from "../filters/routes";
import { refuseApiKeys, requireSession } from "../http/auth-hooks";
import { createApiKey, deleteApiKey, listApiKeys, rotateApiKey } from "./service";

const apiKeyDto = z.object({
  id: z.string(),
  name: z.string(),
  start: z.string(),
  createdAt: z.string(),
  lastUsedAt: z.string().nullable(),
});

const shownOnceDto = apiKeyDto.extend({ key: z.string() });

/**
 * Compte que la page affiche : un autre a pu se connecter depuis un autre onglet, et la page
 * prendrait ses clés pour celles du premier.
 */
const shownAccount = z.object({ userId: z.string().optional() });
function assertShownAccount(shown: string | undefined, userId: string) {
  if (shown !== undefined && shown !== userId) throw conflict("Another account is signed in");
}

/** Clés personnelles : une clé ne gère pas les clés, sinon elle survivrait à sa révocation. */
export async function apiKeyRoutes(root: FastifyInstance) {
  const app = root.withTypeProvider<ZodTypeProvider>();
  const preHandler = [refuseApiKeys, requireSession];

  app.get(
    "/api/me/api-keys",
    {
      preHandler,
      schema: {
        summary: "List your API keys",
        security: [{ session: [] }],
        querystring: shownAccount,
        response: { 200: z.array(apiKeyDto) },
      },
    },
    async (request) => {
      assertShownAccount(request.query.userId, request.user.id);
      return listApiKeys(app.deps.db, request.user.id);
    },
  );

  app.post(
    "/api/me/api-keys",
    {
      preHandler,
      schema: {
        summary: "Create an API key, shown only in this response",
        security: [{ session: [] }],
        querystring: shownAccount,
        body: z.object({ name: storable.trim().min(1).max(50) }),
        response: { 201: shownOnceDto },
      },
    },
    async (request, reply) => {
      assertShownAccount(request.query.userId, request.user.id);
      const created = await createApiKey(app.deps.db, {
        userId: request.user.id,
        sessionId: request.sessionId,
        name: request.body.name,
      });
      return reply.status(201).header("cache-control", "no-store").send(created);
    },
  );

  app.post(
    "/api/me/api-keys/:keyId/rotate",
    {
      preHandler,
      schema: {
        summary: "Replace the value of one of your API keys, shown only in this response",
        security: [{ session: [] }],
        params: z.object({ keyId: z.string() }),
        response: { 200: shownOnceDto },
      },
    },
    async (request, reply) => {
      const rotated = await rotateApiKey(app.deps.db, {
        userId: request.user.id,
        sessionId: request.sessionId,
        keyId: request.params.keyId,
      });
      return reply.header("cache-control", "no-store").send(rotated);
    },
  );

  app.delete(
    "/api/me/api-keys/:keyId",
    {
      preHandler,
      schema: {
        summary: "Revoke one of your API keys",
        security: [{ session: [] }],
        params: z.object({ keyId: z.string() }),
      },
    },
    async (request, reply) => {
      await deleteApiKey(app.deps.db, request.user.id, request.params.keyId);
      return reply.status(204).send();
    },
  );
}
