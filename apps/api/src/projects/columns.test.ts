import { createId } from "@paralleldrive/cuid2";
import { schema } from "@sp/db";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestContext } from "../testing/context";
import { addMember, createUser, signIn } from "../testing/factories";

type Ctx = Awaited<ReturnType<typeof createTestContext>>;
type Col = { id: string; name: string; isDone: boolean; position: number };

describe("project columns", () => {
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

  async function setup(key = "COL") {
    n++;
    const email = `owner${n}@example.com`;
    const owner = await createUser(ctx, { email });
    const ws = (
      await call(root, "POST", "/api/workspaces", { name: `WS ${n}`, ownerEmail: email })
    ).json().id as string;
    const cookie = await signIn(ctx.app, email);
    const project = (
      await call(cookie, "POST", `/api/workspaces/${ws}/projects`, { name: key, key })
    ).json();
    const columns = async (): Promise<Col[]> =>
      (await call(cookie, "GET", `/api/projects/${project.id}/columns`)).json();
    return { cookie, project, columns, ownerId: owner.id, ws };
  }

  it("appends a column in last position", async () => {
    const { cookie, project, columns } = await setup();
    const res = await call(cookie, "POST", `/api/projects/${project.id}/columns`, {
      name: "Bloqué",
      isDone: false,
    });
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({ name: "Bloqué", position: 4 });
    expect((await columns()).map((c) => c.name).at(-1)).toBe("Bloqué");
  });

  it("renames, toggles isDone and moves a column to a 0-based index, renumbering contiguously", async () => {
    const { cookie, columns } = await setup();
    const [todo, doing, review, done] = await columns();
    const moved = await call(cookie, "PATCH", `/api/columns/${done?.id}`, {
      name: "Livré",
      position: 0,
    });
    expect(moved.statusCode).toBe(200);
    expect(moved.json()).toMatchObject({ name: "Livré", position: 0, isDone: true });
    const after = await columns();
    expect(after.map((c) => c.id)).toEqual([done?.id, todo?.id, doing?.id, review?.id]);
    expect(after.map((c) => c.position)).toEqual([0, 1, 2, 3]);

    await call(cookie, "PATCH", `/api/columns/${todo?.id}`, { position: 99 });
    const last = await columns();
    expect(last.at(-1)?.id).toBe(todo?.id);
    expect(last.map((c) => c.position)).toEqual([0, 1, 2, 3]);
  });

  it("refuses to leave the project without a done column or without a non-done column", async () => {
    const { cookie, columns } = await setup();
    const cols = await columns();
    const done = cols.find((c) => c.isDone);
    const res = await call(cookie, "PATCH", `/api/columns/${done?.id}`, { isDone: false });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe("VALIDATION");

    // Marque les trois colonnes non terminées comme terminées sauf une, puis la dernière.
    const nonDone = cols.filter((c) => !c.isDone);
    for (const c of nonDone.slice(0, 2)) {
      expect(
        (await call(cookie, "PATCH", `/api/columns/${c.id}`, { isDone: true })).statusCode,
      ).toBe(200);
    }
    const lastNonDone = nonDone[2];
    expect(
      (await call(cookie, "PATCH", `/api/columns/${lastNonDone?.id}`, { isDone: true })).statusCode,
    ).toBe(400);
    expect((await call(cookie, "DELETE", `/api/columns/${lastNonDone?.id}`)).statusCode).toBe(400);
  });

  it("refuses to delete the only done column or the only non-done column", async () => {
    const { cookie, columns } = await setup();
    const cols = await columns();
    const done = cols.find((c) => c.isDone);
    expect((await call(cookie, "DELETE", `/api/columns/${done?.id}`)).statusCode).toBe(400);
    for (const c of cols.filter((c) => !c.isDone).slice(0, 2)) {
      expect((await call(cookie, "DELETE", `/api/columns/${c.id}`)).statusCode).toBe(204);
    }
    const left = await columns();
    expect(left.map((c) => c.position)).toEqual([0, 1]);
    const lastNonDone = left.find((c) => !c.isDone);
    expect((await call(cookie, "DELETE", `/api/columns/${lastNonDone?.id}`)).statusCode).toBe(400);
  });

  it("deletes a non-empty column only with a valid moveTo and moves its tasks", async () => {
    const { cookie, columns, project, ownerId } = await setup("DEL");
    const other = await setup("OTH");
    const [todo, doing] = await columns();
    const [foreign] = await other.columns();
    const taskId = createId();
    await ctx.db.insert(schema.task).values({
      id: taskId,
      projectId: project.id,
      number: 1,
      title: "t",
      columnId: todo?.id as string,
      authorId: ownerId,
      planRank: "a",
      boardRank: "a",
    });

    const none = await call(cookie, "DELETE", `/api/columns/${todo?.id}`);
    expect(none.statusCode).toBe(400);
    const cross = await call(cookie, "DELETE", `/api/columns/${todo?.id}?moveTo=${foreign?.id}`);
    expect(cross.statusCode).toBe(400);
    const self = await call(cookie, "DELETE", `/api/columns/${todo?.id}?moveTo=${todo?.id}`);
    expect(self.statusCode).toBe(400);
    expect(await columns()).toHaveLength(4);

    const ok = await call(cookie, "DELETE", `/api/columns/${todo?.id}?moveTo=${doing?.id}`);
    expect(ok.statusCode).toBe(204);
    const [row] = await ctx.db.select().from(schema.task).where(eq(schema.task.id, taskId));
    expect(row?.columnId).toBe(doing?.id);
    const after = await columns();
    expect(after).toHaveLength(3);
    expect(after.map((c) => c.position)).toEqual([0, 1, 2]);
  });

  it("returns 403 when a member without project.update edits columns", async () => {
    const { project, columns, ws } = await setup();
    const email = `reader-${createId()}@example.com`;
    const u = await createUser(ctx, { email });
    await addMember(ctx, { workspaceId: ws, userId: u.id, roleKey: "reader" });
    const reader = await signIn(ctx.app, email);
    const [c] = await columns();
    expect((await call(reader, "GET", `/api/projects/${project.id}/columns`)).statusCode).toBe(200);
    expect((await call(reader, "PATCH", `/api/columns/${c?.id}`, { name: "x" })).statusCode).toBe(
      403,
    );
    expect(
      (
        await call(reader, "POST", `/api/projects/${project.id}/columns`, {
          name: "x",
          isDone: false,
        })
      ).statusCode,
    ).toBe(403);
  });
});
