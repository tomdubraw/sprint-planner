import { createId } from "@paralleldrive/cuid2";
import { schema } from "@sp/db";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadMembership, type Membership } from "../http/access";
import { createTestContext } from "../testing/context";
import { addMember, createUser, signIn } from "../testing/factories";
import { listComments } from "./service";

type Ctx = Awaited<ReturnType<typeof createTestContext>>;
type Task = { id: string; key: string; projectId: string; sprintId: string | null };
type Comment = {
  id: string;
  taskId: string;
  authorId: string;
  authorIsSuperAdmin: boolean;
  body: string;
  createdAt: string;
  editedAt: string | null;
};

describe("task comments", () => {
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

  /** Setup request: the status is asserted so a broken fixture fails loudly. */
  async function ok<T>(res: Promise<{ statusCode: number; json: () => unknown }>, status = 200) {
    const r = await res;
    expect(r.statusCode).toBe(status);
    return r.json() as T;
  }

  async function setup() {
    n++;
    const ownerEmail = `cm-owner${n}@example.com`;
    await createUser(ctx, { email: ownerEmail });
    const ws = (
      await ok<{ id: string }>(
        call(root, "POST", "/api/workspaces", { name: `WS ${n}`, ownerEmail }),
        201,
      )
    ).id;
    const cookie = await signIn(ctx.app, ownerEmail);
    const mkProject = (key: string) =>
      ok<{ id: string }>(
        call(cookie, "POST", `/api/workspaces/${ws}/projects`, { name: key, key }),
        201,
      );
    const web = await mkProject("WEB");
    const other = await mkProject("OTH");
    const task = (as = cookie, projectId = web.id, title = "T", sprintId: string | null = null) =>
      ok<Task>(call(as, "POST", `/api/projects/${projectId}/tasks`, { title, sprintId }), 201);
    const member = async (roleKey: string, projectIds: string[] | null = null) => {
      n++;
      const email = `cm-m${n}@example.com`;
      const user = await createUser(ctx, { email });
      await addMember(ctx, { workspaceId: ws, userId: user.id, roleKey, projectIds });
      return { user, cookie: await signIn(ctx.app, email) };
    };
    const post = (taskId: string, body: unknown, as = cookie) =>
      call(as, "POST", `/api/tasks/${taskId}/comments`, { body });
    const mk = (taskId: string, body: string, as = cookie) =>
      ok<Comment>(post(taskId, body, as), 201);
    const patch = (taskId: string, id: string, body: unknown, as = cookie) =>
      call(as, "PATCH", `/api/tasks/${taskId}/comments/${id}`, { body });
    const del = (taskId: string, id: string, as = cookie) =>
      call(as, "DELETE", `/api/tasks/${taskId}/comments/${id}`);
    const list = (taskId: string, as = cookie) =>
      ok<Comment[]>(call(as, "GET", `/api/tasks/${taskId}/comments`));
    const activity = (taskId: string) =>
      ok<
        {
          type: string;
          data: Record<string, unknown>;
          actorId: string;
          actorIsSuperAdmin: boolean;
        }[]
      >(call(cookie, "GET", `/api/tasks/${taskId}/activity`));
    return { ws, cookie, web, other, task, member, post, mk, patch, del, list, activity };
  }

  it("lets an editor comment, then edit their own comment and set editedAt", async () => {
    const s = await setup();
    const t = await s.task();
    const ed = await s.member("editor");
    const c = await s.mk(t.id, "  hello **world**  ", ed.cookie);
    expect(c).toMatchObject({
      taskId: t.id,
      authorId: ed.user.id,
      body: "hello **world**",
      editedAt: null,
    });
    const res = await s.patch(t.id, c.id, "updated", ed.cookie);
    expect(res.statusCode).toBe(200);
    const edited = res.json() as Comment;
    expect(edited).toMatchObject({ id: c.id, body: "updated", createdAt: c.createdAt });
    expect(edited.editedAt).not.toBeNull();
    expect((await s.list(t.id))[0]).toMatchObject({ body: "updated" });
  });

  it("evaluates the own scope against the comment author, not the task author", async () => {
    const s = await setup();
    const ed = await s.member("editor");
    // The editor authors the task; the owner comments on it.
    const mine = await s.task(ed.cookie);
    const byOwner = await s.mk(mine.id, "owner's comment");
    expect((await s.patch(mine.id, byOwner.id, "hijack", ed.cookie)).statusCode).toBe(403);
    expect((await s.del(mine.id, byOwner.id, ed.cookie)).statusCode).toBe(403);
    expect((await s.list(mine.id))[0]).toMatchObject({ body: "owner's comment", editedAt: null });
    // Reverse: the owner authors the task; the editor edits and deletes their own comment on it.
    const theirs = await s.task();
    const byEditor = await s.mk(theirs.id, "editor's comment", ed.cookie);
    expect((await s.patch(theirs.id, byEditor.id, "fine", ed.cookie)).statusCode).toBe(200);
    expect((await s.del(theirs.id, byEditor.id, ed.cookie)).statusCode).toBe(204);
    expect(await s.list(theirs.id)).toEqual([]);
  });

  it("refuses an editor to touch another member's comment (403), lets an admin delete it", async () => {
    const s = await setup();
    const t = await s.task();
    const a = await s.member("editor");
    const b = await s.member("editor");
    const admin = await s.member("admin");
    const c = await s.mk(t.id, "from a", a.cookie);
    expect((await s.patch(t.id, c.id, "x", b.cookie)).statusCode).toBe(403);
    expect((await s.del(t.id, c.id, b.cookie)).statusCode).toBe(403);
    expect((await s.list(t.id))[0]).toMatchObject({ body: "from a", editedAt: null });
    expect((await s.del(t.id, c.id, admin.cookie)).statusCode).toBe(204);
    expect(await s.list(t.id)).toEqual([]);
  });

  it("lets a reader read but not write", async () => {
    const s = await setup();
    const t = await s.task();
    const c = await s.mk(t.id, "visible");
    const reader = await s.member("reader");
    expect(await s.list(t.id, reader.cookie)).toHaveLength(1);
    expect((await s.post(t.id, "no", reader.cookie)).statusCode).toBe(403);
    expect((await s.patch(t.id, c.id, "no", reader.cookie)).statusCode).toBe(403);
    expect((await s.del(t.id, c.id, reader.cookie)).statusCode).toBe(403);
    expect(await s.list(t.id)).toHaveLength(1);
  });

  it("rejects an empty, blank or over-long body (400) without storing anything", async () => {
    const s = await setup();
    const t = await s.task();
    const c = await s.mk(t.id, "keep");
    for (const body of ["", "   \n\t ", "a".repeat(20_001), `${"a".repeat(20_000)} x`, 42, null]) {
      expect((await s.post(t.id, body)).statusCode).toBe(400);
      expect((await s.patch(t.id, c.id, body)).statusCode).toBe(400);
    }
    expect(await s.list(t.id)).toHaveLength(1);
    expect((await s.list(t.id))[0]).toMatchObject({ body: "keep", editedAt: null });
    // Exactly 20 000 characters, after trimming, is accepted.
    const max = await s.mk(t.id, `  ${"a".repeat(20_000)}  `);
    expect(max.body).toHaveLength(20_000);
  });

  it("stores the Markdown as is, HTML included", async () => {
    const s = await setup();
    const t = await s.task();
    const body = "# Title\n\n- [ ] todo\n\n<img src=x onerror=alert(1)> [x](javascript:alert(1))";
    const c = await s.mk(t.id, body);
    expect(c.body).toBe(body);
    expect((await s.list(t.id))[0]?.body).toBe(body);
  });

  it("lists comments oldest first, ties on creation time broken by insertion order", async () => {
    const s = await setup();
    const t = await s.task();
    const first = await s.mk(t.id, "one");
    const second = await s.mk(t.id, "two");
    const third = await s.mk(t.id, "three");
    expect((await s.list(t.id)).map((c) => c.id)).toEqual([first.id, second.id, third.id]);
    // Same timestamp for all three, set one row at a time in reverse order so the heap order
    // (third, second, first) is the opposite of the insertion order: only `seq` breaks the tie.
    const at = new Date("2026-01-01T10:00:00Z");
    for (const c of [third, second, first]) {
      await ctx.db.update(schema.comment).set({ createdAt: at }).where(eq(schema.comment.id, c.id));
    }
    expect((await s.list(t.id)).map((c) => c.id)).toEqual([first.id, second.id, third.id]);
    // A comment that is older by date comes first whatever its insertion order.
    await ctx.db
      .update(schema.comment)
      .set({ createdAt: new Date("2025-01-01T10:00:00Z") })
      .where(eq(schema.comment.id, third.id));
    expect((await s.list(t.id)).map((c) => c.id)).toEqual([third.id, first.id, second.id]);
  });

  it("treats an edit with an identical body as a no-op: no editedAt", async () => {
    const s = await setup();
    const t = await s.task();
    const c = await s.mk(t.id, "same");
    const res = await s.patch(t.id, c.id, "  same  ");
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ id: c.id, body: "same", editedAt: null });
    expect((await s.list(t.id))[0]?.editedAt).toBeNull();
  });

  it("allows commenting a task of a closed sprint", async () => {
    const s = await setup();
    const sprint = await ok<{ id: string }>(
      call(s.cookie, "POST", `/api/projects/${s.web.id}/sprints`, {}),
      201,
    );
    await ok(
      call(s.cookie, "POST", `/api/sprints/${sprint.id}/start`, {
        startDate: "2026-12-01",
        endDate: "2026-12-14",
      }),
    );
    const t = await s.task(s.cookie, s.web.id, "T", sprint.id);
    const cols = await ok<{ id: string; isDone: boolean }[]>(
      call(s.cookie, "GET", `/api/projects/${s.web.id}/columns`),
    );
    await ok(
      call(s.cookie, "POST", `/api/tasks/${t.id}/move-board`, {
        columnId: cols.find((c) => c.isDone)?.id,
      }),
    );
    await ok(
      call(s.cookie, "POST", `/api/sprints/${sprint.id}/close`, {
        destination: { type: "backlog" },
      }),
    );
    // The finished task stays in the closed sprint.
    const detail = await ok<Task>(call(s.cookie, "GET", `/api/tasks/${t.id}`));
    expect(detail.sprintId).toBe(sprint.id);
    const c = await s.mk(t.id, "post-mortem");
    expect((await s.patch(t.id, c.id, "post-mortem v2")).statusCode).toBe(200);
    expect((await s.del(t.id, c.id)).statusCode).toBe(204);
  });

  it("answers 404 for a comment that belongs to another task, whatever the verb", async () => {
    const s = await setup();
    const a = await s.task();
    const b = await s.task();
    const c = await s.mk(a.id, "on a");
    expect((await s.patch(b.id, c.id, "x")).statusCode).toBe(404);
    expect((await s.del(b.id, c.id)).statusCode).toBe(404);
    expect((await s.patch(a.id, "unknown-id", "x")).statusCode).toBe(404);
    expect((await s.del(a.id, "unknown-id")).statusCode).toBe(404);
    // Even for someone who could not edit it: 404, not 403 (no id probing).
    const ed = await s.member("editor");
    expect((await s.patch(b.id, c.id, "x", ed.cookie)).statusCode).toBe(404);
    expect((await s.del(b.id, c.id, ed.cookie)).statusCode).toBe(404);
    expect(await s.list(b.id)).toEqual([]);
    expect(await s.list(a.id)).toMatchObject([{ id: c.id, body: "on a", editedAt: null }]);
  });

  it("deletes the comments with their task", async () => {
    const s = await setup();
    const t = await s.task();
    const keep = await s.task();
    await s.mk(t.id, "one");
    await s.mk(t.id, "two");
    await s.mk(keep.id, "stays");
    const res = await call(s.cookie, "DELETE", `/api/tasks/${t.id}`);
    expect(res.statusCode).toBe(204);
    expect(
      await ctx.db.select().from(schema.comment).where(eq(schema.comment.taskId, t.id)),
    ).toEqual([]);
    expect(await s.list(keep.id)).toHaveLength(1);
  });

  it("flags a super-admin author in comments and in the history, so a non-member still gets a label", async () => {
    const s = await setup();
    const t = await s.task();
    const ed = await s.member("editor");
    const byRoot = await s.mk(t.id, "from root", root);
    expect(byRoot.authorIsSuperAdmin).toBe(true);
    const edited = (await s.patch(t.id, byRoot.id, "edited", root)).json() as Comment;
    expect(edited.authorIsSuperAdmin).toBe(true);
    expect((await s.mk(t.id, "from editor", ed.cookie)).authorIsSuperAdmin).toBe(false);
    expect((await s.list(t.id)).map((c) => [c.body, c.authorIsSuperAdmin])).toEqual([
      ["edited", true],
      ["from editor", false],
    ]);
    const added = (await s.activity(t.id)).filter((e) => e.type === "comment_added");
    expect(added.map((e) => e.actorIsSuperAdmin)).toEqual([true, false]);
  });

  it("records comment_added without the text; edits and deletes record nothing", async () => {
    const s = await setup();
    const t = await s.task();
    const ed = await s.member("editor");
    const c = await s.mk(t.id, "secret text", ed.cookie);
    const added = (await s.activity(t.id)).filter((e) => e.type === "comment_added");
    expect(added).toHaveLength(1);
    expect(added[0]?.actorId).toBe(ed.user.id);
    expect(added[0]?.data).toEqual({});
    expect(JSON.stringify(await s.activity(t.id))).not.toContain("secret text");
    const before = await s.activity(t.id);
    expect((await s.patch(t.id, c.id, "other text", ed.cookie)).statusCode).toBe(200);
    expect((await s.del(t.id, c.id, ed.cookie)).statusCode).toBe(204);
    expect(await s.activity(t.id)).toEqual(before);
    // A rejected comment leaves no entry either.
    expect((await s.post(t.id, "  ", ed.cookie)).statusCode).toBe(400);
    expect(await s.activity(t.id)).toEqual(before);
  });

  it("hides every verb from a member without access to the task's project (404)", async () => {
    const s = await setup();
    const hidden = await s.task(s.cookie, s.other.id);
    const c = await s.mk(hidden.id, "private");
    const limited = await s.member("editor", [s.web.id]);
    expect((await call(limited.cookie, "GET", `/api/tasks/${hidden.id}/comments`)).statusCode).toBe(
      404,
    );
    expect((await s.post(hidden.id, "x", limited.cookie)).statusCode).toBe(404);
    expect((await s.patch(hidden.id, c.id, "x", limited.cookie)).statusCode).toBe(404);
    expect((await s.del(hidden.id, c.id, limited.cookie)).statusCode).toBe(404);
    expect(await s.list(hidden.id)).toMatchObject([{ body: "private", editedAt: null }]);
  });

  it("lets a holder of comment.update: all edit another member's comment", async () => {
    const s = await setup();
    const t = await s.task();
    await ctx.db.insert(schema.role).values({
      id: createId(),
      workspaceId: s.ws,
      key: "moderator",
      name: "moderator",
      grants: { "comment.update": "all" },
      builtIn: false,
    });
    const mod = await s.member("moderator");
    const c = await s.mk(t.id, "by owner");
    const res = await s.patch(t.id, c.id, "moderated", mod.cookie);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({
      id: c.id,
      authorId: expect.not.stringMatching(mod.user.id),
    });
    expect((await s.list(t.id))[0]?.body).toBe("moderated");
    // comment.delete was not granted.
    expect((await s.del(t.id, c.id, mod.cookie)).statusCode).toBe(403);
  });

  it("a task that moves to a hidden project before the read: 404, not its comments", async () => {
    const s = await setup();
    const t = await s.task();
    const reader = await s.member("reader", [s.web.id]);
    // What the route has checked just before.
    const m = (await loadMembership(ctx.db, reader.user.id, s.ws)) as Membership;
    expect(await listComments(ctx.db, m, t.id)).toEqual([]);
    await ok(call(s.cookie, "POST", `/api/tasks/${t.id}/move-project`, { projectId: s.other.id }));
    await s.mk(t.id, "said in the other project");
    await expect(listComments(ctx.db, m, t.id)).rejects.toMatchObject({ status: 404 });
  });

  it("honours a custom role's scopes: create-only cannot edit even its own comment", async () => {
    const s = await setup();
    const t = await s.task();
    await ctx.db.insert(schema.role).values({
      id: createId(),
      workspaceId: s.ws,
      key: "commenter",
      name: "commenter",
      grants: { "comment.create": "all" },
      builtIn: false,
    });
    const m = await s.member("commenter");
    const c = await s.mk(t.id, "mine", m.cookie);
    expect((await s.patch(t.id, c.id, "x", m.cookie)).statusCode).toBe(403);
    expect((await s.del(t.id, c.id, m.cookie)).statusCode).toBe(403);
  });
});
