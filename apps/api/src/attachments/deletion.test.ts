import { readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { schema } from "@sp/db";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { lockProjects } from "../tasks/locks";
import { createTestContext } from "../testing/context";
import { createUser, signIn } from "../testing/factories";
import { holdTx, waitsForLock } from "../testing/tx-hold";
import { purgeStorageGarbage } from "./garbage";
import { type Attachment, type Ctx, harness, hookedStorage, MAX, type Task } from "./test-helpers";

describe("attachments: deletion and storage garbage", () => {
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
    h = harness(ctx, root, dir, "del");
  });
  afterAll(async () => {
    await ctx.close();
    await rm(dir, { recursive: true, force: true });
  });
  // Corbeille et dossier sont partagés par les tests du fichier : chacun repart de zéro.
  beforeEach(async () => {
    await purgeStorageGarbage(ctx.db, ctx.storage, ctx.app.log);
    for (const entry of await readdir(dir)) await rm(join(dir, entry), { recursive: true });
    expect(await garbage()).toEqual([]);
  });

  const garbage = async () =>
    (await ctx.db.select().from(schema.storageGarbage)).map((r) => r.storageKey);
  const purge = () => purgeStorageGarbage(ctx.db, ctx.storage, ctx.app.log);
  const del = (cookie: string, id: string) => h.call(cookie, "DELETE", `/api/attachments/${id}`);
  const keyOf = async (id: string) =>
    (await ctx.db.select().from(schema.attachment).where(eq(schema.attachment.id, id)))[0]
      ?.storageKey;

  it("lets the uploader delete: 204, gone, file removed, trash empty, activity recorded", async () => {
    const s = await h.setup();
    const c = await s.member("contributeur");
    const t = await s.task(c.cookie);
    const a = await s.up(t.id, c.cookie, { name: "mine.png" });
    expect(await h.filesOnDisk()).toHaveLength(1);
    expect((await del(c.cookie, a.id)).statusCode).toBe(204);
    expect((await s.get(a.id)).statusCode).toBe(404);
    expect(await h.filesOnDisk()).toHaveLength(0);
    expect(await garbage()).toEqual([]);
    expect(await s.list(t.id)).toEqual([]);
    const removed = (await s.activity(t.id)).filter((e) => e.type === "attachment_removed");
    expect(removed).toHaveLength(1);
    expect(removed[0]).toMatchObject({ actorId: c.user.id, data: { filename: "mine.png" } });
  });

  it("answers 403 to a contributor deleting another member's file, 204 to an editor", async () => {
    const s = await h.setup();
    const c = await s.member("contributeur");
    const t = await s.task(s.cookie);
    const a = await s.up(t.id, s.cookie, { source: "comment" });
    const theirs = await s.up(t.id, c.cookie, { source: "comment" });
    expect((await del(c.cookie, a.id)).statusCode).toBe(403);
    expect((await s.get(a.id)).statusCode).toBe(200);
    expect(await s.rows(t.id)).toHaveLength(2);
    const editor = await s.member("editor");
    expect((await del(editor.cookie, theirs.id)).statusCode).toBe(204);
    expect((await s.get(theirs.id)).statusCode).toBe(404);
  });

  it("answers 404 to a member who cannot see the project and for an unknown id", async () => {
    const s = await h.setup();
    const limited = await s.member("editor", [s.p1.id]);
    const t = await s.task(s.cookie, s.p2.id);
    const a = await s.up(t.id, s.cookie);
    expect((await del(limited.cookie, a.id)).statusCode).toBe(404);
    expect((await del(s.cookie, "nope")).statusCode).toBe(404);
    expect(await s.rows(t.id)).toHaveLength(1);
  });

  it("removes the files of a deleted task and of its subtask", async () => {
    const s = await h.setup();
    const parent = await s.task();
    const sub = await h.ok<Task>(
      h.call(s.cookie, "POST", `/api/tasks/${parent.id}/subtasks`, { title: "sub" }),
      201,
    );
    await s.up(parent.id, s.cookie);
    await s.up(sub.id, s.cookie);
    expect(await h.filesOnDisk()).toHaveLength(2);
    expect((await h.call(s.cookie, "DELETE", `/api/tasks/${parent.id}`)).statusCode).toBe(204);
    expect(await h.filesOnDisk()).toHaveLength(0);
    expect(await garbage()).toEqual([]);
  });

  it("removes the files of a deleted project", async () => {
    const s = await h.setup();
    const t1 = await s.task(s.cookie, s.p1.id);
    const t2 = await s.task(s.cookie, s.p1.id);
    await s.up(t1.id, s.cookie);
    await s.up(t2.id, s.cookie);
    expect((await h.call(s.cookie, "DELETE", `/api/projects/${s.p1.id}`)).statusCode).toBe(204);
    expect(await h.filesOnDisk()).toHaveLength(0);
    expect(await garbage()).toEqual([]);
  });

  it("removes the files of a deleted workspace", async () => {
    const s = await h.setup();
    const t1 = await s.task(s.cookie, s.p1.id);
    const t2 = await s.task(s.cookie, s.p2.id);
    await s.up(t1.id, s.cookie);
    await s.up(t2.id, s.cookie);
    expect((await h.call(root, "DELETE", `/api/workspaces/${s.ws}`)).statusCode).toBe(204);
    expect(await h.filesOnDisk()).toHaveLength(0);
    expect(await garbage()).toEqual([]);
  });

  it("keeps the file readable and the trash empty when the deleting transaction rolls back", async () => {
    const s = await h.setup();
    const t = await s.task();
    const a = await s.up(t.id, s.cookie);
    const hold = await holdTx(ctx.db, (tx) =>
      tx.delete(schema.task).where(eq(schema.task.id, t.id)),
    );
    await expect(
      hold.finish(async () => {
        throw new Error("rollback");
      }),
    ).rejects.toThrow("rollback");
    expect((await s.get(a.id)).statusCode).toBe(200);
    expect(await garbage()).toEqual([]);
    expect(await h.filesOnDisk()).toHaveLength(1);
  });

  it("answers 204 when the purge fails, keeps the key, and purges it with the next deletion", async () => {
    const s = await h.setup();
    const t = await s.task();
    const a = await s.up(t.id, s.cookie, { name: "a.png" });
    const b = await s.up(t.id, s.cookie, { name: "b.png" });
    const keyA = await keyOf(a.id);
    hooks.failNextDelete = true;
    expect((await del(s.cookie, a.id)).statusCode).toBe(204);
    expect(await garbage()).toEqual([keyA]);
    expect(await h.filesOnDisk()).toHaveLength(2);
    expect((await del(s.cookie, b.id)).statusCode).toBe(204);
    expect(await garbage()).toEqual([]);
    expect(await h.filesOnDisk()).toHaveLength(0);
  });

  it("answers 404 and keeps no file when the task is deleted while the upload waits for the lock", async () => {
    const s = await h.setup();
    const t = await s.task();
    const hold = await holdTx(ctx.db, async (tx) => {
      await lockProjects(tx, [s.p1.id]);
      await tx.delete(schema.task).where(eq(schema.task.id, t.id));
    });
    const res = s.upload(t.id, s.cookie);
    await waitsForLock(ctx.db, res);
    await hold.finish();
    expect((await res).statusCode).toBe(404);
    expect(await s.rows(t.id)).toEqual([]);
    expect(await h.filesOnDisk()).toHaveLength(0);
  });

  it("answers 404 and keeps no file when the insert hits the foreign key of a task being deleted", async () => {
    const s = await h.setup();
    const t = await s.task();
    // La suppression ne prend pas le verrou du projet : l'envoi voit encore la tâche et n'attend qu'à l'insertion.
    const hold = await holdTx(ctx.db, (tx) =>
      tx.delete(schema.task).where(eq(schema.task.id, t.id)),
    );
    const res = s.upload(t.id, s.cookie);
    await waitsForLock(ctx.db, res);
    await hold.finish();
    const done = await res;
    expect(done.statusCode).toBe(404);
    expect(done.json()).toMatchObject({ error: { code: "NOT_FOUND" } });
    expect(await s.rows(t.id)).toEqual([]);
    expect(await h.filesOnDisk()).toHaveLength(0);
    expect(await garbage()).toEqual([]);
  });

  it("trashes the key when the cleanup of a failed upload cannot delete the file, and the next purge removes it", async () => {
    const s = await h.setup();
    const t = await s.task();
    const hold = await holdTx(ctx.db, (tx) =>
      tx.delete(schema.task).where(eq(schema.task.id, t.id)),
    );
    const res = s.upload(t.id, s.cookie);
    await waitsForLock(ctx.db, res);
    hooks.failNextDelete = true;
    await hold.finish();
    expect((await res).statusCode).toBe(404);
    expect(await s.rows(t.id)).toEqual([]);
    expect(await h.filesOnDisk()).toHaveLength(1);
    expect(await garbage()).toHaveLength(1);
    await purge();
    expect(await h.filesOnDisk()).toHaveLength(0);
    expect(await garbage()).toEqual([]);
  });

  it("answers 404 and keeps no file when the task is deleted while the file is being written", async () => {
    const s = await h.setup();
    const t = await s.task();
    hooks.onPut = async () => {
      await ctx.db.delete(schema.task).where(eq(schema.task.id, t.id));
    };
    expect((await s.upload(t.id, s.cookie)).statusCode).toBe(404);
    expect(await s.rows(t.id)).toEqual([]);
    expect(await h.filesOnDisk()).toHaveLength(0);
  });

  it("leaves no key behind when a project is deleted after the upload committed", async () => {
    const s = await h.setup();
    const t = await s.task();
    const a: Attachment = await s.up(t.id, s.cookie);
    const key = await keyOf(a.id);
    expect(await h.filesOnDisk()).toHaveLength(1);
    const hold = await holdTx(ctx.db, (tx) => lockProjects(tx, [s.p1.id]));
    await hold.finish((tx) => tx.delete(schema.project).where(eq(schema.project.id, s.p1.id)));
    expect(await garbage()).toEqual([key]);
    await purge();
    expect(await h.filesOnDisk()).toHaveLength(0);
    expect(await garbage()).toEqual([]);
  });
});
