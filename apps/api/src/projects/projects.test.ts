import { createId } from "@paralleldrive/cuid2";
import { schema } from "@sp/db";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestContext } from "../testing/context";
import { addMember, createUser, signIn } from "../testing/factories";

type Ctx = Awaited<ReturnType<typeof createTestContext>>;

describe("projects and per-project access", () => {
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

  async function setup() {
    n++;
    const ownerEmail = `owner${n}@example.com`;
    await createUser(ctx, { email: ownerEmail });
    const res = await call(root, "POST", "/api/workspaces", {
      name: `WS ${n}`,
      ownerEmail,
    });
    const id = res.json().id as string;
    const owner = await signIn(ctx.app, ownerEmail);
    const mk = async (roleKey: string, projectIds?: string[]) => {
      const email = `${roleKey}${n}-${createId()}@example.com`;
      const u = await createUser(ctx, { email });
      const memberId = await addMember(ctx, {
        workspaceId: id,
        userId: u.id,
        roleKey,
        projectIds: projectIds ?? null,
      });
      return { cookie: await signIn(ctx.app, email), userId: u.id, memberId };
    };
    return { id, owner, mk };
  }

  const createProject = async (cookie: string, ws: string, key: string, name = key) => {
    const res = await call(cookie, "POST", `/api/workspaces/${ws}/projects`, { name, key });
    return res;
  };

  it("creates a project with the four default columns, only the last is done", async () => {
    const { id, owner } = await setup();
    const res = await createProject(owner, id, "WEB", "Web");
    expect(res.statusCode).toBe(201);
    const project = res.json();
    expect(project).toMatchObject({ key: "WEB", name: "Web", archivedAt: null });
    const cols = (await call(owner, "GET", `/api/projects/${project.id}/columns`)).json();
    expect(cols.map((c: { name: string }) => c.name)).toEqual([
      "À faire",
      "En cours",
      "En revue",
      "Terminé",
    ]);
    expect(cols.map((c: { position: number }) => c.position)).toEqual([0, 1, 2, 3]);
    expect(cols.map((c: { isDone: boolean }) => c.isDone)).toEqual([false, false, false, true]);
  });

  it("validates the key, 409 on duplicates in a workspace, accepts it in another", async () => {
    const a = await setup();
    const b = await setup();
    expect((await createProject(a.owner, a.id, "web")).statusCode).toBe(400);
    expect((await createProject(a.owner, a.id, "W")).statusCode).toBe(400);
    expect((await createProject(a.owner, a.id, "ABCDEFGHIJK")).statusCode).toBe(400);
    expect((await createProject(a.owner, a.id, "WEB")).statusCode).toBe(201);
    const dup = await createProject(a.owner, a.id, "WEB");
    expect(dup.statusCode).toBe(409);
    expect(dup.json().error.code).toBe("CONFLICT");
    expect((await createProject(b.owner, b.id, "WEB")).statusCode).toBe(201);
  });

  it("forbids a reader from creating a project (403)", async () => {
    const { id, mk } = await setup();
    const reader = await mk("reader");
    expect((await createProject(reader.cookie, id, "RDR")).statusCode).toBe(403);
  });

  it("hides projects outside a limited member's scope (404) and lists only theirs", async () => {
    const { id, owner, mk } = await setup();
    const p1 = (await createProject(owner, id, "PONE")).json();
    const p2 = (await createProject(owner, id, "PTWO")).json();
    const limited = await mk("admin", [p1.id]);

    const list = (await call(limited.cookie, "GET", `/api/workspaces/${id}/projects`)).json();
    expect(list.map((p: { id: string }) => p.id)).toEqual([p1.id]);
    expect((await call(limited.cookie, "GET", `/api/projects/${p1.id}`)).statusCode).toBe(200);
    expect((await call(limited.cookie, "GET", `/api/projects/${p2.id}`)).statusCode).toBe(404);
    expect((await call(limited.cookie, "GET", `/api/projects/${p2.id}/columns`)).statusCode).toBe(
      404,
    );

    const [col2] = await ctx.db
      .select()
      .from(schema.column)
      .where(eq(schema.column.projectId, p2.id));
    const patch = await call(limited.cookie, "PATCH", `/api/columns/${col2?.id}`, { name: "x" });
    expect(patch.statusCode).toBe(404);
    expect(patch.json().error.code).toBe("NOT_FOUND");
    expect((await call(limited.cookie, "DELETE", `/api/columns/${col2?.id}`)).statusCode).toBe(404);
  });

  it("returns 404 for unknown resources and for callers outside the workspace", async () => {
    const a = await setup();
    const b = await setup();
    const p = (await createProject(a.owner, a.id, "AAA")).json();
    expect((await call(a.owner, "GET", "/api/projects/nope")).statusCode).toBe(404);
    expect((await call(b.owner, "GET", `/api/projects/${p.id}`)).statusCode).toBe(404);
    expect((await call(b.owner, "PATCH", `/api/projects/${p.id}`, { name: "x" })).statusCode).toBe(
      404,
    );
  });

  it("lets a super-admin who is not a member manage the project", async () => {
    const { id, owner } = await setup();
    const p = (await createProject(owner, id, "SUP")).json();
    expect((await call(root, "GET", `/api/projects/${p.id}`)).statusCode).toBe(200);
    const created = await createProject(root, id, "SUP2");
    expect(created.statusCode).toBe(201);
  });

  it("keeps access for a limited member who creates a project", async () => {
    const { id, owner, mk } = await setup();
    const p1 = (await createProject(owner, id, "ONE")).json();
    const limited = await mk("admin", [p1.id]);
    const created = (await createProject(limited.cookie, id, "MINE")).json();
    const rows = await ctx.db
      .select()
      .from(schema.workspaceMemberProject)
      .where(eq(schema.workspaceMemberProject.memberId, limited.memberId));
    expect(rows.map((r) => r.projectId).sort()).toEqual([p1.id, created.id].sort());
    const list = (await call(limited.cookie, "GET", `/api/workspaces/${id}/projects`)).json();
    expect(list.map((p: { key: string }) => p.key).sort()).toEqual(["MINE", "ONE"]);
  });

  it("updates, archives (hidden from list, still readable) and deletes a project", async () => {
    const { id, owner, mk } = await setup();
    const p = (await createProject(owner, id, "UPD", "Old")).json();
    const patched = await call(owner, "PATCH", `/api/projects/${p.id}`, {
      name: "New",
      defaultSprintDays: 7,
    });
    expect(patched.json()).toMatchObject({ name: "New", defaultSprintDays: 7 });

    const editor = await mk("editor");
    expect(
      (await call(editor.cookie, "PATCH", `/api/projects/${p.id}`, { name: "z" })).statusCode,
    ).toBe(403);
    expect((await call(editor.cookie, "DELETE", `/api/projects/${p.id}`)).statusCode).toBe(403);

    expect((await call(owner, "POST", `/api/projects/${p.id}/archive`)).statusCode).toBe(204);
    const list = (await call(owner, "GET", `/api/workspaces/${id}/projects`)).json();
    expect(list).toEqual([]);
    const got = (await call(owner, "GET", `/api/projects/${p.id}`)).json();
    expect(got.archivedAt).toEqual(expect.any(String));

    expect((await call(owner, "DELETE", `/api/projects/${p.id}`)).statusCode).toBe(204);
    expect((await call(owner, "GET", `/api/projects/${p.id}`)).statusCode).toBe(404);
    const cols = await ctx.db.select().from(schema.column).where(eq(schema.column.projectId, p.id));
    expect(cols).toEqual([]);
  });
});
