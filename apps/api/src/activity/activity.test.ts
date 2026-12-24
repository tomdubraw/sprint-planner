import { schema } from "@sp/db";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestContext } from "../testing/context";
import { addMember, createUser, signIn } from "../testing/factories";

type Ctx = Awaited<ReturnType<typeof createTestContext>>;
type Col = { id: string; name: string; isDone: boolean };
type Task = { id: string };
type Entry = {
  id: string;
  type: string;
  actorId: string;
  data: Record<string, unknown>;
  createdAt: string;
};

describe("task activity", () => {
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

  const lastOf = async (list: (id: string) => Promise<Entry[]>, id: string) => {
    const all = await list(id);
    return all[all.length - 1] as Entry;
  };

  async function setup() {
    n++;
    const email = `act${n}@example.com`;
    const user = await createUser(ctx, { email });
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
    const mkSprint = async () =>
      (await call(cookie, "POST", `/api/projects/${project.id}/sprints`, {})).json() as {
        id: string;
        name: string;
      };
    const mkTask = async (title: string, sprintId: string | null = null) =>
      (
        await call(cookie, "POST", `/api/projects/${project.id}/tasks`, { title, sprintId })
      ).json() as Task;
    const activity = async (taskId: string, as = cookie) =>
      (await call(as, "GET", `/api/tasks/${taskId}/activity`)).json() as Entry[];
    const second = await createUser(ctx, { email: `act${n}-admin@example.com` });
    await addMember(ctx, { workspaceId: ws, userId: second.id, roleKey: "admin" });
    const secondCookie = await signIn(ctx.app, `act${n}-admin@example.com`);
    const task = async (id: string) =>
      (await call(cookie, "GET", `/api/tasks/${id}`)).json() as {
        planRank: string;
        boardRank: string;
      };
    return {
      ws,
      user,
      cookie,
      second,
      secondCookie,
      project,
      cols,
      mkProject,
      mkSprint,
      mkTask,
      activity,
      task,
    };
  }

  it("records creation with the author as actor", async () => {
    const s = await setup();
    const t = await s.mkTask("Hello");
    const entries = await s.activity(t.id);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ type: "created", actorId: s.user.id, data: {} });
  });

  it("records one field_changed per real change, in order, and nothing for a no-op", async () => {
    const s = await setup();
    const t = await s.mkTask("Old");
    const res = await call(s.cookie, "PATCH", `/api/tasks/${t.id}`, {
      title: "New",
      priority: "high",
    });
    expect(res.statusCode).toBe(200);
    const entries = (await s.activity(t.id)).slice(1);
    expect(entries.map((e) => [e.type, e.data])).toEqual([
      ["field_changed", { field: "title", from: "Old", to: "New" }],
      ["field_changed", { field: "priority", from: "none", to: "high" }],
    ]);

    await call(s.cookie, "PATCH", `/api/tasks/${t.id}`, { title: "New", priority: "high" });
    expect(await s.activity(t.id)).toHaveLength(3);
  });

  it("records description changes without values and assignee by id", async () => {
    const s = await setup();
    const t = await s.mkTask("T");
    await call(s.cookie, "PATCH", `/api/tasks/${t.id}`, {
      description: "secret text",
      descriptionVersion: 1,
      assigneeId: s.user.id,
      dueDate: "2026-12-31",
    });
    const entries = (await s.activity(t.id)).slice(1);
    expect(entries.map((e) => e.data)).toEqual([
      { field: "description" },
      { field: "dueDate", from: null, to: "2026-12-31" },
      { field: "assignee", from: null, to: s.user.id },
    ]);
  });

  it("records status_changed with column names, nothing when reordering in place", async () => {
    const s = await setup();
    const a = await s.mkTask("A");
    const b = await s.mkTask("B");
    const [todo, , done] = s.cols as [Col, Col, Col];
    await call(s.cookie, "POST", `/api/tasks/${a.id}/move-board`, { columnId: done.id });
    expect((await s.activity(a.id)).slice(1)).toMatchObject([
      {
        type: "status_changed",
        actorId: s.user.id,
        data: { from: { id: todo.id, name: todo.name }, to: { id: done.id, name: done.name } },
      },
    ]);
    const c = await s.mkTask("C");
    const d = await s.mkTask("D");
    const before = (await s.task(d.id)).boardRank;
    const res = await call(s.cookie, "POST", `/api/tasks/${d.id}/move-board`, {
      columnId: todo.id,
      beforeTaskId: b.id,
    });
    expect(res.statusCode).toBe(200);
    expect((await s.task(d.id)).boardRank).not.toBe(before);
    expect(await s.activity(d.id)).toHaveLength(1);
    expect(await s.activity(c.id)).toHaveLength(1);

    const rename = await call(s.cookie, "PATCH", `/api/columns/${done.id}`, { name: "Shipped" });
    expect(rename.statusCode).toBe(200);
    expect(((await s.activity(a.id))[1] as Entry).data.to as { name: string }).toMatchObject({
      name: done.name,
    });
  });

  it("records sprint_changed for move-plan and bulk-move, not for reordering", async () => {
    const s = await setup();
    const sp = await s.mkSprint();
    const a = await s.mkTask("A");
    const b = await s.mkTask("B");
    const c = await s.mkTask("C");
    await call(s.cookie, "POST", `/api/tasks/${a.id}/move-plan`, { sprintId: sp.id });
    expect((await s.activity(a.id)).slice(1)).toMatchObject([
      {
        type: "sprint_changed",
        data: { from: null, to: { id: sp.id, name: sp.name } },
      },
    ]);
    await call(s.cookie, "POST", `/api/tasks/${c.id}/move-plan`, { sprintId: sp.id });
    const rankBefore = (await s.task(c.id)).planRank;
    const reorder = await call(s.cookie, "POST", `/api/tasks/${c.id}/move-plan`, {
      sprintId: sp.id,
      beforeTaskId: a.id,
    });
    expect(reorder.statusCode).toBe(200);
    expect((await s.task(c.id)).planRank).not.toBe(rankBefore);
    expect(await s.activity(c.id)).toHaveLength(2);
    expect(await s.activity(a.id)).toHaveLength(2);

    await call(s.cookie, "POST", `/api/projects/${s.project.id}/tasks/bulk-move-plan`, {
      taskIds: [b.id],
      sprintId: sp.id,
    });
    expect((await s.activity(b.id)).slice(1)).toMatchObject([
      { type: "sprint_changed", data: { from: null, to: { id: sp.id } } },
    ]);
    const sp2 = await s.mkSprint();
    await call(s.cookie, "POST", `/api/projects/${s.project.id}/tasks/bulk-move-plan`, {
      taskIds: [a.id, b.id],
      sprintId: sp2.id,
    });
    for (const t of [a, b]) {
      expect(await lastOf(s.activity, t.id)).toMatchObject({
        type: "sprint_changed",
        data: { from: { id: sp.id, name: sp.name }, to: { id: sp2.id, name: sp2.name } },
      });
    }
    await call(s.cookie, "POST", `/api/projects/${s.project.id}/tasks/bulk-move-plan`, {
      taskIds: [b.id],
      sprintId: sp2.id,
    });
    expect(await s.activity(b.id)).toHaveLength(3);
  });

  /** Un sprint actif clos par un autre membre que l'auteur ; renvoie les tâches et la réponse. */
  async function closeWith(
    s: Awaited<ReturnType<typeof setup>>,
    destination: (planned: { id: string }) => object,
  ) {
    const sp = await s.mkSprint();
    const planned = await s.mkSprint();
    const open = await s.mkTask("Open", sp.id);
    const finished = await s.mkTask("Finished", sp.id);
    const done = s.cols.find((c) => c.isDone) as Col;
    await call(s.cookie, "POST", `/api/tasks/${finished.id}/move-board`, { columnId: done.id });
    await call(s.cookie, "POST", `/api/sprints/${sp.id}/start`, {
      startDate: "2026-01-01",
      endDate: "2026-01-14",
    });
    const res = await call(s.secondCookie, "POST", `/api/sprints/${sp.id}/close`, {
      destination: destination(planned),
    });
    expect(res.statusCode).toBe(200);
    return { sp, planned, open, finished, done, body: res.json() };
  }

  it("records sprint_changed on close carry-over to a new sprint (actor = closer)", async () => {
    const s = await setup();
    const c = await closeWith(s, () => ({ type: "new-sprint" }));
    const next = c.body.createdSprint as { id: string; name: string };
    expect(await lastOf(s.activity, c.open.id)).toMatchObject({
      type: "sprint_changed",
      actorId: s.second.id,
      data: { from: { id: c.sp.id, name: c.sp.name }, to: { id: next.id, name: next.name } },
    });
    expect((await s.activity(c.finished.id)).map((e) => e.type)).not.toContain("sprint_changed");
  });

  it("records sprint_changed on close carry-over to an existing sprint and to the backlog", async () => {
    const s = await setup();
    const c = await closeWith(s, (planned) => ({ type: "sprint", sprintId: planned.id }));
    expect(await lastOf(s.activity, c.open.id)).toMatchObject({
      type: "sprint_changed",
      actorId: s.second.id,
      data: {
        from: { id: c.sp.id, name: c.sp.name },
        to: { id: c.planned.id, name: c.planned.name },
      },
    });

    const s2 = await setup();
    const b = await closeWith(s2, () => ({ type: "backlog" }));
    expect(await lastOf(s2.activity, b.open.id)).toMatchObject({
      type: "sprint_changed",
      actorId: s2.second.id,
      data: { from: { id: b.sp.id, name: b.sp.name }, to: null },
    });
  });

  it("records sprint_changed on sprint delete, with the actor", async () => {
    const s = await setup();
    const planned = await s.mkSprint();
    const t = await s.mkTask("In planned", planned.id);
    const res = await call(s.secondCookie, "DELETE", `/api/sprints/${planned.id}`);
    expect(res.statusCode).toBe(204);
    expect(await lastOf(s.activity, t.id)).toMatchObject({
      type: "sprint_changed",
      actorId: s.second.id,
      data: { from: { id: planned.id, name: planned.name }, to: null },
    });
  });

  it("records status_changed when a column is deleted with moveTo", async () => {
    const s = await setup();
    const t = await s.mkTask("A");
    const [todo, doing] = s.cols as [Col, Col];
    const res = await call(s.secondCookie, "DELETE", `/api/columns/${todo.id}?moveTo=${doing.id}`);
    expect(res.statusCode).toBe(204);
    expect(await lastOf(s.activity, t.id)).toMatchObject({
      type: "status_changed",
      actorId: s.second.id,
      data: { from: { id: todo.id, name: todo.name }, to: { id: doing.id, name: doing.name } },
    });
  });

  it("deleting a column logs where closed-sprint tasks really land", async () => {
    const s = await setup();
    const released = (
      await call(s.cookie, "POST", `/api/projects/${s.project.id}/columns`, {
        name: "Released",
        isDone: true,
      })
    ).json() as Col;
    const c = await closeWith(s, () => ({ type: "backlog" }));
    const todo = s.cols[0] as Col;
    const res = await call(s.secondCookie, "DELETE", `/api/columns/${c.done.id}?moveTo=${todo.id}`);
    expect(res.statusCode).toBe(204);
    expect(await lastOf(s.activity, c.finished.id)).toMatchObject({
      type: "status_changed",
      actorId: s.second.id,
      data: {
        from: { id: c.done.id, name: c.done.name },
        to: { id: released.id, name: "Released" },
      },
    });
  });

  it("records status_changed when a done column stops being done", async () => {
    const s = await setup();
    const released = (
      await call(s.cookie, "POST", `/api/projects/${s.project.id}/columns`, {
        name: "Released",
        isDone: true,
      })
    ).json() as Col;
    const c = await closeWith(s, () => ({ type: "backlog" }));
    const res = await call(s.secondCookie, "PATCH", `/api/columns/${c.done.id}`, {
      isDone: false,
    });
    expect(res.statusCode).toBe(200);
    expect(await lastOf(s.activity, c.finished.id)).toMatchObject({
      type: "status_changed",
      actorId: s.second.id,
      data: {
        from: { id: c.done.id, name: c.done.name },
        to: { id: released.id, name: "Released" },
      },
    });
  });

  it("records an assignee removal when a member is removed or loses project access", async () => {
    const s = await setup();
    const m = await createUser(ctx, { email: `asg${n}@example.com` });
    await addMember(ctx, { workspaceId: s.ws, userId: m.id, roleKey: "editor" });
    const t = await s.mkTask("A");
    await call(s.cookie, "PATCH", `/api/tasks/${t.id}`, { assigneeId: m.id });
    const res = await call(s.secondCookie, "DELETE", `/api/workspaces/${s.ws}/members/${m.id}`);
    expect(res.statusCode).toBe(204);
    expect(await lastOf(s.activity, t.id)).toMatchObject({
      type: "field_changed",
      actorId: s.second.id,
      data: { field: "assignee", from: m.id, to: null },
    });

    const m2 = await createUser(ctx, { email: `asg2-${n}@example.com` });
    await addMember(ctx, { workspaceId: s.ws, userId: m2.id, roleKey: "editor" });
    const t2 = await s.mkTask("B");
    await call(s.cookie, "PATCH", `/api/tasks/${t2.id}`, { assigneeId: m2.id });
    const other = await s.mkProject("OTH");
    const patch = await call(s.cookie, "PATCH", `/api/workspaces/${s.ws}/members/${m2.id}`, {
      projectAccess: { projectIds: [other.id] },
    });
    expect(patch.statusCode).toBe(204);
    expect(await lastOf(s.activity, t2.id)).toMatchObject({
      type: "field_changed",
      actorId: s.user.id,
      data: { field: "assignee", from: m2.id, to: null },
    });
  });

  it("records project_moved with both keys", async () => {
    const s = await setup();
    const other = await s.mkProject("INT");
    const t = await s.mkTask("A");
    const res = await call(s.cookie, "POST", `/api/tasks/${t.id}/move-project`, {
      projectId: other.id,
    });
    expect(res.statusCode).toBe(200);
    expect(await lastOf(s.activity, t.id)).toMatchObject({
      type: "project_moved",
      data: { fromKey: "WEB-1", toKey: "INT-1" },
    });
  });

  it("returns 404 for a limited member outside the project", async () => {
    const s = await setup();
    const p2 = await s.mkProject("OTH");
    const t = await s.mkTask("A");
    const other = await s.mkTask("B");
    const u = await createUser(ctx, { email: `lim${n}@example.com` });
    await addMember(ctx, {
      workspaceId: s.ws,
      userId: u.id,
      roleKey: "editor",
      projectIds: [p2.id],
    });
    const lim = await signIn(ctx.app, `lim${n}@example.com`);
    expect((await call(lim, "GET", `/api/tasks/${t.id}/activity`)).statusCode).toBe(404);
    expect((await s.activity(other.id)).length).toBe(1);
  });

  it("hides history written in a project the member cannot see after a project move", async () => {
    const s = await setup();
    const inte = await s.mkProject("INT");
    const t = await s.mkTask("A");
    await call(s.cookie, "PATCH", `/api/tasks/${t.id}`, { title: "A2" });
    await call(s.cookie, "POST", `/api/tasks/${t.id}/move-project`, { projectId: inte.id });
    await call(s.cookie, "PATCH", `/api/tasks/${t.id}`, { title: "A3" });
    const u = await createUser(ctx, { email: `intonly${n}@example.com` });
    await addMember(ctx, {
      workspaceId: s.ws,
      userId: u.id,
      roleKey: "editor",
      projectIds: [inte.id],
    });
    const lim = await signIn(ctx.app, `intonly${n}@example.com`);

    const seen = await s.activity(t.id, lim);
    expect(seen.map((e) => e.type)).toEqual(["project_moved", "field_changed"]);
    expect(seen[0]?.data).toEqual({ fromKey: null, fromProjectId: null, toKey: "INT-1" });
    expect(seen[1]?.data).toMatchObject({ field: "title", from: "A2", to: "A3" });

    const all = await s.activity(t.id);
    expect(all.map((e) => e.type)).toEqual([
      "created",
      "field_changed",
      "project_moved",
      "field_changed",
    ]);
    expect(all[2]?.data).toMatchObject({ fromKey: "WEB-1", toKey: "INT-1" });
  });

  it("is deleted with its task", async () => {
    const s = await setup();
    const t = await s.mkTask("A");
    await call(s.cookie, "DELETE", `/api/tasks/${t.id}`);
    expect(
      await ctx.db.select().from(schema.taskActivity).where(eq(schema.taskActivity.taskId, t.id)),
    ).toHaveLength(0);
  });
});
