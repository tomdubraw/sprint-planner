import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { multipart, PNG } from "../attachments/test-helpers";
import { createTestContext } from "../testing/context";
import { type LiveRefusal, openLive } from "../testing/live-client";
import { holdTx, waitsForLock } from "../testing/tx-hold";
import { type Ctx, liveFixture } from "./test-helpers";

describe("live route access", () => {
  let ctx: Ctx;
  let f: Awaited<ReturnType<typeof liveFixture>>;

  beforeAll(async () => {
    ctx = await createTestContext();
    f = await liveFixture(ctx);
  });
  afterAll(() => ctx.close());

  const open = (projectId: string, opts: { cookie?: string; origin?: string }) =>
    openLive(f.base, `/api/projects/${projectId}/live`, opts);

  it("refuses with the uniform error body, and accepts the app origin or none", async () => {
    const { ws, owner } = await f.mkWorkspace();
    const other = await f.mkWorkspace();
    const a = await f.mkProject(ws, owner, "AAA");
    const b = await f.mkProject(ws, owner, "BBB");
    const limited = await f.mkMember(ws, "editor", [b]);

    const anonymous = (await open(a, {})) as LiveRefusal;
    expect(anonymous.status).toBe(401);
    expect(anonymous.body.error?.code).toBe("UNAUTHENTICATED");
    expect(anonymous.body.error?.message).toBe("Authentication required");

    for (const cookie of [other.owner, limited.cookie]) {
      const refused = (await open(a, { cookie })) as LiveRefusal;
      expect(refused.status).toBe(404);
      expect(refused.body.error?.code).toBe("NOT_FOUND");
    }
    expect(((await open("unknown", { cookie: owner })) as LiveRefusal).status).toBe(404);

    const foreign = (await open(a, {
      cookie: owner,
      origin: "https://evil.example",
    })) as LiveRefusal;
    expect(foreign.status).toBe(403);
    expect(foreign.body.error?.code).toBe("FORBIDDEN");
    expect(foreign.body.error?.message).toBe("Forbidden origin");

    for (const origin of ["http://localhost:5173", undefined]) {
      const client = await open(a, { cookie: owner, origin });
      expect("ws" in client).toBe(true);
      if ("ws" in client) client.ws.close();
    }
  });
});

