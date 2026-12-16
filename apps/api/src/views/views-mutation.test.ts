import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestContext } from "../testing/context";
import { createUser, signIn } from "../testing/factories";

type Ctx = Awaited<ReturnType<typeof createTestContext>>;
type Sprint = { id: string; number: number; name: string };

describe("backlog view: closed sprints (mutation hardening)", () => {
  let ctx: Ctx;
  let root: string;

  beforeAll(async () => {
    ctx = await createTestContext();
    await createUser(ctx, { email: "root@example.com", superAdmin: true });
    root = await signIn(ctx.app, "root@example.com");
  });
  afterAll(() => ctx.close());

  const call = (cookie: string, method: "GET" | "POST", url: string, payload?: object) =>
    ctx.app.inject({ method, url, headers: { cookie }, payload });

  it("lists only closed sprints, with exactly id, number, name and an ISO closedAt", async () => {
    await createUser(ctx, { email: "views-mut@example.com" });
    const ws = (
      await call(root, "POST", "/api/workspaces", {
        name: "WS",
        ownerEmail: "views-mut@example.com",
      })
    ).json().id as string;
    const cookie = await signIn(ctx.app, "views-mut@example.com");
    const project = (
      await call(cookie, "POST", `/api/workspaces/${ws}/projects`, { name: "Web", key: "WEB" })
    ).json() as { id: string };
    const mk = async (name: string) =>
      (
        await call(cookie, "POST", `/api/projects/${project.id}/sprints`, { name })
      ).json() as Sprint;
    const closedOne = await mk("Done one");
    const active = await mk("Active");
    const planned = await mk("Planned");

    await call(cookie, "POST", `/api/sprints/${closedOne.id}/start`, {
      startDate: "2026-12-01",
      endDate: "2026-12-14",
    });
    const before = Date.now();
    await call(cookie, "POST", `/api/sprints/${closedOne.id}/close`, {
      destination: { type: "backlog" },
    });
    const after = Date.now();
    await call(cookie, "POST", `/api/sprints/${active.id}/start`, {
      startDate: "2026-12-15",
      endDate: "2026-12-28",
    });

    const view = (await call(cookie, "GET", `/api/projects/${project.id}/backlog`)).json() as {
      sprints: { id: string }[];
      closedSprints: unknown[];
    };
    expect(view.sprints.map((x) => x.id)).toEqual([active.id, planned.id]);
    expect(view.closedSprints).toHaveLength(1);
    const [entry] = view.closedSprints as {
      id: string;
      number: number;
      name: string;
      closedAt: string;
    }[];
    expect(Object.keys(entry as object).sort()).toEqual(["closedAt", "id", "name", "number"]);
    expect(entry).toMatchObject({ id: closedOne.id, number: 1, name: "Done one" });
    const at = Date.parse((entry as { closedAt: string }).closedAt);
    expect(new Date(at).toISOString()).toBe((entry as { closedAt: string }).closedAt);
    expect(at).toBeGreaterThanOrEqual(before - 1000);
    expect(at).toBeLessThanOrEqual(after + 1000);
  });
});
