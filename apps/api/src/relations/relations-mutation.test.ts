import { schema } from "@sp/db";
import { eq, inArray, or } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AppError } from "../errors";
import { loadMembership, type Membership } from "../http/access";
import { createTestContext } from "../testing/context";
import { addMember, createUser, signIn } from "../testing/factories";
import { holdTx, stillPending, waitsForLock } from "../testing/tx-hold";
import { createRelation, deleteRelation } from "./service";

type Ctx = Awaited<ReturnType<typeof createTestContext>>;
type Col = { id: string; isDone: boolean };
type Task = { id: string; key: string; projectId: string };
type RelType = "relates" | "blocks" | "blocked_by";
type Relation = {
  id: string;
  type: RelType;
  task: { id: string; key: string; title: string; done: boolean };
};
type ViewTask = Task & { blocked: boolean };

describe("relations (mutation hardening)", () => {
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

  const errorOf = (res: { json: () => unknown }) =>
    (res.json() as { error: { code: string; message: string } }).error;

  const settle = (p: Promise<unknown>) =>
    p.then(
      () => null,
      (e: unknown) => e,
    );

  async function setup() {
    n++;
    const ownerEmail = `rlm-owner${n}@example.com`;
    const owner = await createUser(ctx, { email: ownerEmail });
    const ws = (await call(root, "POST", "/api/workspaces", { name: `WS ${n}`, ownerEmail })).json()
      .id as string;
    const cookie = await signIn(ctx.app, ownerEmail);
    const mkProject = async (key: string) =>
      (await call(cookie, "POST", `/api/workspaces/${ws}/projects`, { name: key, key })).json() as {
        id: string;
      };
    const web = await mkProject("WEB");
    const int = await mkProject("INT");
    const done = (
      (await call(cookie, "GET", `/api/projects/${web.id}/columns`)).json() as Col[]
    ).find((c) => c.isDone) as Col;
    const mkTask = async (pid: string, title = "T", sprintId: string | null = null) =>
      (
        await call(cookie, "POST", `/api/projects/${pid}/tasks`, { title, sprintId })
      ).json() as Task;
    const rel = (taskId: string, targetTaskId: string, type: RelType, as = cookie) =>
      call(as, "POST", `/api/tasks/${taskId}/relations`, { targetTaskId, type });
    const unrel = (taskId: string, relationId: string, as = cookie) =>
      call(as, "DELETE", `/api/tasks/${taskId}/relations/${relationId}`);
    const detail = async (id: string, as = cookie) =>
      ((await call(as, "GET", `/api/tasks/${id}`)).json() as { relations: Relation[] }).relations;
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
    const blockedMap = async () => {
      const b = (await call(cookie, "GET", `/api/projects/${web.id}/board`)).json() as {
        columns: { tasks: ViewTask[] }[];
      };
      return new Map(b.columns.flatMap((c) => c.tasks).map((t) => [t.id, t.blocked]));
    };
    const activity = async (taskId: string) =>
      (
        (await call(cookie, "GET", `/api/tasks/${taskId}/activity`)).json() as {
          type: string;
          actorId: string;
          data: Record<string, unknown>;
        }[]
      ).filter((e) => e.type.startsWith("relation_"));
    const rows = (a: string, b: string) =>
      ctx.db
        .select()
        .from(schema.taskRelation)
        .where(
          or(
            inArray(schema.taskRelation.sourceTaskId, [a, b]),
            inArray(schema.taskRelation.targetTaskId, [a, b]),
          ),
        );
    const member = async (roleKey: string, projectIds: string[] | null = null) => {
      n++;
      const email = `rlm-m${n}@example.com`;
      const user = await createUser(ctx, { email });
      await addMember(ctx, { workspaceId: ws, userId: user.id, roleKey, projectIds });
      const m = (await loadMembership(ctx.db, user.id, ws)) as Membership;
      return { user, cookie: await signIn(ctx.app, email), m };
    };
    const ownerM = async () => (await loadMembership(ctx.db, owner.id, ws)) as Membership;
    const moveToProject =
      (taskId: string, projectId: string) =>
      (tx: Parameters<Parameters<typeof ctx.db.transaction>[0]>[0]) =>
        tx.update(schema.task).set({ projectId }).where(eq(schema.task.id, taskId));
    return {
      ws,
      owner,
      cookie,
      web,
      int,
      done,
      mkTask,
      rel,
      unrel,
      detail,
      moveBoard,
      activeSprint,
      blockedMap,
      activity,
      rows,
      member,
      ownerM,
      moveToProject,
    };
  }

  it("writes exact relation_added payloads on both tasks for each type, seen from each side", async () => {
    const s = await setup();
    const expected: Record<RelType, RelType> = {
      relates: "relates",
      blocks: "blocked_by",
      blocked_by: "blocks",
    };
    for (const type of ["relates", "blocks", "blocked_by"] as const) {
      const a = await s.mkTask(s.web.id, "A");
      const b = await s.mkTask(s.int.id, "B");
      const res = await s.rel(a.id, b.id, type);
      expect(res.statusCode).toBe(201);
      expect(res.json().type).toBe(type);
      const onA = await s.activity(a.id);
      const onB = await s.activity(b.id);
      expect(onA.map((e) => [e.type, e.actorId, e.data])).toStrictEqual([
        ["relation_added", s.owner.id, { type, key: b.key, projectId: b.projectId }],
      ]);
      expect(onB.map((e) => [e.type, e.actorId, e.data])).toStrictEqual([
        [
          "relation_added",
          s.owner.id,
          { type: expected[type], key: a.key, projectId: a.projectId },
        ],
      ]);
      // Seen from each side in the task detail.
      expect((await s.detail(a.id)).map((r) => [r.type, r.task.key])).toStrictEqual([
        [type, b.key],
      ]);
      expect((await s.detail(b.id)).map((r) => [r.type, r.task.key])).toStrictEqual([
        [expected[type], a.key],
      ]);
    }
  });

  it("reports whether the related task is done in the creation response", async () => {
    const s = await setup();
    const sprint = await s.activeSprint();
    const a = await s.mkTask(s.web.id, "A", sprint);
    const finished = await s.mkTask(s.web.id, "F", sprint);
    const open = await s.mkTask(s.web.id, "O", sprint);
    expect((await s.moveBoard(finished.id, s.done.id)).statusCode).toBe(200);
    expect((await s.rel(a.id, finished.id, "relates")).json().task).toStrictEqual({
      id: finished.id,
      key: finished.key,
      title: "F",
      done: true,
    });
    expect((await s.rel(a.id, open.id, "relates")).json().task.done).toBe(false);
  });

  it("flags every blocked task, one per (blocked, blocker) pair, and waits for all subtasks of a blocker", async () => {
    const s = await setup();
    const sprint = await s.activeSprint();
    // Two distinct open blockers, each blocking its own task.
    const [b1, b2, x, y] = (await Promise.all(
      ["B1", "B2", "X", "Y"].map((t) => s.mkTask(s.web.id, t, sprint)),
    )) as [Task, Task, Task, Task];
    await s.rel(b1.id, x.id, "blocks");
    await s.rel(b2.id, y.id, "blocks");
    // Parents in « Done » whose subtasks are [open, done], [done, open] and [done, done].
    const subs = async (parent: Task, doneFlags: boolean[]) => {
      for (const isDone of doneFlags) {
        const sub = (
          await call(s.cookie, "POST", `/api/tasks/${parent.id}/subtasks`, { title: "sub" })
        ).json() as Task;
        if (isDone) expect((await s.moveBoard(sub.id, s.done.id)).statusCode).toBe(200);
      }
      expect((await s.moveBoard(parent.id, s.done.id)).statusCode).toBe(200);
    };
    const p1 = await s.mkTask(s.web.id, "P1", sprint);
    const p2 = await s.mkTask(s.web.id, "P2", sprint);
    const p3 = await s.mkTask(s.web.id, "P3", sprint);
    const [q1, q2, q3] = (await Promise.all(
      ["Q1", "Q2", "Q3"].map((t) => s.mkTask(s.web.id, t, sprint)),
    )) as [Task, Task, Task];
    await subs(p1, [false, true]);
    await subs(p2, [true, false]);
    await subs(p3, [true, true]);
    await s.rel(p1.id, q1.id, "blocks");
    await s.rel(p2.id, q2.id, "blocks");
    await s.rel(p3.id, q3.id, "blocks");
    const blocked = await s.blockedMap();
    expect(blocked.get(x.id)).toBe(true);
    expect(blocked.get(y.id)).toBe(true);
    expect(blocked.get(q1.id)).toBe(true);
    expect(blocked.get(q2.id)).toBe(true);
    expect(blocked.get(q3.id)).toBe(false);
    // The blockers themselves are not blocked.
    expect(blocked.get(b1.id)).toBe(false);
    expect(blocked.get(p1.id)).toBe(false);
  });

  it("exact messages: self 400, unknown/foreign target 404, duplicate 409", async () => {
    const s = await setup();
    const other = await setup();
    const a = await s.mkTask(s.web.id, "A");
    const b = await s.mkTask(s.web.id, "B");
    const foreign = await other.mkTask(other.web.id, "F");
    const self = await s.rel(a.id, a.id, "relates");
    expect(self.statusCode).toBe(400);
    expect(errorOf(self)).toStrictEqual({
      code: "VALIDATION",
      message: "A task cannot be related to itself",
    });
    for (const target of ["nope", foreign.id]) {
      const res = await s.rel(a.id, target, "relates");
      expect(res.statusCode).toBe(404);
      expect(errorOf(res)).toStrictEqual({ code: "NOT_FOUND", message: "Task not found" });
    }
    expect(await s.rel(a.id, b.id, "blocks")).toMatchObject({ statusCode: 201 });
    const dup = await s.rel(b.id, a.id, "blocks");
    expect(dup.statusCode).toBe(409);
    expect(errorOf(dup)).toStrictEqual({
      code: "CONFLICT",
      message: "These tasks are already related",
    });
    expect(await s.rows(a.id, b.id)).toHaveLength(1);
  });

  it("does not turn a non-unique database error into a conflict", async () => {
    const s = await setup();
    const a = await s.mkTask(s.web.id, "A");
    const b = await s.mkTask(s.web.id, "B");
    const m = await s.ownerM();
    const err = await settle(
      createRelation(ctx.db, { ...m, userId: "ghost-user" }, a.id, {
        targetTaskId: b.id,
        type: "relates",
      }),
    );
    expect(err).not.toBeNull();
    expect(err).not.toBeInstanceOf(AppError);
    expect(await s.rows(a.id, b.id)).toHaveLength(0);
  });

  it("services answer 404 'Task not found' for an unknown task", async () => {
    const s = await setup();
    const a = await s.mkTask(s.web.id, "A");
    const m = await s.ownerM();
    const created = await settle(
      createRelation(ctx.db, m, "no-such-task", { targetTaskId: a.id, type: "relates" }),
    );
    expect(created).toBeInstanceOf(AppError);
    expect(created).toMatchObject({ status: 404, message: "Task not found" });
    const removed = await settle(deleteRelation(ctx.db, m, "no-such-task", "whatever"));
    expect(removed).toBeInstanceOf(AppError);
    expect(removed).toMatchObject({ status: 404, message: "Task not found" });
  });

  it("deleting answers 404 'Relation not found' for an unknown relation or one about other tasks", async () => {
    const s = await setup();
    const a = await s.mkTask(s.web.id, "A");
    const b = await s.mkTask(s.web.id, "B");
    const c = await s.mkTask(s.web.id, "C");
    const r = (await s.rel(a.id, b.id, "relates")).json() as { id: string };
    for (const [task, id] of [
      [a.id, "nope"],
      [c.id, r.id],
    ] as const) {
      const res = await s.unrel(task, id);
      expect(res.statusCode).toBe(404);
      expect(errorOf(res)).toStrictEqual({ code: "NOT_FOUND", message: "Relation not found" });
    }
    expect(await s.rows(a.id, b.id)).toHaveLength(1);
  });

  it("a limited member cannot delete a relation to an invisible project, from either side", async () => {
    const s = await setup();
    const lim = await s.member("editor", [s.web.id]);
    const w1 = await s.mkTask(s.web.id, "W1");
    const w2 = await s.mkTask(s.web.id, "W2");
    const i1 = await s.mkTask(s.int.id, "I1");
    const i2 = await s.mkTask(s.int.id, "I2");
    const asSource = (await s.rel(w1.id, i1.id, "blocks")).json() as { id: string };
    const asTarget = (await s.rel(i2.id, w2.id, "blocks")).json() as { id: string };
    for (const [task, id] of [
      [w1.id, asSource.id],
      [w2.id, asTarget.id],
    ] as const) {
      const res = await s.unrel(task, id, lim.cookie);
      expect(res.statusCode).toBe(404);
      expect(errorOf(res)).toStrictEqual({ code: "NOT_FOUND", message: "Relation not found" });
    }
    expect(await s.rows(w1.id, i1.id)).toHaveLength(1);
    expect(await s.rows(w2.id, i2.id)).toHaveLength(1);
    // Control: the owner removes the same relations.
    expect((await s.unrel(w1.id, asSource.id)).statusCode).toBe(204);
    expect((await s.unrel(w2.id, asTarget.id)).statusCode).toBe(204);
  });

  it("a reader gets 404, not 403, for a relation to an invisible project: its existence stays hidden", async () => {
    const s = await setup();
    const reader = await s.member("reader", [s.web.id]);
    const w = await s.mkTask(s.web.id, "W");
    const i = await s.mkTask(s.int.id, "I");
    const hidden = (await s.rel(w.id, i.id, "relates")).json() as { id: string };
    const res = await s.unrel(w.id, hidden.id, reader.cookie);
    expect(res.statusCode).toBe(404);
    expect(errorOf(res)).toStrictEqual({ code: "NOT_FOUND", message: "Relation not found" });
    // Control: on a visible relation the same reader is refused for lack of permission.
    const w2 = await s.mkTask(s.web.id, "W2");
    const visible = (await s.rel(w.id, w2.id, "relates")).json() as { id: string };
    expect((await s.unrel(w.id, visible.id, reader.cookie)).statusCode).toBe(403);
    expect((await s.rows(w.id, i.id)).map((r) => r.id).sort()).toEqual(
      [hidden.id, visible.id].sort(),
    );
  });

  it("writes relation_removed with the right orientation whichever side deletes", async () => {
    const s = await setup();
    const make = async (type: RelType) => {
      const a = await s.mkTask(s.web.id, "A");
      const b = await s.mkTask(s.int.id, "B");
      const r = (await s.rel(a.id, b.id, type)).json() as { id: string };
      return { a, b, r };
    };
    const removed = async (t: Task) =>
      (await s.activity(t.id)).filter((e) => e.type === "relation_removed");
    // blocks, deleted from its source.
    const x = await make("blocks");
    expect((await s.unrel(x.a.id, x.r.id)).statusCode).toBe(204);
    expect((await removed(x.a)).map((e) => [e.actorId, e.data])).toStrictEqual([
      [s.owner.id, { type: "blocks", key: x.b.key, projectId: x.b.projectId }],
    ]);
    expect((await removed(x.b)).map((e) => [e.actorId, e.data])).toStrictEqual([
      [s.owner.id, { type: "blocked_by", key: x.a.key, projectId: x.a.projectId }],
    ]);
    // blocks, deleted from its target.
    const y = await make("blocks");
    expect((await s.unrel(y.b.id, y.r.id)).statusCode).toBe(204);
    expect((await removed(y.b)).map((e) => e.data)).toStrictEqual([
      { type: "blocked_by", key: y.a.key, projectId: y.a.projectId },
    ]);
    expect((await removed(y.a)).map((e) => e.data)).toStrictEqual([
      { type: "blocks", key: y.b.key, projectId: y.b.projectId },
    ]);
    // relates, from either side.
    const z = await make("relates");
    expect((await s.unrel(z.b.id, z.r.id)).statusCode).toBe(204);
    expect((await removed(z.a)).map((e) => e.data)).toStrictEqual([
      { type: "relates", key: z.b.key, projectId: z.b.projectId },
    ]);
    expect((await removed(z.b)).map((e) => e.data)).toStrictEqual([
      { type: "relates", key: z.a.key, projectId: z.a.projectId },
    ]);
  });

  it("creating waits for the row locks and answers 404 if the target is deleted meanwhile", async () => {
    const s = await setup();
    const a = await s.mkTask(s.web.id, "A");
    const b = await s.mkTask(s.web.id, "B");
    const m = await s.ownerM();
    const hold = await holdTx(ctx.db, (tx) =>
      tx.select().from(schema.task).where(eq(schema.task.id, b.id)).for("update"),
    );
    const pending = settle(
      createRelation(ctx.db, m, a.id, { targetTaskId: b.id, type: "relates" }),
    );
    expect(await stillPending(pending)).toBe(true);
    await hold.finish((tx) => tx.delete(schema.task).where(eq(schema.task.id, b.id)));
    const err = await pending;
    expect(err).toBeInstanceOf(AppError);
    expect(err).toMatchObject({ status: 404, message: "Task not found" });
    expect(await s.rows(a.id, b.id)).toHaveLength(0);
  });

  it("creating rechecks visibility under the lock: a task moved to an invisible project is refused", async () => {
    const s = await setup();
    const lim = await s.member("editor", [s.web.id]);
    for (const moved of ["target", "self"] as const) {
      const a = await s.mkTask(s.web.id, "A");
      const b = await s.mkTask(s.web.id, "B");
      const lockedId = moved === "target" ? b.id : a.id;
      const hold = await holdTx(ctx.db, (tx) =>
        tx.select().from(schema.task).where(eq(schema.task.id, lockedId)).for("update"),
      );
      const pending = settle(
        createRelation(ctx.db, lim.m, a.id, { targetTaskId: b.id, type: "blocks" }),
      );
      expect(await stillPending(pending)).toBe(true);
      await hold.finish(s.moveToProject(lockedId, s.int.id));
      const err = await pending;
      expect(err).toBeInstanceOf(AppError);
      expect(err).toMatchObject({ status: 404, message: "Task not found" });
      expect(await s.rows(a.id, b.id)).toHaveLength(0);
    }
  });

  it("deleting waits for the row lock of the tasks", async () => {
    const s = await setup();
    const a = await s.mkTask(s.web.id, "A");
    const b = await s.mkTask(s.web.id, "B");
    const r = (await s.rel(a.id, b.id, "relates")).json() as { id: string };
    // `for key share` blocks `select … for update` but not the relation delete itself.
    const hold = await holdTx(ctx.db, (tx) =>
      tx.select().from(schema.task).where(eq(schema.task.id, b.id)).for("key share"),
    );
    const pending = s.unrel(a.id, r.id);
    expect(await stillPending(pending)).toBe(true);
    await hold.finish();
    expect((await pending).statusCode).toBe(204);
    expect(await s.rows(a.id, b.id)).toHaveLength(0);
  });

  it("deleting rechecks visibility under the lock: the other task moved to an invisible project", async () => {
    const s = await setup();
    const lim = await s.member("editor", [s.web.id]);
    const a = await s.mkTask(s.web.id, "A");
    const b = await s.mkTask(s.web.id, "B");
    const r = (await s.rel(a.id, b.id, "relates")).json() as { id: string };
    const hold = await holdTx(ctx.db, (tx) =>
      tx.select().from(schema.task).where(eq(schema.task.id, b.id)).for("update"),
    );
    const pending = s.unrel(a.id, r.id, lim.cookie);
    expect(await stillPending(pending)).toBe(true);
    await hold.finish(s.moveToProject(b.id, s.int.id));
    const res = await pending;
    expect(res.statusCode).toBe(404);
    expect(errorOf(res)).toStrictEqual({ code: "NOT_FOUND", message: "Relation not found" });
    expect(await s.rows(a.id, b.id)).toHaveLength(1);
    expect(await s.activity(a.id).then((e) => e.map((x) => x.type))).toStrictEqual([
      "relation_added",
    ]);
  });

  /** Holds a project row lock in an open transaction, as every plan writer takes it first. */
  const holdProject = (projectId: string) =>
    holdTx(ctx.db, (tx) =>
      tx
        .select({ id: schema.project.id })
        .from(schema.project)
        .where(eq(schema.project.id, projectId))
        .for("update"),
    );

  it("creating and deleting take the project locks before the task locks, like plan writers", async () => {
    const s = await setup();
    const a = await s.mkTask(s.web.id, "A");
    const b = await s.mkTask(s.int.id, "B");
    // The other task's project: both projects are locked, not only the first one.
    let hold = await holdProject(s.int.id);
    const created = s.rel(a.id, b.id, "relates");
    expect(await stillPending(created)).toBe(true);
    await hold.finish();
    const res = await created;
    expect(res.statusCode).toBe(201);
    hold = await holdProject(s.int.id);
    const removed = s.unrel(a.id, (res.json() as { id: string }).id);
    expect(await stillPending(removed)).toBe(true);
    await hold.finish();
    expect((await removed).statusCode).toBe(204);
  });

  it("never deadlocks with a bulk move writing the two tasks in the other order", async () => {
    const s = await setup();
    const a = await s.mkTask(s.web.id, "A");
    const b = await s.mkTask(s.web.id, "B");
    const [lo, hi] = [a.id, b.id].sort() as [string, string];
    const sprint = (await call(s.cookie, "POST", `/api/projects/${s.web.id}/sprints`, {})).json()
      .id as string;
    // The bulk move holds the project lock and stops on `hi`, before writing `lo`.
    const hold = await holdTx(ctx.db, (tx) =>
      tx.select().from(schema.task).where(eq(schema.task.id, hi)).for("update"),
    );
    const bulk = call(s.cookie, "POST", `/api/projects/${s.web.id}/tasks/bulk-move-plan`, {
      taskIds: [hi, lo],
      sprintId: sprint,
    });
    await waitsForLock(ctx.db, bulk);
    const rel = s.rel(lo, hi, "relates");
    expect(await stillPending(rel)).toBe(true);
    await hold.finish();
    const [moved, related] = await Promise.all([bulk, rel]);
    expect([moved.statusCode, related.statusCode]).toEqual([200, 201]);
    expect(await s.rows(lo, hi)).toHaveLength(1);
  });

  it("answers 409 when a task changed project while waiting for its project lock", async () => {
    const s = await setup();
    const a = await s.mkTask(s.web.id, "A");
    const b = await s.mkTask(s.web.id, "B");
    const hold = await holdProject(s.web.id);
    const pending = s.rel(a.id, b.id, "relates");
    expect(await stillPending(pending)).toBe(true);
    await hold.finish(s.moveToProject(b.id, s.int.id));
    const res = await pending;
    expect(res.statusCode).toBe(409);
    expect(errorOf(res)).toStrictEqual({
      code: "CONFLICT",
      message: "Task changed projects; retry",
    });
    expect(await s.rows(a.id, b.id)).toHaveLength(0);
  });

  it("deleting a relation that vanished meanwhile answers 404 and writes no history", async () => {
    const s = await setup();
    const a = await s.mkTask(s.web.id, "A");
    const b = await s.mkTask(s.web.id, "B");
    const r = (await s.rel(a.id, b.id, "relates")).json() as { id: string };
    const hold = await holdTx(ctx.db, (tx) =>
      tx.select().from(schema.task).where(eq(schema.task.id, b.id)).for("update"),
    );
    const pending = s.unrel(a.id, r.id);
    expect(await stillPending(pending)).toBe(true);
    await hold.finish((tx) =>
      tx.delete(schema.taskRelation).where(eq(schema.taskRelation.id, r.id)),
    );
    const res = await pending;
    expect(res.statusCode).toBe(404);
    expect(errorOf(res)).toStrictEqual({ code: "NOT_FOUND", message: "Relation not found" });
    expect((await s.activity(a.id)).map((e) => e.type)).toStrictEqual(["relation_added"]);
  });
});