describe("live signals", () => {
  let ctx: Ctx;
  let f: Awaited<ReturnType<typeof liveFixture>>;

  beforeAll(async () => {
    ctx = await createTestContext();
    f = await liveFixture(ctx);
  });
  afterAll(() => ctx.close());

  async function setup() {
    const { ws, owner } = await f.mkWorkspace();
    const a = await f.mkProject(ws, owner, "AAA");
    const b = await f.mkProject(ws, owner, "BBB");
    return { ws, owner, a, b };
  }

  it("sends exactly one signal per successful write, by family, and none for refused writes or reads", async () => {
    const { ws, owner, a } = await setup();
    const reader = await f.mkMember(ws, "reader");
    const t1 = await f.mkTask(owner, a, "one");
    const t2 = await f.mkTask(owner, a, "two");
    const columns = (await f.call(owner, "GET", `/api/projects/${a}/columns`)).json() as {
      id: string;
    }[];
    const column = columns[0]?.id as string;
    const sprint = (await f.call(owner, "POST", `/api/projects/${a}/sprints`, {})).json()
      .id as string;
    const sprint2 = (await f.call(owner, "POST", `/api/projects/${a}/sprints`, {})).json()
      .id as string;
    const label = (
      await f.call(owner, "POST", `/api/workspaces/${ws}/labels`, { name: "l0", color: "red" })
    ).json().id as string;
    const comment = (
      await f.call(owner, "POST", `/api/tasks/${t1}/comments`, { body: "hi" })
    ).json().id as string;
    const upload = (source: string) => {
      const m = multipart([["source", source]], { name: "a.png", content: PNG });
      return ctx.app.inject({
        method: "POST",
        url: `/api/tasks/${t1}/attachments`,
        headers: { cookie: owner, "content-type": m.contentType },
        payload: m.payload,
      });
    };
    const attachment = (await upload("comment")).json().id as string;

    const field = (
      await f.call(owner, "POST", `/api/projects/${a}/fields`, { name: "Prep", type: "text" })
    ).json().id as string;
    const column2 = (
      await f.call(owner, "POST", `/api/projects/${a}/columns`, { name: "Spare", isDone: false })
    ).json().id as string;
    const planned = (await f.call(owner, "POST", `/api/projects/${a}/sprints`, {})).json()
      .id as string;
    const roleKey = (
      await f.call(owner, "POST", `/api/workspaces/${ws}/roles`, { name: "Prep", grants: {} })
    ).json().key as string;
    await f.call(owner, "POST", `/api/workspaces/${ws}/invitations`, {
      email: "invitee@example.com",
      roleKey: "reader",
      projectIds: null,
    });
    const mail = [...ctx.mailer.sent].reverse().find((m) => m.to === "invitee@example.com");
    const token = mail?.text.match(/\/invitations\/([A-Za-z0-9_-]+)/)?.[1] as string;

    const filter = { text: "", conditions: [] };
    const saved = (
      await f.call(owner, "PUT", `/api/projects/${a}/filters`, { name: "Prep", filter })
    ).json().id as string;

    const client = await f.live(owner, a);
    const taskSignal = { type: "task", taskId: t1 };
    await f.call(owner, "POST", `/api/tasks/${t1}/comments`, { body: "again" });
    expect(await client.next()).toEqual(taskSignal);
    expect((await upload("description")).statusCode).toBe(201);
    expect(await client.next()).toEqual(taskSignal);

    type Row = [string, "POST" | "PATCH" | "PUT" | "DELETE", string, object | undefined, object];
    const project = { type: "project" };
    const workspace = { type: "workspace" };
    const rows: Row[] = [
      ["task create", "POST", `/api/projects/${a}/tasks`, { title: "n" }, project],
      ["task patch", "PATCH", `/api/tasks/${t1}`, { title: "x" }, project],
      ["move-plan", "POST", `/api/tasks/${t1}/move-plan`, { sprintId: sprint }, project],
      ["move-board", "POST", `/api/tasks/${t1}/move-board`, { columnId: column }, project],
      [
        "bulk",
        "POST",
        `/api/projects/${a}/tasks/bulk-move-plan`,
        { taskIds: [t1, t2], sprintId: sprint },
        project,
      ],
      ["subtask", "POST", `/api/tasks/${t2}/subtasks`, { title: "sub" }, project],
      ["sprint create", "POST", `/api/projects/${a}/sprints`, {}, project],
      [
        "sprint start",
        "POST",
        `/api/sprints/${sprint}/start`,
        { startDate: "2026-12-01", endDate: "2026-12-14" },
        project,
      ],
      [
        "sprint close",
        "POST",
        `/api/sprints/${sprint}/close`,
        { destination: { type: "sprint", sprintId: sprint2 } },
        project,
      ],
      ["column", "POST", `/api/projects/${a}/columns`, { name: "Review", isDone: false }, project],
      ["field", "POST", `/api/projects/${a}/fields`, { name: "Notes", type: "text" }, project],
      [
        "relation",
        "POST",
        `/api/tasks/${t1}/relations`,
        { targetTaskId: t2, type: "relates" },
        project,
      ],
      ["task labels", "PUT", `/api/tasks/${t1}/labels`, { labelIds: [label] }, project],
      ["sprint patch", "PATCH", `/api/sprints/${planned}`, { name: "P" }, project],
      ["sprint delete", "DELETE", `/api/sprints/${planned}`, undefined, project],
      ["column patch", "PATCH", `/api/columns/${column2}`, { name: "Spare 2" }, project],
      ["column delete", "DELETE", `/api/columns/${column2}`, undefined, project],
      ["field patch", "PATCH", `/api/projects/${a}/fields/${field}`, { name: "Prep 2" }, project],
      ["task field", "PUT", `/api/tasks/${t1}/fields/${field}`, { value: "v" }, project],
      ["field delete", "DELETE", `/api/projects/${a}/fields/${field}`, undefined, project],
      ["filter save", "PUT", `/api/projects/${a}/filters`, { name: "F", filter }, project],
      ["filter delete", "DELETE", `/api/projects/${a}/filters/${saved}`, undefined, project],
      ["workspace rename", "PATCH", `/api/workspaces/${ws}`, { name: "Renamed WS" }, workspace],
      [
        "role patch",
        "PATCH",
        `/api/workspaces/${ws}/roles/${roleKey}`,
        { name: "Prep 2" },
        workspace,
      ],
      ["role delete", "DELETE", `/api/workspaces/${ws}/roles/${roleKey}`, undefined, workspace],
      ["project rename", "PATCH", `/api/projects/${a}`, { name: "Renamed" }, workspace],
      [
        "comment edit",
        "PATCH",
        `/api/tasks/${t1}/comments/${comment}`,
        { body: "yo" },
        { type: "task", taskId: t1 },
      ],
      [
        "comment delete",
        "DELETE",
        `/api/tasks/${t1}/comments/${comment}`,
        undefined,
        { type: "task", taskId: t1 },
      ],
      [
        "attachment delete",
        "DELETE",
        `/api/attachments/${attachment}`,
        undefined,
        { type: "task", taskId: t1 },
      ],
      [
        "label create",
        "POST",
        `/api/workspaces/${ws}/labels`,
        { name: "l1", color: "red" },
        workspace,
      ],
      ["label update", "PATCH", `/api/workspaces/${ws}/labels/${label}`, { name: "l2" }, workspace],
      [
        "role create",
        "POST",
        `/api/workspaces/${ws}/roles`,
        { name: "Custom", grants: {} },
        workspace,
      ],
      [
        "member patch",
        "PATCH",
        `/api/workspaces/${ws}/members/${reader.user.id}`,
        { roleKey: "editor" },
        workspace,
      ],
      [
        "project create",
        "POST",
        `/api/workspaces/${ws}/projects`,
        { name: "New", key: "NEW" },
        workspace,
      ],
      ["task delete", "DELETE", `/api/tasks/${t2}`, undefined, project],
      ["project archive", "POST", `/api/projects/${a}/archive`, undefined, workspace],
    ];
    for (const [name, method, url, payload, expected] of rows) {
      const res = await f.call(owner, method, url, payload);
      expect(res.statusCode, `${name}: ${res.body}`).toBeLessThan(300);
      expect(await client.next(), name).toEqual(expected);
    }

    const accepted = await ctx.app.inject({
      method: "POST",
      url: `/api/invitations/${token}/accept`,
      payload: { name: "Invitee", password: "password-123" },
    });
    expect(accepted.statusCode).toBe(200);
    expect(accepted.json()).toEqual({ ok: true });
    expect(await client.next()).toEqual(workspace);

    // Écritures refusées (403, 404, 409) et lectures : rien ; le signal suivant est celui de la sentinelle.
    const lateReader = await f.mkMember(ws, "reader");
    const refused = [
      await f.call(lateReader.cookie, "PATCH", `/api/tasks/${t1}`, { title: "no" }),
      await f.call(owner, "PATCH", `/api/tasks/unknown`, { title: "no" }),
      await f.call(owner, "POST", `/api/sprints/${sprint}/start`, {
        startDate: "2026-12-01",
        endDate: "2026-12-14",
      }),
      await f.call(owner, "GET", `/api/projects/${a}/board`),
      await f.call(owner, "GET", `/api/tasks/${t1}`),
    ].map((r) => r.statusCode);
    expect(refused.slice(0, 3)).toEqual([403, 404, 409]);
    expect(refused.slice(3)).toEqual([200, 200]);
    await f.call(owner, "POST", `/api/workspaces/${ws}/labels`, { name: "l3", color: "red" });
    expect(await client.next()).toEqual(workspace);
  });
});

