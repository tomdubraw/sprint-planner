import { schema } from "@sp/db";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { isTaskDone } from "../tasks/service";
import { createTestContext } from "../testing/context";
import { createUser, signIn } from "../testing/factories";
import { getSprint, updateSprint } from "./service";

type Ctx = Awaited<ReturnType<typeof createTestContext>>;
type Sprint = {
  id: string;
  number: number;
  name: string;
  goal: string | null;
  status: string;
  startDate: string | null;
  endDate: string | null;
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("sprints (mutation hardening)", () => {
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
    const email = `smut${n}@example.com`;
    await createUser(ctx, { email });
    const ws = (
      await call(root, "POST", "/api/workspaces", { name: `WS ${n}`, ownerEmail: email })
    ).json().id as string;
    const cookie = await signIn(ctx.app, email);
    const project = (
      await call(cookie, "POST", `/api/workspaces/${ws}/projects`, { name: "Web", key: "WEB" })
    ).json() as { id: string };
    const mkSprint = async (body: object = {}) => {
      const res = await call(cookie, "POST", `/api/projects/${project.id}/sprints`, body);
      expect(res.statusCode).toBe(201);
      return res.json() as Sprint;
    };
    const start = (id: string, body: object = {}) =>
      call(cookie, "POST", `/api/sprints/${id}/start`, {
        startDate: "2026-12-01",
        endDate: "2026-12-14",
        ...body,
      });
    const close = (id: string, destination: object = { type: "backlog" }) =>
      call(cookie, "POST", `/api/sprints/${id}/close`, { destination });
    const patch = (id: string, body: object) => call(cookie, "PATCH", `/api/sprints/${id}`, body);
    const row = async (id: string) =>
      (await ctx.db.select().from(schema.sprint).where(eq(schema.sprint.id, id)))[0] as {
        name: string;
        goal: string | null;
        startDate: string | null;
        endDate: string | null;
        status: string;
      };
    return { cookie, project, mkSprint, start, close, patch, row };
  }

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

  it("isTaskDone is false for a column that is not in the map", () => {
    expect(isTaskDone({ columnId: "ghost" }, new Map([["a", { isDone: true }]]))).toBe(false);
  });

  it("getSprint reports an unknown sprint", async () => {
    await expect(getSprint(ctx.db, "missing")).rejects.toMatchObject({
      status: 404,
      message: "Sprint not found",
    });
  });

  describe("creation", () => {
    it("stores the goal and defaults it to null", async () => {
      const s = await setup();
      expect((await s.mkSprint({ goal: "Ship it" })).goal).toBe("Ship it");
      expect((await s.mkSprint()).goal).toBeNull();
    });

    it("accepts a one-day sprint and rejects an end one day before the start", async () => {
      const s = await setup();
      const same = await s.mkSprint({ startDate: "2026-12-10", endDate: "2026-12-10" });
      expect([same.startDate, same.endDate]).toEqual(["2026-12-10", "2026-12-10"]);
      const bad = await call(s.cookie, "POST", `/api/projects/${s.project.id}/sprints`, {
        startDate: "2026-12-10",
        endDate: "2026-12-09",
      });
      expect([bad.statusCode, msg(bad)]).toEqual([400, "endDate must not be before startDate"]);
    });

    it("derives the end from the start and the project's default length", async () => {
      const s = await setup();
      const sp = await s.mkSprint({ startDate: "2026-12-01" });
      expect([sp.startDate, sp.endDate]).toEqual(["2026-12-01", "2026-12-14"]);
    });

    it("proposes dates after the last open sprint, ignoring closed ones", async () => {
      const s = await setup();
      const planned = await s.mkSprint({ startDate: "2026-01-01", endDate: "2026-01-10" });
      const later = await s.mkSprint({ startDate: "2026-06-01", endDate: "2026-06-30" });
      expect(
        (await s.start(later.id, { startDate: "2026-06-01", endDate: "2027-06-30" })).statusCode,
      ).toBe(200);
      expect((await s.close(later.id)).statusCode).toBe(200);
      const next = await s.mkSprint();
      expect(next.startDate).toBe("2026-01-11");
      expect(next.number).toBe(3);
      expect(planned.number).toBe(1);
    });
  });

  describe("update", () => {
    it("names the error for a closed sprint", async () => {
      const s = await setup();
      const sp = await s.mkSprint();
      await s.start(sp.id);
      await s.close(sp.id);
      const res = await s.patch(sp.id, { name: "x" });
      expect([res.statusCode, msg(res)]).toEqual([409, "Sprint is closed"]);
    });

    it("an empty patch returns the sprint unchanged", async () => {
      const s = await setup();
      const sp = await s.mkSprint({ goal: "g" });
      const res = await s.patch(sp.id, {});
      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({ id: sp.id, name: sp.name, goal: "g" });
    });

    it("ignores explicitly undefined fields", async () => {
      const s = await setup();
      const sp = await s.mkSprint({ goal: "g" });
      const same = await updateSprint(ctx.db, sp.id, { name: undefined, goal: undefined });
      expect(same).toMatchObject({ id: sp.id, name: sp.name, goal: "g" });
      const renamed = await updateSprint(ctx.db, sp.id, { name: "New", goal: undefined });
      expect(renamed).toMatchObject({ name: "New", goal: "g" });
    });

    it("validates a lone start or end date against the stored other bound", async () => {
      const s = await setup();
      const sp = await s.mkSprint({ startDate: "2026-12-10", endDate: "2026-12-20" });
      const late = await s.patch(sp.id, { startDate: "2026-12-21" });
      expect([late.statusCode, msg(late)]).toEqual([400, "endDate must not be before startDate"]);
      const early = await s.patch(sp.id, { endDate: "2026-12-09" });
      expect([early.statusCode, msg(early)]).toEqual([400, "endDate must not be before startDate"]);
      expect(await s.row(sp.id)).toMatchObject({ startDate: "2026-12-10", endDate: "2026-12-20" });
      const edge = await s.patch(sp.id, { endDate: "2026-12-10" });
      expect(edge.statusCode).toBe(200);
      expect(edge.json()).toMatchObject({ startDate: "2026-12-10", endDate: "2026-12-10" });
    });
  });

  describe("deletion", () => {
    it("names the error for a non-planned sprint and keeps it", async () => {
      const s = await setup();
      const sp = await s.mkSprint();
      await s.start(sp.id);
      const res = await call(s.cookie, "DELETE", `/api/sprints/${sp.id}`);
      expect([res.statusCode, msg(res)]).toEqual([409, "Only a planned sprint can be deleted"]);
      expect((await s.row(sp.id)).status).toBe("active");
    });

    it("a delete queued behind another delete of the same sprint is a no-op", async () => {
      const s = await setup();
      const sp = await s.mkSprint();
      const release = await holdLock(s.project.id);
      const a = call(s.cookie, "DELETE", `/api/sprints/${sp.id}`);
      const b = call(s.cookie, "DELETE", `/api/sprints/${sp.id}`);
      expect(await isPending(Promise.all([a, b]))).toBe(true);
      await release();
      expect((await Promise.all([a, b])).map((r) => r.statusCode)).toEqual([204, 204]);
      expect(await ctx.db.select().from(schema.sprint).where(eq(schema.sprint.id, sp.id))).toEqual(
        [],
      );
    });
  });

  describe("start", () => {
    it("applies the optional name and goal, and leaves them alone otherwise", async () => {
      const s = await setup();
      const a = await s.mkSprint({ name: "Keep", goal: "keep goal" });
      const started = await s.start(a.id);
      expect(started.json()).toMatchObject({ name: "Keep", goal: "keep goal", status: "active" });
      await s.close(a.id);

      const b = await s.mkSprint({ goal: "old" });
      const renamed = await s.start(b.id, { name: "Launch", goal: "new goal" });
      expect(renamed.json()).toMatchObject({ name: "Launch", goal: "new goal" });
      expect(await s.row(b.id)).toMatchObject({ name: "Launch", goal: "new goal" });
      await s.close(b.id);

      const c = await s.mkSprint({ goal: "old" });
      const cleared = await s.start(c.id, { goal: null });
      expect(cleared.json().goal).toBeNull();
    });

    it("rejects an end before the start, without touching the sprint", async () => {
      const s = await setup();
      const a = await s.mkSprint();
      const res = await s.start(a.id, { startDate: "2026-12-10", endDate: "2026-12-09" });
      expect([res.statusCode, msg(res)]).toEqual([400, "endDate must not be before startDate"]);
      expect((await s.row(a.id)).status).toBe("planned");
    });

    it("distinguishes 'already active' from 'not planned'", async () => {
      const s = await setup();
      const a = await s.mkSprint();
      const b = await s.mkSprint();
      await s.start(a.id);
      const second = await s.start(b.id);
      expect([second.statusCode, msg(second)]).toEqual([409, "Another sprint is already active"]);
      const again = await s.start(a.id);
      expect([again.statusCode, msg(again)]).toEqual([409, "Only a planned sprint can be started"]);
      await s.close(a.id);
      const closed = await s.start(a.id);
      expect([closed.statusCode, msg(closed)]).toEqual([
        409,
        "Only a planned sprint can be started",
      ]);
      expect((await s.row(b.id)).status).toBe("planned");
    });
  });

  describe("close", () => {
    it("names the errors", async () => {
      const s = await setup();
      const a = await s.mkSprint();
      const notActive = await s.close(a.id);
      expect([notActive.statusCode, msg(notActive)]).toEqual([
        409,
        "Only an active sprint can be closed",
      ]);
      await s.start(a.id);
      const self = await s.close(a.id, { type: "sprint", sprintId: a.id });
      expect([self.statusCode, msg(self)]).toEqual([
        400,
        "Destination must be another planned sprint of the project",
      ]);
      expect((await s.row(a.id)).status).toBe("active");
    });
  });

  describe("project lock", () => {
    it("create waits for the project lock", async () => {
      const s = await setup();
      const release = await holdLock(s.project.id);
      const res = call(s.cookie, "POST", `/api/projects/${s.project.id}/sprints`, {});
      expect(await isPending(res)).toBe(true);
      await release();
      expect((await res).statusCode).toBe(201);
    });

    it("parallel creations get distinct consecutive numbers", async () => {
      const s = await setup();
      const res = await Promise.all(
        Array.from({ length: 8 }, () =>
          call(s.cookie, "POST", `/api/projects/${s.project.id}/sprints`, {}),
        ),
      );
      expect(res.map((r) => r.statusCode)).toEqual(Array(8).fill(201));
      const numbers = res.map((r) => (r.json() as Sprint).number).sort((a, b) => a - b);
      expect(numbers).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    });

    it("update waits for the project lock", async () => {
      const s = await setup();
      const sp = await s.mkSprint();
      const release = await holdLock(s.project.id);
      const res = s.patch(sp.id, { name: "later" });
      expect(await isPending(res)).toBe(true);
      await release();
      expect((await res).statusCode).toBe(200);
    });

    it("delete waits for the project lock", async () => {
      const s = await setup();
      const sp = await s.mkSprint();
      const release = await holdLock(s.project.id);
      const res = call(s.cookie, "DELETE", `/api/sprints/${sp.id}`);
      expect(await isPending(res)).toBe(true);
      await release();
      expect((await res).statusCode).toBe(204);
    });

    it("close waits for the project lock", async () => {
      const s = await setup();
      const sp = await s.mkSprint();
      await s.start(sp.id);
      const release = await holdLock(s.project.id);
      const res = s.close(sp.id);
      expect(await isPending(res)).toBe(true);
      await release();
      expect((await res).statusCode).toBe(200);
    });
  });
});
