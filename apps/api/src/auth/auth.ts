import { runWithTransaction } from "@better-auth/core/context";
import { createId } from "@paralleldrive/cuid2";
import { type Db, schema } from "@sp/db";
import { APIError, BASE_ERROR_CODES, betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { and, eq } from "drizzle-orm";
import type { Config } from "../config";
import type { Locale } from "../mails";
import { RESET_TOKEN_TTL_SECONDS } from "./password-reset";

export function createAuth(db: Db, config: Config) {
  async function assertNotDisabled(userId: string) {
    const [u] = await db
      .select({ disabledAt: schema.user.disabledAt })
      .from(schema.user)
      .where(eq(schema.user.id, userId));
    if (u?.disabledAt) {
      throw APIError.from("FORBIDDEN", { code: "ACCOUNT_DISABLED", message: "Account disabled" });
    }
  }

  /** Hachage courant, une réinitialisation en cours attendue : `for share` bute sur son écriture. */
  async function currentHash(userId: string) {
    const { account } = schema;
    const [row] = await db
      .select({ password: account.password })
      .from(account)
      .where(and(eq(account.userId, userId), eq(account.providerId, "credential")))
      .for("share");
    return row?.password;
  }

  return betterAuth({
    baseURL: config.API_URL,
    secret: config.AUTH_SECRET,
    trustedOrigins: [config.APP_URL],
    // Laisserait ouvertes les autres sessions, d'où un intrus recréerait une clé d'API.
    disabledPaths: ["/change-password"],
    database: drizzleAdapter(db, { provider: "pg", schema, transaction: true }),
    // `sendResetPassword` est volontairement absent : la demande publique passe par la route
    // `/api/auth/request-password-reset` de l'API (voir `password-reset.ts`), et l'endpoint de
    // better-auth, qui accepte une redirection choisie par l'appelant, reste désactivé.
    emailAndPassword: {
      enabled: true,
      disableSignUp: true,
      revokeSessionsOnPasswordReset: true,
      resetPasswordTokenExpiresIn: RESET_TOKEN_TTL_SECONDS,
      // Un seul lien à la fois : une réinitialisation réussie invalide les autres, quelle que
      // soit leur origine. Aucun autre usage de `verification` ne stocke un identifiant
      // d'utilisateur dans `value` (ni plugin, ni suppression de compte par jeton, ni
      // vérification d'e-mail, qui est signée) : seuls des jetons de réinitialisation sont visés.
      onPasswordReset: async ({ user }) => {
        await db.delete(schema.verification).where(eq(schema.verification.value, user.id));
      },
    },
    // Les jetons à usage unique ne sont jamais lisibles en base.
    verification: { storeIdentifier: "hashed" },
    user: {
      additionalFields: {
        isSuperAdmin: { type: "boolean", required: false, defaultValue: false, input: false },
        disabledAt: { type: "date", required: false, input: false },
        locale: { type: "string", required: false, input: false },
        passwordResetSentAt: { type: "date", required: false, input: false },
      },
    },
    databaseHooks: {
      session: {
        create: {
          // Atteint seulement avec un bon mot de passe : un mauvais est refusé avant la session.
          // L'erreur levée ici remonte telle quelle au client (statut 403 et `code`).
          before: async (session) => {
            await assertNotDisabled(session.userId);
          },
          // Une désactivation concurrente verrouille la ligne `user` (`for update`), ce qui fait
          // attendre l'insertion de la session (clé étrangère) : une fois celle-ci écrite, le
          // compte est relu et la session supprimée si elle est née pendant la désactivation.
          // Le client reçoit le 403 et aucun cookie.
          // De même pour une réinitialisation terminée pendant que better-auth vérifiait l'ancien
          // mot de passe : il est revérifié. Celle qui finit après ferme la session (déclencheur).
          after: async (session, context) => {
            try {
              await assertNotDisabled(session.userId);
              const password = context?.body?.password;
              if (context && typeof password === "string") {
                const hash = await currentHash(session.userId);
                if (!hash || !(await context.context.password.verify({ hash, password }))) {
                  throw APIError.from("UNAUTHORIZED", BASE_ERROR_CODES.INVALID_EMAIL_OR_PASSWORD);
                }
              }
            } catch (err) {
              await db.delete(schema.session).where(eq(schema.session.id, session.id));
              throw err;
            }
          },
        },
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
  locale?: Locale;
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
        locale: input.locale ?? null,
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
