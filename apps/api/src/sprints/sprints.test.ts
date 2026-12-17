import { schema } from "@sp/db";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { isTaskDone } from "../tasks/service";
import { createTestContext } from "../testing/context";
import { addMember, createUser, signIn } from "../testing/factories";
import { proposeDates } from "./service";

type Ctx = Awaited<ReturnType<typeof createTestContext>>;
type Sprint = {
  id: string;
  projectId: string;
  number: number;
  name: string;
  status: string;
  startDate: string | null;
  endDate: string | null;
  snapshot?: { taskNumber: number; done: boolean; taskTitle: string; columnName: string }[];
};
type Col = { id: string; isDone: boolean; name: string };
type Task = { id: string; sprintId: string | null; planRank: string };

describe("proposeDates", () => {
  it("starts the day after the last sprint and spans default_sprint_days", () => {
    expect(
      proposeDates({ defaultSprintDays: 14 }, { endDate: "2026-12-16" }, "2026-12-01"),
    ).toEqual({ startDate: "2026-12-17", endDate: "2026-12-30" });
  });

  it("starts today without a last sprint", () => {
    expect(proposeDates({ defaultSprintDays: 7 }, null, "2026-12-30")).toEqual({
      startDate: "2026-12-30",
      endDate: "2027-01-05",
    });
  });

  it("starts today when the last sprint has no end date", () => {
    expect(proposeDates({ defaultSprintDays: 1 }, { endDate: null }, "2026-12-30")).toEqual({
      startDate: "2026-12-30",
      endDate: "2026-12-30",
    });
  });
});

describe("isTaskDone", () => {
  it("follows the column is_done flag", () => {
    const cols = new Map([
      ["a", { isDone: false }],
      ["b", { isDone: true }],
    ]);
    expect(isTaskDone({ columnId: "a" }, cols)).toBe(false);
    expect(isTaskDone({ columnId: "b" }, cols)).toBe(true);
  });
});

