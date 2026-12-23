import { rm } from "node:fs/promises";
import { request } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestContext } from "../testing/context";
import { createUser, signIn } from "../testing/factories";
import { type Ctx, harness, hookedStorage, MAX, PNG } from "./test-helpers";

type JsonResponse = { content?: Record<string, { schema?: { properties?: object } }> };

describe("attachments: serving, revalidation and upload refusals", () => {
  let ctx: Ctx;
  let root: string;
  let dir: string;
  let h: ReturnType<typeof harness>;

  beforeAll(async () => {
    const hs = await hookedStorage();
    dir = hs.dir;
    ctx = await createTestContext({ storage: hs.storage, config: { ATTACHMENT_MAX_BYTES: MAX } });
    await createUser(ctx, { email: "root@example.com", superAdmin: true });
    root = await signIn(ctx.app, "root@example.com");
    h = harness(ctx, root, dir, "sv");
  });
  afterAll(async () => {
    await ctx.close();
    await rm(dir, { recursive: true, force: true });
  });

  async function uploaded() {
    const s = await h.setup();
    const t = await s.task();
    const a = await s.up(t.id, s.cookie);
    return { s, t, a };
  }

  it.each([
    ["the wildcard", () => "*"],
    ["the exact tag", (id: string) => `"${id}"`],
    ["a weak tag", (id: string) => `W/"${id}"`],
    ["a list ending with the tag", (id: string) => `"other", "${id}"`],
    ["a list starting with the tag", (id: string) => `"${id}","other"`],
    ["a padded tag in a list", (id: string) => `"other" ,   "${id}"  `],
    ["a weak tag in a list", (id: string) => `"other",\tW/"${id}"`],
    ["the wildcard in a list", () => `"other", *`],
  ])("answers 304 without a body when If-None-Match holds %s", async (_n, header) => {
    const { s, a } = await uploaded();
    const res = await s.get(a.id, s.cookie, { "if-none-match": header(a.id) });
    expect(res.statusCode).toBe(304);
    expect(res.rawPayload).toHaveLength(0);
    expect(res.headers.etag).toBe(`"${a.id}"`);
  });

  it.each([
    ["another tag", (_id: string) => `"other"`],
    ["a list of other tags", (_id: string) => `"one", "two"`],
    ["a tag that only contains W/ after the quote", (id: string) => `"W/${id}"`],
    ["empty tags", (_id: string) => ","],
    ["an empty header", (_id: string) => ""],
    ["the bare id without quotes", (id: string) => id],
  ])("serves the file when If-None-Match holds %s", async (_n, header) => {
    const { s, a } = await uploaded();
    const res = await s.get(a.id, s.cookie, { "if-none-match": header(a.id) });
    expect(res.statusCode).toBe(200);
    expect(res.rawPayload.equals(PNG)).toBe(true);
  });

  it("answers HEAD with the headers and no body", async () => {
    const { s, a } = await uploaded();
    const res = await ctx.app.inject({
      method: "HEAD",
      url: `/api/attachments/${a.id}`,
      headers: { cookie: s.cookie },
    });
    expect(res.statusCode).toBe(200);
    expect(res.rawPayload).toHaveLength(0);
    expect(res.headers).toMatchObject({
      "content-type": "image/png",
      etag: `"${a.id}"`,
      "x-content-type-options": "nosniff",
      "content-length": String(PNG.length),
    });
  });

  it("serves an SVG named logo.svg as a sandboxed download", async () => {
    const s = await h.setup();
    const t = await s.task();
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>1</script></svg>');
    const a = await s.up(t.id, s.cookie, { name: "logo.svg", content: svg });
    expect(a).toMatchObject({ kind: "file", mimeType: "application/octet-stream" });
    const res = await s.get(a.id);
    expect(res.headers).toMatchObject({
      "content-type": "application/octet-stream",
      "content-disposition": `attachment; filename="logo.svg"; filename*=UTF-8''logo.svg`,
      "content-security-policy": "sandbox; default-src 'none'",
    });
    expect(res.rawPayload.equals(svg)).toBe(true);
  });

  it("does not take a file named exe, sh or js (no extension) for a rejected one", async () => {
    const s = await h.setup();
    const t = await s.task();
    for (const name of ["exe", "sh", "js"]) {
      const a = await s.up(t.id, s.cookie, { name, content: PNG });
      expect(a).toMatchObject({ filename: name, kind: "image" });
    }
  });

  it("answers 400 with an explicit message for a missing file field", async () => {
    const s = await h.setup();
    const t = await s.task();
    const res = await s.upload(t.id, s.cookie, { file: false });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ error: { message: "Missing file field" } });
    const other = await s.upload(t.id, s.cookie, { field: "document" });
    expect(other.statusCode).toBe(400);
    expect(other.json()).toMatchObject({ error: { message: "Missing file field" } });
  });

  it("answers 400 with an explicit message for a missing, unknown, or repeated source", async () => {
    const s = await h.setup();
    const t = await s.task();
    const message = "Field source must be description or comment";
    for (const source of [null, "profile", ""]) {
      const res = await s.upload(t.id, s.cookie, { source });
      expect(res.statusCode).toBe(400);
      expect(res.json()).toMatchObject({ error: { message } });
    }
  });

  it("answers 400 when source is sent twice or as a file", async () => {
    const s = await h.setup();
    const t = await s.task();
    const boundary = "----sptest";
    const field = (v: string) =>
      `--${boundary}\r\nContent-Disposition: form-data; name="source"\r\n\r\n${v}\r\n`;
    const file = `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="a.png"\r\nContent-Type: image/png\r\n\r\n`;
    const send = (head: string) =>
      ctx.app.inject({
        method: "POST",
        url: `/api/tasks/${t.id}/attachments`,
        headers: {
          cookie: s.cookie,
          "content-type": `multipart/form-data; boundary=${boundary}`,
        },
        payload: Buffer.concat([
          Buffer.from(head + file),
          PNG,
          Buffer.from(`\r\n--${boundary}--\r\n`),
        ]),
      });
    expect((await send(field("description") + field("comment"))).statusCode).toBe(400);
    expect((await send(field("comment") + field("comment"))).statusCode).toBe(400);
    expect(await s.rows(t.id)).toEqual([]);
  });

  it("keeps nothing when the client aborts the request while the file is being sent", async () => {
    const s = await h.setup();
    const t = await s.task();
    const before = (await h.filesOnDisk()).length;
    await ctx.app.listen({ port: 0, host: "127.0.0.1" });
    const { port } = ctx.app.server.address() as AddressInfo;
    const boundary = "----spabort";
    const head = Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="source"\r\n\r\ndescription\r\n` +
        `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="a.png"\r\nContent-Type: image/png\r\n\r\n`,
    );
    const req = request({
      port,
      host: "127.0.0.1",
      method: "POST",
      path: `/api/tasks/${t.id}/attachments`,
      headers: {
        cookie: s.cookie,
        "content-type": `multipart/form-data; boundary=${boundary}`,
        "content-length": String(head.length + PNG.length + 1000),
      },
    });
    req.on("error", () => {});
    req.write(Buffer.concat([head, PNG]));
    await expect
      .poll(async () => (await h.filesOnDisk()).length, { timeout: 5000 })
      .toBe(before + 1);
    req.destroy();
    await expect.poll(async () => (await h.filesOnDisk()).length, { timeout: 5000 }).toBe(before);
    expect(await s.rows(t.id)).toEqual([]);
  });

  it("documents the attachment routes in the OpenAPI schema", async () => {
    const doc = (await ctx.app.inject({ method: "GET", url: "/api/openapi.json" })).json();
    const paramNames = (op: { parameters?: { name: string; in: string }[] }) =>
      (op.parameters ?? []).map((p) => `${p.in}:${p.name}`);
    const bodyProps = (op: { responses: Record<string, JsonResponse> }, code: string) =>
      Object.keys(op.responses[code]?.content?.["application/json"]?.schema?.properties ?? {});

    const collection = doc.paths["/api/tasks/{taskId}/attachments"];
    expect(paramNames(collection.get)).toEqual(["path:taskId"]);
    expect(collection.get.responses["200"].content["application/json"].schema.type).toBe("array");
    expect(
      Object.keys(
        collection.get.responses["200"].content["application/json"].schema.items.properties,
      ),
    ).toContain("canDelete");
    expect(paramNames(collection.post)).toEqual(["path:taskId"]);
    expect(bodyProps(collection.post, "201")).toEqual(
      expect.arrayContaining(["id", "taskId", "source", "kind", "mimeType", "size", "canDelete"]),
    );

    const item = doc.paths["/api/attachments/{attachmentId}"];
    expect(paramNames(item.get)).toEqual(["path:attachmentId"]);
    expect(paramNames(item.delete)).toEqual(["path:attachmentId"]);
  });
});
