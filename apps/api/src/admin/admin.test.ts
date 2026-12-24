import { schema } from "@sp/db";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestContext } from "../testing/context";
import { addMember, createUser, signIn } from "../testing/factories";
import { holdTx, waitsForLock } from "../testing/tx-hold";

type Ctx = Awaited<ReturnType<typeof createTestContext>>;
type AdminUser = {
  id: string;
  name: string;
  email: string;
  isSuperAdmin: boolean;
  disabled: boolean;
  createdAt: string;
  workspaces: { id: string; name: string; roleKey: string; roleName: string }[];
};
type AdminWorkspace = {
  id: string;
  name: string;
  createdAt: string;
  memberCount: number;
  projectCount: number;
  owner: { userId: string; name: string; email: string; disabled: boolean } | null;
  pendingOwnerEmail: string | null;
};

describe("super-admin console", () => {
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

  const superAdmin = async () => {
    n++;
    const email = `sa${n}@example.com`;
    const user = await createUser(ctx, { email, name: `SA ${n}`, superAdmin: true });
    return { user, email, cookie: await signIn(ctx.app, email) };
  };
  const patch = (cookie: string, userId: string, body: object) =>
    call(cookie, "PATCH", `/api/admin/users/${userId}`, body);
  const users = async () => (await call(root, "GET", "/api/admin/users")).json() as AdminUser[];
  const row = async (id: string) => (await users()).find((u) => u.id === id);

  describe("access", () => {
    it.each(["/api/admin/workspaces", "/api/admin/users"])(
      "%s: 401 without session, 403 for a workspace owner, 200 for a super-admin",
      async (url) => {
        n++;
        const email = `own${n}@example.com`;
        await createUser(ctx, { email });
        await call(root, "POST", "/api/workspaces", { name: `Own ${n}`, ownerEmail: email });
        const owner = await signIn(ctx.app, email);
        expect((await call(undefined, "GET", url)).statusCode).toBe(401);
        const denied = await call(owner, "GET", url);
        expect(denied.statusCode).toBe(403);
        expect(denied.json().error.code).toBe("FORBIDDEN");
        expect(denied.json().error.message).toBe("Super-admin only");
        expect((await call(root, "GET", url)).statusCode).toBe(200);
      },
    );

    it("PATCH: 401 without session, 403 for a non super-admin", async () => {
      n++;
      const email = `plain${n}@example.com`;
      const plain = await createUser(ctx, { email });
      const cookie = await signIn(ctx.app, email);
      expect(
        (await call(undefined, "PATCH", `/api/admin/users/${plain.id}`, { disabled: true }))
          .statusCode,
      ).toBe(401);
      const denied = await patch(cookie, plain.id, { isSuperAdmin: true });
      expect(denied.statusCode).toBe(403);
      expect(denied.json().error).toEqual({ code: "FORBIDDEN", message: "Super-admin only" });
      expect((await row(plain.id))?.isSuperAdmin).toBe(false);
    });
  });

  describe("lists", () => {
    it("lists workspaces with counts, owner and pending owner", async () => {
      n++;
      const ownerEmail = `lo${n}@example.com`;
      const owner = await createUser(ctx, { email: ownerEmail, name: "List Owner" });
      const owned = (
        await call(root, "POST", "/api/workspaces", { name: `ZZ owned ${n}`, ownerEmail })
      ).json().id as string;
      const ownerCookie = await signIn(ctx.app, ownerEmail);
      for (const key of ["AAA", "BBB"]) {
        await call(ownerCookie, "POST", `/api/workspaces/${owned}/projects`, { name: key, key });
      }
      const member = await createUser(ctx, { email: `lm${n}@example.com` });
      await addMember(ctx, { workspaceId: owned, userId: member.id, roleKey: "reader" });
      const pendingEmail = `pending${n}@example.com`;
      const invited = (
        await call(root, "POST", "/api/workspaces", {
          name: `ZZ invited ${n}`,
          ownerEmail: pendingEmail,
        })
      ).json().id as string;

      const res = await call(root, "GET", "/api/admin/workspaces");
      expect(res.statusCode).toBe(200);
      const list = res.json() as AdminWorkspace[];
      const byId = (id: string) => list.find((w) => w.id === id);
      expect(byId(owned)).toEqual({
        id: owned,
        name: `ZZ owned ${n}`,
        createdAt: expect.stringMatching(/^\d{4}-\d\d-\d\dT/),
        memberCount: 2,
        projectCount: 2,
        owner: { userId: owner.id, name: "List Owner", email: ownerEmail, disabled: false },
        pendingOwnerEmail: null,
      });
      expect(byId(invited)).toEqual({
        id: invited,
        name: `ZZ invited ${n}`,
        createdAt: expect.stringMatching(/^\d{4}-\d\d-\d\dT/),
        memberCount: 0,
        projectCount: 0,
        owner: null,
        pendingOwnerEmail: pendingEmail,
      });
      expect(list.map((w) => w.name)).toEqual([...list.map((w) => w.name)].sort());
    });

    it("shows a disabled owner as disabled", async () => {
      n++;
      const ownerEmail = `do${n}@example.com`;
      const owner = await createUser(ctx, { email: ownerEmail });
      const ws = (
        await call(root, "POST", "/api/workspaces", { name: `Dis ${n}`, ownerEmail })
      ).json().id as string;
      await patch(root, owner.id, { disabled: true });
      const list = (await call(root, "GET", "/api/admin/workspaces")).json() as AdminWorkspace[];
      expect(list.find((w) => w.id === ws)?.owner?.disabled).toBe(true);
    });

    it("lists users with their workspaces and roles, and users without a workspace", async () => {
      n++;
      const a = await createUser(ctx, { email: `ua${n}@example.com`, name: "User A" });
      const lonely = await createUser(ctx, { email: `ul${n}@example.com`, name: "User Lonely" });
      const ownerEmail = `uo${n}@example.com`;
      await createUser(ctx, { email: ownerEmail });
      const ws1 = (
        await call(root, "POST", "/api/workspaces", { name: `B ws ${n}`, ownerEmail })
      ).json().id as string;
      const ws2 = (
        await call(root, "POST", "/api/workspaces", { name: `A ws ${n}`, ownerEmail })
      ).json().id as string;
      await addMember(ctx, { workspaceId: ws1, userId: a.id, roleKey: "editor" });
      await addMember(ctx, { workspaceId: ws2, userId: a.id, roleKey: "reader" });

      const list = await users();
      expect(list.find((u) => u.id === a.id)).toEqual({
        id: a.id,
        name: "User A",
        email: `ua${n}@example.com`,
        isSuperAdmin: false,
        disabled: false,
        createdAt: expect.stringMatching(/^\d{4}-\d\d-\d\dT/),
        workspaces: [
          { id: ws2, name: `A ws ${n}`, roleKey: "reader", roleName: "Lecteur" },
          { id: ws1, name: `B ws ${n}`, roleKey: "editor", roleName: "Éditeur" },
        ],
      });
      expect(list.find((u) => u.id === lonely.id)?.workspaces).toEqual([]);
      expect(list.find((u) => u.email === "root@example.com")?.isSuperAdmin).toBe(true);
    });
  });

  describe("PATCH /api/admin/users/:userId", () => {
    it("names and removes a super-admin, answering with the user", async () => {
      n++;
      const target = await createUser(ctx, { email: `t${n}@example.com`, name: "Target" });
      const named = await patch(root, target.id, { isSuperAdmin: true });
      expect(named.statusCode).toBe(200);
      expect(named.json()).toMatchObject({ id: target.id, isSuperAdmin: true, disabled: false });
      const removed = await patch(root, target.id, { isSuperAdmin: false });
      expect(removed.statusCode).toBe(200);
      expect(removed.json()).toMatchObject({ id: target.id, isSuperAdmin: false });
      expect((await row(target.id))?.isSuperAdmin).toBe(false);
    });

    it("refuses an unknown user (404) and an empty body (400)", async () => {
      n++;
      const target = await createUser(ctx, { email: `t${n}@example.com` });
      const unknown = await patch(root, "nope", { disabled: true });
      expect(unknown.statusCode).toBe(404);
      expect(unknown.json().error).toEqual({ code: "NOT_FOUND", message: "User not found" });
      const empty = await patch(root, target.id, {});
      expect(empty.statusCode).toBe(400);
      expect(empty.json().error.code).toBe("VALIDATION");
      expect(empty.json().error.message).toContain("Provide disabled or isSuperAdmin");
    });

    it("refuses to disable or demote oneself", async () => {
      const sa = await superAdmin();
      const disable = await patch(sa.cookie, sa.user.id, { disabled: true });
      expect(disable.statusCode).toBe(400);
      expect(disable.json().error.message).toBe("You cannot disable your own account");
      const demote = await patch(sa.cookie, sa.user.id, { isSuperAdmin: false });
      expect(demote.statusCode).toBe(400);
      expect(demote.json().error.message).toBe("You cannot remove your own super-admin role");
      expect(await row(sa.user.id)).toMatchObject({ isSuperAdmin: true, disabled: false });
    });

    it("lets a super-admin patch himself without losing anything", async () => {
      const sa = await superAdmin();
      expect((await patch(sa.cookie, sa.user.id, { isSuperAdmin: true })).statusCode).toBe(200);
      expect((await patch(sa.cookie, sa.user.id, { disabled: false })).statusCode).toBe(200);
      expect(await row(sa.user.id)).toMatchObject({ isSuperAdmin: true, disabled: false });
    });

    it("refuses to name a disabled account super-admin (409)", async () => {
      n++;
      const target = await createUser(ctx, { email: `t${n}@example.com` });
      await patch(root, target.id, { disabled: true });
      const res = await patch(root, target.id, { isSuperAdmin: true });
      expect(res.statusCode).toBe(409);
      expect(res.json().error.message).toBe("A disabled account cannot become super-admin");
      expect((await row(target.id))?.isSuperAdmin).toBe(false);
    });

    it("applies combined patches against the state after the change", async () => {
      n++;
      const target = await createUser(ctx, { email: `t${n}@example.com` });
      const both = await patch(root, target.id, { disabled: true, isSuperAdmin: true });
      expect(both.statusCode).toBe(409);
      expect(await row(target.id)).toMatchObject({ isSuperAdmin: false, disabled: false });
      await patch(root, target.id, { disabled: true });
      const back = await patch(root, target.id, { disabled: false, isSuperAdmin: true });
      expect(back.statusCode).toBe(200);
      expect(back.json()).toMatchObject({ isSuperAdmin: true, disabled: false });
    });

    it("keeps sessions unless disabling, and disabling twice keeps the first date", async () => {
      n++;
      const email = `t${n}@example.com`;
      const target = await createUser(ctx, { email });
      await signIn(ctx.app, email);
      const sessions = () =>
        ctx.db.select().from(schema.session).where(eq(schema.session.userId, target.id));
      expect(await sessions()).toHaveLength(1);
      await patch(root, target.id, { isSuperAdmin: true });
      await patch(root, target.id, { disabled: false });
      expect(await sessions()).toHaveLength(1);

      const disabledAt = async () =>
        (await ctx.db.select().from(schema.user).where(eq(schema.user.id, target.id)))[0]
          ?.disabledAt;
      expect((await patch(root, target.id, { disabled: true })).statusCode).toBe(200);
      expect(await sessions()).toHaveLength(0);
      expect(await disabledAt()).toBeInstanceOf(Date);
      const first = new Date("2020-01-01T00:00:00Z");
      await ctx.db
        .update(schema.user)
        .set({ disabledAt: first })
        .where(eq(schema.user.id, target.id));
      expect((await patch(root, target.id, { disabled: true })).statusCode).toBe(200);
      expect(await disabledAt()).toEqual(first);
    });

    it("disabling a super-admin keeps the title; a disabled super-admin cannot act", async () => {
      const a = await superAdmin();
      const b = await superAdmin();
      const res = await patch(root, a.user.id, { disabled: true });
      expect(res.json()).toMatchObject({ isSuperAdmin: true, disabled: true });
      expect((await call(a.cookie, "GET", "/api/admin/users")).statusCode).toBe(401);
      expect((await row(a.user.id))?.isSuperAdmin).toBe(true);
      expect((await row(b.user.id))?.isSuperAdmin).toBe(true);
    });

    it("reenabling restores sign-in and keeps memberships and roles", async () => {
      n++;
      const ownerEmail = `ro${n}@example.com`;
      await createUser(ctx, { email: ownerEmail });
      const ws = (
        await call(root, "POST", "/api/workspaces", { name: `Re ${n}`, ownerEmail })
      ).json().id as string;
      const email = `re${n}@example.com`;
      const user = await createUser(ctx, { email });
      await addMember(ctx, { workspaceId: ws, userId: user.id, roleKey: "editor" });
      await patch(root, user.id, { disabled: true });
      const back = await patch(root, user.id, { disabled: false });
      expect(back.json()).toMatchObject({
        disabled: false,
        workspaces: [{ id: ws, roleKey: "editor", roleName: "Éditeur" }],
      });
      const cookie = await signIn(ctx.app, email);
      expect((await call(cookie, "GET", "/api/me")).statusCode).toBe(200);
    });
  });

  describe("last super-admin guard", () => {
    it("crossed removals: exactly one succeeds, the other is refused, one active super-admin remains", async () => {
      const a = await superAdmin();
      const b = await superAdmin();
      const gate = await holdTx(ctx.db, (tx) =>
        tx
          .select({ id: schema.user.id })
          .from(schema.user)
          .where(eq(schema.user.isSuperAdmin, true))
          .for("update"),
      );
      const first = patch(a.cookie, b.user.id, { isSuperAdmin: false });
      const second = patch(b.cookie, a.user.id, { isSuperAdmin: false });
      await waitsForLock(ctx.db, Promise.race([first, second]));
      await gate.finish();
      const codes = [(await first).statusCode, (await second).statusCode].sort();
      expect(codes).toEqual([200, 403]);
      const refused = [await first, await second].find((r) => r.statusCode === 403);
      expect(refused?.json().error).toEqual({ code: "FORBIDDEN", message: "Super-admin only" });
      const rows = await ctx.db
        .select({ id: schema.user.id, sa: schema.user.isSuperAdmin })
        .from(schema.user);
      const kept = rows.filter((r) => [a.user.id, b.user.id].includes(r.id) && r.sa);
      expect(kept).toHaveLength(1);
    });

    it("removal against disabling: exactly one succeeds, the other is refused", async () => {
      const a = await superAdmin();
      const b = await superAdmin();
      const gate = await holdTx(ctx.db, (tx) =>
        tx
          .select({ id: schema.user.id })
          .from(schema.user)
          .where(eq(schema.user.isSuperAdmin, true))
          .for("update"),
      );
      const remove = patch(a.cookie, b.user.id, { isSuperAdmin: false });
      const disable = patch(b.cookie, a.user.id, { disabled: true });
      await waitsForLock(ctx.db, Promise.race([remove, disable]));
      await gate.finish();
      const codes = [(await remove).statusCode, (await disable).statusCode].sort();
      expect(codes).toEqual([200, 403]);
      const [ra, rb] = await Promise.all([row(a.user.id), row(b.user.id)]);
      const active = [ra, rb].filter((u) => u?.isSuperAdmin && !u.disabled);
      expect(active).toHaveLength(1);
    });
  });
});
