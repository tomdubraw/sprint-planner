import type { FastifyInstance } from "fastify";
import { requireProject } from "../http/access";
import { refuseApiKeys, refuseForeignOrigin, requireSessionNoRefresh } from "../http/auth-hooks";

/**
 * Flux de signaux d'un projet. Les contrôles (origine, session, accès) sont des `preHandler` : ils
 * s'exécutent avant l'upgrade, donc un refus est une réponse HTTP ordinaire au corps d'erreur unique.
 */
export async function liveRoutes(app: FastifyInstance) {
  app.get(
    "/api/projects/:projectId/live",
    {
      websocket: true,
      preHandler: [refuseApiKeys, refuseForeignOrigin, requireSessionNoRefresh, requireProject()],
    },
    // Les messages du client sont ignorés (et plafonnés par le plugin) : le flux va dans un sens.
    (socket, request) => app.live.admit(socket, request),
  );
}
