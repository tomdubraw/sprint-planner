import { schema } from "@sp/db";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestContext, type TestContext } from "../testing/context";
import { createUser, signIn } from "../testing/factories";

describe("profile language", () => {
  let ctx: TestContext;
  let root: string;
  let n = 0;

  beforeAll(async () => {
    ctx = await createTestContext();
    await createUser(ctx, { email: "loc-root@example.com", superAdmin: true });
    root = await signIn(ctx.app, "loc-root@example.com");
  });
  afterAll(() => ctx.close());

  const call = (
    cookie: string | undefined,
    method: "GET" | "POST" | "PATCH",
    url: string,
    payload?: object,
  ) => ctx.app.inject({ method, url, headers: cookie ? { cookie } : {}, payload });

  async function account(locale?: string) {
    n++;
    const email = `loc${n}@example.com`;
    const user = await createUser(ctx, { email });
    if (locale) {
      await ctx.db.update(schema.user).set({ locale }).where(eq(schema.user.id, user.id));
    }
    return { email, user, cookie: await signIn(ctx.app, email) };
  }

  describe("PATCH /api/me", () => {
    it("is null before any choice", async () => {
      const a = await account();
      expect((await call(a.cookie, "GET", "/api/me")).json().locale).toBeNull();
    });

    it.each(["fr-FR", "en-US"])("stores %s and GET /api/me returns it", async (locale) => {
      const a = await account();
      const res = await call(a.cookie, "PATCH", "/api/me", { locale });
      expect(res.statusCode).toBe(200);
      expect(res.json().locale).toBe(locale);
      expect(res.json().email).toBe(a.email);
      expect((await call(a.cookie, "GET", "/api/me")).json().locale).toBe(locale);
    });

    it.each(["de-DE", "fr", "", null, 3])(
      "refuses %j with 400 and keeps the value",
      async (locale) => {
        const a = await account("en-US");
        const res = await call(a.cookie, "PATCH", "/api/me", { locale });
        expect(res.statusCode).toBe(400);
        expect((await call(a.cookie, "GET", "/api/me")).json().locale).toBe("en-US");
      },
    );

    it("requires a session", async () => {
      expect((await call(undefined, "PATCH", "/api/me", { locale: "fr-FR" })).statusCode).toBe(401);
    });
  });

  describe("invitation acceptance", () => {
    async function invite(inviterLocale?: string, ownerSuffix = "") {
      n++;
      const ownerEmail = `loc-owner${n}${ownerSuffix}@example.com`;
      const owner = await createUser(ctx, { email: ownerEmail });
      if (inviterLocale) {
        await ctx.db
          .update(schema.user)
          .set({ locale: inviterLocale })
          .where(eq(schema.user.id, owner.id));
      }
      const ws = (await call(root, "POST", "/api/workspaces", { name: `L${n}`, ownerEmail })).json()
        .id as string;
      const cookie = await signIn(ctx.app, ownerEmail);
      return { ws, cookie, owner };
    }
    const sendInvite = (cookie: string, ws: string, email: string) =>
      call(cookie, "POST", `/api/workspaces/${ws}/invitations`, {
        email,
        roleKey: "reader",
        projectIds: null,
      });
    const lastMail = (to: string) => [...ctx.mailer.sent].reverse().find((m) => m.to === to);
    const tokenOf = (to: string) =>
      lastMail(to)?.text.match(/\/invitations\/([A-Za-z0-9_-]+)/)?.[1];

    it("stores the locale of a created account", async () => {
      const o = await invite();
      const email = "loc-new1@example.com";
      expect((await sendInvite(o.cookie, o.ws, email)).statusCode).toBe(201);
      const res = await call(undefined, "POST", `/api/invitations/${tokenOf(email)}/accept`, {
        name: "New",
        password: "password-123",
        locale: "en-US",
      });
      expect(res.statusCode).toBe(200);
      const [u] = await ctx.db.select().from(schema.user).where(eq(schema.user.email, email));
      expect(u?.locale).toBe("en-US");
    });

    it("leaves the locale null when none is sent", async () => {
      const o = await invite();
      const email = "loc-new2@example.com";
      await sendInvite(o.cookie, o.ws, email);
      await call(undefined, "POST", `/api/invitations/${tokenOf(email)}/accept`, {
        name: "New",
        password: "password-123",
      });
      const [u] = await ctx.db.select().from(schema.user).where(eq(schema.user.email, email));
      expect(u?.locale).toBeNull();
    });

    it("refuses an unknown locale", async () => {
      const o = await invite();
      const email = "loc-new3@example.com";
      await sendInvite(o.cookie, o.ws, email);
      const res = await call(undefined, "POST", `/api/invitations/${tokenOf(email)}/accept`, {
        name: "New",
        password: "password-123",
        locale: "de-DE",
      });
      expect(res.statusCode).toBe(400);
    });

    it("does not touch the locale of an existing account", async () => {
      const o = await invite();
      const guest = await account("fr-FR");
      await sendInvite(o.cookie, o.ws, guest.email);
      const res = await call(
        guest.cookie,
        "POST",
        `/api/invitations/${tokenOf(guest.email)}/accept`,
        {
          locale: "en-US",
        },
      );
      expect(res.statusCode).toBe(200);
      expect((await call(guest.cookie, "GET", "/api/me")).json().locale).toBe("fr-FR");
    });
  });

  describe("invitation mail language", () => {
    const lastMail = (to: string) => [...ctx.mailer.sent].reverse().find((m) => m.to === to);
    async function workspace(inviterLocale?: string) {
      n++;
      const ownerEmail = `lm-owner${n}@example.com`;
      const owner = await createUser(ctx, { email: ownerEmail });
      if (inviterLocale) {
        await ctx.db
          .update(schema.user)
          .set({ locale: inviterLocale })
          .where(eq(schema.user.id, owner.id));
      }
      const ws = (
        await call(root, "POST", "/api/workspaces", { name: `LM${n}`, ownerEmail })
      ).json().id as string;
      return { ws, cookie: await signIn(ctx.app, ownerEmail) };
    }
    const invite = (w: { ws: string; cookie: string }, email: string) =>
      call(w.cookie, "POST", `/api/workspaces/${w.ws}/invitations`, {
        email,
        roleKey: "reader",
        projectIds: null,
      });

    it("uses the inviter's language for an unknown recipient", async () => {
      const w = await workspace("en-US");
      await invite(w, "lm-stranger@example.com");
      expect(lastMail("lm-stranger@example.com")?.subject).toMatch(/^Invitation to join /);
    });

    it("prefers the recipient's language when they have an account and a language", async () => {
      const w = await workspace("en-US");
      const guest = await account("fr-FR");
      await invite(w, guest.email);
      expect(lastMail(guest.email)?.subject).toMatch(/^Invitation à rejoindre /);
    });

    it("falls back to the inviter when the recipient's account has no language", async () => {
      const w = await workspace("en-US");
      const guest = await account();
      await invite(w, guest.email);
      expect(lastMail(guest.email)?.subject).toMatch(/^Invitation to join /);
    });

    it("falls back to French when nobody has a language", async () => {
      const w = await workspace();
      const guest = await account();
      await invite(w, guest.email);
      expect(lastMail(guest.email)?.subject).toMatch(/^Invitation à rejoindre /);
    });

    it("resending keeps the same rules", async () => {
      const w = await workspace("en-US");
      await invite(w, "lm-resend@example.com");
      const list = (await call(w.cookie, "GET", `/api/workspaces/${w.ws}/invitations`)).json() as {
        id: string;
        email: string;
      }[];
      const id = list.find((i) => i.email === "lm-resend@example.com")?.id;
      const before = ctx.mailer.sent.length;
      const res = await call(w.cookie, "POST", `/api/workspaces/${w.ws}/invitations/${id}/resend`);
      expect(res.statusCode).toBe(204);
      expect(ctx.mailer.sent.length).toBe(before + 1);
      expect(lastMail("lm-resend@example.com")?.subject).toMatch(/^Invitation to join /);
    });
  });
});
