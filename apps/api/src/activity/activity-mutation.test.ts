import { createId } from "@paralleldrive/cuid2";
import { schema } from "@sp/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestContext } from "../testing/context";
import { addMember, createUser, signIn } from "../testing/factories";

type Ctx = Awaited<ReturnType<typeof createTestContext>>;
type Entry = { id: string; type: string; actorId: string; data: Record<string, unknown> };

describe("activity visibility (mutation hardening)", () => {
  let ctx: Ctx;
  let root: string;
  let n = 0;

  beforeAll(async () => {
    ctx = await createTestContext();
    await createUser(ctx, { email: "root@example.com", superAdmin: true });
    root = await signIn(ctx.app, "root@example.com");
  });
  afterAll(() => ctx.close());

  const call = (cookie: string, method: "GET" | "POST", url: string, payload?: object) =>
    ctx.app.inject({ method, url, headers: { cookie }, payload });

  async function setup() {
    n++;
    const ownerEmail = `acm-owner${n}@example.com`;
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
    const task = (
      await call(cookie, "POST", `/api/projects/${web.id}/tasks`, { title: "T" })
    ).json() as { id: string };
    const email = `acm-lim${n}@example.com`;
    const lim = await createUser(ctx, { email });
    await addMember(ctx, {
      workspaceId: ws,
      userId: lim.id,
      roleKey: "editor",
      projectIds: [web.id],
    });
    const limited = await signIn(ctx.app, email);
    /** Écrit une entrée directement, dans le projet `projectId`. */
    const write = async (type: string, data: Record<string, unknown>, projectId = web.id) => {
      const id = createId();
      await ctx.db
        .insert(schema.taskActivity)
        .values({ id, taskId: task.id, projectId, actorId: owner.id, type, data });
      return id;
    };
    const read = async (as: string) => {
      const res = await call(as, "GET", `/api/tasks/${task.id}/activity`);
      expect(res.statusCode).toBe(200);
      return res.json() as Entry[];
    };
    return { cookie, limited, web, int, task, write, read };
  }

  it("shows a relation entry only when its other project is a known, visible project", async () => {
    const s = await setup();
    const visible = await s.write("relation_added", {
      type: "relates",
      key: "WEB-9",
      projectId: s.web.id,
    });
    const hiddenProject = await s.write("relation_added", {
      type: "relates",
      key: "INT-1",
      projectId: s.int.id,
    });
    const hiddenRemoved = await s.write("relation_removed", {
      type: "blocks",
      key: "INT-2",
      projectId: s.int.id,
    });
    const noProject = await s.write("relation_removed", { type: "relates", key: "X-1" });
    const badProject = await s.write("relation_added", {
      type: "relates",
      key: "X-2",
      projectId: 5,
    });
    const plain = await s.write("field_changed", { field: "title", projectId: s.int.id });

    const limited = await s.read(s.limited);
    expect(limited.map((e) => e.id).slice(1)).toStrictEqual([visible, plain]);
    expect(limited.find((e) => e.id === visible)?.data).toStrictEqual({
      type: "relates",
      key: "WEB-9",
      projectId: s.web.id,
    });
    // An entry whose other project is unknown stays hidden for everyone; an invisible one only for the limited member.
    const all = (await s.read(s.cookie)).map((e) => e.id).slice(1);
    expect(all).toStrictEqual([visible, hiddenProject, hiddenRemoved, plain]);
    expect(all).not.toContain(noProject);
    expect(all).not.toContain(badProject);
  });

  it("masks the origin of a project_moved only when that origin project is invisible", async () => {
    const s = await setup();
    const moved = { fromKey: "INT-1", fromProjectId: s.int.id, toKey: "WEB-1" };
    await s.write("project_moved", moved);
    const visibleFrom = { fromKey: "WEB-5", fromProjectId: s.web.id, toKey: "WEB-1" };
    await s.write("project_moved", visibleFrom);
    const noFrom = { toKey: "WEB-1" };
    await s.write("project_moved", noFrom);
    const nullFrom = { fromKey: null, fromProjectId: null, toKey: "WEB-1" };
    await s.write("project_moved", nullFrom);
    // Another type carrying the same field is never rewritten.
    const other = { field: "title", fromProjectId: s.int.id, fromKey: "INT-1" };
    await s.write("field_changed", other);

    const limited = (await s.read(s.limited)).slice(1);
    expect(limited.map((e) => e.data)).toStrictEqual([
      { fromKey: null, fromProjectId: null, toKey: "WEB-1" },
      visibleFrom,
      noFrom,
      nullFrom,
      other,
    ]);
    const all = (await s.read(s.cookie)).slice(1);
    expect(all.map((e) => e.data)).toStrictEqual([moved, visibleFrom, noFrom, nullFrom, other]);
  });
});
