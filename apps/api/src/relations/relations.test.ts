import { createId } from "@paralleldrive/cuid2";
import { schema } from "@sp/db";
import { eq, or } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestContext } from "../testing/context";
import { addMember, createUser, signIn } from "../testing/factories";

type Ctx = Awaited<ReturnType<typeof createTestContext>>;
type Col = { id: string; name: string; isDone: boolean };
type Task = { id: string; key: string; projectId: string };
type Relation = {
  id: string;
  type: "relates" | "blocks" | "blocked_by";
  task: { id: string; key: string; title: string; done: boolean };
};
type Detail = Task & { relations: Relation[] };
type ViewTask = Task & { blocked: boolean };

describe("task relations", () => {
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

  async function mkWorkspace(prefix = "rl") {
    n++;
    const ownerEmail = `${prefix}-owner${n}@example.com`;
    await createUser(ctx, { email: ownerEmail });
    const ws = (await call(root, "POST", "/api/workspaces", { name: `WS ${n}`, ownerEmail })).json()
      .id as string;
    return { ws, cookie: await signIn(ctx.app, ownerEmail) };
  }

  async function setup() {
    const { ws, cookie } = await mkWorkspace();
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
    const mkTask = async (pid: string, title = "T", sprintId: string | null = null) =>
      (
        await call(cookie, "POST", `/api/projects/${pid}/tasks`, { title, sprintId })
      ).json() as Task;
    const rel = (taskId: string, targetTaskId: string, type: string, as = cookie) =>
      call(as, "POST", `/api/tasks/${taskId}/relations`, { targetTaskId, type });
    const unrel = (taskId: string, relationId: string, as = cookie) =>
      call(as, "DELETE", `/api/tasks/${taskId}/relations/${relationId}`);
    const detail = async (id: string, as = cookie) =>
      (await call(as, "GET", `/api/tasks/${id}`)).json() as Detail;
    const moveBoard = (id: string, columnId: string) =>
      call(cookie, "POST", `/api/tasks/${id}/move-board`, { columnId });
    const activeSprint = async () => {
      const sp = (await call(cookie, "POST", `/api/projects/${web.id}/sprints`, {})).json() as {
        id: string;
      };
      await call(cookie, "POST", `/api/sprints/${sp.id}/start`, {
        startDate: "2026-12-01",
        endDate: "2026-12-14",
      });
      return sp.id;
    };
    const board = async (as = cookie) =>
      (await call(as, "GET", `/api/projects/${web.id}/board`)).json() as {
        columns: (Col & { tasks: ViewTask[] })[];
      };
    const backlog = async (as = cookie) =>
      (await call(as, "GET", `/api/projects/${web.id}/backlog`)).json() as {
        sprints: { tasks: ViewTask[] }[];
        backlog: { tasks: ViewTask[] };
      };
    const boardTask = async (id: string, as = cookie) =>
      (await board(as)).columns.flatMap((c) => c.tasks).find((t) => t.id === id) as ViewTask;
    const activity = async (taskId: string) =>
      (await call(cookie, "GET", `/api/tasks/${taskId}/activity`)).json() as {
        type: string;
        data: Record<string, unknown>;
        actorId: string;
      }[];
    const member = async (roleKey: string, projectIds: string[] | null = null) => {
      n++;
      const email = `rl-m${n}@example.com`;
      const user = await createUser(ctx, { email });
      await addMember(ctx, { workspaceId: ws, userId: user.id, roleKey, projectIds });
      return { user, cookie: await signIn(ctx.app, email) };
    };
    const rowsBetween = (a: string, b: string) =>
      ctx.db
        .select()
        .from(schema.taskRelation)
        .where(or(eq(schema.taskRelation.sourceTaskId, a), eq(schema.taskRelation.targetTaskId, a)))
        .then((rows) =>
          rows.filter(
            (r) =>
              (r.sourceTaskId === a && r.targetTaskId === b) ||
              (r.sourceTaskId === b && r.targetTaskId === a),
          ),
        );
    return {
      ws,
      cookie,
      web,
      int,
      done,
      webCols,
      mkTask,
      rel,
      unrel,
      detail,
      moveBoard,
      activeSprint,
      board,
      backlog,
      boardTask,
      activity,
      member,
      rowsBetween,
    };
  }

  it("flags the blocked task, shows blocked_by in its detail, and clears it when the blocker is done", async () => {
    const s = await setup();
    const sprint = await s.activeSprint();
    const a = await s.mkTask(s.web.id, "A", sprint);
    const b = await s.mkTask(s.web.id, "B", sprint);
    const res = await s.rel(a.id, b.id, "blocks");
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({
      type: "blocks",
      task: { id: b.id, key: b.key, title: "B", done: false },
    });
    const rows = await s.rowsBetween(a.id, b.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ sourceTaskId: a.id, targetTaskId: b.id, type: "blocks" });

    const detailB = await s.detail(b.id);
    expect(detailB.relations).toHaveLength(1);
    expect(detailB.relations[0]).toMatchObject({
      type: "blocked_by",
      task: { id: a.id, key: a.key, title: "A", done: false },
    });
    expect((await s.detail(a.id)).relations[0]).toMatchObject({
      type: "blocks",
      task: { id: b.id },
    });
    expect((await s.boardTask(b.id)).blocked).toBe(true);
    expect((await s.boardTask(a.id)).blocked).toBe(false);
    const bl = (await s.backlog()).sprints.flatMap((sp) => sp.tasks);
    expect(bl.find((t) => t.id === b.id)?.blocked).toBe(true);

    expect((await s.moveBoard(a.id, s.done.id)).statusCode).toBe(200);
    expect((await s.boardTask(b.id)).blocked).toBe(false);
    expect((await s.detail(b.id)).relations[0]?.task.done).toBe(true);
  });

  it("stores blocked_by as an inverted blocks and returns it from the caller's side", async () => {
    const s = await setup();
    const a = await s.mkTask(s.web.id, "A");
    const b = await s.mkTask(s.web.id, "B");
    const res = await s.rel(b.id, a.id, "blocked_by");
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({ type: "blocked_by", task: { id: a.id } });
    expect((await s.rowsBetween(a.id, b.id))[0]).toMatchObject({
      sourceTaskId: a.id,
      targetTaskId: b.id,
      type: "blocks",
    });
  });

  it("does not treat a blocker as done while it has open subtasks", async () => {
    const s = await setup();
    const sprint = await s.activeSprint();
    const a = await s.mkTask(s.web.id, "A", sprint);
    const b = await s.mkTask(s.web.id, "B", sprint);
    const sub = (
      await call(s.cookie, "POST", `/api/tasks/${a.id}/subtasks`, { title: "sub" })
    ).json() as Task;
    await s.rel(a.id, b.id, "blocks");
    expect((await s.moveBoard(a.id, s.done.id)).statusCode).toBe(200);
    // Parente dans « Terminé », sous-tâche ouverte : elle n'est pas terminée.
    expect((await s.boardTask(b.id)).blocked).toBe(true);
    expect((await s.detail(b.id)).relations[0]?.task.done).toBe(false);
    expect(
      (await s.backlog()).sprints.flatMap((sp) => sp.tasks).find((t) => t.id === b.id)?.blocked,
    ).toBe(true);
    await s.moveBoard(sub.id, s.done.id);
    expect((await s.boardTask(b.id)).blocked).toBe(false);
    expect((await s.detail(b.id)).relations[0]?.task.done).toBe(true);
  });

  it("rejects a duplicate in either direction: relates, blocks, and mixed types", async () => {
    const s = await setup();
    const a = await s.mkTask(s.web.id, "A");
    const b = await s.mkTask(s.web.id, "B");
    expect((await s.rel(a.id, b.id, "relates")).statusCode).toBe(201);
    for (const [from, to, type] of [
      [a.id, b.id, "relates"],
      [b.id, a.id, "relates"],
      [a.id, b.id, "blocks"],
      [b.id, a.id, "blocked_by"],
    ] as const) {
      const r = await s.rel(from, to, type);
      expect(r.statusCode).toBe(409);
      expect(r.json().error.code).toBe("CONFLICT");
    }
    const c = await s.mkTask(s.web.id, "C");
    const d = await s.mkTask(s.web.id, "D");
    expect((await s.rel(c.id, d.id, "blocks")).statusCode).toBe(201);
    // d bloque c alors que c bloque d : cycle de deux, refusé.
    expect((await s.rel(d.id, c.id, "blocks")).statusCode).toBe(409);
    expect((await s.rel(c.id, d.id, "blocked_by")).statusCode).toBe(409);
    expect((await s.rel(c.id, d.id, "blocks")).statusCode).toBe(409);
    expect(await s.rowsBetween(a.id, b.id)).toHaveLength(1);
    expect(await s.rowsBetween(c.id, d.id)).toHaveLength(1);
  });

  it("keeps a single row when opposite relations are created concurrently", async () => {
    const s = await setup();
    const a = await s.mkTask(s.web.id, "A");
    const b = await s.mkTask(s.web.id, "B");
    for (const type of ["relates", "blocks"]) {
      const x = await s.mkTask(s.web.id, "X");
      const y = await s.mkTask(s.web.id, "Y");
      const results = await Promise.all([
        s.rel(x.id, y.id, type),
        s.rel(y.id, x.id, type),
        s.rel(x.id, y.id, type),
        s.rel(y.id, x.id, type),
      ]);
      expect(results.map((r) => r.statusCode).sort()).toEqual([201, 409, 409, 409]);
      expect(await s.rowsBetween(x.id, y.id)).toHaveLength(1);
    }
    expect(await s.rowsBetween(a.id, b.id)).toHaveLength(0);
  });

  it("allows a relation to a task of another project of the workspace", async () => {
    const s = await setup();
    const a = await s.mkTask(s.web.id, "A");
    const i = await s.mkTask(s.int.id, "I");
    const res = await s.rel(a.id, i.id, "relates");
    expect(res.statusCode).toBe(201);
    expect(res.json().task.key).toBe(i.key);
    expect((await s.detail(i.id)).relations[0]?.task.key).toBe(a.key);
  });

  it("rejects itself (400), an unknown task and a task of another workspace (404)", async () => {
    const s = await setup();
    const other = await setup();
    const a = await s.mkTask(s.web.id, "A");
    const foreign = await other.mkTask(other.web.id, "F");
    expect((await s.rel(a.id, a.id, "relates")).statusCode).toBe(400);
    expect((await s.rel(a.id, "nope", "relates")).statusCode).toBe(404);
    expect((await s.rel(a.id, foreign.id, "relates")).statusCode).toBe(404);
    expect((await s.rel(a.id, foreign.id, "blocks")).statusCode).toBe(404);
    expect(
      await ctx.db
        .select()
        .from(schema.taskRelation)
        .where(eq(schema.taskRelation.sourceTaskId, a.id)),
    ).toHaveLength(0);
  });

  it("hides relations to a project the limited member cannot see, and ignores them for `blocked`", async () => {
    const s = await setup();
    const sprint = await s.activeSprint();
    const w1 = await s.mkTask(s.web.id, "W1", sprint);
    const w3 = await s.mkTask(s.web.id, "W3", sprint);
    const w4 = await s.mkTask(s.web.id, "W4", sprint);
    const i1 = await s.mkTask(s.int.id, "I1");
    expect((await s.rel(i1.id, w3.id, "blocks")).statusCode).toBe(201);
    expect((await s.rel(w1.id, w4.id, "relates")).statusCode).toBe(201);
    // `relates` ne bloque jamais, dans aucun sens.
    expect((await s.boardTask(w4.id)).blocked).toBe(false);
    expect((await s.boardTask(w1.id)).blocked).toBe(false);
    const limited = await s.member("editor", [s.web.id]);

    const d3 = await s.detail(w3.id, limited.cookie);
    expect(d3.relations).toEqual([]);
    expect(JSON.stringify(d3)).not.toContain(i1.key);
    expect((await s.boardTask(w3.id, limited.cookie)).blocked).toBe(false);
    expect((await s.boardTask(w3.id)).blocked).toBe(true);
    expect(
      (await s.backlog(limited.cookie)).sprints
        .flatMap((sp) => sp.tasks)
        .find((t) => t.id === w3.id)?.blocked,
    ).toBe(false);
    // Une relation visible reste visible.
    expect((await s.detail(w1.id, limited.cookie)).relations).toHaveLength(1);

    expect((await s.rel(w3.id, i1.id, "relates", limited.cookie)).statusCode).toBe(404);
    expect((await s.rel(w1.id, i1.id, "blocks", limited.cookie)).statusCode).toBe(404);
    // L'historique de la tâche visible ne révèle pas la clé de la tâche invisible.
    const entries = (await call(limited.cookie, "GET", `/api/tasks/${w3.id}/activity`)).json() as {
      type: string;
    }[];
    expect(entries.map((e) => e.type)).not.toContain("relation_added");
    expect(JSON.stringify(entries)).not.toContain(i1.key);
    // Et il ne peut pas supprimer une relation dont l'autre tâche lui est invisible.
    const relId = (await s.detail(w3.id)).relations[0]?.id as string;
    expect((await s.unrel(w3.id, relId, limited.cookie)).statusCode).toBe(404);
    expect(await s.rowsBetween(w3.id, i1.id)).toHaveLength(1);
  });

  it("deletes from either side, 404 when the relation is about other tasks", async () => {
    const s = await setup();
    const a = await s.mkTask(s.web.id, "A");
    const b = await s.mkTask(s.web.id, "B");
    const c = await s.mkTask(s.web.id, "C");
    const rel = (await s.rel(a.id, b.id, "blocks")).json() as { id: string };
    expect((await s.unrel(c.id, rel.id)).statusCode).toBe(404);
    expect((await s.unrel(a.id, "nope")).statusCode).toBe(404);
    expect(await s.rowsBetween(a.id, b.id)).toHaveLength(1);
    expect((await s.unrel(b.id, rel.id)).statusCode).toBe(204);
    expect(await s.rowsBetween(a.id, b.id)).toHaveLength(0);
    expect((await s.detail(a.id)).relations).toEqual([]);
    expect((await s.unrel(b.id, rel.id)).statusCode).toBe(404);
    // La relation peut être recréée dans l'autre sens.
    expect((await s.rel(b.id, a.id, "blocks")).statusCode).toBe(201);
  });

  it("writes relation_added / relation_removed on both tasks, seen from each side", async () => {
    const s = await setup();
    const a = await s.mkTask(s.web.id, "A");
    const b = await s.mkTask(s.int.id, "B");
    const rel = (await s.rel(a.id, b.id, "blocks")).json() as { id: string };
    const pick = async (id: string, type: string) =>
      (await s.activity(id)).filter((e) => e.type === type);
    const [onA] = await pick(a.id, "relation_added");
    const [onB] = await pick(b.id, "relation_added");
    expect(onA?.data).toMatchObject({ type: "blocks", key: b.key });
    expect(onB?.data).toMatchObject({ type: "blocked_by", key: a.key });
    expect(onA?.actorId).toBeTruthy();
    await s.unrel(b.id, rel.id);
    expect((await pick(a.id, "relation_removed"))[0]?.data).toMatchObject({
      type: "blocks",
      key: b.key,
    });
    expect((await pick(b.id, "relation_removed"))[0]?.data).toMatchObject({
      type: "blocked_by",
      key: a.key,
    });
    // Un doublon refusé n'écrit rien.
    await s.rel(a.id, b.id, "relates");
    await s.rel(a.id, b.id, "relates");
    expect(await pick(a.id, "relation_added")).toHaveLength(2);
  });

  it("requires task.update on the task: reader 403, own-scope on someone else's task 403", async () => {
    const s = await setup();
    const a = await s.mkTask(s.web.id, "A");
    const b = await s.mkTask(s.web.id, "B");
    const reader = await s.member("reader");
    expect((await s.rel(a.id, b.id, "relates", reader.cookie)).statusCode).toBe(403);
    await ctx.db.insert(schema.role).values({
      id: createId(),
      workspaceId: s.ws,
      key: "own-only",
      name: "own-only",
      grants: { "task.update": "own" },
      builtIn: false,
    });
    const own = await s.member("own-only");
    expect((await s.rel(a.id, b.id, "relates", own.cookie)).statusCode).toBe(403);
    const rel = (await s.rel(a.id, b.id, "relates")).json() as { id: string };
    expect((await s.unrel(a.id, rel.id, own.cookie)).statusCode).toBe(403);
    expect((await s.unrel(a.id, rel.id, reader.cookie)).statusCode).toBe(403);
    expect(await s.rowsBetween(a.id, b.id)).toHaveLength(1);
  });

  it("lets an own-scope member relate and unrelate a task they authored", async () => {
    const s = await setup();
    await ctx.db.insert(schema.role).values({
      id: createId(),
      workspaceId: s.ws,
      key: "own-author",
      name: "own-author",
      grants: { "task.update": "own", "task.create_backlog": "all" },
      builtIn: false,
    });
    const own = await s.member("own-author");
    const mine = (
      await call(own.cookie, "POST", `/api/projects/${s.web.id}/tasks`, { title: "mine" })
    ).json() as Task;
    const theirs = await s.mkTask(s.web.id, "theirs");
    const res = await s.rel(mine.id, theirs.id, "relates", own.cookie);
    expect(res.statusCode).toBe(201);
    expect(await s.rowsBetween(mine.id, theirs.id)).toHaveLength(1);
    expect((await s.unrel(mine.id, res.json().id, own.cookie)).statusCode).toBe(204);
    expect(await s.rowsBetween(mine.id, theirs.id)).toHaveLength(0);
  });

  it("lets an own-scope member mark someone else's task as blocked: relations are informative", async () => {
    const s = await setup();
    await ctx.db.insert(schema.role).values({
      id: createId(),
      workspaceId: s.ws,
      key: "own-blocker",
      name: "own-blocker",
      grants: { "task.update": "own", "task.create_backlog": "all" },
      builtIn: false,
    });
    const own = await s.member("own-blocker");
    const mine = (
      await call(own.cookie, "POST", `/api/projects/${s.web.id}/tasks`, { title: "mine" })
    ).json() as Task;
    const theirs = await s.mkTask(s.web.id, "theirs");
    expect(
      (await call(own.cookie, "PATCH", `/api/tasks/${theirs.id}`, { title: "x" })).statusCode,
    ).toBe(403);
    expect((await s.rel(mine.id, theirs.id, "blocks", own.cookie)).statusCode).toBe(201);
    expect((await s.backlog()).backlog.tasks.find((t) => t.id === theirs.id)?.blocked).toBe(true);
  });

  it("refuses blocks and blocked_by between a parent and its subtask, either way, but allows relates", async () => {
    const s = await setup();
    const parent = await s.mkTask(s.web.id, "parent");
    const child = (
      await call(s.cookie, "POST", `/api/tasks/${parent.id}/subtasks`, { title: "child" })
    ).json() as Task;
    const sibling = (
      await call(s.cookie, "POST", `/api/tasks/${parent.id}/subtasks`, { title: "sibling" })
    ).json() as Task;
    for (const [from, to] of [
      [parent.id, child.id],
      [child.id, parent.id],
    ] as const) {
      for (const type of ["blocks", "blocked_by"]) {
        const res = await s.rel(from, to, type);
        expect(res.statusCode).toBe(400);
        expect(res.json().error.message).toBe("A parent and its subtask cannot block each other");
      }
    }
    expect(await s.rowsBetween(parent.id, child.id)).toHaveLength(0);
    expect((await s.rel(child.id, sibling.id, "blocks")).statusCode).toBe(201);
    expect((await s.rel(parent.id, child.id, "relates")).statusCode).toBe(201);
  });

  it("removes the relations of a deleted task without touching the other task's history", async () => {
    const s = await setup();
    const a = await s.mkTask(s.web.id, "A");
    const b = await s.mkTask(s.web.id, "B");
    await s.rel(a.id, b.id, "blocks");
    expect((await call(s.cookie, "DELETE", `/api/tasks/${a.id}`)).statusCode).toBe(204);
    expect((await s.detail(b.id)).relations).toEqual([]);
    expect(
      await ctx.db
        .select()
        .from(schema.taskRelation)
        .where(eq(schema.taskRelation.targetTaskId, b.id)),
    ).toHaveLength(0);
    expect((await s.activity(b.id)).map((e) => e.type)).toEqual(["created", "relation_added"]);
  });
});
