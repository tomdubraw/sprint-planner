import { schema } from "@sp/db";
import { and, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createTestContext, type TestContext } from "../testing/context";
import { addMember, createUser, signIn } from "../testing/factories";

type MyTask = { id: string; title: string; done: boolean };
type TaskValues = Partial<typeof schema.task.$inferInsert> & { done?: boolean; age?: number };

describe("my tasks", () => {
  let ctx: TestContext;
  let root: string;
  let n = 0;
  let me: { id: string; cookie: string };

  beforeAll(async () => {
    ctx = await createTestContext();
    await createUser(ctx, { email: "root@example.com", superAdmin: true });
    root = await signIn(ctx.app, "root@example.com");
  });
  afterAll(() => ctx.close());

  beforeEach(async () => {
    n++;
    const { id } = await createUser(ctx, { email: `me${n}@example.com` });
    me = { id, cookie: await signIn(ctx.app, `me${n}@example.com`) };
  });

  const call = (cookie: string, method: "GET" | "POST" | "DELETE", url: string, payload?: object) =>
    ctx.app.inject({ method, url, headers: { cookie }, payload });
  const create = async (url: string, payload: object) => {
    const res = await call(root, "POST", url, payload);
    expect(res.statusCode).toBe(201);
    return (res.json() as { id: string }).id;
  };
  const newWorkspace = (name: string) =>
    create("/api/workspaces", { name, ownerEmail: "root@example.com" });
  const newProject = (ws: string, key: string) =>
    create(`/api/workspaces/${ws}/projects`, { name: `Projet ${key}`, key });
  const join = (workspaceId: string, projectIds: string[] | null = null, userId = me.id) =>
    addMember(ctx, { workspaceId, userId, roleKey: "editor", projectIds });

  /** Tâche écrite en base : assignée à `me`, `age` minutes depuis la dernière modification. */
  let number = 0;
  async function assign(projectId: string, title: string, { done, age, ...rest }: TaskValues = {}) {
    const [column] = await ctx.db
      .select()
      .from(schema.column)
      .where(and(eq(schema.column.projectId, projectId), eq(schema.column.isDone, done ?? false)))
      .orderBy(schema.column.position)
      .limit(1);
    number++;
    const id = `task${number}`;
    await ctx.db.insert(schema.task).values({
      id,
      projectId,
      number,
      title,
      columnId: column?.id as string,
      assigneeId: me.id,
      authorId: me.id,
      planRank: "a0",
      boardRank: "a0",
      updatedAt: sql`now() - make_interval(mins => ${age ?? 0}::int)`,
      ...rest,
    });
    return { id, number };
  }

  const mine = async (query = "", cookie = me.cookie) => {
    const res = await call(cookie, "GET", `/api/me/tasks${query}`);
    expect(res.statusCode).toBe(200);
    return res.json() as MyTask[];
  };
  const titles = async (query = "", cookie = me.cookie) =>
    (await mine(query, cookie)).map((t) => t.title);

  it("lists my open tasks of two workspaces, and nobody else's", async () => {
    const [a, b] = [await newWorkspace("Agence"), await newWorkspace("Client")];
    const [pa, pb] = [await newProject(a, "AAA"), await newProject(b, "BBB")];
    await join(a);
    await join(b, [pb]);
    const one = await assign(pa, "Une", { dueDate: "2026-01-02", priority: "high" });
    const two = await assign(pb, "Deux");
    await assign(pa, "Libre", { assigneeId: null });
    const other = await createUser(ctx, { email: `other${n}@example.com` });
    await assign(pa, "Autre", { assigneeId: other.id });
    expect(await mine()).toEqual([
      {
        id: one.id,
        key: `AAA-${one.number}`,
        title: "Une",
        projectId: pa,
        projectName: "Projet AAA",
        workspaceId: a,
        workspaceName: "Agence",
        status: "À faire",
        done: false,
        priority: "high",
        dueDate: "2026-01-02",
      },
      {
        id: two.id,
        key: `BBB-${two.number}`,
        title: "Deux",
        projectId: pb,
        projectName: "Projet BBB",
        workspaceId: b,
        workspaceName: "Client",
        status: "À faire",
        done: false,
        priority: "none",
        dueDate: null,
      },
    ]);
  });

  it("leaves the done tasks out when told so, and refuses another word", async () => {
    const ws = await newWorkspace("W");
    const p = await newProject(ws, "WEB");
    await join(ws);
    await assign(p, "Ouverte");
    await assign(p, "Finie", { done: true });
    expect(await titles("?includeDone=false")).toEqual(["Ouverte"]);
    const res = await call(me.cookie, "GET", "/api/me/tasks?includeDone=non");
    expect(res.statusCode).toBe(400);
  });

  it("sorts by due date, none last, then priority, latest change and id", async () => {
    const ws = await newWorkspace("W");
    const p = await newProject(ws, "WEB");
    await join(ws);
    const at = new Date("2020-01-01");
    const twins = [
      await assign(p, "jumelle", { updatedAt: at }),
      await assign(p, "jumelle", { updatedAt: at }),
    ];
    await assign(p, "ancienne", { age: 5 });
    await assign(p, "récente", { age: 1 });
    await assign(p, "low", { priority: "low", age: 9 });
    await assign(p, "medium", { priority: "medium", age: 9 });
    await assign(p, "high", { priority: "high", age: 9 });
    await assign(p, "urgent", { priority: "urgent", age: 9 });
    await assign(p, "demain", { dueDate: "2026-02-02", priority: "urgent" });
    await assign(p, "hier", { dueDate: "2026-02-01", age: 9 });
    const found = await mine();
    expect(found.map((t) => t.title)).toEqual([
      "hier",
      "demain",
      "urgent",
      "high",
      "medium",
      "low",
      "récente",
      "ancienne",
      "jumelle",
      "jumelle",
    ]);
    expect(found.slice(-2).map((t) => t.id)).toEqual(twins.map((t) => t.id).sort());
  });

  it("adds done tasks on request, after the open ones, latest change first", async () => {
    const ws = await newWorkspace("W");
    const p = await newProject(ws, "WEB");
    await join(ws);
    await assign(p, "finie avant", { done: true, age: 9, dueDate: "2026-01-01" });
    await assign(p, "finie après", { done: true, age: 1 });
    await assign(p, "ouverte", { age: 20 });
    const parent = await assign(p, "parente ouverte", { done: true, age: 30 });
    await assign(p, "enfant", { parentId: parent.id, assigneeId: null });
    const closed = await assign(p, "parente finie", { done: true, age: 5 });
    await assign(p, "enfant fini", { parentId: closed.id, done: true, assigneeId: null });

    expect(await titles()).toEqual(["ouverte", "parente ouverte"]);
    expect(await titles("?includeDone=false")).toEqual(["ouverte", "parente ouverte"]);
    const all = await mine("?includeDone=true");
    expect(all.map((t) => [t.title, t.done])).toEqual([
      ["ouverte", false],
      ["parente ouverte", false],
      ["finie après", true],
      ["parente finie", true],
      ["finie avant", true],
    ]);
    expect((await call(me.cookie, "GET", "/api/me/tasks?includeDone=maybe")).statusCode).toBe(400);
  });

  it("caps the done tasks at 100, never the open ones", async () => {
    const ws = await newWorkspace("W");
    const p = await newProject(ws, "WEB");
    await join(ws);
    for (let i = 0; i < 101; i++) {
      await assign(p, `ouverte ${i}`);
      await assign(p, `finie ${i}`, { done: true, age: i });
    }
    expect(await mine()).toHaveLength(101);
    const done = (await mine("?includeDone=true")).filter((t) => t.done).map((t) => t.title);
    expect(done).toEqual(Array.from({ length: 100 }, (_, i) => `finie ${i}`));
  });

  it("leaves out archived projects, withdrawn access and left workspaces", async () => {
    const ws = await newWorkspace("W");
    const [a, b, c] = [
      await newProject(ws, "AAA"),
      await newProject(ws, "BBB"),
      await newProject(ws, "CCC"),
    ];
    const memberId = await join(ws, [a, b, c]);
    await assign(a, "a", { priority: "high" });
    await assign(b, "b", { priority: "medium" });
    await assign(c, "c", { priority: "low" });
    expect(await titles()).toEqual(["a", "b", "c"]);
    expect((await call(root, "POST", `/api/projects/${a}/archive`)).statusCode).toBe(204);
    expect(await titles()).toEqual(["b", "c"]);
    await ctx.db
      .delete(schema.workspaceMemberProject)
      .where(
        and(
          eq(schema.workspaceMemberProject.memberId, memberId),
          eq(schema.workspaceMemberProject.projectId, b),
        ),
      );
    expect(await titles()).toEqual(["c"]);
    await ctx.db.delete(schema.workspaceMember).where(eq(schema.workspaceMember.id, memberId));
    expect(await titles()).toEqual([]);
  });

  it("needs a session", async () => {
    expect((await call("", "GET", "/api/me/tasks")).statusCode).toBe(401);
  });
});
