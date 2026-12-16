import { schema } from "@sp/db";
import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestContext } from "../testing/context";
import { addMember, createUser, signIn } from "../testing/factories";

type Ctx = Awaited<ReturnType<typeof createTestContext>>;
type Col = { id: string; name: string; isDone: boolean };
type Sprint = { id: string };
type Task = { id: string; sprintId: string | null; columnId: string; planRank: string };
type BacklogView = {
  sprints: { id: string; tasks: Task[]; counts: { total: number; done: number } }[];
  backlog: { tasks: Task[] };
};
type BoardView = { columns: (Col & { tasks: Task[] })[] };

describe("task moves", () => {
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
    const email = `mv${n}@example.com`;
    await createUser(ctx, { email });
    const ws = (
      await call(root, "POST", "/api/workspaces", { name: `WS ${n}`, ownerEmail: email })
    ).json().id as string;
    const cookie = await signIn(ctx.app, email);
    const mkProject = async (key: string) =>
      (await call(cookie, "POST", `/api/workspaces/${ws}/projects`, { name: key, key })).json() as {
        id: string;
      };
    const project = await mkProject("WEB");
    const cols = (await call(cookie, "GET", `/api/projects/${project.id}/columns`)).json() as Col[];
    const mkSprint = async (pid = project.id) =>
      (await call(cookie, "POST", `/api/projects/${pid}/sprints`, {})).json() as Sprint;
    const mkTask = async (title: string, sprintId: string | null, pid = project.id) =>
      (
        await call(cookie, "POST", `/api/projects/${pid}/tasks`, { title, sprintId })
      ).json() as Task;
    const movePlan = (id: string, body: object, as = cookie) =>
      call(as, "POST", `/api/tasks/${id}/move-plan`, body);
    const moveBoard = (id: string, body: object, as = cookie) =>
      call(as, "POST", `/api/tasks/${id}/move-board`, body);
    const bulk = (body: object, as = cookie, pid = project.id) =>
      call(as, "POST", `/api/projects/${pid}/tasks/bulk-move-plan`, body);
    const backlog = async () =>
      (await call(cookie, "GET", `/api/projects/${project.id}/backlog`)).json() as BacklogView;
    const sprintOrder = async (id: string | null) => {
      const v = await backlog();
      const tasks = id ? (v.sprints.find((x) => x.id === id)?.tasks ?? []) : v.backlog.tasks;
      return tasks.map((t) => t.id);
    };
    const member = async (roleKey: string) => {
      n++;
      const e = `mvm${n}@example.com`;
      const u = await createUser(ctx, { email: e });
      await addMember(ctx, { workspaceId: ws, userId: u.id, roleKey });
      return signIn(ctx.app, e);
    };
    return {
      cookie,
      project,
      cols,
      mkProject,
      mkSprint,
      mkTask,
      movePlan,
      moveBoard,
      bulk,
      backlog,
      sprintOrder,
      member,
    };
  }

  it("moves a backlog task between two neighbours of a sprint", async () => {
    const s = await setup();
    const s2 = await s.mkSprint();
    const t1 = await s.mkTask("t1", s2.id);
    const t2 = await s.mkTask("t2", s2.id);
    const x = await s.mkTask("x", null);
    const res = await s.movePlan(x.id, {
      sprintId: s2.id,
      afterTaskId: t1.id,
      beforeTaskId: t2.id,
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().sprintId).toBe(s2.id);
    expect(await s.sprintOrder(s2.id)).toEqual([t1.id, x.id, t2.id]);
    expect(await s.sprintOrder(null)).toEqual([]);
  });

  it("supports only afterTaskId, only beforeTaskId and no neighbour", async () => {
    const s = await setup();
    const sp = await s.mkSprint();
    const a = await s.mkTask("a", sp.id);
    const b = await s.mkTask("b", sp.id);
    const c = await s.mkTask("c", sp.id);
    expect((await s.movePlan(c.id, { sprintId: sp.id, afterTaskId: a.id })).statusCode).toBe(200);
    expect(await s.sprintOrder(sp.id)).toEqual([a.id, c.id, b.id]);
    expect((await s.movePlan(c.id, { sprintId: sp.id, beforeTaskId: a.id })).statusCode).toBe(200);
    expect(await s.sprintOrder(sp.id)).toEqual([c.id, a.id, b.id]);
    expect((await s.movePlan(c.id, { sprintId: sp.id })).statusCode).toBe(200);
    expect(await s.sprintOrder(sp.id)).toEqual([a.id, b.id, c.id]);
  });

  it("moves a sprint task back to the backlog", async () => {
    const s = await setup();
    const sp = await s.mkSprint();
    const a = await s.mkTask("a", sp.id);
    const res = await s.movePlan(a.id, { sprintId: null });
    expect(res.statusCode).toBe(200);
    expect(await s.sprintOrder(null)).toEqual([a.id]);
  });

  it("leaves a task untouched when the position does not change", async () => {
    const s = await setup();
    const sp = await s.mkSprint();
    const a = await s.mkTask("a", sp.id);
    const b = await s.mkTask("b", sp.id);
    const before = await s.movePlan(a.id, { sprintId: sp.id, beforeTaskId: b.id });
    expect(before.statusCode).toBe(200);
    expect(before.json().planRank).toBe(a.planRank);
  });

  it("rejects closed sprints, foreign sprints and unknown sprints", async () => {
    const s = await setup();
    const sp = await s.mkSprint();
    const a = await s.mkTask("a", null);
    await call(s.cookie, "POST", `/api/sprints/${sp.id}/start`, {
      startDate: "2026-12-01",
      endDate: "2026-12-14",
    });
    await call(s.cookie, "POST", `/api/sprints/${sp.id}/close`, {
      destination: { type: "backlog" },
    });
    expect((await s.movePlan(a.id, { sprintId: sp.id })).statusCode).toBe(400);
    const other = await s.mkProject("API");
    const foreign = await s.mkSprint(other.id);
    expect((await s.movePlan(a.id, { sprintId: foreign.id })).statusCode).toBe(400);
    expect((await s.movePlan(a.id, { sprintId: "nope" })).statusCode).toBe(400);
  });

  it("rejects invalid neighbours without writing", async () => {
    const s = await setup();
    const sp = await s.mkSprint();
    const sp2 = await s.mkSprint();
    const a = await s.mkTask("a", sp.id);
    const b = await s.mkTask("b", sp.id);
    const c = await s.mkTask("c", sp.id);
    const far = await s.mkTask("far", sp2.id);
    const moved = await s.mkTask("m", null);
    const before = await s.sprintOrder(sp.id);
    // neighbour in another section
    expect((await s.movePlan(moved.id, { sprintId: sp.id, afterTaskId: far.id })).statusCode).toBe(
      400,
    );
    // unknown neighbour
    expect((await s.movePlan(moved.id, { sprintId: sp.id, beforeTaskId: "nope" })).statusCode).toBe(
      400,
    );
    // the moved task itself
    expect(
      (await s.movePlan(moved.id, { sprintId: sp.id, afterTaskId: moved.id })).statusCode,
    ).toBe(400);
    // not adjacent
    expect(
      (await s.movePlan(moved.id, { sprintId: sp.id, afterTaskId: a.id, beforeTaskId: c.id }))
        .statusCode,
    ).toBe(400);
    // wrong order
    expect(
      (await s.movePlan(moved.id, { sprintId: sp.id, afterTaskId: b.id, beforeTaskId: a.id }))
        .statusCode,
    ).toBe(400);
    expect(await s.sprintOrder(sp.id)).toEqual(before);
    expect(await s.sprintOrder(null)).toEqual([moved.id]);
  });

  it("refuses a reader (403) and hides a stranger's task (404)", async () => {
    const s = await setup();
    const a = await s.mkTask("a", null);
    const reader = await s.member("reader");
    expect((await s.movePlan(a.id, { sprintId: null }, reader)).statusCode).toBe(403);
    n++;
    await createUser(ctx, { email: `out${n}@example.com` });
    const out = await signIn(ctx.app, `out${n}@example.com`);
    expect((await s.movePlan(a.id, { sprintId: null }, out)).statusCode).toBe(404);
  });

  it("moves on the board and updates done counts", async () => {
    const s = await setup();
    const sp = await s.mkSprint();
    const a = await s.mkTask("a", sp.id);
    await s.mkTask("b", sp.id);
    const inProgress = s.cols[1] as Col;
    const done = s.cols.find((c) => c.isDone) as Col;
    const res = await s.moveBoard(a.id, { columnId: inProgress.id });
    expect(res.statusCode).toBe(200);
    expect(res.json().columnId).toBe(inProgress.id);
    expect((await s.backlog()).sprints[0]?.counts).toEqual({ total: 2, done: 0 });
    await s.moveBoard(a.id, { columnId: done.id });
    expect((await s.backlog()).sprints[0]?.counts).toEqual({ total: 2, done: 1 });
    expect((await s.backlog()).sprints[0]?.tasks.find((t) => t.id === a.id)?.sprintId).toBe(sp.id);
  });

  it("orders within a board column by neighbours", async () => {
    const s = await setup();
    const sp = await s.mkSprint();
    const a = await s.mkTask("a", sp.id);
    const b = await s.mkTask("b", sp.id);
    const c = await s.mkTask("c", sp.id);
    const open = s.cols[0] as Col;
    await call(s.cookie, "POST", `/api/sprints/${sp.id}/start`, {
      startDate: "2026-12-01",
      endDate: "2026-12-14",
    });
    const order = async () =>
      (
        (await call(s.cookie, "GET", `/api/projects/${s.project.id}/board`)).json() as BoardView
      ).columns
        .find((x) => x.id === open.id)
        ?.tasks.map((t) => t.id);
    expect(
      (await s.moveBoard(c.id, { columnId: open.id, afterTaskId: a.id, beforeTaskId: b.id }))
        .statusCode,
    ).toBe(200);
    expect(await order()).toEqual([a.id, c.id, b.id]);
    expect((await s.moveBoard(a.id, { columnId: open.id })).statusCode).toBe(200);
    expect(await order()).toEqual([c.id, b.id, a.id]);
    expect((await s.moveBoard(a.id, { columnId: open.id, afterTaskId: a.id })).statusCode).toBe(
      400,
    );
    expect(
      (await s.moveBoard(a.id, { columnId: open.id, afterTaskId: c.id, beforeTaskId: a.id }))
        .statusCode,
    ).toBe(400);
  });

  it("rejects a column of another project or a neighbour in another column", async () => {
    const s = await setup();
    const a = await s.mkTask("a", null);
    const b = await s.mkTask("b", null);
    const other = await s.mkProject("API");
    const otherCols = (
      await call(s.cookie, "GET", `/api/projects/${other.id}/columns`)
    ).json() as Col[];
    expect((await s.moveBoard(a.id, { columnId: (otherCols[0] as Col).id })).statusCode).toBe(400);
    expect(
      (await s.moveBoard(a.id, { columnId: (s.cols[1] as Col).id, afterTaskId: b.id })).statusCode,
    ).toBe(400);
  });

  it("bulk-moves tasks to the end of a sprint in the requested order", async () => {
    const s = await setup();
    const sp = await s.mkSprint();
    const e1 = await s.mkTask("e1", sp.id);
    const a = await s.mkTask("a", null);
    const b = await s.mkTask("b", null);
    const c = await s.mkTask("c", null);
    const res = await s.bulk({ taskIds: [c.id, a.id, b.id], sprintId: sp.id });
    expect(res.statusCode).toBe(200);
    expect(await s.sprintOrder(sp.id)).toEqual([e1.id, c.id, a.id, b.id]);
    expect(await s.sprintOrder(null)).toEqual([]);
  });

  it("bulk-moves to the backlog", async () => {
    const s = await setup();
    const sp = await s.mkSprint();
    const a = await s.mkTask("a", sp.id);
    expect((await s.bulk({ taskIds: [a.id], sprintId: null })).statusCode).toBe(200);
    expect(await s.sprintOrder(null)).toEqual([a.id]);
  });

  it("bulk-move rejects foreign tasks, duplicates and closed sprints without writing", async () => {
    const s = await setup();
    const sp = await s.mkSprint();
    const a = await s.mkTask("a", null);
    const other = await s.mkProject("API");
    const foreign = await s.mkTask("f", null, other.id);
    expect((await s.bulk({ taskIds: [a.id, foreign.id], sprintId: sp.id })).statusCode).toBe(400);
    expect((await s.bulk({ taskIds: [a.id, "nope"], sprintId: sp.id })).statusCode).toBe(400);
    expect((await s.bulk({ taskIds: [a.id, a.id], sprintId: sp.id })).statusCode).toBe(400);
    expect((await s.bulk({ taskIds: [], sprintId: sp.id })).statusCode).toBe(400);
    const row = (await ctx.db.select().from(schema.task).where(eq(schema.task.id, a.id)))[0] as {
      sprintId: string | null;
    };
    expect(row.sprintId).toBeNull();
    expect((await s.backlog()).sprints[0]?.tasks).toEqual([]);
  });

  it("bulk-move is all-or-nothing on permissions", async () => {
    const s = await setup();
    const sp = await s.mkSprint();
    const a = await s.mkTask("a", null);
    const reader = await s.member("reader");
    expect((await s.bulk({ taskIds: [a.id], sprintId: sp.id }, reader)).statusCode).toBe(403);
    expect(await s.sprintOrder(null)).toEqual([a.id]);
  });
  it("places on the board among same-sprint tasks, ignoring other-sprint tasks in the column", async () => {
    const s = await setup();
    const sp = await s.mkSprint();
    const a = await s.mkTask("a", sp.id);
    const b = await s.mkTask("b", sp.id);
    const x = await s.mkTask("x", sp.id);
    const h = await s.mkTask("h", null);
    const open = s.cols[0] as Col;
    const setRank = (id: string, boardRank: string) =>
      ctx.db.update(schema.task).set({ boardRank }).where(eq(schema.task.id, id));
    await setRank(a.id, "a0");
    await setRank(h.id, "a0V");
    await setRank(b.id, "a1");
    await setRank(x.id, "a2");
    await call(s.cookie, "POST", `/api/sprints/${sp.id}/start`, {
      startDate: "2026-12-01",
      endDate: "2026-12-14",
    });
    const res = await s.moveBoard(x.id, {
      columnId: open.id,
      afterTaskId: a.id,
      beforeTaskId: b.id,
    });
    expect(res.statusCode).toBe(200);
    const view = (
      await call(s.cookie, "GET", `/api/projects/${s.project.id}/board`)
    ).json() as BoardView;
    expect(view.columns.find((c) => c.id === open.id)?.tasks.map((t) => t.id)).toEqual([
      a.id,
      x.id,
      b.id,
    ]);
    // a backlog neighbour is not in the moved task's sprint
    expect((await s.moveBoard(x.id, { columnId: open.id, afterTaskId: h.id })).statusCode).toBe(
      400,
    );
  });

  it("rebalances when the neighbours share the same plan rank", async () => {
    const s = await setup();
    const sp = await s.mkSprint();
    const t1 = await s.mkTask("t1", sp.id);
    const t2 = await s.mkTask("t2", sp.id);
    const t3 = await s.mkTask("t3", sp.id);
    const moved = await s.mkTask("m", null);
    await ctx.db
      .update(schema.task)
      .set({ planRank: "a5" })
      .where(inArray(schema.task.id, [t1.id, t2.id]));
    await ctx.db.update(schema.task).set({ planRank: "a9" }).where(eq(schema.task.id, t3.id));
    const [first, second] = [t1.id, t2.id].sort();
    const res = await s.movePlan(moved.id, {
      sprintId: sp.id,
      afterTaskId: first,
      beforeTaskId: second,
    });
    expect(res.statusCode).toBe(200);
    expect(await s.sprintOrder(sp.id)).toEqual([first, moved.id, second, t3.id]);
    const ranks = (await s.backlog()).sprints[0]?.tasks.map((t) => t.planRank) ?? [];
    expect(new Set(ranks).size).toBe(4);
  });
});