describe("live signals boundaries", () => {
  let ctx: Ctx;
  let f: Awaited<ReturnType<typeof liveFixture>>;

  beforeAll(async () => {
    ctx = await createTestContext();
    f = await liveFixture(ctx);
  });
  afterAll(() => ctx.close());

  async function setup() {
    const { ws, owner } = await f.mkWorkspace();
    const a = await f.mkProject(ws, owner, "AAA");
    const task = await f.mkTask(owner, a, "t");
    return { ws, owner, a, task };
  }

  it("closes a connection whose message exceeds 1024 bytes, and ignores a small one", async () => {
    const s = await setup();
    const client = await f.live(s.owner, s.a);
    client.ws.send("x".repeat(1024));
    client.ws.send("x".repeat(1025));
    expect(await client.closed).toBe(1009);
  });

  it("signals nobody for a write that belongs to no project or workspace", async () => {
    const s = await setup();
    const other = await f.mkWorkspace();
    const otherProject = await f.mkProject(other.ws, other.owner, "OOO");
    const mine = await f.live(s.owner, s.a);
    const theirs = await f.live(other.owner, otherProject);
    expect((await f.call(s.owner, "PATCH", "/api/me", { locale: "en-US" })).statusCode).toBe(200);
    await ctx.app.live.settled();
    // Sentinelle : le prochain signal reçu est celui-ci, donc rien n'a été émis avant.
    await f.call(s.owner, "POST", `/api/tasks/${s.task}/comments`, { body: "s" });
    expect(await mine.next()).toEqual({ type: "task", taskId: s.task });
    expect(mine.received).toEqual([{ type: "task", taskId: s.task }]);
    expect(theirs.received).toEqual([]);
  });

  it("does not tell another workspace that a project was renamed", async () => {
    const s = await setup();
    // Membre de tous les projets d'un autre espace : ce n'est pas l'espace du projet renommé.
    const other = await f.mkWorkspace();
    const otherProject = await f.mkProject(other.ws, other.owner, "OOO");
    const otherTask = await f.mkTask(other.owner, otherProject, "o");
    const theirs = await f.live(other.owner, otherProject);
    await f.call(s.owner, "PATCH", `/api/projects/${s.a}`, { name: "Renamed" });
    await ctx.app.live.settled();
    await f.call(other.owner, "POST", `/api/tasks/${otherTask}/comments`, { body: "s" });
    expect(await theirs.next()).toEqual({ type: "task", taskId: otherTask });
    expect(theirs.received).toEqual([{ type: "task", taskId: otherTask }]);
  });
});

