import { setTimeout as sleep } from "node:timers/promises";
import { createDbConnection, type DbConnection, schema } from "@sp/db";
import { and, eq, gt, isNull, lt, lte, or, type SQL, sql } from "drizzle-orm";
import type { FastifyBaseLogger } from "fastify";
import type { Config } from "../config";
import { type Mailer, SEND_DEADLINE_MS } from "../mailer";
import { asLocale, DEFAULT_LOCALE, digestMail } from "../mails";
import {
  describeNotifications,
  markNotifications,
  notificationIn,
  readableNotifications,
} from "./service";

const { notification, notificationSettings: settings, project, user } = schema;

/** Verrou consultatif d'une passe : une seule instance envoie à la fois. Voir aussi `notify`. */
const PASS_LOCK = 7_302;
/** Connexion, et chaque requête : une base muette met fin à la passe. */
const DB_TIMEOUT_MS = 10_000;

type DigestConfig = Pick<
  Config,
  | "APP_URL"
  | "NOTIFICATION_DIGEST_MINUTES"
  | "NOTIFICATION_MAX_PER_HOUR"
  | "NOTIFICATION_MAIL_PER_MINUTE"
>;
export type DigestDeps = {
  databaseUrl: string;
  mailer: Mailer;
  config: DigestConfig;
  log: Pick<FastifyBaseLogger, "error">;
};

const minutesAgo = (minutes: number) => sql`now() - make_interval(secs => ${minutes * 60})`;

/**
 * Personnes à qui écrire maintenant, la plus ancienne attente d'abord : quelque chose attend, ni lu,
 * ni envoyé, moins de 24 h, encore lisible, et voulu par e-mail. `userId` : elle seule, avec les ids
 * de tout ce qui attend, et dans `due` ceux qui attendent depuis assez longtemps pour déclencher
 * l'envoi. Sans lui ces listes sont vides : il peut y avoir des dizaines de milliers d'ids.
 */
function duePeople(db: Pick<DbConnection, "select">, config: DigestConfig, userId?: string) {
  const digestMinutes = config.NOTIFICATION_DIGEST_MINUTES;
  const restMinutes = Math.max(digestMinutes, 60 / config.NOTIFICATION_MAX_PER_HOUR);
  const oldest = sql`min(${notification.createdAt})`;
  const oldEnough = lte(notification.createdAt, minutesAgo(digestMinutes));
  const none = sql<number[]>`'[]'::json`;
  return db
    .select({
      id: user.id,
      email: user.email,
      locale: user.locale,
      waiting: userId === undefined ? none : sql<number[]>`json_agg(${notification.id})`,
      due:
        userId === undefined
          ? none
          : sql<number[]>`json_agg(${notification.id}) filter (where ${oldEnough})`,
    })
    .from(notification)
    .innerJoin(user, eq(user.id, notification.userId))
    .innerJoin(project, eq(project.id, notification.projectId))
    .leftJoin(settings, eq(settings.userId, user.id))
    .where(
      and(
        userId === undefined ? undefined : eq(user.id, userId),
        isNull(notification.emailedAt),
        isNull(notification.readAt),
        gt(notification.createdAt, minutesAgo(24 * 60)),
        readableNotifications(user.id),
        isNull(user.disabledAt),
        sql`${settings.email} is not false`,
        sql`${notification.type} <> all(coalesce(${settings.mutedTypes}, '{}'))`,
        sql`${project.workspaceId} <> all(coalesce(${settings.mutedWorkspaces}, '{}'))`,
        or(isNull(settings.lastSentAt), lte(settings.lastSentAt, minutesAgo(restMinutes))),
        or(isNull(settings.nextAttemptAt), lte(settings.nextAttemptAt, sql`now()`)),
      ),
    )
    .groupBy(user.id)
    .having(lte(oldest, minutesAgo(digestMinutes)))
    .orderBy(oldest, user.id);
}

/**
 * Nouvel essai après 1, 2, 4… minutes, 60 au plus. L'exposant est borné : une adresse refusée pendant
 * des mois ferait déborder `power`.
 */
const retryAfter = (attempts: SQL) =>
  sql`now() + make_interval(mins => least(power(2, least(${attempts} - 1, 6)), 60)::int)`;

/**
 * Ce qu'il faut envoyer à `userId`, relu sous le verrou de ses réglages : lu, coupé ou hors d'accès
 * depuis, `null` et rien ne part. L'envoi est noté avant d'avoir lieu : une base qui n'écrit plus
 * n'envoie rien, et un succès qui n'a pas pu être noté respecte quand même le délai entre deux
 * e-mails. Une panne finie depuis 24 h ne compte plus.
 */
