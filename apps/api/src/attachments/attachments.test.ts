import { randomBytes } from "node:crypto";
import { rm } from "node:fs/promises";
import { createId } from "@paralleldrive/cuid2";
import { schema } from "@sp/db";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { lockProjects } from "../tasks/locks";
import { createTestContext } from "../testing/context";
import { createUser, signIn } from "../testing/factories";
import { holdTx, waitsForLock } from "../testing/tx-hold";
import { type Ctx, harness, hookedStorage, MAX, PNG, type Task } from "./test-helpers";

describe("attachments: upload, list, serve", () => {
  let ctx: Ctx;
  let root: string;
  let dir: string;
  let hooks: Awaited<ReturnType<typeof hookedStorage>>["hooks"];
  let h: ReturnType<typeof harness>;

  beforeAll(async () => {
    const hs = await hookedStorage();
    dir = hs.dir;
    hooks = hs.hooks;
    ctx = await createTestContext({ storage: hs.storage, config: { ATTACHMENT_MAX_BYTES: MAX } });
    await createUser(ctx, { email: "root@example.com", superAdmin: true });
    root = await signIn(ctx.app, "root@example.com");
    h = harness(ctx, root, dir, "at");
  });
  afterAll(async () => {
    await ctx.close();
    await rm(dir, { recursive: true, force: true });
  });

  const call: typeof h.call = (...a) => h.call(...a);
  const ok: typeof h.ok = (...a) => h.ok(...a);
  const filesOnDisk = () => h.filesOnDisk();
  const setup = () => h.setup();

  it("lets a contributor attach to their own task from the description", async () => {
    const s = await setup();
    const c = await s.member("contributeur");
    const t = await s.task(c.cookie);
    const a = await s.up(t.id, c.cookie, { source: "description" });
    expect(a).toMatchObject({
      taskId: t.id,
      source: "description",
      uploaderId: c.user.id,
      filename: "capture.png",
      kind: "image",
      mimeType: "image/png",
      size: PNG.length,
      canDelete: true,
    });
    expect(a.id).toMatch(/^[a-z0-9]+$/);
    const added = (await s.activity(t.id)).filter((e) => e.type === "attachment_added");
    expect(added).toHaveLength(1);
    expect(added[0]).toMatchObject({ actorId: c.user.id, data: { filename: "capture.png" } });
  });

  it("flags a super-admin uploader on the upload response and in the list", async () => {
    const s = await setup();
    const t = await s.task();
    const ed = await s.member("editor");
    const byRoot = await s.up(t.id, root, { name: "root.png" });
    expect(byRoot.uploaderIsSuperAdmin).toBe(true);
    const byEditor = await s.up(t.id, ed.cookie, { name: "editor.png" });
    expect(byEditor.uploaderIsSuperAdmin).toBe(false);
    expect((await s.list(t.id)).map((a) => [a.filename, a.uploaderIsSuperAdmin])).toEqual([
      ["root.png", true],
      ["editor.png", false],
    ]);
  });

  it("refuses a contributor on another member's task from the description (403), allows source=comment", async () => {
    const s = await setup();
    const c = await s.member("contributeur");
    const t = await s.task(s.cookie);
    expect((await s.upload(t.id, c.cookie, { source: "description" })).statusCode).toBe(403);
    expect(await s.rows(t.id)).toEqual([]);
    const a = await s.up(t.id, c.cookie, { source: "comment" });
    expect(a).toMatchObject({ source: "comment", canDelete: true });
  });

  it("applies comment.create for source=comment and task.update for source=description", async () => {
    const s = await setup();
    const t = await s.task();
    const reader = await s.member("reader");
    expect((await s.upload(t.id, reader.cookie, { source: "comment" })).statusCode).toBe(403);
    expect((await s.upload(t.id, reader.cookie, { source: "description" })).statusCode).toBe(403);
    const commenter = await s.member("commenteur");
    expect((await s.upload(t.id, commenter.cookie, { source: "description" })).statusCode).toBe(
      403,
    );
    expect((await s.upload(t.id, commenter.cookie, { source: "comment" })).statusCode).toBe(201);
    expect(await s.rows(t.id)).toHaveLength(1);
  });

  it("rejects a missing or unknown source and a missing file field with 400", async () => {
    const s = await setup();
    const t = await s.task();
    const before = (await filesOnDisk()).length;
    expect((await s.upload(t.id, s.cookie, { source: null })).statusCode).toBe(400);
    expect((await s.upload(t.id, s.cookie, { source: "profile" })).statusCode).toBe(400);
    expect((await s.upload(t.id, s.cookie, { file: false })).statusCode).toBe(400);
    expect(await s.rows(t.id)).toEqual([]);
    expect(await filesOnDisk()).toHaveLength(before);
  });

  it("hides a project the member cannot see: POST, list and read answer 404, also after a move", async () => {
    const s = await setup();
    const limited = await s.member("editor", [s.p1.id]);
    const hidden = await s.task(s.cookie, s.p2.id);
    const kept = await s.up(hidden.id, s.cookie);
    expect((await s.upload(hidden.id, limited.cookie)).statusCode).toBe(404);
    expect(
      (await call(limited.cookie, "GET", `/api/tasks/${hidden.id}/attachments`)).statusCode,
    ).toBe(404);
    expect((await s.get(kept.id, limited.cookie)).statusCode).toBe(404);

    const t = await s.task(s.cookie, s.p1.id);
    const a = await s.up(t.id, s.cookie);
    expect((await s.get(a.id, limited.cookie)).statusCode).toBe(200);
    await ok(call(s.cookie, "POST", `/api/tasks/${t.id}/move-project`, { projectId: s.p2.id }));
    expect((await s.get(a.id, limited.cookie)).statusCode).toBe(404);
    expect((await s.get(a.id, s.cookie)).statusCode).toBe(200);
  });

  it("answers 404 for an unknown attachment", async () => {
    const s = await setup();
    expect((await s.get("nope", s.cookie)).statusCode).toBe(404);
  });

  it("answers 413 above ATTACHMENT_MAX_BYTES and keeps nothing", async () => {
    const s = await setup();
    const t = await s.task();
    const before = (await filesOnDisk()).length;
    const big = Buffer.concat([PNG, randomBytes(MAX + 1 - PNG.length)]);
    expect(big.length).toBe(MAX + 1);
    const res = await s.upload(t.id, s.cookie, { content: big });
    expect(res.statusCode).toBe(413);
    expect(res.json()).toMatchObject({ error: { code: "PAYLOAD_TOO_LARGE" } });
    expect(await s.rows(t.id)).toEqual([]);
    expect(await filesOnDisk()).toHaveLength(before);
    // The limit itself is accepted.
    const exact = Buffer.concat([PNG, randomBytes(MAX - PNG.length)]);
    expect((await s.up(t.id, s.cookie, { content: exact })).size).toBe(MAX);
  });

  it.each([
    ["MZ signature named capture.png", "capture.png", Buffer.from("MZ\x90\x00 pe header")],
    ["PNG named outil.exe", "outil.exe", PNG],
  ])("refuses an executable (%s) with 400 and keeps nothing", async (_n, name, content) => {
    const s = await setup();
    const t = await s.task();
    const before = (await filesOnDisk()).length;
    const res = await s.upload(t.id, s.cookie, { name, content });
    expect(res.statusCode).toBe(400);
    expect(await s.rows(t.id)).toEqual([]);
    expect(await filesOnDisk()).toHaveLength(before);
  });

  it("sanitizes a hostile filename in the row", async () => {
    const s = await setup();
    const t = await s.task();
    const a = await s.up(t.id, s.cookie, {
      name: "../../etc/passwd.txt",
      content: Buffer.from("hi"),
    });
    expect(a.filename).toBe("passwd.txt");
    const long = await s.up(t.id, s.cookie, {
      name: `${"x".repeat(300)}.txt`,
      content: Buffer.from("hi"),
    });
    expect(long.filename).toHaveLength(255);
    expect((await s.rows(t.id)).map((r) => r.filename)).toEqual(["passwd.txt", long.filename]);
  });

  it("serves an image inline with the hardening headers, identical bytes, and 304 on a matching ETag", async () => {
    const s = await setup();
    const t = await s.task();
    const a = await s.up(t.id, s.cookie, { name: "capture été.png" });
    const res = await s.get(a.id);
    expect(res.statusCode).toBe(200);
    expect(res.rawPayload.equals(PNG)).toBe(true);
    expect(res.headers).toMatchObject({
      "content-type": "image/png",
      "content-disposition": `inline; filename="capture _t_.png"; filename*=UTF-8''capture%20%C3%A9t%C3%A9.png`,
      "x-content-type-options": "nosniff",
      "content-security-policy": "sandbox; default-src 'none'",
      "cache-control": "private, no-cache",
      "content-length": String(PNG.length),
    });
    const etag = res.headers.etag as string;
    expect(etag).toContain(a.id);
    const again = await s.get(a.id, s.cookie, { "if-none-match": etag });
    expect(again.statusCode).toBe(304);
    expect(again.rawPayload).toHaveLength(0);
    expect((await s.get(a.id, s.cookie, { "if-none-match": '"other"' })).statusCode).toBe(200);
  });

  it("serves an HTML page named capture.png as a download, never as an image", async () => {
    const s = await setup();
    const t = await s.task();
    const html = Buffer.from("<html><script>alert(1)</script></html>");
    const a = await s.up(t.id, s.cookie, { name: "capture.png", content: html });
    expect(a).toMatchObject({ kind: "file", mimeType: "application/octet-stream" });
    const res = await s.get(a.id);
    expect(res.headers["content-type"]).toBe("application/octet-stream");
    expect(res.headers["content-disposition"]).toMatch(/^attachment; /);
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
    expect(res.rawPayload.equals(html)).toBe(true);
  });

  it("serves a PDF inline", async () => {
    const s = await setup();
    const t = await s.task();
    const a = await s.up(t.id, s.cookie, {
      name: "devis.pdf",
      content: Buffer.from("%PDF-1.7 body"),
    });
    expect(a).toMatchObject({ kind: "pdf", mimeType: "application/pdf" });
    const res = await s.get(a.id);
    expect(res.headers["content-type"]).toBe("application/pdf");
    expect(res.headers["content-disposition"]).toMatch(/^inline; /);
  });

  it("answers 404, not 304, to a removed member who revalidates with a matching ETag", async () => {
    const s = await setup();
    const t = await s.task();
    const m = await s.member("editor");
    const a = await s.up(t.id, s.cookie);
    const etag = (await s.get(a.id, m.cookie)).headers.etag as string;
    expect((await s.get(a.id, m.cookie, { "if-none-match": etag })).statusCode).toBe(304);
    await ctx.db.delete(schema.workspaceMember).where(eq(schema.workspaceMember.id, m.memberId));
    expect((await s.get(a.id, m.cookie, { "if-none-match": etag })).statusCode).toBe(404);
  });

  it("requires a session", async () => {
    const s = await setup();
    const t = await s.task();
    const a = await s.up(t.id, s.cookie);
    expect(
      (await ctx.app.inject({ method: "GET", url: `/api/attachments/${a.id}` })).statusCode,
    ).toBe(401);
  });

  it("lists oldest first, with canDelete evaluated for the caller", async () => {
    const s = await setup();
    const t = await s.task();
    const c = await s.member("contributeur");
    const major = await s.member("majeur");
    const first = await s.up(t.id, s.cookie, { name: "a.png" });
    const second = await s.up(t.id, c.cookie, { name: "b.png", source: "comment" });
    const third = await s.up(t.id, s.cookie, { name: "c.png" });
    expect((await s.list(t.id)).map((x) => x.id)).toEqual([first.id, second.id, third.id]);
    expect((await s.list(t.id, c.cookie)).map((x) => x.canDelete)).toEqual([false, true, false]);
    expect((await s.list(t.id, major.cookie)).map((x) => x.canDelete)).toEqual([true, true, true]);
    expect((await s.list(t.id)).map((x) => x.canDelete)).toEqual([true, true, true]);
  });

  it("accepts an upload on a task of a closed sprint", async () => {
    const s = await setup();
    const sprint = await ok<{ id: string }>(
      call(s.cookie, "POST", `/api/projects/${s.p1.id}/sprints`, {}),
      201,
    );
    await ok(
      call(s.cookie, "POST", `/api/sprints/${sprint.id}/start`, {
        startDate: "2026-12-01",
        endDate: "2026-12-14",
      }),
    );
    const t = await ok<Task>(
      call(s.cookie, "POST", `/api/projects/${s.p1.id}/tasks`, { title: "T", sprintId: sprint.id }),
      201,
    );
    await ok(
      call(s.cookie, "POST", `/api/sprints/${sprint.id}/close`, {
        destination: { type: "backlog" },
      }),
    );
    expect((await s.upload(t.id, s.cookie)).statusCode).toBe(201);
  });

  const moveTo =
    (taskId: string, projectId: string) => (tx: Parameters<Parameters<typeof holdTx>[1]>[0]) =>
      tx.update(schema.task).set({ projectId }).where(eq(schema.task.id, taskId));

  it("answers 404 when the task moves out of the member's reach while the upload waits for the lock", async () => {
    const s = await setup();
    const limited = await s.member("editor", [s.p1.id]);
    const t = await s.task(s.cookie, s.p1.id);
    const before = (await filesOnDisk()).length;
    const hold = await holdTx(ctx.db, async (tx) => {
      await lockProjects(tx, [s.p1.id, s.p2.id]);
      await moveTo(t.id, s.p2.id)(tx);
    });
    const res = s.upload(t.id, limited.cookie);
    await waitsForLock(ctx.db, res);
    await hold.finish();
    expect((await res).statusCode).toBe(404);
    expect(await s.rows(t.id)).toEqual([]);
    expect(await filesOnDisk()).toHaveLength(before);
  });

  it("still accepts the upload when the task moves to a project the member also sees", async () => {
    const s = await setup();
    const both = await s.member("editor", [s.p1.id, s.p2.id]);
    const t = await s.task(s.cookie, s.p1.id);
    const hold = await holdTx(ctx.db, async (tx) => {
      await lockProjects(tx, [s.p1.id, s.p2.id]);
      await moveTo(t.id, s.p2.id)(tx);
    });
    const res = s.upload(t.id, both.cookie);
    await waitsForLock(ctx.db, res);
    await hold.finish();
    expect((await res).statusCode).toBe(201);
    expect(await s.rows(t.id)).toHaveLength(1);
  });

  it("answers 404 and removes the file when the member is removed from the workspace during the write", async () => {
    const s = await setup();
    const m = await s.member("editor");
    const t = await s.task();
    const before = (await filesOnDisk()).length;
    hooks.onPut = async () => {
      await ctx.db.delete(schema.workspaceMember).where(eq(schema.workspaceMember.id, m.memberId));
    };
    expect((await s.upload(t.id, m.cookie)).statusCode).toBe(404);
    expect(await s.rows(t.id)).toEqual([]);
    expect(await filesOnDisk()).toHaveLength(before);
  });

  it("answers 403 and removes the file when the member's role becomes reader during the write", async () => {
    const s = await setup();
    const m = await s.member("editor");
    const t = await s.task();
    const before = (await filesOnDisk()).length;
    const [reader] = await ctx.db
      .select()
      .from(schema.role)
      .where(and(eq(schema.role.workspaceId, s.ws), eq(schema.role.key, "reader")));
    hooks.onPut = async () => {
      await ctx.db
        .update(schema.workspaceMember)
        .set({ roleId: reader?.id })
        .where(eq(schema.workspaceMember.id, m.memberId));
    };
    expect((await s.upload(t.id, m.cookie, { source: "description" })).statusCode).toBe(403);
    expect(await s.rows(t.id)).toEqual([]);
    expect(await filesOnDisk()).toHaveLength(before);
  });

  it("lists attachments in a deterministic order when created_at ties", async () => {
    const s = await setup();
    const t = await s.task();
    const at = new Date("2026-12-01T10:00:00Z");
    const ids = ["b", "c", "a"].map((x) => `tie${x}${createId()}`);
    for (const id of ids) {
      await ctx.db.insert(schema.attachment).values({
        id,
        taskId: t.id,
        source: "description",
        uploaderId: (await s.member("editor")).user.id,
        filename: "x.txt",
        kind: "file",
        mimeType: "application/octet-stream",
        size: 1,
        storageKey: id,
        createdAt: at,
      });
    }
    expect((await s.list(t.id)).map((x) => x.id)).toEqual([...ids].sort());
  });

  it("answers 404 and removes the file when the task moves out of reach while the file is being written", async () => {
    const s = await setup();
    const limited = await s.member("editor", [s.p1.id]);
    const t = await s.task(s.cookie, s.p1.id);
    const before = (await filesOnDisk()).length;
    hooks.onPut = async () => {
      await ctx.db.update(schema.task).set({ projectId: s.p2.id }).where(eq(schema.task.id, t.id));
    };
    expect((await s.upload(t.id, limited.cookie)).statusCode).toBe(404);
    expect(await s.rows(t.id)).toEqual([]);
    expect(await filesOnDisk()).toHaveLength(before);
  });
});
