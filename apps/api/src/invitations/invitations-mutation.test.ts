import { createId } from "@paralleldrive/cuid2";
import { schema } from "@sp/db";
import { and, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createTestContext } from "../testing/context";
import { addMember, createUser, signIn } from "../testing/factories";
import { holdTx, waitsForLock } from "../testing/tx-hold";

type Ctx = Awaited<ReturnType<typeof createTestContext>>;

describe("invitations: exact messages, mail content and edge cases", () => {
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

  const errorOf = (res: { statusCode: number; json: () => unknown }) =>
    (res.json() as { error: { code: string; message: string } }).error;

  async function setup(workspaceName?: string) {
    n++;
    const ownerEmail = `mowner${n}@example.com`;
    const adminEmail = `madmin${n}@example.com`;
    await createUser(ctx, { email: ownerEmail });
    const admin = await createUser(ctx, { email: adminEmail });
    const res = await call(root, "POST", "/api/workspaces", {
      name: workspaceName ?? `MWS ${n}`,
      ownerEmail,
    });
    const id = res.json().id as string;
    await addMember(ctx, { workspaceId: id, userId: admin.id, roleKey: "admin" });
    return { id, admin: await signIn(ctx.app, adminEmail), adminId: admin.id };
  }

  const lastMail = (to: string) => {
    const mail = [...ctx.mailer.sent].reverse().find((m) => m.to === to);
    if (!mail) throw new Error(`no mail for ${to}`);
    const token = mail.text.match(/\/invitations\/([A-Za-z0-9_-]+)/)?.[1] as string;
    return { mail, token };
  };

  async function invite(cookie: string, wsId: string, email: string, extra: object = {}) {
    const res = await call(cookie, "POST", `/api/workspaces/${wsId}/invitations`, {
      email,
      roleKey: "editor",
      projectIds: null,
      ...extra,
    });
    expect(res.statusCode).toBe(201);
    return { id: res.json().id as string, token: lastMail(email.toLowerCase()).token };
  }

  const accept = (token: string, payload?: object, cookie?: string) =>
    call(cookie, "POST", `/api/invitations/${token}/accept`, payload);

  const expectedMail = (name: string, escaped: string, token: string) => {
    const link = `http://localhost:5173/invitations/${token}`;
    return {
      subject: `Invitation à rejoindre ${name}`,
      text: `Vous êtes invité(e) à rejoindre l'espace « ${name} ».\n\nAccepter l'invitation : ${link}\n\nCe lien est valable 7 jours.`,
      html: `<p>Vous êtes invité(e) à rejoindre l'espace « ${escaped} ».</p><p><a href="${link}">Accepter l'invitation</a></p><p>Ce lien est valable 7 jours.</p>`,
    };
  };

  const NAME = `Tom & "Jerry" <b>'s`;
  const ESCAPED = "Tom &#38; &#34;Jerry&#34; &#60;b&#62;&#39;s";

  it("sends the exact invitation mail, escaping the workspace name in the html only", async () => {
    const s = await setup(NAME);
    const { token } = await invite(s.admin, s.id, "mail@example.com");
    const { mail } = lastMail("mail@example.com");
    expect({ subject: mail.subject, text: mail.text, html: mail.html }).toStrictEqual(
      expectedMail(NAME, ESCAPED, token),
    );
  });

  it("resend sends the same mail layout with the workspace name and the new token", async () => {
    const s = await setup(NAME);
    const a = await invite(s.admin, s.id, "resendmail@example.com");
    const res = await call(s.admin, "POST", `/api/workspaces/${s.id}/invitations/${a.id}/resend`);
    expect(res.statusCode).toBe(204);
    const { mail, token } = lastMail("resendmail@example.com");
    expect(token).not.toBe(a.token);
    expect({ subject: mail.subject, text: mail.text, html: mail.html }).toStrictEqual(
      expectedMail(NAME, ESCAPED, token),
    );
  });

  it("stores an empty project list as 'selected' access with no project", async () => {
    const s = await setup();
    const { id, token } = await invite(s.admin, s.id, "empty@example.com", { projectIds: [] });
    const [row] = await ctx.db.select().from(schema.invitation).where(eq(schema.invitation.id, id));
    expect(row?.projectIds).toStrictEqual([]);
    expect((await accept(token, { name: "E", password: "password-123" })).statusCode).toBe(200);
    const [u] = await ctx.db
      .select()
      .from(schema.user)
      .where(eq(schema.user.email, "empty@example.com"));
    const [m] = await ctx.db
      .select()
      .from(schema.workspaceMember)
      .where(eq(schema.workspaceMember.userId, u?.id as string));
    expect(m?.projectAccess).toBe("selected");
    const links = await ctx.db
      .select()
      .from(schema.workspaceMemberProject)
      .where(eq(schema.workspaceMemberProject.memberId, m?.id as string));
    expect(links).toStrictEqual([]);
  });

  it("a null project list gives 'all' access, a list gives 'selected' access", async () => {
    const s = await setup();
    const p = createId();
    await ctx.db.insert(schema.project).values({ id: p, workspaceId: s.id, key: "ACC", name: "A" });
    const all = await invite(s.admin, s.id, "allacc@example.com");
    const sel = await invite(s.admin, s.id, "selacc@example.com", { projectIds: [p, p] });
    expect((await accept(all.token, { name: "A", password: "password-123" })).statusCode).toBe(200);
    expect((await accept(sel.token, { name: "S", password: "password-123" })).statusCode).toBe(200);
    const accessOf = async (email: string) => {
      const [u] = await ctx.db.select().from(schema.user).where(eq(schema.user.email, email));
      const [m] = await ctx.db
        .select()
        .from(schema.workspaceMember)
        .where(eq(schema.workspaceMember.userId, u?.id as string));
      return m?.projectAccess;
    };
    expect(await accessOf("allacc@example.com")).toBe("all");
    expect(await accessOf("selacc@example.com")).toBe("selected");
  });

  it("returns the exact error code and message of each invalid invitation", async () => {
    const s = await setup();
    const url = `/api/workspaces/${s.id}/invitations`;
    const base = { email: "msg@example.com", roleKey: "editor", projectIds: null };
    const foreignWs = (await setup()).id;
    const foreign = createId();
    await ctx.db
      .insert(schema.project)
      .values({ id: foreign, workspaceId: foreignWs, key: "FM", name: "F" });

    const owner = await call(s.admin, "POST", url, { ...base, roleKey: "owner" });
    expect(owner.statusCode).toBe(400);
    expect(errorOf(owner)).toStrictEqual({
      code: "VALIDATION",
      message: "The owner role cannot be granted by invitation",
    });
    const role = await call(s.admin, "POST", url, { ...base, roleKey: "ghost" });
    expect(errorOf(role)).toStrictEqual({ code: "VALIDATION", message: "Unknown role" });
    const project = await call(s.admin, "POST", url, { ...base, projectIds: [foreign] });
    expect(errorOf(project)).toStrictEqual({ code: "VALIDATION", message: "Unknown project" });
    const member = await call(s.admin, "POST", url, {
      ...base,
      email: `MADMIN${n - 1}@example.com`,
    });
    expect(member.statusCode).toBe(409);
    expect(errorOf(member)).toStrictEqual({ code: "CONFLICT", message: "Already a member" });
    expect(ctx.mailer.sent.some((m) => m.to === "msg@example.com")).toBe(false);
  });

  it("revoking or resending a consumed or revoked invitation answers 410 with its message", async () => {
    const s = await setup();
    const used = await invite(s.admin, s.id, "usedinv@example.com");
    expect((await accept(used.token, { name: "U", password: "password-123" })).statusCode).toBe(
      200,
    );
    const revoked = await invite(s.admin, s.id, "revokedinv@example.com");
    expect(
      (await call(s.admin, "DELETE", `/api/workspaces/${s.id}/invitations/${revoked.id}`))
        .statusCode,
    ).toBe(204);

    const gone = { code: "GONE", message: "Invitation is no longer pending" };
    for (const [id, method, suffix] of [
      [used.id, "DELETE", ""],
      [used.id, "POST", "/resend"],
      [revoked.id, "DELETE", ""],
      [revoked.id, "POST", "/resend"],
    ] as const) {
      const res = await call(s.admin, method, `/api/workspaces/${s.id}/invitations/${id}${suffix}`);
      expect(res.statusCode).toBe(410);
      expect(errorOf(res)).toStrictEqual(gone);
    }
    const [row] = await ctx.db
      .select()
      .from(schema.invitation)
      .where(eq(schema.invitation.id, used.id));
    expect(row?.revokedAt).toBeNull();

    const missing = await call(s.admin, "DELETE", `/api/workspaces/${s.id}/invitations/nope`);
    expect(missing.statusCode).toBe(404);
    expect(errorOf(missing)).toStrictEqual({ code: "NOT_FOUND", message: "Invitation not found" });
    const missingResend = await call(
      s.admin,
      "POST",
      `/api/workspaces/${s.id}/invitations/nope/resend`,
    );
    expect(errorOf(missingResend)).toStrictEqual({
      code: "NOT_FOUND",
      message: "Invitation not found",
    });
  });

  it("describe and accept answer 404/410 with their exact messages", async () => {
    const s = await setup();
    const a = await invite(s.admin, s.id, "msgreplay@example.com");
    expect((await accept(a.token, { name: "R", password: "password-123" })).statusCode).toBe(200);
    const noLonger = { code: "GONE", message: "Invitation is no longer valid" };
    expect(errorOf(await call(undefined, "GET", `/api/invitations/${a.token}`))).toStrictEqual(
      noLonger,
    );
    expect(errorOf(await accept(a.token, { name: "R", password: "password-123" }))).toStrictEqual(
      noLonger,
    );

    const b = await invite(s.admin, s.id, "msgrevoked@example.com");
    await call(s.admin, "DELETE", `/api/workspaces/${s.id}/invitations/${b.id}`);
    expect(errorOf(await call(undefined, "GET", `/api/invitations/${b.token}`))).toStrictEqual(
      noLonger,
    );
    expect(errorOf(await accept(b.token))).toStrictEqual(noLonger);

    const notFound = { code: "NOT_FOUND", message: "Invitation not found" };
    expect(errorOf(await call(undefined, "GET", "/api/invitations/zzz"))).toStrictEqual(notFound);
    expect(errorOf(await accept("zzz", { name: "U", password: "password-123" }))).toStrictEqual(
      notFound,
    );
  });

  it("an invitation expiring exactly now is no longer valid (boundary on each side)", async () => {
    const s = await setup();
    const { id, token } = await invite(s.admin, s.id, "boundary@example.com");
    const at = new Date(Math.floor(Date.now() / 1000) * 1000 + 60_000);
    await ctx.db
      .update(schema.invitation)
      .set({ expiresAt: at })
      .where(eq(schema.invitation.id, id));
    const spy = vi.spyOn(Date, "now");
    try {
      spy.mockReturnValue(at.getTime() - 1);
      expect((await call(undefined, "GET", `/api/invitations/${token}`)).statusCode).toBe(200);
      spy.mockReturnValue(at.getTime());
      expect((await call(undefined, "GET", `/api/invitations/${token}`)).statusCode).toBe(410);
      spy.mockReturnValue(at.getTime() + 1);
      expect((await call(undefined, "GET", `/api/invitations/${token}`)).statusCode).toBe(410);
    } finally {
      spy.mockRestore();
    }
  });

  it("accept with a new account validates name and password with exact messages", async () => {
    const s = await setup();
    const { token } = await invite(s.admin, s.id, "valid@example.com");
    const nameRequired = { code: "VALIDATION", message: "name is required" };
    const pwd = { code: "VALIDATION", message: "password must be at least 8 characters" };

    for (const body of [
      undefined,
      null,
      {},
      { password: "password-123" },
      { name: "   ", password: "password-123" },
    ]) {
      const res = await accept(token, body ?? undefined);
      expect(res.statusCode).toBe(400);
      expect(errorOf(res)).toStrictEqual(nameRequired);
    }
    for (const body of [
      { name: "V" },
      { name: "V", password: "1234567" },
      { name: "V", password: "" },
    ]) {
      const res = await accept(token, body);
      expect(res.statusCode).toBe(400);
      expect(errorOf(res)).toStrictEqual(pwd);
    }
    const [u] = await ctx.db
      .select()
      .from(schema.user)
      .where(eq(schema.user.email, "valid@example.com"));
    expect(u).toBeUndefined();

    // le nom est rogné
    expect((await accept(token, { name: "  Padded  ", password: "12345678" })).statusCode).toBe(
      200,
    );
    const [created] = await ctx.db
      .select()
      .from(schema.user)
      .where(eq(schema.user.email, "valid@example.com"));
    expect(created?.name).toBe("Padded");
  });

  it("an existing account gets no cookie, and a wrong session is refused with its message", async () => {
    const s = await setup();
    await createUser(ctx, { email: "known@example.com" });
    await createUser(ctx, { email: "other-known@example.com" });
    const { token } = await invite(s.admin, s.id, "known@example.com");

    const refused = await accept(
      token,
      undefined,
      await signIn(ctx.app, "other-known@example.com"),
    );
    expect(refused.statusCode).toBe(403);
    expect(errorOf(refused)).toStrictEqual({
      code: "FORBIDDEN",
      message: "Sign in with the invited email to accept this invitation",
    });

    const ok = await accept(token, undefined, await signIn(ctx.app, "known@example.com"));
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toStrictEqual({ ok: true });
    expect(ok.headers["set-cookie"]).toBeUndefined();
  });

  it("refuses an invited user who is already a member and keeps the link usable", async () => {
    const s = await setup();
    const u = await createUser(ctx, { email: "already@example.com" });
    const { id, token } = await invite(s.admin, s.id, "already@example.com");
    await addMember(ctx, { workspaceId: s.id, userId: u.id, roleKey: "reader" });

    const res = await accept(token, undefined, await signIn(ctx.app, "already@example.com"));
    expect(res.statusCode).toBe(409);
    expect(errorOf(res)).toStrictEqual({ code: "CONFLICT", message: "Already a member" });
    const [row] = await ctx.db.select().from(schema.invitation).where(eq(schema.invitation.id, id));
    expect(row?.acceptedAt).toBeNull();
    const members = await ctx.db
      .select()
      .from(schema.workspaceMember)
      .where(eq(schema.workspaceMember.userId, u.id));
    expect(members).toHaveLength(1);
  });

  describe("races under the workspace lock", () => {
    type HeldTx = Parameters<Parameters<typeof holdTx>[1]>[0];
    const lockOf = (wsId: string) => (tx: HeldTx) =>
      tx.execute(sql`select id from workspace where id = ${wsId} for no key update`);
    const demote = (wsId: string, userId: string) => async (tx: HeldTx) => {
      const [reader] = await tx
        .select()
        .from(schema.role)
        .where(and(eq(schema.role.workspaceId, wsId), eq(schema.role.key, "reader")));
      await tx
        .update(schema.workspaceMember)
        .set({ roleId: reader?.id as string })
        .where(eq(schema.workspaceMember.userId, userId));
    };
    const rowOf = async (id: string) =>
      (await ctx.db.select().from(schema.invitation).where(eq(schema.invitation.id, id)))[0];

    it("refuses a revocation and a resend whose actor was demoted while they waited", async () => {
      const s = await setup();
      const a = await invite(s.admin, s.id, "demoted-rev@example.com", { roleKey: "reader" });
      const b = await invite(s.admin, s.id, "demoted-resend@example.com", { roleKey: "reader" });
      const hold = await holdTx(ctx.db, lockOf(s.id));
      const revoke = call(s.admin, "DELETE", `/api/workspaces/${s.id}/invitations/${a.id}`);
      const resend = call(s.admin, "POST", `/api/workspaces/${s.id}/invitations/${b.id}/resend`);
      await waitsForLock(ctx.db, Promise.race([revoke, resend]));
      await hold.finish(demote(s.id, s.adminId));
      for (const res of [await revoke, await resend]) {
        expect(res.statusCode).toBe(403);
        expect(errorOf(res)).toStrictEqual({ code: "FORBIDDEN", message: "Missing permission" });
      }
      expect((await rowOf(a.id))?.revokedAt).toBeNull();
      expect(lastMail("demoted-resend@example.com").token).toBe(b.token);
    });

    it("answers 410 when the workspace disappears while an acceptance waits", async () => {
      const s = await setup();
      const inv = await invite(s.admin, s.id, "gone-ws@example.com");
      const hold = await holdTx(ctx.db, lockOf(s.id));
      const pending = accept(inv.token, { name: "G", password: "password-123" });
      await waitsForLock(ctx.db, pending);
      await hold.finish((tx) => tx.delete(schema.workspace).where(eq(schema.workspace.id, s.id)));
      const res = await pending;
      expect(res.statusCode).toBe(410);
      expect(errorOf(res)).toStrictEqual({
        code: "GONE",
        message: "Invitation is no longer valid",
      });
      const users = await ctx.db
        .select()
        .from(schema.user)
        .where(eq(schema.user.email, "gone-ws@example.com"));
      expect(users).toHaveLength(0);
    });
  });

  it("joins with no project link when every invited project was deleted since", async () => {
    const s = await setup();
    const projectId = createId();
    await ctx.db
      .insert(schema.project)
      .values({ id: projectId, workspaceId: s.id, key: "GONE", name: "Gone" });
    const { token } = await invite(s.admin, s.id, "all-gone@example.com", {
      projectIds: [projectId],
    });
    await ctx.db.delete(schema.project).where(eq(schema.project.id, projectId));
    const res = await accept(token, { name: "A", password: "password-123" });
    expect(res.statusCode).toBe(200);
    const [u] = await ctx.db
      .select()
      .from(schema.user)
      .where(eq(schema.user.email, "all-gone@example.com"));
    const [m] = await ctx.db
      .select()
      .from(schema.workspaceMember)
      .where(eq(schema.workspaceMember.userId, u?.id as string));
    expect(m?.projectAccess).toBe("selected");
    const links = await ctx.db
      .select()
      .from(schema.workspaceMemberProject)
      .where(eq(schema.workspaceMemberProject.memberId, m?.id as string));
    expect(links).toStrictEqual([]);
  });

  describe("invitation mail language", () => {
    const setLocale = (userId: string, locale: string) =>
      ctx.db.update(schema.user).set({ locale }).where(eq(schema.user.id, userId));

    it("writes to an existing account in its own language, whatever the inviter's", async () => {
      const s = await setup();
      const guest = await createUser(ctx, { email: "en-guest@example.com" });
      await setLocale(guest.id, "en-US");
      await invite(s.admin, s.id, "En-Guest@example.com");
      expect(lastMail("en-guest@example.com").mail.subject).toMatch(/^Invitation to join /);
    });

    it("writes to an unknown address in the inviter's language", async () => {
      const s = await setup();
      await setLocale(s.adminId, "en-US");
      await invite(s.admin, s.id, "en-stranger@example.com");
      expect(lastMail("en-stranger@example.com").mail.subject).toMatch(/^Invitation to join /);
    });

    it("writes in French when neither the recipient nor the inviter has a language", async () => {
      const s = await setup();
      await invite(s.admin, s.id, "fr-stranger@example.com");
      expect(lastMail("fr-stranger@example.com").mail.subject).toMatch(/^Invitation à rejoindre /);
    });
  });
});
