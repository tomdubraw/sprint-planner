import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestContext } from "../testing/context";
import { addMember, createUser, signIn } from "../testing/factories";

type Ctx = Awaited<ReturnType<typeof createTestContext>>;
type Found = { id: string; key: string; title: string; done: boolean; parentId: string | null };

describe("project task search (relation picker)", () => {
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
    const ownerEmail = `se-owner${n}@example.com`;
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
    const mkTask = async (pid: string, title: string, sprintId: string | null = null) =>
      (await call(cookie, "POST", `/api/projects/${pid}/tasks`, { title, sprintId })).json() as {
        id: string;
        key: string;
      };
    const search = async (pid: string, query: string, as = cookie) => {
      const res = await call(as, "GET", `/api/projects/${pid}/tasks/search${query}`);
      return { status: res.statusCode, body: res.json() as Found[] };
    };
    return { ws, cookie, web, int, mkTask, search };
  }

  it("finds a subtask of a task in the backlog, with its parent", async () => {
    const s = await setup();
    const parent = await s.mkTask(s.web.id, "Export PDF");
    const sub = (
      await call(s.cookie, "POST", `/api/tasks/${parent.id}/subtasks`, { title: "Write intro" })
    ).json() as { id: string; key: string };
    const { status, body } = await s.search(s.web.id, "?q=intro");
    expect(status).toBe(200);
    expect(body).toEqual([
      { id: sub.id, key: sub.key, title: "Write intro", done: false, parentId: parent.id },
    ]);
  });

  it("finds a task of a closed sprint, and one of an active sprint", async () => {
    const s = await setup();
    const sp = (await call(s.cookie, "POST", `/api/projects/${s.web.id}/sprints`, {})).json() as {
      id: string;
    };
    const old = await s.mkTask(s.web.id, "Old work", sp.id);
    await call(s.cookie, "POST", `/api/sprints/${sp.id}/start`, {
      startDate: "2026-12-01",
      endDate: "2026-12-14",
    });
    const cols = (await call(s.cookie, "GET", `/api/projects/${s.web.id}/columns`)).json() as {
      id: string;
      isDone: boolean;
    }[];
    await call(s.cookie, "POST", `/api/tasks/${old.id}/move-board`, {
      columnId: (cols.find((c) => c.isDone) as { id: string }).id,
    });
    const active = await s.mkTask(s.web.id, "Current work", sp.id);
    // The sprint is still active here: the active task is found, and « Old work » is done.
    const before = await s.search(s.web.id, "?q=work");
    expect(before.body.map((t) => [t.key, t.done])).toEqual([
      [active.key, false],
      [old.key, true],
    ]);
    await call(s.cookie, "POST", `/api/sprints/${sp.id}/close`, {
      destination: { type: "backlog" },
    });
    // The finished task stays in the closed sprint and is still found.
    const after = await s.search(s.web.id, "?q=old");
    expect(after.body.map((t) => [t.key, t.done])).toEqual([[old.key, true]]);
  });

  it("matches the key, with or without the project prefix, exact match first", async () => {
    const s = await setup();
    const tasks = [];
    for (let i = 1; i <= 12; i++) tasks.push(await s.mkTask(s.web.id, `Task ${i}`));
    const byKey = await s.search(s.web.id, "?q=WEB-1");
    // WEB-1 exactly, then the others that contain it by number desc: 12, 11, 10.
    expect(byKey.body.map((t) => t.key)).toEqual(["WEB-1", "WEB-12", "WEB-11", "WEB-10"]);
    const bare = await s.search(s.web.id, "?q=2");
    expect(bare.body[0]?.key).toBe("WEB-2");
    const lower = await s.search(s.web.id, "?q=web-12");
    expect(lower.body[0]?.key).toBe("WEB-12");
  });

  it("matches the title for a word that is also in the project key, and not every task for a letter of it", async () => {
    const s = await setup();
    const hook = await s.mkTask(s.web.id, "Webhook retries");
    for (let i = 1; i <= 25; i++) await s.mkTask(s.web.id, `Job ${i}`);
    // « web » is a title word here, and the key « WEB-n » must not make every task match.
    const word = await s.search(s.web.id, "?q=web");
    expect(word.body.map((t) => t.id)).toEqual([hook.id]);
    // « e » is in the key of every task and in one title only.
    const letter = await s.search(s.web.id, "?q=e");
    expect(letter.body.map((t) => t.id)).toEqual([hook.id]);
  });

  it("ranks the exact key, then the title matches, then the newest", async () => {
    const s = await setup();
    await s.mkTask(s.web.id, "Plain one");
    const mention = await s.mkTask(s.web.id, "See WEB-3 for details");
    await s.mkTask(s.web.id, "Plain three");
    const found = await s.search(s.web.id, "?q=WEB-3");
    // WEB-3 by key first, then the title that mentions it.
    expect(found.body.map((t) => t.key)).toEqual(["WEB-3", mention.key]);
  });

  it("does not return the tasks of another project", async () => {
    const s = await setup();
    await s.mkTask(s.web.id, "Shared title");
    const other = await s.mkTask(s.int.id, "Shared title");
    const { body } = await s.search(s.int.id, "?q=shared");
    expect(body.map((t) => t.id)).toEqual([other.id]);
  });

  it("treats % and _ in the query literally", async () => {
    const s = await setup();
    const pct = await s.mkTask(s.web.id, "Reach 100% coverage");
    await s.mkTask(s.web.id, "Reach 1000 users");
    const under = await s.mkTask(s.web.id, "snake_case names");
    await s.mkTask(s.web.id, "snakeXcase names");
    expect((await s.search(s.web.id, "?q=100%25")).body.map((t) => t.id)).toEqual([pct.id]);
    expect((await s.search(s.web.id, "?q=snake_case")).body.map((t) => t.id)).toEqual([under.id]);
    // A lone wildcard matches only titles that contain it.
    expect((await s.search(s.web.id, "?q=%25")).body.map((t) => t.id)).toEqual([pct.id]);
  });

  it("lists the latest tasks for an empty query, limit 20 by default, at most 50", async () => {
    const s = await setup();
    for (let i = 1; i <= 55; i++) await s.mkTask(s.web.id, `Item ${i}`);
    const dflt = await s.search(s.web.id, "");
    expect(dflt.body).toHaveLength(20);
    expect(dflt.body[0]?.key).toBe("WEB-55");
    expect((await s.search(s.web.id, "?limit=5")).body).toHaveLength(5);
    expect((await s.search(s.web.id, "?limit=50")).body).toHaveLength(50);
    // Above the maximum the request is refused, not silently clamped.
    expect((await s.search(s.web.id, "?limit=51")).status).toBe(400);
  });

  it("is a 404 for a limited member without access to the project, 200 with it", async () => {
    const s = await setup();
    await s.mkTask(s.int.id, "Hidden");
    n++;
    const email = `se-m${n}@example.com`;
    const user = await createUser(ctx, { email });
    await addMember(ctx, {
      workspaceId: s.ws,
      userId: user.id,
      roleKey: "editor",
      projectIds: [s.web.id],
    });
    const cookie = await signIn(ctx.app, email);
    expect((await s.search(s.int.id, "?q=hidden", cookie)).status).toBe(404);
    expect((await s.search(s.web.id, "?q=hidden", cookie)).status).toBe(200);
  });

  it("requires a session", async () => {
    const s = await setup();
    const res = await ctx.app.inject({
      method: "GET",
      url: `/api/projects/${s.web.id}/tasks/search`,
    });
    expect(res.statusCode).toBe(401);
  });
});
