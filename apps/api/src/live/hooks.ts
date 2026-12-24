import websocket from "@fastify/websocket";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { LiveHub } from "./hub";
import { completeTracking, SAFE_METHODS } from "./tracking";

/** Routes qui portent sur le projet lui-même : elles changent aussi la liste des projets de l'espace. */
const PROJECT_ITSELF = new Set(["/api/projects/:projectId", "/api/projects/:projectId/archive"]);
const MAX_CLIENT_MESSAGE_BYTES = 1024;

/**
 * Plugin WebSocket, hub des connexions et hook unique d'émission : toute écriture réussie
 * signale les connexions concernées. À enregistrer avant les routes (celles de `live/routes.ts`
 * et les `preHandler` avant l'upgrade en dépendent).
 */
export async function registerLive(app: FastifyInstance, heartbeatMs: number) {
  await app.register(websocket, { options: { maxPayload: MAX_CLIENT_MESSAGE_BYTES } });
  const hub = new LiveHub(app.deps.db, app.auth, app.log, heartbeatMs);
  app.decorate("live", hub);
  app.decorateRequest("live", null);
  app.addHook("preClose", () => hub.close());

  // `onSend` et non `onResponse` : une écriture validée signale même si le client a décroché.
  // L'envoi de la réponse ne attend jamais l'émission ; une erreur est seulement journalisée.
  app.addHook("onSend", (request, reply, payload, done) => {
    done(null, payload);
    if (SAFE_METHODS.has(request.method) || reply.statusCode >= 400) return;
    hub.enqueue(() => emit(hub, request), request.log);
  });
}

/** Un seul point d'émission : la route décide du signal, la revérification précède toujours l'envoi. */
async function emit(hub: LiveHub, request: FastifyRequest) {
  const url = request.routeOptions.url ?? "";
  const params = request.params as Record<string, string | undefined>;
  if (url.startsWith("/api/auth/")) return;

  if (request.method === "PATCH" && url === "/api/admin/users/:userId") {
    // Droit super-admin ou compte désactivé : l'accès de n'importe quelle connexion a pu changer.
    await hub.recheck("all");
    hub.publishWorkspace();
    return;
  }

  const tracking = request.live;
  if (tracking && tracking.projects.size > 0) {
    const { id, workspaceId } = request.project;
    if (PROJECT_ITSELF.has(url)) {
      if (request.method === "DELETE") await hub.recheck({ projectId: id });
      hub.publishWorkspaceSeeing(workspaceId, id);
      return;
    }
    const taskId = params.taskId ?? tracking.taskId;
    if (request.routeOptions.config.live === "task" && taskId) {
      hub.publishTask(id, taskId);
      return;
    }
    await completeTracking(request.server.deps.db, tracking);
    hub.publishProject(tracking.projects, tracking.linked);
    return;
  }

  if (params.workspaceId) {
    await hub.recheck({ workspaceId: params.workspaceId });
    hub.publishWorkspace(params.workspaceId);
  }
}

declare module "fastify" {
  interface FastifyContextConfig {
    /** `"task"` : l'écriture ne touche que les commentaires ou pièces jointes d'une tâche. */
    live?: "task";
  }
  interface FastifyInstance {
    live: LiveHub;
  }
}
