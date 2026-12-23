import { createId } from "@paralleldrive/cuid2";
import { schema } from "@sp/db";
import { eq } from "drizzle-orm";
import type { FastifyReply, FastifyRequest } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AppError, gone } from "../errors";
import { createTestContext } from "../testing/context";
import { addMember, createUser, signIn } from "../testing/factories";
import { loadMembership, requireProject, requireWorkspace } from "./access";
import { toHeaders } from "./auth-hooks";

type Ctx = Awaited<ReturnType<typeof createTestContext>>;

describe("access hooks: messages, super-admin and presets", () => {
  let ctx: Ctx;
  let root: string;
  let n = 0;
  let presetUser: { id: string; email: string; name: string; image: null; isSuperAdmin: boolean };

  beforeAll(async () => {
    ctx = await createTestContext();
    ctx.app.get(
      "/test/:projectId/tasks/:taskId",
      { preHandler: requireProject("task.update") },
      async (request) => ({ projectId: request.project.id }),
    );
    ctx.app.get("/test-noparam", { preHandler: requireProject() }, async () => ({ ok: true }));
    ctx.app.get(
      "/test-preset-ws/:workspaceId",
      {
        onRequest: async (request) => {
          request.user = presetUser;
        },
        preHandler: requireWorkspace(),
      },
      async (request) => ({ workspaceId: request.membership.workspaceId }),
    );
    ctx.app.get(
      "/test-preset-project/:projectId",
      {
        onRequest: async (request) => {
          request.user = presetUser;
        },
        preHandler: requireProject(),
      },
      async (request) => ({ projectId: request.project.id }),
    );
    await createUser(ctx, { email: "root@example.com", superAdmin: true });
    root = await signIn(ctx.app, "root@example.com");
  });
  afterAll(() => ctx.close());

  const get = (cookie: string | undefined, url: string) =>
    ctx.app.inject({ method: "GET", url, headers: cookie ? { cookie } : {} });
  const errorOf = (res: { json: () => unknown }) =>
    (res.json() as { error: { code: string; message: string } }).error;

  async function setup() {
    n++;
    const ownerEmail = `aowner${n}@example.com`;
    const owner = await createUser(ctx, { email: ownerEmail });
    const ws = (
      await ctx.app.inject({
        method: "POST",
        url: "/api/workspaces",
        headers: { cookie: root },
        payload: { name: `A ${n}`, ownerEmail },
      })
    ).json().id as string;
    const project = createId();
    await ctx.db
      .insert(schema.project)
      .values({ id: project, workspaceId: ws, key: `A${n}`, name: "A" });
    const [col] = await ctx.db
      .insert(schema.column)
      .values({ id: createId(), projectId: project, name: "c", position: 0 })
      .returning();
    const task = createId();
    await ctx.db.insert(schema.task).values({
      id: task,
      projectId: project,
      number: 1,
      title: "t",
      columnId: col?.id as string,
      authorId: owner.id,
      planRank: "a",
      boardRank: "a",
    });
    return { ws, project, task, owner, ownerCookie: await signIn(ctx.app, ownerEmail) };
  }

  it("requireWorkspace answers 404 for non-members and 403 with message for missing permission", async () => {
    const s = await setup();
    const reader = await createUser(ctx, { email: `areader${n}@example.com` });
    await addMember(ctx, { workspaceId: s.ws, userId: reader.id, roleKey: "reader" });
    const readerCookie = await signIn(ctx.app, `areader${n}@example.com`);
    await createUser(ctx, { email: `astranger${n}@example.com` });
    const stranger = await signIn(ctx.app, `astranger${n}@example.com`);

    const notMember = await get(stranger, `/api/workspaces/${s.ws}/members`);
    expect(notMember.statusCode).toBe(404);
    expect(errorOf(notMember)).toStrictEqual({ code: "NOT_FOUND", message: "Workspace not found" });

    const forbidden = await ctx.app.inject({
      method: "PATCH",
      url: `/api/workspaces/${s.ws}`,
      headers: { cookie: readerCookie },
      payload: { name: "x" },
    });
    expect(forbidden.statusCode).toBe(403);
    expect(errorOf(forbidden)).toStrictEqual({ code: "FORBIDDEN", message: "Missing permission" });
  });

  it("a super-admin gets no membership on a workspace that does not exist", async () => {
    const s = await setup();
    const ghost = await ctx.app.inject({
      method: "GET",
      url: "/api/workspaces/ghost/members",
      headers: { cookie: root },
    });
    expect(ghost.statusCode).toBe(404);
    expect(errorOf(ghost).message).toBe("Workspace not found");
    const [rootRow] = await ctx.db
      .select()
      .from(schema.user)
      .where(eq(schema.user.email, "root@example.com"));
    expect(await loadMembership(ctx.db, rootRow?.id as string, "ghost")).toBeNull();
    expect(await loadMembership(ctx.db, rootRow?.id as string, s.ws)).toMatchObject({
      memberId: null,
      roleKey: "owner",
      projectAccess: "all",
    });
  });

  it("loadMembership ignores an unknown user and forces 'all' access to a super-admin member", async () => {
    const s = await setup();
    expect(await loadMembership(ctx.db, "no-such-user", s.ws)).toBeNull();

    const sa = await createUser(ctx, { email: `asa${n}@example.com`, superAdmin: true });
    await addMember(ctx, { workspaceId: s.ws, userId: sa.id, roleKey: "reader", projectIds: [] });
    expect(await loadMembership(ctx.db, sa.id, s.ws)).toMatchObject({
      roleKey: "reader",
      projectAccess: "all",
    });
    const plain = await createUser(ctx, { email: `aplain${n}@example.com` });
    await addMember(ctx, {
      workspaceId: s.ws,
      userId: plain.id,
      roleKey: "reader",
      projectIds: [],
    });
    expect(await loadMembership(ctx.db, plain.id, s.ws)).toMatchObject({
      roleKey: "reader",
      projectAccess: { projectIds: [] },
    });
  });

  it("requireProject: unknown sibling resource is a 404, not a crash", async () => {
    const s = await setup();
    const res = await get(s.ownerCookie, `/test/${s.project}/tasks/ghost`);
    expect(res.statusCode).toBe(404);
    expect(errorOf(res)).toStrictEqual({ code: "NOT_FOUND", message: "Project not found" });
    const ok = await get(s.ownerCookie, `/test/${s.project}/tasks/${s.task}`);
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toStrictEqual({ projectId: s.project });
  });

  it("requireProject: exact 404/403 messages for unknown, hidden and forbidden projects", async () => {
    const s = await setup();
    const unknown = await get(s.ownerCookie, "/test/ghost/tasks/ghost");
    expect(errorOf(unknown)).toStrictEqual({ code: "NOT_FOUND", message: "Project not found" });

    await createUser(ctx, { email: `aout${n}@example.com` });
    const outsider = await signIn(ctx.app, `aout${n}@example.com`);
    const hidden = await get(outsider, `/test/${s.project}/tasks/${s.task}`);
    expect(hidden.statusCode).toBe(404);
    expect(errorOf(hidden)).toStrictEqual({ code: "NOT_FOUND", message: "Project not found" });

    const other = createId();
    await ctx.db
      .insert(schema.project)
      .values({ id: other, workspaceId: s.ws, key: `H${n}`, name: "H" });
    const scoped = await createUser(ctx, { email: `ascoped${n}@example.com` });
    await addMember(ctx, {
      workspaceId: s.ws,
      userId: scoped.id,
      roleKey: "reader",
      projectIds: [other],
    });
    const scopedCookie = await signIn(ctx.app, `ascoped${n}@example.com`);
    const outOfScope = await get(scopedCookie, `/test/${s.project}/tasks/${s.task}`);
    expect(errorOf(outOfScope)).toStrictEqual({ code: "NOT_FOUND", message: "Project not found" });
  });

  it("requireProject: 403 'Missing permission' when the grant is absent", async () => {
    const s = await setup();
    const roleId = createId();
    await ctx.db.insert(schema.role).values({
      id: roleId,
      workspaceId: s.ws,
      key: "nothing",
      name: "Nothing",
      grants: {},
      builtIn: false,
    });
    const u = await createUser(ctx, { email: `anone${n}@example.com` });
    await ctx.db.insert(schema.workspaceMember).values({
      id: createId(),
      workspaceId: s.ws,
      userId: u.id,
      roleId,
      projectAccess: "all",
    });
    const cookie = await signIn(ctx.app, `anone${n}@example.com`);
    const res = await get(cookie, `/test/${s.project}/tasks/${s.task}`);
    expect(res.statusCode).toBe(403);
    expect(errorOf(res)).toStrictEqual({ code: "FORBIDDEN", message: "Missing permission" });
  });

  it("requireProject without any resource param is a programming error", async () => {
    const hook = requireProject();
    const request = {
      user: { id: "u" },
      params: {},
      server: { deps: { db: ctx.db } },
    } as unknown as FastifyRequest;
    await expect(hook(request, {} as FastifyReply)).rejects.toThrow(
      "requireProject: route has no projectId/columnId/taskId/sprintId/attachmentId param",
    );
    const res = await get(root, "/test-noparam");
    expect(res.statusCode).toBe(500);
  });

  it("hooks reuse a user already on the request instead of reading the session", async () => {
    const s = await setup();
    presetUser = {
      id: s.owner.id,
      email: s.owner.email,
      name: "o",
      image: null,
      isSuperAdmin: false,
    };
    const ws = await get(undefined, `/test-preset-ws/${s.ws}`);
    expect(ws.statusCode).toBe(200);
    expect(ws.json()).toStrictEqual({ workspaceId: s.ws });
    const project = await get(undefined, `/test-preset-project/${s.project}`);
    expect(project.statusCode).toBe(200);
    expect(project.json()).toStrictEqual({ projectId: s.project });
  });

  it("toHeaders copies single and repeated headers and skips undefined ones", () => {
    const headers = toHeaders({
      headers: { "x-one": "1", "x-many": ["a", "b"], "x-none": undefined },
    } as unknown as FastifyRequest);
    expect(headers.get("x-one")).toBe("1");
    expect(headers.get("x-many")).toBe("a, b");
    expect(headers.has("x-none")).toBe(false);
  });

  it("requireSession answers 401 with its message and exposes a user's image", async () => {
    const none = await get(undefined, "/api/me");
    expect(none.statusCode).toBe(401);
    expect(errorOf(none)).toStrictEqual({
      code: "UNAUTHENTICATED",
      message: "Authentication required",
    });

    await createUser(ctx, { email: "withimage@example.com" });
    await ctx.db
      .update(schema.user)
      .set({ image: "https://img.example.com/a.png" })
      .where(eq(schema.user.email, "withimage@example.com"));
    const me = await get(await signIn(ctx.app, "withimage@example.com"), "/api/me");
    expect(me.json()).toMatchObject({ image: "https://img.example.com/a.png" });
    const noImage = await get(await signIn(ctx.app, "root@example.com"), "/api/me");
    expect(noImage.json().image).toBeNull();
  });

  it("AppError carries its name, code, status and message; gone() is a 410", () => {
    const e = new AppError("CONFLICT", 409, "boom");
    expect(e.name).toBe("AppError");
    expect(e).toBeInstanceOf(Error);
    const g = gone("it is gone");
    expect(g).toMatchObject({ code: "GONE", status: 410, message: "it is gone", name: "AppError" });
  });
});
