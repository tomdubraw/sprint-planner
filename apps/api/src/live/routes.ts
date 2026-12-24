import type { FastifyInstance } from "fastify";
import { forbidden } from "../errors";
import { requireProject } from "../http/access";
import { requireSessionNoRefresh } from "../http/auth-hooks";

/**
 * Flux de signaux d'un projet. Les contrôles (origine, session, accès) sont des `preHandler` : ils
 * s'exécutent avant l'upgrade, donc un refus est une réponse HTTP ordinaire au corps d'erreur unique.
 */
export async function liveRoutes(app: FastifyInstance) {
  const appOrigin = new URL(app.deps.config.APP_URL).origin;

  app.get(
    "/api/projects/:projectId/live",
    {
      websocket: true,
      preHandler: [
        async (request) => {
          const origin = request.headers.origin;
          if (origin !== undefined && origin !== appOrigin) throw forbidden("Forbidden origin");
        },
        requireSessionNoRefresh,
        requireProject(),
      ],
    },
    // Les messages du client sont ignorés (et plafonnés par le plugin) : le flux va dans un sens.
    (socket, request) => app.live.admit(socket, request),
  );
}
