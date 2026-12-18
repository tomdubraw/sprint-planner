import { schema } from "@sp/db";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, onTestFinished } from "vitest";
import { z } from "zod";
import { createTestContext } from "../testing/context";
import { addMember, createUser, signIn } from "../testing/factories";
import { holdTx, stillPending } from "../testing/tx-hold";

type Ctx = Awaited<ReturnType<typeof createTestContext>>;
type Task = { id: string; key: string; projectId: string };
type ViewTask = Task & { subtasks: { total: number; done: number }; labelIds: string[] };
type Entry = { type: string; data: Record<string, unknown> };

const ErrorBody = z.object({ error: z.object({ message: z.string() }) });

describe("task content (mutation hardening)", () => {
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

  const msg = (res: { json(): unknown }) => ErrorBody.parse(res.json()).error.message;

  /**
   * Resolves once a session of this test database waits for a lock. Fails as soon as `waiter`
   * settles first (it did not wait) or the test ends (timeout), instead of polling forever.
   */
  async function waitsForLock(waiter: Promise<unknown>) {
    let settled = false;
    let ended = false;
    waiter.then(
      () => {
        settled = true;
      },
      () => {
        settled = true;
      },
    );
    onTestFinished(() => {
      ended = true;
    });
    for (;;) {
      const { rows } = await ctx.db.execute<{ n: number }>(
        sql`select count(*)::int as n from pg_locks l join pg_stat_activity a on a.pid = l.pid
            where not l.granted and a.datname = current_database()`,
      );
      if ((rows[0]?.n ?? 0) > 0) return;
      if (settled) throw new Error("finished without waiting for the lock");
      if (ended) throw new Error("test ended while waiting for the lock");
      await new Promise((r) => setImmediate(r));
    }
  }

  async function setup() {
    n++;
    const email = `cm-owner${n}@example.com`;
    await createUser(ctx, { email });
    const ws = (
      await call(root, "POST", "/api/workspaces", { name: `WS ${n}`, ownerEmail: email })
    ).json().id as string;
    const cookie = await signIn(ctx.app, email);
    const mkProject = async (key: string) =>
      (await call(cookie, "POST", `/api/workspaces/${ws}/projects`, { name: key, key })).json() as {
        id: string;
      };
    const web = await mkProject("WEB");
    const int = await mkProject("INT");
    const mkTask = async (title: string, pid = web.id) =>
      (await call(cookie, "POST", `/api/projects/${pid}/tasks`, { title })).json() as Task;
    const sub = (parentId: string, body: object) =>
      call(cookie, "POST", `/api/tasks/${parentId}/subtasks`, body);
    const member = async (roleKey: string, projectIds: string[]) => {
      n++;
      const e = `cm-m${n}@example.com`;
      const u = await createUser(ctx, { email: e });
      await addMember(ctx, { workspaceId: ws, userId: u.id, roleKey, projectIds });
      return u;
    };
    const activity = async (taskId: string) =>
      (await call(cookie, "GET", `/api/tasks/${taskId}/activity`)).json() as Entry[];
    return { cookie, web, int, mkTask, sub, member, activity };
  }

  /** Holds the project row lock in a separate open transaction. */
  const holdProject = (projectId: string) =>
    holdTx(ctx.db, (tx) =>
      tx
        .select({ id: schema.project.id })
        .from(schema.project)
        .where(eq(schema.project.id, projectId))
        .for("update"),
    );

  describe("subtasks", () => {
    it("refuses a subtask of a subtask with its message", async () => {
      const s = await setup();
      const parent = await s.mkTask("p");
      const child = (await s.sub(parent.id, { title: "c" })).json() as Task;
      const res = await s.sub(child.id, { title: "x" });
      expect(res.statusCode).toBe(400);
      expect(msg(res)).toBe("A subtask cannot have subtasks");
    });

    it("refuses an assignee without access to the project with its message", async () => {
      const s = await setup();
      const parent = await s.mkTask("p");
      const outsider = await s.member("editor", [s.int.id]);
      const res = await s.sub(parent.id, { title: "x", assigneeId: outsider.id });
      expect(res.statusCode).toBe(400);
      expect(msg(res)).toBe("Assignee has no access to this project");
    });

    it("waits for the project lock and answers 404 when the parent moved to another project meanwhile", async () => {
      const s = await setup();
      const parent = await s.mkTask("p");
      const hold = await holdProject(s.web.id);
      const mover = call(s.cookie, "POST", `/api/tasks/${parent.id}/move-project`, {
        projectId: s.int.id,
      });
      // The mover queues on the lock first, so it moves the parent before the subtask is created.
      await waitsForLock(mover);
      const created = s.sub(parent.id, { title: "late" });
      expect(await stillPending(Promise.all([mover, created]))).toBe(true);
      await hold.finish();
      expect((await mover).statusCode).toBe(200);
      const res = await created;
      expect(res.statusCode).toBe(404);
      expect(msg(res)).toBe("Task not found");
      const children = await ctx.db
        .select()
        .from(schema.task)
        .where(eq(schema.task.parentId, parent.id));
      expect(children).toEqual([]);
    });
  });

  describe("update", () => {
    it("answers 404 when the task is deleted while the update waits for its row", async () => {
      const s = await setup();
      const t = await s.mkTask("t");
      const hold = await holdTx(ctx.db, (tx) =>
        tx.select().from(schema.task).where(eq(schema.task.id, t.id)).for("update"),
      );
      const res = call(s.cookie, "PATCH", `/api/tasks/${t.id}`, { title: "new" });
      expect(await stillPending(res)).toBe(true);
      await hold.finish((tx) => tx.delete(schema.task).where(eq(schema.task.id, t.id)));
      const done = await res;
      expect(done.statusCode).toBe(404);
      expect(msg(done)).toBe("Task not found");
    });

    it("records start date changes with their values", async () => {
      const s = await setup();
      const t = await s.mkTask("t");
      await call(s.cookie, "PATCH", `/api/tasks/${t.id}`, { startDate: "2026-02-01" });
      await call(s.cookie, "PATCH", `/api/tasks/${t.id}`, { startDate: null });
      expect((await s.activity(t.id)).slice(1).map((e) => [e.type, e.data])).toEqual([
        ["field_changed", { field: "startDate", from: null, to: "2026-02-01" }],
        ["field_changed", { field: "startDate", from: "2026-02-01", to: null }],
      ]);
    });
  });

  describe("views", () => {
    it("shows a task without subtasks or labels with zero counts and no label", async () => {
      const s = await setup();
      const t = await s.mkTask("plain");
      const backlog = (await call(s.cookie, "GET", `/api/projects/${s.web.id}/backlog`)).json() as {
        backlog: { tasks: ViewTask[] };
      };
      const row = backlog.backlog.tasks.find((x) => x.id === t.id) as ViewTask;
      expect(row.subtasks).toStrictEqual({ total: 0, done: 0 });
      expect(row.labelIds).toStrictEqual([]);
    });
  });
});
