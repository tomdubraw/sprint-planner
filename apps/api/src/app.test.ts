import { getTestDb } from "@sp/db/testing";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { buildApp } from "./app";
import { notFound } from "./errors";
import { MemoryMailer } from "./mailer";
import { createTestContext, testConfig } from "./testing/context";

type Ctx = Awaited<ReturnType<typeof createTestContext>>;

describe("app skeleton", () => {
  let ctx: Ctx;
  let app: FastifyInstance;

  beforeAll(async () => {
    ctx = await createTestContext();
    app = ctx.app;
    app.get("/api/_test/not-found", async () => {
      throw notFound("x");
    });
    app.post("/api/_test/body", { schema: { body: z.object({ name: z.string() }) } }, async () => ({
      ok: true,
    }));
    await app.ready();
  });
  afterAll(() => ctx.close());

  it("GET /api/health", async () => {
    const res = await app.inject({ method: "GET", url: "/api/health" });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ok: true });
  });

  it("maps AppError to the standard body", async () => {
    const res = await app.inject({ method: "GET", url: "/api/_test/not-found" });
    expect(res.statusCode).toBe(404);
    expect(res.json()).toEqual({ error: { code: "NOT_FOUND", message: "x" } });
  });

  it("maps validation errors to 400 VALIDATION", async () => {
    const res = await app.inject({ method: "POST", url: "/api/_test/body", payload: { name: 1 } });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe("VALIDATION");
    expect(typeof res.json().error.message).toBe("string");
  });

  it("maps malformed JSON to 400 VALIDATION", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/_test/body",
      payload: "{bad",
      headers: { "content-type": "application/json" },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe("VALIDATION");
  });

  it("maps unsupported media type to 415", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/_test/body",
      payload: "x",
      headers: { "content-type": "application/xml" },
    });
    expect(res.statusCode).toBe(415);
    expect(res.json().error.code).toBe("UNSUPPORTED_MEDIA_TYPE");
  });

  it("returns the standard body for unknown routes", async () => {
    const res = await app.inject({ method: "GET", url: "/api/nope" });
    expect(res.statusCode).toBe(404);
    expect(res.json().error.code).toBe("NOT_FOUND");
  });

  it("serves OpenAPI", async () => {
    const res = await app.inject({ method: "GET", url: "/api/openapi.json" });
    expect(res.statusCode).toBe(200);
    expect(res.json().openapi).toMatch(/^3\./);
  });

  it.each([
    [undefined, "info"],
    [true, "info"],
  ])("logger %s gives level %s", async (logger, level) => {
    const testDb = await getTestDb();
    const built = await buildApp({
      db: testDb.db,
      config: testConfig(testDb.url),
      mailer: new MemoryMailer(),
      logger,
    });
    try {
      expect(built.log.level).toBe(level);
    } finally {
      await built.close();
      await testDb.close();
    }
  });
});
