import { schema } from "@sp/db";
import { and, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestContext } from "../testing/context";
import { addMember, createUser, signIn } from "../testing/factories";

type Ctx = Awaited<ReturnType<typeof createTestContext>>;
type Col = { id: string; name: string; isDone: boolean };
type Task = { id: string; sprintId: string | null; columnId: string };

describe("invitation acceptance", () => {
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

  const tokenFromMail = (to: string) => {
    const mail = [...ctx.mailer.sent].reverse().find((m) => m.to === to);
    const match = mail?.text.match(/\/invitations\/([A-Za-z0-9_-]+)/);
    if (!match?.[1]) throw new Error(`no invitation mail for ${to}`);
    return match[1];
  };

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

  describe("M1/B5: accepting an invitation", () => {
    it("accepts with the projects that still exist", async () => {
      const s = await setup();
      const tmp = await s.mkProject("TMP");
      const email = "client@example.com";
      const inv = await call(s.cookie, "POST", `/api/workspaces/${s.ws}/invitations`, {
        email,
        roleKey: "reader",
        projectIds: [s.web.id, tmp.id],
      });
      expect(inv.statusCode).toBe(201);
      expect((await call(s.cookie, "DELETE", `/api/projects/${tmp.id}`)).statusCode).toBe(204);

      const res = await call(undefined, "POST", `/api/invitations/${tokenFromMail(email)}/accept`, {
        name: "Client",
        password: "password-123",
      });
      expect(res.statusCode).toBe(200);
      const cookie = await signIn(ctx.app, email);
      expect((await call(cookie, "GET", `/api/projects/${s.web.id}`)).statusCode).toBe(200);
      expect((await call(cookie, "GET", `/api/projects/${s.int.id}`)).statusCode).toBe(404);
    });

    it("leaves no orphan account when the membership cannot be created", async () => {
      const s = await setup();
      const email = "orphan@example.com";
      await call(s.cookie, "POST", `/api/workspaces/${s.ws}/invitations`, {
        email,
        roleKey: "reader",
        projectIds: null,
      });
      await ctx.db.execute(sql`
        CREATE FUNCTION fail_member_insert() RETURNS trigger AS $fn$
        BEGIN RAISE EXCEPTION 'member insert blocked'; END $fn$ LANGUAGE plpgsql`);
      await ctx.db.execute(
        sql`CREATE TRIGGER block_member BEFORE INSERT ON workspace_member FOR EACH ROW EXECUTE FUNCTION fail_member_insert()`,
      );
      try {
        const token = tokenFromMail(email);
        const res = await call(undefined, "POST", `/api/invitations/${token}/accept`, {
          name: "Orphan",
          password: "password-123",
        });
        expect(res.statusCode).toBe(500);
        const users = await ctx.db.select().from(schema.user).where(eq(schema.user.email, email));
        expect(users).toHaveLength(0);
        // Le lien reste utilisable.
        const desc = await call(undefined, "GET", `/api/invitations/${token}`);
        expect(desc.statusCode).toBe(200);
        expect(desc.json().accountExists).toBe(false);
      } finally {
        await ctx.db.execute(sql`DROP TRIGGER block_member ON workspace_member`);
        await ctx.db.execute(sql`DROP FUNCTION fail_member_insert()`);
      }
    });

    it("does not reserve the invitation for a request with an invalid body", async () => {
      const s = await setup();
      const email = "noreserve@example.com";
      await call(s.cookie, "POST", `/api/workspaces/${s.ws}/invitations`, {
        email,
        roleKey: "reader",
        projectIds: null,
      });
      await ctx.db.execute(sql`CREATE TABLE inv_update_log (id text)`);
      await ctx.db.execute(sql`
        CREATE FUNCTION log_inv_update() RETURNS trigger AS $fn$
        BEGIN INSERT INTO inv_update_log VALUES (NEW.id); RETURN NEW; END $fn$ LANGUAGE plpgsql`);
      await ctx.db.execute(
        sql`CREATE TRIGGER log_inv AFTER UPDATE ON invitation FOR EACH ROW EXECUTE FUNCTION log_inv_update()`,
      );
      try {
        const token = tokenFromMail(email);
        const short = await call(undefined, "POST", `/api/invitations/${token}/accept`, {
          name: "N",
          password: "short",
        });
        expect([short.statusCode, short.json().error.message]).toEqual([
          400,
          "password must be at least 8 characters",
        ]);
        const noName = await call(undefined, "POST", `/api/invitations/${token}/accept`, {
          password: "password-123",
        });
        expect([noName.statusCode, noName.json().error.message]).toEqual([400, "name is required"]);
        const log = await ctx.db.execute(sql`SELECT count(*)::int AS c FROM inv_update_log`);
        expect((log.rows[0] as { c: number }).c).toBe(0);
      } finally {
        await ctx.db.execute(sql`DROP TRIGGER log_inv ON invitation`);
        await ctx.db.execute(sql`DROP FUNCTION log_inv_update()`);
        await ctx.db.execute(sql`DROP TABLE inv_update_log`);
      }
    });
  });
});