describe("live signals across projects", () => {
  let ctx: Ctx;
  let f: Awaited<ReturnType<typeof liveFixture>>;

  beforeAll(async () => {
    ctx = await createTestContext();
    f = await liveFixture(ctx);
  });
  afterAll(() => ctx.close());

  const project = { type: "project" };
  /** Attend la fin des émissions en cours : l'ordre des signaux est alors celui des écritures. */
  const settled = () => ctx.app.live.settled();

  async function setup() {
    const { ws, owner } = await f.mkWorkspace();
    const a = await f.mkProject(ws, owner, "AAA");
    const b = await f.mkProject(ws, owner, "BBB");
    const ta = await f.mkTask(owner, a, "in A");
    const tb = await f.mkTask(owner, b, "in B");
    const limited = await f.mkMember(ws, "editor", [b]);
    const rel = async () =>
      (
        await f.call(owner, "POST", `/api/tasks/${ta}/relations`, {
          targetTaskId: tb,
          type: "blocks",
        })
      ).json().id as string;
    // Un commentaire sur la tâche de B : signal `task` de B, jamais relayé aux projets reliés.
    const sentinelB = async () => {
      await f.call(owner, "POST", `/api/tasks/${tb}/comments`, { body: "s" });
      await settled();
    };
    return { ws, owner, a, b, ta, tb, limited, rel, sentinelB };
  }

  it("keeps a write in A away from viewers of B when no relation links them", async () => {
    const s = await setup();
    const viewerB = await f.live(s.owner, s.b);
    await f.call(s.owner, "PATCH", `/api/tasks/${s.ta}`, { title: "x" });
    await settled();
    await s.sentinelB();
    expect(await viewerB.next()).toEqual({ type: "task", taskId: s.tb });
  });

  it("sends a write in A to viewers of B who see A, and not to those who do not", async () => {
    const s = await setup();
    await s.rel();
    const viewerA = await f.live(s.owner, s.a);
    const viewerB = await f.live(s.owner, s.b);
    const limitedB = await f.live(s.limited.cookie, s.b);
    await f.call(s.owner, "PATCH", `/api/tasks/${s.ta}`, { title: "x" });
    await settled();
    await s.sentinelB();
    expect(await viewerA.next()).toEqual(project);
    expect(await viewerB.next()).toEqual(project);
    expect(await limitedB.next()).toEqual({ type: "task", taskId: s.tb });
  });

  it("still notifies B once when the relation or the linked task is deleted", async () => {
    const s = await setup();
    const relation = await s.rel();
    const viewerB = await f.live(s.owner, s.b);
    await f.call(s.owner, "DELETE", `/api/tasks/${s.ta}/relations/${relation}`);
    await settled();
    await s.sentinelB();
    expect(await viewerB.next()).toEqual(project);
    expect(await viewerB.next()).toEqual({ type: "task", taskId: s.tb });

    await s.rel();
    await f.call(s.owner, "DELETE", `/api/tasks/${s.ta}`);
    await settled();
    await s.sentinelB();
    // création de la relation, suppression de la tâche liée, puis la sentinelle
    expect(await viewerB.next()).toEqual(project);
    expect(await viewerB.next()).toEqual(project);
    expect(await viewerB.next()).toEqual({ type: "task", taskId: s.tb });
  });

  it("notifies both projects when a task moves between them", async () => {
    const s = await setup();
    const viewerA = await f.live(s.owner, s.a);
    const limitedB = await f.live(s.limited.cookie, s.b);
    const res = await f.call(s.owner, "POST", `/api/tasks/${s.ta}/move-project`, {
      projectId: s.b,
    });
    expect(res.statusCode).toBe(200);
    await settled();
    await s.sentinelB();
    expect(await viewerA.next()).toEqual(project);
    expect(await limitedB.next()).toEqual(project);
    expect(await limitedB.next()).toEqual({ type: "task", taskId: s.tb });
    expect(viewerA.received).toEqual([project]);
  });

  it("tells every viewer of the workspace who sees the project when it is renamed or deleted", async () => {
    const s = await setup();
    const ownerA = await f.live(s.owner, s.a);
    const ownerB = await f.live(s.owner, s.b);
    const limitedB = await f.live(s.limited.cookie, s.b);
    const workspace = { type: "workspace" };
    await f.call(s.owner, "PATCH", `/api/projects/${s.a}`, { name: "Renamed" });
    await settled();
    expect((await f.call(s.owner, "DELETE", `/api/projects/${s.a}`)).statusCode).toBe(204);
    await settled();
    await s.sentinelB();
    expect(await ownerA.closed).toBe(4404);
    expect(ownerA.received).toEqual([workspace]);
    for (let i = 0; i < 3; i++) await ownerB.next();
    await limitedB.next();
    expect(ownerB.received).toEqual([workspace, workspace, { type: "task", taskId: s.tb }]);
    // Il ne voit pas A : rien sur A, seulement la sentinelle de B.
    expect(limitedB.received).toEqual([{ type: "task", taskId: s.tb }]);
  });

  it("never signals a project a member just lost, even with a write right behind the narrowing", async () => {
    const s = await setup();
    const member = await f.mkMember(s.ws, "editor", [s.a, s.b]);
    await s.rel();
    const client = await f.live(member.cookie, s.b);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const original = ctx.app.live.recheck.bind(ctx.app.live);
    const spy = vi.spyOn(ctx.app.live, "recheck").mockImplementation(async (scope) => {
      await gate;
      return original(scope);
    });
    const narrow = await f.call(
      s.owner,
      "PATCH",
      `/api/workspaces/${s.ws}/members/${member.user.id}`,
      {
        projectAccess: { projectIds: [s.b] },
      },
    );
    expect(narrow.statusCode).toBe(204);
    // L'écriture sur A part pendant que la revérification attend : son signal passe après elle.
    await f.call(s.owner, "PATCH", `/api/tasks/${s.ta}`, { title: "x" });
    release();
    await settled();
    spy.mockRestore();
    await s.sentinelB();
    await client.next();
    await client.next();
    expect(client.received).toEqual([{ type: "workspace" }, { type: "task", taskId: s.tb }]);
  });

  it("signals a committed write even when its client hung up before the answer", async () => {
    const s = await setup();
    const viewer = await f.live(s.owner, s.a);
    const lock = await holdTx(ctx.db, (tx) =>
      tx.execute(sql`select id from task where id = ${s.ta} for update`),
    );
    const abort = new AbortController();
    const request = fetch(`${f.base.replace("ws:", "http:")}/api/tasks/${s.ta}`, {
      method: "PATCH",
      headers: { cookie: s.owner, "content-type": "application/json" },
      body: JSON.stringify({ title: "hung up" }),
      signal: abort.signal,
    }).catch(() => "aborted");
    await waitsForLock(ctx.db, request);
    abort.abort();
    await request;
    await lock.finish();
    expect(await viewer.next()).toEqual(project);
  });
});
