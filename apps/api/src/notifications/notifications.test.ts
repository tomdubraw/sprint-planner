import { schema } from "@sp/db";
import { asc, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createTestContext, type TestContext } from "../testing/context";
import { holdTx, waitsForLock } from "../testing/tx-hold";
import {
  type NotificationFixtures,
  type NotificationSetup,
  notificationFixtures,
  type Person,
} from "./test-helpers";

type Item = {
  id: number;
  type: string;
  createdAt: string;
  read: boolean;
  actor: { name: string | null; isSuperAdmin: boolean };
  projectId: string;
  projectName: string;
  task: { id: string; key: string; title: string; projectId: string } | null;
  sprint: { id: string; name: string } | null;
};
type Page = { items: Item[]; nextBefore: number | null };
type Detail = { unreadUpTo: number | null; assigneeId: string | null };
type Comment = { id: string; unread: boolean };

describe("notifications", () => {
  let ctx: TestContext;
  let f: NotificationFixtures;
  let s: NotificationSetup;

  beforeAll(async () => {
    ctx = await createTestContext();
    f = await notificationFixtures(ctx);
  });
  afterAll(() => ctx.close());
  beforeEach(async () => {
    s = await f.setup();
  });

  const list = (who: Person, before?: number) =>
    f.send<Page>(
      who,
      "GET",
      `/api/notifications${before === undefined ? "" : `?before=${before}`}`,
    );
  const items = async (who: Person) => (await list(who)).items;
  const count = async (who: Person) =>
    (await f.send<{ count: number }>(who, "GET", "/api/notifications/unread-count")).count;
  const read = (who: Person, body: object) => f.call(who, "POST", "/api/notifications/read", body);
  const detail = (who: Person, taskId: string) =>
    f.send<Detail>(who, "GET", `/api/tasks/${taskId}`);
  const comments = (who: Person, taskId: string) =>
    f.send<Comment[]>(who, "GET", `/api/tasks/${taskId}/comments`);
  /** Ids non lus, tous destinataires et projets confondus, lus en base. */
  const unreadIds = async () =>
    (
      await ctx.db
        .select({ id: schema.notification.id })
        .from(schema.notification)
        .where(sql`${schema.notification.readAt} is null`)
        .orderBy(asc(schema.notification.id))
    ).map((r) => r.id);
  /** Écrit `n` notifications de statut pour `who`, sans passer par l'API. */
  const add = (who: Person, taskId: string, n: number) =>
    ctx.db.insert(schema.notification).values(
      Array.from({ length: n }, () => ({
        userId: who.id,
        actorId: f.cat.id,
        projectId: s.web.id,
        taskId,
        type: "status_changed" as const,
      })),
    );

  describe("list", () => {
    it("says who did what, on which task or sprint, the most recent first", async () => {
      const task = await s.task(f.ann);
      const sprint = await s.sprint();
      await s.move(f.cat, task.id, s.doing.id);
      await s.start(f.owner, sprint.id);
      const res = await f.call(f.ann, "GET", "/api/notifications");
      const common = {
        id: expect.any(Number),
        createdAt: expect.stringMatching(/^\d{4}-.*Z$/),
        read: false,
        workspaceId: s.ws.id,
        workspaceName: "Atelier",
        projectId: s.web.id,
        projectName: "web",
      };
      expect(res.json()).toEqual({
        items: [
          {
            ...common,
            type: "sprint_started",
            actor: { name: "owner", isSuperAdmin: false },
            task: null,
            sprint: { id: sprint.id, name: "Sprint 1" },
            data: {},
          },
          {
            ...common,
            type: "status_changed",
            actor: { name: "cat", isSuperAdmin: false },
            task: { id: task.id, key: "WEB-1", title: "Page", projectId: s.web.id },
            sprint: null,
            data: { from: "À faire", to: "En cours" },
          },
        ],
        nextBefore: null,
      });
      expect(res.body).not.toContain("@example.com");
    });

    it("keeps read notifications, marked as such", async () => {
      const task = await s.task(f.ann);
      await s.comment(f.cat, task.id);
      const [item] = await items(f.ann);
      expect((await read(f.ann, { id: item?.id })).statusCode).toBe(204);
      expect((await items(f.ann)).map((i) => [i.id, i.read])).toEqual([[item?.id, true]]);
      expect(await count(f.ann)).toBe(0);
    });

    it("pages by 30, without skipping or repeating when others arrive", async () => {
      const task = await s.task(f.ann);
      await add(f.ann, task.id, 60);
      const all = await unreadIds();
      const first = await list(f.ann);
      expect(first.items).toHaveLength(30);
      expect(first.nextBefore).toBe(first.items.at(-1)?.id);
      await add(f.ann, task.id, 3);
      const second = await list(f.ann, first.nextBefore as number);
      expect([...first.items, ...second.items].map((i) => i.id)).toEqual(all.reverse());
      expect(second.nextBefore).toBeNull();
    });

    it("counts up to 100", async () => {
      const task = await s.task(f.ann);
      await add(f.ann, task.id, 99);
      expect(await count(f.ann)).toBe(99);
      await add(f.ann, task.id, 2);
      expect(await count(f.ann)).toBe(100);
    });

    it("does not name an actor from outside the workspace, or who left it", async () => {
      const task = await s.task(f.ann);
      await s.comment(f.root, task.id);
      await s.comment(f.cat, task.id);
      const actors = async () => (await items(f.ann)).map((i) => i.actor);
      const outside = { name: null, isSuperAdmin: true };
      expect(await actors()).toEqual([{ name: "cat", isSuperAdmin: false }, outside]);
      await s.remove(f.cat);
      expect(await actors()).toEqual([{ name: null, isSuperAdmin: false }, outside]);
    });

    it("keeps the events of a project archived since", async () => {
      const task = await s.task(f.ann);
      await s.comment(f.cat, task.id);
      await f.send(f.owner, "POST", `/api/projects/${s.web.id}/archive`);
      expect(await items(f.ann)).toHaveLength(1);
      expect(await count(f.ann)).toBe(1);
    });
  });

  describe("deleting what a notification is about deletes it", () => {
    it.each(["comment", "task", "project"])("%s", async (what) => {
      const task = await s.task(f.ann);
      const comment = await s.comment(f.cat, task.id);
      expect(await items(f.ann)).toHaveLength(1);
      const url = {
        comment: `/api/tasks/${task.id}/comments/${comment.id}`,
        task: `/api/tasks/${task.id}`,
        project: `/api/projects/${s.web.id}`,
      }[what] as string;
      await f.send(f.owner, "DELETE", url);
      expect(await unreadIds()).toEqual([]);
    });

    it("sprint", async () => {
      const { id } = await s.sprint();
      await s.start(f.owner, id);
      expect(await items(f.ann)).toHaveLength(1);
      await ctx.db.delete(schema.sprint).where(eq(schema.sprint.id, id));
      expect(await unreadIds()).toEqual([]);
    });
  });

  describe("access is read again", () => {
    it.each([
      ["limited to another project", () => s.limit(f.ann, [s.int.id])],
      ["removed from the workspace", () => s.remove(f.ann)],
    ])("%s: nothing listed, counted or marked", async (_name, withdraw) => {
      const task = await s.task(f.ann);
      await s.comment(f.cat, task.id);
      await s.start(f.owner, (await s.sprint()).id);
      const mine = (await items(f.ann)).map((i) => i.id);
      expect(mine).toHaveLength(2);
      const before = await unreadIds();
      await withdraw();
      expect(await items(f.ann)).toEqual([]);
      expect(await count(f.ann)).toBe(0);
      expect((await read(f.ann, { upTo: mine[0] })).statusCode).toBe(204);
      expect((await read(f.ann, { id: mine[0] })).statusCode).toBe(204);
      expect(await unreadIds()).toEqual(before);
    });

    it("a task moved to a hidden project takes its events along", async () => {
      await s.limit(f.ann, [s.web.id]);
      const task = await s.task(f.owner, { assigneeId: f.ann.id });
      const comment = await s.comment(f.cat, task.id);
      const [mine] = await items(f.ann);
      const before = await unreadIds();
      await s.moveToProject(f.owner, task.id, s.int.id);
      expect(await items(f.ann)).toEqual([]);
      expect(await count(f.ann)).toBe(0);
      expect((await read(f.ann, { upTo: mine?.id })).statusCode).toBe(204);
      expect((await read(f.ann, { id: mine?.id })).statusCode).toBe(204);
      const taskId = task.id;
      expect((await read(f.ann, { taskId, upTo: mine?.id })).statusCode).toBe(204);
      expect((await read(f.ann, { taskId, commentIds: [comment.id] })).statusCode).toBe(204);
      expect(await unreadIds()).toEqual(before);
    });

    it("the events of a hidden project stay hidden once the task is in a visible one", async () => {
      const task = await s.task(f.ann, {}, s.int.id);
      await f.send(f.cat, "PATCH", `/api/tasks/${task.id}`, { assigneeId: f.bob.id });
      await s.comment(f.cat, task.id);
      await f.send(f.cat, "PATCH", `/api/tasks/${task.id}`, { assigneeId: f.ann.id });
      expect(await count(f.ann)).toBe(2);
      await s.limit(f.ann, [s.web.id]);
      await s.moveToProject(f.owner, task.id, s.web.id);
      expect(await items(f.ann)).toEqual([]);
      expect(await count(f.ann)).toBe(0);
      expect((await detail(f.ann, task.id)).unreadUpTo).toBeNull();
      expect((await comments(f.ann, task.id)).map((c) => c.unread)).toEqual([false]);
      // Les mêmes, pour `bob` qui voit les deux projets.
      expect((await detail(f.bob, task.id)).unreadUpTo).toEqual(expect.any(Number));
      expect((await comments(f.bob, task.id)).map((c) => c.unread)).toEqual([true]);
    });

    it("a task moved between two visible projects keeps its event, and says where it is", async () => {
      const task = await s.task(f.ann);
      await s.comment(f.cat, task.id);
      await s.moveToProject(f.owner, task.id, s.int.id);
      expect(await items(f.ann)).toMatchObject([
        {
          projectId: s.web.id,
          projectName: "web",
          task: { id: task.id, key: "INT-1", projectId: s.int.id },
        },
      ]);
    });
  });

  describe("marking", () => {
    it("ignores an unknown id and someone else's", async () => {
      const task = await s.task(f.ann, { assigneeId: f.bob.id });
      await s.comment(f.cat, task.id);
      const [theirs] = await items(f.bob);
      const before = await unreadIds();
      expect((await read(f.ann, { id: theirs?.id })).statusCode).toBe(204);
      expect((await read(f.ann, { id: 999_999_999 })).statusCode).toBe(204);
      expect(await unreadIds()).toEqual(before);
    });

    it("up to an id leaves the later ones, and other people's", async () => {
      const task = await s.task(f.ann);
      await add(f.ann, task.id, 2);
      await add(f.bob, task.id, 1);
      await add(f.ann, task.id, 1);
      const [first, second, bobs, later] = await unreadIds();
      expect((await read(f.ann, { upTo: second })).statusCode).toBe(204);
      expect(await unreadIds()).toEqual([bobs, later]);
      expect((await items(f.ann)).filter((i) => i.read).map((i) => i.id)).toEqual([second, first]);
    });

    it("does not move the date of a notification already read", async () => {
      const task = await s.task(f.ann);
      await add(f.ann, task.id, 1);
      const [id] = await unreadIds();
      await read(f.ann, { id });
      const old = "2026-01-01 00:00:00";
      await ctx.db.execute(sql`update notification set read_at = ${old}`);
      await read(f.ann, { upTo: id });
      const { rows } = await ctx.db.execute(sql`select read_at::text as at from notification`);
      expect(rows).toEqual([{ at: old }]);
    });

    it("a task leaves its comments and the other tasks", async () => {
      const [task, other] = [await s.task(f.ann), await s.task(f.ann)];
      await s.move(f.cat, other.id, s.doing.id);
      await s.move(f.cat, task.id, s.doing.id);
      await s.comment(f.cat, task.id);
      await s.move(f.cat, task.id, s.todo.id);
      const [elsewhere, shown, comment, later] = await unreadIds();
      expect((await read(f.ann, { taskId: task.id, upTo: shown })).statusCode).toBe(204);
      expect(await unreadIds()).toEqual([elsewhere, comment, later]);
      expect((await read(f.ann, { taskId: task.id, upTo: later })).statusCode).toBe(204);
      expect(await unreadIds()).toEqual([elsewhere, comment]);
    });

    it("comments: only those listed, and of that task", async () => {
      const [task, other] = [await s.task(f.ann), await s.task(f.ann)];
      const shown = await s.comment(f.cat, task.id);
      await s.comment(f.cat, task.id);
      const elsewhere = await s.comment(f.cat, other.id);
      const [, unlisted, foreign] = await unreadIds();
      const commentIds = [shown.id, elsewhere.id, "unknown"];
      expect((await read(f.ann, { taskId: task.id, commentIds })).statusCode).toBe(204);
      expect(await unreadIds()).toEqual([unlisted, foreign]);
      expect((await comments(f.ann, task.id)).map((c) => c.unread)).toEqual([false, true]);
    });

    it.each([
      ["nothing", {}],
      ["two targets", { id: 1, upTo: 1 }],
      ["a task alone", { taskId: "t" }],
      ["comments without their task", { commentIds: ["c"] }],
      ["no comment", { taskId: "t", commentIds: [] }],
      ["too many comments", { taskId: "t", commentIds: Array(1001).fill("c") }],
      ["comments and an id", { taskId: "t", commentIds: ["c"], upTo: 1 }],
      ["an id of a task", { taskId: "t", id: 1 }],
      ["an id that is not a positive integer", { id: 0 }],
      ["an id as text", { upTo: "1" }],
    ])("refuses %s", async (_name, body) => {
      const res = await read(f.ann, body);
      expect([res.statusCode, res.json().error.code]).toEqual([400, "VALIDATION"]);
    });
  });

  describe("what the task page may mark", () => {
    it("unreadUpTo: the caller's newest unread event of the task, comments excluded", async () => {
      const [task, other] = [await s.task(f.ann), await s.task(f.ann)];
      expect((await detail(f.ann, task.id)).unreadUpTo).toBeNull();
      await s.move(f.cat, task.id, s.doing.id);
      await s.move(f.cat, task.id, s.todo.id);
      await s.comment(f.cat, task.id);
      await s.move(f.cat, other.id, s.doing.id);
      const [, newest] = await unreadIds();
      expect((await detail(f.ann, task.id)).unreadUpTo).toBe(newest);
      const byNumber = `/api/projects/${s.web.id}/tasks/by-number/1`;
      expect((await f.send<Detail>(f.ann, "GET", byNumber)).unreadUpTo).toBe(newest);
      expect((await detail(f.bob, task.id)).unreadUpTo).toBeNull();
      expect((await f.send<Detail>(f.bob, "GET", byNumber)).unreadUpTo).toBeNull();
      await read(f.ann, { taskId: task.id, upTo: newest });
      expect((await detail(f.ann, task.id)).unreadUpTo).toBeNull();
    });

    it("unread: the comments the caller has not read", async () => {
      const task = await s.task(f.ann);
      await s.comment(f.cat, task.id);
      await s.comment(f.ann, task.id);
      const unread = async (who: Person) => (await comments(who, task.id)).map((c) => c.unread);
      expect(await unread(f.ann)).toEqual([true, false]);
      expect(await unread(f.cat)).toEqual([false, true]);
      expect(await unread(f.bob)).toEqual([false, false]);
    });

    it.each([
      ["by id", (id: string) => `/api/tasks/${id}`],
      ["by number", () => `/api/projects/${s.web.id}/tasks/by-number/1`],
    ])("a task read %s holds every change unreadUpTo names", async (_name, url) => {
      const task = await s.task(f.owner);
      const hold = await holdTx(ctx.db, (tx) =>
        tx.execute(sql`lock table ${schema.notification} in access exclusive mode`),
      );
      const res = f.call(f.ann, "GET", url(task.id));
      await waitsForLock(ctx.db, res);
      await hold.finish(async (tx) => {
        await tx
          .update(schema.task)
          .set({ assigneeId: f.ann.id })
          .where(eq(schema.task.id, task.id));
        await tx.insert(schema.notification).values({
          userId: f.ann.id,
          actorId: f.cat.id,
          projectId: s.web.id,
          taskId: task.id,
          type: "assigned",
        });
      });
      const [id] = await unreadIds();
      expect((await res).json()).toMatchObject({ unreadUpTo: id, assigneeId: f.ann.id });
    });
  });

  describe("session", () => {
    const routes: [string, "GET" | "POST", string, object | undefined][] = [
      ["list", "GET", "/api/notifications", undefined],
      ["count", "GET", "/api/notifications/unread-count", undefined],
      ["mark", "POST", "/api/notifications/read", { upTo: 1 }],
    ];
    it.each(routes)("%s: 401 without one", async (_name, method, url, payload) => {
      const res = await ctx.app.inject({ method, url, payload });
      expect([res.statusCode, res.json().error.code]).toEqual([401, "UNAUTHENTICATED"]);
    });

    it.each(routes)("%s: does not extend it", async (_name, method, url, payload) => {
      // Assez proche pour que toute lecture ordinaire la prolonge.
      const soon = new Date(Date.now() + 3_600_000);
      const mine = eq(schema.session.userId, f.ann.id);
      await ctx.db.update(schema.session).set({ expiresAt: soon }).where(mine);
      const res = await f.call(f.ann, method, url, payload);
      expect(res.statusCode).toBeLessThan(300);
      const sessions = await ctx.db.select().from(schema.session).where(mine);
      expect(sessions.map((r) => r.expiresAt)).toEqual([soon]);
    });
  });
});
