import { schema } from "@sp/db";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestContext } from "../testing/context";
import { createUser, signIn } from "../testing/factories";
import { holdTx, stillPending, waitsForLock } from "../testing/tx-hold";

type Ctx = Awaited<ReturnType<typeof createTestContext>>;
type Task = { id: string; description: string | null; descriptionVersion: number };

describe("description version", () => {
  let ctx: Ctx;
  let cookie: string;
  let projectId: string;
  let n = 0;

  beforeAll(async () => {
    ctx = await createTestContext();
    await createUser(ctx, { email: "root@example.com", superAdmin: true });
    const root = await signIn(ctx.app, "root@example.com");
    await createUser(ctx, { email: "dv-owner@example.com" });
    const ws = (
      await ctx.app.inject({
        method: "POST",
        url: "/api/workspaces",
        headers: { cookie: root },
        payload: { name: "WS", ownerEmail: "dv-owner@example.com" },
      })
    ).json().id as string;
    cookie = await signIn(ctx.app, "dv-owner@example.com");
    projectId = (
      await ctx.app.inject({
        method: "POST",
        url: `/api/workspaces/${ws}/projects`,
        headers: { cookie },
        payload: { name: "P", key: "DV" },
      })
    ).json().id as string;
  });
  afterAll(() => ctx.close());

  const patch = (id: string, payload: object) =>
    ctx.app.inject({ method: "PATCH", url: `/api/tasks/${id}`, headers: { cookie }, payload });
  const mk = async (description?: string) => {
    n++;
    return (
      await ctx.app.inject({
        method: "POST",
        url: `/api/projects/${projectId}/tasks`,
        headers: { cookie },
        payload: { title: `t${n}`, description },
      })
    ).json() as Task;
  };
  const row = async (id: string) =>
    (await ctx.db.select().from(schema.task).where(eq(schema.task.id, id)))[0];
  const activityCount = async (id: string) =>
    (
      await ctx.app.inject({ method: "GET", url: `/api/tasks/${id}/activity`, headers: { cookie } })
    ).json().length as number;

  it("starts a new task at version 1", async () => {
    expect((await mk("a")).descriptionVersion).toBe(1);
  });

  it("bumps and stores a changed description", async () => {
    const t = await mk("a");
    const res = await patch(t.id, { description: "b", descriptionVersion: 1 });
    expect(res.statusCode).toBe(200);
    expect(res.json().descriptionVersion).toBe(2);
    expect(res.json().description).toBe("b");
    expect((await row(t.id))?.descriptionVersion).toBe(2);
  });

  it("refuses a description without version", async () => {
    const t = await mk("a");
    const res = await patch(t.id, { description: "b" });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.message).toBe(
      "/descriptionVersion descriptionVersion is required with description",
    );
    expect((await row(t.id))?.description).toBe("a");
  });

  it("answers 409 for an old version and saves nothing", async () => {
    const t = await mk("a");
    await patch(t.id, { description: "b", descriptionVersion: 1 });
    const before = await activityCount(t.id);
    const res = await patch(t.id, { description: "c", descriptionVersion: 1, title: "new" });
    expect(res.statusCode).toBe(409);
    expect(res.json().error).toEqual({ code: "CONFLICT", message: "Description was modified" });
    const r = await row(t.id);
    expect([r?.description, r?.title, r?.descriptionVersion]).toEqual(["b", `t${n}`, 2]);
    expect(await activityCount(t.id)).toBe(before);
  });

  it("accepts an old version when the stored text is already the same, without bump", async () => {
    const t = await mk("a");
    await patch(t.id, { description: "b", descriptionVersion: 1 });
    const res = await patch(t.id, { description: "b", descriptionVersion: 1 });
    expect(res.statusCode).toBe(200);
    expect(res.json().descriptionVersion).toBe(2);
  });

  it("does not bump or require a version for a title change", async () => {
    const t = await mk("a");
    const res = await patch(t.id, { title: "x" });
    expect(res.statusCode).toBe(200);
    expect(res.json().descriptionVersion).toBe(1);
    const same = await patch(t.id, { title: "y", descriptionVersion: 7 });
    expect(same.statusCode).toBe(200);
  });

  it("counts null as a change from a text", async () => {
    const t = await mk("a");
    const res = await patch(t.id, { description: null, descriptionVersion: 1 });
    expect(res.statusCode).toBe(200);
    expect(res.json().description).toBeNull();
    expect(res.json().descriptionVersion).toBe(2);
  });

  it("lets only one of two concurrent patches from the same version win", async () => {
    const t = await mk("a");
    const hold = await holdTx(ctx.db, (tx) =>
      tx.select().from(schema.task).where(eq(schema.task.id, t.id)).for("update"),
    );
    const first = patch(t.id, { description: "one", descriptionVersion: 1 });
    await waitsForLock(ctx.db, first);
    const second = patch(t.id, { description: "two", descriptionVersion: 1 });
    expect(await stillPending(second)).toBe(true);
    await hold.finish();
    const codes = [(await first).statusCode, (await second).statusCode];
    expect(codes.sort()).toEqual([200, 409]);
    const winner = (await first).statusCode === 200 ? "one" : "two";
    const r = await row(t.id);
    expect([r?.description, r?.descriptionVersion]).toEqual([winner, 2]);
  });
});
