import { schema } from "@sp/db";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AppError } from "../errors";
import { loadMembership, type Membership } from "../http/access";
import { createTestContext } from "../testing/context";
import { addMember, createUser, signIn } from "../testing/factories";
import { holdTx, stillPending } from "../testing/tx-hold";
import { createComment } from "./service";

type Ctx = Awaited<ReturnType<typeof createTestContext>>;
type Comment = {
  id: string;
  taskId: string;
  authorId: string;
  body: string;
  editedAt: string | null;
};

describe("comments (mutation hardening)", () => {
  let ctx: Ctx;
  let root: string;
  let n = 0;

  beforeAll(async () => {
    ctx = await createTestContext();
    await createUser(ctx, { email: "root@example.com", superAdmin: true });
    root = await signIn(ctx.app, "root@example.com");
  });
  afterAll(() => ctx.close());

  const call = (
    cookie: string,
    method: "GET" | "POST" | "PATCH" | "DELETE",
    url: string,
    payload?: object,
  ) => ctx.app.inject({ method, url, headers: { cookie }, payload });

  const errorOf = (res: { json: () => unknown }) =>
    (res.json() as { error: { code: string; message: string } }).error;

  async function setup() {
    n++;
    const ownerEmail = `cmm-owner${n}@example.com`;
    const owner = await createUser(ctx, { email: ownerEmail });
    const ws = (await call(root, "POST", "/api/workspaces", { name: `WS ${n}`, ownerEmail })).json()
      .id as string;
    const cookie = await signIn(ctx.app, ownerEmail);
    const project = (
      await call(cookie, "POST", `/api/workspaces/${ws}/projects`, { name: "WEB", key: "WEB" })
    ).json() as { id: string };
    const task = async () =>
      (await call(cookie, "POST", `/api/projects/${project.id}/tasks`, { title: "T" })).json() as {
        id: string;
      };
    const mk = async (taskId: string, body: string) =>
      (await call(cookie, "POST", `/api/tasks/${taskId}/comments`, { body })).json() as Comment;
    const url = (taskId: string, id: string) => `/api/tasks/${taskId}/comments/${id}`;
    const membership = async () => (await loadMembership(ctx.db, owner.id, ws)) as Membership;
    const member = async (roleKey: string) => {
      n++;
      const email = `cmm-m${n}@example.com`;
      const user = await createUser(ctx, { email });
      await addMember(ctx, { workspaceId: ws, userId: user.id, roleKey });
      return { user, cookie: await signIn(ctx.app, email) };
    };
    return { ws, owner, cookie, project, task, mk, url, membership, member };
  }

  it("answers 404 'Comment not found' for an unknown comment or one of another task, on patch and delete", async () => {
    const s = await setup();
    const a = await s.task();
    const b = await s.task();
    const onB = await s.mk(b.id, "on b");
    for (const [method, payload] of [
      ["PATCH", { body: "x" }],
      ["DELETE", undefined],
    ] as const) {
      const unknown = await call(s.cookie, method, s.url(a.id, "nope"), payload);
      expect(unknown.statusCode).toBe(404);
      expect(errorOf(unknown)).toStrictEqual({ code: "NOT_FOUND", message: "Comment not found" });
      const cross = await call(s.cookie, method, s.url(a.id, onB.id), payload);
      expect(cross.statusCode).toBe(404);
      expect(errorOf(cross)).toStrictEqual({ code: "NOT_FOUND", message: "Comment not found" });
    }
    const rows = await ctx.db.select().from(schema.comment).where(eq(schema.comment.id, onB.id));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ body: "on b", editedAt: null });
  });

  it("createComment answers 404 'Task not found' for an unknown task and stores nothing", async () => {
    const s = await setup();
    const err = await createComment(ctx.db, await s.membership(), "no-such-task", "hello").then(
      () => null,
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(AppError);
    expect(err).toMatchObject({ code: "NOT_FOUND", status: 404, message: "Task not found" });
    expect(
      await ctx.db.select().from(schema.comment).where(eq(schema.comment.body, "hello")),
    ).toEqual([]);
  });

  it("an edit takes the row lock: it waits for a holder of a conflicting lock, then applies", async () => {
    const s = await setup();
    const t = await s.task();
    const c = await s.mk(t.id, "before");
    // `for key share` blocks `select … for update` but not a plain UPDATE of a non-key column:
    // without the lock in the edit's read, the edit would not wait.
    const hold = await holdTx(ctx.db, (tx) =>
      tx.select().from(schema.comment).where(eq(schema.comment.id, c.id)).for("key share"),
    );
    const edit = call(s.cookie, "PATCH", s.url(t.id, c.id), { body: "after" });
    expect(await stillPending(edit)).toBe(true);
    await hold.finish();
    const res = await edit;
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ id: c.id, body: "after" });
    expect(res.json().editedAt).not.toBeNull();
  });

  it("an edit racing a delete answers 404 and recreates nothing", async () => {
    const s = await setup();
    const t = await s.task();
    const c = await s.mk(t.id, "before");
    const keep = await s.mk(t.id, "witness");
    const hold = await holdTx(ctx.db, (tx) =>
      tx.select().from(schema.comment).where(eq(schema.comment.id, c.id)).for("update"),
    );
    const edit = call(s.cookie, "PATCH", s.url(t.id, c.id), { body: "after" });
    expect(await stillPending(edit)).toBe(true);
    await hold.finish((tx) => tx.delete(schema.comment).where(eq(schema.comment.id, c.id)));
    const res = await edit;
    expect(res.statusCode).toBe(404);
    expect(errorOf(res).message).toBe("Comment not found");
    const rows = await ctx.db.select().from(schema.comment).where(eq(schema.comment.taskId, t.id));
    expect(rows.map((r) => r.id)).toEqual([keep.id]);
  });

  it("author vs others: an editor edits and deletes own comment only; others get 403 and the comment is untouched", async () => {
    const s = await setup();
    const t = await s.task();
    const ed = await s.member("editor");
    const mine = (
      await call(ed.cookie, "POST", `/api/tasks/${t.id}/comments`, { body: "mine" })
    ).json() as Comment;
    const byOwner = await s.mk(t.id, "owner's");
    const denied = await call(ed.cookie, "PATCH", s.url(t.id, byOwner.id), { body: "hijack" });
    expect(denied.statusCode).toBe(403);
    expect(errorOf(denied).code).toBe("FORBIDDEN");
    expect((await call(ed.cookie, "DELETE", s.url(t.id, byOwner.id))).statusCode).toBe(403);
    expect(
      (await call(ed.cookie, "PATCH", s.url(t.id, mine.id), { body: "mine2" })).statusCode,
    ).toBe(200);
    expect((await call(ed.cookie, "DELETE", s.url(t.id, mine.id))).statusCode).toBe(204);
    const rows = await ctx.db.select().from(schema.comment).where(eq(schema.comment.taskId, t.id));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: byOwner.id, body: "owner's", editedAt: null });
  });
});