async function claimDigest(db: DbConnection, config: DigestConfig, userId: string) {
  const attempts = sql`case when ${settings.nextAttemptAt} < ${minutesAgo(24 * 60)}
    then 1 else ${settings.attempts} + 1 end`;
  return db.transaction(async (tx) => {
    await tx.insert(settings).values({ userId }).onConflictDoNothing();
    const [previous] = await tx
      .select({ lastSentAt: settings.lastSentAt })
      .from(settings)
      .where(eq(settings.userId, userId))
      .for("update");
    const [person] = await duePeople(tx, config, userId);
    if (!person) return null;
    const { waiting } = person;
    const due = new Set(person.due);
    const items = await describeNotifications(
      tx,
      userId,
      and(notificationIn(waiting), isNull(notification.readAt)),
      waiting.length,
    );
    // Lues entre les deux requêtes, celles qui déclenchaient l'envoi laissent attendre les autres.
    if (!items.some((item) => due.has(item.id))) return null;
    // La fin de l'envoi au plus tard : si rien ne peut plus la noter, le délai part de là. L'heure
    // réelle, `now()` datant d'avant l'attente du verrou.
    const sendEnd = sql`clock_timestamp() + make_interval(secs => ${SEND_DEADLINE_MS / 1000})`;
    await tx
      .update(settings)
      .set({ attempts, nextAttemptAt: retryAfter(attempts), lastSentAt: sendEnd })
      .where(eq(settings.userId, userId));
    return { person, items, lastSentAt: previous?.lastSentAt ?? null };
  });
}

async function recordSent(db: DbConnection, userId: string, ids: number[]) {
  await db.transaction(async (tx) => {
    await tx
      .update(settings)
      .set({ lastSentAt: sql`now()`, attempts: 0, nextAttemptAt: null })
      .where(eq(settings.userId, userId));
    await markNotifications(tx, notificationIn(ids), "emailedAt");
  });
}

type SendError = { code?: string; command?: string; syscall?: string };

/**
 * Vrai si le message n'est sûrement pas parti : refusé, ou serveur jamais joint. Sinon le serveur a
 * pu l'accepter sans que sa réponse arrive.
 */
const surelyNotSent = ({ code = "", syscall }: SendError) =>
  syscall === "connect" || ["EENVELOPE", "EMESSAGE", "EAUTH", "EDNS", "ETLS"].includes(code);

/** Écrit à chacun, l'un après l'autre. S'arrête au premier échec qui ne tient pas au destinataire. */
async function sendDigests(db: DbConnection, { mailer, config, log }: DigestDeps) {
  for (const { id } of await duePeople(db, config)) {
    await sleep(60_000 / config.NOTIFICATION_MAIL_PER_MINUTE);
    const claimed = await claimDigest(db, config, id);
    if (!claimed) continue;
    const { person, items, lastSentAt } = claimed;
    try {
      await mailer.send({
        to: person.email,
        ...digestMail(asLocale(person.locale) ?? DEFAULT_LOCALE, {
          appUrl: config.APP_URL,
          items,
        }),
      });
    } catch (error) {
      // Le code seul : le message de nodemailer cite l'adresse.
      const { code, command } = error as SendError;
      log.error({ userId: id, code }, "Notification digest not sent");
      // Le délai part de la fin de l'envoi, qui a pu durer une minute.
      await db
        .update(settings)
        .set({
          nextAttemptAt: retryAfter(sql`${settings.attempts}`),
          lastSentAt: surelyNotSent(error as SendError) ? lastSentAt : sql`now()`,
        })
        .where(eq(settings.userId, id));
      if (code === "EMESSAGE" || (code === "EENVELOPE" && command === "RCPT TO")) continue;
      return;
    }
    await recordSent(
      db,
      id,
      items.map((i) => i.id),
    );
  }
}

/**
 * Une passe : un e-mail par personne qui en attend un, puis la purge des notifications de plus de
 * 90 jours. Tout passe par une seule connexion, qui tient le verrou : la perdre arrête le travail.
 * Un envoi n'est noté qu'une fois accepté, une coupure entre les deux le répète. Ne rejette jamais.
 */
export async function runDigests(deps: DigestDeps): Promise<void> {
  const db = createDbConnection({
    connectionString: deps.databaseUrl,
    connectionTimeoutMillis: DB_TIMEOUT_MS,
    query_timeout: DB_TIMEOUT_MS,
  });
  const client = db.$client;
  // Sans écouteur, une connexion perdue arrêterait le processus ; la requête suivante échoue.
  client.on("error", () => {});
  try {
    await client.connect();
    const { rows } = await db.execute<{ held: boolean }>(
      sql`select pg_try_advisory_lock(${PASS_LOCK}) as held`,
    );
    if (!rows[0]?.held) return;
    await sendDigests(db, deps);
    await db.delete(notification).where(lt(notification.createdAt, minutesAgo(90 * 24 * 60)));
  } catch (error) {
    // Drizzle cite la requête et ses paramètres : seule l'erreur de `pg` est journalisée.
    const { code, message } = ((error as Error).cause ?? error) as Error & { code?: string };
    deps.log.error({ code, cause: message }, "Notification digest pass failed");
  } finally {
    // Ni `end()` ni déverrouillage, qu'une base muette retiendrait : fermer rend le verrou.
    client.connection.stream.destroy();
  }
}
