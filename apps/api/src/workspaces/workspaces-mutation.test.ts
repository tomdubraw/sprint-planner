import { createId } from "@paralleldrive/cuid2";
import { schema } from "@sp/db";
import { and, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestContext } from "../testing/context";
import { addMember, createUser, signIn } from "../testing/factories";
import { holdTx, waitsForLock } from "../testing/tx-hold";

type Ctx = Awaited<ReturnType<typeof createTestContext>>;

describe("workspaces: members, ownership and messages", () => {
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
    cookie: string,
    method: "GET" | "POST" | "PATCH" | "DELETE",
    url: string,
    payload?: object,
  ) => ctx.app.inject({ method, url, headers: { cookie }, payload });

  const errorOf = (res: { json: () => unknown }) =>
    (res.json() as { error: { code: string; message: string } }).error;

  async function setup() {
    n++;
    const emails = {
      owner: `wowner${n}@example.com`,
      admin: `wadmin${n}@example.com`,
      reader: `wreader${n}@example.com`,
      other: `wother${n}@example.com`,
    };
    const users = {
      owner: await createUser(ctx, { email: emails.owner }),
      admin: await createUser(ctx, { email: emails.admin }),
      reader: await createUser(ctx, { email: emails.reader }),
      other: await createUser(ctx, { email: emails.other }),
    };
    const res = await call(root, "POST", "/api/workspaces", {
      name: `W ${n}`,
      ownerEmail: emails.owner,
    });
    const id = res.json().id as string;
    await addMember(ctx, { workspaceId: id, userId: users.admin.id, roleKey: "admin" });
    const p1 = await addProject(id, "P1");
    const p2 = await addProject(id, "P2");
    await addMember(ctx, {
      workspaceId: id,
      userId: users.reader.id,
      roleKey: "reader",
      projectIds: [p1],
    });
    await addMember(ctx, {
      workspaceId: id,
      userId: users.other.id,
      roleKey: "reader",
      projectIds: [p2],
    });
    return {
      id,
      users,
      p1,
      p2,
      cookies: {
        owner: await signIn(ctx.app, emails.owner),
        admin: await signIn(ctx.app, emails.admin),
      },
    };
  }

  async function addProject(workspaceId: string, key: string) {
    const id = createId();
    await ctx.db.insert(schema.project).values({ id, workspaceId, key, name: key });
    return id;
  }

  const memberRow = async (workspaceId: string, userId: string) => {
    const [m] = await ctx.db
      .select()
      .from(schema.workspaceMember)
      .where(eq(schema.workspaceMember.userId, userId));
    expect(m?.workspaceId).toBe(workspaceId);
    return m;
  };

  const linksOf = async (memberId: string) =>
    (
      await ctx.db
        .select()
        .from(schema.workspaceMemberProject)
        .where(eq(schema.workspaceMemberProject.memberId, memberId))
    )
      .map((l) => l.projectId)
      .sort();

  it("creates the owner membership with access to every project", async () => {
    const s = await setup();
    const owner = await memberRow(s.id, s.users.owner.id);
    expect(owner?.projectAccess).toBe("all");
  });

  it("lists a workspace without membership as owner for a super-admin", async () => {
    const s = await setup();
    const list = (await call(root, "GET", "/api/workspaces")).json() as {
      id: string;
      roleKey: string;
    }[];
    expect(list.find((w) => w.id === s.id)?.roleKey).toBe("owner");
  });

  it("lists each member's own selected projects, not those of the others", async () => {
    const s = await setup();
    const list = (await call(s.cookies.admin, "GET", `/api/workspaces/${s.id}/members`)).json() as {
      userId: string;
      projectAccess: unknown;
    }[];
    const access = Object.fromEntries(list.map((m) => [m.userId, m.projectAccess]));
    expect(access[s.users.reader.id]).toStrictEqual({ projectIds: [s.p1] });
    expect(access[s.users.other.id]).toStrictEqual({ projectIds: [s.p2] });
    expect(access[s.users.owner.id]).toBe("all");
    expect(access[s.users.admin.id]).toBe("all");
  });

  it("changing only the role keeps the member's selected projects", async () => {
    const s = await setup();
    const res = await call(
      s.cookies.admin,
      "PATCH",
      `/api/workspaces/${s.id}/members/${s.users.reader.id}`,
      {
        roleKey: "editor",
      },
    );
    expect(res.statusCode).toBe(204);
    const list = (await call(s.cookies.admin, "GET", `/api/workspaces/${s.id}/members`)).json() as {
      userId: string;
      roleKey: string;
      projectAccess: unknown;
    }[];
    const reader = list.find((m) => m.userId === s.users.reader.id);
    expect(reader?.roleKey).toBe("editor");
    expect(reader?.projectAccess).toStrictEqual({ projectIds: [s.p1] });
    expect((await memberRow(s.id, s.users.reader.id))?.projectAccess).toBe("selected");
  });

  it("answers with exact messages when removing, transferring or updating members wrongly", async () => {
    const s = await setup();
    const members = `/api/workspaces/${s.id}/members`;

    const rmOwner = await call(s.cookies.admin, "DELETE", `${members}/${s.users.owner.id}`);
    expect(rmOwner.statusCode).toBe(400);
    expect(errorOf(rmOwner)).toStrictEqual({
      code: "VALIDATION",
      message: "The owner cannot be removed",
    });
    const rmGhost = await call(s.cookies.admin, "DELETE", `${members}/ghost`);
    expect(rmGhost.statusCode).toBe(404);
    expect(errorOf(rmGhost)).toStrictEqual({ code: "NOT_FOUND", message: "Member not found" });

    const self = await call(s.cookies.owner, "POST", `/api/workspaces/${s.id}/transfer-ownership`, {
      userId: s.users.owner.id,
    });
    expect(self.statusCode).toBe(400);
    expect(errorOf(self)).toStrictEqual({
      code: "VALIDATION",
      message: "Target is already the owner",
    });
    const roles = async () =>
      Object.fromEntries(
        (
          (await call(s.cookies.admin, "GET", members)).json() as {
            userId: string;
            roleKey: string;
          }[]
        ).map((m) => [m.userId, m.roleKey]),
      );
    expect((await roles())[s.users.owner.id]).toBe("owner");

    const own = await call(s.cookies.admin, "PATCH", `${members}/${s.users.admin.id}`, {
      roleKey: "reader",
    });
    expect(errorOf(own)).toStrictEqual({
      code: "VALIDATION",
      message: "You cannot modify your own membership",
    });
    const patchOwner = await call(s.cookies.admin, "PATCH", `${members}/${s.users.owner.id}`, {
      roleKey: "reader",
    });
    expect(errorOf(patchOwner)).toStrictEqual({
      code: "VALIDATION",
      message: "The owner's membership cannot be modified",
    });
    const toOwner = await call(s.cookies.admin, "PATCH", `${members}/${s.users.reader.id}`, {
      roleKey: "owner",
    });
    expect(errorOf(toOwner)).toStrictEqual({
      code: "VALIDATION",
      message: "The owner role is assigned by transfer only",
    });
    const unknownRole = await call(s.cookies.admin, "PATCH", `${members}/${s.users.reader.id}`, {
      roleKey: "nope",
    });
    expect(errorOf(unknownRole)).toStrictEqual({ code: "VALIDATION", message: "Unknown role" });
    const foreign = await addProject((await setup()).id, "FOR");
    const unknownProject = await call(s.cookies.admin, "PATCH", `${members}/${s.users.reader.id}`, {
      projectAccess: { projectIds: [foreign] },
    });
    expect(errorOf(unknownProject)).toStrictEqual({
      code: "VALIDATION",
      message: "Unknown project",
    });
  });

  it("transfer makes the target owner with all-project access and drops its project links", async () => {
    const s = await setup();
    const target = await memberRow(s.id, s.users.reader.id);
    expect(await linksOf(target?.id as string)).toStrictEqual([s.p1]);
    const witness = await memberRow(s.id, s.users.other.id);

    const res = await call(s.cookies.owner, "POST", `/api/workspaces/${s.id}/transfer-ownership`, {
      userId: s.users.reader.id,
    });
    expect(res.statusCode).toBe(204);
    const after = await memberRow(s.id, s.users.reader.id);
    expect(after?.projectAccess).toBe("all");
    expect(await linksOf(after?.id as string)).toStrictEqual([]);
    expect(await linksOf(witness?.id as string)).toStrictEqual([s.p2]);
  });

  it("accepts an empty project list: selected access with no project", async () => {
    const s = await setup();
    const members = `/api/workspaces/${s.id}/members`;
    const res = await call(s.cookies.admin, "PATCH", `${members}/${s.users.reader.id}`, {
      projectAccess: { projectIds: [] },
    });
    expect(res.statusCode).toBe(204);
    const m = await memberRow(s.id, s.users.reader.id);
    expect(m?.projectAccess).toBe("selected");
    expect(await linksOf(m?.id as string)).toStrictEqual([]);
  });

  it("restricting access unassigns tasks outside the kept projects only", async () => {
    const s = await setup();
    const colOf = async (projectId: string) => {
      const id = createId();
      await ctx.db.insert(schema.column).values({ id, projectId, name: "c", position: 0 });
      return id;
    };
    const mkTask = async (projectId: string, assigneeId: string, number: number) => {
      const id = createId();
      await ctx.db.insert(schema.task).values({
        id,
        projectId,
        number,
        title: "t",
        columnId: await colOf(projectId),
        authorId: s.users.owner.id,
        assigneeId,
        planRank: "a",
        boardRank: "a",
      });
      return id;
    };
    const kept = await mkTask(s.p1, s.users.reader.id, 1);
    const dropped = await mkTask(s.p2, s.users.reader.id, 1);
    const witness = await mkTask(s.p2, s.users.other.id, 2);

    const res = await call(
      s.cookies.admin,
      "PATCH",
      `/api/workspaces/${s.id}/members/${s.users.reader.id}`,
      { projectAccess: { projectIds: [s.p1] } },
    );
    expect(res.statusCode).toBe(204);
    const assignee = async (id: string) =>
      (await ctx.db.select().from(schema.task).where(eq(schema.task.id, id)))[0]?.assigneeId;
    expect(await assignee(kept)).toBe(s.users.reader.id);
    expect(await assignee(dropped)).toBeNull();
    expect(await assignee(witness)).toBe(s.users.other.id);
  });

  it("refuses to create a workspace for a disabled owner account", async () => {
    const s = await setup();
    await ctx.db
      .update(schema.user)
      .set({ disabledAt: new Date() })
      .where(eq(schema.user.id, s.users.other.id));
    const res = await call(root, "POST", "/api/workspaces", {
      name: "Never",
      ownerEmail: `wother${n}@example.com`,
    });
    expect(res.statusCode).toBe(400);
    expect(errorOf(res)).toStrictEqual({
      code: "VALIDATION",
      message: "The owner account is disabled",
    });
  });

  it("refuses to transfer ownership to a disabled account", async () => {
    const s = await setup();
    await ctx.db
      .update(schema.user)
      .set({ disabledAt: new Date() })
      .where(eq(schema.user.id, s.users.admin.id));
    const res = await call(s.cookies.owner, "POST", `/api/workspaces/${s.id}/transfer-ownership`, {
      userId: s.users.admin.id,
    });
    expect(res.statusCode).toBe(400);
    expect(errorOf(res)).toStrictEqual({ code: "VALIDATION", message: "The account is disabled" });
    const roleOf = async (userId: string) =>
      (
        await ctx.db
          .select({ key: schema.role.key })
          .from(schema.workspaceMember)
          .innerJoin(schema.role, eq(schema.role.id, schema.workspaceMember.roleId))
          .where(eq(schema.workspaceMember.userId, userId))
      )[0]?.key;
    expect(await roleOf(s.users.owner.id)).toBe("owner");
    expect(await roleOf(s.users.admin.id)).toBe("admin");
  });

  describe("races under the workspace lock", () => {
    type HeldTx = Parameters<Parameters<typeof holdTx>[1]>[0];
    const lockOf = (wsId: string) => (tx: HeldTx) =>
      tx.execute(sql`select id from workspace where id = ${wsId} for no key update`);
    const setRole = (wsId: string, userId: string, key: string) => async (tx: HeldTx) => {
      const [role] = await tx
        .select()
        .from(schema.role)
        .where(and(eq(schema.role.workspaceId, wsId), eq(schema.role.key, key)));
      await tx
        .update(schema.workspaceMember)
        .set({ roleId: role?.id as string })
        .where(eq(schema.workspaceMember.userId, userId));
    };

    it("refuses a removal whose actor lost member.remove while it waited", async () => {
      const s = await setup();
      const hold = await holdTx(ctx.db, lockOf(s.id));
      const pending = call(
        s.cookies.admin,
        "DELETE",
        `/api/workspaces/${s.id}/members/${s.users.reader.id}`,
      );
      await waitsForLock(ctx.db, pending);
      await hold.finish(setRole(s.id, s.users.admin.id, "reader"));
      const res = await pending;
      expect(res.statusCode).toBe(403);
      expect(errorOf(res)).toStrictEqual({ code: "FORBIDDEN", message: "Missing permission" });
      expect((await memberRow(s.id, s.users.reader.id))?.id).toBeDefined();
    });

    it("refuses a member update whose actor lost member.update while it waited", async () => {
      const s = await setup();
      const hold = await holdTx(ctx.db, lockOf(s.id));
      const pending = call(
        s.cookies.admin,
        "PATCH",
        `/api/workspaces/${s.id}/members/${s.users.reader.id}`,
        { projectAccess: { projectIds: [s.p2] } },
      );
      await waitsForLock(ctx.db, pending);
      await hold.finish(setRole(s.id, s.users.admin.id, "reader"));
      const res = await pending;
      expect(res.statusCode).toBe(403);
      expect(errorOf(res)).toStrictEqual({ code: "FORBIDDEN", message: "Missing permission" });
      const m = await memberRow(s.id, s.users.reader.id);
      expect(await linksOf(m?.id as string)).toStrictEqual([s.p1]);
    });

    it("restricting access takes its project locks in the order of the ids, like task writers", async () => {
      const s = await setup();
      const [first, second] = [s.p1, s.p2].sort() as [string, string];
      const columnId = createId();
      await ctx.db
        .insert(schema.column)
        .values({ id: columnId, projectId: first, name: "c", position: 0 });
      await ctx.db.insert(schema.task).values({
        id: createId(),
        projectId: first,
        number: 1,
        title: "t",
        columnId,
        authorId: s.users.owner.id,
        assigneeId: s.users.reader.id,
        planRank: "a",
        boardRank: "a",
      });
      const hold = await holdTx(ctx.db, (tx) =>
        tx.select().from(schema.project).where(eq(schema.project.id, first)).for("update"),
      );
      const pending = call(
        s.cookies.admin,
        "PATCH",
        `/api/workspaces/${s.id}/members/${s.users.reader.id}`,
        { projectAccess: { projectIds: [second] } },
      );
      await waitsForLock(ctx.db, pending);
      // Holding `second` while waiting for `first` would deadlock with a relation between the two.
      const free = await ctx.db
        .select()
        .from(schema.project)
        .where(eq(schema.project.id, second))
        .for("update", { skipLocked: true });
      expect(free).toHaveLength(1);
      // Nor the member's links: the deletion of a project takes the project, then its links.
      const links = await ctx.db
        .select()
        .from(schema.workspaceMemberProject)
        .where(eq(schema.workspaceMemberProject.projectId, s.p1))
        .for("update", { skipLocked: true });
      expect(links).toHaveLength(1);
      await hold.finish();
      expect((await pending).statusCode).toBe(204);
      const m = await memberRow(s.id, s.users.reader.id);
      expect(await linksOf(m?.id as string)).toStrictEqual([second]);
    });

    it("gives access to the projects left when one is deleted meanwhile", async () => {
      const s = await setup();
      const hold = await holdTx(ctx.db, (tx) =>
        tx.delete(schema.project).where(eq(schema.project.id, s.p2)),
      );
      const pending = call(
        s.cookies.admin,
        "PATCH",
        `/api/workspaces/${s.id}/members/${s.users.reader.id}`,
        { projectAccess: { projectIds: [s.p1, s.p2] } },
      );
      await waitsForLock(ctx.db, pending);
      await hold.finish();
      expect((await pending).statusCode).toBe(204);
      const m = await memberRow(s.id, s.users.reader.id);
      expect(m?.projectAccess).toBe("selected");
      expect(await linksOf(m?.id as string)).toStrictEqual([s.p1]);
    });

    it("opening every project to a member leaves their tasks assigned", async () => {
      const s = await setup();
      const columnId = createId();
      const taskId = createId();
      await ctx.db
        .insert(schema.column)
        .values({ id: columnId, projectId: s.p1, name: "c", position: 0 });
      await ctx.db.insert(schema.task).values({
        id: taskId,
        projectId: s.p1,
        number: 1,
        title: "t",
        columnId,
        authorId: s.users.owner.id,
        assigneeId: s.users.reader.id,
        planRank: "a",
        boardRank: "a",
      });
      const res = await call(
        s.cookies.admin,
        "PATCH",
        `/api/workspaces/${s.id}/members/${s.users.reader.id}`,
        { projectAccess: "all" },
      );
      expect(res.statusCode).toBe(204);
      const [task] = await ctx.db.select().from(schema.task).where(eq(schema.task.id, taskId));
      expect(task?.assigneeId).toBe(s.users.reader.id);
    });

    it("refuses a transfer whose actor stopped being the owner while it waited", async () => {
      const s = await setup();
      const hold = await holdTx(ctx.db, lockOf(s.id));
      const pending = call(s.cookies.owner, "POST", `/api/workspaces/${s.id}/transfer-ownership`, {
        userId: s.users.reader.id,
      });
      await waitsForLock(ctx.db, pending);
      await hold.finish(setRole(s.id, s.users.owner.id, "admin"));
      const res = await pending;
      expect(res.statusCode).toBe(403);
      expect(errorOf(res)).toStrictEqual({ code: "FORBIDDEN", message: "Owner only" });
      const [reader] = await ctx.db
        .select({ key: schema.role.key })
        .from(schema.workspaceMember)
        .innerJoin(schema.role, eq(schema.role.id, schema.workspaceMember.roleId))
        .where(eq(schema.workspaceMember.userId, s.users.reader.id));
      expect(reader?.key).toBe("reader");
    });
  });
});
