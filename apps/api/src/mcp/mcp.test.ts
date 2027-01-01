import { request as httpRequest } from "node:http";
import {
  Client,
  type ClientOptions,
  StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
import { schema } from "@sp/db";
import { asc, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, onTestFinished, vi } from "vitest";
import {
  type NotificationFixtures,
  notificationFixtures,
  type Person,
} from "../notifications/test-helpers";
import { createTestContext, type TestContext } from "../testing/context";
import { addMember } from "../testing/factories";
import { connectLive, listenLive } from "../testing/live-client";

const READERS = [
  "get_project",
  "get_sprint",
  "get_task",
  "list_comments",
  "list_projects",
  "list_tasks",
  "list_workspaces",
  "search_tasks",
];
const WRITERS = [
  "add_comment",
  "close_sprint",
  "create_sprint",
  "create_task",
  "move_task_in_backlog",
  "move_task_on_board",
  "plan_tasks",
  "start_sprint",
  "update_task",
];
const MODERN: ClientOptions = { versionNegotiation: { mode: "auto" } };
const SHORT_TASK = [
  "assigneeId",
  "columnId",
  "descriptionVersion",
  "dueDate",
  "id",
  "key",
  "parentId",
  "priority",
  "sprintId",
  "startDate",
  "title",
];
const dates = { startDate: "2026-12-01", endDate: "2026-12-14" };

type ShortTask = {
  id: string;
  key: string;
  title: string;
  columnId: string;
  sprintId: string | null;
  parentId: string | null;
  assigneeId: string | null;
  priority: string;
  descriptionVersion: number;
};
type ListedTask = ShortTask & {
  labelIds: string[];
  blocked: boolean;
  subtasks: { total: number; done: number };
};
type TaskPage = { total: number; tasks: ListedTask[] };
type Sprint = { id: string; name: string; status: string };
type ProjectView = {
  project: { id: string; key: string };
  me: { userId: string; name: string };
  columns: { id: string; name: string; isDone: boolean }[];
  sprints: (Sprint & { counts: { total: number; done: number } })[];
  closedSprints: { id: string; name: string }[];
  labels: { id: string; name: string }[];
  members: { userId: string; name: string; roleName: string }[];
};

describe("MCP endpoint", () => {
  let ctx: TestContext;
  let f: NotificationFixtures;
  let live: string;
  let url: string;
  const keys = new Map<string, string>();

  beforeAll(async () => {
    ctx = await createTestContext();
    f = await notificationFixtures(ctx);
    live = await listenLive(ctx.app);
    url = `${live.replace("ws:", "http:")}/api/mcp`;
  });
  afterAll(() => ctx.close());

  async function keyOf(who: Person) {
    const known = keys.get(who.id);
    if (known) return known;
    const { key } = await f.send<{ key: string }>(who, "POST", "/api/me/api-keys", { name: "mcp" });
    keys.set(who.id, key);
    return key;
  }

  async function connect(who: Person, options?: ClientOptions) {
    const client = new Client({ name: "test", version: "1" }, options);
    onTestFinished(() => client.close());
    await client.connect(
      new StreamableHTTPClientTransport(new URL(url), {
        requestInit: { headers: { authorization: `Bearer ${await keyOf(who)}` } },
      }),
    );
    return client;
  }

  /** Appelle les outils avec la clé de `who` : `ok` rend le résultat, `refused` le texte de l'erreur. */
  async function agent(who: Person, options?: ClientOptions) {
    const client = await connect(who, options);
    const run = async (name: string, args: Record<string, unknown>) => {
      const result = await client.callTool({ name, arguments: args });
      const [content] = result.content as { type: string; text: string }[];
      return { failed: result.isError === true, text: content?.text ?? "" };
    };
    return {
      ok: async <T>(name: string, args: Record<string, unknown> = {}) => {
        const { failed, text } = await run(name, args);
        expect(failed, `${name}: ${text}`).toBe(false);
        return JSON.parse(text) as T;
      },
      refused: async (name: string, args: Record<string, unknown> = {}) => {
        const { failed, text } = await run(name, args);
        expect(failed, `${name}: ${text}`).toBe(true);
        return text;
      },
    };
  }

  const taskRow = async (id: string) => {
    const [row] = await ctx.db.select().from(schema.task).where(eq(schema.task.id, id));
    if (!row) throw new Error("no such task");
    return row;
  };
  const sprintStatus = async (id: string) => {
    const [row] = await ctx.db.select().from(schema.sprint).where(eq(schema.sprint.id, id));
    return row?.status;
  };
  const titles = (page: TaskPage) => page.tasks.map((t) => t.title);

  describe("transport", () => {
    it.each<[string, ClientOptions | undefined]>([
      ["2025", undefined],
      ["2026", MODERN],
    ])("serves the %s protocol", async (_label, options) => {
      const s = await f.setup();
      const client = await connect(f.owner, options);
      expect(client.getServerCapabilities()?.tools).toEqual({ listChanged: false });
      expect(client.getInstructions()).toContain("list_workspaces");

      const { tools } = await client.listTools();
      expect(tools.map((t) => t.name).sort()).toEqual([...READERS, ...WRITERS].sort());
      expect(tools.filter((t) => !t.description)).toEqual([]);
      const annotated = (
        keep: (a: NonNullable<(typeof tools)[number]["annotations"]>) => boolean,
      ) =>
        tools
          .filter((t) => keep(t.annotations ?? {}))
          .map((t) => t.name)
          .sort();
      expect(annotated((a) => a.readOnlyHint === true)).toEqual(READERS);
      expect(annotated((a) => !a.readOnlyHint && a.destructiveHint !== false)).toEqual([
        "close_sprint",
        "update_task",
      ]);

      const workspaces = await (await agent(f.owner, options)).ok<{ id: string }[]>(
        "list_workspaces",
      );
      expect(workspaces.map((w) => w.id)).toContain(s.ws.id);
    });

    const post = (headers: Record<string, string>) =>
      fetch(url, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          ...headers,
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
      });

    it("requires an API key, the session cookie is neither enough nor extended", async () => {
      const visitor = await f.person("visitor");
      const soon = new Date(Date.now() + 3_600_000);
      await ctx.db
        .update(schema.session)
        .set({ expiresAt: soon })
        .where(eq(schema.session.userId, visitor.id));
      for (const headers of [
        {},
        { authorization: "Bearer sp_unknown" },
        { cookie: visitor.cookie },
        { cookie: visitor.cookie, authorization: "Bearer sp_unknown" },
      ]) {
        const res = await post(headers as Record<string, string>);
        expect(res.status).toBe(401);
        expect(res.headers.get("www-authenticate")).toBe("Bearer");
        expect(await res.json()).toEqual({
          error: { code: "UNAUTHENTICATED", message: "Authentication required" },
        });
      }
      const [session] = await ctx.db
        .select()
        .from(schema.session)
        .where(eq(schema.session.userId, visitor.id));
      expect(session?.expiresAt).toEqual(soon);
    });

    it("refuses a foreign origin, accepts the one of the app", async () => {
      const authorization = `Bearer ${await keyOf(f.owner)}`;
      const foreign = await post({ authorization, origin: "https://evil.example" });
      expect(foreign.status).toBe(403);
      expect(await foreign.json()).toEqual({
        error: { code: "FORBIDDEN", message: "Forbidden origin" },
      });
      expect((await post({ authorization, origin: "http://localhost:5173" })).status).toBe(200);
    });

    it("answers the other methods without an error 500", async () => {
      const authorization = `Bearer ${await keyOf(f.owner)}`;
      const status = (method: string) =>
        new Promise<number | undefined>((resolve, reject) => {
          httpRequest(url, { method, headers: { authorization } }, (res) => {
            res.resume();
            resolve(res.statusCode);
          })
            .on("error", reject)
            .end();
        });
      expect(await status("GET")).toBe(405);
      expect(await status("DELETE")).toBe(405);
      for (const method of ["HEAD", "TRACE", "PUT"]) expect(await status(method)).toBe(404);
    });

    it("stays out of the OpenAPI document", async () => {
      const doc = (await ctx.app.inject({ method: "GET", url: "/api/openapi.json" })).json();
      expect(Object.keys(doc.paths)).toContain("/api/workspaces");
      expect(Object.keys(doc.paths)).not.toContain("/api/mcp");
    });
  });

  it("carries a sprint from the first task to its close", async () => {
    const s = await f.setup();
    const ann = await agent(f.ann);

    const projects = await ann.ok<{ id: string; key: string }[]>("list_projects", {
      workspaceId: s.ws.id,
    });
    const projectId = projects.find((p) => p.key === "WEB")?.id as string;
    expect(projectId).toBe(s.web.id);
    const view = await ann.ok<ProjectView>("get_project", { projectId });
    const [todo, doing] = view.columns.map((c) => c.id) as [string, string];

    const task = await ann.ok<ShortTask>("create_task", {
      projectId,
      title: "  Home page ",
      description: "Long text",
      priority: "high",
    });
    expect(Object.keys(task).sort()).toEqual(SHORT_TASK);
    expect(task).toMatchObject({ title: "Home page", columnId: todo, sprintId: null });
    const other = await ann.ok<ShortTask>("create_task", { projectId, title: "Footer" });

    const assigned = await ann.ok<ShortTask>("update_task", {
      taskId: task.id,
      assigneeId: view.me.userId,
      dueDate: "2026-12-10",
    });
    expect(Object.keys(assigned).sort()).toEqual(SHORT_TASK);
    expect(assigned).toMatchObject({ assigneeId: f.ann.id, dueDate: "2026-12-10" });

    const sprint = await ann.ok<Sprint>("create_sprint", { projectId, name: "One" });
    expect(
      await ann.ok("plan_tasks", {
        projectId,
        taskIds: [task.id, other.id],
        sprintId: sprint.id,
      }),
    ).toEqual({ moved: 2 });
    expect(await ann.ok("start_sprint", { sprintId: sprint.id, ...dates })).toMatchObject({
      id: sprint.id,
      status: "active",
      ...dates,
    });
    const moved = await ann.ok<ShortTask>("move_task_on_board", {
      taskId: task.id,
      columnId: doing,
    });
    expect(Object.keys(moved).sort()).toEqual(SHORT_TASK);
    expect(moved.columnId).toBe(doing);
    expect(await ann.ok("add_comment", { taskId: task.id, body: "Started" })).toMatchObject({
      taskId: task.id,
      authorId: f.ann.id,
      body: "Started",
    });

    const next = await ann.ok<Sprint>("create_sprint", { projectId, name: "Two" });
    const closed = await ann.ok<{ closed: Sprint; movedTaskIds: string[] }>("close_sprint", {
      sprintId: sprint.id,
      destination: { type: "sprint", sprintId: next.id },
    });
    expect(closed.closed).toMatchObject({ id: sprint.id, status: "closed" });
    expect([...closed.movedTaskIds].sort()).toEqual([task.id, other.id].sort());

    expect(await taskRow(task.id)).toMatchObject({
      title: "Home page",
      description: "Long text",
      priority: "high",
      authorId: f.ann.id,
      assigneeId: f.ann.id,
      dueDate: "2026-12-10",
      columnId: doing,
      sprintId: next.id,
    });
    expect(await sprintStatus(sprint.id)).toBe("closed");
    const comments = await ctx.db
      .select({ body: schema.comment.body })
      .from(schema.comment)
      .where(eq(schema.comment.taskId, task.id));
    expect(comments).toEqual([{ body: "Started" }]);

    const past = await ann.ok<Sprint & { snapshot: { taskId: string }[] }>("get_sprint", {
      sprintId: sprint.id,
    });
    expect(past.status).toBe("closed");
    expect(past.snapshot.map((r) => r.taskId).sort()).toEqual([task.id, other.id].sort());
  });

  describe("rights", () => {
    it("are those of the owner of the key", async () => {
      const s = await f.setup();
      const hidden = await s.task(f.owner);
      const lim = await agent(f.lim);
      const projects = await lim.ok<{ id: string }[]>("list_projects", { workspaceId: s.ws.id });
      expect(projects.map((p) => p.id)).toEqual([s.int.id]);
      expect(await lim.refused("get_project", { projectId: s.web.id })).toMatch(/^NOT_FOUND: ./);
      expect(await lim.refused("get_task", { taskId: hidden.id })).toMatch(/^NOT_FOUND: ./);
      expect(await lim.refused("update_task", { taskId: hidden.id, title: "Mine" })).toMatch(
        /^NOT_FOUND: ./,
      );

      const reader = await f.person("reader");
      await addMember(ctx, { workspaceId: s.ws.id, userId: reader.id, roleKey: "reader" });
      const read = await agent(reader);
      expect(await read.refused("update_task", { taskId: hidden.id, title: "Mine" })).toBe(
        "FORBIDDEN: Missing permission",
      );
      expect(await read.refused("create_sprint", { projectId: s.web.id })).toBe(
        "FORBIDDEN: Missing permission",
      );
      expect((await taskRow(hidden.id)).title).toBe("Page");
      const sprints = await ctx.db
        .select()
        .from(schema.sprint)
        .where(eq(schema.sprint.projectId, s.web.id));
      expect(sprints).toEqual([]);
    });

    it("sends the notification and the live signal of the app", async () => {
      const s = await f.setup();
      const task = await s.task(f.ann);
      await f.forget();
      const watcher = await connectLive(live, `/api/projects/${s.web.id}/live`, {
        cookie: f.owner.cookie,
      });
      const ann = await agent(f.ann);
      await ann.ok("update_task", { taskId: task.id, assigneeId: f.bob.id });
      expect(await watcher.next()).toEqual({ type: "project" });
      await ann.ok("add_comment", { taskId: task.id, body: "Yours" });
      expect(await watcher.next()).toEqual({ type: "task", taskId: task.id });
      watcher.ws.close();
      expect((await f.received()).bob).toEqual(["assigned", "commented"]);
    });
  });

  describe("arguments", () => {
    const VALID: [string, string | null, Record<string, unknown>][] = [
      ["list_workspaces", null, {}],
      ["list_projects", "workspaceId", {}],
      ["get_project", "projectId", {}],
      ["list_tasks", "projectId", {}],
      ["search_tasks", "workspaceId", { q: "page" }],
      ["get_task", "taskId", {}],
      ["list_comments", "taskId", {}],
      ["get_sprint", "sprintId", {}],
      ["create_task", "projectId", { title: "T" }],
      ["update_task", "taskId", { title: "T" }],
      ["move_task_on_board", "taskId", { columnId: "c" }],
      ["move_task_in_backlog", "taskId", { sprintId: null }],
      ["plan_tasks", "projectId", { taskIds: ["t"], sprintId: null }],
      ["add_comment", "taskId", { body: "B" }],
      ["create_sprint", "projectId", {}],
      ["start_sprint", "sprintId", dates],
      ["close_sprint", "sprintId", { destination: { type: "backlog" } }],
    ];

    it("refuses an id that would lead to another route", async () => {
      const owner = await agent(f.owner);
      for (const [name, id, rest] of VALID) {
        if (id === null) continue;
        for (const value of ["..", "../me", "a/b", "a?x=1", "a#b", "%2e%2e", ""]) {
          expect(await owner.refused(name, { ...rest, [id]: value }), `${name} ${value}`).toMatch(
            /^Input validation error/,
          );
        }
        // Le même appel avec un id bien formé atteint l'API, qui ne connaît pas cet id.
        expect(await owner.refused(name, { ...rest, [id]: "unknown" })).toMatch(/^NOT_FOUND: /);
      }
    });

    it("refuses an unknown argument", async () => {
      const owner = await agent(f.owner);
      for (const [name, id, rest] of VALID) {
        const args = id === null ? rest : { ...rest, [id]: "unknown" };
        expect(await owner.refused(name, { ...args, dryRun: true }), name).toMatch(
          /^Input validation error.*"dryRun"/s,
        );
      }
    });

    it("refuses an unknown argument of the destination, the sprint stays active", async () => {
      const s = await f.setup();
      const sprint = await s.sprint();
      const planned = await s.sprint();
      await s.start(f.owner, sprint.id);
      const owner = await agent(f.owner);
      for (const destination of [
        { type: "backlog", sprintId: planned.id },
        { type: "new-sprint", sprintId: planned.id },
        { type: "sprint", sprintId: planned.id, name: "Two" },
      ]) {
        const args = { sprintId: sprint.id, destination };
        expect(await owner.refused("close_sprint", args)).toMatch(/^Input validation error/);
        const direct = await f.call(f.owner, "POST", `/api/sprints/${sprint.id}/close`, {
          destination,
        });
        expect(direct.statusCode).toBe(400);
        expect(direct.json().error.code).toBe("VALIDATION");
      }
      expect(await sprintStatus(sprint.id)).toBe("active");
    });

    it("requires the version of the description that was read", async () => {
      const s = await f.setup();
      const task = await s.task(f.ann, { description: "one" });
      const ann = await agent(f.ann);
      const { descriptionVersion } = await ann.ok<ShortTask>("get_task", { taskId: task.id });
      expect(await ann.refused("update_task", { taskId: task.id, description: "two" })).toMatch(
        /^VALIDATION: .*descriptionVersion is required/,
      );
      const edit = { taskId: task.id, descriptionVersion };
      const edited = await ann.ok<ShortTask>("update_task", { ...edit, description: "two" });
      expect(edited.descriptionVersion).toBe(descriptionVersion + 1);
      expect(await ann.refused("update_task", { ...edit, description: "three" })).toMatch(
        /^CONFLICT: ./,
      );
      expect((await taskRow(task.id)).description).toBe("two");
    });

    it("refuses a title or a name left blank", async () => {
      const owner = await agent(f.owner);
      for (const [name, args] of [
        ["create_task", { projectId: "p", title: " " }],
        ["update_task", { taskId: "t", title: " " }],
        ["create_sprint", { projectId: "p", name: " " }],
        ["start_sprint", { sprintId: "s", name: " ", ...dates }],
      ] as const) {
        expect(await owner.refused(name, args), name).toMatch(/^Input validation error/);
      }
    });

    it("requires the destination of a move in the backlog", async () => {
      const s = await f.setup();
      const task = await s.task(f.ann);
      const ann = await agent(f.ann);
      expect(await ann.refused("move_task_in_backlog", { taskId: task.id })).toMatch(
        /^Input validation error/,
      );
    });
  });

  it("hides an unexpected failure from the client, and logs it", async () => {
    const owner = await agent(f.owner);
    const failure = new Error("socket of the database");
    const log = vi.spyOn(ctx.app.log, "error").mockImplementation(() => {});
    const inject = vi.spyOn(ctx.app, "inject").mockRejectedValueOnce(failure);
    onTestFinished(() => {
      log.mockRestore();
      inject.mockRestore();
    });
    expect(await owner.refused("list_workspaces")).toBe("INTERNAL: Internal server error");
    expect(await owner.refused("get_task", { taskId: "unknown" })).toMatch(/^NOT_FOUND: /);
    expect(log.mock.calls).toEqual([[failure]]);
  });

  describe("reading", () => {
    it("get_project gives what the other tools need, without the tasks", async () => {
      const s = await f.setup();
      const past = await s.sprint();
      await s.start(f.owner, past.id);
      await s.close(f.owner, past.id);
      const planned = await s.sprint();
      await s.task(f.ann, { sprintId: planned.id, title: "Secret plan" });
      const label = await f.send(f.owner, "POST", `/api/workspaces/${s.ws.id}/labels`, {
        name: "bug",
        color: "red",
      });
      const view = await (await agent(f.ann)).ok<ProjectView>("get_project", {
        projectId: s.web.id,
      });
      expect(Object.keys(view).sort()).toEqual(
        ["closedSprints", "columns", "labels", "me", "members", "project", "sprints"].sort(),
      );
      expect(view.project).toMatchObject({ id: s.web.id, key: "WEB" });
      expect(view.me).toEqual({ userId: f.ann.id, name: "ann" });
      expect(view.columns.map((c) => c.isDone)).toEqual([false, false, false, true]);
      expect(view.sprints).toEqual([
        expect.objectContaining({
          id: planned.id,
          status: "planned",
          counts: { total: 1, done: 0 },
        }),
      ]);
      expect(view.sprints[0]).not.toHaveProperty("tasks");
      expect(view.closedSprints.map((c) => c.id)).toEqual([past.id]);
      expect(view.labels).toEqual([expect.objectContaining({ id: label.id, name: "bug" })]);
      expect(view.members.map((m) => m.name)).toEqual(["ann", "bob", "cat", "lim", "owner"]);
      for (const m of view.members) {
        expect(Object.keys(m).sort()).toEqual(["name", "roleName", "userId"]);
      }
    });

    it("get_task gives the description and the state of the subtasks", async () => {
      const s = await f.setup();
      const task = await s.task(f.ann, { description: "Long text" });
      const add = (title: string) =>
        f.send(f.ann, "POST", `/api/tasks/${task.id}/subtasks`, { title });
      const [draft, final] = [await add("Draft"), await add("Final")];
      const done = await f.send<{ id: string; isDone: boolean }[]>(
        f.ann,
        "GET",
        `/api/projects/${s.web.id}/columns`,
      );
      await s.move(f.ann, draft.id, done.find((c) => c.isDone)?.id as string);
      const ann = await agent(f.ann);
      const detail = await ann.ok<{ description: string; subtasks: object[] }>("get_task", {
        taskId: task.id,
      });
      expect(detail.description).toBe("Long text");
      expect(detail.subtasks).toEqual([
        expect.objectContaining({ id: draft.id, title: "Draft", done: true }),
        expect.objectContaining({ id: final.id, title: "Final", done: false }),
      ]);
      for (const subtask of detail.subtasks) {
        expect(Object.keys(subtask).sort()).toEqual([...SHORT_TASK, "done"].sort());
      }
    });

    it("search_tasks finds a task by its key, within the limit", async () => {
      const s = await f.setup();
      const task = await s.task(f.ann, { title: "Page one" });
      await s.task(f.ann, { title: "Page two" });
      const ann = await agent(f.ann);
      const search = (q: string, limit?: number) =>
        ann.ok<{ id: string }[]>("search_tasks", { workspaceId: s.ws.id, q, limit });
      expect((await search("WEB-1")).map((t) => t.id)).toEqual([task.id]);
      expect(await search("page")).toHaveLength(2);
      expect(await search("page", 1)).toHaveLength(1);
      expect(await search("page", 2)).toHaveLength(2);
    });

    it("list_comments gives the most recent first, by pages", async () => {
      const s = await f.setup();
      const task = await s.task(f.ann);
      const ann = await agent(f.ann);
      for (let i = 1; i <= 12; i++) await ann.ok("add_comment", { taskId: task.id, body: `c${i}` });
      const page = async (args: object) => {
        const { total, comments } = await ann.ok<{ total: number; comments: { body: string }[] }>(
          "list_comments",
          { taskId: task.id, ...args },
        );
        expect(total).toBe(12);
        return comments.map((c) => c.body);
      };
      expect(await page({})).toEqual([12, 11, 10, 9, 8, 7, 6, 5, 4, 3].map((i) => `c${i}`));
      expect(await page({ offset: 10 })).toEqual(["c2", "c1"]);
      expect(await page({ limit: 2, offset: 1 })).toEqual(["c11", "c10"]);
      expect(await page({ limit: 50 })).toHaveLength(12);
      for (const args of [{ limit: 0 }, { limit: 51 }, { offset: -1 }]) {
        expect(await ann.refused("list_comments", { taskId: task.id, ...args })).toMatch(
          /^Input validation error/,
        );
      }
    });
  });

  describe("list_tasks", () => {
    /** Sprint actif : A et sa sous-tâche A1, B ; planifié : C ; backlog : D et E. */
    async function plan() {
      const s = await f.setup();
      const planned = await s.sprint();
      const active = await s.sprint();
      const titled = (title: string, body: object = {}) =>
        s.task(f.owner, { title, description: "Long text", ...body });
      const d = await titled("D");
      const c = await titled("C", { sprintId: planned.id });
      const a = await titled("A", { sprintId: active.id });
      const b = await titled("B", { sprintId: active.id });
      const e = await titled("E");
      const a1 = await f.send(f.owner, "POST", `/api/tasks/${a.id}/subtasks`, { title: "A1" });
      await s.start(f.owner, active.id);
      const ann = await agent(f.ann);
      const list = (args: object = {}) =>
        ann.ok<TaskPage>("list_tasks", { projectId: s.web.id, ...args });
      const refused = (args: object) => ann.refused("list_tasks", { projectId: s.web.id, ...args });
      return { ...s, planned, active, a, a1, b, c, d, e, ann, list, refused };
    }

    it("backlog view: parent tasks in plan order, short, by pages", async () => {
      const p = await plan();
      const all = await p.list();
      expect(all.total).toBe(5);
      expect(titles(all)).toEqual(["A", "B", "C", "D", "E"]);
      expect(await p.list({ view: "backlog" })).toEqual(all);
      expect(all.tasks[0]?.subtasks).toEqual({ total: 1, done: 0 });
      for (const task of all.tasks) {
        expect(Object.keys(task).sort()).toEqual(
          [...SHORT_TASK, "blocked", "labelIds", "subtasks"].sort(),
        );
      }

      const page = await p.list({ limit: 2, offset: 1 });
      expect(page.total).toBe(5);
      expect(titles(page)).toEqual(["B", "C"]);
      expect(await p.list({ offset: 9 })).toEqual({ total: 5, tasks: [] });
      for (const args of [{ limit: 0 }, { limit: 201 }, { offset: -1 }]) {
        expect(await p.refused(args)).toMatch(/^Input validation error/);
      }
    });

    it("gives 50 tasks unless asked for more", async () => {
      const s = await f.setup();
      await ctx.db.insert(schema.task).values(
        Array.from({ length: 51 }, (_, i) => ({
          id: `${s.web.id}-${i}`,
          projectId: s.web.id,
          number: i + 1,
          title: `T${i}`,
          columnId: s.todo.id,
          authorId: f.owner.id,
          planRank: "a0",
          boardRank: "a0",
        })),
      );
      const ann = await agent(f.ann);
      const count = async (args: object) => {
        const page = await ann.ok<TaskPage>("list_tasks", { projectId: s.web.id, ...args });
        expect(page.total).toBe(51);
        return page.tasks.length;
      };
      expect(await count({})).toBe(50);
      expect(await count({ limit: 200 })).toBe(51);
    });

    it("backlog view: filters", async () => {
      const p = await plan();
      const label = await f.send(f.owner, "POST", `/api/workspaces/${p.ws.id}/labels`, {
        name: "bug",
        color: "red",
      });
      await f.send(f.owner, "PUT", `/api/tasks/${p.c.id}/labels`, { labelIds: [label.id] });
      await f.send(f.owner, "PATCH", `/api/tasks/${p.d.id}`, { assigneeId: f.bob.id });
      await p.move(f.owner, p.b.id, p.doing.id);

      expect(titles(await p.list({ sprintId: p.active.id }))).toEqual(["A", "B"]);
      expect(titles(await p.list({ sprintId: p.planned.id }))).toEqual(["C"]);
      expect(titles(await p.list({ sprintId: "backlog" }))).toEqual(["D", "E"]);
      expect(titles(await p.list({ columnId: p.doing.id }))).toEqual(["B"]);
      expect(titles(await p.list({ assigneeId: f.bob.id }))).toEqual(["D"]);
      const labelled = await p.list({ labelId: label.id });
      expect(labelled.total).toBe(1);
      expect(labelled.tasks[0]).toMatchObject({ title: "C", labelIds: [label.id] });
      expect(await p.list({ sprintId: "backlog", columnId: p.doing.id })).toEqual({
        total: 0,
        tasks: [],
      });
    });

    it("board view: the active sprint with its subtasks, in column order", async () => {
      const p = await plan();
      await p.move(f.owner, p.a.id, p.doing.id);
      await f.send(f.owner, "PATCH", `/api/tasks/${p.a1.id}`, { assigneeId: f.bob.id });
      expect(titles(await p.list({ view: "board" }))).toEqual(["B", "A1", "A"]);
      expect(titles(await p.list({ view: "board", sprintId: p.active.id }))).toHaveLength(3);
      expect(titles(await p.list({ view: "board", columnId: p.doing.id }))).toEqual(["A"]);
      expect(titles(await p.list({ view: "board", assigneeId: f.bob.id }))).toEqual(["A1"]);
      for (const sprintId of [p.planned.id, "backlog"]) {
        expect(await p.refused({ view: "board", sprintId })).toMatch(/active sprint only/);
      }
    });

    it("explains a sprint that is not open and a board without a sprint", async () => {
      const p = await plan();
      await p.close(f.owner, p.active.id);
      expect(await p.refused({ sprintId: p.active.id })).toMatch(/get_sprint/);
      expect(await p.refused({ view: "board" })).toMatch(/No active sprint/);
    });

    it("gives the neighbours of both moves", async () => {
      const p = await plan();
      const board = await p.list({ view: "board" });
      expect(titles(board)).toEqual(["A", "B", "A1"]);
      // `D` entre dans le sprint, puis se place entre une parente et une sous-tâche.
      const planned = await p.ann.ok<ShortTask>("move_task_in_backlog", {
        taskId: p.d.id,
        sprintId: p.active.id,
        afterTaskId: p.a.id,
        beforeTaskId: p.b.id,
      });
      expect(Object.keys(planned).sort()).toEqual(SHORT_TASK);
      expect(titles(await p.list({ sprintId: p.active.id }))).toEqual(["A", "D", "B"]);
      await p.ann.ok("move_task_on_board", {
        taskId: p.d.id,
        columnId: p.todo.id,
        afterTaskId: p.b.id,
        beforeTaskId: p.a1.id,
      });
      expect(titles(await p.list({ view: "board" }))).toEqual(["A", "B", "D", "A1"]);
      const rows = await ctx.db
        .select({ title: schema.task.title })
        .from(schema.task)
        .where(eq(schema.task.sprintId, p.active.id))
        .orderBy(asc(schema.task.boardRank));
      expect(rows.map((r) => r.title)).toEqual(["A", "B", "D", "A1"]);

      await p.ann.ok("move_task_in_backlog", { taskId: p.d.id, sprintId: null });
      expect(titles(await p.list({ sprintId: "backlog" }))).toEqual(["E", "D"]);
    });
  });
});
