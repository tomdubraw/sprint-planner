import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestContext, type TestContext } from "./testing/context";

type Media = { schema: Record<string, unknown> };
type Operation = {
  summary?: string;
  tags?: string[];
  security?: Record<string, string[]>[];
  requestBody?: { content: Record<string, Media>; description?: string };
  responses: Record<string, { description: string; content?: Record<string, Media> }>;
};
type Document = {
  servers: { url: string }[];
  security: Record<string, string[]>[];
  components: { securitySchemes: Record<string, unknown> };
  paths: Record<string, Record<string, Operation>>;
};

async function readDocument(ctx: TestContext): Promise<Document> {
  const res = await ctx.app.inject({ method: "GET", url: "/api/openapi.json" });
  expect(res.statusCode).toBe(200);
  return res.json();
}

describe("OpenAPI document", () => {
  let ctx: TestContext;
  let doc: Document;
  let operations: [string, Operation][];

  beforeAll(async () => {
    ctx = await createTestContext();
    doc = await readDocument(ctx);
    operations = Object.entries(doc.paths).flatMap(([path, methods]) =>
      Object.entries(methods).map(([method, op]): [string, Operation] => [
        `${method.toUpperCase()} ${path}`,
        op,
      ]),
    );
  });
  afterAll(() => ctx.close());

  const operation = (name: string) => {
    const found = operations.find(([key]) => key === name);
    if (!found) throw new Error(`${name} is not documented`);
    return found[1];
  };
  const named = (keep: (op: Operation) => boolean) =>
    operations
      .filter(([, op]) => keep(op))
      .map(([name]) => name)
      .sort();

  it("gives every operation its own summary and one tag", () => {
    expect(operations.length).toBeGreaterThan(80);
    expect(named((op) => !op.summary)).toEqual([]);
    expect(named((op) => op.tags?.length !== 1)).toEqual([]);
    expect(new Set(operations.map(([, op]) => op.summary)).size).toBe(operations.length);
  });

  it("gives every operation one success status, with a body unless it is a 204", () => {
    const wrong = named((op) => {
      const success = Object.keys(op.responses).filter((status) => status.startsWith("2"));
      const [status = ""] = success;
      const hasBody = op.responses[status]?.content !== undefined;
      return success.length !== 1 || hasBody === (status === "204");
    });
    expect(wrong).toEqual([]);
  });

  it("gives every operation the error body", () => {
    const text = { type: "string" };
    const error = {
      type: "object",
      required: ["code", "message"],
      properties: { code: text, message: text },
    };
    const description = "Error";
    const schema = { description, type: "object", required: ["error"], properties: { error } };
    const body = { description, content: { "application/json": { schema } } };
    for (const [name, { responses }] of operations) {
      expect(responses["4XX"], name).toEqual(body);
      expect(responses["5XX"], name).toEqual(body);
    }
  });

  it("tells a creation, a deletion and an action without a body apart", () => {
    const success = (name: string) =>
      Object.keys(operation(name).responses).filter((status) => !/^[45]XX$/.test(status));
    expect(success("POST /api/projects/{projectId}/tasks")).toEqual(["201"]);
    expect(success("DELETE /api/tasks/{taskId}")).toEqual(["204"]);
    expect(success("POST /api/projects/{projectId}/archive")).toEqual(["204"]);
    expect(operation("DELETE /api/tasks/{taskId}").responses["204"]).toEqual({
      description: "No content",
    });
  });

  it("groups the operations by domain", () => {
    expect(operation("GET /api/tasks/{taskId}").tags).toEqual(["tasks"]);
    expect(operation("GET /api/tasks/{taskId}/comments").tags).toEqual(["comments"]);
    expect(operation("GET /api/health").tags).toEqual(["health"]);
  });

  it("accepts a key or a session, except on public and session-only routes", () => {
    expect(doc.security).toEqual([{ apiKey: [] }, { session: [] }]);
    expect(named((op) => op.security?.length === 0)).toEqual([
      "GET /api/health",
      "GET /api/invitations/{token}",
      "POST /api/invitations/{token}/accept",
    ]);
    const sessionOnly = JSON.stringify([{ session: [] }]);
    expect(named((op) => JSON.stringify(op.security) === sessionOnly)).toEqual([
      "DELETE /api/me/api-keys/{keyId}",
      "GET /api/admin/users",
      "GET /api/admin/workspaces",
      "GET /api/me/api-keys",
      "PATCH /api/admin/users/{userId}",
      "POST /api/admin/users/{userId}/password-reset",
      "POST /api/me/api-keys",
      "POST /api/me/api-keys/{keyId}/rotate",
      "POST /api/workspaces",
      "POST /api/workspaces/{workspaceId}/transfer-ownership",
    ]);
    expect(named((op) => op.security !== undefined)).toHaveLength(13);
  });

  it("describes the multipart body of an upload, source before file", () => {
    const body = operation("POST /api/tasks/{taskId}/attachments").requestBody;
    expect(Object.keys(body?.content ?? {})).toEqual(["multipart/form-data"]);
    const schema = body?.content["multipart/form-data"]?.schema;
    expect(schema).toMatchObject({
      type: "object",
      required: ["source", "file"],
      properties: {
        source: { type: "string", enum: ["description", "comment"] },
        file: { type: "string", format: "binary" },
      },
    });
    expect(Object.keys(schema?.properties as object)).toEqual(["source", "file"]);
  });

  it("describes a download: binary, or 304 without a body", () => {
    const { responses } = operation("GET /api/attachments/{attachmentId}");
    expect(Object.keys(responses)).toEqual(["200", "304", "4XX", "5XX"]);
    expect(responses["200"]?.content).toEqual({
      "*/*": { schema: { type: "string", format: "binary" } },
    });
    expect(responses["304"]).not.toHaveProperty("content");
  });

  it("announces the application's address and the two ways to authenticate", () => {
    expect(doc.servers).toEqual([{ url: "http://localhost:5173" }]);
    expect(doc.components.securitySchemes).toMatchObject({
      apiKey: { type: "http", scheme: "bearer" },
      session: { type: "apiKey", in: "cookie", name: "better-auth.session_token" },
    });
  });

  it("names the secure cookie when the API is served over HTTPS", async () => {
    const secure = await createTestContext({
      config: { APP_URL: "https://sprint.example.com", API_URL: "https://sprint.example.com" },
    });
    try {
      const { servers, components } = await readDocument(secure);
      expect(servers).toEqual([{ url: "https://sprint.example.com" }]);
      expect(components.securitySchemes.session).toMatchObject({
        name: "__Secure-better-auth.session_token",
      });
    } finally {
      await secure.close();
    }
  });
});
