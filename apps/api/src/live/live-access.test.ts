import { schema } from "@sp/db";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { captureLogger } from "../testing/capture-logger";
import { createTestContext } from "../testing/context";
import { type Ctx, liveFixture } from "./test-helpers";

describe("live access", () => {
  let ctx: Ctx;
  let f: Awaited<ReturnType<typeof liveFixture>>;

  beforeAll(async () => {
    ctx = await createTestContext();
    f = await liveFixture(ctx);
  });
  afterAll(() => ctx.close());

  const workspace = { type: "workspace" };

  async function setup() {
    const { ws, owner } = await f.mkWorkspace();
    const a = await f.mkProject(ws, owner, "AAA");
    const b = await f.mkProject(ws, owner, "BBB");
    const member = await f.mkMember(ws, "editor");
    const stay = await f.live(owner, a);
    const gone = await f.live(member.cookie, a);
    return { ws, owner, a, b, member, stay, gone };
  }

  /** Le seul signal reçu par `stay` est celui de l'écriture : `gone` est fermé avant, sans rien recevoir. */
  async function expectClosedOnly(
    s: Awaited<ReturnType<typeof setup>>,
    code: number,
  ): Promise<void> {
    expect(await s.gone.closed).toBe(code);
    await ctx.app.live.settled();
    expect(s.gone.received).toEqual([]);
    expect(await s.stay.next()).toEqual(expect.objectContaining({ type: expect.any(String) }));
    expect(s.stay.ws.readyState).toBe(s.stay.ws.OPEN);
  }

  it("closes a removed member with 4404 and keeps the others", async () => {
    const s = await setup();
    const res = await f.call(
      s.owner,
      "DELETE",
      `/api/workspaces/${s.ws}/members/${s.member.user.id}`,
    );
    expect(res.statusCode).toBe(204);
    await expectClosedOnly(s, 4404);
  });

  it("closes a member whose projects are narrowed to others", async () => {
    const s = await setup();
    const res = await f.call(
      s.owner,
      "PATCH",
      `/api/workspaces/${s.ws}/members/${s.member.user.id}`,
      {
        projectAccess: { projectIds: [s.b] },
      },
    );
    expect(res.statusCode).toBe(204);
    await expectClosedOnly(s, 4404);
  });

  it("closes a disabled account with 4401", async () => {
    const s = await setup();
    const res = await f.call(f.root, "PATCH", `/api/admin/users/${s.member.user.id}`, {
      disabled: true,
    });
    expect(res.statusCode).toBe(200);
    await expectClosedOnly(s, 4401);
  });

  it("closes everyone when the project is deleted", async () => {
    const s = await setup();
    const res = await f.call(s.owner, "DELETE", `/api/projects/${s.a}`);
    expect(res.statusCode).toBe(204);
    expect(await s.gone.closed).toBe(4404);
    expect(await s.stay.closed).toBe(4404);
    expect(s.gone.received).toEqual([]);
    expect(s.stay.received).toEqual([]);
  });

  it("closes everyone when the workspace is deleted", async () => {
    const s = await setup();
    const res = await f.call(s.owner, "DELETE", `/api/workspaces/${s.ws}`);
    expect(res.statusCode).toBe(204);
    expect(await s.gone.closed).toBe(4404);
    expect(await s.stay.closed).toBe(4404);
    expect(s.gone.received).toEqual([]);
    expect(s.stay.received).toEqual([]);
  });

  it("closes a non-member super-admin when the right is removed", async () => {
    const { ws, owner } = await f.mkWorkspace();
    const a = await f.mkProject(ws, owner, "AAA");
    const admin = await f.mkMember(ws, "editor");
    await f.call(f.root, "PATCH", `/api/admin/users/${admin.user.id}`, { isSuperAdmin: true });
    await ctx.db
      .delete(schema.workspaceMember)
      .where(
        and(
          eq(schema.workspaceMember.workspaceId, ws),
          eq(schema.workspaceMember.userId, admin.user.id),
        ),
      );
    // Le signal de la première écriture part en file : il ne doit pas atteindre la connexion qui suit.
    await ctx.app.live.settled();
    const superAdmin = await f.live(admin.cookie, a);
    const res = await f.call(f.root, "PATCH", `/api/admin/users/${admin.user.id}`, {
      isSuperAdmin: false,
    });
    expect(res.statusCode).toBe(200);
    expect(await superAdmin.closed).toBe(4404);
    expect(superAdmin.received).toEqual([]);
  });

  it("rechecks before signalling: a connection that lost access gets the signal of the next write nowhere", async () => {
    const s = await setup();
    await ctx.db
      .delete(schema.workspaceMember)
      .where(eq(schema.workspaceMember.userId, s.member.user.id));
    const res = await f.call(s.owner, "POST", `/api/workspaces/${s.ws}/labels`, {
      name: "x",
      color: "red",
    });
    expect(res.statusCode).toBe(201);
    await expectClosedOnly(s, 4404);
    expect(s.stay.received).toEqual([workspace]);
  });

  it("leaves nothing in the hub for a connection closed while it was being opened", async () => {
    const { ws, owner } = await f.mkWorkspace();
    const a = await f.mkProject(ws, owner, "AAA");
    const before = ctx.app.live.size;
    const c = await f.live(owner, a);
    c.ws.terminate();
    await c.closed;
    await vi.waitFor(() => expect(ctx.app.live.size).toBe(before));
  });
});

