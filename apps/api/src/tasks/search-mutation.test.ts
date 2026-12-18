import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestContext } from "../testing/context";
import { createUser, signIn } from "../testing/factories";
import { groupByParent, isTaskDone } from "./done";

type Ctx = Awaited<ReturnType<typeof createTestContext>>;
type Found = { id: string; key: string; title: string; done: boolean; parentId: string | null };

describe("task search (mutation hardening)", () => {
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
    const ownerEmail = `sm-owner${n}@example.com`;
    await createUser(ctx, { email: ownerEmail });
    const ws = (await call(root, "POST", "/api/workspaces", { name: `WS ${n}`, ownerEmail })).json()
      .id as string;
    const cookie = await signIn(ctx.app, ownerEmail);
    const mkProject = async (key: string) =>
      (await call(cookie, "POST", `/api/workspaces/${ws}/projects`, { name: key, key })).json() as {
        id: string;
      };
    const web = await mkProject("WEB");
    const int = await mkProject("INT");
    const mkTask = async (pid: string, title: string) =>
      (await call(cookie, "POST", `/api/projects/${pid}/tasks`, { title })).json() as {
        id: string;
        key: string;
      };
    const search = async (pid: string, query: string) =>
      (await call(cookie, "GET", `/api/projects/${pid}/tasks/search${query}`)).json() as Found[];
    return { web, int, mkTask, search };
  }

  it("treats `KEY-` as a key query even without a digit, with the project's own key only", async () => {
    const s = await setup();
    const a = await s.mkTask(s.web.id, "Alpha");
    const b = await s.mkTask(s.web.id, "Beta");
    const other = await s.mkTask(s.int.id, "Gamma");
    // « web- » is the start of a key: every task of WEB, newest first.
    expect((await s.search(s.web.id, "?q=web-")).map((t) => t.id)).toEqual([b.id, a.id]);
    expect((await s.search(s.web.id, "?q=WEB-")).map((t) => t.id)).toEqual([b.id, a.id]);
    // The other project's key prefix is not a key query here, and « web » alone is not one either.
    expect(await s.search(s.web.id, "?q=int-")).toEqual([]);
    expect(await s.search(s.web.id, "?q=web")).toEqual([]);
    expect((await s.search(s.int.id, "?q=int-")).map((t) => t.id)).toEqual([other.id]);
    expect(await s.search(s.int.id, "?q=web-")).toEqual([]);
  });

  it("ignores spaces around the query", async () => {
    const s = await setup();
    const hook = await s.mkTask(s.web.id, "Webhook retries");
    const one = await s.mkTask(s.web.id, "Plain");
    await s.mkTask(s.web.id, "Plain two");
    expect((await s.search(s.web.id, "?q=%20%20web%20")).map((t) => t.id)).toEqual([hook.id]);
    // An exact key still ranks first once trimmed.
    const byKey = await s.search(s.web.id, "?q=%20web-1%20");
    expect(byKey.map((t) => t.id)).toEqual([hook.id]);
    expect((await s.search(s.web.id, "?q=%202%20")).map((t) => t.id)).toEqual([one.id]);
    // Blank is the same as empty: the latest tasks, not a filter on spaces.
    expect((await s.search(s.web.id, "?q=%20%20")).map((t) => t.key)).toEqual([
      "WEB-3",
      "WEB-2",
      "WEB-1",
    ]);
  });
});

describe("isTaskDone / groupByParent", () => {
  const cols = new Map([
    ["done", { isDone: true }],
    ["doing", { isDone: false }],
  ]);

  it("is done only when the task and every subtask are in a done column", () => {
    expect(isTaskDone({ columnId: "done" }, cols)).toBe(true);
    expect(isTaskDone({ columnId: "doing" }, cols)).toBe(false);
    expect(isTaskDone({ columnId: "done" }, cols, [{ columnId: "done" }])).toBe(true);
    expect(
      isTaskDone({ columnId: "done" }, cols, [{ columnId: "done" }, { columnId: "doing" }]),
    ).toBe(false);
    expect(isTaskDone({ columnId: "doing" }, cols, [{ columnId: "done" }])).toBe(false);
  });

  it("treats a column that is unknown as not done, for the task or a subtask, without throwing", () => {
    expect(isTaskDone({ columnId: "gone" }, cols)).toBe(false);
    expect(isTaskDone({ columnId: "done" }, cols, [{ columnId: "gone" }])).toBe(false);
  });

  it("groups subtasks by parent in order and leaves top-level tasks out", () => {
    const rows = [
      { id: "p", parentId: null },
      { id: "s1", parentId: "p" },
      { id: "q", parentId: null },
      { id: "s2", parentId: "p" },
      { id: "s3", parentId: "q" },
    ];
    const grouped = groupByParent(rows);
    expect([...grouped.keys()]).toEqual(["p", "q"]);
    expect(grouped.get("p")?.map((t) => t.id)).toEqual(["s1", "s2"]);
    expect(grouped.get("q")?.map((t) => t.id)).toEqual(["s3"]);
    expect(groupByParent([{ id: "x", parentId: null }]).size).toBe(0);
  });
});
