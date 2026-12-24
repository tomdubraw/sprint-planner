import { schema } from "@sp/db";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestContext } from "../testing/context";
import { addMember, createUser, signIn } from "../testing/factories";

type Ctx = Awaited<ReturnType<typeof createTestContext>>;
type Col = { id: string; name: string; isDone: boolean };
type Task = { id: string; sprintId: string | null; columnId: string };
type Member = { userId: string; projectAccess: "all" | { projectIds: string[] }; email?: string };

describe("member management scope and ownership transfer", () => {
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

  describe("H1/B3: member management is bounded to the actor's projects", () => {
    it("refuses an invitation wider than the limited actor's scope", async () => {
      const s = await setup();
      const admin = await s.member("admin", [s.web.id]);
      const url = `/api/workspaces/${s.ws}/invitations`;
      const base = { email: "wide@example.com", roleKey: "reader" };

      const all = await call(admin.cookie, "POST", url, { ...base, projectIds: null });
      expect([all.statusCode, all.json().error.message]).toEqual([403, "Missing permission"]);
      const hidden = await call(admin.cookie, "POST", url, { ...base, projectIds: [s.int.id] });
      expect([hidden.statusCode, hidden.json().error.message]).toEqual([400, "Unknown project"]);
      const mixed = await call(admin.cookie, "POST", url, {
        ...base,
        projectIds: [s.web.id, s.int.id],
      });
      expect(mixed.statusCode).toBe(400);
      const ok = await call(admin.cookie, "POST", url, { ...base, projectIds: [s.web.id] });
      expect(ok.statusCode).toBe(201);
      const asOwner = await call(s.cookie, "POST", url, {
        email: "wide2@example.com",
        roleKey: "reader",
        projectIds: null,
      });
      expect(asOwner.statusCode).toBe(201);
    });

    it("refuses to widen or reach outside the scope when updating a member", async () => {
      const s = await setup();
      const admin = await s.member("admin", [s.web.id]);
      const target = await s.member("reader", [s.web.id]);
      const url = `/api/workspaces/${s.ws}/members/${target.user.id}`;

      const all = await call(admin.cookie, "PATCH", url, { projectAccess: "all" });
      expect([all.statusCode, all.json().error.message]).toEqual([403, "Missing permission"]);
      const hidden = await call(admin.cookie, "PATCH", url, {
        projectAccess: { projectIds: [s.web.id, s.int.id] },
      });
      expect([hidden.statusCode, hidden.json().error.message]).toEqual([400, "Unknown project"]);
      expect(await s.accessRows(target.user.id)).toEqual([s.web.id]);
      // Un changement de rôle est permis sur un membre entièrement dans le périmètre.
      const role = await call(admin.cookie, "PATCH", url, { roleKey: "editor" });
      expect(role.statusCode).toBe(204);
    });

    it("keeps the target's projects the actor cannot see when it edits the access", async () => {
      const s = await setup();
      const admin = await s.member("admin", [s.web.id]);
      const target = await s.member("editor", [s.web.id, s.int.id]);
      const url = `/api/workspaces/${s.ws}/members/${target.user.id}`;
      const task = await s.mkTask(s.int.id, "hidden work");
      await call(s.cookie, "PATCH", `/api/tasks/${task.id}`, { assigneeId: target.user.id });

      const res = await call(admin.cookie, "PATCH", url, { projectAccess: { projectIds: [] } });
      expect(res.statusCode).toBe(204);
      expect(await s.accessRows(target.user.id)).toEqual([s.int.id]);
      const after = await call(s.cookie, "GET", `/api/tasks/${task.id}`);
      expect(after.json().assigneeId).toBe(target.user.id);

      const add = await call(admin.cookie, "PATCH", url, {
        projectAccess: { projectIds: [s.web.id] },
      });
      expect(add.statusCode).toBe(204);
      expect(await s.accessRows(target.user.id)).toEqual([s.web.id, s.int.id].sort());
    });

    it("refuses a limited actor any access change on a member who has access to all", async () => {
      const s = await setup();
      const admin = await s.member("admin", [s.web.id]);
      const target = await s.member("reader");
      const url = `/api/workspaces/${s.ws}/members/${target.user.id}`;
      const res = await call(admin.cookie, "PATCH", url, {
        projectAccess: { projectIds: [s.web.id] },
      });
      expect([res.statusCode, res.json().error.message]).toEqual([403, "Missing permission"]);
      const [row] = await ctx.db
        .select({ access: schema.workspaceMember.projectAccess })
        .from(schema.workspaceMember)
        .where(eq(schema.workspaceMember.userId, target.user.id));
      expect(row?.access).toBe("all");
    });

    it("refuses a limited actor a role change that reaches projects outside its scope", async () => {
      const s = await setup();
      const admin = await s.member("admin", [s.web.id]);
      const everywhere = await s.member("reader");
      const wide = await s.member("reader", [s.web.id, s.int.id]);
      for (const target of [everywhere, wide]) {
        const url = `/api/workspaces/${s.ws}/members/${target.user.id}`;
        for (const body of [
          { roleKey: "admin" },
          { roleKey: "admin", projectAccess: { projectIds: [s.web.id] } },
        ]) {
          const res = await call(admin.cookie, "PATCH", url, body);
          expect([res.statusCode, res.json().error.message]).toEqual([403, "Missing permission"]);
        }
        const [row] = await ctx.db
          .select({ roleKey: schema.role.key })
          .from(schema.workspaceMember)
          .innerJoin(schema.role, eq(schema.role.id, schema.workspaceMember.roleId))
          .where(eq(schema.workspaceMember.userId, target.user.id));
        expect(row?.roleKey).toBe("reader");
      }
    });

    it("an unrestricted actor and the super-admin are unaffected", async () => {
      const s = await setup();
      const admin = await s.member("admin");
      const target = await s.member("reader", [s.web.id]);
      const url = `/api/workspaces/${s.ws}/members/${target.user.id}`;
      expect(
        (await call(admin.cookie, "PATCH", url, { projectAccess: { projectIds: [s.int.id] } }))
          .statusCode,
      ).toBe(204);
      expect(await s.accessRows(target.user.id)).toEqual([s.int.id]);
      expect((await call(root, "PATCH", url, { projectAccess: "all" })).statusCode).toBe(204);
    });

    it("bounds member removal to the limited actor's scope", async () => {
      const s = await setup();
      const admin = await s.member("admin", [s.web.id]);
      const allMember = await s.member("reader");
      const wide = await s.member("reader", [s.web.id, s.int.id]);
      const hiddenOnly = await s.member("reader", [s.int.id]);
      const inScope = await s.member("reader", [s.web.id]);
      const remove = (userId: string, cookie = admin.cookie) =>
        call(cookie, "DELETE", `/api/workspaces/${s.ws}/members/${userId}`);
      const present = async (userId: string) =>
        (
          await ctx.db
            .select({ id: schema.workspaceMember.id })
            .from(schema.workspaceMember)
            .where(eq(schema.workspaceMember.userId, userId))
        ).length;

      for (const m of [allMember, wide, hiddenOnly]) {
        const res = await remove(m.user.id);
        expect([res.statusCode, res.json().error.message]).toEqual([403, "Missing permission"]);
        expect(await present(m.user.id)).toBe(1);
      }
      expect((await remove(inScope.user.id)).statusCode).toBe(204);
      expect(await present(inScope.user.id)).toBe(0);
      expect((await remove(allMember.user.id, s.cookie)).statusCode).toBe(204);
      expect((await remove(wide.user.id, root)).statusCode).toBe(204);
    });

    it("bounds invitation revocation to the limited actor's scope", async () => {
      const s = await setup();
      const admin = await s.member("admin", [s.web.id]);
      const invite = async (email: string, projectIds: string[] | null) =>
        (
          await call(s.cookie, "POST", `/api/workspaces/${s.ws}/invitations`, {
            email,
            roleKey: "reader",
            projectIds,
          })
        ).json().id as string;
      const pending = async (id: string) =>
        (
          await ctx.db
            .select({ revokedAt: schema.invitation.revokedAt })
            .from(schema.invitation)
            .where(eq(schema.invitation.id, id))
        )[0]?.revokedAt === null;
      const revoke = (id: string, cookie = admin.cookie) =>
        call(cookie, "DELETE", `/api/workspaces/${s.ws}/invitations/${id}`);

      const all = await invite("inv-all@example.com", null);
      const mixed = await invite("inv-mixed@example.com", [s.web.id, s.int.id]);
      const inScope = await invite("inv-in@example.com", [s.web.id]);
      const resend = (id: string) =>
        call(admin.cookie, "POST", `/api/workspaces/${s.ws}/invitations/${id}/resend`);
      expect((await resend(all)).statusCode).toBe(403);
      expect((await resend(inScope)).statusCode).toBe(204);
      for (const id of [all, mixed]) {
        const res = await revoke(id);
        expect([res.statusCode, res.json().error.message]).toEqual([403, "Missing permission"]);
        expect(await pending(id)).toBe(true);
      }
      expect((await revoke(inScope)).statusCode).toBe(204);
      expect(await pending(inScope)).toBe(false);
      expect((await revoke(all, s.cookie)).statusCode).toBe(204);
    });

    it("flags hasHiddenProjects without revealing the hidden ids", async () => {
      const s = await setup();
      const limited = await s.member("admin", [s.web.id]);
      const wide = await s.member("reader", [s.web.id, s.int.id]);
      const hiddenOnly = await s.member("reader", [s.int.id]);
      const inScope = await s.member("reader", [s.web.id]);
      const everyone = await s.member("reader");
      const invite = (email: string, projectIds: string[] | null) =>
        call(s.cookie, "POST", `/api/workspaces/${s.ws}/invitations`, {
          email,
          roleKey: "reader",
          projectIds,
        });
      await invite("h-wide@example.com", [s.web.id, s.int.id]);
      await invite("h-hidden@example.com", [s.int.id]);
      await invite("h-in@example.com", [s.web.id]);
      await invite("h-all@example.com", null);
      type Inv = { email: string; projectIds: string[] | null; hasHiddenProjects: boolean };
      type Mem = Member & { hasHiddenProjects: boolean };
      const members = async (cookie: string) =>
        (await call(cookie, "GET", `/api/workspaces/${s.ws}/members`)).json() as Mem[];
      const invitations = async (cookie: string) =>
        (await call(cookie, "GET", `/api/workspaces/${s.ws}/invitations`)).json() as Inv[];

      const lm = await members(limited.cookie);
      const flag = (id: string) => lm.find((m) => m.userId === id)?.hasHiddenProjects;
      expect([wide, hiddenOnly, inScope, everyone].map((m) => flag(m.user.id))).toEqual([
        true,
        true,
        false,
        false,
      ]);
      expect(lm.find((m) => m.userId === hiddenOnly.user.id)?.projectAccess).toEqual({
        projectIds: [],
      });
      const li = await invitations(limited.cookie);
      const iflag = (e: string) => li.find((i) => i.email === e)?.hasHiddenProjects;
      expect(["h-wide", "h-hidden", "h-in", "h-all"].map((p) => iflag(`${p}@example.com`))).toEqual(
        [true, true, false, false],
      );

      expect((await members(s.cookie)).every((m) => m.hasHiddenProjects === false)).toBe(true);
      expect((await invitations(s.cookie)).every((i) => i.hasHiddenProjects === false)).toBe(true);
    });

    it("hides project ids outside a limited caller's scope in members and invitations lists", async () => {
      const s = await setup();
      const limited = await s.member("admin", [s.web.id]);
      const other = await s.member("reader", [s.web.id, s.int.id]);
      const inv = await call(s.cookie, "POST", `/api/workspaces/${s.ws}/invitations`, {
        email: "pending@example.com",
        roleKey: "reader",
        projectIds: [s.web.id, s.int.id],
      });
      expect(inv.statusCode).toBe(201);

      const members = (
        await call(limited.cookie, "GET", `/api/workspaces/${s.ws}/members`)
      ).json() as Member[];
      expect(members.find((m) => m.userId === other.user.id)?.projectAccess).toEqual({
        projectIds: [s.web.id],
      });
      const pending = (
        await call(limited.cookie, "GET", `/api/workspaces/${s.ws}/invitations`)
      ).json() as { email: string; projectIds: string[] | null }[];
      expect(pending.find((i) => i.email === "pending@example.com")?.projectIds).toEqual([
        s.web.id,
      ]);
      const asOwner = (
        await call(s.cookie, "GET", `/api/workspaces/${s.ws}/members`)
      ).json() as Member[];
      expect(asOwner.find((m) => m.userId === other.user.id)?.projectAccess).toEqual({
        projectIds: expect.arrayContaining([s.web.id, s.int.id]),
      });
    });
  });

  describe("B1: transferring ownership", () => {
    it("revokes pending owner invitations", async () => {
      n++;
      const email = `fr-future${n}@example.com`;
      const ws = (
        await call(root, "POST", "/api/workspaces", { name: "Fresh", ownerEmail: email })
      ).json().id as string;
      const token = tokenFromMail(email);
      n++;
      const mEmail = `fr-newowner${n}@example.com`;
      const m = await createUser(ctx, { email: mEmail });
      await addMember(ctx, { workspaceId: ws, userId: m.id, roleKey: "admin" });
      const res = await call(root, "POST", `/api/workspaces/${ws}/transfer-ownership`, {
        userId: m.id,
      });
      expect(res.statusCode).toBe(204);

      const accept = await call(undefined, "POST", `/api/invitations/${token}/accept`, {
        name: "Late",
        password: "password-123",
      });
      expect(accept.statusCode).toBe(410);
      const owners = await ctx.db
        .select()
        .from(schema.workspaceMember)
        .innerJoin(schema.role, eq(schema.role.id, schema.workspaceMember.roleId))
        .where(and(eq(schema.workspaceMember.workspaceId, ws), eq(schema.role.key, "owner")));
      expect(owners).toHaveLength(1);
    });
  });
});
