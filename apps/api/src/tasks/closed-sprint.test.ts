import { schema } from "@sp/db";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestContext } from "../testing/context";
import { addMember, createUser, signIn } from "../testing/factories";

type Ctx = Awaited<ReturnType<typeof createTestContext>>;
type Col = { id: string; name: string; isDone: boolean };
type Task = { id: string; sprintId: string | null; columnId: string };

describe("closed sprint tasks are frozen", () => {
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

  describe("M3: a closed sprint is frozen", () => {
    async function closedSprintWithDoneTask() {
      const s = await setup();
      const cols = await s.columns(s.web.id);
      const done = cols.find((c) => c.isDone) as Col;
      const sprint = await s.mkSprint(s.web.id);
      const task = await s.mkTask(s.web.id, "finished", sprint.id);
      expect((await s.moveBoard(task.id, { columnId: done.id })).statusCode).toBe(200);
      expect((await s.start(sprint.id)).statusCode).toBe(200);
      expect((await s.close(sprint.id)).statusCode).toBe(200);
      return { s, sprint, task, done, cols };
    }
    const closedConflict = (res: {
      statusCode: number;
      json: () => { error: { code: string; message: string } };
    }) => [res.statusCode, res.json().error.code, res.json().error.message];
    const expected = [409, "CONFLICT", "Task belongs to a closed sprint"];

    it("refuses move-board, move-plan, bulk-move-plan and move-project on its tasks", async () => {
      const { s, task, cols } = await closedSprintWithDoneTask();
      const open = cols.find((c) => !c.isDone) as Col;

      expect(closedConflict(await s.moveBoard(task.id, { columnId: open.id }))).toEqual(expected);
      expect(
        closedConflict(
          await call(s.cookie, "POST", `/api/tasks/${task.id}/move-plan`, { sprintId: null }),
        ),
      ).toEqual(expected);
      const free = await s.mkTask(s.web.id, "free");
      expect(
        closedConflict(
          await call(s.cookie, "POST", `/api/projects/${s.web.id}/tasks/bulk-move-plan`, {
            taskIds: [free.id, task.id],
            sprintId: null,
          }),
        ),
      ).toEqual(expected);
      expect(
        closedConflict(
          await call(s.cookie, "POST", `/api/tasks/${task.id}/move-project`, {
            projectId: s.int.id,
          }),
        ),
      ).toEqual(expected);
      const rows = await ctx.db.select().from(schema.task).where(eq(schema.task.id, task.id));
      expect(rows[0]?.projectId).toBe(s.web.id);
      expect(rows[0]?.sprintId).not.toBeNull();
    });

    const taskRow = async (id: string) =>
      (await ctx.db.select().from(schema.task).where(eq(schema.task.id, id)))[0];
    const addDoneColumn = async (s: Awaited<ReturnType<typeof setup>>) =>
      (
        await call(s.cookie, "POST", `/api/projects/${s.web.id}/columns`, {
          name: "Livré",
          isDone: true,
        })
      ).json() as Col;

    it("a column losing isDone hands its closed-sprint tasks to another done column", async () => {
      const { s, sprint, task, done } = await closedSprintWithDoneTask();
      const witness = await s.mkTask(s.web.id, "backlog task");
      expect((await s.moveBoard(witness.id, { columnId: done.id })).statusCode).toBe(200);
      const delivered = await addDoneColumn(s);

      const uncheck = await call(s.cookie, "PATCH", `/api/columns/${done.id}`, { isDone: false });

      expect(uncheck.statusCode).toBe(200);
      expect(await taskRow(task.id)).toMatchObject({ sprintId: sprint.id, columnId: delivered.id });
      expect((await taskRow(witness.id))?.columnId).toBe(done.id);
    });

    it("deleting a done column sends its closed-sprint tasks to a done column, not moveTo", async () => {
      const { s, sprint, task, done, cols } = await closedSprintWithDoneTask();
      const witness = await s.mkTask(s.web.id, "backlog task");
      expect((await s.moveBoard(witness.id, { columnId: done.id })).statusCode).toBe(200);
      const delivered = await addDoneColumn(s);
      const open = cols.find((c) => !c.isDone) as Col;

      const del = await call(s.cookie, "DELETE", `/api/columns/${done.id}?moveTo=${open.id}`);

      expect(del.statusCode).toBe(204);
      expect(await taskRow(task.id)).toMatchObject({ sprintId: sprint.id, columnId: delivered.id });
      expect((await taskRow(witness.id))?.columnId).toBe(open.id);
    });

    it("renaming or reordering a done column leaves its closed-sprint tasks in place", async () => {
      const { s, task, done } = await closedSprintWithDoneTask();
      await addDoneColumn(s);
      const res = await call(s.cookie, "PATCH", `/api/columns/${done.id}`, {
        name: "Fini",
        position: 0,
      });
      expect(res.statusCode).toBe(200);
      expect((await taskRow(task.id))?.columnId).toBe(done.id);
    });
  });
});
