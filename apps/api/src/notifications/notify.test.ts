import { type Db, schema } from "@sp/db";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { loadMembership } from "../http/access";
import { updateTask } from "../tasks/service";
import { createTestContext, type TestContext } from "../testing/context";
import {
  type NotificationFixtures,
  type NotificationSetup,
  notificationFixtures,
} from "./test-helpers";

describe("who is notified", () => {
  let ctx: TestContext;
  let f: NotificationFixtures;
  let s: NotificationSetup;
  /** Tâche d'`ann`, assignée à `bob`. */
  let task: { id: string };

  beforeAll(async () => {
    ctx = await createTestContext();
    f = await notificationFixtures(ctx);
  });
  afterAll(() => ctx.close());
  beforeEach(async () => {
    s = await f.setup();
    task = await s.task(f.ann, { assigneeId: f.bob.id });
    await f.forget();
  });

  const assign = (assigneeId: string | null, more: object = {}) =>
    f.send(f.owner, "PATCH", `/api/tasks/${task.id}`, { assigneeId, ...more });

  type Case = [string, () => Promise<unknown>, Record<string, string[]>];
  const toAuthorAndAssignee = (type: string) => ({ ann: [type], bob: [type] });
  const toMembers = (type: string) => ({ ann: [type], bob: [type], cat: [type] });

  const events: Case[] = [
    [
      "a task created with an assignee",
      () => s.task(f.owner, { assigneeId: f.cat.id }),
      { cat: ["assigned"] },
    ],
    [
      "a subtask created with an assignee",
      () =>
        f.send(f.owner, "POST", `/api/tasks/${task.id}/subtasks`, {
          title: "sub",
          assigneeId: f.cat.id,
        }),
      { cat: ["assigned"] },
    ],
    ["an assignment", () => assign(f.cat.id), { cat: ["assigned"] }],
    ["a comment", () => s.comment(f.cat, task.id), toAuthorAndAssignee("commented")],
    [
      "a comment after someone else's",
      async () => {
        await s.comment(f.cat, task.id);
        await s.comment(f.cat, task.id);
        await f.forget();
        await s.comment(f.owner, task.id);
      },
      { ...toAuthorAndAssignee("commented"), cat: ["commented"] },
    ],
    [
      "a change of status",
      () => s.move(f.cat, task.id, s.doing.id),
      toAuthorAndAssignee("status_changed"),
    ],
    [
      "a sprint started",
      async () => s.start(f.owner, (await s.sprint()).id),
      toMembers("sprint_started"),
    ],
    [
      "a sprint closed, its open tasks carried over",
      async () => {
        const sprint = await s.sprint();
        await f.send(f.owner, "POST", `/api/tasks/${task.id}/move-plan`, { sprintId: sprint.id });
        await s.start(f.owner, sprint.id);
        await f.forget();
        await s.close(f.owner, sprint.id);
      },
      toMembers("sprint_closed"),
    ],
  ];

  const once: Case[] = [
    [
      "an author who is also the assignee, for a comment",
      async () => {
        const own = await s.task(f.ann, { assigneeId: f.ann.id });
        await s.comment(f.ann, own.id);
        await s.comment(f.owner, own.id);
      },
      { ann: ["commented"] },
    ],
    [
      "an author who is also the assignee, for a change of status",
      async () => {
        const own = await s.task(f.ann, { assigneeId: f.ann.id });
        await s.move(f.owner, own.id, s.doing.id);
      },
      { ann: ["status_changed"] },
    ],
  ];

  const silent: Case[] = [
    ["a task created without assignee", () => s.task(f.owner), {}],
    ["one's own assignment", () => s.task(f.cat, { assigneeId: f.cat.id }), {}],
    [
      "taking a task",
      () => f.send(f.cat, "PATCH", `/api/tasks/${task.id}`, { assigneeId: f.cat.id }),
      {},
    ],
    ["the same assignee again", () => assign(f.bob.id, { title: "Autre" }), {}],
    ["unassigning", () => assign(null), {}],
    ["one's own comment", () => s.comment(f.bob, task.id), { ann: ["commented"] }],
    [
      "one's own change of status",
      () => s.move(f.ann, task.id, s.doing.id),
      { bob: ["status_changed"] },
    ],
    [
      "a card dropped in its own column",
      async () => {
        const other = await s.task(f.ann);
        await f.send(f.cat, "POST", `/api/tasks/${task.id}/move-board`, {
          columnId: s.todo.id,
          afterTaskId: other.id,
        });
      },
      {},
    ],
    [
      "a column deleted",
      () => f.send(f.owner, "DELETE", `/api/columns/${s.todo.id}?moveTo=${s.doing.id}`),
      {},
    ],
    [
      "a comment edited",
      async () => {
        const { id } = await s.comment(f.cat, task.id);
        await f.forget();
        await f.send(f.cat, "PATCH", `/api/tasks/${task.id}/comments/${id}`, { body: "Autre" });
      },
      {},
    ],
    ["a task moved to another project", () => s.moveToProject(f.owner, task.id, s.int.id), {}],
  ];

  const excluded: Case[] = [
    [
      "a disabled account",
      async () => {
        const off = await f.person("off");
        await s.join(off);
        const theirs = await s.task(off, { assigneeId: off.id });
        await ctx.db
          .update(schema.user)
          .set({ disabledAt: new Date() })
          .where(eq(schema.user.id, off.id));
        await s.comment(f.cat, theirs.id);
        await s.move(f.cat, theirs.id, s.doing.id);
        await s.start(f.owner, (await s.sprint()).id);
      },
      toMembers("sprint_started"),
    ],
    [
      "a member who lost the project",
      async () => {
        await s.limit(f.ann, [s.int.id]);
        await s.comment(f.cat, task.id);
      },
      { bob: ["commented"] },
    ],
    [
      "a removed member",
      async () => {
        await s.remove(f.ann);
        await s.move(f.cat, task.id, s.doing.id);
      },
      { bob: ["status_changed"] },
    ],
    [
      "a super-admin outside the workspace",
      async () => {
        const theirs = await s.task(f.root, { assigneeId: f.bob.id });
        await f.forget();
        await s.comment(f.root, theirs.id);
        await s.comment(f.cat, theirs.id);
      },
      { bob: ["commented", "commented"] },
    ],
    // `ann` voit tous les projets et l'acteur est super-admin : aucun des deux ne vaut pour `lim`.
    [
      "a limited member, sprint started by a super-admin",
      async () => s.start(f.root, (await s.sprint()).id),
      { ...toMembers("sprint_started"), owner: ["sprint_started"] },
    ],
    [
      "a limited member who commented before, comment by a super-admin",
      async () => {
        await s.limit(f.cat, [s.web.id]);
        await s.comment(f.cat, task.id);
        await s.limit(f.cat, [s.int.id]);
        await f.forget();
        await s.comment(f.root, task.id);
      },
      toAuthorAndAssignee("commented"),
    ],
  ];

  describe("notifies the people concerned", () => {
    it.each(events)("%s", async (_name, act, expected) => {
      await act();
      expect(await f.received()).toEqual(expected);
    });
  });
  describe("notifies once", () => {
    it.each(once)("%s", async (_name, act, expected) => {
      await act();
      expect(await f.received()).toEqual(expected);
    });
  });
  describe("does not notify for", () => {
    it.each(silent)("%s", async (_name, act, expected) => {
      await act();
      expect(await f.received()).toEqual(expected);
    });
  });
  describe("never notifies", () => {
    it.each(excluded)("%s", async (_name, act, expected) => {
      await act();
      expect(await f.received()).toEqual(expected);
    });
  });

  it("a super-admin member limited to another project is notified, as they see everything", async () => {
    const boss = await f.person("boss", true);
    await s.join(boss, [s.int.id]);
    await s.start(f.owner, (await s.sprint()).id);
    expect(await f.received()).toEqual({
      ...toMembers("sprint_started"),
      boss: ["sprint_started"],
    });
  });

  it("a notification that cannot be written undoes the action", async () => {
    const saved = async () => [
      await ctx.db.select().from(schema.task).where(eq(schema.task.id, task.id)),
      await ctx.db
        .select()
        .from(schema.taskActivity)
        .where(eq(schema.taskActivity.taskId, task.id)),
    ];
    const before = await saved();
    await ctx.db.execute(sql`
      alter table notification add constraint refuse check (type <> 'assigned') not valid`);
    const assign = () =>
      f.call(f.owner, "PATCH", `/api/tasks/${task.id}`, { assigneeId: f.cat.id });
    try {
      expect((await assign()).statusCode).toBe(500);
      expect(await saved()).toEqual(before);
      expect(await f.received()).toEqual({});
    } finally {
      await ctx.db.execute(sql`alter table notification drop constraint refuse`);
    }
    expect((await assign()).statusCode).toBe(200);
  });

  it("an action rolled back leaves no notification", async () => {
    const m = await loadMembership(ctx.db, f.owner.id, s.ws.id);
    if (!m) throw new Error("no membership");
    await expect(
      ctx.db.transaction(async (tx) => {
        await updateTask(tx as unknown as Db, m, task.id, { assigneeId: f.cat.id });
        throw new Error("rolled back");
      }),
    ).rejects.toThrow("rolled back");
    expect(await f.received()).toEqual({});
    await updateTask(ctx.db, m, task.id, { assigneeId: f.cat.id });
    expect(await f.received()).toEqual({ cat: ["assigned"] });
  });
});
