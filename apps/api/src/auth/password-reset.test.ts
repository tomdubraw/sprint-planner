import { schema } from "@sp/db";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Mailer, MailMessage } from "../mailer";
import { captureLogger } from "../testing/capture-logger";
import { createTestContext, type TestContext } from "../testing/context";
import { createUser, signIn, TEST_PASSWORD } from "../testing/factories";
import { holdTx } from "../testing/tx-hold";
import { issueResetToken, MAX_CONCURRENT_LOOKUPS } from "./password-reset";

type Ctx = TestContext;

const NEW_PASSWORD = "brand-new-password";
const APP = "http://localhost:5173";

describe("password reset (public page)", () => {
  let ctx: Ctx;
  let n = 0;
  const log = captureLogger();

  beforeAll(async () => {
    ctx = await createTestContext({ logger: log.logger as never });
    await createUser(ctx, { email: "pr-root@example.com", superAdmin: true });
  });
  afterAll(() => ctx.close());

  const requestReset = (email: string, extra: object = {}) =>
    ctx.app.inject({
      method: "POST",
      url: "/api/auth/request-password-reset",
      payload: { email, ...extra },
    });
  const settled = () => ctx.app.passwordReset.settled();
  const mailsTo = (to: string) => ctx.mailer.sent.filter((m) => m.to === to);
  const tokenOf = (mail: MailMessage | undefined) => {
    const match = mail?.text.match(/\/reset-password\/([A-Za-z0-9_-]+)/);
    if (!match?.[1]) throw new Error("no reset link in mail");
    return match[1];
  };
  const resetWith = (token: string, newPassword = NEW_PASSWORD) =>
    ctx.app.inject({
      method: "POST",
      url: "/api/auth/reset-password",
      payload: { token, newPassword },
    });
  const signInWith = (email: string, password: string) =>
    ctx.app.inject({
      method: "POST",
      url: "/api/auth/sign-in/email",
      payload: { email, password },
    });
  async function account(opts: { locale?: string; disabled?: boolean } = {}) {
    n++;
    const email = `pr${n}@example.com`;
    const user = await createUser(ctx, { email, name: `Pr ${n}` });
    await ctx.db
      .update(schema.user)
      .set({
        locale: opts.locale ?? null,
        disabledAt: opts.disabled ? new Date() : null,
      })
      .where(eq(schema.user.id, user.id));
    return { email, user };
  }
  const rowOf = async (userId: string) =>
    (await ctx.db.select().from(schema.user).where(eq(schema.user.id, userId)))[0];

  describe("silent page", () => {
    it("gives the same status and body for known, unknown, disabled and throttled accounts", async () => {
      const known = await account();
      const disabled = await account({ disabled: true });
      const first = await requestReset(known.email);
      await settled();
      const second = await requestReset(known.email);
      const unknown = await requestReset("nobody-at-all@example.com");
      const off = await requestReset(disabled.email);
      await settled();

      expect(first.statusCode).toBe(200);
      expect(first.json()).toEqual({
        status: true,
        message: "If this email exists in our system, check your email for the reset link",
      });
      for (const res of [second, unknown, off]) {
        expect(res.statusCode).toBe(first.statusCode);
        expect(res.body).toBe(first.body);
      }
      expect(mailsTo(known.email)).toHaveLength(1);
      expect(mailsTo(disabled.email)).toHaveLength(0);
      expect(mailsTo("nobody-at-all@example.com")).toHaveLength(0);
    });

    it("answers identically when the mailer rejects, and logs without address or token", async () => {
      const failing: Mailer = {
        send: async (msg) => {
          throw new Error(`550 cannot deliver to ${msg.to}: ${msg.text}`);
        },
      };
      const local = captureLogger();
      const bad = await createTestContext({ mailer: failing, logger: local.logger as never });
      try {
        const email = "failing-mail@example.com";
        const failed = await createUser(bad, { email });
        const ok = await ctx.app.inject({
          method: "POST",
          url: "/api/auth/request-password-reset",
          payload: { email: "nobody-else@example.com" },
        });
        const res = await bad.app.inject({
          method: "POST",
          url: "/api/auth/request-password-reset",
          payload: { email },
        });
        await bad.app.passwordReset.settled();
        expect(res.statusCode).toBe(ok.statusCode);
        expect(res.body).toBe(ok.body);

        // Les lignes de requête de Fastify citent le corps de la demande : seules celles de la
        // réinitialisation sont examinées.
        const logged = local.lines.filter((l) => /password reset/i.test(l)).join("\n");
        expect(logged).not.toBe("");
        expect(logged).not.toContain(email);
        expect(logged).not.toMatch(/reset-password\//);
        expect(logged).toContain("Password reset e-mail failed");
        expect(logged).toContain(`"userId":"${failed.id}"`);
        expect(logged).toContain('"cause":"Error"');
      } finally {
        await bad.close();
      }
    });

    it("logs nothing for unknown, disabled and throttled accounts", async () => {
      const known = await account();
      const disabled = await account({ disabled: true });
      const from = log.lines.length;
      await requestReset(known.email);
      await settled();
      await requestReset(known.email);
      await requestReset(disabled.email);
      await requestReset("nobody-logged@example.com");
      await settled();
      expect(log.lines.slice(from).filter((l) => /password reset/i.test(l))).toEqual([]);
    });

    it("logs a failure before any mail, without the address or an account id", async () => {
      const target = await account();
      const adapter = (await ctx.auth.$context).internalAdapter;
      const spy = vi
        .spyOn(adapter, "createVerificationValue")
        .mockRejectedValueOnce(new Error("db down"));
      const from = log.lines.length;
      try {
        expect((await requestReset(target.email)).statusCode).toBe(200);
        await settled();
      } finally {
        spy.mockRestore();
      }
      const logged = log.lines.slice(from).filter((l) => /password reset/i.test(l));
      expect(logged).toHaveLength(1);
      expect(logged[0]).toContain("Password reset e-mail failed");
      expect(logged[0]).toContain('"cause":"Error"');
      expect(logged[0]).not.toContain("userId");
      expect(logged[0]).not.toContain(target.email);
      expect(mailsTo(target.email)).toHaveLength(0);
    });

    it("answers even if the mailer never answers", async () => {
      const mute: Mailer = { send: () => new Promise<void>(() => {}) };
      const silent = await createTestContext({ mailer: mute });
      try {
        await createUser(silent, { email: "mute-mail@example.com" });
        const res = await Promise.race([
          silent.app.inject({
            method: "POST",
            url: "/api/auth/request-password-reset",
            payload: { email: "mute-mail@example.com" },
          }),
          new Promise<"timeout">((r) => setTimeout(() => r("timeout"), 5_000)),
        ]);
        if (res === "timeout") throw new Error("the response waited for the mailer");
        expect(res.statusCode).toBe(200);
      } finally {
        await silent.close();
      }
    });

    it("drops requests beyond the cap of simultaneous lookups, with the same answer", async () => {
      const slow = await account();
      const other = await account();
      const gate = await holdTx(ctx.db, (tx) =>
        tx.execute(sql`select 1 from "user" where id = ${slow.user.id} for update`),
      );
      const blocked = Array.from({ length: MAX_CONCURRENT_LOOKUPS }, () =>
        requestReset(slow.email),
      );
      await vi.waitFor(() =>
        expect(ctx.app.passwordReset.lookupsInFlight()).toBe(MAX_CONCURRENT_LOOKUPS),
      );
      const over = await requestReset(other.email);
      const reference = await requestReset("nobody-cap@example.com");
      expect(over.statusCode).toBe(200);
      expect(over.body).toBe(reference.body);
      await gate.finish();
      const answers = await Promise.all(blocked);
      await settled();
      expect(answers.every((r) => r.statusCode === 200)).toBe(true);
      expect(mailsTo(slow.email)).toHaveLength(1);
      expect(mailsTo(other.email)).toHaveLength(0);

      await requestReset(other.email);
      await settled();
      expect(mailsTo(other.email)).toHaveLength(1);
    });

    it("does not count mails in flight: a mute mailer never blocks later requests", async () => {
      let calls = 0;
      let resolve!: () => void;
      const allSent = new Promise<void>((r) => {
        resolve = r;
      });
      const mute: Mailer = {
        send: () => {
          if (++calls === MAX_CONCURRENT_LOOKUPS + 5) resolve();
          return new Promise<void>(() => {});
        },
      };
      const silent = await createTestContext({ mailer: mute });
      try {
        for (let i = 0; i < MAX_CONCURRENT_LOOKUPS + 5; i++) {
          const email = `mute-cap${i}@example.com`;
          await createUser(silent, { email });
          await silent.app.inject({
            method: "POST",
            url: "/api/auth/request-password-reset",
            payload: { email },
          });
        }
        await allSent;
        expect(calls).toBe(MAX_CONCURRENT_LOOKUPS + 5);
      } finally {
        await silent.close();
      }
    });

    it("answers 400 on a malformed e-mail whatever the account", async () => {
      const res = await requestReset("not-an-email");
      expect(res.statusCode).toBe(400);
    });

    it("sends only one mail for two simultaneous requests", async () => {
      const a = await account();
      const results = await Promise.all([requestReset(a.email), requestReset(a.email)]);
      await settled();
      expect(results.map((r) => r.statusCode)).toEqual([200, 200]);
      expect(mailsTo(a.email)).toHaveLength(1);
    });

    it("sends a new mail once two minutes have passed", async () => {
      const a = await account();
      await requestReset(a.email);
      await settled();
      await ctx.db
        .update(schema.user)
        .set({ passwordResetSentAt: sql`now() - interval '119 seconds'` })
        .where(eq(schema.user.id, a.user.id));
      await requestReset(a.email);
      await settled();
      expect(mailsTo(a.email)).toHaveLength(1);

      await ctx.db
        .update(schema.user)
        .set({ passwordResetSentAt: sql`now() - interval '121 seconds'` })
        .where(eq(schema.user.id, a.user.id));
      await requestReset(a.email);
      await settled();
      expect(mailsTo(a.email)).toHaveLength(2);
    });

    it("ignores a caller-controlled redirect: the link always points to the app", async () => {
      const a = await account();
      const res = await requestReset(a.email, { redirectTo: "https://evil.example/steal" });
      await settled();
      expect(res.statusCode).toBe(200);
      const mail = mailsTo(a.email)[0];
      expect(mail?.text).toContain(`${APP}/reset-password/`);
      expect(mail?.text).not.toContain("evil.example");
      expect(mail?.html).not.toContain("evil.example");
    });

    it("keeps better-auth's own request endpoint (and its redirect) out of reach", async () => {
      const a = await account();
      const res = await ctx.app.inject({
        method: "POST",
        url: "/api/auth/request-password-reset/",
        payload: { email: a.email, redirectTo: APP },
      });
      await settled();
      expect(res.statusCode).toBeGreaterThanOrEqual(400);
      expect(mailsTo(a.email)).toHaveLength(0);
    });
  });

  describe("mail", () => {
    it("is in French by default, in the user's language otherwise", async () => {
      const fr = await account();
      const en = await account({ locale: "en-US" });
      await requestReset(fr.email);
      await requestReset(en.email);
      await settled();
      expect(mailsTo(fr.email)[0]?.subject).toBe("Réinitialisation de votre mot de passe");
      expect(mailsTo(en.email)[0]?.subject).toBe("Reset your password");
      expect(mailsTo(en.email)[0]?.text).toContain(`Pr ${n}`);
    });
  });

  describe("reset-password", () => {
    async function requested(opts: { locale?: string } = {}) {
      const a = await account(opts);
      await requestReset(a.email);
      await settled();
      return { ...a, token: tokenOf(mailsTo(a.email)[0]) };
    }

    it("changes the password, closes existing sessions and works once", async () => {
      const a = await requested();
      const cookie = await signIn(ctx.app, a.email);
      expect(
        (await ctx.app.inject({ method: "GET", url: "/api/me", headers: { cookie } })).statusCode,
      ).toBe(200);

      const res = await resetWith(a.token);
      expect(res.statusCode).toBe(200);
      expect(
        (await ctx.app.inject({ method: "GET", url: "/api/me", headers: { cookie } })).statusCode,
      ).toBe(401);
      expect((await signInWith(a.email, TEST_PASSWORD)).statusCode).not.toBe(200);
      expect((await signInWith(a.email, NEW_PASSWORD)).statusCode).toBe(200);

      const again = await resetWith(a.token, "another-password-1");
      expect(again.statusCode).toBe(400);
      expect((await signInWith(a.email, NEW_PASSWORD)).statusCode).toBe(200);
    });

    it("does not keep the token in clear text in the verification table", async () => {
      const a = await requested();
      const rows = await ctx.db
        .select()
        .from(schema.verification)
        .where(eq(schema.verification.value, a.user.id));
      expect(rows).toHaveLength(1);
      expect(rows[0]?.identifier).not.toContain(a.token);
    });

    it("invalidates the other outstanding links of the account, public or console", async () => {
      const a = await requested();
      const second = await issueResetToken(ctx.auth, a.user.id);
      const viaConsole = await ctx.app.inject({
        method: "POST",
        url: `/api/admin/users/${a.user.id}/password-reset`,
        headers: { cookie: await signIn(ctx.app, "pr-root@example.com") },
      });
      expect(viaConsole.statusCode).toBe(204);
      const third = tokenOf(mailsTo(a.email).at(-1));

      expect((await resetWith(a.token)).statusCode).toBe(200);
      for (const stale of [second, third]) {
        expect((await resetWith(stale, "another-password-1")).statusCode).toBe(400);
      }
      expect((await signInWith(a.email, NEW_PASSWORD)).statusCode).toBe(200);
      expect((await signInWith(a.email, "another-password-1")).statusCode).not.toBe(200);
    });

    it("leaves the links of other accounts alone", async () => {
      const a = await requested();
      const b = await requested();
      expect((await resetWith(a.token)).statusCode).toBe(200);
      expect((await resetWith(b.token)).statusCode).toBe(200);
    });

    it("expires after one hour", async () => {
      const a = await requested();
      const [row] = await ctx.db
        .select()
        .from(schema.verification)
        .where(eq(schema.verification.value, a.user.id));
      expect(row).toBeDefined();
      const hour = (row?.expiresAt.getTime() ?? 0) - (row?.createdAt.getTime() ?? 0);
      expect(hour).toBeGreaterThan(59 * 60_000);
      expect(hour).toBeLessThanOrEqual(61 * 60_000);

      await ctx.db
        .update(schema.verification)
        .set({ expiresAt: new Date(Date.now() - 1000) })
        .where(eq(schema.verification.value, a.user.id));
      const res = await resetWith(a.token);
      expect(res.statusCode).toBe(400);
      expect((await signInWith(a.email, TEST_PASSWORD)).statusCode).toBe(200);
    });

    it("refuses a 7-character password and keeps the token usable", async () => {
      const a = await requested();
      const res = await resetWith(a.token, "1234567");
      expect(res.statusCode).toBe(400);
      expect((await signInWith(a.email, TEST_PASSWORD)).statusCode).toBe(200);
      expect((await resetWith(a.token)).statusCode).toBe(200);
    });

    it("refuses an unknown token", async () => {
      expect((await resetWith("not-a-real-token")).statusCode).toBe(400);
    });

    it("leaves a disabled account disabled", async () => {
      const a = await requested();
      await ctx.db
        .update(schema.user)
        .set({ disabledAt: new Date() })
        .where(eq(schema.user.id, a.user.id));
      expect((await resetWith(a.token)).statusCode).toBe(200);
      expect((await rowOf(a.user.id))?.disabledAt).not.toBeNull();
      const res = await signInWith(a.email, NEW_PASSWORD);
      expect(res.statusCode).toBe(403);
      expect(res.json().code).toBe("ACCOUNT_DISABLED");
    });
  });
});

describe("password reset (admin console)", () => {
  let ctx: Ctx;
  let root: string;
  let n = 0;

  beforeAll(async () => {
    ctx = await createTestContext();
    await createUser(ctx, { email: "console-root@example.com", superAdmin: true });
    root = await signIn(ctx.app, "console-root@example.com");
  });
  afterAll(() => ctx.close());

  const trigger = (cookie: string | undefined, userId: string) =>
    ctx.app.inject({
      method: "POST",
      url: `/api/admin/users/${userId}/password-reset`,
      headers: cookie ? { cookie } : {},
    });
  async function account(opts: { locale?: string; disabled?: boolean } = {}) {
    n++;
    const email = `cr${n}@example.com`;
    const user = await createUser(ctx, { email });
    await ctx.db
      .update(schema.user)
      .set({ locale: opts.locale ?? null, disabledAt: opts.disabled ? new Date() : null })
      .where(eq(schema.user.id, user.id));
    return { email, user };
  }
  const mailsTo = (to: string) => ctx.mailer.sent.filter((m) => m.to === to);

  it("sends the mail (204) without the two-minute delay, and the link works", async () => {
    const a = await account();
    const first = await trigger(root, a.user.id);
    const second = await trigger(root, a.user.id);
    expect([first.statusCode, second.statusCode]).toEqual([204, 204]);
    const mails = mailsTo(a.email);
    expect(mails).toHaveLength(2);
    expect(mails[0]?.subject).toBe("Réinitialisation de votre mot de passe");

    const token = mails[1]?.text.match(/\/reset-password\/([A-Za-z0-9_-]+)/)?.[1];
    expect(mails[1]?.text).toContain(`${APP}/reset-password/${token}`);
    const res = await ctx.app.inject({
      method: "POST",
      url: "/api/auth/reset-password",
      payload: { token, newPassword: NEW_PASSWORD },
    });
    expect(res.statusCode).toBe(200);
  });

  it("does not change the public throttle and writes the mail in the user's language", async () => {
    const a = await account({ locale: "en-US" });
    await trigger(root, a.user.id);
    expect(mailsTo(a.email)[0]?.subject).toBe("Reset your password");
    const [row] = await ctx.db.select().from(schema.user).where(eq(schema.user.id, a.user.id));
    expect(row?.passwordResetSentAt).toBeNull();
  });

  it("returns 409 for a disabled account and sends nothing", async () => {
    const a = await account({ disabled: true });
    const res = await trigger(root, a.user.id);
    expect(res.statusCode).toBe(409);
    expect(res.json().error).toEqual({ code: "CONFLICT", message: "Account is disabled" });
    expect(mailsTo(a.email)).toHaveLength(0);
  });

  it("returns 404 for an unknown user", async () => {
    const res = await trigger(root, "missing-user");
    expect(res.statusCode).toBe(404);
    expect(res.json().error).toEqual({ code: "NOT_FOUND", message: "User not found" });
  });

  it("returns 502 and sends nothing when the token cannot be stored", async () => {
    const a = await account();
    const adapter = (await ctx.auth.$context).internalAdapter;
    const spy = vi.spyOn(adapter, "createVerificationValue").mockResolvedValueOnce(null as never);
    try {
      const res = await trigger(root, a.user.id);
      expect(res.statusCode).toBe(502);
      expect(res.json().error.code).toBe("MAIL_FAILED");
    } finally {
      spy.mockRestore();
    }
    expect(mailsTo(a.email)).toHaveLength(0);
  });

  it("is refused to anyone but a super-admin", async () => {
    const a = await account();
    const other = await account();
    const cookie = await signIn(ctx.app, other.email);
    expect((await trigger(cookie, a.user.id)).statusCode).toBe(403);
    expect((await trigger(undefined, a.user.id)).statusCode).toBe(401);
    expect(mailsTo(a.email)).toHaveLength(0);
  });

  it("returns 502 MAIL_FAILED when the mailer fails, without ever exposing the link", async () => {
    const failing: Mailer = {
      send: async (msg) => {
        throw new Error(`smtp down for ${msg.to} ${msg.text}`);
      },
    };
    const local = captureLogger();
    const bad = await createTestContext({ mailer: failing, logger: local.logger as never });
    try {
      await createUser(bad, { email: "bad-root@example.com", superAdmin: true });
      const cookie = await signIn(bad.app, "bad-root@example.com");
      const user = await createUser(bad, { email: "bad-target@example.com" });
      const res = await bad.app.inject({
        method: "POST",
        url: `/api/admin/users/${user.id}/password-reset`,
        headers: { cookie },
      });
      expect(res.statusCode).toBe(502);
      expect(res.json().error).toEqual({
        code: "MAIL_FAILED",
        message: "The e-mail could not be sent",
      });
      const logged = local.lines.filter((l) => /password reset/i.test(l)).join("\n");
      expect(logged).toContain(`"userId":"${user.id}"`);
      expect(logged).not.toContain("bad-target@example.com");
      expect(res.body).not.toContain("reset-password");
      expect(res.body).not.toContain("bad-target@example.com");
    } finally {
      await bad.close();
    }
  });

  it("never returns the link on success", async () => {
    const a = await account();
    const res = await trigger(root, a.user.id);
    expect(res.body).toBe("");
  });
});
