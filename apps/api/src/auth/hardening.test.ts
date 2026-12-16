import { schema } from "@sp/db";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readPassword } from "../admin/bootstrap-superadmin";
import { createCredentialUser } from "../auth/auth";
import { loadConfig } from "../config";
import { createTestContext } from "../testing/context";

type Ctx = Awaited<ReturnType<typeof createTestContext>>;

describe("credential and configuration hardening", () => {
  let ctx: Ctx;

  beforeAll(async () => {
    ctx = await createTestContext();
  });
  afterAll(() => ctx.close());

  describe("B7: hardening", () => {
    it("createCredentialUser enforces the minimum password length", async () => {
      await expect(
        createCredentialUser(ctx.auth, {
          email: "weak2@example.com",
          name: "Weak",
          password: "1234567",
        }),
      ).rejects.toThrow("password must be at least 8 characters");
      const users = await ctx.db
        .select()
        .from(schema.user)
        .where(eq(schema.user.email, "weak2@example.com"));
      expect(users).toHaveLength(0);
    });

    it("bootstrap reads the password from SUPERADMIN_PASSWORD or stdin", async () => {
      expect(await readPassword({ SUPERADMIN_PASSWORD: "from-env-1" }, async () => "x")).toBe(
        "from-env-1",
      );
      expect(await readPassword({}, async () => "from-stdin-1\n")).toBe("from-stdin-1");
      expect(await readPassword({}, async () => "\n")).toBeUndefined();
    });

    it("requires a 32-character AUTH_SECRET", () => {
      const env = {
        DATABASE_URL: "postgres://x",
        APP_URL: "http://localhost:5173",
        API_URL: "http://localhost:3000",
        SMTP_URL: "smtp://localhost:1025",
      };
      expect(() => loadConfig({ ...env, AUTH_SECRET: "x".repeat(31) })).toThrow();
      expect(loadConfig({ ...env, AUTH_SECRET: "x".repeat(32) }).AUTH_SECRET).toHaveLength(32);
    });
  });
});
