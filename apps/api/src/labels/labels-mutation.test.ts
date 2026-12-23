import { schema } from "@sp/db";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AppError } from "../errors";
import { loadMembership, type Membership } from "../http/access";
import { createTestContext } from "../testing/context";
import { createUser, signIn } from "../testing/factories";
import { holdTx, stillPending } from "../testing/tx-hold";
import { createLabel, setTaskLabels, updateLabel } from "./service";

type Ctx = Awaited<ReturnType<typeof createTestContext>>;
type Label = { id: string; workspaceId: string; name: string; color: string };

describe("labels (mutation hardening)", () => {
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

  const errorOf = (res: { json: () => unknown }) =>
    (res.json() as { error: { code: string; message: string } }).error;

  async function setup() {
    n++;
    const ownerEmail = `lbm-owner${n}@example.com`;
    const owner = await createUser(ctx, { email: ownerEmail });
    const ws = (await call(root, "POST", "/api/workspaces", { name: `WS ${n}`, ownerEmail })).json()
      .id as string;
    const cookie = await signIn(ctx.app, ownerEmail);
    const project = (
      await call(cookie, "POST", `/api/workspaces/${ws}/projects`, { name: "WEB", key: "WEB" })
    ).json() as { id: string };
    const task = async (title = "T") =>
      (await call(cookie, "POST", `/api/projects/${project.id}/tasks`, { title })).json() as {
        id: string;
      };
    const mkLabel = async (name: string, color = "red") =>
      (await call(cookie, "POST", `/api/workspaces/${ws}/labels`, { name, color })).json() as Label;
    const url = (id: string) => `/api/workspaces/${ws}/labels/${id}`;
    const membership = async () => (await loadMembership(ctx.db, owner.id, ws)) as Membership;
    const activity = async (taskId: string) =>
      (await call(cookie, "GET", `/api/tasks/${taskId}/activity`)).json() as {
        type: string;
        actorId: string;
        data: Record<string, unknown>;
      }[];
    return { ws, owner, cookie, project, task, mkLabel, url, membership, activity };
  }

  it("answers 409 with the exact message when a name is taken, on create and on rename", async () => {
    const s = await setup();
    await s.mkLabel("Bug");
    const ux = await s.mkLabel("UX", "blue");
    const dup = await call(s.cookie, "POST", `/api/workspaces/${s.ws}/labels`, {
      name: "BUG",
      color: "red",
    });
    expect(dup.statusCode).toBe(409);
    expect(errorOf(dup)).toStrictEqual({
      code: "CONFLICT",
      message: "A label with this name already exists",
    });
    const ren = await call(s.cookie, "PATCH", s.url(ux.id), { name: "bug" });
    expect(ren.statusCode).toBe(409);
    expect(errorOf(ren)).toStrictEqual({
      code: "CONFLICT",
      message: "A label with this name already exists",
    });
    expect(
      (await call(s.cookie, "GET", `/api/workspaces/${s.ws}/labels`))
        .json()
        .map((l: Label) => l.name),
    ).toEqual(["Bug", "UX"]);
  });

  it("does not turn a non-unique database error into a conflict", async () => {
    const err = await createLabel(ctx.db, "no-such-workspace", { name: "X", color: "red" }).then(
      () => null,
      (e: unknown) => e,
    );
    expect(err).not.toBeNull();
    expect(err).not.toBeInstanceOf(AppError);
  });

  it("returns 404 'Label not found' for an unknown label or one of another workspace, on patch and delete", async () => {
    const s = await setup();
    const other = await setup();
    const foreign = await other.mkLabel("Foreign");
    const mine = await s.mkLabel("Mine");
    for (const body of [{ name: "Z" }, { color: "blue" }, {}]) {
      const res = await call(s.cookie, "PATCH", s.url("nope"), body);
      expect(res.statusCode).toBe(404);
      expect(errorOf(res)).toStrictEqual({ code: "NOT_FOUND", message: "Label not found" });
      const cross = await call(s.cookie, "PATCH", s.url(foreign.id), body);
      expect(cross.statusCode).toBe(404);
      expect(errorOf(cross)).toStrictEqual({ code: "NOT_FOUND", message: "Label not found" });
    }
    const del = await call(s.cookie, "DELETE", s.url("nope"));
    expect(del.statusCode).toBe(404);
    expect(errorOf(del)).toStrictEqual({ code: "NOT_FOUND", message: "Label not found" });
    const delCross = await call(s.cookie, "DELETE", s.url(foreign.id));
    expect(delCross.statusCode).toBe(404);
    expect(errorOf(delCross).message).toBe("Label not found");
    // Witnesses: neither label was touched.
    const rows = await ctx.db.select().from(schema.label).where(eq(schema.label.id, foreign.id));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ name: "Foreign", color: "red" });
    expect(
      (await ctx.db.select().from(schema.label).where(eq(schema.label.id, mine.id)))[0],
    ).toMatchObject({ name: "Mine", color: "red" });
  });

  it("an empty patch returns the label unchanged", async () => {
    const s = await setup();
    const bug = await s.mkLabel("Bug", "green");
    const res = await call(s.cookie, "PATCH", s.url(bug.id), {});
    expect(res.statusCode).toBe(200);
    expect(res.json()).toStrictEqual(bug);
  });

  it("ignores undefined fields when updating through the service", async () => {
    const s = await setup();
    const bug = await s.mkLabel("Bug", "green");
    expect(await updateLabel(ctx.db, s.ws, bug.id, { name: undefined, color: undefined })).toEqual(
      bug,
    );
    expect(await updateLabel(ctx.db, s.ws, bug.id, { name: undefined, color: "blue" })).toEqual({
      ...bug,
      color: "blue",
    });
    expect(await updateLabel(ctx.db, s.ws, bug.id, { name: "Defect", color: undefined })).toEqual({
      ...bug,
      name: "Defect",
      color: "blue",
    });
  });

  it("setTaskLabels answers 404 'Task not found' for an unknown task", async () => {
    const s = await setup();
    const bug = await s.mkLabel("Bug");
    const err = await setTaskLabels(ctx.db, await s.membership(), "no-such-task", [bug.id]).then(
      () => null,
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(AppError);
    expect(err).toMatchObject({ code: "NOT_FOUND", status: 404, message: "Task not found" });
  });

  it("setTaskLabels answers 404 when the task is deleted while it waits for the row lock", async () => {
    const s = await setup();
    const bug = await s.mkLabel("Bug");
    const t = await s.task();
    const m = await s.membership();
    const hold = await holdTx(ctx.db, (tx) =>
      tx.select().from(schema.task).where(eq(schema.task.id, t.id)).for("update"),
    );
    const pending = setTaskLabels(ctx.db, m, t.id, [bug.id]).then(
      () => null,
      (e: unknown) => e,
    );
    expect(await stillPending(pending)).toBe(true);
    await hold.finish((tx) => tx.delete(schema.task).where(eq(schema.task.id, t.id)));
    const err = await pending;
    expect(err).toBeInstanceOf(AppError);
    expect(err).toMatchObject({ code: "NOT_FOUND", status: 404, message: "Task not found" });
    expect(await ctx.db.select().from(schema.taskLabel)).toEqual(
      expect.not.arrayContaining([expect.objectContaining({ labelId: bug.id })]),
    );
  });

  it("rejects an unknown label with the exact 400 message and changes nothing", async () => {
    const s = await setup();
    const bug = await s.mkLabel("Bug");
    const t = await s.task();
    const res = await call(s.cookie, "PUT", `/api/tasks/${t.id}/labels`, {
      labelIds: [bug.id, "nope"],
    });
    expect(res.statusCode).toBe(400);
    expect(errorOf(res)).toStrictEqual({ code: "VALIDATION", message: "Unknown label" });
    expect(
      await ctx.db.select().from(schema.taskLabel).where(eq(schema.taskLabel.taskId, t.id)),
    ).toEqual([]);
  });

  it("writes labels_changed with exact added/removed names; deleting a label keeps the history", async () => {
    const s = await setup();
    const bug = await s.mkLabel("Bug");
    const ux = await s.mkLabel("UX", "blue");
    const api = await s.mkLabel("api", "green");
    const t = await s.task();
    const put = (labelIds: string[]) =>
      call(s.cookie, "PUT", `/api/tasks/${t.id}/labels`, { labelIds });
    expect((await put([ux.id, bug.id])).statusCode).toBe(200);
    // Same set again: no entry, no change.
    expect((await put([bug.id, ux.id])).json()).toStrictEqual({ labelIds: [bug.id, ux.id] });
    // Replace UX by api: one removal, one addition; Bug stays and is not logged.
    expect((await put([bug.id, api.id])).json()).toStrictEqual({ labelIds: [api.id, bug.id] });
    // Pure removal: only removed.
    expect((await put([api.id])).json()).toStrictEqual({ labelIds: [api.id] });
    // Clearing everything.
    expect((await put([])).json()).toStrictEqual({ labelIds: [] });
    const entries = (await s.activity(t.id)).filter((e) => e.type === "labels_changed");
    expect(entries.map((e) => e.data)).toStrictEqual([
      { added: ["Bug", "UX"], removed: [] },
      { added: ["api"], removed: ["UX"] },
      { added: [], removed: ["Bug"] },
      { added: [], removed: ["api"] },
    ]);
    expect(entries.every((e) => e.actorId === s.owner.id)).toBe(true);

    // Deleting a label writes nothing on the task and the past entries keep the name.
    expect((await put([bug.id])).statusCode).toBe(200);
    const before = (await s.activity(t.id)).length;
    expect((await call(s.cookie, "DELETE", s.url(bug.id))).statusCode).toBe(204);
    const after = await s.activity(t.id);
    expect(after).toHaveLength(before);
    expect(after.at(-1)?.data).toStrictEqual({ added: ["Bug"], removed: [] });
    expect(
      await ctx.db.select().from(schema.taskLabel).where(eq(schema.taskLabel.taskId, t.id)),
    ).toEqual([]);
  });
});
