import { createId } from "@paralleldrive/cuid2";
import { schema } from "@sp/db";
import { BUILT_IN_ROLES, type Grants } from "@sp/permissions";
import { and, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestContext } from "../testing/context";
import { addMember, createUser, signIn } from "../testing/factories";
import { holdTx, waitsForLock } from "../testing/tx-hold";

type Ctx = Awaited<ReturnType<typeof createTestContext>>;

const gestionnaireGrants: Grants = {
  ...BUILT_IN_ROLES.editor.grants,
  "member.update": "all",
  "member.invite": "all",
  "member.remove": "all",
};

describe("rights ceiling and workspace lock", () => {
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
    const ownerEmail = `ceil-owner${n}@example.com`;
    const owner = await createUser(ctx, { email: ownerEmail });
    const ws = (await call(root, "POST", "/api/workspaces", { name: `WS ${n}`, ownerEmail })).json()
      .id as string;
    const cookie = await signIn(ctx.app, ownerEmail);
    const project = async (key: string) =>
      (await call(cookie, "POST", `/api/workspaces/${ws}/projects`, { name: key, key })).json() as {
        id: string;
      };
    const web = await project("WEB");
    const int = await project("INT");
    const customRole = async (key: string, grants: Grants) => {
      await ctx.db
        .insert(schema.role)
        .values({ id: createId(), workspaceId: ws, key, name: key, grants });
    };
    await customRole("gestionnaire", gestionnaireGrants);
    const member = async (roleKey: string, projectIds: string[] | null = null) => {
      n++;
      const email = `ceil-m${n}@example.com`;
      const user = await createUser(ctx, { email });
      await addMember(ctx, { workspaceId: ws, userId: user.id, roleKey, projectIds });
      return { email, user, cookie: await signIn(ctx.app, email) };
    };
    const roleKeyOf = async (userId: string) =>
      (
        await ctx.db
          .select({ key: schema.role.key })
          .from(schema.workspaceMember)
          .innerJoin(schema.role, eq(schema.role.id, schema.workspaceMember.roleId))
          .where(
            and(
              eq(schema.workspaceMember.workspaceId, ws),
              eq(schema.workspaceMember.userId, userId),
            ),
          )
      )[0]?.key;
    const patchMember = (c: string, userId: string, body: object) =>
      call(c, "PATCH", `/api/workspaces/${ws}/members/${userId}`, body);
    const invite = (
      c: string,
      email: string,
      roleKey: string,
      projectIds: string[] | null = null,
    ) => call(c, "POST", `/api/workspaces/${ws}/invitations`, { email, roleKey, projectIds });
    const lockWorkspace = (tx: Parameters<Parameters<typeof holdTx>[1]>[0]) =>
      tx.execute(sql`select id from workspace where id = ${ws} for no key update`);
    return {
      ws,
      owner,
      cookie,
      web,
      int,
      customRole,
      member,
      roleKeyOf,
      patchMember,
      invite,
      lockWorkspace,
    };
  }

  const roleId = async (ws: string, key: string) =>
    (
      await ctx.db
        .select({ id: schema.role.id })
        .from(schema.role)
        .where(and(eq(schema.role.workspaceId, ws), eq(schema.role.key, key)))
    )[0]?.id as string;

  it("tells a remove-only viewer whose role it covers, as removal then decides", async () => {
    const s = await setup();
    await s.customRole("rh", { "member.remove": "all" });
    await s.customRole("vide", {});
    const rh = await s.member("rh");
    const covered = await s.member("vide");
    const beyond = await s.member("editor");
    const url = `/api/workspaces/${s.ws}/members`;
    const flags = async (cookie: string) => {
      const res = await call(cookie, "GET", url);
      expect(res.statusCode).toBe(200);
      const list = res.json() as { userId: string; roleCovered: boolean }[];
      return [covered, beyond].map((m) => list.find((r) => r.userId === m.user.id)?.roleCovered);
    };
    expect(await flags(rh.cookie)).toEqual([true, false]);
    expect(await flags(s.cookie)).toEqual([true, true]);
    expect(await flags(root)).toEqual([true, true]);
    expect((await call(rh.cookie, "DELETE", `${url}/${beyond.user.id}`)).statusCode).toBe(403);
    expect(await s.roleKeyOf(beyond.user.id)).toBe("editor");
    expect((await call(rh.cookie, "DELETE", `${url}/${covered.user.id}`)).statusCode).toBe(204);
    expect(await s.roleKeyOf(covered.user.id)).toBeUndefined();
  });

  describe("a manager bounded by their own rights", () => {
    it("swaps an Editor and a Reader freely", async () => {
      const s = await setup();
      const mgr = await s.member("gestionnaire");
      const editor = await s.member("editor");
      const reader = await s.member("reader");
      expect(
        (await s.patchMember(mgr.cookie, editor.user.id, { roleKey: "reader" })).statusCode,
      ).toBe(204);
      expect(
        (await s.patchMember(mgr.cookie, reader.user.id, { roleKey: "editor" })).statusCode,
      ).toBe(204);
      expect(await s.roleKeyOf(editor.user.id)).toBe("reader");
      expect(await s.roleKeyOf(reader.user.id)).toBe("editor");
    });

    it("cannot name anyone Administrator, nor touch or remove an Administrator", async () => {
      const s = await setup();
      const mgr = await s.member("gestionnaire");
      const editor = await s.member("editor");
      const admin = await s.member("admin", [s.web.id]);
      const mails = ctx.mailer.sent.length;

      const promote = await s.patchMember(mgr.cookie, editor.user.id, { roleKey: "admin" });
      expect(promote.statusCode).toBe(403);
      expect(await s.roleKeyOf(editor.user.id)).toBe("editor");

      for (const body of [{ roleKey: "reader" }, { projectAccess: "all" }]) {
        const res = await s.patchMember(mgr.cookie, admin.user.id, body);
        expect(res.statusCode).toBe(403);
      }
      expect(await s.roleKeyOf(admin.user.id)).toBe("admin");
      const links = await ctx.db
        .select()
        .from(schema.workspaceMemberProject)
        .innerJoin(
          schema.workspaceMember,
          eq(schema.workspaceMember.id, schema.workspaceMemberProject.memberId),
        )
        .where(eq(schema.workspaceMember.userId, admin.user.id));
      expect(links).toHaveLength(1);

      const removed = await call(
        mgr.cookie,
        "DELETE",
        `/api/workspaces/${s.ws}/members/${admin.user.id}`,
      );
      expect(removed.statusCode).toBe(403);
      expect(await s.roleKeyOf(admin.user.id)).toBe("admin");
      expect(ctx.mailer.sent).toHaveLength(mails);
    });

    it("invites a Reader but not an Administrator, and cannot cancel or resend an Administrator invitation", async () => {
      const s = await setup();
      const mgr = await s.member("gestionnaire");
      const mails = ctx.mailer.sent.length;
      expect((await s.invite(mgr.cookie, "ceil-adm@example.com", "admin")).statusCode).toBe(403);
      expect(ctx.mailer.sent).toHaveLength(mails);
      const pendingFor = (email: string) =>
        ctx.db.select().from(schema.invitation).where(eq(schema.invitation.email, email));
      expect(await pendingFor("ceil-adm@example.com")).toHaveLength(0);
      expect((await s.invite(mgr.cookie, "ceil-rd@example.com", "reader")).statusCode).toBe(201);
      expect(ctx.mailer.sent).toHaveLength(mails + 1);

      const adminInv = (await s.invite(s.cookie, "ceil-adm2@example.com", "admin")).json()
        .id as string;
      const before = ctx.mailer.sent.length;
      const base = `/api/workspaces/${s.ws}/invitations/${adminInv}`;
      expect((await call(mgr.cookie, "POST", `${base}/resend`)).statusCode).toBe(403);
      expect((await call(mgr.cookie, "DELETE", base)).statusCode).toBe(403);
      const [row] = await ctx.db
        .select()
        .from(schema.invitation)
        .where(eq(schema.invitation.id, adminInv));
      expect(row?.revokedAt).toBeNull();
      expect(ctx.mailer.sent).toHaveLength(before);
    });

    it("cannot hand out a role broader than their own scope", async () => {
      const s = await setup();
      await s.customRole("own-editor", { "member.update": "all", "task.update": "own" });
      await s.customRole("all-editor", { "task.update": "all" });
      const mgr = await s.member("own-editor");
      const reader = await s.member("reader");
      const res = await s.patchMember(mgr.cookie, reader.user.id, { roleKey: "all-editor" });
      expect(res.statusCode).toBe(403);
      expect(await s.roleKeyOf(reader.user.id)).toBe("reader");
      expect(
        (await s.patchMember(mgr.cookie, reader.user.id, { roleKey: "own-editor" })).statusCode,
      ).toBe(204);
    });
  });

  it("lets an Administrator manage an Administrator, and a non-member super-admin manage everything", async () => {
    const s = await setup();
    const a1 = await s.member("admin");
    const a2 = await s.member("admin");
    const reader = await s.member("reader");
    expect((await s.patchMember(a1.cookie, a2.user.id, { roleKey: "editor" })).statusCode).toBe(
      204,
    );
    expect((await s.patchMember(a1.cookie, reader.user.id, { roleKey: "admin" })).statusCode).toBe(
      204,
    );
    expect((await s.invite(a1.cookie, "ceil-adm3@example.com", "admin")).statusCode).toBe(201);
    expect((await s.patchMember(root, reader.user.id, { roleKey: "reader" })).statusCode).toBe(204);
    expect(
      (await call(root, "DELETE", `/api/workspaces/${s.ws}/members/${a1.user.id}`)).statusCode,
    ).toBe(204);
    expect((await s.invite(root, "ceil-adm4@example.com", "admin")).statusCode).toBe(201);
  });

  it("bounds resending an invitation to a limited member's scope", async () => {
    const s = await setup();
    const limited = await s.member("admin", [s.web.id]);
    const outside = (await s.invite(s.cookie, "ceil-out@example.com", "reader", [s.int.id])).json()
      .id as string;
    const all = (await s.invite(s.cookie, "ceil-all@example.com", "reader")).json().id as string;
    const inside = (await s.invite(s.cookie, "ceil-in@example.com", "reader", [s.web.id])).json()
      .id as string;
    const mails = ctx.mailer.sent.length;
    const resend = (id: string) =>
      call(limited.cookie, "POST", `/api/workspaces/${s.ws}/invitations/${id}/resend`);
    expect((await resend(outside)).statusCode).toBe(403);
    expect((await resend(all)).statusCode).toBe(403);
    expect(ctx.mailer.sent).toHaveLength(mails);
    expect((await resend(inside)).statusCode).toBe(204);
    expect(ctx.mailer.sent).toHaveLength(mails + 1);
  });

  describe("decisions are taken under the workspace lock", () => {
    it("fails the operation when the actor is demoted while waiting for the lock", async () => {
      const s = await setup();
      const mgr = await s.member("gestionnaire");
      const editor = await s.member("editor");
      const hold = await holdTx(ctx.db, s.lockWorkspace);
      const pending = s.patchMember(mgr.cookie, editor.user.id, { roleKey: "reader" });
      await waitsForLock(ctx.db, pending);
      const reader = await roleId(s.ws, "reader");
      await hold.finish((tx) =>
        tx
          .update(schema.workspaceMember)
          .set({ roleId: reader })
          .where(eq(schema.workspaceMember.userId, mgr.user.id)),
      );
      expect((await pending).statusCode).toBe(403);
      expect(await s.roleKeyOf(editor.user.id)).toBe("editor");
    });

    it("fails the operation when the targeted role is strengthened beyond the ceiling while waiting", async () => {
      const s = await setup();
      await s.customRole("target-role", { "task.update": "all" });
      const mgr = await s.member("gestionnaire");
      const editor = await s.member("editor");
      const hold = await holdTx(ctx.db, s.lockWorkspace);
      const pending = s.patchMember(mgr.cookie, editor.user.id, { roleKey: "target-role" });
      await waitsForLock(ctx.db, pending);
      await hold.finish((tx) =>
        tx
          .update(schema.role)
          .set({ grants: { "task.update": "all", "workspace.update": "all" } })
          .where(and(eq(schema.role.workspaceId, s.ws), eq(schema.role.key, "target-role"))),
      );
      expect((await pending).statusCode).toBe(403);
      expect(await s.roleKeyOf(editor.user.id)).toBe("editor");
    });

    it("fails an invitation when the inviter loses member.invite while waiting", async () => {
      const s = await setup();
      const mgr = await s.member("gestionnaire");
      const hold = await holdTx(ctx.db, s.lockWorkspace);
      const mails = ctx.mailer.sent.length;
      const pending = s.invite(mgr.cookie, "ceil-late@example.com", "reader");
      await waitsForLock(ctx.db, pending);
      const reader = await roleId(s.ws, "reader");
      await hold.finish((tx) =>
        tx
          .update(schema.workspaceMember)
          .set({ roleId: reader })
          .where(eq(schema.workspaceMember.userId, mgr.user.id)),
      );
      expect((await pending).statusCode).toBe(403);
      expect(ctx.mailer.sent).toHaveLength(mails);
    });
  });

  describe("ownership transfer", () => {
    const waiters = async (count: number) => {
      for (;;) {
        const { rows } = await ctx.db.execute<{ n: number }>(
          sql`select count(*)::int as n from pg_locks l join pg_stat_activity a on a.pid = l.pid
              where not l.granted and a.datname = current_database()`,
        );
        if ((rows[0]?.n ?? 0) >= count) return;
        await new Promise((r) => setImmediate(r));
      }
    };
    const owners = async (ws: string) =>
      ctx.db
        .select({ userId: schema.workspaceMember.userId })
        .from(schema.workspaceMember)
        .innerJoin(schema.role, eq(schema.role.id, schema.workspaceMember.roleId))
        .where(and(eq(schema.workspaceMember.workspaceId, ws), eq(schema.role.key, "owner")));
    const transfer = (c: string, ws: string, userId: string) =>
      call(c, "POST", `/api/workspaces/${ws}/transfer-ownership`, { userId });

    it("answers 404 and keeps the owner when the recipient is removed while waiting", async () => {
      const s = await setup();
      const dest = await s.member("admin");
      const hold = await holdTx(ctx.db, s.lockWorkspace);
      const pending = transfer(s.cookie, s.ws, dest.user.id);
      await waitsForLock(ctx.db, pending);
      await hold.finish((tx) =>
        tx.delete(schema.workspaceMember).where(eq(schema.workspaceMember.userId, dest.user.id)),
      );
      expect((await pending).statusCode).toBe(404);
      expect((await owners(s.ws)).map((o) => o.userId)).toEqual([s.owner.id]);
    });

    it("answers 404 when the acting owner is removed from the workspace while waiting", async () => {
      const s = await setup();
      const dest = await s.member("admin");
      const hold = await holdTx(ctx.db, s.lockWorkspace);
      const pending = transfer(s.cookie, s.ws, dest.user.id);
      await waitsForLock(ctx.db, pending);
      await hold.finish((tx) =>
        tx.delete(schema.workspaceMember).where(eq(schema.workspaceMember.userId, s.owner.id)),
      );
      expect((await pending).statusCode).toBe(404);
      expect(await s.roleKeyOf(dest.user.id)).toBe("admin");
    });

    it("lets one of two simultaneous transfers through and leaves exactly one owner", async () => {
      const s = await setup();
      const a = await s.member("admin");
      const b = await s.member("admin");
      const hold = await holdTx(ctx.db, s.lockWorkspace);
      const first = transfer(s.cookie, s.ws, a.user.id);
      const second = transfer(s.cookie, s.ws, b.user.id);
      await waiters(2);
      await hold.finish();
      const codes = [(await first).statusCode, (await second).statusCode].sort();
      expect(codes).toEqual([204, 403]);
      expect(await owners(s.ws)).toHaveLength(1);
    });

    it("lets a non-member super-admin transfer", async () => {
      const s = await setup();
      const dest = await s.member("admin");
      expect((await transfer(root, s.ws, dest.user.id)).statusCode).toBe(204);
      expect((await owners(s.ws)).map((o) => o.userId)).toEqual([dest.user.id]);
    });
  });
});
