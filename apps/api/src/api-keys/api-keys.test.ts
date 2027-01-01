import { createHash } from "node:crypto";
import { createId } from "@paralleldrive/cuid2";
import { type Db, schema } from "@sp/db";
import { and, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { updateAdminUser } from "../admin/service";
import { issueResetToken } from "../auth/password-reset";
import { requireApiKey } from "../http/auth-hooks";
import { createTestContext, type TestContext } from "../testing/context";
import { addMember, createUser, signIn, TEST_PASSWORD } from "../testing/factories";
import { holdTx, waitsForLock } from "../testing/tx-hold";
import { createApiKey } from "./service";

type Method = "GET" | "POST" | "PATCH" | "DELETE";
type Created = {
  id: string;
  name: string;
  start: string;
  createdAt: string;
  lastUsedAt: string | null;
  key: string;
};

const KEYS = "/api/me/api-keys";
const { apiKey } = schema;

describe("API keys", () => {
  let ctx: TestContext;
  let root: string;
  let rootId: string;
  let n = 0;

  beforeAll(async () => {
    ctx = await createTestContext();
    ctx.app.get("/test-api-key-only", { preHandler: requireApiKey }, async (request) => ({
      id: request.user.id,
    }));
    rootId = (await createUser(ctx, { email: "root@example.com", superAdmin: true })).id;
    root = await signIn(ctx.app, "root@example.com");
  });
  afterAll(() => ctx.close());

  type Headers = Record<string, string | undefined>;
  const send = (headers: Headers, method: Method, url: string, payload?: object) =>
    ctx.app.inject({ method, url, headers, payload });
  const bearer = (key: string) => ({ authorization: `Bearer ${key}` });
  const rowsOf = (userId: string) => ctx.db.select().from(apiKey).where(eq(apiKey.userId, userId));

  async function newKey(cookie: string, name = "script") {
    const res = await send({ cookie }, "POST", KEYS, { name });
    expect(res.statusCode).toBe(201);
    return res.json() as Created;
  }
  async function person() {
    n++;
    const email = `ak${n}@example.com`;
    const { id } = await createUser(ctx, { email });
    return { id, email, cookie: await signIn(ctx.app, email) };
  }
  async function workspace() {
    n++;
    const created = async (url: string, payload: object) => {
      const res = await send({ cookie: root }, "POST", url, payload);
      expect(res.statusCode).toBe(201);
      return res.json().id as string;
    };
    const ws = await created("/api/workspaces", {
      name: `W${n}`,
      ownerEmail: "root@example.com",
    });
    const web = await created(`/api/workspaces/${ws}/projects`, { name: "Web", key: "WEB" });
    const int = await created(`/api/workspaces/${ws}/projects`, { name: "Int", key: "INT" });
    return { ws, web, int };
  }
  /** Un éditeur de l'espace, avec sa clé. */
  async function editor() {
    const w = await workspace();
    const me = await person();
    await addMember(ctx, { workspaceId: w.ws, userId: me.id, roleKey: "editor" });
    return { ...w, ...me, apiKey: await newKey(me.cookie) };
  }
  async function reset(userId: string) {
    const token = await issueResetToken(ctx.auth, userId);
    return send({}, "POST", "/api/auth/reset-password", {
      token,
      newPassword: "brand-new-password",
    });
  }
  const disable = (userId: string, disabled: boolean) =>
    send({ cookie: root }, "PATCH", `/api/admin/users/${userId}`, { disabled });

  describe("management", () => {
    it("shows the key once, and stores only its hash and its start", async () => {
      const me = await person();
      const res = await send({ cookie: me.cookie }, "POST", KEYS, { name: "  CI script " });
      expect(res.statusCode).toBe(201);
      expect(res.headers["cache-control"]).toBe("no-store");
      const { key, ...shown } = res.json() as Created;
      expect(key).toMatch(/^sp_[A-Za-z0-9_-]{43}$/);
      expect(shown).toEqual({
        id: expect.any(String),
        name: "CI script",
        start: key.slice(0, 7),
        createdAt: expect.any(String),
        lastUsedAt: null,
      });

      const [row, ...others] = await rowsOf(me.id);
      expect(others).toEqual([]);
      expect(row?.tokenHash).toBe(createHash("sha256").update(key).digest("hex"));
      expect(JSON.stringify(row)).not.toContain(key.slice(0, 8));

      const list = await send({ cookie: me.cookie }, "GET", KEYS);
      expect(list.statusCode).toBe(200);
      expect(list.json()).toEqual([shown]);
    });

    it("lists my keys only, most recent first", async () => {
      const me = await person();
      const old = await newKey(me.cookie, "old");
      const recent = await newKey(me.cookie, "recent");
      const middle = await newKey(me.cookie, "middle");
      await newKey((await person()).cookie, "someone else");
      const age = (id: string, minutes: number) =>
        ctx.db
          .update(apiKey)
          .set({ createdAt: sql`now() - make_interval(mins => ${minutes})` })
          .where(eq(apiKey.id, id));
      await age(old.id, 20);
      await age(middle.id, 10);
      const list = (await send({ cookie: me.cookie }, "GET", KEYS)).json() as Created[];
      expect(list.map((k) => k.id)).toEqual([recent.id, middle.id, old.id]);
    });

    it.each([
      ["blank", "   "],
      ["too long", "x".repeat(51)],
      ["not storable", "a\u0000b"],
    ])("refuses a name that is %s", async (_label, name) => {
      const me = await person();
      const res = await send({ cookie: me.cookie }, "POST", KEYS, { name });
      expect(res.statusCode).toBe(400);
      expect(await rowsOf(me.id)).toEqual([]);
    });

    it("asks for a session", async () => {
      expect((await send({}, "GET", KEYS)).statusCode).toBe(401);
      expect((await send({}, "POST", KEYS, { name: "x" })).statusCode).toBe(401);
      expect((await send({}, "DELETE", `${KEYS}/x`)).statusCode).toBe(401);
      expect((await send({}, "POST", `${KEYS}/x/rotate`)).statusCode).toBe(401);
    });

    it("lists and creates only for the account the page shows: 409 for another one", async () => {
      const [me, other] = [await person(), await person()];
      const as = (userId: string) => `${KEYS}?userId=${userId}`;
      const { cookie } = me;
      for (const res of [
        await send({ cookie }, "GET", as(other.id)),
        await send({ cookie }, "POST", as(other.id), { name: "x" }),
      ]) {
        expect(res.statusCode).toBe(409);
        expect(res.json().error.code).toBe("CONFLICT");
      }
      expect([...(await rowsOf(me.id)), ...(await rowsOf(other.id))]).toEqual([]);
      expect((await send({ cookie }, "POST", as(me.id), { name: "x" })).statusCode).toBe(201);
      expect((await send({ cookie }, "GET", as(me.id))).json()).toHaveLength(1);
    });

    it("rotates a key in place: the old value stops working, the rest is kept", async () => {
      const me = await person();
      const old = await newKey(me.cookie, "CI");
      const other = await newKey(me.cookie, "other");
      expect((await send(bearer(old.key), "GET", "/api/me")).statusCode).toBe(200);
      const res = await send({ cookie: me.cookie }, "POST", `${KEYS}/${old.id}/rotate`);
      expect(res.statusCode).toBe(200);
      expect(res.headers["cache-control"]).toBe("no-store");
      const { key, ...shown } = res.json() as Created;
      expect(key).toMatch(/^sp_[A-Za-z0-9_-]{43}$/);
      expect(key).not.toBe(old.key);
      expect(shown).toEqual({
        id: old.id,
        name: "CI",
        start: key.slice(0, 7),
        createdAt: old.createdAt,
        lastUsedAt: null,
      });
      const { key: _, ...untouched } = other;
      expect((await send({ cookie: me.cookie }, "GET", KEYS)).json()).toEqual([untouched, shown]);

      expect((await send(bearer(old.key), "GET", "/api/me")).statusCode).toBe(401);
      expect((await send(bearer(key), "GET", "/api/me")).json().id).toBe(me.id);
      expect((await send(bearer(other.key), "GET", "/api/me")).statusCode).toBe(200);
    });

    it("does not rotate another person's key: 404, and it still works", async () => {
      const [me, other] = [await person(), await person()];
      const theirs = await newKey(other.cookie);
      const res = await send({ cookie: me.cookie }, "POST", `${KEYS}/${theirs.id}/rotate`);
      expect(res.statusCode).toBe(404);
      expect(res.json().error.code).toBe("NOT_FOUND");
      expect((await send(bearer(theirs.key), "GET", "/api/me")).statusCode).toBe(200);
    });

    it("does not delete another person's key: 404, and it still works", async () => {
      const [me, other] = [await person(), await person()];
      const theirs = await newKey(other.cookie);
      const res = await send({ cookie: me.cookie }, "DELETE", `${KEYS}/${theirs.id}`);
      expect(res.statusCode).toBe(404);
      expect(res.json().error.code).toBe("NOT_FOUND");
      expect((await send(bearer(theirs.key), "GET", "/api/me")).statusCode).toBe(200);
    });
  });

  describe("rights", () => {
    it("reads and writes like its owner", async () => {
      const s = await editor();
      const me = await send(bearer(s.apiKey.key), "GET", "/api/me");
      expect(me.statusCode).toBe(200);
      expect(me.json()).toEqual((await send({ cookie: s.cookie }, "GET", "/api/me")).json());

      const res = await send(bearer(s.apiKey.key), "POST", `/api/projects/${s.web}/tasks`, {
        title: "By key",
      });
      expect(res.statusCode).toBe(201);
      const [task] = await ctx.db
        .select()
        .from(schema.task)
        .where(eq(schema.task.id, res.json().id));
      expect(task).toMatchObject({ title: "By key", authorId: s.id });
    });

    it("applies a lowered role, a withdrawn project and a deletion to the next request", async () => {
      const s = await editor();
      const h = bearer(s.apiKey.key);
      const write = () => send(h, "POST", `/api/projects/${s.web}/tasks`, { title: "T" });
      const member = (body: object) =>
        send({ cookie: root }, "PATCH", `/api/workspaces/${s.ws}/members/${s.id}`, body);
      expect((await write()).statusCode).toBe(201);

      expect((await member({ roleKey: "reader" })).statusCode).toBe(204);
      expect((await write()).statusCode).toBe(403);

      expect((await member({ projectAccess: { projectIds: [s.int] } })).statusCode).toBe(204);
      expect((await send(h, "GET", `/api/projects/${s.web}/columns`)).statusCode).toBe(404);
      expect((await send(h, "GET", `/api/projects/${s.int}/columns`)).statusCode).toBe(200);

      const del = await send({ cookie: s.cookie }, "DELETE", `${KEYS}/${s.apiKey.id}`);
      expect(del.statusCode).toBe(204);
      expect(await rowsOf(s.id)).toEqual([]);
      expect((await send(h, "GET", "/api/me")).statusCode).toBe(401);
    });

    it("is suspended with the account, and comes back with it", async () => {
      const me = await person();
      const h = bearer((await newKey(me.cookie)).key);
      expect((await disable(me.id, true)).statusCode).toBe(200);
      expect((await send(h, "GET", "/api/me")).statusCode).toBe(401);
      expect((await disable(me.id, false)).statusCode).toBe(200);
      expect((await send(h, "GET", "/api/me")).statusCode).toBe(200);
    });
  });

  describe("Authorization header", () => {
    it("judges a Bearer header on the key alone, even beside a valid cookie", async () => {
      const [me, other] = [await person(), await person()];
      const { key } = await newKey(other.cookie);
      const status = async (authorization: string) =>
        (await send({ cookie: me.cookie, authorization }, "GET", "/api/me")).statusCode;
      expect(await status("Bearer sp_unknown")).toBe(401);
      expect(await status("Bearer")).toBe(401);
      expect(await status("Bearer ")).toBe(401);
      const both = await send({ cookie: me.cookie, ...bearer(key) }, "GET", "/api/me");
      expect(both.json().id).toBe(other.id);
    });

    it("accepts the scheme in any case, and ignores the other schemes", async () => {
      const me = await person();
      const { key } = await newKey(me.cookie);
      for (const scheme of ["bearer", "BEARER", "Bearer "]) {
        const res = await send({ authorization: `${scheme} ${key}` }, "GET", "/api/me");
        expect(res.statusCode).toBe(200);
      }
      const custom = { cookie: me.cookie, authorization: "X-Bearer sp_unknown" };
      expect((await send(custom, "GET", "/api/me")).statusCode).toBe(200);
      const basic = { authorization: "Basic dTpw" };
      expect((await send({ cookie: me.cookie, ...basic }, "GET", "/api/me")).statusCode).toBe(200);
      expect((await send(basic, "GET", "/api/me")).statusCode).toBe(401);
    });

    it("opens no better-auth session", async () => {
      const me = await person();
      const { key } = await newKey(me.cookie);
      const res = await send(bearer(key), "GET", "/api/auth/get-session");
      expect(res.statusCode).toBe(200);
      expect(res.json()).toBeNull();
    });
  });

  describe("routes closed to keys", () => {
    it("answers 403 to a super-admin's key, with or without a cookie, and writes nothing", async () => {
      const { ws, web } = await workspace();
      const target = await person();
      await addMember(ctx, { workspaceId: ws, userId: target.id, roleKey: "admin" });
      const mine = await newKey(root);
      const state = async () => ({
        keys: (await rowsOf(rootId)).map((k) => [k.id, k.tokenHash]),
        workspaces: await ctx.db.$count(schema.workspace),
        target: await ctx.db.select().from(schema.user).where(eq(schema.user.id, target.id)),
        members: await ctx.db
          .select()
          .from(schema.workspaceMember)
          .where(eq(schema.workspaceMember.workspaceId, ws)),
        mails: ctx.mailer.sent.length,
      });
      const before = await state();

      const routes: [Method, string, object?][] = [
        ["GET", KEYS],
        ["POST", KEYS, { name: "from a key" }],
        ["DELETE", `${KEYS}/${mine.id}`],
        ["POST", `${KEYS}/${mine.id}/rotate`],
        ["GET", "/api/admin/workspaces"],
        ["GET", "/api/admin/users"],
        ["PATCH", `/api/admin/users/${target.id}`, { disabled: true }],
        ["POST", `/api/admin/users/${target.id}/password-reset`],
        ["POST", "/api/workspaces", { name: "By key", ownerEmail: target.email }],
        ["POST", `/api/workspaces/${ws}/transfer-ownership`, { userId: target.id }],
        ["GET", `/api/projects/${web}/live`],
      ];
      for (const [method, url, payload] of routes) {
        for (const cookie of [{}, { cookie: root }]) {
          const res = await send({ ...cookie, ...bearer(mine.key) }, method, url, payload);
          expect([method, url, res.statusCode, res.json()]).toEqual([
            method,
            url,
            403,
            { error: { code: "FORBIDDEN", message: "Not available with an API key" } },
          ]);
        }
      }
      expect(await state()).toEqual(before);
    });
  });

  describe("requireApiKey", () => {
    const get = (headers: Headers) => send(headers, "GET", "/test-api-key-only");

    it("answers 401 with WWW-Authenticate without a valid key, whatever the cookie", async () => {
      const { cookie } = await person();
      for (const headers of [
        { cookie },
        { cookie, authorization: "Basic dTpw" },
        { cookie, ...bearer("sp_unknown") },
      ]) {
        const res = await get(headers);
        expect(res.statusCode).toBe(401);
        expect(res.json().error.code).toBe("UNAUTHENTICATED");
        expect(res.headers["www-authenticate"]).toBe("Bearer");
      }
    });

    it("opens the owner of the key", async () => {
      const me = await person();
      const res = await get(bearer((await newKey(me.cookie)).key));
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ id: me.id });
      expect(res.headers["www-authenticate"]).toBeUndefined();
    });
  });

  it("keeps the last use to the minute", async () => {
    const me = await person();
    const { id, key } = await newKey(me.cookie);
    const use = async () =>
      expect((await send(bearer(key), "GET", "/api/me")).statusCode).toBe(200);
    const age = (seconds: number) =>
      ctx.db
        .update(apiKey)
        .set({ lastUsedAt: sql`now() - make_interval(secs => ${seconds})` })
        .where(eq(apiKey.id, id));
    const usedWithin = async (seconds: number) => {
      const [row] = await ctx.db
        .select({
          recent: sql<
            boolean | null
          >`${apiKey.lastUsedAt} > now() - make_interval(secs => ${seconds})`,
        })
        .from(apiKey)
        .where(eq(apiKey.id, id));
      return row?.recent;
    };
    expect(await usedWithin(20)).toBeNull();
    await use();
    expect(await usedWithin(20)).toBe(true);
    await age(30);
    await use();
    expect(await usedWithin(20)).toBe(false);
    await age(61);
    await use();
    expect(await usedWithin(20)).toBe(true);
  });

  describe("new password", () => {
    it("deletes the keys of that account, and no other", async () => {
      const [me, other] = [await person(), await person()];
      const mine = [await newKey(me.cookie), await newKey(me.cookie)];
      const theirs = await newKey(other.cookie);
      expect((await reset(me.id)).statusCode).toBe(200);
      expect(await rowsOf(me.id)).toEqual([]);
      for (const { key } of mine) {
        expect((await send(bearer(key), "GET", "/api/me")).statusCode).toBe(401);
      }
      expect((await send(bearer(theirs.key), "GET", "/api/me")).statusCode).toBe(200);
    });

    it("changes nothing when the keys cannot be deleted, and the same link works again", async () => {
      const me = await person();
      const { key } = await newKey(me.cookie);
      const token = await issueResetToken(ctx.auth, me.id);
      const useLink = () =>
        send({}, "POST", "/api/auth/reset-password", { token, newPassword: "brand-new-password" });
      await ctx.db.execute(sql`
        CREATE FUNCTION fail_key_delete() RETURNS trigger AS $fn$
        BEGIN RAISE EXCEPTION 'key delete blocked'; END $fn$ LANGUAGE plpgsql`);
      await ctx.db.execute(
        sql`CREATE TRIGGER block_key_delete BEFORE DELETE ON api_key FOR EACH ROW EXECUTE FUNCTION fail_key_delete()`,
      );
      try {
        expect((await useLink()).statusCode).toBe(500);
      } finally {
        await ctx.db.execute(sql`DROP TRIGGER block_key_delete ON api_key`);
      }
      expect((await send(bearer(key), "GET", "/api/me")).statusCode).toBe(200);
      expect((await send({ cookie: me.cookie }, "GET", "/api/me")).statusCode).toBe(200);
      await signIn(ctx.app, me.email);

      expect((await useLink()).statusCode).toBe(200);
      expect(await rowsOf(me.id)).toEqual([]);
    });

    it("leaves the keys alone on a sign-in, or on another change of account", async () => {
      const me = await person();
      const { id } = await newKey(me.cookie);
      await signIn(ctx.app, me.email);
      const credential = and(
        eq(schema.account.userId, me.id),
        eq(schema.account.providerId, "credential"),
      );
      await ctx.db.update(schema.account).set({ scope: "x" }).where(credential);
      await ctx.db
        .update(schema.account)
        .set({ password: sql`${schema.account.password}` })
        .where(credential);
      const accountId = createId();
      await ctx.db
        .insert(schema.account)
        .values({ id: accountId, accountId, providerId: "other", userId: me.id });
      await ctx.db
        .update(schema.account)
        .set({ password: "x" })
        .where(eq(schema.account.id, accountId));
      expect((await rowsOf(me.id)).map((k) => k.id)).toEqual([id]);
    });
  });

  describe("races", () => {
    const sessionId = async (userId: string) => {
      const [row] = await ctx.db
        .select({ id: schema.session.id })
        .from(schema.session)
        .where(eq(schema.session.userId, userId));
      return row?.id as string;
    };
    /** Le vrai service, dont la transaction reste ouverte après l'insertion. */
    const heldCreation = async (userId: string) => {
      const session = await sessionId(userId);
      return holdTx(ctx.db, (tx) => createApiKey(tx, { userId, sessionId: session, name: "race" }));
    };

    it("a reset waits for a creation in progress, then deletes its key", async () => {
      const me = await person();
      const creation = await heldCreation(me.id);
      const pending = reset(me.id);
      await waitsForLock(ctx.db, pending);
      await creation.finish();
      expect((await pending).statusCode).toBe(200);
      expect(await rowsOf(me.id)).toEqual([]);
    });

    it.each([
      [
        "deleted by a reset",
        (tx: Pick<Db, "delete">, userId: string) =>
          tx.delete(schema.session).where(eq(schema.session.userId, userId)),
      ],
      [
        "expired",
        (tx: Pick<Db, "update">, userId: string) =>
          tx
            .update(schema.session)
            .set({ expiresAt: sql`now() - interval '1 hour'` })
            .where(eq(schema.session.userId, userId)),
      ],
    ])("a creation whose session is %s meanwhile gets 401 and inserts nothing", async (_l, end) => {
      const me = await person();
      const hold = await holdTx(ctx.db, (tx) =>
        tx
          .select({ id: schema.session.id })
          .from(schema.session)
          .where(eq(schema.session.userId, me.id))
          .for("update"),
      );
      const creation = send({ cookie: me.cookie }, "POST", KEYS, { name: "late" });
      await waitsForLock(ctx.db, creation);
      await hold.finish((tx) => end(tx, me.id));
      const res = await creation;
      expect(res.statusCode).toBe(401);
      expect(res.json().error.code).toBe("UNAUTHENTICATED");
      expect(await rowsOf(me.id)).toEqual([]);
    });

    it("a rotation whose session is deleted meanwhile gets 401 and leaves the key as it was", async () => {
      const me = await person();
      const { id } = await newKey(me.cookie);
      const before = await rowsOf(me.id);
      const hold = await holdTx(ctx.db, (tx) =>
        tx
          .select({ id: schema.session.id })
          .from(schema.session)
          .where(eq(schema.session.userId, me.id))
          .for("update"),
      );
      const rotation = send({ cookie: me.cookie }, "POST", `${KEYS}/${id}/rotate`);
      await waitsForLock(ctx.db, rotation);
      await hold.finish((tx) => tx.delete(schema.session).where(eq(schema.session.userId, me.id)));
      expect((await rotation).statusCode).toBe(401);
      expect(await rowsOf(me.id)).toEqual(before);
    });

    it("a last request with the old key does not mark the new one as used", async () => {
      const me = await person();
      const { id, key } = await newKey(me.cookie);
      const hold = await holdTx(ctx.db, (tx) =>
        tx
          .update(apiKey)
          .set({ tokenHash: `rotated-${id}` })
          .where(eq(apiKey.id, id)),
      );
      const last = send(bearer(key), "GET", "/api/me");
      await waitsForLock(ctx.db, last);
      await hold.finish();
      expect((await last).statusCode).toBe(200);
      expect((await rowsOf(me.id))[0]?.lastUsedAt).toBeNull();
    });

    describe("a sign-in with the old password during a reset", () => {
      const signInWithOld = (email: string) =>
        send({}, "POST", "/api/auth/sign-in/email", { email, password: TEST_PASSWORD });
      const sessionsOf = (userId: string) =>
        ctx.db.select().from(schema.session).where(eq(schema.session.userId, userId));
      const refused = async (attempt: ReturnType<typeof signInWithOld>, userId: string) => {
        const res = await attempt;
        expect(res.statusCode).toBe(401);
        expect(res.json().code).toBe("INVALID_EMAIL_OR_PASSWORD");
        expect(res.headers["set-cookie"]).toBeUndefined();
        expect(await sessionsOf(userId)).toEqual([]);
      };

      it("opens nothing when the reset ends between the check and the session", async () => {
        const me = await person();
        // Retient l'insertion de la session (clé étrangère), le mot de passe déjà vérifié.
        const gate = await holdTx(ctx.db, (tx) =>
          tx
            .select({ id: schema.user.id })
            .from(schema.user)
            .where(eq(schema.user.id, me.id))
            .for("update"),
        );
        const attempt = signInWithOld(me.email);
        await waitsForLock(ctx.db, attempt);
        expect((await reset(me.id)).statusCode).toBe(200);
        await gate.finish();
        await refused(attempt, me.id);
      });

      it("opens nothing when the reset has written the password but is not over", async () => {
        const me = await person();
        await ctx.db.delete(schema.session).where(eq(schema.session.userId, me.id));
        const password = await (await ctx.auth.$context).password.hash("brand-new-password");
        const gate = await holdTx(ctx.db, (tx) =>
          tx.update(schema.account).set({ password }).where(eq(schema.account.userId, me.id)),
        );
        const attempt = signInWithOld(me.email);
        await waitsForLock(ctx.db, attempt);
        await gate.finish();
        await refused(attempt, me.id);
      });

      it("the new password closes the sessions opened since the reset deleted them", async () => {
        const [me, other] = [await person(), await person()];
        await ctx.db
          .update(schema.account)
          .set({ password: "x" })
          .where(eq(schema.account.userId, me.id));
        expect(await sessionsOf(me.id)).toEqual([]);
        expect(await sessionsOf(other.id)).toHaveLength(1);
      });
    });

    it("a creation arriving during a disabling gets 401, without a deadlock", async () => {
      const me = await person();
      const hold = await holdTx(ctx.db, (tx) =>
        tx
          .select({ id: schema.user.id })
          .from(schema.user)
          .where(eq(schema.user.id, me.id))
          .for("update"),
      );
      const creation = send({ cookie: me.cookie }, "POST", KEYS, { name: "late" });
      await waitsForLock(ctx.db, creation);
      await hold.finish((tx) =>
        updateAdminUser(tx as unknown as Db, rootId, me.id, { disabled: true }),
      );
      expect((await creation).statusCode).toBe(401);
      expect(await rowsOf(me.id)).toEqual([]);
    });

    it("a disabling waits for a creation in progress, and suspends its key", async () => {
      const me = await person();
      const creation = await heldCreation(me.id);
      const pending = disable(me.id, true);
      await waitsForLock(ctx.db, pending);
      await creation.finish();
      expect((await pending).statusCode).toBe(200);
      expect(await rowsOf(me.id)).toHaveLength(1);
    });
  });
});
