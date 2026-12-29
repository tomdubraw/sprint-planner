import { schema } from "@sp/db";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestContext } from "../testing/context";
import { addMember, createUser, signIn } from "../testing/factories";

type Ctx = Awaited<ReturnType<typeof createTestContext>>;
type Col = { id: string; name: string; isDone: boolean };
type Task = { id: string; sprintId: string | null; columnId: string };

describe("assignment needs a membership", () => {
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
    cookie: string | undefined,
    method: "GET" | "POST" | "PATCH" | "DELETE",
    url: string,
    payload?: object,
  ) => ctx.app.inject({ method, url, headers: cookie ? { cookie } : {}, payload });

  async function setup() {
    n++;
    const ownerEmail = `fr-owner${n}@example.com`;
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
    const member = async (roleKey: string, projectIds: string[] | null = null) => {
      n++;
      const email = `fr-m${n}@example.com`;
      const user = await createUser(ctx, { email });
      await addMember(ctx, { workspaceId: ws, userId: user.id, roleKey, projectIds });
      return { email, user, cookie: await signIn(ctx.app, email) };
    };
    const columns = async (pid: string) =>
      (await call(cookie, "GET", `/api/projects/${pid}/columns`)).json() as Col[];
    const mkSprint = async (pid: string) =>
      (await call(cookie, "POST", `/api/projects/${pid}/sprints`, {})).json() as { id: string };
    const mkTask = async (pid: string, title: string, sprintId: string | null = null) =>
      (
        await call(cookie, "POST", `/api/projects/${pid}/tasks`, { title, sprintId })
      ).json() as Task;
    const start = (id: string) =>
      call(cookie, "POST", `/api/sprints/${id}/start`, {
        startDate: "2026-12-01",
        endDate: "2026-12-14",
      });
    const close = (id: string) =>
      call(cookie, "POST", `/api/sprints/${id}/close`, { destination: { type: "backlog" } });
    const moveBoard = (id: string, body: object) =>
      call(cookie, "POST", `/api/tasks/${id}/move-board`, body);
    const accessRows = async (userId: string) =>
      (
        await ctx.db
          .select({ projectId: schema.workspaceMemberProject.projectId })
          .from(schema.workspaceMemberProject)
          .innerJoin(
            schema.workspaceMember,
            eq(schema.workspaceMember.id, schema.workspaceMemberProject.memberId),
          )
          .where(
            and(
              eq(schema.workspaceMember.workspaceId, ws),
              eq(schema.workspaceMember.userId, userId),
            ),
          )
      )
        .map((r) => r.projectId)
        .sort();
    return {
      ws,
      owner,
      cookie,
      web,
      int,
      member,
      columns,
      mkProject,
      mkSprint,
      mkTask,
      start,
      close,
      moveBoard,
      accessRows,
    };
  }

  describe("B2: assignment needs a real membership", () => {
    it("refuses a super-admin who is not a member of the workspace", async () => {
      const s = await setup();
      const task = await s.mkTask(s.web.id, "t");
      const res = await call(s.cookie, "PATCH", `/api/tasks/${task.id}`, {
        assigneeId: (
          await ctx.db.select().from(schema.user).where(eq(schema.user.email, "root@example.com"))
        )[0]?.id,
      });
      expect([res.statusCode, res.json().error.message]).toEqual([
        400,
        "Assignee has no access to this project",
      ]);
      const create = await call(s.cookie, "POST", `/api/projects/${s.web.id}/tasks`, {
        title: "x",
        assigneeId: (
          await ctx.db.select().from(schema.user).where(eq(schema.user.email, "root@example.com"))
        )[0]?.id,
      });
      expect(create.statusCode).toBe(400);
    });

    it("refuses a member whose account is disabled, on creation and on update, with its message", async () => {
      const s = await setup();
      const m = await s.member("editor");
      await ctx.db
        .update(schema.user)
        .set({ disabledAt: new Date() })
        .where(eq(schema.user.id, m.user.id));
      const task = await s.mkTask(s.web.id, "t");
      const expected = [400, "Assignee account is disabled"];
      const patched = await call(s.cookie, "PATCH", `/api/tasks/${task.id}`, {
        assigneeId: m.user.id,
      });
      expect([patched.statusCode, patched.json().error.message]).toEqual(expected);
      const created = await call(s.cookie, "POST", `/api/projects/${s.web.id}/tasks`, {
        title: "x",
        assigneeId: m.user.id,
      });
      expect([created.statusCode, created.json().error.message]).toEqual(expected);
    });

    it("a subtask in a closed sprint: the assignee without access is reported first", async () => {
      const s = await setup();
      const outsider = await s.member("editor", [s.int.id]);
      const sprint = await s.mkSprint(s.web.id);
      const task = await s.mkTask(s.web.id, "t", sprint.id);
      const done = (await s.columns(s.web.id)).find((c) => c.isDone);
      await s.start(sprint.id);
      expect((await s.moveBoard(task.id, { columnId: done?.id })).statusCode).toBe(200);
      expect((await s.close(sprint.id)).statusCode).toBe(200);
      const add = (body: object) =>
        call(s.cookie, "POST", `/api/tasks/${task.id}/subtasks`, { title: "sub", ...body });
      const refused = await add({ assigneeId: outsider.user.id });
      expect([refused.statusCode, refused.json().error.message]).toEqual([
        400,
        "Assignee has no access to this project",
      ]);
      expect((await add({})).statusCode).toBe(409);
    });

    it("the current assignee sent again must still have access", async () => {
      const s = await setup();
      const m = await s.member("editor");
      const task = await s.mkTask(s.web.id, "t");
      const patch = (title: string) =>
        call(s.cookie, "PATCH", `/api/tasks/${task.id}`, { title, assigneeId: m.user.id });
      expect((await patch("first")).statusCode).toBe(200);
      // En base : l'API retirerait aussi l'assignation.
      await ctx.db
        .update(schema.workspaceMember)
        .set({ projectAccess: "selected" })
        .where(eq(schema.workspaceMember.userId, m.user.id));
      const res = await patch("second");
      expect([res.statusCode, res.json().error.message]).toEqual([
        400,
        "Assignee has no access to this project",
      ]);
      const [row] = await ctx.db.select().from(schema.task).where(eq(schema.task.id, task.id));
      expect(row?.title).toBe("first");
    });
  });
});
