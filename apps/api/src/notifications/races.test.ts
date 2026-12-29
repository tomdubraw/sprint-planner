import { schema } from "@sp/db";
import { asc, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createTestContext, type TestContext } from "../testing/context";
import { holdTx, waitsForLock } from "../testing/tx-hold";
import { notify } from "./notify";
import {
  type NotificationFixtures,
  type NotificationSetup,
  notificationFixtures,
  type Person,
} from "./test-helpers";

describe("notifications and concurrent writes", () => {
  let ctx: TestContext;
  let f: NotificationFixtures;
  let s: NotificationSetup;
  let n = 0;

  beforeAll(async () => {
    ctx = await createTestContext();
    f = await notificationFixtures(ctx);
  });
  afterAll(() => ctx.close());
  beforeEach(async () => {
    n += 1;
    s = await f.setup();
  });

  const holdUser = (id: string) =>
    holdTx(ctx.db, (tx) =>
      tx.select().from(schema.user).where(eq(schema.user.id, id)).for("update"),
    );
  const holdProject = () =>
    holdTx(ctx.db, (tx) =>
      tx.select().from(schema.project).where(eq(schema.project.id, s.web.id)).for("update"),
    );
  /** Arrête toute écriture qui notifie à sa dernière étape, ses autres verrous pris. */
  const holdNotifications = () =>
    holdTx(ctx.db, (tx) => tx.execute(sql`lock table ${schema.notification} in share mode`));
  /** Parmi `people`, ceux dont aucune transaction ne tient le compte. */
  const freeAccounts = async (people: Person[]) => {
    const rows = await ctx.db
      .select({ id: schema.user.id })
      .from(schema.user)
      .where(sql`${schema.user.id} in ${people.map((p) => p.id)}`)
      .for("update", { skipLocked: true });
    return people.filter((p) => rows.some((r) => r.id === p.id)).map((p) => p.name);
  };
  const disable = (id: string) =>
    f.call(f.root, "PATCH", `/api/admin/users/${id}`, { disabled: true });
  const comment = (who: Person, taskId: string) =>
    f.call(who, "POST", `/api/tasks/${taskId}/comments`, { body: "Bonjour" });

  describe("assigning while an admin disables the assignee", () => {
    const writes: [string, (taskId: string, assigneeId: string) => ReturnType<typeof f.call>][] = [
      [
        "task",
        (_taskId, assigneeId) =>
          f.call(f.owner, "POST", `/api/projects/${s.web.id}/tasks`, { title: "new", assigneeId }),
      ],
      [
        "subtask",
        (taskId, assigneeId) =>
          f.call(f.owner, "POST", `/api/tasks/${taskId}/subtasks`, { title: "new", assigneeId }),
      ],
      [
        "update",
        (taskId, assigneeId) => f.call(f.owner, "PATCH", `/api/tasks/${taskId}`, { assigneeId }),
      ],
    ];
    const newMember = async (kind: string) => {
      const who = await f.person(`${kind}${n}`);
      await s.join(who);
      return who;
    };
    const tasks = () =>
      ctx.db
        .select({ title: schema.task.title, assigneeId: schema.task.assigneeId })
        .from(schema.task)
        .where(eq(schema.task.projectId, s.web.id));

    it.each(writes)("%s: 400 and nothing written once disabled", async (_name, assign) => {
      const who = await newMember("late");
      const { id } = await s.task(f.owner);
      const hold = await holdUser(who.id);
      const res = assign(id, who.id);
      await waitsForLock(ctx.db, res);
      await hold.finish((tx) =>
        tx.update(schema.user).set({ disabledAt: sql`now()` }).where(eq(schema.user.id, who.id)),
      );
      expect([(await res).statusCode, (await res).json().error.message]).toEqual([
        400,
        "Assignee account is disabled",
      ]);
      expect(await tasks()).toEqual([{ title: "Page", assigneeId: null }]);
      expect(await f.received()).toEqual({});
    });

    it.each(writes)("%s: assigned and notified when it came first", async (_name, assign) => {
      const who = await newMember("early");
      const { id } = await s.task(f.owner);
      const hold = await holdNotifications();
      const res = assign(id, who.id);
      await waitsForLock(ctx.db, res);
      const disabled = disable(who.id);
      await waitsForLock(ctx.db, disabled, 2);
      await hold.finish();
      expect((await res).statusCode).toBeLessThan(300);
      expect((await disabled).statusCode).toBe(200);
      expect((await tasks()).map((t) => t.assigneeId)).toContain(who.id);
      expect(await f.received()).toEqual({ [who.name]: ["assigned"] });
    });
  });

  it("the second of two first comments notifies the author of the first", async () => {
    const task = await s.task(f.ann);
    const hold = await holdNotifications();
    const first = comment(f.bob, task.id);
    await waitsForLock(ctx.db, first);
    const second = comment(f.cat, task.id);
    await waitsForLock(ctx.db, second, 2);
    await hold.finish();
    expect([(await first).statusCode, (await second).statusCode]).toEqual([201, 201]);
    expect(await f.received()).toEqual({ ann: ["commented", "commented"], bob: ["commented"] });
  });

  it("notifications appear in the order of their ids: none slips under a mark", async () => {
    const [older, newer] = [await s.task(f.ann), await s.task(f.ann)];
    const list = async () =>
      (
        await f.send<{ items: { id: number; task: { id: string } }[] }>(
          f.ann,
          "GET",
          "/api/notifications",
        )
      ).items;
    const first = await holdTx(ctx.db, (tx) =>
      notify(
        tx,
        {
          type: "status_changed",
          actorId: f.bob.id,
          projectId: s.web.id,
          taskId: older.id,
          data: { from: "a", to: "b" },
        },
        [f.ann.id],
      ),
    );
    const second = comment(f.cat, newer.id);
    await waitsForLock(ctx.db, second);
    // Sans attente, la seconde serait déjà affichée, et « tout marquer » emporterait la première.
    expect(await list()).toEqual([]);
    await first.finish();
    expect((await second).statusCode).toBe(201);
    expect((await list()).map((i) => i.task.id)).toEqual([newer.id, older.id]);
  });

  it("accepting an invitation waits for its project without holding the account", async () => {
    const guest = await f.person(`guest${n}`);
    await f.send(f.owner, "POST", `/api/workspaces/${s.ws.id}/invitations`, {
      email: guest.email,
      roleKey: "editor",
      projectIds: [s.web.id],
    });
    const mail = ctx.mailer.sent.findLast((m) => m.to === guest.email);
    const token = mail?.text.match(/\/invitations\/([A-Za-z0-9_-]+)/)?.[1];
    const hold = await holdProject();
    const res = f.call(guest, "POST", `/api/invitations/${token}/accept`, {});
    await waitsForLock(ctx.db, res);
    expect(await freeAccounts([guest])).toEqual([guest.name]);
    await hold.finish();
    expect((await res).statusCode).toBe(200);
    expect((await f.call(guest, "GET", `/api/projects/${s.web.id}`)).statusCode).toBe(200);
  });

  it.each([
    ["the comment first", "commented", "sprint_closed"],
    ["the closing first", "sprint_closed", "commented"],
  ])("closing a sprint while a member comments: %s", async (_name, one, two) => {
    const task = await s.task(f.owner, { assigneeId: f.bob.id });
    const sprint = await s.sprint();
    await f.send(f.owner, "POST", `/api/tasks/${task.id}/move-plan`, { sprintId: sprint.id });
    await s.start(f.owner, sprint.id);
    await f.forget();
    // Les deux notifient `bob` : la première s'arrête sur lui, projet et tâche déjà pris.
    const hold = await holdUser(f.bob.id);
    const act = (type: string) =>
      type === "commented"
        ? comment(f.cat, task.id)
        : f.call(f.owner, "POST", `/api/sprints/${sprint.id}/close`, {
            destination: { type: "backlog" },
          });
    const first = act(one);
    await waitsForLock(ctx.db, first);
    const second = act(two);
    await waitsForLock(ctx.db, second, 2);
    await hold.finish();
    expect((await first).statusCode).toBeLessThan(300);
    expect((await second).statusCode).toBeLessThan(300);
    expect((await f.received()).bob).toEqual([one, two]);
  });

  it.each([
    ["before", false],
    ["after", true],
  ])(
    "a super-admin comments while another disables a recipient whose id comes %s theirs",
    async (_name, after) => {
      const pair = [await f.person(`x${n}`), await f.person(`y${n}`)];
      const [low, high] = (
        await ctx.db
          .select({ id: schema.user.id })
          .from(schema.user)
          .where(sql`${schema.user.id} in ${pair.map((p) => p.id)}`)
          .orderBy(asc(schema.user.id))
      ).map((u) => pair.find((p) => p.id === u.id)) as [Person, Person];
      const [recipient, boss] = after ? [high, low] : [low, high];
      await ctx.db
        .update(schema.user)
        .set({ isSuperAdmin: true })
        .where(eq(schema.user.id, boss.id));
      await s.join(recipient);
      const task = await s.task(recipient);
      // Comme `updateAdminUser` : les super-admins et la cible, dans l'ordre des ids.
      const hold = await holdUser(low.id);
      const res = comment(boss, task.id);
      await waitsForLock(ctx.db, res);
      await hold.finish(async (tx) => {
        await tx.select().from(schema.user).where(eq(schema.user.id, high.id)).for("update");
        await tx
          .update(schema.user)
          .set({ disabledAt: sql`now()` })
          .where(eq(schema.user.id, recipient.id));
      });
      expect((await res).statusCode).toBe(201);
      expect(await f.received()).toEqual({});
    },
  );

  it.each([
    ["the same sprint", false, "Only a planned sprint can be started"],
    ["two sprints", true, "Another sprint is already active"],
  ])("starting %s twice at once: one start, one notification each", async (_n, two, message) => {
    const first = await s.sprint();
    const second = two ? await s.sprint() : first;
    const hold = await holdProject();
    const start = (id: string) => f.call(f.owner, "POST", `/api/sprints/${id}/start`, s.dates);
    const a = start(first.id);
    await waitsForLock(ctx.db, a);
    const b = start(second.id);
    await waitsForLock(ctx.db, b, 2);
    // Le projet passe avant les comptes, comme partout ailleurs.
    expect(await freeAccounts([f.owner, f.ann, f.bob, f.cat])).toHaveLength(4);
    await hold.finish();
    const refused = [await a, await b].filter((r) => r.statusCode !== 200);
    expect(refused.map((r) => [r.statusCode, r.json().error.message])).toEqual([[409, message]]);
    expect(await f.received()).toEqual({
      ann: ["sprint_started"],
      bob: ["sprint_started"],
      cat: ["sprint_started"],
    });
  });

  it("marking takes the rows from the oldest", async () => {
    const task = await s.task(f.ann);
    await s.comment(f.bob, task.id);
    await s.comment(f.bob, task.id);
    const [oldest, newest] = (
      await ctx.db
        .select({ id: schema.notification.id })
        .from(schema.notification)
        .orderBy(asc(schema.notification.id))
    ).map((r) => r.id) as [number, number];
    const lock = (id: number) =>
      ctx.db.select().from(schema.notification).where(eq(schema.notification.id, id));
    const hold = await holdTx(ctx.db, (tx) => tx.execute(sql`${lock(oldest)} for update`));
    const res = f.call(f.ann, "POST", "/api/notifications/read", { upTo: newest });
    await waitsForLock(ctx.db, res);
    // Un second marquage, arrivé à la plus récente : l'ordre des ids évite l'interblocage.
    await hold.finish((tx) => tx.execute(sql`${lock(newest)} for update`));
    expect((await res).statusCode).toBe(204);
  });
});
