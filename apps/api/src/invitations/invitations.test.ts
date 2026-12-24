import { createHash } from "node:crypto";
import { createId } from "@paralleldrive/cuid2";
import { schema } from "@sp/db";
import { and, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestContext } from "../testing/context";
import { addMember, createUser, signIn } from "../testing/factories";
import { holdTx, waitsForLock } from "../testing/tx-hold";

type Ctx = Awaited<ReturnType<typeof createTestContext>>;

describe("invitations", () => {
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
    const ownerEmail = `owner${n}@example.com`;
    const editorEmail = `editor${n}@example.com`;
    const adminEmail = `admin${n}@example.com`;
    const owner = await createUser(ctx, { email: ownerEmail });
    const editor = await createUser(ctx, { email: editorEmail });
    const admin = await createUser(ctx, { email: adminEmail });
    const res = await call(root, "POST", "/api/workspaces", { name: `WS ${n}`, ownerEmail });
    const id = res.json().id as string;
    await addMember(ctx, { workspaceId: id, userId: editor.id, roleKey: "editor" });
    await addMember(ctx, { workspaceId: id, userId: admin.id, roleKey: "admin" });
    return {
      id,
      owner,
      cookies: {
        owner: await signIn(ctx.app, ownerEmail),
        editor: await signIn(ctx.app, editorEmail),
        admin: await signIn(ctx.app, adminEmail),
      },
    };
  }

  async function invite(cookie: string, wsId: string, email: string, extra: object = {}) {
    const res = await call(cookie, "POST", `/api/workspaces/${wsId}/invitations`, {
      email,
      roleKey: "editor",
      projectIds: null,
      ...extra,
    });
    expect(res.statusCode).toBe(201);
    return { id: res.json().id as string, token: tokenFromMail(email.toLowerCase()) };
  }

  const accept = (token: string, payload?: object, cookie?: string) =>
    call(cookie, "POST", `/api/invitations/${token}/accept`, payload);

  const usersWith = (email: string) =>
    ctx.db.select().from(schema.user).where(eq(schema.user.email, email));

  it("a super-admin creates a workspace for an unknown email: invitation, then owner account", async () => {
    const email = "newowner@example.com";
    const res = await call(root, "POST", "/api/workspaces", { name: "Fresh", ownerEmail: email });
    expect(res.statusCode).toBe(201);
    expect(ctx.mailer.sent.at(-1)?.to).toBe(email);

    const token = tokenFromMail(email);
    const info = await call(undefined, "GET", `/api/invitations/${token}`);
    expect(info.json()).toEqual({ workspaceName: "Fresh", email, accountExists: false });

    const acc = await accept(token, { name: "New Owner", password: "chosen-password" });
    expect(acc.statusCode).toBe(200);
    const cookie = acc.headers["set-cookie"];
    expect(cookie).toBeTruthy();

    const list = await call(await signInWith(email, "chosen-password"), "GET", "/api/workspaces");
    expect(list.json()).toEqual([
      { id: res.json().id, name: "Fresh", roleKey: "owner", roleName: "Propriétaire" },
    ]);
    const [u] = await usersWith(email);
    expect(u?.emailVerified).toBe(true);
    expect(u?.name).toBe("New Owner");
  });

  async function signInWith(email: string, password: string) {
    const r = await ctx.app.inject({
      method: "POST",
      url: "/api/auth/sign-in/email",
      payload: { email, password },
    });
    expect(r.statusCode).toBe(200);
    return (r.headers["set-cookie"] as unknown as string[]).map((c) => c.split(";")[0]).join("; ");
  }

  it("the cookie returned by accept opens a session", async () => {
    const s = await setup();
    const { token } = await invite(s.cookies.owner, s.id, "cookie@example.com");
    const acc = await accept(token, { name: "Cookie", password: "password-123" });
    const setCookie = acc.headers["set-cookie"] as unknown as string[] | string;
    const cookie = [setCookie]
      .flat()
      .map((c) => c.split(";")[0])
      .join("; ");
    const me = await call(cookie, "GET", "/api/me");
    expect(me.json().email).toBe("cookie@example.com");
  });

  it("only member.invite holders can invite or list invitations", async () => {
    const s = await setup();
    const body = { email: "x@example.com", roleKey: "editor", projectIds: null };
    expect(
      (await call(s.cookies.editor, "POST", `/api/workspaces/${s.id}/invitations`, body))
        .statusCode,
    ).toBe(403);
    expect(
      (await call(s.cookies.editor, "GET", `/api/workspaces/${s.id}/invitations`)).statusCode,
    ).toBe(403);
    expect(ctx.mailer.sent.some((m) => m.to === "x@example.com")).toBe(false);
  });

  it("validates role, projects and existing membership", async () => {
    const s = await setup();
    const url = `/api/workspaces/${s.id}/invitations`;
    const base = { email: "v@example.com", roleKey: "editor", projectIds: null };
    expect(
      (await call(s.cookies.admin, "POST", url, { ...base, roleKey: "owner" })).statusCode,
    ).toBe(400);
    expect(
      (await call(s.cookies.admin, "POST", url, { ...base, roleKey: "ghost" })).statusCode,
    ).toBe(400);
    const foreignWs = (await setup()).id;
    const foreign = createId();
    await ctx.db
      .insert(schema.project)
      .values({ id: foreign, workspaceId: foreignWs, key: "F", name: "F" });
    expect(
      (await call(s.cookies.admin, "POST", url, { ...base, projectIds: [foreign] })).statusCode,
    ).toBe(400);
    const member = await call(s.cookies.admin, "POST", url, {
      ...base,
      email: `EDITOR${n - 1}@example.com`,
    });
    expect(member.statusCode).toBe(409);
    expect(
      (await call(s.cookies.admin, "POST", url, { ...base, email: "not-an-email" })).statusCode,
    ).toBe(400);
  });

  it("stores only the SHA-256 of the token, expiring in 7 days", async () => {
    const s = await setup();
    const { id, token } = await invite(s.cookies.admin, s.id, "Hash@Example.com");
    const [row] = await ctx.db.select().from(schema.invitation).where(eq(schema.invitation.id, id));
    expect(row?.email).toBe("hash@example.com");
    expect(row?.tokenHash).toBe(createHash("sha256").update(token).digest("hex"));
    expect(row?.tokenHash).not.toContain(token);
    const days = ((row?.expiresAt.getTime() ?? 0) - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(6.99);
    expect(days).toBeLessThan(7.01);
    expect(Buffer.from(token, "base64url")).toHaveLength(32);
  });

  it("applies the invitation's role and project access to the new member", async () => {
    const s = await setup();
    const p = createId();
    await ctx.db.insert(schema.project).values({ id: p, workspaceId: s.id, key: "K", name: "K" });
    const { token } = await invite(s.cookies.admin, s.id, "scoped@example.com", {
      roleKey: "reader",
      projectIds: [p],
    });
    expect((await accept(token, { name: "Sc", password: "password-123" })).statusCode).toBe(200);
    const members = (await call(root, "GET", `/api/workspaces/${s.id}/members`)).json() as {
      email: string;
      roleKey: string;
      projectAccess: unknown;
    }[];
    expect(members.find((m) => m.email === "scoped@example.com")).toMatchObject({
      roleKey: "reader",
      projectAccess: { projectIds: [p] },
    });
  });

  it("answers 410 to a replayed or expired invitation and 404 to an unknown one", async () => {
    const s = await setup();
    const a = await invite(s.cookies.admin, s.id, "replay@example.com");
    expect((await accept(a.token, { name: "R", password: "password-123" })).statusCode).toBe(200);
    expect((await accept(a.token, { name: "R", password: "password-123" })).statusCode).toBe(410);
    expect((await call(undefined, "GET", `/api/invitations/${a.token}`)).statusCode).toBe(410);

    const b = await invite(s.cookies.admin, s.id, "expired@example.com");
    await ctx.db
      .update(schema.invitation)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(schema.invitation.id, b.id));
    expect((await accept(b.token, { name: "E", password: "password-123" })).statusCode).toBe(410);
    expect((await call(undefined, "GET", `/api/invitations/${b.token}`)).statusCode).toBe(410);
    expect(await usersWith("expired@example.com")).toHaveLength(0);

    expect((await call(undefined, "GET", "/api/invitations/unknown-token")).statusCode).toBe(404);
    expect(
      (await accept("unknown-token", { name: "U", password: "password-123" })).statusCode,
    ).toBe(404);
  });

  it("lets only one of two simultaneous accepts through", async () => {
    const s = await setup();
    const { token } = await invite(s.cookies.admin, s.id, "race@example.com");
    const [r1, r2] = await Promise.all([
      accept(token, { name: "One", password: "password-one" }),
      accept(token, { name: "Two", password: "password-two" }),
    ]);
    expect([r1.statusCode, r2.statusCode].sort()).toEqual([200, 410]);
    expect(await usersWith("race@example.com")).toHaveLength(1);
  });

  it("a 7-character password gives 400 and leaves the link usable", async () => {
    const s = await setup();
    const { token } = await invite(s.cookies.admin, s.id, "short@example.com");
    const bad = await accept(token, { name: "S", password: "1234567" });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error.code).toBe("VALIDATION");
    expect(await usersWith("short@example.com")).toHaveLength(0);
    expect((await call(undefined, "GET", `/api/invitations/${token}`)).statusCode).toBe(200);
    const missing = await accept(token);
    expect(missing.statusCode).toBe(400);
    expect((await accept(token, { name: "S", password: "12345678" })).statusCode).toBe(200);
  });

  it("matches the session email case-insensitively for existing accounts", async () => {
    const s = await setup();
    const client = await createUser(ctx, { email: "client@exemple.fr" });
    await createUser(ctx, { email: "autre@exemple.fr" });
    const { token } = await invite(s.cookies.admin, s.id, "Client@Exemple.fr");
    const info = await call(undefined, "GET", `/api/invitations/${token}`);
    expect(info.json()).toMatchObject({ email: "client@exemple.fr", accountExists: true });

    const other = await signIn(ctx.app, "autre@exemple.fr");
    expect((await accept(token, undefined, other)).statusCode).toBe(403);
    expect((await accept(token)).statusCode).toBe(403);
    expect((await call(undefined, "GET", `/api/invitations/${token}`)).statusCode).toBe(200);

    const mine = await signIn(ctx.app, "client@exemple.fr");
    expect((await accept(token, undefined, mine)).statusCode).toBe(200);
    const list = await call(mine, "GET", "/api/workspaces");
    expect(list.json()).toEqual([
      { id: s.id, name: expect.any(String), roleKey: "editor", roleName: "Éditeur" },
    ]);
    expect(client.id).toBeTruthy();
  });

  it("does not create an account for an invited email that already has one, whatever the body", async () => {
    const s = await setup();
    await createUser(ctx, { email: "existing@example.com" });
    const { token } = await invite(s.cookies.admin, s.id, "existing@example.com");
    const res = await accept(token, { name: "Hijack", password: "attacker-pass" });
    expect(res.statusCode).toBe(403);
    expect(await usersWith("existing@example.com")).toHaveLength(1);
  });

  it("revokes, and a resend replaces the token and the expiry", async () => {
    const s = await setup();
    const a = await invite(s.cookies.admin, s.id, "rev@example.com");
    expect(
      (await call(s.cookies.editor, "DELETE", `/api/workspaces/${s.id}/invitations/${a.id}`))
        .statusCode,
    ).toBe(403);
    const pending = await call(s.cookies.admin, "GET", `/api/workspaces/${s.id}/invitations`);
    expect(pending.json()).toEqual([
      expect.objectContaining({
        id: a.id,
        email: "rev@example.com",
        roleKey: "editor",
        projectIds: null,
      }),
    ]);
    expect(JSON.stringify(pending.json())).not.toContain(a.token);
    expect(
      (await call(s.cookies.admin, "DELETE", `/api/workspaces/${s.id}/invitations/${a.id}`))
        .statusCode,
    ).toBe(204);
    expect((await call(undefined, "GET", `/api/invitations/${a.token}`)).statusCode).toBe(410);
    expect(
      (await call(s.cookies.admin, "GET", `/api/workspaces/${s.id}/invitations`)).json(),
    ).toEqual([]);

    const b = await invite(s.cookies.admin, s.id, "resend@example.com");
    await ctx.db
      .update(schema.invitation)
      .set({ expiresAt: new Date(Date.now() + 1000) })
      .where(eq(schema.invitation.id, b.id));
    const sentBefore = ctx.mailer.sent.length;
    const re = await call(
      s.cookies.admin,
      "POST",
      `/api/workspaces/${s.id}/invitations/${b.id}/resend`,
    );
    expect(re.statusCode).toBe(204);
    expect(ctx.mailer.sent.length).toBe(sentBefore + 1);
    const fresh = tokenFromMail("resend@example.com");
    expect(fresh).not.toBe(b.token);
    expect((await call(undefined, "GET", `/api/invitations/${b.token}`)).statusCode).toBe(404);
    const [row] = await ctx.db
      .select()
      .from(schema.invitation)
      .where(eq(schema.invitation.id, b.id));
    expect((row?.expiresAt.getTime() ?? 0) - Date.now()).toBeGreaterThan(6.9 * 86_400_000);
    expect((await accept(fresh, { name: "Re", password: "password-123" })).statusCode).toBe(200);
  });

  it("cannot manage another workspace's invitation", async () => {
    const a = await setup();
    const b = await setup();
    const inv = await invite(a.cookies.admin, a.id, "scope@example.com");
    const res = await call(
      b.cookies.admin,
      "DELETE",
      `/api/workspaces/${b.id}/invitations/${inv.id}`,
    );
    expect(res.statusCode).toBe(404);
    const re = await call(
      b.cookies.admin,
      "POST",
      `/api/workspaces/${b.id}/invitations/${inv.id}/resend`,
    );
    expect(re.statusCode).toBe(404);
  });

  describe("reservation and membership are one outcome", () => {
    const lockOf = (wsId: string) => (tx: Parameters<Parameters<typeof holdTx>[1]>[0]) =>
      tx.execute(sql`select id from workspace where id = ${wsId} for no key update`);
    const row = async (id: string) =>
      (await ctx.db.select().from(schema.invitation).where(eq(schema.invitation.id, id)))[0];
    const members = async (wsId: string, email: string) =>
      ctx.db
        .select({ id: schema.workspaceMember.id })
        .from(schema.workspaceMember)
        .innerJoin(schema.user, eq(schema.user.id, schema.workspaceMember.userId))
        .where(and(eq(schema.workspaceMember.workspaceId, wsId), eq(schema.user.email, email)));

    it("sets accepted_at only together with the membership", async () => {
      const s = await setup();
      const inv = await invite(s.cookies.admin, s.id, "claim@example.com");
      const hold = await holdTx(ctx.db, lockOf(s.id));
      const pending = accept(inv.token, { name: "C", password: "password-123" });
      await waitsForLock(ctx.db, pending);
      const mid = await row(inv.id);
      expect(mid?.claimedAt).not.toBeNull();
      expect(mid?.acceptedAt).toBeNull();
      expect(await members(s.id, "claim@example.com")).toHaveLength(0);
      await hold.finish();
      expect((await pending).statusCode).toBe(200);
      expect((await row(inv.id))?.acceptedAt).not.toBeNull();
      expect(await members(s.id, "claim@example.com")).toHaveLength(1);
    });

    it("answers 410 and leaves no orphan account when the invitation is cancelled mid-acceptance", async () => {
      const s = await setup();
      const inv = await invite(s.cookies.admin, s.id, "cancel@example.com");
      const hold = await holdTx(ctx.db, lockOf(s.id));
      const pending = accept(inv.token, { name: "C", password: "password-123" });
      await waitsForLock(ctx.db, pending);
      await hold.finish((tx) =>
        tx
          .update(schema.invitation)
          .set({ revokedAt: new Date() })
          .where(eq(schema.invitation.id, inv.id)),
      );
      const res = await pending;
      expect(res.statusCode).toBe(410);
      expect(res.json().error).toEqual({ code: "GONE", message: "Invitation is no longer valid" });
      expect(await usersWith("cancel@example.com")).toHaveLength(0);
      expect(await members(s.id, "cancel@example.com")).toHaveLength(0);
    });

    it("keeps the link usable after a failure following the reservation", async () => {
      const s = await setup();
      await createUser(ctx, { email: "known@example.com" });
      const inv = await invite(s.cookies.admin, s.id, "known@example.com");
      expect((await accept(inv.token)).statusCode).toBe(403);
      const after = await row(inv.id);
      expect([after?.claimedAt, after?.acceptedAt]).toEqual([null, null]);
      const mine = await signIn(ctx.app, "known@example.com");
      expect((await accept(inv.token, undefined, mine)).statusCode).toBe(200);
    });

    it("treats a reservation older than 5 minutes as free, a recent one as taken", async () => {
      const s = await setup();
      const stale = await invite(s.cookies.admin, s.id, "stale@example.com");
      const recent = await invite(s.cookies.admin, s.id, "recent@example.com");
      const setClaim = (id: string, ageMs: number) =>
        ctx.db
          .update(schema.invitation)
          .set({ claimedAt: new Date(Date.now() - ageMs) })
          .where(eq(schema.invitation.id, id));
      await setClaim(stale.id, 6 * 60 * 1000);
      await setClaim(recent.id, 60 * 1000);
      expect((await accept(stale.token, { name: "S", password: "password-123" })).statusCode).toBe(
        200,
      );
      expect((await accept(recent.token, { name: "R", password: "password-123" })).statusCode).toBe(
        410,
      );
      expect(await members(s.id, "stale@example.com")).toHaveLength(1);
    });

    it("never releases a claim taken by another request after a late failure", async () => {
      const s = await setup();
      const inv = await invite(s.cookies.admin, s.id, "late@example.com");
      const hold = await holdTx(ctx.db, lockOf(s.id));
      const first = accept(inv.token, { name: "L", password: "password-123" });
      await waitsForLock(ctx.db, first);
      const other = new Date(Date.now() + 1000);
      await hold.finish(async (tx) => {
        // Le premier échoue (déjà membre) pendant qu'une autre requête détient la réservation.
        const [u] = await tx
          .select()
          .from(schema.user)
          .where(eq(schema.user.email, "late@example.com"));
        await tx.insert(schema.workspaceMember).values({
          id: createId(),
          workspaceId: s.id,
          userId: u?.id as string,
          roleId: (
            await tx
              .select()
              .from(schema.role)
              .where(and(eq(schema.role.workspaceId, s.id), eq(schema.role.key, "reader")))
          )[0]?.id as string,
        });
        await tx
          .update(schema.invitation)
          .set({ claimedAt: other })
          .where(eq(schema.invitation.id, inv.id));
      });
      expect((await first).statusCode).toBe(409);
      expect((await row(inv.id))?.claimedAt?.getTime()).toBe(other.getTime());
    });

    it("lets a resend release a reservation", async () => {
      const s = await setup();
      const inv = await invite(s.cookies.admin, s.id, "stuck@example.com");
      await ctx.db
        .update(schema.invitation)
        .set({ claimedAt: new Date() })
        .where(eq(schema.invitation.id, inv.id));
      expect((await accept(inv.token, { name: "S", password: "password-123" })).statusCode).toBe(
        410,
      );
      const re = await call(
        s.cookies.admin,
        "POST",
        `/api/workspaces/${s.id}/invitations/${inv.id}/resend`,
      );
      expect(re.statusCode).toBe(204);
      expect((await row(inv.id))?.claimedAt).toBeNull();
      const fresh = tokenFromMail("stuck@example.com");
      expect((await accept(fresh, { name: "S", password: "password-123" })).statusCode).toBe(200);
    });
  });
});
