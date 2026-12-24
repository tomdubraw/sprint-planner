import { generateId } from "@better-auth/core/utils/id";
import { type Db, schema } from "@sp/db";
import { and, eq, isNull, lt, or, sql } from "drizzle-orm";
import type { FastifyBaseLogger } from "fastify";
import type { Config } from "../config";
import { conflict, mailFailed, notFound } from "../errors";
import type { Mailer } from "../mailer";
import { asLocale, DEFAULT_LOCALE, passwordResetMail } from "../mails";
import type { Auth } from "./auth";

export const RESET_TOKEN_TTL_SECONDS = 3600;
/**
 * Demandes publiques dont l'étape base de données est en cours en même temps ; au-delà, la
 * demande est abandonnée (la réponse reste la même). Les envois en cours ne comptent pas.
 */
export const MAX_CONCURRENT_LOOKUPS = 20;
/** Délai minimal entre deux e-mails demandés depuis la page publique pour un même compte. */
export const RESET_THROTTLE_SECONDS = 120;

/**
 * Émet un jeton de réinitialisation par l'adaptateur interne de better-auth : même format
 * d'identifiant, même stockage haché (`verification.storeIdentifier`), même durée que ce que
 * `reset-password` relit. Seul le préfixe `reset-password:` est connu d'ici.
 */
export async function issueResetToken(auth: Auth, userId: string): Promise<string> {
  const { internalAdapter } = await auth.$context;
  const token = generateId(24);
  const created = await internalAdapter.createVerificationValue({
    value: userId,
    identifier: `reset-password:${token}`,
    expiresAt: new Date(Date.now() + RESET_TOKEN_TTL_SECONDS * 1000),
  });
  if (!created) throw new Error("reset token was not stored");
  return token;
}

interface Reserved {
  user: { id: string; name: string; email: string; locale: string | null };
  token: string;
}

export interface PasswordResetDeps {
  db: Db;
  auth: Auth;
  config: Pick<Config, "APP_URL">;
  mailer: Mailer;
  log: Pick<FastifyBaseLogger, "error">;
}

export interface PasswordResets {
  /**
   * Page publique : rend la main aussitôt, quoi qu'il en soit du compte. Le travail (relecture
   * du compte, délai, jeton, envoi) continue en arrière-plan et ses échecs sont journalisés.
   */
  request(email: string): void;
  /** Console d'administration : sans délai, attend l'envoi (404, 409 compte désactivé, 502). */
  sendFromConsole(userId: string): Promise<void>;
  /** Demandes publiques dont l'étape base de données est en cours. */
  lookupsInFlight(): number;
  /** Attend le travail en cours (tests, arrêt propre). */
  settled(): Promise<void>;
}

export function createPasswordResets(deps: PasswordResetDeps): PasswordResets {
  const { db, auth, config, mailer, log } = deps;
  const pending = new Set<Promise<void>>();
  let lookups = 0;

  /** Ni adresse ni jeton dans le journal : les erreurs SMTP citent le destinataire. */
  const logFailure = (err: unknown, userId?: string) =>
    log.error(
      { userId, cause: err instanceof Error ? err.name : typeof err },
      "Password reset e-mail failed",
    );

  async function send(user: { name: string; email: string; locale: string | null }, token: string) {
    const link = `${config.APP_URL}/reset-password/${token}`;
    await mailer.send({
      to: user.email,
      ...passwordResetMail(asLocale(user.locale) ?? DEFAULT_LOCALE, { name: user.name, link }),
    });
  }

  /** Étape base de données : réservation du créneau puis jeton. Seule étape bornée. */
  async function reserve(email: string): Promise<Reserved | null> {
    // Réservation atomique : deux demandes simultanées n'obtiennent pas toutes deux la ligne.
    const [user] = await db
      .update(schema.user)
      .set({ passwordResetSentAt: sql`now()` })
      .where(
        and(
          eq(schema.user.email, email.toLowerCase()),
          isNull(schema.user.disabledAt),
          or(
            isNull(schema.user.passwordResetSentAt),
            lt(
              schema.user.passwordResetSentAt,
              sql`now() - make_interval(secs => ${RESET_THROTTLE_SECONDS})`,
            ),
          ),
        ),
      )
      .returning({
        id: schema.user.id,
        name: schema.user.name,
        email: schema.user.email,
        locale: schema.user.locale,
      });
    if (!user) return null;
    return { user, token: await issueResetToken(auth, user.id) };
  }

  async function run(email: string) {
    let reserved: Reserved | null;
    try {
      reserved = await reserve(email);
    } finally {
      lookups--;
    }
    if (!reserved) return;
    try {
      await send(reserved.user, reserved.token);
    } catch (err) {
      logFailure(err, reserved.user.id);
    }
  }

  return {
    request(email) {
      if (lookups >= MAX_CONCURRENT_LOOKUPS) return;
      lookups++;
      const work: Promise<void> = run(email)
        .catch((err) => logFailure(err))
        .finally(() => pending.delete(work));
      pending.add(work);
    },
    async sendFromConsole(userId) {
      const [user] = await db
        .select({
          id: schema.user.id,
          name: schema.user.name,
          email: schema.user.email,
          locale: schema.user.locale,
          disabledAt: schema.user.disabledAt,
        })
        .from(schema.user)
        .where(eq(schema.user.id, userId));
      if (!user) throw notFound("User not found");
      if (user.disabledAt) throw conflict("Account is disabled");
      try {
        await send(user, await issueResetToken(auth, user.id));
      } catch (err) {
        logFailure(err, user.id);
        throw mailFailed("The e-mail could not be sent");
      }
    },
    lookupsInFlight: () => lookups,
    async settled() {
      while (pending.size > 0) await Promise.allSettled([...pending]);
    },
  };
}