describe("sprints", () => {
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
    const email = `owner${n}@example.com`;
    await createUser(ctx, { email });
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
    const project = await mkProject("WEB");
    const cols = (await call(cookie, "GET", `/api/projects/${project.id}/columns`)).json() as Col[];
    const open = cols.find((c) => !c.isDone) as Col;
    const done = cols.find((c) => c.isDone) as Col;
    const mkSprint = async (projectId = project.id, body: object = {}) => {
      const res = await call(cookie, "POST", `/api/projects/${projectId}/sprints`, body);
      expect(res.statusCode).toBe(201);
      return res.json() as Sprint;
    };
    const mkTask = async (
      title: string,
      sprintId: string | null,
      isDone = false,
      pid = project.id,
    ) => {
      const t = (
        await call(cookie, "POST", `/api/projects/${pid}/tasks`, { title, sprintId })
      ).json() as Task;
      if (isDone) {
        await ctx.db.update(schema.task).set({ columnId: done.id }).where(eq(schema.task.id, t.id));
      }
      return t;
    };
    const member = async (roleKey: string, projectIds?: string[]) => {
      n++;
      const e = `m${n}@example.com`;
      const u = await createUser(ctx, { email: e });
      await addMember(ctx, { workspaceId: ws, userId: u.id, roleKey, projectIds });
      return signIn(ctx.app, e);
    };
    const taskRow = async (id: string) =>
      (await ctx.db.select().from(schema.task).where(eq(schema.task.id, id)))[0] as {
        sprintId: string | null;
        planRank: string;
      };
    const sprintRow = async (id: string) =>
      (await ctx.db.select().from(schema.sprint).where(eq(schema.sprint.id, id)))[0] as {
        status: string;
        closedAt: Date | null;
      };
    const snapshotCount = async (id: string) =>
      (
        await ctx.db
          .select()
          .from(schema.sprintSnapshot)
          .where(eq(schema.sprintSnapshot.sprintId, id))
      ).length;
    const start = (id: string, as = cookie) =>
      call(as, "POST", `/api/sprints/${id}/start`, {
        startDate: "2026-12-01",
        endDate: "2026-12-14",
      });
    const close = (id: string, destination: object, as = cookie) =>
      call(as, "POST", `/api/sprints/${id}/close`, { destination });
    return {
      cookie,
      ws,
      project,
      mkProject,
      mkSprint,
      mkTask,
      member,
      taskRow,
      sprintRow,
      snapshotCount,
      start,
      close,
      open,
      done,
    };
  }

  it("numbers sprints per project with default names and proposed dates", async () => {
    const s = await setup();
    const a = await s.mkSprint();
    const b = await s.mkSprint();
    const c = await s.mkSprint();
    expect([a.name, b.name, c.name]).toEqual(["Sprint 1", "Sprint 2", "Sprint 3"]);
    expect([a.number, b.number, c.number]).toEqual([1, 2, 3]);
    expect(a.status).toBe("planned");
    expect(a.endDate).not.toBeNull();
    expect(b.startDate).toBe(
      new Date(Date.parse(`${a.endDate}T00:00:00Z`) + 86400000).toISOString().slice(0, 10),
    );
  });

  it("rejects endDate before startDate", async () => {
    const s = await setup();
    const res = await call(s.cookie, "POST", `/api/projects/${s.project.id}/sprints`, {
      startDate: "2026-12-10",
      endDate: "2026-12-01",
    });
    expect(res.statusCode).toBe(400);
  });

  it("numbers after closed sprints too", async () => {
    const s = await setup();
    const a = await s.mkSprint();
    await s.start(a.id);
    await s.close(a.id, { type: "backlog" });
    expect((await s.mkSprint()).number).toBe(2);
  });

  it("starts a sprint, refuses a second active one", async () => {
    const s = await setup();
    const a = await s.mkSprint();
    const b = await s.mkSprint();
    const res = await s.start(a.id);
    expect(res.statusCode).toBe(200);
    expect(res.json().status).toBe("active");
    expect(res.json().startedAt).not.toBeNull();
    const second = await s.start(b.id);
    expect(second.statusCode).toBe(409);
    expect(second.json().error.code).toBe("CONFLICT");
    expect((await s.start(a.id)).statusCode).toBe(409);
  });

  it("lets exactly one of two parallel starts win", async () => {
    const s = await setup();
    const a = await s.mkSprint();
    const b = await s.mkSprint();
    const res = await Promise.all([s.start(a.id), s.start(b.id)]);
    expect(res.map((r) => r.statusCode).sort()).toEqual([200, 409]);
    const active = await ctx.db
      .select()
      .from(schema.sprint)
      .where(and(eq(schema.sprint.projectId, s.project.id), eq(schema.sprint.status, "active")));
    expect(active).toHaveLength(1);
  });

  it("closes into another planned sprint with a snapshot", async () => {
    const s = await setup();
    const s1 = await s.mkSprint();
    const s2 = await s.mkSprint();
    const d1 = await s.mkTask("d1", s1.id, true);
    const d2 = await s.mkTask("d2", s1.id, true);
    const t3 = await s.mkTask("t3", s1.id);
    const existing = await s.mkTask("existing", s2.id);
    await s.start(s1.id);
    const res = await s.close(s1.id, { type: "sprint", sprintId: s2.id });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.closed.status).toBe("closed");
    expect(body.movedTaskIds).toEqual([t3.id]);
    expect(body.createdSprint).toBeUndefined();
    expect((await s.taskRow(t3.id)).sprintId).toBe(s2.id);
    expect((await s.taskRow(d1.id)).sprintId).toBe(s1.id);
    expect((await s.taskRow(d2.id)).sprintId).toBe(s1.id);
    expect((await s.taskRow(t3.id)).planRank > (await s.taskRow(existing.id)).planRank).toBe(true);

    const got = (await call(s.cookie, "GET", `/api/sprints/${s1.id}`)).json() as Sprint;
    expect(got.snapshot).toHaveLength(3);
    expect(got.snapshot?.filter((r) => r.done)).toHaveLength(2);
    expect(got.snapshot?.map((r) => r.taskNumber)).toEqual(
      [...(got.snapshot ?? [])].map((r) => r.taskNumber).sort((x, y) => x - y),
    );
    expect(got.snapshot?.find((r) => r.taskTitle === "t3")?.columnName).toBe(s.open.name);
    const planned = (await call(s.cookie, "GET", `/api/sprints/${s2.id}`)).json() as Sprint;
    expect(planned.snapshot).toBeUndefined();
  });

  it("keeps plan order when moving to the backlog", async () => {
    const s = await setup();
    const s1 = await s.mkSprint();
    const a = await s.mkTask("a", s1.id);
    const b = await s.mkTask("b", s1.id);
    const c = await s.mkTask("c", s1.id);
    const bl = await s.mkTask("bl", null);
    await s.start(s1.id);
    const res = await s.close(s1.id, { type: "backlog" });
    expect(res.statusCode).toBe(200);
    const ranks = [a, b, c].map(async (t) => (await s.taskRow(t.id)).planRank);
    const [ra, rb, rc] = await Promise.all(ranks);
    expect(ra && rb && rc && ra < rb && rb < rc).toBe(true);
    expect((await s.taskRow(a.id)).sprintId).toBeNull();
    expect(ra && ra > (await s.taskRow(bl.id)).planRank).toBe(true);
  });

  it("closes into a new sprint numbered max + 1", async () => {
    const s = await setup();
    const s1 = await s.mkSprint();
    const s2 = await s.mkSprint();
    await s.mkTask("done", s1.id, true);
    const open = await s.mkTask("open", s1.id);
    await s.start(s1.id);
    const res = await s.close(s1.id, { type: "new-sprint" });
    expect(res.statusCode).toBe(200);
    const created = res.json().createdSprint as Sprint;
    expect(created.number).toBe(3);
    expect(created.status).toBe("planned");
    expect(created.startDate).toBe(
      new Date(Date.parse(`${s2.endDate}T00:00:00Z`) + 86400000).toISOString().slice(0, 10),
    );
    expect((await s.taskRow(open.id)).sprintId).toBe(created.id);
  });

  it("rejects invalid destinations and writes nothing", async () => {
    const s = await setup();
    const other = await s.mkProject("OTH");
    const s1 = await s.mkSprint();
    const closed = await s.mkSprint();
    await s.start(closed.id);
    await s.close(closed.id, { type: "backlog" });
    const foreign = await s.mkSprint(other.id);
    const t = await s.mkTask("t", s1.id);
    await s.start(s1.id);
    for (const sprintId of [s1.id, closed.id, foreign.id, "missing"]) {
      const res = await s.close(s1.id, { type: "sprint", sprintId });
      expect(res.statusCode).toBe(400);
    }
    expect((await s.sprintRow(s1.id)).status).toBe("active");
    expect(await s.snapshotCount(s1.id)).toBe(0);
    expect((await s.taskRow(t.id)).sprintId).toBe(s1.id);
  });

  it("refuses to close a sprint that is not active", async () => {
    const s = await setup();
    const a = await s.mkSprint();
    expect((await s.close(a.id, { type: "backlog" })).statusCode).toBe(409);
  });

  it("deletes a planned sprint, returning its tasks to the backlog in order", async () => {
    const s = await setup();
    const a = await s.mkSprint();
    const bl = await s.mkTask("bl", null);
    const t1 = await s.mkTask("t1", a.id);
    const t2 = await s.mkTask("t2", a.id);
    const res = await call(s.cookie, "DELETE", `/api/sprints/${a.id}`);
    expect(res.statusCode).toBe(204);
    const [r1, r2, rb] = await Promise.all([t1, t2, bl].map(async (t) => s.taskRow(t.id)));
    expect(r1?.sprintId).toBeNull();
    expect(r2?.sprintId).toBeNull();
    expect(rb && r1 && r2 && rb.planRank < r1.planRank && r1.planRank < r2.planRank).toBe(true);
    expect((await call(s.cookie, "GET", `/api/sprints/${a.id}`)).statusCode).toBe(404);
  });

  it("refuses to delete an active sprint", async () => {
    const s = await setup();
    const a = await s.mkSprint();
    await s.start(a.id);
    expect((await call(s.cookie, "DELETE", `/api/sprints/${a.id}`)).statusCode).toBe(409);
  });

  it("updates a sprint but not a closed one", async () => {
    const s = await setup();
    const a = await s.mkSprint();
    const ok = await call(s.cookie, "PATCH", `/api/sprints/${a.id}`, {
      name: "Renamed",
      goal: "G",
    });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().name).toBe("Renamed");
    const bad = await call(s.cookie, "PATCH", `/api/sprints/${a.id}`, {
      startDate: "2027-01-10",
      endDate: "2027-01-01",
    });
    expect(bad.statusCode).toBe(400);
    await s.start(a.id);
    await s.close(a.id, { type: "backlog" });
    const res = await call(s.cookie, "PATCH", `/api/sprints/${a.id}`, { name: "x" });
    expect(res.statusCode).toBe(409);
  });

  it("lets an editor manage the lifecycle and refuses a reader", async () => {
    const s = await setup();
    const editor = await s.member("editor");
    const reader = await s.member("reader");
    const readerCreate = await call(reader, "POST", `/api/projects/${s.project.id}/sprints`, {});
    expect(readerCreate.statusCode).toBe(403);
    const a = await s.mkSprint();
    expect((await s.start(a.id, reader)).statusCode).toBe(403);
    expect((await s.start(a.id, editor)).statusCode).toBe(200);
    expect((await s.close(a.id, { type: "backlog" }, reader)).statusCode).toBe(403);
    expect((await s.close(a.id, { type: "backlog" }, editor)).statusCode).toBe(200);
    const created = await call(editor, "POST", `/api/projects/${s.project.id}/sprints`, {});
    expect(created.statusCode).toBe(201);
  });

  it("hides sprints of projects outside a limited member's access", async () => {
    const s = await setup();
    const p2 = await s.mkProject("TWO");
    const sp = await s.mkSprint(p2.id);
    const limited = await s.member("editor", [s.project.id]);
    expect((await call(limited, "GET", `/api/sprints/${sp.id}`)).statusCode).toBe(404);
  });
});
