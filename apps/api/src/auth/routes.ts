import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import { requireSession, toHeaders } from "../http/auth-hooks";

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

  app.withTypeProvider<ZodTypeProvider>().get(
    "/api/me",
    {
      preHandler: requireSession,
      schema: {
        response: {
          200: z.object({
            id: z.string(),
            email: z.string(),
            name: z.string(),
            image: z.string().nullable(),
            isSuperAdmin: z.boolean(),
          }),
        },
      },
    },
    async (request) => request.user,
  );
}
