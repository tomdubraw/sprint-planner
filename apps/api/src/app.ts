import multipart from "@fastify/multipart";
import swagger from "@fastify/swagger";
import type { Db } from "@sp/db";
import Fastify, { type FastifyBaseLogger, type FastifyInstance } from "fastify";
import {
  hasZodFastifySchemaValidationErrors,
  jsonSchemaTransform,
  serializerCompiler,
  validatorCompiler,
  type ZodTypeProvider,
} from "fastify-type-provider-zod";
import { z } from "zod";
import { activityRoutes } from "./activity/routes";
import { adminRoutes } from "./admin/routes";
import { attachmentRoutes } from "./attachments/routes";
import { createStorage, type Storage } from "./attachments/storage";
import { type Auth, createAuth } from "./auth/auth";
import { createPasswordResets, type PasswordResets } from "./auth/password-reset";
import { authRoutes } from "./auth/routes";
import { commentRoutes } from "./comments/routes";
import type { Config } from "./config";
import { AppError, type ErrorCode } from "./errors";
import { fieldRoutes } from "./fields/routes";
import { filterRoutes } from "./filters/routes";
import { invitationRoutes } from "./invitations/routes";
import { labelRoutes } from "./labels/routes";
import { registerLive } from "./live/hooks";
import { liveRoutes } from "./live/routes";
import type { Mailer } from "./mailer";
import { notificationRoutes } from "./notifications/routes";
import { projectRoutes } from "./projects/routes";
import { relationRoutes } from "./relations/routes";
import { roleRoutes } from "./roles/routes";
import { searchRoutes } from "./search/routes";
import { sprintRoutes } from "./sprints/routes";
import { taskRoutes } from "./tasks/routes";
import { viewRoutes } from "./views/routes";
import { workspaceRoutes } from "./workspaces/routes";

function clientErrorCode(status: number): ErrorCode {
  switch (status) {
    case 401:
      return "UNAUTHENTICATED";
    case 403:
      return "FORBIDDEN";
    case 404:
      return "NOT_FOUND";
    case 409:
      return "CONFLICT";
    case 410:
      return "GONE";
    case 413:
      return "PAYLOAD_TOO_LARGE";
    case 415:
      return "UNSUPPORTED_MEDIA_TYPE";
    default:
      return "VALIDATION";
  }
}

export type AppDeps = {
  db: Db;
  config: Config;
  mailer: Mailer;
  storage?: Storage;
  logger?: boolean | FastifyBaseLogger;
  /** Période du sondage des connexions temps réel ; 30 s par défaut. */
  liveHeartbeatMs?: number;
};

export async function buildApp(deps: AppDeps): Promise<FastifyInstance> {
  const timeout = deps.config.REQUEST_TIMEOUT_MS;
  const app = Fastify({
    ...(typeof deps.logger === "object"
      ? { loggerInstance: deps.logger }
      : { logger: deps.logger ?? true }),
    // Fastify désactive par défaut le délai de Node (0) : sans lui, un envoi interrompu sans
    // fermer la connexion reste ouvert indéfiniment. Node ignore ce délai si `headersTimeout`
    // le dépasse (60 s par défaut, fixé avant que Fastify ne pose `requestTimeout`) et ne
    // vérifie les délais que toutes les 30 s : les deux suivent un délai plus court.
    requestTimeout: timeout,
    http: {
      headersTimeout: Math.min(60_000, timeout),
      connectionsCheckingInterval: Math.min(30_000, timeout),
    },
  });
  // Sans écouteur, une connexion coupée par PostgreSQL (redémarrage) arrêterait le processus.
  // Celui du client couvre aussi une connexion prise par une transaction ; le pool réémet la même
  // erreur pour une connexion inactive. Ni l'un ni l'autre ne journalise l'erreur entière : `pg` y
  // attache le client et ses paramètres de connexion.
  const pool = deps.db.$client;
  pool.on("connect", (client) => {
    client.on("error", (err: Error & { code?: string }) =>
      app.log.error({ code: err.code, cause: err.message }, "Database connection lost"),
    );
  });
  pool.on("error", () => {});

  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);

  app.decorate("deps", { ...deps, storage: deps.storage ?? createStorage(deps.config) });
  app.decorate("auth", createAuth(deps.db, deps.config));
  app.decorate(
    "passwordReset",
    createPasswordResets({
      db: deps.db,
      auth: app.auth,
      config: deps.config,
      mailer: deps.mailer,
      log: app.log,
    }),
  );

  app.setErrorHandler((err, req, reply) => {
    if (err instanceof AppError) {
      return reply.status(err.status).send({ error: { code: err.code, message: err.message } });
    }
    if (hasZodFastifySchemaValidationErrors(err)) {
      const message = err.validation.map((v) => `${v.instancePath || "/"} ${v.message}`).join("; ");
      return reply.status(400).send({ error: { code: "VALIDATION", message } });
    }
    const { statusCode, message } = err as Error & { statusCode?: number };
    if (statusCode !== undefined && statusCode >= 400 && statusCode < 500) {
      return reply
        .status(statusCode)
        .send({ error: { code: clientErrorCode(statusCode), message } });
    }
    req.log.error(err);
    return reply
      .status(500)
      .send({ error: { code: "INTERNAL", message: "Internal server error" } });
  });

  app.setNotFoundHandler((req, reply) =>
    reply.status(404).send({
      error: { code: "NOT_FOUND", message: `Route ${req.method} ${req.url} not found` },
    }),
  );

  await app.register(swagger, {
    openapi: { info: { title: "Sprint Planner API", version: "0.0.0" } },
    transform: jsonSchemaTransform,
  });

  await app.register(multipart, {
    limits: { fileSize: deps.config.ATTACHMENT_MAX_BYTES, files: 1 },
  });

  app.get("/api/openapi.json", { schema: { hide: true } }, async () => app.swagger());

  app
    .withTypeProvider<ZodTypeProvider>()
    .get(
      "/api/health",
      { schema: { response: { 200: z.object({ ok: z.literal(true) }) } } },
      async () => ({ ok: true as const }),
    );

  // Avant les routes : le plugin WebSocket doit voir chaque route déclarée avec `websocket: true`.
  await registerLive(app, deps.liveHeartbeatMs ?? 30_000);

  await app.register(authRoutes);
  await app.register(workspaceRoutes);
  await app.register(invitationRoutes);
  await app.register(roleRoutes);
  await app.register(adminRoutes);
  await app.register(projectRoutes);
  await app.register(taskRoutes);
  await app.register(activityRoutes);
  await app.register(labelRoutes);
  await app.register(relationRoutes);
  await app.register(fieldRoutes);
  await app.register(filterRoutes);
  await app.register(searchRoutes);
  await app.register(commentRoutes);
  await app.register(attachmentRoutes);
  await app.register(sprintRoutes);
  await app.register(viewRoutes);
  await app.register(notificationRoutes);
  await app.register(liveRoutes);

  return app;
}

declare module "fastify" {
  interface FastifyInstance {
    deps: AppDeps & { storage: Storage };
    auth: Auth;
    passwordReset: PasswordResets;
  }
}
