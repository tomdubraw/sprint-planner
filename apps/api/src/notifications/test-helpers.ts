import { schema } from "@sp/db";
import { asc, eq } from "drizzle-orm";
import { expect } from "vitest";
import type { TestContext } from "../testing/context";
import { addMember, createUser, signIn } from "../testing/factories";

export type Person = { id: string; name: string; email: string; cookie: string };
type Id = { id: string };
type Method = "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
export type NotificationFixtures = Awaited<ReturnType<typeof notificationFixtures>>;
export type NotificationSetup = Awaited<ReturnType<NotificationFixtures["setup"]>>;

/**
 * Personnes communes à un fichier de tests, et `setup()` : un espace neuf, deux projets et aucune
 * notification en base. `root` est super-admin sans être membre ; `lim` ne voit que `int`.
 */
export async function notificationFixtures(ctx: TestContext) {
  const person = async (name: string, superAdmin = false): Promise<Person> => {
    const email = `${name}@example.com`;
    const { id } = await createUser(ctx, { email, name, superAdmin });
    return { id, name, email, cookie: await signIn(ctx.app, email) };
  };
  const root = await person("root", true);
  const owner = await person("owner");
  const ann = await person("ann");
  const bob = await person("bob");
  const cat = await person("cat");
  const lim = await person("lim");

  const call = (who: Person, method: Method, url: string, payload?: object) =>
    ctx.app.inject({ method, url, headers: { cookie: who.cookie }, payload });
  /** `call` qui doit réussir ; rend le corps. */
  const send = async <T = Id>(who: Person, method: Method, url: string, payload?: object) => {
    const res = await call(who, method, url, payload);
    expect(res.statusCode, `${method} ${url} ${res.body}`).toBeLessThan(300);
    return (res.body ? res.json() : undefined) as T;
  };

  const forget = () => ctx.db.delete(schema.notification);
  /** Types reçus par chacun, dans l'ordre : `{ ann: ["assigned"] }`. */
  const received = async () => {
    const rows = await ctx.db
      .select({ name: schema.user.name, type: schema.notification.type })
      .from(schema.notification)
      .innerJoin(schema.user, eq(schema.user.id, schema.notification.userId))
      .orderBy(asc(schema.notification.id));
    const byName: Record<string, string[]> = {};
    for (const { name, type } of rows) byName[name] = [...(byName[name] ?? []), type];
    return byName;
  };

  async function setup() {
    const ws = await send(root, "POST", "/api/workspaces", {
      name: "Atelier",
      ownerEmail: owner.email,
    });
    const project = (key: string) =>
      send(owner, "POST", `/api/workspaces/${ws.id}/projects`, { name: key.toLowerCase(), key });
    const web = await project("WEB");
    const int = await project("INT");
    const join = (who: Person, projectIds: string[] | null = null) =>
      addMember(ctx, { workspaceId: ws.id, userId: who.id, roleKey: "editor", projectIds });
    for (const who of [ann, bob, cat]) await join(who);
    await join(lim, [int.id]);

    const task = (who: Person, body: object = {}, projectId = web.id) =>
      send(who, "POST", `/api/projects/${projectId}/tasks`, { title: "Page", ...body });
    const comment = (who: Person, taskId: string) =>
      send(who, "POST", `/api/tasks/${taskId}/comments`, { body: "Bonjour" });
    const [todo, doing] = await send<[Id, Id]>(owner, "GET", `/api/projects/${web.id}/columns`);
    const move = (who: Person, taskId: string, columnId: string) =>
      send(who, "POST", `/api/tasks/${taskId}/move-board`, { columnId });
    const moveToProject = (who: Person, taskId: string, projectId: string) =>
      send(who, "POST", `/api/tasks/${taskId}/move-project`, { projectId });
    const sprint = (projectId = web.id) =>
      send(owner, "POST", `/api/projects/${projectId}/sprints`, {});
    const dates = { startDate: "2026-12-01", endDate: "2026-12-14" };
    const start = (who: Person, sprintId: string) =>
      send(who, "POST", `/api/sprints/${sprintId}/start`, dates);
    const close = (who: Person, sprintId: string) =>
      send(who, "POST", `/api/sprints/${sprintId}/close`, { destination: { type: "backlog" } });
    /** Restreint `who` aux projets donnés ; sa ligne de membre reste. */
    const limit = (who: Person, projectIds: string[]) =>
      send(owner, "PATCH", `/api/workspaces/${ws.id}/members/${who.id}`, {
        projectAccess: { projectIds },
      });
    const remove = (who: Person) =>
      send(owner, "DELETE", `/api/workspaces/${ws.id}/members/${who.id}`);
    await forget();
    return {
      ws,
      web,
      int,
      todo,
      doing,
      dates,
      task,
      comment,
      move,
      moveToProject,
      sprint,
      start,
      close,
      join,
      limit,
      remove,
    };
  }

  return { root, owner, ann, bob, cat, lim, person, call, send, forget, received, setup };
}
