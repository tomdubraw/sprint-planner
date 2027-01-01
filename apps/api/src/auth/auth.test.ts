import { schema } from "@sp/db";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { bootstrapSuperadmin } from "../admin/bootstrap-superadmin";
import { createTestContext } from "../testing/context";
import { createUser, signIn, TEST_PASSWORD } from "../testing/factories";

type Ctx = Awaited<ReturnType<typeof createTestContext>>;

describe("invite-only authentication", () => {
  let ctx: Ctx;

  beforeAll(async () => {
    ctx = await createTestContext();
  });
  afterAll(() => ctx.close());

  const signUp = (email: string) =>
    ctx.app.inject({
      method: "POST",
      url: "/api/auth/sign-up/email",
      payload: { email, name: "Eve", password: "password-123" },
    });

  const usersWith = (email: string) =>
    ctx.db.select().from(schema.user).where(eq(schema.user.email, email));

  it("refuses sign-up without invitation", async () => {
    const res = await signUp("eve@example.com");
    expect(res.statusCode).toBe(400);
    expect(res.json().code).toBe("EMAIL_PASSWORD_SIGN_UP_DISABLED");
    expect(await usersWith("eve@example.com")).toHaveLength(0);
  });

  it("refuses sign-up even with a pending invitation, which stays usable", async () => {
    const admin = await createUser(ctx, { email: "inviter@example.com" });
    await ctx.db.insert(schema.workspace).values({ id: "ws1", name: "WS" });
    await ctx.db
      .insert(schema.role)
      .values({ id: "role1", workspaceId: "ws1", key: "member", name: "Member", builtIn: true });
    await ctx.db.insert(schema.invitation).values({
      id: "inv1",
      workspaceId: "ws1",
      email: "pending@example.com",
      roleId: "role1",
      tokenHash: "hash",
      invitedBy: admin.id,
      expiresAt: new Date(Date.now() + 86_400_000),
    });

    const res = await signUp("pending@example.com");
    expect(res.statusCode).toBe(400);
    expect(res.json().code).toBe("EMAIL_PASSWORD_SIGN_UP_DISABLED");
    expect(await usersWith("pending@example.com")).toHaveLength(0);
    const [inv] = await ctx.db
      .select()
      .from(schema.invitation)
      .where(eq(schema.invitation.id, "inv1"));
    expect(inv?.acceptedAt).toBeNull();
    expect(inv?.revokedAt).toBeNull();
  });

  it("signs in a created user and serves /api/me", async () => {
    await createUser(ctx, { email: "Alice@Example.com", name: "Alice" });
    const res = await ctx.app.inject({
      method: "POST",
      url: "/api/auth/sign-in/email",
      payload: { email: "alice@example.com", password: "password-123" },
    });
    expect(res.statusCode).toBe(200);

    const cookie = await signIn(ctx.app, "alice@example.com");
    const me = await ctx.app.inject({ method: "GET", url: "/api/me", headers: { cookie } });
    expect(me.statusCode).toBe(200);
    expect(me.json()).toMatchObject({
      email: "alice@example.com",
      name: "Alice",
      isSuperAdmin: false,
    });
  });

  it("serves the profile image of the account", async () => {
    const user = await createUser(ctx, { email: "pic@example.com" });
    await ctx.db
      .update(schema.user)
      .set({ image: "https://example.com/a.png" })
      .where(eq(schema.user.id, user.id));
    const cookie = await signIn(ctx.app, "pic@example.com");
    const me = await ctx.app.inject({ method: "GET", url: "/api/me", headers: { cookie } });
    expect(me.json().image).toBe("https://example.com/a.png");
  });

  it("rejects /api/me without session", async () => {
    const res = await ctx.app.inject({ method: "GET", url: "/api/me" });
    expect(res.statusCode).toBe(401);
    expect(res.json().error.message).toBe("Authentication required");
    expect(res.json().error.code).toBe("UNAUTHENTICATED");
  });

  it("bootstrap script creates a super admin who can sign in", async () => {
    await bootstrapSuperadmin(ctx.app.auth, {
      email: "Root@Example.com",
      name: "Root",
      password: "password-123",
    });
    const [u] = await usersWith("root@example.com");
    expect(u?.isSuperAdmin).toBe(true);
    const cookie = await signIn(ctx.app, "root@example.com");
    const me = await ctx.app.inject({ method: "GET", url: "/api/me", headers: { cookie } });
    expect(me.json().isSuperAdmin).toBe(true);
  });

  it("does not let a user promote themselves via update-user", async () => {
    await createUser(ctx, { email: "mallory@example.com" });
    const cookie = await signIn(ctx.app, "mallory@example.com");
    const res = await ctx.app.inject({
      method: "POST",
      url: "/api/auth/update-user",
      headers: { cookie },
      payload: { isSuperAdmin: true },
    });
    const [u] = await usersWith("mallory@example.com");
    expect(res.statusCode).toBe(400);
    expect(res.json().code).toBe("FIELD_NOT_ALLOWED");
    expect(u?.name).toBe("mallory");
    expect(u?.isSuperAdmin).toBe(false);
  });

  it("changes no password from an open session: only a reset does, which closes them all", async () => {
    const email = "no-change@example.com";
    await createUser(ctx, { email });
    const cookie = await signIn(ctx.app, email);
    const res = await ctx.app.inject({
      method: "POST",
      url: "/api/auth/change-password",
      headers: { cookie },
      payload: { currentPassword: TEST_PASSWORD, newPassword: "brand-new-password" },
    });
    expect(res.statusCode).toBe(404);
    await signIn(ctx.app, email);
  });

  it("leaves no user behind when linking the credential account fails", async () => {
    await ctx.db.execute(sql`
      CREATE FUNCTION fail_account_insert() RETURNS trigger AS $fn$
      BEGIN RAISE EXCEPTION 'account insert blocked'; END $fn$ LANGUAGE plpgsql`);
    await ctx.db.execute(
      sql`CREATE TRIGGER block_account BEFORE INSERT ON account FOR EACH ROW EXECUTE FUNCTION fail_account_insert()`,
    );
    try {
      await expect(createUser(ctx, { email: "atomic@example.com" })).rejects.toThrow();
      expect(await usersWith("atomic@example.com")).toHaveLength(0);
    } finally {
      await ctx.db.execute(sql`DROP TRIGGER block_account ON account`);
    }
    await createUser(ctx, { email: "atomic@example.com" });
    expect(await usersWith("atomic@example.com")).toHaveLength(1);
  });

  it.each([
    ["isSuperAdmin", true],
    ["disabledAt", "2020-01-01T00:00:00.000Z"],
    ["locale", "en-US"],
    ["passwordResetSentAt", "2020-01-01T00:00:00.000Z"],
  ])("update-user cannot set %s on oneself", async (field, value) => {
    const email = `self-${field}@example.com`;
    const user = await createUser(ctx, { email, name: "Before" });
    const cookie = await signIn(ctx.app, email);
    const res = await ctx.app.inject({
      method: "POST",
      url: "/api/auth/update-user",
      headers: { cookie },
      payload: { name: "After", [field]: value },
    });
    const [row] = await ctx.db.select().from(schema.user).where(eq(schema.user.id, user.id));
    // L'attribut `input: false` rend l'écriture impossible, qu'elle soit refusée ou ignorée.
    expect(row).toMatchObject({
      isSuperAdmin: false,
      disabledAt: null,
      locale: null,
      passwordResetSentAt: null,
    });
    expect(res.statusCode).toBeLessThan(500);
  });
});
