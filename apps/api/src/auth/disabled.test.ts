import { schema } from "@sp/db";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestContext } from "../testing/context";
import { addMember, createUser, signIn, TEST_PASSWORD } from "../testing/factories";
import { holdTx, waitsForLock } from "../testing/tx-hold";

type Ctx = Awaited<ReturnType<typeof createTestContext>>;
type Task = { id: string; assigneeId: string | null; title: string };
type Col = { id: string; isDone: boolean };

describe("disabled accounts", () => {
  let ctx: Ctx;
  let root: string;
  let n = 0;

  beforeAll(async () => {
    ctx = await createTestContext();
    await createUser(ctx, { email: "root@example.com", superAdmin: true });
    root = await signIn(ctx.app, "root@example.com");
  });
  afterAll(() => ctx.close());

  const call = (
    cookie: string | undefined,
    method: "GET" | "POST" | "PATCH" | "DELETE",
    url: string,
    payload?: object,
  ) => ctx.app.inject({ method, url, headers: cookie ? { cookie } : {}, payload });
  const setDisabled = (userId: string, disabled: boolean) =>
    call(root, "PATCH", `/api/admin/users/${userId}`, { disabled });
  const signInRaw = (email: string, password: string) =>
    call(undefined, "POST", "/api/auth/sign-in/email", { email, password });

  async function setup() {
    n++;
    const ownerEmail = `d-owner${n}@example.com`;
    const owner = await createUser(ctx, { email: ownerEmail });
    const ws = (
      await call(root, "POST", "/api/workspaces", { name: `DWS ${n}`, ownerEmail })
    ).json().id as string;
    const cookie = await signIn(ctx.app, ownerEmail);
    const project = async (key: string) =>
      (await call(cookie, "POST", `/api/workspaces/${ws}/projects`, { name: key, key })).json() as {
        id: string;
      };
    const web = await project("WEB");
    const int = await project("INT");
    const member = async (roleKey = "editor", projectIds: string[] | null = null) => {
      n++;
      const email = `d-m${n}@example.com`;
      const user = await createUser(ctx, { email });
      await addMember(ctx, { workspaceId: ws, userId: user.id, roleKey, projectIds });
      return { email, user, cookie: await signIn(ctx.app, email) };
    };
    const task = async (projectId: string, body: object = { title: "T" }) =>
      call(cookie, "POST", `/api/projects/${projectId}/tasks`, body);
    return { owner, ownerEmail, ws, cookie, web, int, member, task };
  }

  describe("sessions and sign-in", () => {
    it("deletes sessions: the old cookie gets 401 on /api/me", async () => {
      const s = await setup();
      const m = await s.member();
      expect((await call(m.cookie, "GET", "/api/me")).statusCode).toBe(200);
      expect((await setDisabled(m.user.id, true)).statusCode).toBe(200);
      expect((await call(m.cookie, "GET", "/api/me")).statusCode).toBe(401);
      const rows = await ctx.db
        .select()
        .from(schema.session)
        .where(eq(schema.session.userId, m.user.id));
      expect(rows).toEqual([]);
    });

    it("right password: 403 ACCOUNT_DISABLED without a session; wrong password: the usual answer", async () => {
      const s = await setup();
      const m = await s.member();
      const usual = await signInRaw(m.email, "wrong-password");
      await setDisabled(m.user.id, true);

      const right = await signInRaw(m.email, TEST_PASSWORD);
      expect(right.statusCode).toBe(403);
      expect(right.json().code).toBe("ACCOUNT_DISABLED");
      expect(right.json().message).toBe("Account disabled");
      expect(right.headers["set-cookie"]).toBeUndefined();

      const wrong = await signInRaw(m.email, "wrong-password");
      expect(usual.statusCode).toBe(401);
      expect(wrong.statusCode).toBe(usual.statusCode);
      expect(wrong.json()).toEqual(usual.json());
      const sessions = await ctx.db
        .select()
        .from(schema.session)
        .where(eq(schema.session.userId, m.user.id));
      expect(sessions).toEqual([]);
    });

    it("a sign-in racing the disabling leaves no session and gets 403 ACCOUNT_DISABLED", async () => {
      const s = await setup();
      const m = await s.member();
      await ctx.db.delete(schema.session).where(eq(schema.session.userId, m.user.id));
      // La désactivation tient le verrou de la ligne `user` : l'insertion de la session (clé
      // étrangère) attend, après que `before` a lu un compte encore actif.
      const gate = await holdTx(ctx.db, (tx) =>
        tx
          .select({ id: schema.user.id })
          .from(schema.user)
          .where(eq(schema.user.id, m.user.id))
          .for("update"),
      );
      const attempt = signInRaw(m.email, TEST_PASSWORD);
      await waitsForLock(ctx.db, attempt);
      await gate.finish(async (tx) => {
        await tx
          .update(schema.user)
          .set({ disabledAt: new Date() })
          .where(eq(schema.user.id, m.user.id));
        await tx.delete(schema.session).where(eq(schema.session.userId, m.user.id));
      });
      const res = await attempt;
      expect(res.statusCode).toBe(403);
      expect(res.json().code).toBe("ACCOUNT_DISABLED");
      expect(res.headers["set-cookie"]).toBeUndefined();
      const rows = await ctx.db
        .select()
        .from(schema.session)
        .where(eq(schema.session.userId, m.user.id));
      expect(rows).toEqual([]);
    });

    it("a session born after the disabling gives access to nothing", async () => {
      const s = await setup();
      const m = await s.member();
      // Course : la session existe encore alors que le compte est désactivé.
      await ctx.db
        .update(schema.user)
        .set({ disabledAt: new Date() })
        .where(eq(schema.user.id, m.user.id));
      expect((await call(m.cookie, "GET", "/api/me")).statusCode).toBe(401);
      expect((await call(m.cookie, "GET", "/api/workspaces")).statusCode).toBe(401);
      expect((await call(m.cookie, "GET", `/api/workspaces/${s.ws}/members`)).statusCode).toBe(401);
    });

    it("a session born after the disabling cannot accept an invitation", async () => {
      const s = await setup();
      const m = await s.member();
      n++;
      const otherEmail = `d-other${n}@example.com`;
      await createUser(ctx, { email: otherEmail });
      const other = await call(root, "POST", "/api/workspaces", {
        name: `Other ${n}`,
        ownerEmail: otherEmail,
      });
      const otherWs = other.json().id as string;
      const otherCookie = await signIn(ctx.app, otherEmail);
      await call(otherCookie, "POST", `/api/workspaces/${otherWs}/invitations`, {
        email: m.email,
        roleKey: "reader",
        projectIds: null,
      });
      const mail = [...ctx.mailer.sent].reverse().find((x) => x.to === m.email);
      const token = mail?.text.match(/\/invitations\/([A-Za-z0-9_-]+)/)?.[1];
      expect(token).toBeDefined();
      await ctx.db
        .update(schema.user)
        .set({ disabledAt: new Date() })
        .where(eq(schema.user.id, m.user.id));

      const res = await call(m.cookie, "POST", `/api/invitations/${token}/accept`, {});
      expect(res.statusCode).toBe(403);
      const joined = await ctx.db
        .select()
        .from(schema.workspaceMember)
        .where(eq(schema.workspaceMember.userId, m.user.id));
      expect(joined.map((r) => r.workspaceId)).toEqual([s.ws]);
    });

    it("reenabling allows sign-in again, memberships and roles intact", async () => {
      const s = await setup();
      const m = await s.member("admin");
      await setDisabled(m.user.id, true);
      expect((await signInRaw(m.email, TEST_PASSWORD)).statusCode).toBe(403);
      await setDisabled(m.user.id, false);
      const cookie = await signIn(ctx.app, m.email);
      expect((await call(cookie, "GET", "/api/me")).statusCode).toBe(200);
      const caps = (await call(cookie, "GET", `/api/workspaces/${s.ws}/capabilities`)).json();
      expect(caps.roleKey).toBe("admin");
    });

    it("update-user cannot change disabledAt or isSuperAdmin", async () => {
      const s = await setup();
      const m = await s.member();
      await call(m.cookie, "POST", "/api/auth/update-user", {
        name: "Renamed",
        disabledAt: new Date().toISOString(),
        isSuperAdmin: true,
      });
      const [u] = await ctx.db.select().from(schema.user).where(eq(schema.user.id, m.user.id));
      expect(u?.disabledAt).toBeNull();
      expect(u?.isSuperAdmin).toBe(false);
      expect((await call(m.cookie, "GET", "/api/me")).statusCode).toBe(200);
    });
  });

  describe("assignment", () => {
    it("refuses a disabled assignee on creation, subtask and edit (400)", async () => {
      const s = await setup();
      const m = await s.member();
      const parent = (await s.task(s.web.id)).json() as Task;
      const free = (await s.task(s.web.id)).json() as Task;
      await setDisabled(m.user.id, true);

      expect((await s.task(s.web.id, { title: "X", assigneeId: m.user.id })).statusCode).toBe(400);
      const sub = await call(s.cookie, "POST", `/api/tasks/${parent.id}/subtasks`, {
        title: "S",
        assigneeId: m.user.id,
      });
      expect(sub.statusCode).toBe(400);
      const edit = await call(s.cookie, "PATCH", `/api/tasks/${free.id}`, {
        assigneeId: m.user.id,
      });
      expect(edit.statusCode).toBe(400);
      const [row] = await ctx.db.select().from(schema.task).where(eq(schema.task.id, free.id));
      expect(row?.assigneeId).toBeNull();
    });

    it("keeps an existing disabled assignee on title edit, same-assignee edit and board move", async () => {
      const s = await setup();
      const m = await s.member();
      const task = (
        await s.task(s.web.id, { title: "Mine", assigneeId: m.user.id })
      ).json() as Task;
      expect(task.assigneeId).toBe(m.user.id);
      await setDisabled(m.user.id, true);

      const title = await call(s.cookie, "PATCH", `/api/tasks/${task.id}`, { title: "Renamed" });
      expect(title.statusCode).toBe(200);
      expect(title.json().assigneeId).toBe(m.user.id);
      const same = await call(s.cookie, "PATCH", `/api/tasks/${task.id}`, {
        title: "Again",
        assigneeId: m.user.id,
      });
      expect(same.statusCode).toBe(200);
      expect(same.json().assigneeId).toBe(m.user.id);

      const cols = (
        await call(s.cookie, "GET", `/api/projects/${s.web.id}/columns`)
      ).json() as Col[];
      const done = cols.find((c) => c.isDone) as Col;
      const moved = await call(s.cookie, "POST", `/api/tasks/${task.id}/move-board`, {
        columnId: done.id,
      });
      expect(moved.statusCode).toBe(200);
      expect(moved.json().assigneeId).toBe(m.user.id);
    });

    it("keeps a disabled assignee when moving to a project they can access, drops them otherwise", async () => {
      const s = await setup();
      const sees = await s.member("editor", [s.web.id, s.int.id]);
      const blind = await s.member("editor", [s.web.id]);
      const a = (await s.task(s.web.id, { title: "A", assigneeId: sees.user.id })).json() as Task;
      const b = (await s.task(s.web.id, { title: "B", assigneeId: blind.user.id })).json() as Task;
      await setDisabled(sees.user.id, true);
      await setDisabled(blind.user.id, true);

      const keptRes = await call(s.cookie, "POST", `/api/tasks/${a.id}/move-project`, {
        projectId: s.int.id,
      });
      expect(keptRes.statusCode).toBe(200);
      expect(keptRes.json().assigneeId).toBe(sees.user.id);
      const droppedRes = await call(s.cookie, "POST", `/api/tasks/${b.id}/move-project`, {
        projectId: s.int.id,
      });
      expect(droppedRes.statusCode).toBe(200);
      expect(droppedRes.json().assigneeId).toBeNull();
    });
  });

  describe("members and workspaces", () => {
    it("flags the member as disabled and lets them be removed", async () => {
      const s = await setup();
      const m = await s.member();
      const before = (await call(s.cookie, "GET", `/api/workspaces/${s.ws}/members`)).json() as {
        userId: string;
        disabled: boolean;
      }[];
      expect(before.find((x) => x.userId === m.user.id)?.disabled).toBe(false);
      await setDisabled(m.user.id, true);
      const after = (await call(s.cookie, "GET", `/api/workspaces/${s.ws}/members`)).json() as {
        userId: string;
        disabled: boolean;
      }[];
      expect(after.find((x) => x.userId === m.user.id)?.disabled).toBe(true);
      expect(after.find((x) => x.userId === s.owner.id)?.disabled).toBe(false);
      const removed = await call(
        s.cookie,
        "DELETE",
        `/api/workspaces/${s.ws}/members/${m.user.id}`,
      );
      expect(removed.statusCode).toBe(204);
    });

    it("refuses an ownership transfer to a disabled member (400)", async () => {
      const s = await setup();
      const m = await s.member("admin");
      await setDisabled(m.user.id, true);
      const res = await call(s.cookie, "POST", `/api/workspaces/${s.ws}/transfer-ownership`, {
        userId: m.user.id,
      });
      expect(res.statusCode).toBe(400);
      const [owner] = await ctx.db
        .select({ roleId: schema.workspaceMember.roleId })
        .from(schema.workspaceMember)
        .where(eq(schema.workspaceMember.userId, s.owner.id));
      const [role] = await ctx.db
        .select()
        .from(schema.role)
        .where(eq(schema.role.id, owner?.roleId ?? ""));
      expect(role?.key).toBe("owner");
    });

    it("refuses to create a workspace for a disabled owner (400), creating nothing", async () => {
      n++;
      const email = `d-future${n}@example.com`;
      const user = await createUser(ctx, { email });
      await setDisabled(user.id, true);
      const name = `Never created ${n}`;
      const res = await call(root, "POST", "/api/workspaces", { name, ownerEmail: email });
      expect(res.statusCode).toBe(400);
      const rows = await ctx.db
        .select()
        .from(schema.workspace)
        .where(eq(schema.workspace.name, name));
      expect(rows).toEqual([]);
    });
  });
});
