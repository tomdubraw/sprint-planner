import swagger from "@fastify/swagger";
import type { Db } from "@sp/db";
import Fastify, { type FastifyInstance } from "fastify";
import {
  hasZodFastifySchemaValidationErrors,
  jsonSchemaTransform,
  serializerCompiler,
  validatorCompiler,
  type ZodTypeProvider,
} from "fastify-type-provider-zod";
import { z } from "zod";
import { activityRoutes } from "./activity/routes";
import { type Auth, createAuth } from "./auth/auth";
import { authRoutes } from "./auth/routes";
import { commentRoutes } from "./comments/routes";
import type { Config } from "./config";
import { AppError, type ErrorCode } from "./errors";
import { fieldRoutes } from "./fields/routes";
import { invitationRoutes } from "./invitations/routes";
import { labelRoutes } from "./labels/routes";
import type { Mailer } from "./mailer";
import { projectRoutes } from "./projects/routes";
import { relationRoutes } from "./relations/routes";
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

export type AppDeps = { db: Db; config: Config; mailer: Mailer; logger?: boolean };

export async function buildApp(deps: AppDeps): Promise<FastifyInstance> {
  const app = Fastify({ logger: deps.logger ?? true });
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);

  app.decorate("deps", deps);
  app.decorate("auth", createAuth(deps.db, deps.config));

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

  app.get("/api/openapi.json", { schema: { hide: true } }, async () => app.swagger());

  app
    .withTypeProvider<ZodTypeProvider>()
    .get(
      "/api/health",
      { schema: { response: { 200: z.object({ ok: z.literal(true) }) } } },
      async () => ({ ok: true as const }),
    );

  await app.register(authRoutes);
  await app.register(workspaceRoutes);
  await app.register(invitationRoutes);
  await app.register(projectRoutes);
  await app.register(taskRoutes);
  await app.register(activityRoutes);
  await app.register(labelRoutes);
  await app.register(relationRoutes);
  await app.register(fieldRoutes);
  await app.register(commentRoutes);
  await app.register(sprintRoutes);
  await app.register(viewRoutes);

  return app;
}

declare module "fastify" {
  interface FastifyInstance {
    deps: AppDeps;
    auth: Auth;
  }
}
