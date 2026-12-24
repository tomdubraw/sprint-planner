import { schema } from "@sp/db";
import { eq } from "drizzle-orm";
import type { createTestContext } from "../testing/context";
import { addMember, createUser, signIn } from "../testing/factories";
import { connectLive, listenLive } from "../testing/live-client";

export type Ctx = Awaited<ReturnType<typeof createTestContext>>;
export type Method = "GET" | "POST" | "PATCH" | "PUT" | "DELETE";

/** Espaces, membres, projets et tâches de test, et connexions temps réel sur un vrai serveur. */
export async function liveFixture(ctx: Ctx) {
  await createUser(ctx, { email: "root@example.com", superAdmin: true });
  const root = await signIn(ctx.app, "root@example.com");
  const base = await listenLive(ctx.app);
  let n = 0;

  const call = (cookie: string, method: Method, url: string, payload?: object) =>
    ctx.app.inject({ method, url, headers: { cookie }, payload });

  async function mkWorkspace() {
    n++;
    const ownerEmail = `live-owner${n}@example.com`;
    const owner = await createUser(ctx, { email: ownerEmail });
    const res = await call(root, "POST", "/api/workspaces", { name: `WS ${n}`, ownerEmail });
    return {
      ws: res.json().id as string,
      owner: await signIn(ctx.app, ownerEmail),
      ownerId: owner.id,
    };
  }

  async function mkProject(ws: string, cookie: string, key: string) {
    const res = await call(cookie, "POST", `/api/workspaces/${ws}/projects`, { name: key, key });
    return res.json().id as string;
  }

  async function mkMember(ws: string, roleKey: string, projectIds: string[] | null = null) {
    n++;
    const email = `live-m${n}@example.com`;
    const user = await createUser(ctx, { email });
    await addMember(ctx, { workspaceId: ws, userId: user.id, roleKey, projectIds });
    return { user, email, cookie: await signIn(ctx.app, email) };
  }

  async function mkTask(cookie: string, projectId: string, title = "T") {
    const res = await call(cookie, "POST", `/api/projects/${projectId}/tasks`, { title });
    return res.json().id as string;
  }

  const live = (
    cookie: string,
    projectId: string,
    opts?: { origin?: string; autoPong?: boolean },
  ) => connectLive(base, `/api/projects/${projectId}/live`, { cookie, ...opts });

  const sessionRow = async (email: string) => {
    const [row] = await ctx.db
      .select({ session: schema.session })
      .from(schema.session)
      .innerJoin(schema.user, eq(schema.user.id, schema.session.userId))
      .where(eq(schema.user.email, email));
    return row?.session;
  };

  return { root, base, call, mkWorkspace, mkProject, mkMember, mkTask, live, sessionRow };
}
