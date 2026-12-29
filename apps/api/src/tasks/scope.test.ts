import { schema } from "@sp/db";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadMembership, type Membership } from "../http/access";
import { createTestContext } from "../testing/context";
import { addMember, createUser, signIn } from "../testing/factories";
import { holdTx, waitsForLock } from "../testing/tx-hold";
import type { Tx } from "./done";
import {
  createSubtask,
  deleteTask,
  moveTaskBoard,
  moveTaskPlan,
  moveTaskToProject,
  updateTask,
} from "./service";

type Ctx = Awaited<ReturnType<typeof createTestContext>>;
type Id = { id: string };

/** Une écriture sur une tâche ne vaut que pour le projet où l'accès a été contrôlé. */
describe("task writes while the task changes projects", () => {
  let ctx: Ctx;
  let root: string;
  let rootId: string;
  let n = 0;

  beforeAll(async () => {
    ctx = await createTestContext();
    rootId = (await createUser(ctx, { email: "root@example.com", superAdmin: true })).id;
    root = await signIn(ctx.app, "root@example.com");
  });
  afterAll(() => ctx.close());

  const call = (
    cookie: string,
    method: "POST" | "PATCH" | "PUT" | "DELETE",
    url: string,
    payload?: object,
  ) => ctx.app.inject({ method, url, headers: { cookie }, payload });

  async function setup(seesTarget = false) {
    n += 1;
    const post = async (url: string, payload: object, cookie = root) => {
      const res = await call(cookie, "POST", url, payload);
      expect(res.statusCode).toBe(201);
      return res.json() as Id;
    };
    const ws = await post("/api/workspaces", {
      name: `W${n}`,
      ownerEmail: "root@example.com",
    });
    const web = await post(`/api/workspaces/${ws.id}/projects`, { name: "Web", key: "WEB" });
    const int = await post(`/api/workspaces/${ws.id}/projects`, { name: "Int", key: "INT" });
    const user = await createUser(ctx, { email: `m${n}@example.com` });
    await addMember(ctx, {
      workspaceId: ws.id,
      userId: user.id,
      roleKey: "editor",
      projectIds: seesTarget ? [web.id, int.id] : [web.id],
    });
    const cookie = await signIn(ctx.app, `m${n}@example.com`);
    const task = await post(`/api/projects/${web.id}/tasks`, { title: "before" });
    const comment = await post(`/api/tasks/${task.id}/comments`, { body: "before" }, cookie);
    const label = await post(`/api/workspaces/${ws.id}/labels`, { name: "bug", color: "red" });
    const field = await post(`/api/projects/${web.id}/fields`, { name: "Note", type: "text" });
    const state = async () => ({
      task: (await ctx.db.select().from(schema.task).where(eq(schema.task.id, task.id))).map(
        (t) => [t.title, t.assigneeId],
      ),
      comments: (
        await ctx.db.select().from(schema.comment).where(eq(schema.comment.taskId, task.id))
      ).map((c) => c.body),
      labels: await ctx.db
        .select()
        .from(schema.taskLabel)
        .where(eq(schema.taskLabel.taskId, task.id)),
      fields: await ctx.db
        .select()
        .from(schema.taskFieldValue)
        .where(eq(schema.taskFieldValue.taskId, task.id)),
      activity: (
        await ctx.db
          .select()
          .from(schema.taskActivity)
          .where(eq(schema.taskActivity.taskId, task.id))
      ).length,
    });
    /** Tient le projet comme une clôture de sprint ou un déplacement : le projet, puis la tâche. */
    const holdProject = () =>
      holdTx(ctx.db, (tx) =>
        tx.select().from(schema.project).where(eq(schema.project.id, web.id)).for("update"),
      );
    return { ws, web, cookie, user, int, task, comment, label, field, state, holdProject };
  }
  type Setup = Awaited<ReturnType<typeof setup>>;

  const writes: [string, (s: Setup) => ReturnType<typeof call>][] = [
    ["title", (s) => call(s.cookie, "PATCH", `/api/tasks/${s.task.id}`, { title: "after" })],
    [
      "assignee",
      (s) => call(s.cookie, "PATCH", `/api/tasks/${s.task.id}`, { assigneeId: s.user.id }),
    ],
    [
      "new comment",
      (s) => call(s.cookie, "POST", `/api/tasks/${s.task.id}/comments`, { body: "after" }),
    ],
    [
      "edited comment",
      (s) =>
        call(s.cookie, "PATCH", `/api/tasks/${s.task.id}/comments/${s.comment.id}`, {
          body: "after",
        }),
    ],
    [
      "deleted comment",
      (s) => call(s.cookie, "DELETE", `/api/tasks/${s.task.id}/comments/${s.comment.id}`),
    ],
    [
      "labels",
      (s) => call(s.cookie, "PUT", `/api/tasks/${s.task.id}/labels`, { labelIds: [s.label.id] }),
    ],
    [
      "field value",
      (s) =>
        call(s.cookie, "PUT", `/api/tasks/${s.task.id}/fields/${s.field.id}`, { value: "after" }),
    ],
  ];

  it.each(writes)("%s: 404 and nothing written once out of reach", async (_name, write) => {
    const s = await setup();
    const before = await s.state();
    const hold = await s.holdProject();
    const res = write(s);
    await waitsForLock(ctx.db, res);
    await hold.finish((tx) =>
      tx.update(schema.task).set({ projectId: s.int.id }).where(eq(schema.task.id, s.task.id)),
    );
    expect((await res).statusCode).toBe(404);
    expect(await s.state()).toEqual(before);
  });

  it.each(writes)("%s: 409 when the task moved to another visible project", async (_n, write) => {
    const s = await setup(true);
    const before = await s.state();
    const hold = await s.holdProject();
    const res = write(s);
    await waitsForLock(ctx.db, res);
    await hold.finish((tx) =>
      tx.update(schema.task).set({ projectId: s.int.id }).where(eq(schema.task.id, s.task.id)),
    );
    expect((await res).statusCode).toBe(409);
    expect((await res).json().error.message).toBe("Task changed projects; retry");
    expect(await s.state()).toEqual(before);
  });

  it.each(writes)(
    "%s: succeeds after a write that takes the project, then the task",
    async (_name, write) => {
      const s = await setup();
      const before = await s.state();
      const hold = await s.holdProject();
      const res = write(s);
      await waitsForLock(ctx.db, res);
      await hold.finish((tx) =>
        tx.update(schema.task).set({ boardRank: "a5" }).where(eq(schema.task.id, s.task.id)),
      );
      expect((await res).statusCode).toBeLessThan(300);
      expect(await s.state()).not.toEqual(before);
    },
  );

  it("lets two comments of one project proceed together", async () => {
    const s = await setup();
    const { id: otherId } = (
      await call(root, "POST", `/api/projects/${s.web.id}/tasks`, { title: "other" })
    ).json() as Id;
    const hold = await holdTx(ctx.db, (tx) =>
      tx.select().from(schema.project).where(eq(schema.project.id, s.web.id)).for("key share"),
    );
    // Un commentaire en cours sur une autre tâche du projet (projet, puis tâche) n'arrête pas celui-ci.
    const other = await holdTx(ctx.db, (tx) =>
      tx.select().from(schema.task).where(eq(schema.task.id, otherId)).for("update"),
    );
    const res = await call(s.cookie, "POST", `/api/tasks/${s.task.id}/comments`, { body: "two" });
    expect(res.statusCode).toBe(201);
    await other.finish();
    await hold.finish();
  });

  it.each([
    [404, "out of reach", false, "Task not found"],
    [409, "to another visible project", true, "Task changed projects; retry"],
  ])("delete: %i when the task moves %s meanwhile", async (status, _where, seesTarget, message) => {
    const s = await setup(seesTarget);
    const own = (
      await call(s.cookie, "POST", `/api/projects/${s.web.id}/tasks`, { title: "mine" })
    ).json() as Id;
    const hold = await s.holdProject();
    const res = call(s.cookie, "DELETE", `/api/tasks/${own.id}`);
    await waitsForLock(ctx.db, res);
    await hold.finish((tx) =>
      tx.update(schema.task).set({ projectId: s.int.id }).where(eq(schema.task.id, own.id)),
    );
    expect((await res).statusCode).toBe(status);
    expect((await res).json().error.message).toBe(message);
    const left = await ctx.db.select().from(schema.task).where(eq(schema.task.id, own.id));
    expect(left).toHaveLength(1);
  });

  /** La tâche a quitté la portée de l'acteur entre le contrôle de la route et le service. */
  describe("already out of reach when the service reads it", () => {
    const calls: [string, (s: Setup, m: Membership) => Promise<unknown>][] = [
      ["empty update", (s, m) => updateTask(ctx.db, m, s.task.id, {})],
      ["update", (s, m) => updateTask(ctx.db, m, s.task.id, { title: "after" })],
      ["subtask", (s, m) => createSubtask(ctx.db, m, s.task.id, { title: "sub" })],
      ["move to project", (s, m) => moveTaskToProject(ctx.db, m, s.task.id, s.web.id)],
      ["plan", (s, m) => moveTaskPlan(ctx.db, m, s.task.id, { sprintId: null })],
      [
        "board",
        async (s, m) => {
          const [t] = await ctx.db.select().from(schema.task).where(eq(schema.task.id, s.task.id));
          return moveTaskBoard(ctx.db, m, s.task.id, {
            columnId: t?.columnId ?? "",
          });
        },
      ],
      ["delete", (s, m) => deleteTask(ctx.db, m, s.task.id)],
    ];
    it.each(calls)("%s: 404", async (_name, run) => {
      const s = await setup();
      const m = await loadMembership(ctx.db, s.user.id, s.ws.id);
      if (!m) throw new Error("no membership");
      await ctx.db
        .update(schema.task)
        .set({ projectId: s.int.id })
        .where(eq(schema.task.id, s.task.id));
      const before = await s.state();
      await expect(run(s, m)).rejects.toMatchObject({ status: 404 });
      expect(await s.state()).toEqual(before);
      const subtasks = await ctx.db
        .select()
        .from(schema.task)
        .where(eq(schema.task.parentId, s.task.id));
      expect(subtasks).toEqual([]);
    });

    it("delete: 404 too for a member who may only delete their own tasks", async () => {
      const s = await setup();
      const m = await loadMembership(ctx.db, s.user.id, s.ws.id);
      if (!m) throw new Error("no membership");
      await ctx.db
        .update(schema.task)
        .set({ projectId: s.int.id })
        .where(eq(schema.task.id, s.task.id));
      const own = { ...m, grants: { ...m.grants, "task.delete": "own" as const } };
      await expect(deleteTask(ctx.db, own, s.task.id)).rejects.toMatchObject({ status: 404 });
    });
  });

  describe("assignee checked on the state that is written", () => {
    const holdWorkspace = (id: string) =>
      holdTx(ctx.db, (tx) =>
        tx.select().from(schema.workspace).where(eq(schema.workspace.id, id)).for("no key update"),
      );
    type Assign = (s: Setup, as?: string, assigneeId?: string) => ReturnType<typeof call>;
    const assigns: [string, Assign][] = [
      [
        "update",
        (s, as = root, assigneeId = s.user.id) =>
          call(as, "PATCH", `/api/tasks/${s.task.id}`, { assigneeId }),
      ],
      [
        "task",
        (s, as = root, assigneeId = s.user.id) =>
          call(as, "POST", `/api/projects/${s.web.id}/tasks`, { title: "new", assigneeId }),
      ],
      [
        "subtask",
        (s, as = root, assigneeId = s.user.id) =>
          call(as, "POST", `/api/tasks/${s.task.id}/subtasks`, { title: "new", assigneeId }),
      ],
    ];
    it.each(assigns)("%s: refuses a member removed meanwhile", async (_name, assign) => {
      const s = await setup();
      const hold = await holdWorkspace(s.ws.id);
      const res = assign(s);
      await waitsForLock(ctx.db, res);
      await hold.finish((tx) =>
        tx.delete(schema.workspaceMember).where(eq(schema.workspaceMember.userId, s.user.id)),
      );
      expect((await res).statusCode).toBe(400);
      const assigned = await ctx.db
        .select()
        .from(schema.task)
        .where(eq(schema.task.assigneeId, s.user.id));
      expect(assigned).toEqual([]);
    });

    describe.each(assigns)("%s: the actor's rights are read again", (name, assign) => {
      const memberOf = (s: Setup) =>
        and(
          eq(schema.workspaceMember.workspaceId, s.ws.id),
          eq(schema.workspaceMember.userId, s.user.id),
        );
      const losses: [string, number, (tx: Tx, s: Setup) => Promise<unknown>][] = [
        ["membership", 404, (tx, s) => tx.delete(schema.workspaceMember).where(memberOf(s))],
        [
          "project",
          404,
          (tx, s) =>
            tx
              .delete(schema.workspaceMemberProject)
              .where(eq(schema.workspaceMemberProject.projectId, s.web.id)),
        ],
        [
          "permission",
          403,
          async (tx, s) => {
            const [reader] = await tx
              .select()
              .from(schema.role)
              .where(and(eq(schema.role.workspaceId, s.ws.id), eq(schema.role.key, "reader")));
            await tx.update(schema.workspaceMember).set({ roleId: reader?.id }).where(memberOf(s));
          },
        ],
      ];
      it.each(losses)("lost %s: %i, nothing written", async (loss, status, lose) => {
        const s = await setup();
        const hold = await holdWorkspace(s.ws.id);
        const res = assign(s, s.cookie, rootId);
        await waitsForLock(ctx.db, res);
        await hold.finish((tx) => lose(tx, s));
        expect((await res).statusCode).toBe(status);
        if (status === 404) {
          const missing = name === "task" && loss === "project" ? "Project" : "Task";
          expect((await res).json().error.message).toBe(`${missing} not found`);
        }
        const tasks = await ctx.db
          .select({ title: schema.task.title, assigneeId: schema.task.assigneeId })
          .from(schema.task)
          .where(eq(schema.task.projectId, s.web.id));
        expect(tasks).toEqual([{ title: "before", assigneeId: null }]);
      });
    });

    it("a move does not give the task back to a member removed meanwhile", async () => {
      const s = await setup(true);
      const assigned = await call(root, "PATCH", `/api/tasks/${s.task.id}`, {
        assigneeId: s.user.id,
      });
      expect(assigned.statusCode).toBe(200);
      const hold = await holdWorkspace(s.ws.id);
      const res = call(root, "POST", `/api/tasks/${s.task.id}/move-project`, {
        projectId: s.int.id,
      });
      await waitsForLock(ctx.db, res);
      await hold.finish(async (tx) => {
        await tx.update(schema.task).set({ assigneeId: null }).where(eq(schema.task.id, s.task.id));
        await tx.delete(schema.workspaceMember).where(eq(schema.workspaceMember.userId, s.user.id));
      });
      expect((await res).statusCode).toBe(200);
      expect((await s.state()).task).toEqual([["before", null]]);
    });

    it.each(["web", "int"] as const)(
      "a move is refused once its author lost the %s project",
      async (lost) => {
        const s = await setup(true);
        const hold = await holdWorkspace(s.ws.id);
        const res = call(s.cookie, "POST", `/api/tasks/${s.task.id}/move-project`, {
          projectId: s.int.id,
        });
        await waitsForLock(ctx.db, res);
        await hold.finish((tx) =>
          tx
            .delete(schema.workspaceMemberProject)
            .where(eq(schema.workspaceMemberProject.projectId, s[lost].id)),
        );
        expect((await res).statusCode).toBe(404);
        expect((await res).json().error.message).toBe("Task not found");
        const [task] = await ctx.db.select().from(schema.task).where(eq(schema.task.id, s.task.id));
        expect(task?.projectId).toBe(s.web.id);
      },
    );

    it("without « assign », a member creates and edits, but gives no task", async () => {
      const s = await setup();
      await ctx.db
        .update(schema.role)
        .set({ grants: { "task.create_backlog": "all", "task.update": "all" } })
        .where(and(eq(schema.role.workspaceId, s.ws.id), eq(schema.role.key, "editor")));
      const create = (payload: object) =>
        call(s.cookie, "POST", `/api/projects/${s.web.id}/tasks`, payload);
      expect((await create({ title: "free" })).statusCode).toBe(201);
      expect((await create({ title: "given", assigneeId: rootId })).statusCode).toBe(403);
      const edit = (payload: object) => call(s.cookie, "PATCH", `/api/tasks/${s.task.id}`, payload);
      const add = (payload: object) =>
        call(s.cookie, "POST", `/api/tasks/${s.task.id}/subtasks`, payload);
      expect((await add({ title: "free" })).statusCode).toBe(201);
      expect((await add({ title: "given", assigneeId: rootId })).statusCode).toBe(403);
      expect((await edit({ title: "after" })).statusCode).toBe(200);
      expect((await edit({ assigneeId: rootId })).statusCode).toBe(403);
    });

    it.each([
      ["removal", "DELETE", undefined],
      ["narrower access", "PATCH", { projectAccess: { projectIds: [] } }],
    ] as const)(
      "%s of a member waits for the writers of their projects",
      async (_n, verb, body) => {
        const s = await setup();
        for (const title of ["a", "b"]) {
          const res = await call(root, "POST", `/api/projects/${s.web.id}/tasks`, {
            title,
            assigneeId: s.user.id,
          });
          expect(res.statusCode).toBe(201);
        }
        const hold = await s.holdProject();
        const res = call(root, verb, `/api/workspaces/${s.ws.id}/members/${s.user.id}`, body);
        await waitsForLock(ctx.db, res);
        // Un déplacement groupé écrit les tâches dans son propre ordre : sans attente, interblocage.
        await hold.finish((tx) =>
          tx.update(schema.task).set({ planRank: "a5" }).where(eq(schema.task.projectId, s.web.id)),
        );
        expect((await res).statusCode).toBe(204);
        const assigned = await ctx.db
          .select()
          .from(schema.task)
          .where(eq(schema.task.assigneeId, s.user.id));
        expect(assigned).toEqual([]);
      },
    );

    it("answers 409 when the task moved while the assignment waited", async () => {
      const s = await setup();
      const hold = await holdWorkspace(s.ws.id);
      const res = call(root, "PATCH", `/api/tasks/${s.task.id}`, { assigneeId: s.user.id });
      await waitsForLock(ctx.db, res);
      await hold.finish((tx) =>
        tx.update(schema.task).set({ projectId: s.int.id }).where(eq(schema.task.id, s.task.id)),
      );
      expect((await res).statusCode).toBe(409);
      expect((await res).json().error.message).toBe("Task changed projects; retry");
      expect((await s.state()).task).toEqual([["before", null]]);
    });
  });
});
