import { createMcpHandler } from "@modelcontextprotocol/server";
import type { FastifyInstance } from "fastify";
import { refuseForeignOrigin, requireApiKey, toHeaders } from "../http/auth-hooks";
import { createMcpServer } from "./tools";

/** Point d'entrée MCP, sans état : chaque requête porte sa clé et reçoit un serveur neuf. */
export async function mcpRoutes(app: FastifyInstance) {
  const url = new URL("/api/mcp", app.deps.config.APP_URL);
  // Sans `logger` ni `onerror`, le SDK écrit sur la console.
  const handler = createMcpHandler(
    ({ requestInfo }) => createMcpServer(app, requestInfo?.headers.get("authorization") ?? ""),
    {
      responseMode: "json",
      maxSubscriptions: 0,
      logger: app.log,
      onerror: (err) => app.log.warn(err),
    },
  );
  app.addHook("preClose", () => handler.close());

  app.route({
    // Ni HEAD ni TRACE : `new Request` refuse TRACE, et le SDK ne connaît pas HEAD.
    method: ["GET", "POST", "DELETE"],
    exposeHeadRoute: false,
    url: "/api/mcp",
    schema: { hide: true },
    preHandler: [refuseForeignOrigin, requireApiKey],
    handler: async (request, reply) =>
      reply.send(
        await handler.fetch(
          new Request(url, { method: request.method, headers: toHeaders(request) }),
          { parsedBody: request.body },
        ),
      ),
  });
}
