import type { FastifyDynamicSwaggerOptions, SwaggerTransform } from "@fastify/swagger";
import type { FastifyInstance } from "fastify";
import { jsonSchemaTransform } from "fastify-type-provider-zod";

const errorResponse = {
  description: "Error",
  type: "object",
  required: ["error"],
  properties: {
    error: {
      type: "object",
      required: ["code", "message"],
      properties: { code: { type: "string" }, message: { type: "string" } },
    },
  },
};

/** Ne change que le document : les schémas qui valident et sérialisent restent ceux des routes. */
const transform: SwaggerTransform = (input) => {
  const { schema, url } = jsonSchemaTransform(input);
  if (!schema || schema.hide) return { schema, url };
  const { method, config } = input.route;
  // Une écriture qui ne déclare aucune réponse répond 204.
  const noContent = method !== "GET" && !schema.response;
  return {
    url,
    schema: {
      ...schema,
      ...(config?.openapi?.body && { body: config.openapi.body }),
      response: {
        ...(schema.response as object | undefined),
        ...(noContent && { 204: { type: "null", description: "No content" } }),
        ...config?.openapi?.response,
        "4XX": errorResponse,
        "5XX": errorResponse,
      },
    },
  };
};

export async function openapiOptions(app: FastifyInstance): Promise<FastifyDynamicSwaggerOptions> {
  // better-auth préfixe le nom par `__Secure-` quand `API_URL` est en HTTPS.
  const { authCookies } = await app.auth.$context;
  return {
    openapi: {
      info: { title: "Sprint Planner API", version: "0.0.0" },
      servers: [{ url: app.deps.config.APP_URL }],
      components: {
        securitySchemes: {
          apiKey: { type: "http", scheme: "bearer", description: "Personal API key" },
          session: {
            type: "apiKey",
            in: "cookie",
            name: authCookies.sessionToken.name,
            description: "Session of the web application",
          },
        },
      },
      security: [{ apiKey: [] }, { session: [] }],
    },
    transform,
  };
}

declare module "fastify" {
  interface FastifyContextConfig {
    /** Parties du document que les schémas Zod ne savent pas décrire, en JSON Schema. */
    openapi?: { body?: object; response?: Record<number, object> };
  }
}
