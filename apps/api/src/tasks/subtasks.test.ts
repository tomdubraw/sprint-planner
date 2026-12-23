import { createId } from "@paralleldrive/cuid2";
import { schema } from "@sp/db";
import { asc, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadMembership, type Membership } from "../http/access";
import { createTestContext } from "../testing/context";
import { addMember, createUser, signIn } from "../testing/factories";
import { holdTx, stillPending } from "../testing/tx-hold";
import { deleteTask } from "./service";

type Ctx = Awaited<ReturnType<typeof createTestContext>>;
type Col = { id: string; name: string; isDone: boolean };
type Task = {
  id: string;
  key: string;
  number: number;
  projectId: string;
  sprintId: string | null;
  parentId: string | null;
  columnId: string;
  assigneeId: string | null;
};
type ViewTask = Task & {
  parent: { id: string; key: string; title: string } | null;
  subtasks: { total: number; done: number };
};
type Detail = Task & {
  parent: { id: string; key: string; title: string } | null;
  subtasks: (Task & { done: boolean })[];
};

describe("subtasks", () => {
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
    const ownerEmail = `st-owner${n}@example.com`;
    await createUser(ctx, { email: ownerEmail });
    const ws = (await call(root, "POST", "/api/workspaces", { name: `WS ${n}`, ownerEmail })).json()
      .id as string;
    const cookie = await signIn(ctx.app, ownerEmail);
    const mkProject = async (key: string) =>
      (await call(cookie, "POST", `/api/workspaces/${ws}/projects`, { name: key, key })).json() as {
        id: string;
      };
    const web = await mkProject("WEB");
    const int = await mkProject("INT");
    const cols = async (pid: string) =>
      (await call(cookie, "GET", `/api/projects/${pid}/columns`)).json() as Col[];
    const webCols = await cols(web.id);
    const done = webCols.find((c) => c.isDone) as Col;
    const mkSprint = async () =>
      (await call(cookie, "POST", `/api/projects/${web.id}/sprints`, {})).json() as { id: string };
    const mkTask = async (pid: string, title: string, sprintId: string | null = null) =>
      (
        await call(cookie, "POST", `/api/projects/${pid}/tasks`, { title, sprintId })
      ).json() as Task;
    const sub = (parentId: string, body: object, as = cookie) =>
      call(as, "POST", `/api/tasks/${parentId}/subtasks`, body);
    const mkSub = async (parentId: string, title: string, extra: object = {}) =>
      (await sub(parentId, { title, ...extra })).json() as Task;
    const detail = async (id: string) =>
      (await call(cookie, "GET", `/api/tasks/${id}`)).json() as Detail;
    const row = async (id: string) =>
      (await ctx.db.select().from(schema.task).where(eq(schema.task.id, id)))[0] as unknown as Task;
    const start = (id: string) =>
      call(cookie, "POST", `/api/sprints/${id}/start`, {
        startDate: "2026-12-01",
        endDate: "2026-12-14",
      });
    const close = (id: string, destination: object) =>
      call(cookie, "POST", `/api/sprints/${id}/close`, { destination });
    const backlog = async () =>
      (await call(cookie, "GET", `/api/projects/${web.id}/backlog`)).json() as {
        sprints: { id: string; tasks: ViewTask[]; counts: { total: number; done: number } }[];
        backlog: { tasks: ViewTask[] };
      };
    const board = async () =>
      (await call(cookie, "GET", `/api/projects/${web.id}/board`)).json() as {
        columns: (Col & { tasks: ViewTask[] })[];
      };
    const member = async (roleKey: string, projectIds: string[] | null = null) => {
      n++;
      const email = `st-m${n}@example.com`;
      const user = await createUser(ctx, { email });
      await addMember(ctx, { workspaceId: ws, userId: user.id, roleKey, projectIds });
      return { user, cookie: await signIn(ctx.app, email) };
    };
    const activity = async (taskId: string) =>
      (await call(cookie, "GET", `/api/tasks/${taskId}/activity`)).json() as {
        type: string;
        data: Record<string, unknown>;
        actorId: string;
      }[];
    const moveBoard = (id: string, columnId: string) =>
      call(cookie, "POST", `/api/tasks/${id}/move-board`, { columnId });
    const customRole = async (key: string, grants: Record<string, "all" | "own">) => {
      await ctx.db
        .insert(schema.role)
        .values({ id: createId(), workspaceId: ws, key, name: key, grants, builtIn: false });
    };
    return {
      ws,
      customRole,
      cookie,
      web,
      int,
      done,
      webCols,
      cols,
      mkSprint,
      mkTask,
      sub,
      mkSub,
      detail,
      row,
      start,
      close,
      backlog,
      board,
      member,
      activity,
      moveBoard,
    };
  }

  it("creates subtasks that inherit project and sprint, in number order", async () => {
    const s = await setup();
    const s1 = await s.mkSprint();
    const parent = await s.mkTask(s.web.id, "parent", s1.id);
    const a = await s.sub(parent.id, { title: "a" });
    expect(a.statusCode).toBe(201);
    const b = await s.mkSub(parent.id, "b");
    const first = a.json() as Task;
    expect([first.key, b.key]).toEqual(["WEB-2", "WEB-3"]);
    expect([first.sprintId, b.sprintId]).toEqual([s1.id, s1.id]);
    expect([first.parentId, b.parentId]).toEqual([parent.id, parent.id]);
    expect(first.columnId).toBe(s.webCols.find((c) => !c.isDone)?.id);
    const d = await s.detail(parent.id);
    expect(d.parent).toBeNull();
    expect(d.subtasks.map((t) => [t.key, t.done])).toEqual([
      ["WEB-2", false],
      ["WEB-3", false],
    ]);
    const sd = await s.detail(first.id);
    expect(sd.parent).toEqual({ id: parent.id, key: "WEB-1", title: "parent" });
    expect(sd.subtasks).toEqual([]);
    const byNumber = await call(s.cookie, "GET", `/api/projects/${s.web.id}/tasks/by-number/1`);
    expect((byNumber.json() as Detail).subtasks).toHaveLength(2);
    const types = async (id: string) => (await s.activity(id)).map((e) => e.type);
    expect(await types(first.id)).toEqual(["created"]);
    const added = (await s.activity(parent.id)).filter((e) => e.type === "subtask_added");
    expect(added.map((e) => e.data)).toEqual([
      { id: first.id, key: "WEB-2" },
      { id: b.id, key: "WEB-3" },
    ]);
  });

  it("refuses a subtask of a subtask, a closed sprint and a reader", async () => {
    const s = await setup();
    const s1 = await s.mkSprint();
    const parent = await s.mkTask(s.web.id, "p", s1.id);
    const child = await s.mkSub(parent.id, "c");
    expect((await s.sub(child.id, { title: "x" })).statusCode).toBe(400);
    const reader = await s.member("reader");
    expect((await s.sub(parent.id, { title: "x" }, reader.cookie)).statusCode).toBe(403);
    await s.start(s1.id);
    await s.moveBoard(parent.id, s.done.id);
    await s.moveBoard(child.id, s.done.id);
    expect((await s.close(s1.id, { type: "backlog" })).statusCode).toBe(200);
    expect((await s.sub(parent.id, { title: "late" })).statusCode).toBe(409);
  });

  it("lists only parents in the backlog and every task on the board", async () => {
    const s = await setup();
    const s1 = await s.mkSprint();
    const parent = await s.mkTask(s.web.id, "p", s1.id);
    const a = await s.mkSub(parent.id, "a");
    await s.mkSub(parent.id, "b");
    await s.moveBoard(a.id, s.done.id);
    const bl = await s.backlog();
    const section = bl.sprints.find((x) => x.id === s1.id);
    expect(section?.tasks.map((t) => t.key)).toEqual(["WEB-1"]);
    expect(section?.tasks[0]?.subtasks).toEqual({ total: 2, done: 1 });
    expect(section?.counts).toEqual({ total: 1, done: 0 });
    await s.start(s1.id);
    const cards = (await s.board()).columns.flatMap((c) => c.tasks);
    expect(cards).toHaveLength(3);
    expect(cards.filter((t) => t.parent?.key === "WEB-1")).toHaveLength(2);
    expect(cards.find((t) => t.key === "WEB-1")?.subtasks).toEqual({ total: 2, done: 1 });
  });

  it("ignores subtasks for plan ranks and refuses one as a plan neighbour", async () => {
    const s = await setup();
    const s1 = await s.mkSprint();
    const p1 = await s.mkTask(s.web.id, "p1", s1.id);
    await s.mkSub(p1.id, "c1");
    const p2 = await s.mkTask(s.web.id, "p2", s1.id);
    const res = await call(s.cookie, "POST", `/api/tasks/${p2.id}/move-plan`, {
      sprintId: s1.id,
      beforeTaskId: p1.id,
    });
    expect(res.statusCode).toBe(200);
    const section = (await s.backlog()).sprints.find((x) => x.id === s1.id);
    expect(section?.tasks.map((t) => t.key)).toEqual(["WEB-3", "WEB-1"]);
    const bad = await call(s.cookie, "POST", `/api/tasks/${p2.id}/move-plan`, {
      sprintId: s1.id,
      afterTaskId: (await s.detail(p1.id)).subtasks[0]?.id,
    });
    expect(bad.statusCode).toBe(400);
  });

  it("moves subtasks with their parent in the plan, in bulk and when a sprint is deleted", async () => {
    const s = await setup();
    const s1 = await s.mkSprint();
    const s2 = await s.mkSprint();
    const parent = await s.mkTask(s.web.id, "p", s1.id);
    const a = await s.mkSub(parent.id, "a");
    const b = await s.mkSub(parent.id, "b");
    const ids = [parent.id, a.id, b.id];
    const sprints = async () => (await Promise.all(ids.map(s.row))).map((t) => t.sprintId);

    const toBacklog = await call(s.cookie, "POST", `/api/tasks/${parent.id}/move-plan`, {
      sprintId: null,
    });
    expect(toBacklog.statusCode).toBe(200);
    expect(await sprints()).toEqual([null, null, null]);
    expect((await s.backlog()).backlog.tasks.map((t) => t.key)).toEqual(["WEB-1"]);
    expect((await s.activity(a.id)).filter((e) => e.type === "sprint_changed")).toHaveLength(1);

    const bulk = await call(s.cookie, "POST", `/api/projects/${s.web.id}/tasks/bulk-move-plan`, {
      taskIds: [parent.id],
      sprintId: s2.id,
    });
    expect(bulk.statusCode).toBe(200);
    expect(await sprints()).toEqual([s2.id, s2.id, s2.id]);
    expect((await s.activity(b.id)).filter((e) => e.type === "sprint_changed")).toHaveLength(2);

    const sameSprint = await call(s.cookie, "POST", `/api/tasks/${parent.id}/move-plan`, {
      sprintId: s2.id,
    });
    expect(sameSprint.statusCode).toBe(200);
    expect(await sprints()).toEqual([s2.id, s2.id, s2.id]);

    expect((await call(s.cookie, "DELETE", `/api/sprints/${s2.id}`)).statusCode).toBe(204);
    expect(await sprints()).toEqual([null, null, null]);
    for (const id of ids) {
      const last = (await s.activity(id)).filter((e) => e.type === "sprint_changed").at(-1);
      expect(last?.data).toMatchObject({ from: { id: s2.id }, to: null });
    }
    expect((await s.backlog()).backlog.tasks.map((t) => t.key)).toEqual(["WEB-1"]);
  });

  it("refuses to move a subtask on its own, except on the board", async () => {
    const s = await setup();
    const s1 = await s.mkSprint();
    const s2 = await s.mkSprint();
    const parent = await s.mkTask(s.web.id, "p", s1.id);
    const child = await s.mkSub(parent.id, "c");
    const plan = await call(s.cookie, "POST", `/api/tasks/${child.id}/move-plan`, {
      sprintId: s2.id,
    });
    expect(plan.statusCode).toBe(400);
    const bulk = await call(s.cookie, "POST", `/api/projects/${s.web.id}/tasks/bulk-move-plan`, {
      taskIds: [child.id],
      sprintId: s2.id,
    });
    expect(bulk.statusCode).toBe(400);
    const project = await call(s.cookie, "POST", `/api/tasks/${child.id}/move-project`, {
      projectId: s.int.id,
    });
    expect(project.statusCode).toBe(400);
    expect((await s.moveBoard(child.id, s.done.id)).statusCode).toBe(200);
    expect((await s.row(child.id)).sprintId).toBe(s1.id);
  });

  it("moves subtasks to another project with new numbers, resetting assignees without access", async () => {
    const s = await setup();
    const s1 = await s.mkSprint();
    const parent = await s.mkTask(s.web.id, "p", s1.id);
    const webOnly = await s.member("editor", [s.web.id]);
    const both = await s.member("editor", [s.web.id, s.int.id]);
    const a = await s.mkSub(parent.id, "a", { assigneeId: webOnly.user.id });
    const b = await s.mkSub(parent.id, "b", { assigneeId: both.user.id });
    await s.moveBoard(b.id, s.done.id);
    await s.mkTask(s.int.id, "existing");

    const res = await call(s.cookie, "POST", `/api/tasks/${parent.id}/move-project`, {
      projectId: s.int.id,
    });
    expect(res.statusCode).toBe(200);
    const [p, ra, rb] = await Promise.all([parent.id, a.id, b.id].map(s.row));
    expect([p, ra, rb].map((t) => t?.projectId)).toEqual([s.int.id, s.int.id, s.int.id]);
    expect([p, ra, rb].map((t) => t?.number)).toEqual([2, 3, 4]);
    expect([p, ra, rb].map((t) => t?.sprintId)).toEqual([null, null, null]);
    expect([ra?.parentId, rb?.parentId]).toEqual([parent.id, parent.id]);
    const intOpen = (await s.cols(s.int.id)).find((c) => !c.isDone)?.id;
    expect([ra?.columnId, rb?.columnId]).toEqual([intOpen, intOpen]);
    expect([ra?.assigneeId, rb?.assigneeId]).toEqual([null, both.user.id]);
    for (const t of [a, b]) {
      const moved = (await s.activity(t.id)).filter((e) => e.type === "project_moved");
      expect(moved).toHaveLength(1);
    }
    expect((await s.activity(a.id)).find((e) => e.type === "project_moved")?.data).toMatchObject({
      fromKey: "WEB-2",
      toKey: "INT-3",
    });
    expect((await s.detail(parent.id)).subtasks.map((t) => t.key)).toEqual(["INT-3", "INT-4"]);
  });

  it("carries a done parent with open subtasks over when the sprint closes", async () => {
    const s = await setup();
    const s1 = await s.mkSprint();
    const s2 = await s.mkSprint();
    const parent = await s.mkTask(s.web.id, "p", s1.id);
    const a = await s.mkSub(parent.id, "a");
    const b = await s.mkSub(parent.id, "b");
    const lone = await s.mkTask(s.web.id, "lone", s1.id);
    await s.start(s1.id);
    await s.moveBoard(parent.id, s.done.id);
    await s.moveBoard(a.id, s.done.id);
    await s.moveBoard(lone.id, s.done.id);
    expect((await s.backlog()).sprints.find((x) => x.id === s1.id)?.counts).toEqual({
      total: 2,
      done: 1,
    });

    const res = await s.close(s1.id, { type: "sprint", sprintId: s2.id });
    expect(res.statusCode).toBe(200);
    expect((res.json() as { movedTaskIds: string[] }).movedTaskIds.sort()).toEqual(
      [parent.id, a.id, b.id].sort(),
    );
    expect(
      (await Promise.all([parent.id, a.id, b.id, lone.id].map(s.row))).map((t) => t?.sprintId),
    ).toEqual([s2.id, s2.id, s2.id, s1.id]);

    const snap = await ctx.db
      .select()
      .from(schema.sprintSnapshot)
      .where(eq(schema.sprintSnapshot.sprintId, s1.id))
      .orderBy(asc(schema.sprintSnapshot.taskNumber));
    expect(snap.map((r) => [r.taskNumber, r.done, r.parentTaskId])).toEqual([
      [1, false, null],
      [2, true, parent.id],
      [3, false, parent.id],
      [4, true, null],
    ]);
    expect((await s.activity(b.id)).filter((e) => e.type === "sprint_changed")).toHaveLength(1);
  });

  it("deletes subtasks with their parent", async () => {
    const s = await setup();
    const parent = await s.mkTask(s.web.id, "p");
    const a = await s.mkSub(parent.id, "a");
    expect((await call(s.cookie, "DELETE", `/api/tasks/${parent.id}`)).statusCode).toBe(204);
    expect(await ctx.db.select().from(schema.task).where(eq(schema.task.id, a.id))).toEqual([]);
  });

  it("records a deleted subtask in its parent's history, with its key", async () => {
    const s = await setup();
    const parent = await s.mkTask(s.web.id, "p");
    const a = await s.mkSub(parent.id, "a");
    const editor = await s.member("editor");
    expect((await call(editor.cookie, "DELETE", `/api/tasks/${a.id}`)).statusCode).toBe(204);
    const removed = (await s.activity(parent.id)).filter((e) => e.type === "subtask_removed");
    expect(removed.map((e) => [e.data, e.actorId])).toEqual([[{ key: "WEB-2" }, editor.user.id]]);
  });

  it("keys subtask_removed with the number read under the lock, after a move to another project", async () => {
    const s = await setup();
    const parent = await s.mkTask(s.web.id, "p");
    const a = await s.mkSub(parent.id, "a");
    await s.mkTask(s.int.id, "existing");
    const admin = await s.member("admin");
    const m = (await loadMembership(ctx.db, admin.user.id, s.ws)) as Membership;
    // The family moves (WEB-2 becomes INT-3) once the service has read the task, before its transaction.
    const movedFirst = new Proxy(ctx.db, {
      get(target, prop) {
        if (prop === "transaction") {
          return async (...args: Parameters<typeof target.transaction>) => {
            const res = await call(s.cookie, "POST", `/api/tasks/${parent.id}/move-project`, {
              projectId: s.int.id,
            });
            expect(res.statusCode).toBe(200);
            return target.transaction(...args);
          };
        }
        const value = Reflect.get(target, prop);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    await deleteTask(movedFirst, m, a.id);
    const removed = (await s.activity(parent.id)).filter((e) => e.type === "subtask_removed");
    expect(removed.map((e) => e.data)).toEqual([{ key: "INT-3" }]);
  });

  it("refuses an own-scope member deleting a parent that carries someone else's subtask", async () => {
    const s = await setup();
    await s.customRole("ownwork", { "task.create_backlog": "all", "task.delete": "own" });
    const alice = await s.member("ownwork");
    const mine = (
      await call(alice.cookie, "POST", `/api/projects/${s.web.id}/tasks`, { title: "mine" })
    ).json() as Task;
    const mySub = (await s.sub(mine.id, { title: "my sub" }, alice.cookie)).json() as Task;
    const theirs = await s.mkSub(mine.id, "owner sub");
    const res = await call(alice.cookie, "DELETE", `/api/tasks/${mine.id}`);
    expect(res.statusCode).toBe(403);
    expect(res.json()).toStrictEqual({
      error: { code: "FORBIDDEN", message: "Subtasks of other members prevent deleting this task" },
    });
    for (const id of [mine.id, mySub.id, theirs.id]) expect((await s.row(id))?.id).toBe(id);
    // Without the other member's subtask, her own family goes with the parent.
    expect((await call(s.cookie, "DELETE", `/api/tasks/${theirs.id}`)).statusCode).toBe(204);
    expect((await call(alice.cookie, "DELETE", `/api/tasks/${mine.id}`)).statusCode).toBe(204);
    expect(await s.row(mine.id)).toBeUndefined();
    expect(await s.row(mySub.id)).toBeUndefined();
  });

  it("does not delete a task that moved to an invisible project after the access check", async () => {
    const s = await setup();
    const lim = await s.member("editor", [s.web.id]);
    const m = (await loadMembership(ctx.db, lim.user.id, s.ws)) as Membership;
    const task = await s.mkTask(s.web.id, "t");
    // The route checked access to WEB; the task then moved to INT before the service ran.
    await ctx.db
      .update(schema.task)
      .set({ projectId: s.int.id })
      .where(eq(schema.task.id, task.id));
    await expect(deleteTask(ctx.db, m, task.id)).rejects.toMatchObject({
      status: 404,
      message: "Task not found",
    });
    expect((await s.row(task.id))?.id).toBe(task.id);
  });

  it("checks the subtasks under the project lock, where no subtask can be added", async () => {
    const s = await setup();
    const parent = await s.mkTask(s.web.id, "p");
    const hold = await holdTx(ctx.db, (tx) =>
      tx
        .select({ id: schema.project.id })
        .from(schema.project)
        .where(eq(schema.project.id, s.web.id))
        .for("update"),
    );
    const deleted = call(s.cookie, "DELETE", `/api/tasks/${parent.id}`);
    expect(await stillPending(deleted)).toBe(true);
    await hold.finish();
    expect((await deleted).statusCode).toBe(204);
  });

  describe("closed-sprint subtasks when their done column goes away", () => {
    async function closedFamily() {
      const s = await setup();
      const s1 = await s.mkSprint();
      const parent = await s.mkTask(s.web.id, "p", s1.id);
      const a = await s.mkSub(parent.id, "a");
      await s.start(s1.id);
      await s.moveBoard(parent.id, s.done.id);
      await s.moveBoard(a.id, s.done.id);
      await s.close(s1.id, { type: "backlog" });
      const extra = await call(s.cookie, "POST", `/api/projects/${s.web.id}/columns`, {
        name: "Livré",
        isDone: true,
      });
      expect(extra.statusCode).toBe(201);
      return { s, parent, a, livre: (extra.json() as Col).id };
    }

    it("moves them to another done column when the column is deleted", async () => {
      const { s, parent, a, livre } = await closedFamily();
      const open = s.webCols.find((c) => !c.isDone)?.id;
      const del = await call(s.cookie, "DELETE", `/api/columns/${s.done.id}?moveTo=${open}`);
      expect(del.statusCode).toBe(204);
      expect((await s.row(a.id)).columnId).toBe(livre);
      expect((await s.detail(parent.id)).subtasks.map((t) => t.done)).toEqual([true]);
    });

    it("moves them to another done column when the column stops being done", async () => {
      const { s, parent, a, livre } = await closedFamily();
      const res = await call(s.cookie, "PATCH", `/api/columns/${s.done.id}`, { isDone: false });
      expect(res.statusCode).toBe(200);
      expect((await s.row(a.id)).columnId).toBe(livre);
      expect((await s.detail(parent.id)).subtasks.map((t) => t.done)).toEqual([true]);
    });
  });

  it("checks assignment permission and access when adding a subtask", async () => {
    const s = await setup();
    const parent = await s.mkTask(s.web.id, "p");
    await s.customRole("noassign", { "task.create_backlog": "all" });
    const limited = await s.member("noassign");
    const denied = await s.sub(
      parent.id,
      { title: "x", assigneeId: limited.user.id },
      limited.cookie,
    );
    expect(denied.statusCode).toBe(403);
    const intOnly = await s.member("editor", [s.int.id]);
    const noAccess = await s.sub(parent.id, { title: "x", assigneeId: intOnly.user.id });
    expect(noAccess.statusCode).toBe(400);
    const webMember = await s.member("editor", [s.web.id]);
    const ok = await s.sub(parent.id, { title: "x", assigneeId: webMember.user.id });
    expect([ok.statusCode, (ok.json() as Task).assigneeId]).toEqual([201, webMember.user.id]);
  });

  it("keeps the family together when a sprint closes into the backlog or a new sprint", async () => {
    for (const destination of [{ type: "backlog" }, { type: "new-sprint" }]) {
      const s = await setup();
      const s1 = await s.mkSprint();
      const parent = await s.mkTask(s.web.id, "p", s1.id);
      const a = await s.mkSub(parent.id, "a");
      const b = await s.mkSub(parent.id, "b");
      await s.start(s1.id);
      await s.moveBoard(parent.id, s.done.id);
      await s.moveBoard(a.id, s.done.id);
      const res = await s.close(s1.id, destination);
      expect(res.statusCode).toBe(200);
      const created = (res.json() as { createdSprint?: { id: string } }).createdSprint?.id ?? null;
      expect(destination.type === "new-sprint" ? created !== null : created === null).toBe(true);
      const rows = await Promise.all([parent.id, a.id, b.id].map(s.row));
      expect(rows.map((t) => t?.sprintId)).toEqual([created, created, created]);
      const bl = await s.backlog();
      const shown = created ? bl.sprints.find((x) => x.id === created) : undefined;
      const keys = (shown?.tasks ?? bl.backlog.tasks).map((t) => t.key);
      expect(keys).toEqual(["WEB-1"]);
    }
  });
});
