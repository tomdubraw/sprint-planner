import { createId } from "@paralleldrive/cuid2";
import { schema } from "@sp/db";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestContext } from "../testing/context";
import { addMember, createUser, signIn } from "../testing/factories";
import { requireProject } from "./access";

type Ctx = Awaited<ReturnType<typeof createTestContext>>;

describe("requireProject with several resource params", () => {
  let ctx: Ctx;
  let root: string;

  beforeAll(async () => {
    ctx = await createTestContext();
    ctx.app.get(
      "/test/:projectId/tasks/:taskId",
      { preHandler: requireProject() },
      async (request) => ({ projectId: request.project.id }),
    );
    await createUser(ctx, { email: "root@example.com", superAdmin: true });
    root = await signIn(ctx.app, "root@example.com");
  });
  afterAll(() => ctx.close());

  it("404s when a second param belongs to a project the caller cannot see, 200 when consistent", async () => {
    const ownerEmail = "owner@example.com";
    const owner = await createUser(ctx, { email: ownerEmail });
    const ws = (
      await ctx.app.inject({
        method: "POST",
        url: "/api/workspaces",
        headers: { cookie: root },
        payload: { name: "WS", ownerEmail },
      })
    ).json().id as string;
    const ownerCookie = await signIn(ctx.app, ownerEmail);
    const mkProject = async (key: string) =>
      (
        await ctx.app.inject({
          method: "POST",
          url: `/api/workspaces/${ws}/projects`,
          headers: { cookie: ownerCookie },
          payload: { name: key, key },
        })
      ).json().id as string;
    const p1 = await mkProject("ONE");
    const p2 = await mkProject("TWO");
    const mkTask = async (projectId: string) => {
      const [col] = await ctx.db
        .select()
        .from(schema.column)
        .where(eq(schema.column.projectId, projectId));
      const id = createId();
      await ctx.db.insert(schema.task).values({
        id,
        projectId,
        number: 1,
        title: "t",
        columnId: col?.id as string,
        authorId: owner.id,
        planRank: "a",
        boardRank: "a",
      });
      return id;
    };
    const t1 = await mkTask(p1);
    const t2 = await mkTask(p2);

    const limitedUser = await createUser(ctx, { email: "limited@example.com" });
    await addMember(ctx, {
      workspaceId: ws,
      userId: limitedUser.id,
      roleKey: "admin",
      projectIds: [p1],
    });
    const limited = await signIn(ctx.app, "limited@example.com");
    const get = (cookie: string, url: string) =>
      ctx.app.inject({ method: "GET", url, headers: { cookie } });

    expect((await get(limited, `/test/${p1}/tasks/${t1}`)).statusCode).toBe(200);
    expect((await get(limited, `/test/${p1}/tasks/${t2}`)).statusCode).toBe(404);
    // Même un appelant qui voit les deux projets ne peut pas mélanger les ressources.
    expect((await get(ownerCookie, `/test/${p1}/tasks/${t2}`)).statusCode).toBe(404);
    expect((await get(ownerCookie, `/test/${p1}/tasks/${t1}`)).statusCode).toBe(200);
  });
});