describe("live heartbeat", () => {
  let ctx: Ctx;
  let f: Awaited<ReturnType<typeof liveFixture>>;

  beforeAll(async () => {
    ctx = await createTestContext({ liveHeartbeatMs: 40 });
    f = await liveFixture(ctx);
  });
  afterAll(() => ctx.close());

  async function setup() {
    const { ws, owner } = await f.mkWorkspace();
    const a = await f.mkProject(ws, owner, "AAA");
    const member = await f.mkMember(ws, "editor");
    return { a, member };
  }

  it("closes with 4401 when the session is deleted", async () => {
    const { a, member } = await setup();
    const client = await f.live(member.cookie, a);
    await ctx.db.delete(schema.session).where(eq(schema.session.userId, member.user.id));
    expect(await client.closed).toBe(4401);
  });

  it("closes with 4401 when the session has expired", async () => {
    const { a, member } = await setup();
    const client = await f.live(member.cookie, a);
    await ctx.db
      .update(schema.session)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(schema.session.userId, member.user.id));
    expect(await client.closed).toBe(4401);
  });

  it("does not extend the session it checks", async () => {
    const { a, member } = await setup();
    const client = await f.live(member.cookie, a);
    // La connexion elle-même relit la session comme toute requête : on fixe l'échéance après elle,
    // assez proche pour que toute lecture ordinaire la prolonge.
    const soon = new Date(Date.now() + 3_600_000);
    await ctx.db
      .update(schema.session)
      .set({ expiresAt: soon })
      .where(eq(schema.session.userId, member.user.id));
    let pings = 0;
    const fourPings = new Promise<void>((resolve) =>
      client.ws.on("ping", () => {
        pings++;
        if (pings === 4) resolve();
      }),
    );
    await fourPings;
    expect((await f.sessionRow(member.email))?.expiresAt).toEqual(soon);
  });

  it("does not extend the session when connecting", async () => {
    const { a, member } = await setup();
    const soon = new Date(Date.now() + 3_600_000);
    await ctx.db
      .update(schema.session)
      .set({ expiresAt: soon })
      .where(eq(schema.session.userId, member.user.id));
    const client = await f.live(member.cookie, a);
    client.ws.close();
    expect((await f.sessionRow(member.email))?.expiresAt).toEqual(soon);
  });

  it("terminates a client that does not answer pings", async () => {
    const { a, member } = await setup();
    const client = await f.live(member.cookie, a, { autoPong: false });
    expect(await client.closed).toBe(1006);
  });
});

describe("live shutdown", () => {
  it("lets app.close() finish with open connections", async () => {
    const ctx = await createTestContext();
    const f = await liveFixture(ctx);
    const { ws, owner } = await f.mkWorkspace();
    const a = await f.mkProject(ws, owner, "AAA");
    const client = await f.live(owner, a, { autoPong: false });
    await ctx.close();
    await client.closed;
    expect(ctx.app.live.size).toBe(0);
  });
});

describe("live access check failure", () => {
  it("closes with 1011 and logs when the access check itself fails", async () => {
    const ctx = await createTestContext();
    try {
      const f = await liveFixture(ctx);
      const { ws, owner } = await f.mkWorkspace();
      const a = await f.mkProject(ws, owner, "AAA");
      const client = await f.live(owner, a);
      await ctx.app.live.settled();
      const logged = vi.spyOn(ctx.app.log, "error");
      vi.spyOn(ctx.db, "select").mockImplementation(() => {
        throw new Error("db down");
      });
      await ctx.app.live.recheck("all");
      expect(await client.closed).toBe(1011);
      expect(logged).toHaveBeenCalledWith(
        expect.objectContaining({ message: "db down" }),
        "live access check failed",
      );
    } finally {
      vi.restoreAllMocks();
      await ctx.close();
    }
  });
});

describe("live emission errors", () => {
  it("logs an emission failure and leaves the response of the write unchanged", async () => {
    const capture = captureLogger();
    const ctx = await createTestContext({ logger: capture.logger as never });
    try {
      const f = await liveFixture(ctx);
      const { ws, owner } = await f.mkWorkspace();
      const a = await f.mkProject(ws, owner, "AAA");
      const task = await f.mkTask(owner, a);
      vi.spyOn(ctx.app.live, "publishProject").mockImplementation(() => {
        throw new Error("boom");
      });
      const res = await f.call(owner, "PATCH", `/api/tasks/${task}`, { title: "ok" });
      expect(res.statusCode).toBe(200);
      expect(res.json().title).toBe("ok");
      await ctx.app.live.settled();
      expect(capture.lines.join("\n")).toContain("boom");
      expect(capture.lines.join("\n")).toContain("live task failed");
    } finally {
      await ctx.close();
    }
  });
});
