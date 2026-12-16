import { schema } from "@sp/db";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestContext } from "../testing/context";
import { createUser, signIn } from "../testing/factories";

type Ctx = Awaited<ReturnType<typeof createTestContext>>;
type Col = { id: string; name: string; isDone: boolean; position: number };
type Sprint = { id: string; number: number; name: string; status: string };
type Task = { id: string; sprintId: string | null; columnId: string };
type SprintView = Sprint & { tasks: Task[]; counts: { total: number; done: number } };
type BacklogView = {
  sprints: SprintView[];
  backlog: { tasks: Task[] };
  closedSprints: { id: string; number: number; name: string; closedAt: string | null }[];
};
type BoardView = { sprint: Sprint | null; columns: (Col & { tasks: Task[] })[] };

describe("backlog and board views", () => {
  let ctx: Ctx;
  let root: string;
  let n = 0;

  beforeAll(async () => {
    ctx = await createTestContext();
    await createUser(ctx, { email: "root@example.com", superAdmin: true });
    root = await signIn(ctx.app, "root@example.com");
  });
  afterAll(() => ctx.close());

  const call = (cookie: string, method: "GET" | "POST", url: string, payload?: object) =>
    ctx.app.inject({ method, url, headers: { cookie }, payload });

  async function setup() {
    n++;
    const email = `views${n}@example.com`;
    await createUser(ctx, { email });
    const ws = (
      await call(root, "POST", "/api/workspaces", { name: `WS ${n}`, ownerEmail: email })
    ).json().id as string;
    const cookie = await signIn(ctx.app, email);
    const project = (
      await call(cookie, "POST", `/api/workspaces/${ws}/projects`, { name: "Web", key: "WEB" })
    ).json() as { id: string };
    const cols = (await call(cookie, "GET", `/api/projects/${project.id}/columns`)).json() as Col[];
    const mkSprint = async () =>
      (await call(cookie, "POST", `/api/projects/${project.id}/sprints`, {})).json() as Sprint;
    const mkTask = async (title: string, sprintId: string | null) =>
      (
        await call(cookie, "POST", `/api/projects/${project.id}/tasks`, { title, sprintId })
      ).json() as Task;
    const start = (id: string) =>
      call(cookie, "POST", `/api/sprints/${id}/start`, {
        startDate: "2026-12-01",
        endDate: "2026-12-14",
      });
    const backlog = async () =>
      (await call(cookie, "GET", `/api/projects/${project.id}/backlog`)).json() as BacklogView;
    const board = async () =>
      (await call(cookie, "GET", `/api/projects/${project.id}/board`)).json() as BoardView;
    return { cookie, project, cols, mkSprint, mkTask, start, backlog, board };
  }

  it("lists the active sprint first, then planned by number, with counts", async () => {
    const s = await setup();
    const s1 = await s.mkSprint();
    const s2 = await s.mkSprint();
    const s3 = await s.mkSprint();
    const a = await s.mkTask("a", s1.id);
    await s.mkTask("b", s1.id);
    await s.mkTask("c", s1.id);
    await s.mkTask("x", s3.id);
    await s.mkTask("free", null);
    const doneCol = s.cols.find((c) => c.isDone) as Col;
    await ctx.db.update(schema.task).set({ columnId: doneCol.id }).where(eq(schema.task.id, a.id));

    const planned = await s.backlog();
    expect(planned.sprints.map((x) => x.id)).toEqual([s1.id, s2.id, s3.id]);

    expect((await s.start(s3.id)).statusCode).toBe(200);
    const v = await s.backlog();
    expect(v.sprints.map((x) => x.id)).toEqual([s3.id, s1.id, s2.id]);
    expect(v.sprints.find((x) => x.id === s1.id)?.counts).toEqual({ total: 3, done: 1 });
    expect(v.sprints.find((x) => x.id === s2.id)?.counts).toEqual({ total: 0, done: 0 });
    expect(v.backlog.tasks).toHaveLength(1);
  });

  it("puts a closed sprint only in closedSprints, newest first", async () => {
    const s = await setup();
    const s1 = await s.mkSprint();
    const s2 = await s.mkSprint();
    for (const sp of [s1, s2]) {
      expect((await s.start(sp.id)).statusCode).toBe(200);
      const res = await call(s.cookie, "POST", `/api/sprints/${sp.id}/close`, {
        destination: { type: "backlog" },
      });
      expect(res.statusCode).toBe(200);
    }
    const v = await s.backlog();
    expect(v.sprints).toEqual([]);
    expect(v.closedSprints.map((x) => x.number)).toEqual([2, 1]);
    expect(v.closedSprints[0]?.closedAt).not.toBeNull();
  });

  it("orders backlog tasks by plan rank", async () => {
    const s = await setup();
    const t1 = await s.mkTask("1", null);
    const t2 = await s.mkTask("2", null);
    const v = await s.backlog();
    expect(v.backlog.tasks.map((t) => t.id)).toEqual([t1.id, t2.id]);
  });

  it("returns an empty board without an active sprint", async () => {
    const s = await setup();
    const sp = await s.mkSprint();
    await s.mkTask("a", sp.id);
    await s.mkTask("b", null);
    const b = await s.board();
    expect(b.sprint).toBeNull();
    expect(b.columns.map((c) => c.id)).toEqual(s.cols.map((c) => c.id));
    expect(b.columns.every((c) => c.tasks.length === 0)).toBe(true);
  });

  it("returns only the active sprint tasks on the board, by board rank", async () => {
    const s = await setup();
    const s1 = await s.mkSprint();
    const s2 = await s.mkSprint();
    const a = await s.mkTask("a", s1.id);
    const b = await s.mkTask("b", s1.id);
    await s.mkTask("other", s2.id);
    await s.mkTask("free", null);
    await s.start(s1.id);
    const view = await s.board();
    expect(view.sprint?.id).toBe(s1.id);
    const first = view.columns[0] as Col & { tasks: Task[] };
    expect(first.tasks.map((t) => t.id)).toEqual([a.id, b.id]);
    expect(view.columns.slice(1).every((c) => c.tasks.length === 0)).toBe(true);
  });

  it("hides the project from non-members (404)", async () => {
    const s = await setup();
    n++;
    await createUser(ctx, { email: `stranger${n}@example.com` });
    const stranger = await signIn(ctx.app, `stranger${n}@example.com`);
    expect((await call(stranger, "GET", `/api/projects/${s.project.id}/backlog`)).statusCode).toBe(
      404,
    );
    expect((await call(stranger, "GET", `/api/projects/${s.project.id}/board`)).statusCode).toBe(
      404,
    );
  });
  it("sorts by stored ranks, not creation order", async () => {
    const s = await setup();
    const sp = await s.mkSprint();
    const t1 = await s.mkTask("1", null);
    const t2 = await s.mkTask("2", null);
    const t3 = await s.mkTask("3", null);
    const e1 = await s.mkTask("e1", sp.id);
    const e2 = await s.mkTask("e2", sp.id);
    const e3 = await s.mkTask("e3", sp.id);
    const rank = (id: string, planRank: string, boardRank: string) =>
      ctx.db.update(schema.task).set({ planRank, boardRank }).where(eq(schema.task.id, id));
    // "Zz" < "a0" only under byte (C) collation
    await rank(t1.id, "a2", "a0");
    await rank(t2.id, "Zz", "a0");
    await rank(t3.id, "a1", "a0");
    await rank(e1.id, "a0", "a2");
    await rank(e2.id, "a1", "Zz");
    await rank(e3.id, "a2", "a1");
    await s.start(sp.id);
    const v = await s.backlog();
    expect(v.backlog.tasks.map((t) => t.id)).toEqual([t2.id, t3.id, t1.id]);
    expect(v.sprints[0]?.tasks.map((t) => t.id)).toEqual([e1.id, e2.id, e3.id]);
    const first = (await s.board()).columns[0] as Col & { tasks: Task[] };
    expect(first.tasks.map((t) => t.id)).toEqual([e2.id, e3.id, e1.id]);
  });
});
