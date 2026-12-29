import { connect } from "node:net";
import { schema } from "@sp/db";
import { asc, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { SmtpMailer } from "../mailer";
import { createTestContext, type TestContext } from "../testing/context";
import { smtpServer, tcpServer } from "../testing/smtp-server";
import { holdTx, waitsForLock } from "../testing/tx-hold";
import { blockedMailer, digestHarness, recordingMailer } from "./digest-helpers";
import {
  type NotificationFixtures,
  type NotificationSetup,
  notificationFixtures,
  type Person,
} from "./test-helpers";

describe("notification digests that fail", () => {
  let ctx: TestContext;
  let f: NotificationFixtures;
  let s: NotificationSetup;
  let d: ReturnType<typeof digestHarness>;

  beforeAll(async () => {
    ctx = await createTestContext();
    f = await notificationFixtures(ctx);
    d = digestHarness(ctx);
  });
  afterAll(() => ctx.close());
  beforeEach(async () => {
    s = await f.setup();
    await d.reset();
  });

  /** Une notification prête à partir pour chacun, dans cet ordre. */
  const waiting = async (...people: Person[]) => {
    for (const who of people) await s.task(f.owner, { title: "Secret", assigneeId: who.id });
    await d.elapse(15);
  };
  /** Noms de ceux dont la notification est partie. */
  const emailed = async () =>
    (
      await ctx.db
        .select({ name: schema.user.name })
        .from(schema.notification)
        .innerJoin(schema.user, eq(schema.user.id, schema.notification.userId))
        .where(sql`${schema.notification.emailedAt} is not null`)
        .orderBy(asc(schema.notification.id))
    ).map((r) => r.name);
  /** État des envois à `ann` ; `wait`, en minutes. */
  const state = async () => {
    const { attempts, nextAttemptAt, userId } = schema.notificationSettings;
    const [row] = await ctx.db
      .select({
        attempts,
        wait: sql<number>`round(extract(epoch from ${nextAttemptAt} - now()) / 60)::int`,
      })
      .from(schema.notificationSettings)
      .where(eq(userId, f.ann.id));
    return row;
  };
  const refuse = () => {
    throw Object.assign(new Error("ann@example.com refused"), { code: "EMESSAGE" });
  };
  const failing = recordingMailer(refuse);

  it("tries again after 1, 2, 4… minutes, 60 at most, then recovers", async () => {
    await waiting(f.ann);
    for (const [i, wait] of [1, 2, 4, 8, 16, 32, 60, 60].entries()) {
      await d.pass({ mailer: failing });
      expect(await state()).toEqual({ attempts: i + 1, wait });
      await d.elapse(wait - 1);
      expect(await d.pass()).toEqual([]);
      await d.elapse(1);
    }
    expect(await d.pass()).toHaveLength(1);
    expect(await state()).toEqual({ attempts: 0, wait: null });
    await d.elapse(15);
    await waiting(f.ann);
    await d.pass({ mailer: failing });
    expect(await state()).toEqual({ attempts: 1, wait: 1 });
  });

  it.each([
    ["forgets a backoff that ended more than 24 hours ago", 5, 25, { attempts: 1, wait: 1 }],
    ["keeps a more recent one", 5, 23, { attempts: 6, wait: 32 }],
    ["never overflows", 5_000, 1, { attempts: 5_001, wait: 60 }],
  ])("%s", async (_name, attempts, hours, expected) => {
    await waiting(f.ann);
    await d.settings(f.ann.id, {
      attempts,
      nextAttemptAt: sql`now() - make_interval(hours => ${hours})` as never,
      mutedTypes: ["commented"],
    });
    await d.pass({ mailer: failing });
    expect(await state()).toEqual(expected);
    const [row] = await ctx.db.select().from(schema.notificationSettings);
    expect(row?.mutedTypes).toEqual(["commented"]);
  });

  it.each([
    ["address", "RCPT TO:<ann@example.com>", "EENVELOPE"],
    ["message", ".", "EMESSAGE"],
  ])("a refused %s does not block the others", async (_name, refused, code) => {
    let left = 1;
    const smtp = await smtpServer((line) =>
      line === refused && left-- > 0 ? "550 no such ann@example.com" : undefined,
    );
    await waiting(f.ann, f.bob, f.cat);
    await d.pass({ mailer: new SmtpMailer(smtp.url) });
    expect(await emailed()).toEqual(["bob", "cat"]);
    expect(smtp.mails).toHaveLength(2);
    expect(d.logged()).toEqual([{ userId: f.ann.id, code }]);
  });

  it.each<[string, string, (line: string) => string | undefined]>([
    ["ECONNECTION", "", (line) => (line.startsWith("MAIL") ? "close" : undefined)],
    ["EENVELOPE", "", (line) => (line.startsWith("MAIL") ? "550 sender refused" : undefined)],
    [
      "EAUTH",
      "user:pass@",
      (line) =>
        line.startsWith("EHLO")
          ? "250-test\r\n250 AUTH PLAIN"
          : line.startsWith("AUTH")
            ? "535 refused"
            : undefined,
    ],
  ])("%s ends the pass, the next one starts with somebody else", async (code, login, answer) => {
    const smtp = await smtpServer(answer);
    const mailer = new SmtpMailer(`smtp://${login}${smtp.host}`);
    await waiting(f.ann, f.bob, f.cat);
    await d.pass({ mailer });
    expect(d.logged()).toEqual([{ userId: f.ann.id, code }]);
    await d.pass({ mailer });
    expect(d.logged().slice(1)).toEqual([{ userId: f.bob.id, code }]);
    expect(await emailed()).toEqual([]);
  });

  it("EABORT ends the pass, which still deletes old notifications", async () => {
    await waiting(f.cat);
    await d.elapse(91 * 24 * 60);
    await waiting(f.ann, f.bob);
    const server = await tcpServer(() => {});
    const mailer = new SmtpMailer(`smtp://127.0.0.1:${server.port}`, undefined, 200);
    await d.pass({ mailer });
    expect(d.logged()).toEqual([{ userId: f.ann.id, code: "EABORT" }]);
    expect(await f.received()).toEqual({ ann: ["assigned"], bob: ["assigned"] });
    expect((await d.pass()).map((m) => m.to)).toEqual([f.bob.email]);
    // Le serveur a pu accepter sans répondre à temps : comme après un envoi, pas après un refus.
    await d.elapse(14);
    expect(await d.pass()).toEqual([]);
    await d.elapse(3);
    expect((await d.pass()).map((m) => m.to)).toEqual([f.ann.email]);
  });

  it.each([
    ["EENVELOPE", 1],
    ["EMESSAGE", 1],
    ["EAUTH", 1],
    ["EDNS", 1],
    ["ETLS", 1],
    ["ECONNECTION", 0],
    ["ESOCKET", 0],
    ["ETIMEDOUT", 0],
    ["EPROTOCOL", 0],
  ])(
    "a minute after %s, %i e-mail: only a sure failure is tried again so soon",
    async (code, n) => {
      await waiting(f.ann);
      const mailer = recordingMailer(() => {
        throw Object.assign(new Error("failed"), { code });
      });
      await d.pass({ mailer });
      await d.elapse(1);
      expect(await d.pass()).toHaveLength(n);
    },
  );

  it("a server never reached is tried again after a minute: nothing can have left", async () => {
    await waiting(f.ann);
    await d.pass({ mailer: new SmtpMailer("smtp://127.0.0.1:1") });
    expect(await state()).toEqual({ attempts: 1, wait: 1 });
    await d.elapse(1);
    expect(await d.pass()).toHaveLength(1);
  });

  it("e-mails turned off while the attempt waits to be written: not sent, and no trace", async () => {
    await waiting(f.ann);
    await d.settings(f.ann.id, { email: true });
    const hold = await holdTx(ctx.db, (tx) =>
      tx.select().from(schema.notificationSettings).for("update"),
    );
    const mailer = recordingMailer();
    const running = d.run({ mailer });
    await waitsForLock(ctx.db, running);
    await hold.finish((tx) => tx.update(schema.notificationSettings).set({ email: false }));
    await running;
    await d.released();
    expect(mailer.sent).toEqual([]);
    expect(await state()).toEqual({ attempts: 0, wait: null });
    await d.settings(f.ann.id, { email: true });
    expect(await d.pass()).toHaveLength(1);
  });

  it("a retry waits from the end of the failed send, however long it took", async () => {
    await waiting(f.ann);
    const slow = recordingMailer(async () => {
      await d.elapse(1);
      refuse();
    });
    await d.pass({ mailer: slow });
    expect(await state()).toEqual({ attempts: 1, wait: 1 });
  });

  it("logs neither address nor title", async () => {
    await waiting(f.ann);
    await d.pass({ mailer: failing });
    expect(d.lines).toHaveLength(1);
    expect(d.lines[0]).not.toMatch(/example\.com|Secret/);
  });

  it("two workers send each e-mail once between them", async () => {
    // `bob` : l'essai déjà noté d'`ann` suffirait à l'écarter sans le verrou.
    await waiting(f.ann, f.bob);
    const slow = blockedMailer();
    const first = d.run({ mailer: slow });
    await slow.reached;
    const second = recordingMailer();
    await d.run({ mailer: second });
    slow.release();
    await first;
    expect([slow.sent.length, second.sent.length]).toEqual([2, 0]);
    await d.released();
    expect(await d.pass()).toEqual([]);
  });

  it("holds no lock on the data during a send", async () => {
    await waiting(f.ann);
    const slow = blockedMailer();
    const running = d.run({ mailer: slow });
    await slow.reached;
    const read = await f.call(f.ann, "POST", "/api/notifications/read", { upTo: 2 ** 40 });
    expect(read.statusCode).toBe(204);
    slow.release();
    await running;
    await d.released();
  });

  it("a connection killed during a send starts no other send", async () => {
    await waiting(f.ann, f.bob);
    const slow = blockedMailer();
    const running = d.run({ mailer: slow });
    await slow.reached;
    const [pid] = await d.holders();
    await ctx.db.execute(sql`select pg_terminate_backend(${pid}::int)`);
    await d.released();
    slow.release();
    await running;
    expect(slow.sent.map((m) => m.to)).toEqual([f.ann.email]);
    expect(await emailed()).toEqual([]);
    expect(d.logged()).toHaveLength(1);
    // Un doublon plutôt qu'une perte, après le délai entre deux e-mails.
    await d.elapse(17);
    expect((await d.pass()).map((m) => m.to)).toEqual([f.ann.email, f.bob.email]);
  });

  describe("a database that falls silent", () => {
    /** Relaie vers la base, puis plus rien dès qu'une requête contient `mark`, transmise si `after`. */
    const silentAt = async (mark: string, after = false) => {
      const target = new URL(ctx.app.deps.config.DATABASE_URL);
      const proxy = await tcpServer((client) => {
        const base = connect(Number(target.port), target.hostname);
        let silent = false;
        client.on("data", (chunk) => {
          const last = !silent && chunk.includes(mark);
          silent ||= last;
          if (!silent || (last && after)) base.write(chunk);
        });
        base.on("data", (chunk) => {
          if (!silent) client.write(chunk);
        });
        base.on("error", () => {});
        client.on("close", () => base.destroy());
      });
      const url = new URL(target);
      url.hostname = "127.0.0.1";
      url.port = String(proxy.port);
      return url;
    };

    // Délais réels, 10 s, pour les deux premières ; l'adresse raccourcit celui de la dernière.
    it.each([
      ["while connecting", "user", null, 0, false],
      ["while reading", 'from "notification"', null, 0, false],
      ["while noting the attempt", 'insert into "notification_settings"', "300", 0, false],
      ["while marking", 'update "notification" set', "300", 1, false],
      ["between the mark and its commit", 'update "notification" set', "300", 1, true],
    ])("%s: the pass ends, and the next one works", async (_name, mark, timeout, sent, after) => {
      await waiting(f.ann, f.bob);
      const url = await silentAt(mark, after);
      if (timeout) url.searchParams.set("query_timeout", timeout);
      expect(await d.pass({ databaseUrl: url.toString() })).toHaveLength(sent);
      expect(d.logged()).toHaveLength(1);
      expect(d.lines[0]).not.toContain(url.password);
      expect(await emailed()).toEqual([]);
      await d.elapse(17);
      expect(await d.pass()).toHaveLength(2);
      expect(await emailed()).toEqual(["ann", "bob"]);
    });

    it("a mark that keeps failing does not send again before the delay between two e-mails", async () => {
      await waiting(f.ann);
      const url = await silentAt('update "notification" set');
      url.searchParams.set("query_timeout", "300");
      const options = {
        databaseUrl: url.toString(),
        config: { NOTIFICATION_DIGEST_MINUTES: 1, NOTIFICATION_MAX_PER_HOUR: 4 },
      };
      for (const attempts of [1, 2]) {
        // Un envoi d'une minute : le délai part de sa fin, même si rien n'a pu la noter.
        const mailer = recordingMailer(() => d.elapse(1));
        await d.pass({ ...options, mailer });
        expect(mailer.sent).toHaveLength(1);
        expect((await state())?.attempts).toBe(attempts);
        // 60 / 4, et non les 1, 2, 4… minutes d'un refus.
        await d.elapse(14);
        expect(await d.pass(options)).toEqual([]);
        await d.elapse(3);
      }
    });
  });
});
