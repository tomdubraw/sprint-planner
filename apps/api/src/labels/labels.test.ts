import { createId } from "@paralleldrive/cuid2";
import { schema } from "@sp/db";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestContext } from "../testing/context";
import { addMember, createUser, signIn } from "../testing/factories";

type Ctx = Awaited<ReturnType<typeof createTestContext>>;
type Label = { id: string; workspaceId: string; name: string; color: string };
type Task = { id: string; labelIds?: string[] };

describe("labels", () => {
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
    method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE",
    url: string,
    payload?: object,
  ) => ctx.app.inject({ method, url, headers: { cookie }, payload });

  async function mkWorkspace() {
    n++;
    const ownerEmail = `lb-owner${n}@example.com`;
    await createUser(ctx, { email: ownerEmail });
    const ws = (await call(root, "POST", "/api/workspaces", { name: `WS ${n}`, ownerEmail })).json()
      .id as string;
    return { ws, cookie: await signIn(ctx.app, ownerEmail) };
  }

  async function setup() {
    const { ws, cookie } = await mkWorkspace();
    const project = (
      await call(cookie, "POST", `/api/workspaces/${ws}/projects`, { name: "WEB", key: "WEB" })
    ).json() as { id: string };
    const task = async (title = "T", sprintId: string | null = null) =>
      (
        await call(cookie, "POST", `/api/projects/${project.id}/tasks`, { title, sprintId })
      ).json() as Task;
    const label = async (name: string, color = "red", as = cookie) =>
      call(as, "POST", `/api/workspaces/${ws}/labels`, { name, color });
    const mkLabel = async (name: string, color = "red") =>
      (await label(name, color)).json() as Label;
    const put = (taskId: string, labelIds: string[], as = cookie) =>
      call(as, "PUT", `/api/tasks/${taskId}/labels`, { labelIds });
    const detail = async (id: string) =>
      (await call(cookie, "GET", `/api/tasks/${id}`)).json() as Task;
    const activity = async (taskId: string) =>
      (await call(cookie, "GET", `/api/tasks/${taskId}/activity`)).json() as {
        type: string;
        data: Record<string, unknown>;
      }[];
    const member = async (roleKey: string) => {
      n++;
      const email = `lb-m${n}@example.com`;
      const user = await createUser(ctx, { email });
      await addMember(ctx, { workspaceId: ws, userId: user.id, roleKey });
      return { user, cookie: await signIn(ctx.app, email) };
    };
    return { ws, cookie, project, task, label, mkLabel, put, detail, activity, member };
  }

  it("rejects a name already taken, ignoring case, and allows the same name elsewhere", async () => {
    const s = await setup();
    expect((await s.label("Bug", "red")).statusCode).toBe(201);
    const dup = await s.label("bug", "blue");
    expect(dup.statusCode).toBe(409);
    expect(dup.json().error.code).toBe("CONFLICT");
    const rows = await ctx.db.select().from(schema.label).where(eq(schema.label.workspaceId, s.ws));
    expect(rows.map((r) => r.name)).toEqual(["Bug"]);
    const other = await mkWorkspace();
    const res = await call(other.cookie, "POST", `/api/workspaces/${other.ws}/labels`, {
      name: "Bug",
      color: "red",
    });
    expect(res.statusCode).toBe(201);
  });

  it("validates name and color", async () => {
    const s = await setup();
    expect((await s.label("   ", "red")).statusCode).toBe(400);
    expect((await s.label("X", "magenta")).statusCode).toBe(400);
  });

  it("lets a reader list but not create; an editor creates", async () => {
    const s = await setup();
    await s.mkLabel("Bug");
    const reader = await s.member("reader");
    const list = await call(reader.cookie, "GET", `/api/workspaces/${s.ws}/labels`);
    expect(list.statusCode).toBe(200);
    expect((list.json() as Label[]).map((l) => l.name)).toEqual(["Bug"]);
    expect((await s.label("UX", "blue", reader.cookie)).statusCode).toBe(403);
    const editor = await s.member("editor");
    expect((await s.label("UX", "blue", editor.cookie)).statusCode).toBe(201);
  });

  it("hides a workspace from non-members (404)", async () => {
    const s = await setup();
    const other = await mkWorkspace();
    expect((await call(other.cookie, "GET", `/api/workspaces/${s.ws}/labels`)).statusCode).toBe(
      404,
    );
  });

  it("lists labels ordered by name, ignoring case", async () => {
    const s = await setup();
    for (const name of ["banana", "Cherry", "apple"]) await s.mkLabel(name);
    const list = (await call(s.cookie, "GET", `/api/workspaces/${s.ws}/labels`)).json() as Label[];
    expect(list.map((l) => l.name)).toEqual(["apple", "banana", "Cherry"]);
  });

  it("renames and recolors; a taken name is 409; permission and scope enforced", async () => {
    const s = await setup();
    const bug = await s.mkLabel("Bug");
    const ux = await s.mkLabel("UX", "blue");
    const url = (id: string) => `/api/workspaces/${s.ws}/labels/${id}`;
    const ok = await call(s.cookie, "PATCH", url(bug.id), { name: "Defect", color: "orange" });
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toMatchObject({ id: bug.id, name: "Defect", color: "orange" });
    // Changing only the case of its own name is allowed.
    expect((await call(s.cookie, "PATCH", url(bug.id), { name: "defect" })).statusCode).toBe(200);
    expect((await call(s.cookie, "PATCH", url(ux.id), { name: "DEFECT" })).statusCode).toBe(409);
    const reader = await s.member("reader");
    expect((await call(reader.cookie, "PATCH", url(ux.id), { name: "Z" })).statusCode).toBe(403);
    expect((await call(reader.cookie, "DELETE", url(ux.id))).statusCode).toBe(403);
    // A label of another workspace is unknown here.
    const other = await mkWorkspace();
    const foreign = (
      await call(other.cookie, "POST", `/api/workspaces/${other.ws}/labels`, {
        name: "F",
        color: "red",
      })
    ).json() as Label;
    expect((await call(s.cookie, "PATCH", url(foreign.id), { name: "Z" })).statusCode).toBe(404);
    expect((await call(s.cookie, "DELETE", url(foreign.id))).statusCode).toBe(404);
    const still = await ctx.db.select().from(schema.label).where(eq(schema.label.id, foreign.id));
    expect(still.map((l) => [l.name, l.workspaceId])).toEqual([["F", other.ws]]);
  });

  it("replaces a task's labels, exposes them in name order on detail and views, logs the change", async () => {
    const s = await setup();
    const bug = await s.mkLabel("Bug");
    const ux = await s.mkLabel("UX", "blue");
    const api = await s.mkLabel("api", "green");
    const t = await s.task("WEB-1");
    expect((await s.detail(t.id)).labelIds).toEqual([]);

    const res = await s.put(t.id, [ux.id, bug.id, ux.id]);
    expect(res.statusCode).toBe(200);
    // Case-insensitive name order: Bug < UX.
    expect(res.json()).toEqual({ labelIds: [bug.id, ux.id] });
    expect((await s.detail(t.id)).labelIds).toEqual([bug.id, ux.id]);
    const rows = await ctx.db
      .select()
      .from(schema.taskLabel)
      .where(eq(schema.taskLabel.taskId, t.id));
    expect(rows).toHaveLength(2);

    const backlog = (await call(s.cookie, "GET", `/api/projects/${s.project.id}/backlog`)).json();
    expect(backlog.backlog.tasks[0].labelIds).toEqual([bug.id, ux.id]);

    const changed = (await s.activity(t.id)).filter((a) => a.type === "labels_changed");
    expect(changed).toHaveLength(1);
    expect(changed[0]?.data).toEqual({ added: ["Bug", "UX"], removed: [] });

    // Same set again (any order, duplicates): no new entry.
    expect((await s.put(t.id, [bug.id, ux.id, bug.id])).statusCode).toBe(200);
    expect((await s.activity(t.id)).filter((a) => a.type === "labels_changed")).toHaveLength(1);

    // Replace: remove Bug, add api.
    const res2 = await s.put(t.id, [ux.id, api.id]);
    expect(res2.json()).toEqual({ labelIds: [api.id, ux.id] });
    const log = (await s.activity(t.id)).filter((a) => a.type === "labels_changed");
    expect(log).toHaveLength(2);
    expect(log[1]?.data).toEqual({ added: ["api"], removed: ["Bug"] });

    // Clear.
    expect((await s.put(t.id, [])).json()).toEqual({ labelIds: [] });
    expect((await s.detail(t.id)).labelIds).toEqual([]);
  });

  it("shows labels on board tasks and keeps subtasks' labels separate from their parent's", async () => {
    const s = await setup();
    const bug = await s.mkLabel("Bug");
    const ux = await s.mkLabel("UX");
    const sprint = (
      await call(s.cookie, "POST", `/api/projects/${s.project.id}/sprints`, {})
    ).json() as { id: string };
    const parent = await s.task("P", sprint.id);
    const sub = (
      await call(s.cookie, "POST", `/api/tasks/${parent.id}/subtasks`, { title: "S" })
    ).json() as Task;
    await s.put(parent.id, [bug.id]);
    await s.put(sub.id, [ux.id]);
    expect((await s.detail(parent.id)).labelIds).toEqual([bug.id]);
    expect((await s.detail(sub.id)).labelIds).toEqual([ux.id]);
    await call(s.cookie, "POST", `/api/sprints/${sprint.id}/start`, {
      startDate: "2026-12-01",
      endDate: "2026-12-14",
    });
    const board = (await call(s.cookie, "GET", `/api/projects/${s.project.id}/board`)).json() as {
      columns: { tasks: (Task & { id: string })[] }[];
    };
    const all = board.columns.flatMap((c) => c.tasks);
    expect(all.find((x) => x.id === parent.id)?.labelIds).toEqual([bug.id]);
    expect(all.find((x) => x.id === sub.id)?.labelIds).toEqual([ux.id]);
  });

  it("rejects unknown labels and labels of another workspace with 400, changing nothing", async () => {
    const s = await setup();
    const bug = await s.mkLabel("Bug");
    const t = await s.task();
    await s.put(t.id, [bug.id]);
    const other = await mkWorkspace();
    const foreign = (
      await call(other.cookie, "POST", `/api/workspaces/${other.ws}/labels`, {
        name: "F",
        color: "red",
      })
    ).json() as Label;
    expect((await s.put(t.id, [bug.id, foreign.id])).statusCode).toBe(400);
    expect((await s.put(t.id, [bug.id, "nope"])).statusCode).toBe(400);
    expect((await s.detail(t.id)).labelIds).toEqual([bug.id]);
  });

  it("enforces task.update with its own-scope on label changes", async () => {
    const s = await setup();
    const bug = await s.mkLabel("Bug");
    const t = await s.task();
    const reader = await s.member("reader");
    expect((await s.put(t.id, [bug.id], reader.cookie)).statusCode).toBe(403);

    await ctx.db.insert(schema.role).values({
      id: createId(),
      workspaceId: s.ws,
      key: "own-only",
      name: "own-only",
      grants: { "task.update": "own" },
      builtIn: false,
    });
    const mine = await s.member("own-only");
    // Someone else's task → 403.
    expect((await s.put(t.id, [bug.id], mine.cookie)).statusCode).toBe(403);
    expect((await s.detail(t.id)).labelIds).toEqual([]);
  });

  it("allows the author with own scope to label their own task", async () => {
    const s = await setup();
    const bug = await s.mkLabel("Bug");
    await ctx.db.insert(schema.role).values({
      id: createId(),
      workspaceId: s.ws,
      key: "own-author",
      name: "own-author",
      grants: { "task.create_backlog": "all", "task.update": "own" },
      builtIn: false,
    });
    const m = await s.member("own-author");
    const t = (
      await call(m.cookie, "POST", `/api/projects/${s.project.id}/tasks`, { title: "mine" })
    ).json() as Task;
    expect((await s.put(t.id, [bug.id], m.cookie)).statusCode).toBe(200);
    expect((await s.detail(t.id)).labelIds).toEqual([bug.id]);
  });

  it("hides the task from a member without access to its project (404)", async () => {
    const s = await setup();
    const bug = await s.mkLabel("Bug");
    const t = await s.task();
    const other = (
      await call(s.cookie, "POST", `/api/workspaces/${s.ws}/projects`, { name: "O", key: "OTH" })
    ).json() as { id: string };
    n++;
    const email = `lb-lim${n}@example.com`;
    const user = await createUser(ctx, { email });
    await addMember(ctx, {
      workspaceId: s.ws,
      userId: user.id,
      roleKey: "editor",
      projectIds: [other.id],
    });
    const limited = await signIn(ctx.app, email);
    expect((await s.put(t.id, [bug.id], limited)).statusCode).toBe(404);
  });

  it("deleting a label strips it from tasks; backlog and board keep working", async () => {
    const s = await setup();
    const bug = await s.mkLabel("Bug");
    const ux = await s.mkLabel("UX", "blue");
    const sprint = (
      await call(s.cookie, "POST", `/api/projects/${s.project.id}/sprints`, {})
    ).json() as { id: string };
    const t = await s.task("WEB-1", sprint.id);
    await s.put(t.id, [bug.id, ux.id]);
    await call(s.cookie, "POST", `/api/sprints/${sprint.id}/start`, {
      startDate: "2026-12-01",
      endDate: "2026-12-14",
    });

    const del = await call(s.cookie, "DELETE", `/api/workspaces/${s.ws}/labels/${bug.id}`);
    expect(del.statusCode).toBe(204);
    expect((await s.detail(t.id)).labelIds).toEqual([ux.id]);
    const backlog = await call(s.cookie, "GET", `/api/projects/${s.project.id}/backlog`);
    expect(backlog.statusCode).toBe(200);
    expect(backlog.json().sprints[0].tasks[0].labelIds).toEqual([ux.id]);
    const board = await call(s.cookie, "GET", `/api/projects/${s.project.id}/board`);
    expect(board.statusCode).toBe(200);
    const boardTasks = (board.json() as { columns: { tasks: Task[] }[] }).columns.flatMap(
      (c) => c.tasks,
    );
    expect(boardTasks.map((x) => x.labelIds)).toEqual([[ux.id]]);
    const lefts = await ctx.db
      .select()
      .from(schema.taskLabel)
      .where(eq(schema.taskLabel.labelId, bug.id));
    expect(lefts).toHaveLength(0);
    // History keeps the name recorded at the time and gets no entry for the deletion.
    const log = (await s.activity(t.id)).filter((a) => a.type === "labels_changed");
    expect(log).toHaveLength(1);
    expect(log[0]?.data).toEqual({ added: ["Bug", "UX"], removed: [] });
    // The name is free again.
    expect((await s.label("Bug")).statusCode).toBe(201);
  });

  it("orders labels by the database collation: École before Zoo", async () => {
    const s = await setup();
    const zoo = await s.mkLabel("Zoo");
    const ecole = await s.mkLabel("École");
    const t = await s.task();
    const list = (await call(s.cookie, "GET", `/api/workspaces/${s.ws}/labels`)).json() as Label[];
    const expected = list.map((l) => l.id);
    expect(expected.sort()).toEqual([ecole.id, zoo.id].sort());
    expect(list.map((l) => l.name)).toEqual(["École", "Zoo"]);
    expect((await s.put(t.id, [zoo.id, ecole.id])).json()).toEqual({
      labelIds: [ecole.id, zoo.id],
    });
    expect((await s.activity(t.id)).find((a) => a.type === "labels_changed")?.data).toEqual({
      added: ["École", "Zoo"],
      removed: [],
    });
  });

  it("caps labelIds at 100", async () => {
    const s = await setup();
    const t = await s.task();
    const ids = Array.from({ length: 101 }, (_, i) => `id${i}`);
    expect((await s.put(t.id, ids)).statusCode).toBe(400);
  });

  it("caps bulk-move taskIds at 500", async () => {
    const s = await setup();
    const ids = Array.from({ length: 501 }, (_, i) => `id${i}`);
    const res = await call(s.cookie, "POST", `/api/projects/${s.project.id}/tasks/bulk-move-plan`, {
      taskIds: ids,
      sprintId: null,
    });
    expect(res.statusCode).toBe(400);
  });

  it("lets a limited member label a task of their own project", async () => {
    const s = await setup();
    const bug = await s.mkLabel("Bug");
    const t = await s.task();
    n++;
    const email = `lb-ok${n}@example.com`;
    const user = await createUser(ctx, { email });
    await addMember(ctx, {
      workspaceId: s.ws,
      userId: user.id,
      roleKey: "editor",
      projectIds: [s.project.id],
    });
    const limited = await signIn(ctx.app, email);
    expect((await s.put(t.id, [bug.id], limited)).statusCode).toBe(200);
    expect((await s.detail(t.id)).labelIds).toEqual([bug.id]);
  });

  it("a PUT waits for a concurrent label delete, then rejects the deleted label with 400", async () => {
    const s = await setup();
    const bug = await s.mkLabel("Bug");
    const t = await s.task();
    let release!: () => void;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    let locked!: () => void;
    const ready = new Promise<void>((r) => {
      locked = r;
    });
    const deleting = ctx.db.transaction(async (tx) => {
      await tx.delete(schema.label).where(eq(schema.label.id, bug.id));
      locked();
      await gate;
    });
    await ready;
    const res = s.put(t.id, [bug.id]);
    const state = await Promise.race([
      res.then(() => "done"),
      new Promise((r) => setTimeout(() => r("pending"), 300)),
    ]);
    expect(state).toBe("pending");
    release();
    await deleting;
    expect((await res).statusCode).toBe(400);
    expect((await s.detail(t.id)).labelIds).toEqual([]);
  });
});
