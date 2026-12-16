import { schema } from "@sp/db";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestContext } from "../testing/context";
import { addMember, createUser, signIn } from "../testing/factories";

type Ctx = Awaited<ReturnType<typeof createTestContext>>;
type Col = { id: string; name: string; isDone: boolean };
type Task = { id: string; sprintId: string | null; columnId: string };

describe("column deletion ranks", () => {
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

  describe("M2: ranks after deleting a column", () => {
    it("re-ranks moved tasks after the target's and the board order matches move order", async () => {
      const s = await setup();
      const [todo, doing, , done] = await s.columns(s.web.id);
      const sprint = await s.mkSprint(s.web.id);
      const a1 = await s.mkTask(s.web.id, "a1", sprint.id);
      const a2 = await s.mkTask(s.web.id, "a2", sprint.id);
      const b1 = await s.mkTask(s.web.id, "b1", sprint.id);
      const b2 = await s.mkTask(s.web.id, "b2", sprint.id);
      const probe = await s.mkTask(s.web.id, "probe", sprint.id);
      for (const t of [b1, b2]) {
        expect((await s.moveBoard(t.id, { columnId: (doing as Col).id })).statusCode).toBe(200);
      }
      expect((await s.moveBoard(probe.id, { columnId: (done as Col).id })).statusCode).toBe(200);
      expect((await s.start(sprint.id)).statusCode).toBe(200);

      const del = await call(
        s.cookie,
        "DELETE",
        `/api/columns/${(doing as Col).id}?moveTo=${(todo as Col).id}`,
      );
      expect(del.statusCode).toBe(204);

      const board = async () =>
        (
          (await call(s.cookie, "GET", `/api/projects/${s.web.id}/board`)).json() as {
            columns: (Col & { tasks: Task[] })[];
          }
        ).columns
          .find((c) => c.id === (todo as Col).id)
          ?.tasks.map((t) => t.id) ?? [];
      const shown = await board();
      expect(shown).toEqual([a1.id, a2.id, b1.id, b2.id].filter((id) => shown.includes(id)));
      expect(shown.slice(0, 4)).toEqual([a1.id, a2.id, b1.id, b2.id]);

      for (let i = 1; i < shown.length; i++) {
        const cur = await board();
        const res = await s.moveBoard(probe.id, {
          columnId: (todo as Col).id,
          afterTaskId: cur[i - 1],
          beforeTaskId: cur[i],
        });
        expect([i, res.statusCode]).toEqual([i, 200]);
        const placed = await board();
        expect(placed[i]).toBe(probe.id);
        expect((await s.moveBoard(probe.id, { columnId: (done as Col).id })).statusCode).toBe(200);
      }
    });
  });
});
