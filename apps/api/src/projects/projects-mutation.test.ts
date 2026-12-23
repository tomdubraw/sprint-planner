import { createId } from "@paralleldrive/cuid2";
import { type Db, schema } from "@sp/db";
import { BUILT_IN_ROLES } from "@sp/permissions";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AppError } from "../errors";
import type { Membership } from "../http/access";
import { createTestContext } from "../testing/context";
import { addMember, createUser, signIn } from "../testing/factories";
import { deleteColumn, updateColumn } from "./columns-service";
import { createProject, getProject, listProjects } from "./service";

type Ctx = Awaited<ReturnType<typeof createTestContext>>;

describe("projects and columns: messages and edge cases", () => {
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

  async function setup(key = "MUT") {
    n++;
    const email = `mpowner${n}@example.com`;
    const owner = await createUser(ctx, { email });
    const ws = (
      await call(root, "POST", "/api/workspaces", { name: `MP ${n}`, ownerEmail: email })
    ).json().id as string;
    const cookie = await signIn(ctx.app, email);
    const project = (
      await call(cookie, "POST", `/api/workspaces/${ws}/projects`, { name: key, key })
    ).json();
    const columns = async () =>
      (await call(cookie, "GET", `/api/projects/${project.id}/columns`)).json() as {
        id: string;
        name: string;
        isDone: boolean;
        position: number;
      }[];
    return { cookie, ws, project, columns, ownerId: owner.id };
  }

  const membershipOf = (workspaceId: string, over: Partial<Membership> = {}): Membership => ({
    memberId: null,
    workspaceId,
    userId: "u",
    roleKey: "owner",
    grants: BUILT_IN_ROLES.owner.grants,
    projectAccess: "all",
    ...over,
  });

  it("answers 409 with its message on a duplicate key", async () => {
    const s = await setup("DUPK");
    const dup = await call(s.cookie, "POST", `/api/workspaces/${s.ws}/projects`, {
      name: "again",
      key: "DUPK",
    });
    expect(dup.statusCode).toBe(409);
    expect(errorOf(dup)).toStrictEqual({
      code: "CONFLICT",
      message: "Project key already used in this workspace",
    });
  });

  it("rethrows errors that are not unique violations, whatever their shape", async () => {
    const s = await setup("ERRK");
    // FK violation (23503) wrapped by the driver: must not become a 409.
    const fk = await createProject(ctx.db, membershipOf(`missing-${createId()}`), {
      name: "x",
      key: "FKK",
    }).catch((e: unknown) => e);
    expect(fk).toBeInstanceOf(Error);
    expect(fk).not.toBeInstanceOf(AppError);

    const failing = (error: unknown) =>
      ({
        transaction: async () => {
          throw error;
        },
      }) as unknown as Db;
    const plain = new Error("connection lost");
    await expect(
      createProject(failing(plain), membershipOf(s.ws), { name: "x", key: "PLN" }),
    ).rejects.toBe(plain);
    const direct = await createProject(failing({ code: "23505" }), membershipOf(s.ws), {
      name: "x",
      key: "DIR",
    }).catch((e: unknown) => e);
    expect(direct).toMatchObject({ code: "CONFLICT", status: 409 });
    const wrapped = await createProject(failing({ cause: { code: "23505" } }), membershipOf(s.ws), {
      name: "x",
      key: "WRP",
    }).catch((e: unknown) => e);
    expect(wrapped).toMatchObject({ code: "CONFLICT", status: 409 });
    const other = { code: "40001", cause: { code: "40001" } };
    await expect(
      createProject(failing(other), membershipOf(s.ws), { name: "x", key: "OTH" }),
    ).rejects.toBe(other);
  });

  it("links a new project only to members with selected access", async () => {
    const s = await setup("LNK");
    const [ownerMember] = await ctx.db
      .select()
      .from(schema.workspaceMember)
      .where(eq(schema.workspaceMember.userId, s.ownerId));
    const linksOf = async (memberId: string) =>
      ctx.db
        .select()
        .from(schema.workspaceMemberProject)
        .where(eq(schema.workspaceMemberProject.memberId, memberId));
    expect(await linksOf(ownerMember?.id as string)).toStrictEqual([]);

    const sa = await call(root, "POST", `/api/workspaces/${s.ws}/projects`, {
      name: "sa",
      key: "SAA",
    });
    expect(sa.statusCode).toBe(201);
    const all = await ctx.db.select().from(schema.workspaceMemberProject);
    expect(all.some((l) => l.projectId === sa.json().id)).toBe(false);
    expect(await linksOf(ownerMember?.id as string)).toStrictEqual([]);
  });

  it("lists nothing for a member whose selection is empty, and only the selection otherwise", async () => {
    const s = await setup("LST");
    const other = (
      await call(s.cookie, "POST", `/api/workspaces/${s.ws}/projects`, { name: "o", key: "OTHR" })
    ).json();
    const empty = membershipOf(s.ws, { memberId: "m", projectAccess: { projectIds: [] } });
    expect(await listProjects(ctx.db, empty)).toStrictEqual([]);
    const some = membershipOf(s.ws, { memberId: "m", projectAccess: { projectIds: [other.id] } });
    expect((await listProjects(ctx.db, some)).map((p) => p.id)).toStrictEqual([other.id]);
  });

  it("getProject rejects an unknown id with a 404 message", async () => {
    await setup();
    const err = await getProject(ctx.db, "nope").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(AppError);
    expect(err).toMatchObject({ code: "NOT_FOUND", status: 404, message: "Project not found" });
  });

  it("patches name and sprint length independently, and accepts an empty patch", async () => {
    const s = await setup("PAT");
    const url = `/api/projects/${s.project.id}`;
    const before = s.project;

    const empty = await call(s.cookie, "PATCH", url, {});
    expect(empty.statusCode).toBe(200);
    expect(empty.json()).toStrictEqual(before);

    const onlyName = await call(s.cookie, "PATCH", url, { name: "Renamed" });
    expect(onlyName.json()).toStrictEqual({ ...before, name: "Renamed" });
    const onlyDays = await call(s.cookie, "PATCH", url, { defaultSprintDays: 21 });
    expect(onlyDays.json()).toStrictEqual({ ...before, name: "Renamed", defaultSprintDays: 21 });
  });

  it("a super-admin who is a selected-access member keeps all-project access", async () => {
    const s = await setup("SAM");
    const p = (
      await call(s.cookie, "POST", `/api/workspaces/${s.ws}/projects`, { name: "q", key: "QQQ" })
    ).json();
    const sa = await createUser(ctx, { email: `samember${n}@example.com`, superAdmin: true });
    await addMember(ctx, { workspaceId: s.ws, userId: sa.id, roleKey: "reader", projectIds: [] });
    const cookie = await signIn(ctx.app, `samember${n}@example.com`);
    expect((await call(cookie, "GET", `/api/projects/${p.id}`)).statusCode).toBe(200);
    const list = (await call(cookie, "GET", `/api/workspaces/${s.ws}/projects`)).json();
    expect(list.map((x: { id: string }) => x.id).sort()).toStrictEqual([s.project.id, p.id].sort());
  });

  it("column errors carry their messages", async () => {
    const s = await setup("MSG");
    const cols = await s.columns();
    const done = cols.find((c) => c.isDone);
    const nonDone = cols.filter((c) => !c.isDone);

    const noDone = await call(s.cookie, "PATCH", `/api/columns/${done?.id}`, { isDone: false });
    expect(errorOf(noDone)).toStrictEqual({
      code: "VALIDATION",
      message: "A project needs at least one done column",
    });
    const delDone = await call(s.cookie, "DELETE", `/api/columns/${done?.id}`);
    expect(errorOf(delDone)).toStrictEqual({
      code: "VALIDATION",
      message: "A project needs at least one done column",
    });
    for (const c of nonDone.slice(0, 2)) {
      await call(s.cookie, "DELETE", `/api/columns/${c.id}`);
    }
    const last = nonDone[2];
    const noNonDone = await call(s.cookie, "PATCH", `/api/columns/${last?.id}`, { isDone: true });
    expect(errorOf(noNonDone)).toStrictEqual({
      code: "VALIDATION",
      message: "A project needs at least one non-done column",
    });
    expect(await s.columns()).toHaveLength(2);
  });

  it("renaming a column leaves the order and the done flag alone", async () => {
    const s = await setup("REN");
    const before = await s.columns();
    const second = before[1];
    const res = await call(s.cookie, "PATCH", `/api/columns/${second?.id}`, { name: "Doing" });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ id: second?.id, name: "Doing", position: 1, isDone: false });
    const after = await s.columns();
    expect(after.map((c) => c.id)).toStrictEqual(before.map((c) => c.id));
    expect(after.map((c) => c.position)).toStrictEqual([0, 1, 2, 3]);
  });

  it("moving a column to the same position and to the last index keeps a contiguous order", async () => {
    const s = await setup("POS");
    const before = await s.columns();
    const [c0, c1, c2, c3] = before;
    await call(s.cookie, "PATCH", `/api/columns/${c1?.id}`, { position: 1 });
    expect((await s.columns()).map((c) => c.id)).toStrictEqual(before.map((c) => c.id));
    await call(s.cookie, "PATCH", `/api/columns/${c0?.id}`, { position: 3 });
    expect((await s.columns()).map((c) => c.id)).toStrictEqual([c1?.id, c2?.id, c3?.id, c0?.id]);
  });

  it("the service refuses columns that do not belong to the project", async () => {
    const a = await setup("SVA");
    const b = await setup("SVB");
    const [foreign] = await b.columns();
    const [mine] = await a.columns();
    const notFound = { code: "NOT_FOUND", status: 404, message: "Column not found" };

    await expect(
      updateColumn(ctx.db, a.project.id, foreign?.id as string, { name: "x" }, "u1"),
    ).rejects.toMatchObject(notFound);
    await expect(
      deleteColumn(ctx.db, a.project.id, foreign?.id as string, undefined, "u1"),
    ).rejects.toMatchObject(notFound);
    await expect(deleteColumn(ctx.db, a.project.id, "ghost", mine?.id, "u1")).rejects.toMatchObject(
      notFound,
    );
    expect(await b.columns()).toHaveLength(4);
    expect((await b.columns())[0]?.name).toBe(foreign?.name);
  });

  it("delete column messages: moveTo outside the project, and moveTo required", async () => {
    const s = await setup("DLM");
    const other = await setup("DLO");
    const [todo, doing] = await s.columns();
    const [foreign] = await other.columns();
    await ctx.db.insert(schema.task).values({
      id: createId(),
      projectId: s.project.id,
      number: 1,
      title: "t",
      columnId: todo?.id as string,
      authorId: s.ownerId,
      planRank: "a",
      boardRank: "a",
    });

    const required = await call(s.cookie, "DELETE", `/api/columns/${todo?.id}`);
    expect(required.statusCode).toBe(400);
    expect(errorOf(required)).toStrictEqual({
      code: "VALIDATION",
      message: "Column contains tasks: moveTo is required",
    });
    const cross = await call(s.cookie, "DELETE", `/api/columns/${todo?.id}?moveTo=${foreign?.id}`);
    expect(errorOf(cross)).toStrictEqual({
      code: "VALIDATION",
      message: "moveTo must be another column of the same project",
    });
    // un moveTo invalide est refusé même quand la colonne est vide
    const emptyCol = doing;
    const bad = await call(
      s.cookie,
      "DELETE",
      `/api/columns/${emptyCol?.id}?moveTo=${emptyCol?.id}`,
    );
    expect(bad.statusCode).toBe(400);
    expect(errorOf(bad).message).toBe("moveTo must be another column of the same project");
    expect(await s.columns()).toHaveLength(4);
  });
});
