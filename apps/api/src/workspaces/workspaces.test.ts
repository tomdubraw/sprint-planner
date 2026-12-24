import { createId } from "@paralleldrive/cuid2";
import { schema } from "@sp/db";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestContext } from "../testing/context";
import { addMember, createUser, signIn } from "../testing/factories";

type Ctx = Awaited<ReturnType<typeof createTestContext>>;

describe("workspaces, members and ownership", () => {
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

  /** Espace avec un propriétaire, un admin, un éditeur et un lecteur. */
  async function setup() {
    n++;
    const emails = {
      owner: `owner${n}@example.com`,
      admin: `admin${n}@example.com`,
      editor: `editor${n}@example.com`,
      reader: `reader${n}@example.com`,
    };
    const users = {
      owner: await createUser(ctx, { email: emails.owner }),
      admin: await createUser(ctx, { email: emails.admin }),
      editor: await createUser(ctx, { email: emails.editor }),
      reader: await createUser(ctx, { email: emails.reader }),
    };
    const res = await call(root, "POST", "/api/workspaces", {
      name: `WS ${n}`,
      ownerEmail: emails.owner,
    });
    expect(res.statusCode).toBe(201);
    const id = res.json().id as string;
    await addMember(ctx, { workspaceId: id, userId: users.admin.id, roleKey: "admin" });
    await addMember(ctx, { workspaceId: id, userId: users.editor.id, roleKey: "editor" });
    await addMember(ctx, { workspaceId: id, userId: users.reader.id, roleKey: "reader" });
    const cookies = {
      owner: await signIn(ctx.app, emails.owner),
      admin: await signIn(ctx.app, emails.admin),
      editor: await signIn(ctx.app, emails.editor),
      reader: await signIn(ctx.app, emails.reader),
    };
    return { id, emails, users, cookies };
  }

  async function addProject(workspaceId: string, key: string) {
    const id = createId();
    await ctx.db.insert(schema.project).values({ id, workspaceId, key, name: key });
    return id;
  }

  it("refuses workspace creation to a non super-admin", async () => {
    await createUser(ctx, { email: "plain@example.com" });
    const cookie = await signIn(ctx.app, "plain@example.com");
    const res = await call(cookie, "POST", "/api/workspaces", {
      name: "Nope",
      ownerEmail: "plain@example.com",
    });
    expect(res.statusCode).toBe(403);
    expect(res.json().error.code).toBe("FORBIDDEN");
  });

  it("requires a session", async () => {
    const res = await ctx.app.inject({ method: "GET", url: "/api/workspaces" });
    expect(res.statusCode).toBe(401);
  });

  it("creates the four built-in roles and makes an existing user owner", async () => {
    const { id } = await setup();
    const roles = await ctx.db.select().from(schema.role).where(eq(schema.role.workspaceId, id));
    expect(roles.map((r) => r.key).sort()).toEqual(["admin", "editor", "owner", "reader"]);
    expect(roles.every((r) => r.builtIn)).toBe(true);
    const owner = roles.find((r) => r.key === "owner");
    expect(owner?.grants).toMatchObject({ "workspace.delete": "all", "member.invite": "all" });
  });

  it("lists workspaces for members, all of them for a super-admin", async () => {
    const a = await setup();
    const b = await setup();
    const mine = await call(a.cookies.editor, "GET", "/api/workspaces");
    expect(mine.json()).toEqual([
      { id: a.id, name: expect.any(String), roleKey: "editor", roleName: "Éditeur" },
    ]);
    const all = await call(root, "GET", "/api/workspaces");
    const ids = (all.json() as { id: string }[]).map((w) => w.id);
    expect(ids).toEqual(expect.arrayContaining([a.id, b.id]));
  });

  it("answers 404 for a workspace the caller is not a member of", async () => {
    const a = await setup();
    const b = await setup();
    const res = await call(a.cookies.owner, "GET", `/api/workspaces/${b.id}/members`);
    expect(res.statusCode).toBe(404);
    const patch = await call(a.cookies.owner, "PATCH", `/api/workspaces/${b.id}`, { name: "x" });
    expect(patch.statusCode).toBe(404);
  });

  it("only gives member emails to those who can update members", async () => {
    const s = await setup();
    const asEditor = await call(s.cookies.editor, "GET", `/api/workspaces/${s.id}/members`);
    expect(asEditor.statusCode).toBe(200);
    const list = asEditor.json() as Record<string, unknown>[];
    expect(list).toHaveLength(4);
    for (const m of list) expect(m).not.toHaveProperty("email");
    expect(JSON.stringify(list)).not.toContain("@example.com");

    const asAdmin = await call(s.cookies.admin, "GET", `/api/workspaces/${s.id}/members`);
    expect((asAdmin.json() as { email: string }[]).map((m) => m.email).sort()).toEqual(
      Object.values(s.emails).sort(),
    );
    const asRoot = await call(root, "GET", `/api/workspaces/${s.id}/members`);
    expect(asRoot.json()[0]).toHaveProperty("email");
  });

  it("exposes role and grants as capabilities", async () => {
    const s = await setup();
    const res = await call(s.cookies.reader, "GET", `/api/workspaces/${s.id}/capabilities`);
    expect(res.json()).toEqual({ roleKey: "reader", grants: {} });
    const sa = await call(root, "GET", `/api/workspaces/${s.id}/capabilities`);
    expect(sa.json().roleKey).toBe("owner");
  });

  it("lets only workspace.update holders rename, and only the owner delete", async () => {
    const s = await setup();
    expect(
      (await call(s.cookies.editor, "PATCH", `/api/workspaces/${s.id}`, { name: "X" })).statusCode,
    ).toBe(403);
    const renamed = await call(s.cookies.admin, "PATCH", `/api/workspaces/${s.id}`, {
      name: "Renamed",
    });
    expect(renamed.statusCode).toBe(200);
    const list = await call(s.cookies.admin, "GET", "/api/workspaces");
    expect(list.json()[0].name).toBe("Renamed");

    const adminDelete = await call(s.cookies.admin, "DELETE", `/api/workspaces/${s.id}`);
    expect(adminDelete.statusCode).toBe(403);

    await addProject(s.id, "P1");
    const del = await call(s.cookies.owner, "DELETE", `/api/workspaces/${s.id}`);
    expect(del.statusCode).toBe(204);
    const after = await call(s.cookies.owner, "GET", "/api/workspaces");
    expect(after.json()).toEqual([]);
    const rows = await ctx.db
      .select()
      .from(schema.project)
      .where(eq(schema.project.workspaceId, s.id));
    expect(rows).toHaveLength(0);
  });

  it("refuses to remove the owner and removes others, unassigning their tasks", async () => {
    const s = await setup();
    const rmOwner = await call(
      s.cookies.admin,
      "DELETE",
      `/api/workspaces/${s.id}/members/${s.users.owner.id}`,
    );
    expect(rmOwner.statusCode).toBe(400);

    const p = await addProject(s.id, "RM");
    const colId = createId();
    await ctx.db
      .insert(schema.column)
      .values({ id: colId, projectId: p, name: "Todo", position: 0 });
    const taskId = createId();
    await ctx.db.insert(schema.task).values({
      id: taskId,
      projectId: p,
      number: 1,
      title: "t",
      columnId: colId,
      authorId: s.users.owner.id,
      assigneeId: s.users.editor.id,
      planRank: "a",
      boardRank: "a",
    });

    expect(
      (
        await call(
          s.cookies.reader,
          "DELETE",
          `/api/workspaces/${s.id}/members/${s.users.editor.id}`,
        )
      ).statusCode,
    ).toBe(403);
    const rm = await call(
      s.cookies.admin,
      "DELETE",
      `/api/workspaces/${s.id}/members/${s.users.editor.id}`,
    );
    expect(rm.statusCode).toBe(204);
    const [t] = await ctx.db.select().from(schema.task).where(eq(schema.task.id, taskId));
    expect(t?.assigneeId).toBeNull();
    const again = await call(
      s.cookies.admin,
      "DELETE",
      `/api/workspaces/${s.id}/members/${s.users.editor.id}`,
    );
    expect(again.statusCode).toBe(404);
  });

  it("transfers ownership: target becomes owner, former owner admin", async () => {
    const s = await setup();
    const byAdmin = await call(
      s.cookies.admin,
      "POST",
      `/api/workspaces/${s.id}/transfer-ownership`,
      {
        userId: s.users.admin.id,
      },
    );
    expect(byAdmin.statusCode).toBe(403);
    const res = await call(s.cookies.owner, "POST", `/api/workspaces/${s.id}/transfer-ownership`, {
      userId: s.users.admin.id,
    });
    expect(res.statusCode).toBe(204);
    const list = (await call(root, "GET", `/api/workspaces/${s.id}/members`)).json() as {
      userId: string;
      roleKey: string;
    }[];
    const byUser = Object.fromEntries(list.map((m) => [m.userId, m.roleKey]));
    expect(byUser[s.users.admin.id]).toBe("owner");
    expect(byUser[s.users.owner.id]).toBe("admin");
    expect(list.filter((m) => m.roleKey === "owner")).toHaveLength(1);
  });

  it("treats a super-admin who is also an editor member as owner for administration", async () => {
    const s = await setup();
    const sa = await createUser(ctx, { email: `sa${n}@example.com`, superAdmin: true });
    await addMember(ctx, { workspaceId: s.id, userId: sa.id, roleKey: "editor" });
    const cookie = await signIn(ctx.app, `sa${n}@example.com`);

    const caps = await call(cookie, "GET", `/api/workspaces/${s.id}/capabilities`);
    expect(caps.json().grants).toMatchObject({ "workspace.delete": "all" });
    expect(caps.json().roleKey).toBe("editor");
    const list = await call(cookie, "GET", "/api/workspaces");
    expect(
      (list.json() as { id: string; roleKey: string }[]).find((w) => w.id === s.id)?.roleKey,
    ).toBe("editor");

    const transfer = await call(cookie, "POST", `/api/workspaces/${s.id}/transfer-ownership`, {
      userId: s.users.admin.id,
    });
    expect(transfer.statusCode).toBe(204);
    const del = await call(cookie, "DELETE", `/api/workspaces/${s.id}`);
    expect(del.statusCode).toBe(204);
  });

  it("refuses to transfer ownership to a non-member", async () => {
    const s = await setup();
    const stranger = await createUser(ctx, { email: `stranger${n}@example.com` });
    const res = await call(s.cookies.owner, "POST", `/api/workspaces/${s.id}/transfer-ownership`, {
      userId: stranger.id,
    });
    expect(res.statusCode).toBe(404);
  });

  it("updates a member's role and project access under the rules", async () => {
    const s = await setup();
    const p1 = await addProject(s.id, "A");
    const url = (u: string) => `/api/workspaces/${s.id}/members/${u}`;

    expect(
      (await call(s.cookies.editor, "PATCH", url(s.users.reader.id), { roleKey: "editor" }))
        .statusCode,
    ).toBe(403);
    expect(
      (await call(s.cookies.admin, "PATCH", url(s.users.reader.id), { roleKey: "owner" }))
        .statusCode,
    ).toBe(400);
    expect(
      (await call(s.cookies.admin, "PATCH", url(s.users.admin.id), { roleKey: "reader" }))
        .statusCode,
    ).toBe(400);
    expect(
      (await call(s.cookies.admin, "PATCH", url(s.users.owner.id), { roleKey: "reader" }))
        .statusCode,
    ).toBe(400);
    expect(
      (await call(s.cookies.admin, "PATCH", url(s.users.reader.id), { roleKey: "nope" }))
        .statusCode,
    ).toBe(400);
    const foreign = await addProject((await setup()).id, "F");
    expect(
      (
        await call(s.cookies.admin, "PATCH", url(s.users.reader.id), {
          projectAccess: { projectIds: [foreign] },
        })
      ).statusCode,
    ).toBe(400);

    const ok = await call(s.cookies.admin, "PATCH", url(s.users.reader.id), {
      roleKey: "editor",
      projectAccess: { projectIds: [p1] },
    });
    expect(ok.statusCode).toBe(204);
    const m = (await call(s.cookies.admin, "GET", `/api/workspaces/${s.id}/members`)).json() as {
      userId: string;
      roleKey: string;
      projectAccess: unknown;
    }[];
    const reader = m.find((x) => x.userId === s.users.reader.id);
    expect(reader).toMatchObject({ roleKey: "editor", projectAccess: { projectIds: [p1] } });

    await call(s.cookies.admin, "PATCH", url(s.users.reader.id), { projectAccess: "all" });
    const again = (
      await call(s.cookies.admin, "GET", `/api/workspaces/${s.id}/members`)
    ).json() as {
      userId: string;
      projectAccess: unknown;
    }[];
    expect(again.find((x) => x.userId === s.users.reader.id)?.projectAccess).toBe("all");
  });
});
