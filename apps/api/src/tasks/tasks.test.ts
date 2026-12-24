import { createId } from "@paralleldrive/cuid2";
import { schema } from "@sp/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestContext } from "../testing/context";
import { addMember, createUser, signIn } from "../testing/factories";

type Ctx = Awaited<ReturnType<typeof createTestContext>>;
type Task = {
  id: string;
  projectId: string;
  key: string;
  number: number;
  columnId: string;
  sprintId: string | null;
  assigneeId: string | null;
  authorId: string;
  planRank: string;
  boardRank: string;
  title: string;
  priority: string;
};
type Col = { id: string; isDone: boolean };

describe("tasks", () => {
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

  async function setup(key = "WEB") {
    n++;
    const email = `owner${n}@example.com`;
    const owner = await createUser(ctx, { email });
    const ws = (
      await call(root, "POST", "/api/workspaces", { name: `WS ${n}`, ownerEmail: email })
    ).json().id as string;
    const cookie = await signIn(ctx.app, email);
    const mkProject = async (k: string) =>
      (
        await call(cookie, "POST", `/api/workspaces/${ws}/projects`, { name: k, key: k })
      ).json() as {
        id: string;
      };
    const project = await mkProject(key);
    const create = async (projectId: string, body: object, as = cookie) =>
      call(as, "POST", `/api/projects/${projectId}/tasks`, body);
    const member = async (roleKey: string, projectIds?: string[]) => {
      n++;
      const email = `m${n}@example.com`;
      const u = await createUser(ctx, { email });
      await addMember(ctx, { workspaceId: ws, userId: u.id, roleKey, projectIds });
      return { id: u.id, cookie: await signIn(ctx.app, email) };
    };
    const sprint = async (projectId: string, status: "planned" | "closed" = "planned") => {
      const id = createId();
      await ctx.db.insert(schema.sprint).values({ id, projectId, number: ++n, name: "S", status });
      return id;
    };
    return { cookie, ws, owner, project, mkProject, create, member, sprint };
  }

  it("numbers tasks per project, in the first non-done column, in the backlog", async () => {
    const s = await setup();
    const cols = (
      await call(s.cookie, "GET", `/api/projects/${s.project.id}/columns`)
    ).json() as Col[];
    const first = cols.find((c) => !c.isDone);
    const a = await s.create(s.project.id, { title: "A" });
    expect(a.statusCode).toBe(201);
    expect(a.json()).toMatchObject({
      key: "WEB-1",
      number: 1,
      sprintId: null,
      columnId: first?.id,
      priority: "none",
      authorId: s.owner.id,
    });
    expect((await s.create(s.project.id, { title: "B" })).json()).toMatchObject({ key: "WEB-2" });
    const b = (await s.create(s.project.id, { title: "C" })).json() as Task;
    expect(b.planRank > (a.json() as Task).planRank).toBe(true);
    expect(b.boardRank > (a.json() as Task).boardRank).toBe(true);
  });

  it("gives distinct numbers 1..10 to ten parallel creations", async () => {
    const s = await setup();
    const res = await Promise.all(
      Array.from({ length: 10 }, (_, i) => s.create(s.project.id, { title: `T${i}` })),
    );
    expect(res.map((r) => r.statusCode)).toEqual(Array(10).fill(201));
    const numbers = res.map((r) => (r.json() as Task).number).sort((x, y) => x - y);
    expect(numbers).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    const ranks = new Set(res.map((r) => (r.json() as Task).planRank));
    expect(ranks.size).toBe(10);
  });

  it("gets a task by id and by number; hidden from members without project access", async () => {
    const s = await setup();
    const p2 = await s.mkProject("TWO");
    const t1 = (await s.create(s.project.id, { title: "A" })).json() as Task;
    const t2 = (await s.create(p2.id, { title: "B" })).json() as Task;
    expect((await call(s.cookie, "GET", `/api/tasks/${t1.id}`)).json()).toMatchObject({
      id: t1.id,
      key: "WEB-1",
    });
    const byNum = await call(s.cookie, "GET", `/api/projects/${s.project.id}/tasks/by-number/1`);
    expect(byNum.json()).toMatchObject({ id: t1.id });
    expect(
      (await call(s.cookie, "GET", `/api/projects/${s.project.id}/tasks/by-number/99`)).statusCode,
    ).toBe(404);

    const limited = await s.member("editor", [s.project.id]);
    expect((await call(limited.cookie, "GET", `/api/tasks/${t1.id}`)).statusCode).toBe(200);
    expect((await call(limited.cookie, "GET", `/api/tasks/${t2.id}`)).statusCode).toBe(404);
    expect(
      (await call(limited.cookie, "GET", `/api/projects/${p2.id}/tasks/by-number/1`)).statusCode,
    ).toBe(404);
  });

  it("creates in a sprint with task.create_sprint, rejecting foreign or closed sprints", async () => {
    const s = await setup();
    const p2 = await s.mkProject("TWO");
    const sp = await s.sprint(s.project.id);
    const ok = await s.create(s.project.id, { title: "A", sprintId: sp });
    expect(ok.statusCode).toBe(201);
    expect((ok.json() as Task).sprintId).toBe(sp);
    expect(
      (await s.create(s.project.id, { title: "A", sprintId: await s.sprint(p2.id) })).statusCode,
    ).toBe(400);
    expect(
      (
        await s.create(s.project.id, {
          title: "A",
          sprintId: await s.sprint(s.project.id, "closed"),
        })
      ).statusCode,
    ).toBe(400);
  });

  it("ranks are per section: sprint and backlog are independent", async () => {
    const s = await setup();
    const sp = await s.sprint(s.project.id);
    const b1 = (await s.create(s.project.id, { title: "b1" })).json() as Task;
    const s1 = (await s.create(s.project.id, { title: "s1", sprintId: sp })).json() as Task;
    expect(s1.planRank).toBe(b1.planRank);
  });

  it("enforces permissions with a custom role (own scope)", async () => {
    const s = await setup();
    await ctx.db.insert(schema.role).values({
      id: createId(),
      workspaceId: s.ws,
      key: "custom",
      name: "Custom",
      grants: { "task.create_backlog": "all", "task.update": "own" },
      builtIn: false,
    });
    const u = await s.member("custom");
    const mine = (await s.create(s.project.id, { title: "mine" }, u.cookie)).json() as Task;
    const theirs = (await s.create(s.project.id, { title: "theirs" })).json() as Task;
    const ok = await call(u.cookie, "PATCH", `/api/tasks/${mine.id}`, { title: "renamed" });
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toMatchObject({ title: "renamed" });
    expect(
      (await call(u.cookie, "PATCH", `/api/tasks/${theirs.id}`, { title: "x" })).statusCode,
    ).toBe(403);
    const sp = await s.sprint(s.project.id);
    expect((await s.create(s.project.id, { title: "x", sprintId: sp }, u.cookie)).statusCode).toBe(
      403,
    );
    expect((await call(u.cookie, "DELETE", `/api/tasks/${mine.id}`)).statusCode).toBe(403);
    const reader = await s.member("reader");
    expect((await s.create(s.project.id, { title: "x" }, reader.cookie)).statusCode).toBe(403);
  });

  it("assignee must have project access (400) and creation with assignee needs task.assign", async () => {
    const s = await setup();
    const p2 = await s.mkProject("TWO");
    const noAccess = await s.member("editor", [p2.id]);
    const ok = await s.member("editor");
    expect((await s.create(s.project.id, { title: "x", assigneeId: noAccess.id })).statusCode).toBe(
      400,
    );
    const created = await s.create(s.project.id, { title: "x", assigneeId: ok.id });
    expect(created.statusCode).toBe(201);
    expect((created.json() as Task).assigneeId).toBe(ok.id);

    const t = (await s.create(s.project.id, { title: "y" })).json() as Task;
    expect(
      (await call(s.cookie, "PATCH", `/api/tasks/${t.id}`, { assigneeId: noAccess.id })).statusCode,
    ).toBe(400);
    const assigned = await call(s.cookie, "PATCH", `/api/tasks/${t.id}`, { assigneeId: ok.id });
    expect(assigned.json()).toMatchObject({ assigneeId: ok.id });
    const cleared = await call(s.cookie, "PATCH", `/api/tasks/${t.id}`, { assigneeId: null });
    expect(cleared.json()).toMatchObject({ assigneeId: null });

    await ctx.db.insert(schema.role).values({
      id: createId(),
      workspaceId: s.ws,
      key: "noassign",
      name: "NoAssign",
      grants: { "task.create_backlog": "all", "task.update": "all" },
      builtIn: false,
    });
    const na = await s.member("noassign");
    expect(
      (await s.create(s.project.id, { title: "z", assigneeId: ok.id }, na.cookie)).statusCode,
    ).toBe(403);
    // PATCH with fields + assignee: all checks happen before any write.
    const mine = (await s.create(s.project.id, { title: "orig" }, na.cookie)).json() as Task;
    const both = await call(na.cookie, "PATCH", `/api/tasks/${mine.id}`, {
      title: "changed",
      assigneeId: ok.id,
    });
    expect(both.statusCode).toBe(403);
    expect((await call(s.cookie, "GET", `/api/tasks/${mine.id}`)).json()).toMatchObject({
      title: "orig",
      assigneeId: null,
    });
  });

  it("updates fields and deletes", async () => {
    const s = await setup();
    const t = (await s.create(s.project.id, { title: "A" })).json() as Task;
    const res = await call(s.cookie, "PATCH", `/api/tasks/${t.id}`, {
      priority: "high",
      description: "d",
      descriptionVersion: 1,
      startDate: "2026-01-01",
      dueDate: "2026-01-31",
    });
    expect(res.json()).toMatchObject({
      priority: "high",
      description: "d",
      startDate: "2026-01-01",
      dueDate: "2026-01-31",
    });
    expect((await call(s.cookie, "DELETE", `/api/tasks/${t.id}`)).statusCode).toBe(204);
    expect((await call(s.cookie, "GET", `/api/tasks/${t.id}`)).statusCode).toBe(404);
  });

  it("move-project renumbers, clears sprint and drops an assignee without access", async () => {
    const s = await setup();
    const p2 = await s.mkProject("TWO");
    await s.create(p2.id, { title: "existing" });
    const only1 = await s.member("editor", [s.project.id]);
    const sp = await s.sprint(s.project.id);
    const t = (
      await s.create(s.project.id, { title: "A", sprintId: sp, assigneeId: only1.id })
    ).json() as Task;
    const moved = await call(s.cookie, "POST", `/api/tasks/${t.id}/move-project`, {
      projectId: p2.id,
    });
    expect(moved.statusCode).toBe(200);
    const body = moved.json() as Task;
    expect(body).toMatchObject({
      id: t.id,
      projectId: p2.id,
      key: "TWO-2",
      number: 2,
      sprintId: null,
      assigneeId: null,
    });
    const cols = (await call(s.cookie, "GET", `/api/projects/${p2.id}/columns`)).json() as Col[];
    expect(body.columnId).toBe(cols.find((c) => !c.isDone)?.id);

    const full = await s.member("editor");
    const t2 = (await s.create(s.project.id, { title: "B", assigneeId: full.id })).json() as Task;
    const m2 = await call(s.cookie, "POST", `/api/tasks/${t2.id}/move-project`, {
      projectId: p2.id,
    });
    expect(m2.json()).toMatchObject({ assigneeId: full.id });
  });

  it("move-project: target must be visible (404) and permit task.create_backlog (403)", async () => {
    const s = await setup();
    const p2 = await s.mkProject("TWO");
    const t = (await s.create(s.project.id, { title: "A" })).json() as Task;
    const limited = await s.member("editor", [s.project.id]);
    expect(
      (await call(limited.cookie, "POST", `/api/tasks/${t.id}/move-project`, { projectId: p2.id }))
        .statusCode,
    ).toBe(404);
    expect(
      (await call(s.cookie, "POST", `/api/tasks/${t.id}/move-project`, { projectId: "nope" }))
        .statusCode,
    ).toBe(404);
    expect(
      (await call(s.cookie, "POST", `/api/tasks/${t.id}/move-project`, { projectId: s.project.id }))
        .statusCode,
    ).toBe(400);
    await ctx.db.insert(schema.role).values({
      id: createId(),
      workspaceId: s.ws,
      key: "mover",
      name: "Mover",
      grants: { "task.move": "all" },
      builtIn: false,
    });
    const mover = await s.member("mover");
    expect(
      (await call(mover.cookie, "POST", `/api/tasks/${t.id}/move-project`, { projectId: p2.id }))
        .statusCode,
    ).toBe(403);
  });

  it("member narrowed to selected projects loses assignments in other projects", async () => {
    const s = await setup();
    const p2 = await s.mkProject("TWO");
    const u = await s.member("editor");
    const t1 = (await s.create(s.project.id, { title: "a", assigneeId: u.id })).json() as Task;
    const t2 = (await s.create(p2.id, { title: "b", assigneeId: u.id })).json() as Task;
    const res = await call(s.cookie, "PATCH", `/api/workspaces/${s.ws}/members/${u.id}`, {
      projectAccess: { projectIds: [s.project.id] },
    });
    expect(res.statusCode).toBe(204);
    expect((await call(s.cookie, "GET", `/api/tasks/${t2.id}`)).json()).toMatchObject({
      assigneeId: null,
    });
    expect((await call(s.cookie, "GET", `/api/tasks/${t1.id}`)).json()).toMatchObject({
      assigneeId: u.id,
    });
  });

  it("deleting a column with moveTo relocates API-created tasks", async () => {
    const s = await setup();
    const cols = (
      await call(s.cookie, "GET", `/api/projects/${s.project.id}/columns`)
    ).json() as Col[];
    const [from, to] = cols.filter((c) => !c.isDone);
    const t = (await s.create(s.project.id, { title: "A" })).json() as Task;
    expect(t.columnId).toBe(from?.id);
    const del = await call(s.cookie, "DELETE", `/api/columns/${from?.id}?moveTo=${to?.id}`);
    expect(del.statusCode).toBe(204);
    expect((await call(s.cookie, "GET", `/api/tasks/${t.id}`)).json()).toMatchObject({
      columnId: to?.id,
    });
  });
});
