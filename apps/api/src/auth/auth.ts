import { runWithTransaction } from "@better-auth/core/context";
import { createId } from "@paralleldrive/cuid2";
import { type Db, schema } from "@sp/db";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import type { Config } from "../config";

export function createAuth(db: Db, config: Config) {
  return betterAuth({
    baseURL: config.API_URL,
    secret: config.AUTH_SECRET,
    trustedOrigins: [config.APP_URL],
    database: drizzleAdapter(db, { provider: "pg", schema, transaction: true }),
    emailAndPassword: { enabled: true, disableSignUp: true },
    user: {
      additionalFields: {
        isSuperAdmin: { type: "boolean", required: false, defaultValue: false, input: false },
      },
    },
    advanced: { database: { generateId: () => createId() } },
  });
}

export type Auth = ReturnType<typeof createAuth>;

export const MIN_PASSWORD_LENGTH = 8;

export interface NewCredentialUser {
  email: string;
  name: string;
  password: string;
  isSuperAdmin?: boolean;
}

/**
 * Seul chemin de création de compte (code serveur uniquement) : l'inscription
 * HTTP est désactivée. `emailVerified` est vrai car la possession du lien
 * d'invitation prouve la boîte mail.
 */
export async function createCredentialUser(auth: Auth, input: NewCredentialUser) {
  if (input.password.length < MIN_PASSWORD_LENGTH) {
    throw new Error(`password must be at least ${MIN_PASSWORD_LENGTH} characters`);
  }
  const ctx = await auth.$context;
  const hash = await ctx.password.hash(input.password);
  return runWithTransaction(ctx.adapter, async () => {
    const user = await ctx.internalAdapter.createUser(
      {
        email: input.email.toLowerCase(),
        name: input.name,
        emailVerified: true,
        isSuperAdmin: input.isSuperAdmin ?? false,
      },
      { method: "admin" },
    );
    await ctx.internalAdapter.linkAccount({
      userId: user.id,
      providerId: "credential",
      accountId: user.id,
      password: hash,
    });
    return user;
  });
}
