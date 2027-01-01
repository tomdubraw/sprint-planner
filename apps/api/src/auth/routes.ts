import { schema } from "@sp/db";
import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import { requireSession, toHeaders } from "../http/auth-hooks";
import { LOCALES } from "../mails";

export async function authRoutes(app: FastifyInstance) {
  app.route({
    method: ["GET", "POST"],
    url: "/api/auth/*",
    schema: { hide: true },
    handler: async (request, reply) => {
      const url = new URL(request.url, `http://${request.headers.host ?? "localhost"}`);
      const headers = toHeaders(request);
      const hasBody = request.body !== undefined && request.body !== null;
      const response = await app.auth.handler(
        new Request(url, {
          method: request.method,
          headers,
          body: hasBody ? JSON.stringify(request.body) : undefined,
        }),
      );
      reply.status(response.status);
      response.headers.forEach((value, key) => {
        if (key !== "set-cookie") reply.header(key, value);
      });
      const cookies = response.headers.getSetCookie();
      if (cookies.length > 0) reply.header("set-cookie", cookies);
      return reply.send(response.body ? await response.text() : null);
    },
  });

  // Page « mot de passe oublié » : même réponse pour tout compte, rendue avant le moindre accès à
  // la base ou au courrier (voir `password-reset.ts`). Déclarée avant le joker de better-auth,
  // dont l'endpoint équivalent (désactivé) accepterait une redirection choisie par l'appelant.
  app
    .withTypeProvider<ZodTypeProvider>()
    .post(
      "/api/auth/request-password-reset",
      { schema: { hide: true, body: z.object({ email: z.email() }) } },
      async (request) => {
        app.passwordReset.request(request.body.email);
        return {
          status: true,
          message: "If this email exists in our system, check your email for the reset link",
        };
      },
    );

  const meSchema = z.object({
    id: z.string(),
    email: z.string(),
    name: z.string(),
    image: z.string().nullable(),
    isSuperAdmin: z.boolean(),
    locale: z.enum(LOCALES).nullable(),
  });

  app.withTypeProvider<ZodTypeProvider>().get(
    "/api/me",
    {
      preHandler: requireSession,
      schema: { summary: "Get your account", response: { 200: meSchema } },
    },
    async (request) => request.user,
  );

  app.withTypeProvider<ZodTypeProvider>().patch(
    "/api/me",
    {
      preHandler: requireSession,
      schema: {
        summary: "Change the language of your account",
        body: z.object({ locale: z.enum(LOCALES) }),
        response: { 200: meSchema },
      },
    },
    async (request) => {
      const { locale } = request.body;
      await app.deps.db
        .update(schema.user)
        .set({ locale })
        .where(eq(schema.user.id, request.user.id));
      return { ...request.user, locale };
    },
  );
}
