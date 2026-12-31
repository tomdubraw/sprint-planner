import { schema } from "@sp/db";
import { asc, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createTestContext, type TestContext } from "../testing/context";
import { holdTx, waitsForLock } from "../testing/tx-hold";
import { digestHarness, recordingMailer } from "./digest-helpers";
import {
  type NotificationFixtures,
  type NotificationSetup,
  notificationFixtures,
  type Person,
} from "./test-helpers";

describe("notification digests", () => {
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

  /** Une tâche créée par `owner` : son assigné reçoit une notification. */
  const assign = (who: Person, title = "Page", projectId = s.web.id) =>
    s.task(f.owner, { title, assigneeId: who.id }, projectId);
  const rows = () => ctx.db.select().from(schema.notification).orderBy(asc(schema.notification.id));
  /** Ne laisse à `ann` que `projectIds`, puis déplace vers `int` la tâche de la première notification. */
  const moveAnnTask = async (projectIds: string[]) => {
    await s.limit(f.ann, projectIds);
    const [first] = await rows();
    await s.moveToProject(f.owner, first?.taskId as string, s.int.id);
  };

  it("sends one e-mail for everything that waits, once", async () => {
    const task = await assign(f.ann, "Accueil");
    await s.comment(f.cat, task.id);
    await s.move(f.bob, task.id, s.doing.id);
    await d.elapse(15);
    const sent = (await d.pass()).filter((m) => m.to === f.ann.email);
    expect(sent).toHaveLength(1);
    expect(sent[0]?.text).toContain("owner vous a assigné une tâche : WEB-1 Accueil");
    expect(sent[0]?.text).toContain("cat a commenté une tâche : WEB-1 Accueil");
    expect(sent[0]?.text).toMatch(/bob a changé le statut d'une tâche \(.+ → .+\) : WEB-1 Accueil/);
    expect(sent[0]?.text).toContain(
      `http://localhost:5173/p/${s.web.id}/backlog?taskId=${task.id}`,
    );
    // Le texte du commentaire (« Bonjour ») n'y est pas.
    expect(`${sent[0]?.text}${sent[0]?.html}`).not.toContain("Bonjour");
    expect((await rows()).every((r) => r.emailedAt !== null && r.readAt === null)).toBe(true);
    await d.elapse(60);
    expect(await d.pass()).toEqual([]);
    expect(d.lines).toEqual([]);
  });

  it("waits until the oldest is N minutes old, then takes the recent ones too", async () => {
    await assign(f.ann, "Ancienne");
    await d.elapse(14);
    expect(await d.pass()).toEqual([]);
    await assign(f.ann, "Récente");
    await d.elapse(1);
    const [mail, ...others] = await d.pass();
    expect(others).toEqual([]);
    expect(mail?.text).toContain("Ancienne");
    expect(mail?.text).toContain("Récente");
  });

  it("does not send the recent ones early when the oldest is read while the e-mail is prepared", async () => {
    const old = await assign(f.ann, "Ancienne");
    await d.elapse(14);
    await assign(f.ann, "Récente");
    await d.elapse(1);
    // Le contenu lit les sprints, le choix des personnes non : la passe attend entre les deux.
    const hold = await holdTx(ctx.db, (tx) =>
      tx.execute(sql`lock table sprint in access exclusive mode`),
    );
    const pending = d.pass();
    await waitsForLock(ctx.db, pending);
    await hold.finish((tx) =>
      tx
        .update(schema.notification)
        .set({ readAt: sql`now()` })
        .where(eq(schema.notification.taskId, old.id)),
    );
    expect(await pending).toEqual([]);
    await d.elapse(14);
    const [mail] = await d.pass();
    expect(mail?.text).toContain("Récente");
    expect(mail?.text).not.toContain("Ancienne");
  });

  it.each<[string, () => Promise<unknown>]>([
    ["read", () => f.send(f.ann, "POST", "/api/notifications/read", { upTo: 2 ** 40 })],
    ["with e-mails off", () => d.settings(f.ann.id, { email: false })],
    ["of a project now out of reach", () => s.limit(f.ann, [s.int.id])],
    ["of a workspace since left", () => s.remove(f.ann)],
    ["of a task moved to a hidden project", () => moveAnnTask([s.web.id])],
    ["of a project now hidden, the task being in a visible one", () => moveAnnTask([s.int.id])],
    [
      "of a disabled account",
      () =>
        ctx.db
          .update(schema.user)
          .set({ disabledAt: sql`now()` })
          .where(eq(schema.user.id, f.ann.id)),
    ],
  ])("does not send notifications %s", async (_name, withdraw) => {
    await assign(f.ann);
    await assign(f.bob);
    await withdraw();
    await d.elapse(20);
    const sent = await d.pass();
    await ctx.db.update(schema.user).set({ disabledAt: null });
    expect(sent.map((m) => m.to)).toEqual([f.bob.email]);
  });

  it("leaves out muted types and muted workspaces", async () => {
    const quiet = s;
    s = await f.setup();
    await quiet.task(f.owner, { title: "Muet", assigneeId: f.ann.id });
    const task = await assign(f.ann, "Audible");
    await s.comment(f.bob, task.id);
    await d.settings(f.ann.id, { mutedTypes: ["commented"], mutedWorkspaces: [quiet.ws.id] });
    await d.elapse(20);
    const text = (await d.pass()).find((m) => m.to === f.ann.email)?.text;
    expect(text).toContain("owner vous a assigné une tâche : WEB-1 Audible");
    expect(text).not.toContain("commenté");
    expect(text).not.toContain("Muet");
    const [row] = await ctx.db
      .select()
      .from(schema.notificationSettings)
      .where(eq(schema.notificationSettings.userId, f.ann.id));
    expect(row).toMatchObject({
      email: true,
      mutedTypes: ["commented"],
      mutedWorkspaces: [quiet.ws.id],
    });
  });

  it("a very long queue goes out like the others", async () => {
    await assign(f.ann);
    // Plus que PostgreSQL n'accepte de paramètres dans une requête (65 535).
    await ctx.db.execute(sql`
      insert into notification (user_id, type, actor_id, project_id, task_id)
      select user_id, type, actor_id, project_id, task_id
      from notification, generate_series(1, 66000)`);
    await d.elapse(15);
    const sent = await d.pass();
    expect(d.lines).toEqual([]);
    expect(sent.map((m) => m.subject)).toEqual(["Vos notifications Sprint Planner (66001)"]);
    expect(await d.pass()).toEqual([]);
  });

  it("a notification that arrives during the send waits for the next e-mail", async () => {
    await assign(f.ann, "Première");
    await d.elapse(15);
    const mailer = recordingMailer(() => assign(f.ann, "Seconde"));
    await d.pass({ mailer });
    expect(mailer.sent).toHaveLength(1);
    expect(mailer.sent[0]?.text).not.toContain("Seconde");
    expect((await rows()).map((r) => r.emailedAt !== null)).toEqual([true, false]);
    await d.elapse(15);
    const [mail] = await d.pass();
    expect(mail?.text).toContain("Seconde");
    expect(mail?.text).not.toContain("Première");
  });

  it.each([
    ["N minutes", { NOTIFICATION_DIGEST_MINUTES: 30, NOTIFICATION_MAX_PER_HOUR: 60 }, 30],
    ["what the hourly cap allows", { NOTIFICATION_DIGEST_MINUTES: 1 }, 15],
  ])("leaves at least %s between two e-mails to one person", async (_name, config, gap) => {
    const task = await assign(f.ann);
    await s.comment(f.bob, task.id);
    await d.settings(f.ann.id, { mutedTypes: ["commented"] });
    await d.elapse(gap);
    expect((await d.pass({ config })).map((m) => m.to)).toContain(f.ann.email);
    // Le commentaire attend depuis longtemps : seul l'e-mail qui vient de partir le retient.
    await d.settings(f.ann.id, { mutedTypes: [] });
    expect(await d.pass({ config })).toEqual([]);
    await d.elapse(gap - 1);
    expect(await d.pass({ config })).toEqual([]);
    await d.elapse(1);
    expect((await d.pass({ config })).map((m) => m.to)).toEqual([f.ann.email]);
  });

  it("starts with the oldest and spaces the e-mails, the first one included", async () => {
    for (const who of [f.cat, f.ann, f.bob]) {
      await assign(who);
      await d.elapse(1);
    }
    await d.elapse(15);
    const times = [performance.now()];
    const mailer = recordingMailer(() => times.push(performance.now()));
    await d.pass({ mailer, config: { NOTIFICATION_MAIL_PER_MINUTE: 300 } });
    expect(mailer.sent.map((m) => m.to)).toEqual([f.cat.email, f.ann.email, f.bob.email]);
    for (const [i, time] of times.slice(1).entries()) {
      expect(time - (times[i] as number)).toBeGreaterThanOrEqual(198);
    }
  });

  it.each<[string, () => Promise<unknown>]>([
    ["access withdrawn", () => s.limit(f.bob, [s.int.id])],
    ["read", () => f.send(f.bob, "POST", "/api/notifications/read", { upTo: 2 ** 40 })],
  ])("%s while the queue waits: not sent, unlike the next one", async (_name, act) => {
    // `root`, super-admin, est en base : il ne doit ouvrir l'accès de personne.
    await assign(f.ann);
    await assign(f.bob);
    await assign(f.cat);
    await d.elapse(15);
    const mailer = recordingMailer((msg) => msg.to === f.ann.email && act());
    await d.pass({ mailer });
    expect(mailer.sent.map((m) => m.to)).toEqual([f.ann.email, f.cat.email]);
    expect((await rows()).map((r) => r.emailedAt !== null)).toEqual([true, false, true]);
  });

  it("links a moved task to its current project", async () => {
    const task = await assign(f.ann);
    await s.moveToProject(f.owner, task.id, s.int.id);
    await d.elapse(15);
    const [mail] = await d.pass();
    expect(mail?.text).toContain("INT-1 Page");
    expect(mail?.text).toContain(`/p/${s.int.id}/backlog?taskId=${task.id}`);
  });

  it("never sends what is more than 24 hours old", async () => {
    await assign(f.ann, "Hier");
    await assign(f.bob, "Hier");
    await d.elapse(24 * 60 - 20);
    await assign(f.ann, "Ce matin");
    await d.elapse(20);
    const sent = await d.pass();
    expect(sent.map((m) => m.to)).toEqual([f.ann.email]);
    expect(sent[0]?.text).toContain("Ce matin");
    expect(sent[0]?.text).not.toContain("Hier");
  });

  it("still sends what is a little less than 24 hours old", async () => {
    await assign(f.ann);
    await d.elapse(24 * 60 - 1);
    expect(await d.pass()).toHaveLength(1);
  });

  it("deletes notifications older than 90 days, read or not", async () => {
    await assign(f.ann, "Lue");
    await f.send(f.ann, "POST", "/api/notifications/read", { upTo: 2 ** 40 });
    await assign(f.ann, "Non lue");
    await d.elapse(2 * 24 * 60);
    const kept = await assign(f.ann, "Gardée");
    await d.elapse(89 * 24 * 60);
    await d.pass();
    expect((await rows()).map((r) => r.taskId)).toEqual([kept.id]);
  });

  it("does not name an actor from outside the workspace", async () => {
    await s.task(f.root, { assigneeId: f.ann.id });
    await d.elapse(15);
    const [mail] = await d.pass();
    expect(mail?.text).toContain("- Un administrateur vous a assigné une tâche");
    expect(`${mail?.text}${mail?.html}`).not.toContain("root");
  });

  it("writes in the language of the account, French without one", async () => {
    await assign(f.ann);
    await assign(f.bob);
    await ctx.db.update(schema.user).set({ locale: "en-US" }).where(eq(schema.user.id, f.ann.id));
    await d.elapse(15);
    expect((await d.pass()).map((m) => [m.to, m.subject])).toEqual([
      [f.ann.email, "Your Sprint Planner notifications (1)"],
      [f.bob.email, "Vos notifications Sprint Planner (1)"],
    ]);
    await ctx.db.update(schema.user).set({ locale: null });
  });
});
