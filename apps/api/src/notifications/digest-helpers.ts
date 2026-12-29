import { schema } from "@sp/db";
import { sql } from "drizzle-orm";
import { expect, vi } from "vitest";
import type { Config } from "../config";
import type { Mailer, MailMessage } from "../mailer";
import { captureLogger } from "../testing/capture-logger";
import type { TestContext } from "../testing/context";
import { runDigests } from "./digest";

type Options = { databaseUrl?: string; mailer?: Mailer; config?: Partial<Config> };

/** Garde les messages ; `before` s'exécute pendant l'envoi, avant l'acceptation. */
export function recordingMailer(before: (msg: MailMessage) => unknown = () => {}) {
  const sent: MailMessage[] = [];
  return {
    sent,
    async send(msg: MailMessage) {
      await before(msg);
      sent.push(msg);
    },
  };
}

/** `reached` se règle au premier envoi, retenu jusqu'à `release()`. */
export function blockedMailer() {
  let arrive!: () => void;
  let release!: () => void;
  const reached = new Promise<void>((r) => {
    arrive = r;
  });
  const gate = new Promise<void>((r) => {
    release = r;
  });
  const mailer = recordingMailer(() => {
    arrive();
    return gate;
  });
  return { ...mailer, reached, release };
}

/** Passes de récapitulatifs sur la base du test, et une horloge qu'on avance en base. */
export function digestHarness(ctx: TestContext) {
  const { notification, notificationSettings } = schema;
  const log = captureLogger();
  const config = ctx.app.deps.config;

  const run = (options: Options = {}) =>
    runDigests({
      databaseUrl: options.databaseUrl ?? config.DATABASE_URL,
      mailer: options.mailer ?? recordingMailer(),
      config: { ...config, NOTIFICATION_MAIL_PER_MINUTE: 600, ...options.config },
      log: log.logger as never,
    });
  /** Connexions qui tiennent le verrou d'une passe. */
  const holders = async () =>
    (
      await ctx.db.execute<{ pid: number }>(
        sql`select pid from pg_locks where locktype = 'advisory'
            and database = (select oid from pg_database where datname = current_database())`,
      )
    ).rows.map((r) => r.pid);
  /** PostgreSQL rend le verrou un instant après la fermeture de la connexion. */
  const released = () => vi.waitFor(async () => expect(await holders()).toEqual([]));
  /** Une passe entière ; rend les messages envoyés. */
  const pass = async (options: Options = {}) => {
    const mailer = recordingMailer();
    await run({ mailer, ...options });
    await released();
    return mailer.sent;
  };
  /** Le temps passe : toutes les dates de la base reculent. */
  const elapse = async (minutes: number) => {
    const by = sql`make_interval(mins => ${minutes})`;
    await ctx.db.update(notification).set({ createdAt: sql`${notification.createdAt} - ${by}` });
    await ctx.db.update(notificationSettings).set({
      lastSentAt: sql`${notificationSettings.lastSentAt} - ${by}`,
      nextAttemptAt: sql`${notificationSettings.nextAttemptAt} - ${by}`,
    });
  };
  /** Écrit des réglages, sur une ligne neuve ou existante. */
  const settings = (
    userId: string,
    values: Partial<Omit<typeof notificationSettings.$inferInsert, "userId">>,
  ) =>
    ctx.db
      .insert(notificationSettings)
      .values({ userId, ...values })
      .onConflictDoUpdate({ target: notificationSettings.userId, set: values });
  const reset = async () => {
    await ctx.db.delete(notificationSettings);
    log.lines.length = 0;
  };
  /** Ce que le journal contient : le premier argument de chaque ligne. */
  const logged = () =>
    log.lines.map((l) => JSON.parse(l)[0] as { userId?: string; code?: string; cause?: string });

  return { run, pass, holders, released, elapse, settings, reset, logged, lines: log.lines };
}
