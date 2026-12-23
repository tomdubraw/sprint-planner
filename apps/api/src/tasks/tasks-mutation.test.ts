import { createId } from "@paralleldrive/cuid2";
import { schema } from "@sp/db";
import { asc, eq, inArray, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadMembership } from "../http/access";
import { createTestContext } from "../testing/context";
import { addMember, createUser, signIn } from "../testing/factories";
import { lockProjects } from "./locks";
import { getTaskDetail, updateTask } from "./service";

type Ctx = Awaited<ReturnType<typeof createTestContext>>;
type Task = {
  id: string;
  projectId: string;
  columnId: string;
  sprintId: string | null;
  planRank: string;
  updatedAt: Date;
  boardRank: string;
  title: string;
  description: string | null;
  priority: string;
  assigneeId: string | null;
};
type Col = { id: string; isDone: boolean };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("tasks (mutation hardening)", () => {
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

  async function setup() {
    n++;
    const email = `mut-owner${n}@example.com`;
    const owner = await createUser(ctx, { email });
    const ws = (
      await call(root, "POST", "/api/workspaces", { name: `WS ${n}`, ownerEmail: email })
    ).json().id as string;
    const cookie = await signIn(ctx.app, email);
    const mkProject = async (k: string) =>
      (
        await call(cookie, "POST", `/api/workspaces/${ws}/projects`, { name: k, key: k })
      ).json() as { id: string };
    const project = await mkProject("WEB");
    const cols = (await call(cookie, "GET", `/api/projects/${project.id}/columns`)).json() as Col[];
    const mkSprint = async (pid = project.id) =>
      (await call(cookie, "POST", `/api/projects/${pid}/sprints`, {})).json() as { id: string };
    const create = (body: object, pid = project.id, as = cookie) =>
      call(as, "POST", `/api/projects/${pid}/tasks`, body);
    const mkTask = async (title: string, sprintId: string | null = null, pid = project.id) =>
      (await create({ title, sprintId }, pid)).json() as Task;
    const member = async (roleKey: string, projectIds?: string[]) => {
      n++;
      const e = `mut-m${n}@example.com`;
      const u = await createUser(ctx, { email: e });
      await addMember(ctx, { workspaceId: ws, userId: u.id, roleKey, projectIds });
      return { id: u.id, cookie: await signIn(ctx.app, e) };
    };
    const customRole = async (key: string, grants: Record<string, "all" | "own">) => {
      await ctx.db.insert(schema.role).values({
        id: createId(),
        workspaceId: ws,
        key,
        name: key,
        grants,
        builtIn: false,
      });
    };
    const movePlan = (id: string, body: object, as = cookie) =>
      call(as, "POST", `/api/tasks/${id}/move-plan`, body);
    const moveBoard = (id: string, body: object, as = cookie) =>
      call(as, "POST", `/api/tasks/${id}/move-board`, body);
    const bulk = (body: object, pid = project.id) =>
      call(cookie, "POST", `/api/projects/${pid}/tasks/bulk-move-plan`, body);
    const row = async (id: string) =>
      (await ctx.db.select().from(schema.task).where(eq(schema.task.id, id)))[0] as Task;
    const setRanks = (id: string, ranks: { planRank?: string; boardRank?: string }) =>
      ctx.db.update(schema.task).set(ranks).where(eq(schema.task.id, id));
    return {
      cookie,
      ws,
      owner,
      project,
      cols,
      mkProject,
      mkSprint,
      create,
      mkTask,
      member,
      customRole,
      movePlan,
      moveBoard,
      bulk,
      row,
      setRanks,
    };
  }

  /** Tient le verrou de ligne du projet dans une transaction ouverte à part. */
  async function holdLock(projectId: string) {
    let release!: () => void;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    let locked!: () => void;
    const ready = new Promise<void>((r) => {
      locked = r;
    });
    const done = ctx.db.transaction(async (tx) => {
      await tx
        .select({ id: schema.project.id })
        .from(schema.project)
        .where(eq(schema.project.id, projectId))
        .for("update");
      locked();
      await gate;
    });
    await ready;
    return async () => {
      release();
      await done;
    };
  }

  const isPending = async (p: Promise<unknown>) =>
    (await Promise.race([p.then(() => "done"), sleep(300).then(() => "pending")])) === "pending";

  const msg = (res: { json(): unknown }) =>
    (res.json() as { error: { message: string } }).error.message;

  describe("project row lock", () => {
    it("lockProjects takes the locks in sorted id order", async () => {
      const s = await setup();
      const p2 = await s.mkProject("TWO");
      const [small, big] = [s.project.id, p2.id].sort() as [string, string];
      const releaseSmall = await holdLock(small);
      const locker = ctx.db.transaction((tx) => lockProjects(tx, [big, small]));
      expect(await isPending(locker)).toBe(true);
      // Sorted: the locker waits on `small` and holds nothing yet, so `big` is free.
      await ctx.db.transaction((tx) =>
        tx.execute(sql`select id from project where id = ${big} for update nowait`),
      );
      await releaseSmall();
      await locker;
    });

    it("lockProjects does not reorder the caller's array", async () => {
      const s = await setup();
      const p2 = await s.mkProject("TWO");
      const ids = [s.project.id, p2.id].sort().reverse();
      const copy = [...ids];
      await ctx.db.transaction((tx) => lockProjects(tx, ids));
      expect(ids).toEqual(copy);
    });

    it("move-plan waits for the project lock", async () => {
      const s = await setup();
      const t = await s.mkTask("a");
      const release = await holdLock(s.project.id);
      const res = s.movePlan(t.id, { sprintId: null });
      expect(await isPending(res)).toBe(true);
      await release();
      expect((await res).statusCode).toBe(200);
    });

    it("move-board waits for the project lock", async () => {
      const s = await setup();
      const t = await s.mkTask("a");
      const release = await holdLock(s.project.id);
      const res = s.moveBoard(t.id, { columnId: (s.cols[1] as Col).id });
      expect(await isPending(res)).toBe(true);
      await release();
      expect((await res).statusCode).toBe(200);
    });

    it("bulk-move waits for the project lock", async () => {
      const s = await setup();
      const t = await s.mkTask("a");
      const release = await holdLock(s.project.id);
      const res = s.bulk({ taskIds: [t.id], sprintId: null });
      expect(await isPending(res)).toBe(true);
      await release();
      expect((await res).statusCode).toBe(200);
    });

    it("move-project waits for the source project lock", async () => {
      const s = await setup();
      const p2 = await s.mkProject("TWO");
      const t = await s.mkTask("a");
      const release = await holdLock(s.project.id);
      const res = call(s.cookie, "POST", `/api/tasks/${t.id}/move-project`, { projectId: p2.id });
      expect(await isPending(res)).toBe(true);
      await release();
      expect((await res).statusCode).toBe(200);
    });

    it("move-project: a task moved while we waited for the lock is reported missing", async () => {
      const s = await setup();
      const p2 = await s.mkProject("TWO");
      const p3 = await s.mkProject("THR");
      const t = await s.mkTask("a");
      const release = await holdLock(s.project.id);
      const a = call(s.cookie, "POST", `/api/tasks/${t.id}/move-project`, { projectId: p2.id });
      const b = call(s.cookie, "POST", `/api/tasks/${t.id}/move-project`, { projectId: p3.id });
      expect(await isPending(Promise.all([a, b]))).toBe(true);
      await release();
      const res = await Promise.all([a, b]);
      expect(res.map((r) => r.statusCode).sort()).toEqual([200, 404]);
      const loser = res.find((r) => r.statusCode === 404);
      expect(msg(loser as NonNullable<typeof loser>)).toBe("Task not found");
      const winner = res.find((r) => r.statusCode === 200) as NonNullable<typeof loser>;
      expect((await s.row(t.id)).projectId).toBe(
        (winner.json() as { projectId: string }).projectId,
      );
    });

    it("move-plan: a task moved to another project while we waited is reported missing", async () => {
      const s = await setup();
      const p2 = await s.mkProject("TWO");
      const t = await s.mkTask("a");
      const release = await holdLock(s.project.id);
      const mover = call(s.cookie, "POST", `/api/tasks/${t.id}/move-project`, {
        projectId: p2.id,
      });
      await sleep(200);
      const plan = s.movePlan(t.id, { sprintId: null });
      expect(await isPending(Promise.all([mover, plan]))).toBe(true);
      await release();
      expect((await mover).statusCode).toBe(200);
      const res = await plan;
      expect(res.statusCode).toBe(404);
      expect(msg(res)).toBe("Task not found");
      expect((await s.row(t.id)).projectId).toBe(p2.id);
    });
  });

  describe("create", () => {
    it("fails with a clear error when the project has no non-done column", async () => {
      const s = await setup();
      await ctx.db
        .update(schema.column)
        .set({ isDone: true })
        .where(eq(schema.column.projectId, s.project.id));
      const res = await s.create({ title: "x" });
      expect(res.statusCode).toBe(400);
      expect(msg(res)).toBe("Project has no non-done column");
    });

    it("stores description, priority and sprint as given", async () => {
      const s = await setup();
      const sp = await s.mkSprint();
      const res = await s.create({
        title: "T",
        description: "some text",
        priority: "urgent",
        sprintId: sp.id,
      });
      expect(res.statusCode).toBe(201);
      expect(res.json()).toMatchObject({
        description: "some text",
        priority: "urgent",
        sprintId: sp.id,
      });
      const bare = (await s.create({ title: "bare" })).json() as Task;
      expect(bare.description).toBeNull();
      expect(bare.priority).toBe("none");
    });

    it("refuses without permission with a clear message", async () => {
      const s = await setup();
      const reader = await s.member("reader");
      const res = await s.create({ title: "x" }, s.project.id, reader.cookie);
      expect(res.statusCode).toBe(403);
      expect(msg(res)).toBe("Missing permission");
    });

    it("rejects an unknown, foreign or closed sprint with distinct messages", async () => {
      const s = await setup();
      const p2 = await s.mkProject("TWO");
      const foreign = await s.mkSprint(p2.id);
      const closed = createId();
      await ctx.db
        .insert(schema.sprint)
        .values({ id: closed, projectId: s.project.id, number: 9, name: "C", status: "closed" });
      const unknown = await s.create({ title: "x", sprintId: "nope" });
      expect([unknown.statusCode, msg(unknown)]).toEqual([400, "Sprint not found in this project"]);
      const other = await s.create({ title: "x", sprintId: foreign.id });
      expect([other.statusCode, msg(other)]).toEqual([400, "Sprint not found in this project"]);
      const shut = await s.create({ title: "x", sprintId: closed });
      expect([shut.statusCode, msg(shut)]).toEqual([400, "Sprint is closed"]);
    });

    it("rejects an assignee outside the workspace or without project access", async () => {
      const s = await setup();
      const p2 = await s.mkProject("TWO");
      n++;
      const stranger = await createUser(ctx, { email: `mut-stranger${n}@example.com` });
      const limited = await s.member("editor", [p2.id]);
      for (const id of [stranger.id, limited.id]) {
        const res = await s.create({ title: "x", assigneeId: id });
        expect([res.statusCode, msg(res)]).toEqual([400, "Assignee has no access to this project"]);
      }
    });
  });

  describe("read", () => {
    it("reports a missing task with its message", async () => {
      const s = await setup();
      const m = {
        memberId: null,
        workspaceId: "ws",
        userId: "u",
        roleKey: "owner",
        grants: {},
        projectAccess: "all" as const,
      };
      await expect(getTaskDetail(ctx.db, m, "missing")).rejects.toMatchObject({
        status: 404,
        message: "Task not found",
      });
      const byNumber = await call(
        s.cookie,
        "GET",
        `/api/projects/${s.project.id}/tasks/by-number/42`,
      );
      expect([byNumber.statusCode, msg(byNumber)]).toEqual([404, "Task not found"]);
    });
  });

  describe("update", () => {
    it("rejects an assignee outside the workspace or without access, with a message", async () => {
      const s = await setup();
      const p2 = await s.mkProject("TWO");
      const t = await s.mkTask("a");
      n++;
      const stranger = await createUser(ctx, { email: `mut-stranger${n}@example.com` });
      const limited = await s.member("editor", [p2.id]);
      for (const id of [stranger.id, limited.id]) {
        const res = await call(s.cookie, "PATCH", `/api/tasks/${t.id}`, { assigneeId: id });
        expect([res.statusCode, msg(res)]).toEqual([400, "Assignee has no access to this project"]);
      }
      expect((await s.row(t.id)).assigneeId).toBeNull();
    });

    it("an assign-only role may set the assignee and send an empty patch, but not edit fields", async () => {
      const s = await setup();
      await s.customRole("assigner", { "task.assign": "all" });
      const u = await s.member("assigner");
      const target = await s.member("editor");
      const t = await s.mkTask("a");
      const assign = await call(u.cookie, "PATCH", `/api/tasks/${t.id}`, {
        assigneeId: target.id,
      });
      expect(assign.statusCode).toBe(200);
      expect(assign.json()).toMatchObject({ assigneeId: target.id, title: "a" });
      const empty = await call(u.cookie, "PATCH", `/api/tasks/${t.id}`, {});
      expect(empty.statusCode).toBe(200);
      expect(empty.json()).toMatchObject({ assigneeId: target.id, title: "a" });
      const edit = await call(u.cookie, "PATCH", `/api/tasks/${t.id}`, { title: "b" });
      expect([edit.statusCode, msg(edit)]).toEqual([403, "Missing permission"]);
      expect((await s.row(t.id)).title).toBe("a");
    });

    it("an empty patch returns the task untouched and does not write", async () => {
      const s = await setup();
      const t = await s.mkTask("a");
      const before = await s.row(t.id);
      const res = await call(s.cookie, "PATCH", `/api/tasks/${t.id}`, {});
      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({ id: t.id, title: "a", key: "WEB-1" });
      expect((await s.row(t.id)).updatedAt).toEqual(before.updatedAt);
    });

    it("ignores explicitly undefined fields instead of issuing an empty update", async () => {
      const s = await setup();
      const t = await s.mkTask("a");
      const m = await loadMembership(ctx.db, s.owner.id, s.ws);
      const dto = await updateTask(ctx.db, m as NonNullable<typeof m>, t.id, {
        title: undefined,
        assigneeId: undefined,
      });
      expect(dto).toMatchObject({ id: t.id, title: "a" });
      const renamed = await updateTask(ctx.db, m as NonNullable<typeof m>, t.id, {
        title: "b",
        description: undefined,
      });
      expect(renamed.title).toBe("b");
      expect(renamed.description).toBeNull();
    });
  });

  describe("move-project", () => {
    it("reports the rejection reason precisely", async () => {
      const s = await setup();
      const p2 = await s.mkProject("TWO");
      const t = await s.mkTask("a");
      const go = (as: string, projectId: string) =>
        call(as, "POST", `/api/tasks/${t.id}/move-project`, { projectId });

      const unknown = await go(s.cookie, "nope");
      expect([unknown.statusCode, msg(unknown)]).toEqual([404, "Project not found"]);

      // A project of another workspace of the same user is not a valid target.
      n++;
      const e2 = `mut-ws2-${n}@example.com`;
      await createUser(ctx, { email: e2 });
      const ws2 = (
        await call(root, "POST", "/api/workspaces", { name: `Other ${n}`, ownerEmail: e2 })
      ).json().id as string;
      const c2 = await signIn(ctx.app, e2);
      const foreign = (
        await call(c2, "POST", `/api/workspaces/${ws2}/projects`, { name: "F", key: "FOR" })
      ).json() as { id: string };
      const crossWs = await go(s.cookie, foreign.id);
      expect([crossWs.statusCode, msg(crossWs)]).toEqual([404, "Project not found"]);

      const limited = await s.member("editor", [s.project.id]);
      const hidden = await go(limited.cookie, p2.id);
      expect([hidden.statusCode, msg(hidden)]).toEqual([404, "Project not found"]);

      const same = await go(s.cookie, s.project.id);
      expect([same.statusCode, msg(same)]).toEqual([400, "Task is already in this project"]);
      expect((await s.row(t.id)).projectId).toBe(s.project.id);
    });
  });

  describe("plan moves", () => {
    it("names the exact reason for each invalid neighbour", async () => {
      const s = await setup();
      const sp = await s.mkSprint();
      const sp2 = await s.mkSprint();
      const a = await s.mkTask("a", sp.id);
      const b = await s.mkTask("b", sp.id);
      const c = await s.mkTask("c", sp.id);
      const far = await s.mkTask("far", sp2.id);
      const moved = await s.mkTask("m", null);
      const cases: [object, string][] = [
        [{ afterTaskId: moved.id }, "A task cannot be its own neighbour"],
        [{ beforeTaskId: moved.id }, "A task cannot be its own neighbour"],
        [{ afterTaskId: far.id }, "Neighbour is not in the target section"],
        [{ beforeTaskId: "nope" }, "Neighbour is not in the target section"],
        [{ afterTaskId: a.id, beforeTaskId: c.id }, "Neighbours are not adjacent"],
        [{ afterTaskId: b.id, beforeTaskId: a.id }, "Neighbours are not adjacent"],
      ];
      for (const [neighbours, message] of cases) {
        const res = await s.movePlan(moved.id, { sprintId: sp.id, ...neighbours });
        expect([res.statusCode, msg(res)]).toEqual([400, message]);
      }
      expect((await s.row(moved.id)).sprintId).toBeNull();
    });

    it("names unknown and closed destination sprints", async () => {
      const s = await setup();
      const p2 = await s.mkProject("TWO");
      const foreign = await s.mkSprint(p2.id);
      const closed = createId();
      await ctx.db
        .insert(schema.sprint)
        .values({ id: closed, projectId: s.project.id, number: 9, name: "C", status: "closed" });
      const a = await s.mkTask("a");
      for (const [sprintId, message] of [
        ["nope", "Sprint not found in this project"],
        [foreign.id, "Sprint not found in this project"],
        [closed, "Sprint is closed"],
      ] as const) {
        const res = await s.movePlan(a.id, { sprintId });
        expect([res.statusCode, msg(res)]).toEqual([400, message]);
        const bulk = await s.bulk({ taskIds: [a.id], sprintId });
        expect([bulk.statusCode, msg(bulk)]).toEqual([400, message]);
      }
    });

    it("orders among backlog neighbours when moving into the backlog", async () => {
      const s = await setup();
      const sp = await s.mkSprint();
      const x = await s.mkTask("x", null);
      const y = await s.mkTask("y", null);
      const m = await s.mkTask("m", sp.id);
      const res = await s.movePlan(m.id, { sprintId: null, afterTaskId: x.id, beforeTaskId: y.id });
      expect(res.statusCode).toBe(200);
      const [rx, ry, rm] = await Promise.all([x, y, m].map((t) => s.row(t.id)));
      expect(rm?.sprintId).toBeNull();
      expect(rx && rm && ry && rx.planRank < rm.planRank && rm.planRank < ry.planRank).toBe(true);
    });

    it("leaves other ranks untouched when moving to the top, middle or end", async () => {
      const s = await setup();
      const sp = await s.mkSprint();
      const a = await s.mkTask("a", sp.id);
      const b = await s.mkTask("b", sp.id);
      const c = await s.mkTask("c", sp.id);
      await s.setRanks(a.id, { planRank: "a2" });
      await s.setRanks(b.id, { planRank: "a5" });
      await s.setRanks(c.id, { planRank: "a8" });
      const ranks = async () => [(await s.row(a.id)).planRank, (await s.row(b.id)).planRank];

      await s.movePlan(c.id, { sprintId: sp.id, beforeTaskId: a.id });
      expect(await ranks()).toEqual(["a2", "a5"]);
      expect((await s.row(c.id)).planRank < "a2").toBe(true);

      await s.movePlan(c.id, { sprintId: sp.id, afterTaskId: a.id, beforeTaskId: b.id });
      expect(await ranks()).toEqual(["a2", "a5"]);
      const mid = (await s.row(c.id)).planRank;
      expect(mid > "a2" && mid < "a5").toBe(true);

      await s.movePlan(a.id, { sprintId: sp.id, afterTaskId: b.id });
      expect((await s.row(b.id)).planRank).toBe("a5");
      expect((await s.row(c.id)).planRank).toBe(mid);
      expect((await s.row(a.id)).planRank > "a5").toBe(true);
    });

    it("keeps a non-canonical rank when the requested position is the current one", async () => {
      const s = await setup();
      const sp = await s.mkSprint();
      const a = await s.mkTask("a", sp.id);
      const b = await s.mkTask("b", sp.id);
      const c = await s.mkTask("c", sp.id);
      await s.setRanks(b.id, { planRank: "a1V" });
      for (const neighbours of [
        { afterTaskId: a.id, beforeTaskId: c.id },
        { afterTaskId: a.id },
        { beforeTaskId: c.id },
      ]) {
        const res = await s.movePlan(b.id, { sprintId: sp.id, ...neighbours });
        expect(res.statusCode).toBe(200);
        expect(res.json().planRank).toBe("a1V");
        expect((await s.row(b.id)).planRank).toBe("a1V");
      }
    });

    it("rewrites the rank when a tied neighbour precedes the moved task in the order", async () => {
      const s = await setup();
      const sp = await s.mkSprint();
      const x = await s.mkTask("x", sp.id);
      const m = await s.mkTask("m", sp.id);
      const y = await s.mkTask("y", sp.id);
      await s.setRanks(x.id, { planRank: "a5" });
      await s.setRanks(m.id, { planRank: "a5" });
      await s.setRanks(y.id, { planRank: "a6" });
      const res = await s.movePlan(m.id, { sprintId: sp.id, beforeTaskId: y.id });
      expect(res.statusCode).toBe(200);
      const rank = (await s.row(m.id)).planRank;
      expect(rank > "a5" && rank < "a6").toBe(true);
      expect((await s.row(x.id)).planRank).toBe("a5");
    });

    it("applies the move after a rebalance even inside the same section", async () => {
      const s = await setup();
      const sp = await s.mkSprint();
      const t1 = await s.mkTask("t1", sp.id);
      const t2 = await s.mkTask("t2", sp.id);
      const t3 = await s.mkTask("t3", sp.id);
      const m = await s.mkTask("m", sp.id);
      await s.setRanks(t1.id, { planRank: "a5" });
      await s.setRanks(t2.id, { planRank: "a5" });
      await s.setRanks(t3.id, { planRank: "a9" });
      await s.setRanks(m.id, { planRank: "b0" });
      const [first, second] = [t1.id, t2.id].sort() as [string, string];
      const res = await s.movePlan(m.id, {
        sprintId: sp.id,
        afterTaskId: first,
        beforeTaskId: second,
      });
      expect(res.statusCode).toBe(200);
      const rows = await Promise.all([first, m.id, second, t3.id].map((id) => s.row(id)));
      const ranks = rows.map((r) => r.planRank);
      expect(ranks).toEqual([...ranks].sort());
      expect(new Set(ranks).size).toBe(4);
    });
  });

  describe("board moves", () => {
    const columnOf = async (columnId: string) => {
      const rows = await ctx.db
        .select()
        .from(schema.task)
        .where(eq(schema.task.columnId, columnId))
        .orderBy(sql`${schema.task.boardRank} COLLATE "C" ASC`, asc(schema.task.id));
      return rows.map((r) => r.id);
    };

    it("names an unknown column and a column of another project", async () => {
      const s = await setup();
      const other = await s.mkProject("API");
      const otherCols = (
        await call(s.cookie, "GET", `/api/projects/${other.id}/columns`)
      ).json() as Col[];
      const a = await s.mkTask("a");
      for (const columnId of ["nope", (otherCols[0] as Col).id]) {
        const res = await s.moveBoard(a.id, { columnId });
        expect([res.statusCode, msg(res)]).toEqual([400, "Column not found in this project"]);
      }
    });

    it("names the exact reason for each invalid neighbour", async () => {
      const s = await setup();
      const sp = await s.mkSprint();
      const open = s.cols[0] as Col;
      const a = await s.mkTask("a", sp.id);
      const b = await s.mkTask("b", sp.id);
      const c = await s.mkTask("c", sp.id);
      const cases: [object, string][] = [
        [{ afterTaskId: b.id }, "A task cannot be its own neighbour"],
        [{ beforeTaskId: b.id }, "A task cannot be its own neighbour"],
        [{ afterTaskId: "nope" }, "Neighbour is not in the target section"],
        [{ afterTaskId: c.id, beforeTaskId: a.id }, "Neighbours are not adjacent"],
      ];
      for (const [neighbours, message] of cases) {
        const res = await s.moveBoard(b.id, { columnId: open.id, ...neighbours });
        expect([res.statusCode, msg(res)]).toEqual([400, message]);
      }
    });

    it("accepts the moved task's own surrounding neighbours and keeps its rank", async () => {
      const s = await setup();
      const sp = await s.mkSprint();
      const open = s.cols[0] as Col;
      const a = await s.mkTask("a", sp.id);
      const b = await s.mkTask("b", sp.id);
      const c = await s.mkTask("c", sp.id);
      await s.setRanks(b.id, { boardRank: "a1V" });
      const res = await s.moveBoard(b.id, {
        columnId: open.id,
        afterTaskId: a.id,
        beforeTaskId: c.id,
      });
      expect(res.statusCode).toBe(200);
      expect(res.json().boardRank).toBe("a1V");
      expect((await s.row(b.id)).boardRank).toBe("a1V");
    });

    it("rebalances board ranks that are tied around the insertion point", async () => {
      const s = await setup();
      const sp = await s.mkSprint();
      const open = s.cols[0] as Col;
      const next = s.cols[1] as Col;
      const a = await s.mkTask("a", sp.id);
      const b = await s.mkTask("b", sp.id);
      const c = await s.mkTask("c", sp.id);
      const m = await s.mkTask("m", sp.id);
      await ctx.db.update(schema.task).set({ columnId: next.id }).where(eq(schema.task.id, m.id));
      await s.setRanks(a.id, { boardRank: "a5" });
      await s.setRanks(b.id, { boardRank: "a5" });
      await s.setRanks(c.id, { boardRank: "a9" });
      await s.setRanks(m.id, { boardRank: "a0" });
      const [first, second] = [a.id, b.id].sort() as [string, string];
      const res = await s.moveBoard(m.id, {
        columnId: open.id,
        afterTaskId: first,
        beforeTaskId: second,
      });
      expect(res.statusCode).toBe(200);
      expect(await columnOf(open.id)).toEqual([first, m.id, second, c.id]);
      const ranks = (
        await ctx.db
          .select({ r: schema.task.boardRank })
          .from(schema.task)
          .where(inArray(schema.task.id, [a.id, b.id, c.id, m.id]))
      ).map((x) => x.r);
      expect(new Set(ranks).size).toBe(4);
    });
  });

  describe("bulk move", () => {
    it("returns the moved tasks in the requested order", async () => {
      const s = await setup();
      const sp = await s.mkSprint();
      const a = await s.mkTask("a");
      const b = await s.mkTask("b");
      const res = await s.bulk({ taskIds: [b.id, a.id], sprintId: sp.id });
      expect(res.statusCode).toBe(200);
      const body = res.json() as Task[];
      expect(body.map((t) => t.id)).toEqual([b.id, a.id]);
      expect(body.map((t) => t.sprintId)).toEqual([sp.id, sp.id]);
      expect((body[0] as Task).planRank < (body[1] as Task).planRank).toBe(true);
    });

    it("names duplicates and unknown tasks", async () => {
      const s = await setup();
      const a = await s.mkTask("a");
      const dup = await s.bulk({ taskIds: [a.id, a.id], sprintId: null });
      expect([dup.statusCode, msg(dup)]).toEqual([400, "Duplicate task ids"]);
      const unknown = await s.bulk({ taskIds: [a.id, "nope"], sprintId: null });
      expect([unknown.statusCode, msg(unknown)]).toEqual([400, "Unknown task in this project"]);
    });
  });
});
