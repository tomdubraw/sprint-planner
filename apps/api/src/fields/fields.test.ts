import { schema } from "@sp/db";
import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestContext } from "../testing/context";
import { addMember, createUser, signIn } from "../testing/factories";
import { validateValue } from "./values";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

type Ctx = Awaited<ReturnType<typeof createTestContext>>;
type Opt = { id: string; label: string };
type Field = {
  id: string;
  projectId: string;
  name: string;
  type: string;
  options: Opt[];
  required: boolean;
  position: number;
};
type Col = {
  id: string;
  isDone: boolean;
  tasks: { id: string; fieldValues: Record<string, unknown> }[];
};

describe("validateValue", () => {
  const opts = [
    { id: "a", label: "A" },
    { id: "b", label: "B" },
  ];
  const f = (type: string) => ({ type, options: opts }) as Parameters<typeof validateValue>[0];
  it.each([
    ["text", "hello", 12],
    ["number", 3.5, "abc"],
    ["number (zero)", 0, "0"],
    ["number (finite)", 1, Number.POSITIVE_INFINITY],
    ["date", "2026-02-28", "2026-02-30"],
    ["date (ISO)", "2026-12-17", "17/12/2026"],
    ["select", "a", "zzz"],
    ["multi_select", ["a", "b"], ["a", "a"]],
    ["multi_select (unknown)", ["a"], ["zzz"]],
    ["checkbox", false, "true"],
  ])("%s: accepts a valid value, rejects an invalid one", (label, good, bad) => {
    const type = label.split(" ")[0] as string;
    expect(validateValue(f(type), good)).toEqual(good);
    expect(() => validateValue(f(type), bad)).toThrowError();
  });
  it("trims text values", () => {
    expect(validateValue(f("text"), "  hi  ")).toBe("hi");
  });
  it("limits text to 2000 characters", () => {
    expect(validateValue(f("text"), "x".repeat(2000))).toHaveLength(2000);
    expect(() => validateValue(f("text"), "x".repeat(2001))).toThrowError();
  });
});

describe("custom fields", () => {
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
    method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE",
    url: string,
    payload?: object,
  ) => ctx.app.inject({ method, url, headers: { cookie }, payload });

  async function setup() {
    n++;
    const ownerEmail = `cf-owner${n}@example.com`;
    await createUser(ctx, { email: ownerEmail });
    const ws = (await call(root, "POST", "/api/workspaces", { name: `WS ${n}`, ownerEmail })).json()
      .id as string;
    const cookie = await signIn(ctx.app, ownerEmail);
    const mkProject = async (key: string) =>
      (await call(cookie, "POST", `/api/workspaces/${ws}/projects`, { name: key, key })).json() as {
        id: string;
      };
    const web = await mkProject("WEB");
    const int = await mkProject("INT");
    const task = async (title = "T", pid = web.id, sprintId: string | null = null) =>
      (await call(cookie, "POST", `/api/projects/${pid}/tasks`, { title, sprintId })).json() as {
        id: string;
      };
    const field = async (body: object, pid = web.id, as = cookie) =>
      call(as, "POST", `/api/projects/${pid}/fields`, body);
    const mk = async (body: object, pid = web.id) => (await field(body, pid)).json() as Field;
    const list = async (pid = web.id, as = cookie) =>
      (await call(as, "GET", `/api/projects/${pid}/fields`)).json() as Field[];
    const put = (taskId: string, fieldId: string, value: unknown, as = cookie) =>
      call(as, "PUT", `/api/tasks/${taskId}/fields/${fieldId}`, { value });
    const putOk = async (taskId: string, fieldId: string, value: unknown, as = cookie) => {
      const res = await put(taskId, fieldId, value, as);
      expect(res.statusCode).toBe(200);
      return res;
    };
    const activeSprint = async () => {
      const sp = (await call(cookie, "POST", `/api/projects/${web.id}/sprints`, {})).json() as {
        id: string;
      };
      await call(cookie, "POST", `/api/sprints/${sp.id}/start`, {
        startDate: "2026-12-01",
        endDate: "2026-12-14",
      });
      return sp.id;
    };
    const patch = (fieldId: string, body: object, pid = web.id) =>
      call(cookie, "PATCH", `/api/projects/${pid}/fields/${fieldId}`, body);
    const detail = async (id: string, as = cookie) =>
      (await call(as, "GET", `/api/tasks/${id}`)).json() as {
        fieldValues: Record<string, unknown>;
      };
    const board = async () =>
      (await call(cookie, "GET", `/api/projects/${web.id}/board`)).json() as { columns: Col[] };
    const backlogTasks = async () =>
      (
        (await call(cookie, "GET", `/api/projects/${web.id}/backlog`)).json() as {
          backlog: { tasks: { id: string; fieldValues: Record<string, unknown> }[] };
        }
      ).backlog.tasks;
    const activity = async (taskId: string) =>
      (await call(cookie, "GET", `/api/tasks/${taskId}/activity`)).json() as {
        type: string;
        data: Record<string, unknown>;
      }[];
    const member = async (roleKey: string, projectIds: string[] | null = null) => {
      n++;
      const email = `cf-m${n}@example.com`;
      const user = await createUser(ctx, { email });
      await addMember(ctx, { workspaceId: ws, userId: user.id, roleKey, projectIds });
      return { user, cookie: await signIn(ctx.app, email) };
    };
    return {
      ws,
      cookie,
      web,
      int,
      task,
      field,
      mk,
      list,
      put,
      putOk,
      activeSprint,
      patch,
      detail,
      board,
      backlogTasks,
      activity,
      member,
    };
  }

  it("creates fields (admin only), reads them for any member, and 404s for a project out of scope", async () => {
    const s = await setup();
    const editor = await s.member("editor");
    expect(
      (await s.field({ name: "Estimation", type: "number" }, s.web.id, editor.cookie)).statusCode,
    ).toBe(403);
    const admin = await s.member("admin");
    const res = await s.field(
      { name: "Équipe", type: "select", options: ["Front", "Back"] },
      s.web.id,
      admin.cookie,
    );
    expect(res.statusCode).toBe(201);
    const team = res.json() as Field;
    expect(team).toMatchObject({ name: "Équipe", type: "select", required: false, position: 0 });
    expect(team.options.map((o) => o.label)).toEqual(["Front", "Back"]);
    expect(new Set(team.options.map((o) => o.id)).size).toBe(2);
    const est = await s.mk({ name: "Estimation", type: "number" });
    expect(est.position).toBe(1);

    const reader = await s.member("reader");
    expect((await s.list(s.web.id, reader.cookie)).map((f) => f.name)).toEqual([
      "Équipe",
      "Estimation",
    ]);
    const limited = await s.member("reader", [s.int.id]);
    expect((await call(limited.cookie, "GET", `/api/projects/${s.web.id}/fields`)).statusCode).toBe(
      404,
    );
    expect(await s.list(s.int.id, limited.cookie)).toEqual([]);
  });

  it("rejects a name already used in the project, ignoring case, but allows it in another project", async () => {
    const s = await setup();
    await s.mk({ name: "Estimation", type: "number" });
    const dup = await s.field({ name: "estimation", type: "text" });
    expect(dup.statusCode).toBe(409);
    expect(dup.json().error.code).toBe("CONFLICT");
    expect((await s.field({ name: "Estimation", type: "text" }, s.int.id)).statusCode).toBe(201);
    const other = await s.mk({ name: "Autre", type: "text" });
    expect((await s.patch(other.id, { name: "ESTIMATION" })).statusCode).toBe(409);
    expect((await s.list()).map((f) => f.name)).toEqual(["Estimation", "Autre"]);
  });

  it("limits a project to 50 fields and a field to 100 options", async () => {
    const s = await setup();
    for (let i = 0; i < 50; i++) {
      expect((await s.field({ name: `F${i}`, type: "text" })).statusCode).toBe(201);
    }
    const over = await s.field({ name: "F50", type: "text" });
    expect(over.statusCode).toBe(400);
    expect(await s.list()).toHaveLength(50);
    expect((await s.field({ name: "F0", type: "text" }, s.int.id)).statusCode).toBe(201);

    const labels = (k: number) => Array.from({ length: k }, (_, i) => `O${i}`);
    expect(
      (await s.field({ name: "Big", type: "select", options: labels(101) }, s.int.id)).statusCode,
    ).toBe(400);
    const ok = await s.field({ name: "Ok", type: "select", options: labels(100) }, s.int.id);
    expect(ok.statusCode).toBe(201);
    const id = (ok.json() as Field).id;
    const more = [...(ok.json() as Field).options, { label: "extra" }];
    expect((await s.patch(id, { options: more }, s.int.id)).statusCode).toBe(400);
  });

  it("trims option labels and rejects empty, duplicate (case-insensitive) or unknown-id options and options on a non-list field", async () => {
    const s = await setup();
    const f = await s.mk({ name: "Équipe", type: "select", options: ["  Front  "] });
    expect(f.options[0]?.label).toBe("Front");
    expect((await s.field({ name: "X", type: "select", options: ["a", "  "] })).statusCode).toBe(
      400,
    );
    expect((await s.field({ name: "Y", type: "select", options: ["a", "A "] })).statusCode).toBe(
      400,
    );
    expect((await s.field({ name: "Z", type: "number", options: ["a"] })).statusCode).toBe(400);
    const front = f.options[0] as Opt;
    expect(
      (await s.patch(f.id, { options: [{ id: front.id, label: "Front" }, { label: "front" }] }))
        .statusCode,
    ).toBe(400);
    expect((await s.patch(f.id, { options: [{ id: "nope", label: "X" }] })).statusCode).toBe(400);
    const renamed = await s.patch(f.id, {
      options: [{ id: front.id, label: " Avant " }, { label: "Back" }],
    });
    expect(renamed.statusCode).toBe(200);
    const body = renamed.json() as Field;
    expect(body.options[0]).toEqual({ id: front.id, label: "Avant" });
    expect(body.options[1]?.label).toBe("Back");
    const n2 = await s.mk({ name: "Num", type: "number" });
    expect((await s.patch(n2.id, { options: [{ label: "a" }] })).statusCode).toBe(400);
  });

  it("places new fields last and reorders on PATCH position, shifting the others", async () => {
    const s = await setup();
    const [a, b, c, d] = [
      await s.mk({ name: "A", type: "text" }),
      await s.mk({ name: "B", type: "text" }),
      await s.mk({ name: "C", type: "text" }),
      await s.mk({ name: "D", type: "text" }),
    ] as Field[];
    expect([a, b, c, d].map((f) => f?.position)).toEqual([0, 1, 2, 3]);
    const moved = await s.patch((d as Field).id, { position: 1 });
    expect((moved.json() as Field).position).toBe(1);
    const names = async () => (await s.list()).map((f) => `${f.name}${f.position}`);
    expect(await names()).toEqual(["A0", "D1", "B2", "C3"]);
    await s.patch((a as Field).id, { position: 3 });
    expect(await names()).toEqual(["D0", "B1", "C2", "A3"]);
    const clamped = await s.patch((b as Field).id, { position: 99 });
    expect(clamped.statusCode).toBe(200);
    expect((clamped.json() as Field).position).toBe(3);
    expect(await names()).toEqual(["D0", "C1", "A2", "B3"]);
    const del = await call(
      s.cookie,
      "DELETE",
      `/api/projects/${s.web.id}/fields/${(c as Field).id}`,
    );
    expect(del.statusCode).toBe(204);
    expect(await names()).toEqual(["D0", "A1", "B2"]);
    expect((await s.mk({ name: "E", type: "text" })).position).toBe(3);
  });

  it("sets values per type, exposes them in detail, board and backlog, and records activity only on a real change", async () => {
    const s = await setup();
    const est = await s.mk({ name: "Estimation", type: "number" });
    const team = await s.mk({ name: "Équipe", type: "select", options: ["Front", "Back"] });
    const t = await s.task("T", s.web.id, await s.activeSprint());
    const inBacklog = await s.task("B");

    expect((await s.put(t.id, est.id, 3)).statusCode).toBe(200);
    expect((await s.detail(t.id)).fieldValues).toEqual({ [est.id]: 3 });
    const boardTask = (await s.board()).columns.flatMap((c) => c.tasks).find((x) => x.id === t.id);
    expect(boardTask?.fieldValues).toEqual({ [est.id]: 3 });
    await s.putOk(inBacklog.id, est.id, 8);
    expect((await s.backlogTasks()).find((x) => x.id === inBacklog.id)?.fieldValues).toEqual({
      [est.id]: 8,
    });

    expect((await s.put(t.id, est.id, "abc")).statusCode).toBe(400);
    expect((await s.put(t.id, team.id, "unknown")).statusCode).toBe(400);
    expect((await s.detail(t.id)).fieldValues).toEqual({ [est.id]: 3 });

    await s.putOk(t.id, est.id, 3); // identique
    await s.putOk(t.id, est.id, 5);
    await s.putOk(t.id, est.id, null);
    await s.putOk(t.id, est.id, null); // déjà vide
    const changes = (await s.activity(t.id)).filter((a) => a.type === "field_value_changed");
    expect(changes.map((a) => a.data)).toEqual([
      { field: "Estimation" },
      { field: "Estimation" },
      { field: "Estimation" },
    ]);
    expect((await s.detail(t.id)).fieldValues).toEqual({});
    const rows = await ctx.db
      .select()
      .from(schema.taskFieldValue)
      .where(eq(schema.taskFieldValue.taskId, t.id));
    expect(rows).toEqual([]);
  });

  it("refuses to clear a required field that has a value, but clearing an empty one is a no-op", async () => {
    const s = await setup();
    const req = await s.mk({ name: "Équipe", type: "select", options: ["Front"], required: true });
    const note = await s.mk({ name: "Note", type: "text", required: true });
    const t = await s.task();
    const front = (req.options[0] as Opt).id;
    const empty = await s.put(t.id, req.id, null);
    expect(empty.statusCode).toBe(200);
    expect(empty.json()).toEqual({ value: null });
    expect((await s.activity(t.id)).filter((a) => a.type === "field_value_changed")).toEqual([]);
    await s.putOk(t.id, req.id, front);
    expect((await s.put(t.id, req.id, null)).statusCode).toBe(400);
    expect((await s.detail(t.id)).fieldValues[req.id]).toBe(front);
    // Un texte vide (ou d'espaces) est un effacement : refusé sur un champ obligatoire rempli.
    await s.putOk(t.id, note.id, "  hello ");
    expect((await s.detail(t.id)).fieldValues[note.id]).toBe("hello");
    for (const blank of ["", "   "]) {
      expect((await s.put(t.id, note.id, blank)).statusCode).toBe(400);
    }
    expect((await s.detail(t.id)).fieldValues[note.id]).toBe("hello");
  });

  it("treats an empty text and an empty multi-select as cleared", async () => {
    const s = await setup();
    const tags = await s.mk({ name: "Tags", type: "multi_select", options: ["a", "b"] });
    const note = await s.mk({ name: "Note", type: "text" });
    const t = await s.task();
    await s.putOk(t.id, tags.id, [(tags.options[1] as Opt).id]);
    const cleared = await s.put(t.id, tags.id, []);
    expect(cleared.statusCode).toBe(200);
    expect(cleared.json()).toEqual({ value: null });
    await s.putOk(t.id, note.id, "hi");
    const blank = await s.put(t.id, note.id, "  ");
    expect(blank.statusCode).toBe(200);
    expect(blank.json()).toEqual({ value: null });
    expect((await s.detail(t.id)).fieldValues).toEqual({});
    const rows = await ctx.db
      .select()
      .from(schema.taskFieldValue)
      .where(eq(schema.taskFieldValue.taskId, t.id));
    expect(rows).toEqual([]);
  });

  it("scopes `task.update: own` to the author of the task", async () => {
    const s = await setup();
    const note = await s.mk({ name: "Note", type: "text" });
    const own = await s.member("editor");
    const roleId = (
      await ctx.db
        .select({ id: schema.workspaceMember.roleId })
        .from(schema.workspaceMember)
        .where(eq(schema.workspaceMember.userId, own.user.id))
    )[0]?.id as string;
    await ctx.db
      .update(schema.role)
      .set({ grants: { "task.update": "own", "task.create_backlog": "all" } })
      .where(eq(schema.role.id, roleId));
    const mine = (
      await call(own.cookie, "POST", `/api/projects/${s.web.id}/tasks`, { title: "mine" })
    ).json() as { id: string };
    const theirs = await s.task("theirs");
    expect((await s.put(mine.id, note.id, "ok", own.cookie)).statusCode).toBe(200);
    expect((await s.put(theirs.id, note.id, "no", own.cookie)).statusCode).toBe(403);
    expect((await s.detail(theirs.id)).fieldValues).toEqual({});
    const reader = await s.member("reader");
    expect((await s.put(mine.id, note.id, "no", reader.cookie)).statusCode).toBe(403);
  });

  it("round-trips every type through PUT, detail and board", async () => {
    const s = await setup();
    const num = await s.mk({ name: "Num", type: "number" });
    const flag = await s.mk({ name: "Flag", type: "checkbox" });
    const day = await s.mk({ name: "Day", type: "date" });
    const txt = await s.mk({ name: "Txt", type: "text" });
    const one = await s.mk({ name: "One", type: "select", options: ["x", "y"] });
    const many = await s.mk({ name: "Many", type: "multi_select", options: ["x", "y", "z"] });
    const t = await s.task("T", s.web.id, await s.activeSprint());
    const [x, , z] = many.options as [Opt, Opt, Opt];
    const expected = {
      [num.id]: 0,
      [flag.id]: false,
      [day.id]: "2026-12-17",
      [txt.id]: "hello",
      [one.id]: (one.options[1] as Opt).id,
      [many.id]: [z.id, x.id],
    };
    for (const [id, value] of Object.entries(expected)) await s.putOk(t.id, id, value);
    expect((await s.detail(t.id)).fieldValues).toEqual(expected);
    const card = (await s.board()).columns.flatMap((c) => c.tasks).find((c) => c.id === t.id);
    expect(card?.fieldValues).toEqual(expected);
  });

  it("404s a value for a field of another project (and accepts that project's own field)", async () => {
    const s = await setup();
    const other = await s.mk({ name: "Estimation", type: "number" }, s.int.id);
    const t = await s.task();
    const intTask = await s.task("I", s.int.id);
    expect((await s.put(t.id, other.id, 1)).statusCode).toBe(404);
    expect((await s.put(t.id, "missing", 1)).statusCode).toBe(404);
    expect((await s.put(intTask.id, other.id, 1)).statusCode).toBe(200);
  });

  it("removing a list option clears it from tasks (select: gone; multi_select: option removed)", async () => {
    const s = await setup();
    const team = await s.mk({ name: "Équipe", type: "select", options: ["Front", "Back"] });
    const tags = await s.mk({ name: "Tags", type: "multi_select", options: ["a", "b", "c"] });
    const [front, back] = team.options as [Opt, Opt];
    const [a, b, c] = tags.options as [Opt, Opt, Opt];
    const t1 = await s.task("1");
    const t2 = await s.task("2");
    const t3 = await s.task("3");
    await s.putOk(t1.id, team.id, front.id);
    await s.putOk(t2.id, team.id, back.id);
    await s.putOk(t1.id, tags.id, [a.id, b.id]);
    await s.putOk(t2.id, tags.id, [a.id]);
    await s.putOk(t3.id, tags.id, [c.id]);
    const t4 = await s.task("4");
    await s.putOk(t4.id, tags.id, [c.id, a.id, b.id]);

    const rm1 = await s.patch(team.id, { options: [{ id: back.id, label: "Back" }] });
    expect(rm1.statusCode).toBe(200);
    const rm2 = await s.patch(tags.id, {
      options: [
        { id: b.id, label: "b" },
        { id: c.id, label: "c" },
      ],
    });
    expect(rm2.statusCode).toBe(200);

    expect((await s.detail(t1.id)).fieldValues).toEqual({ [tags.id]: [b.id] });
    expect((await s.detail(t2.id)).fieldValues).toEqual({ [team.id]: back.id });
    expect((await s.detail(t3.id)).fieldValues).toEqual({ [tags.id]: [c.id] });
    // L'ordre choisi par l'utilisateur est conservé, pas celui des options.
    expect((await s.detail(t4.id)).fieldValues).toEqual({ [tags.id]: [c.id, b.id] });
    const view = (await s.backlogTasks()).find((x) => x.id === t1.id);
    expect(view?.fieldValues).toEqual({ [tags.id]: [b.id] });
    // Aucune entrée d'historique pour un changement de définition.
    expect((await s.activity(t1.id)).filter((x) => x.type === "field_value_changed")).toHaveLength(
      2,
    );
  });

  it("deleting a field removes its values and leaves views working", async () => {
    const s = await setup();
    const est = await s.mk({ name: "Estimation", type: "number" });
    const keep = await s.mk({ name: "Note", type: "text" });
    const t = await s.task("T", s.web.id, await s.activeSprint());
    await s.putOk(t.id, est.id, 3);
    await s.putOk(t.id, keep.id, "ok");
    const res = await call(s.cookie, "DELETE", `/api/projects/${s.web.id}/fields/${est.id}`);
    expect(res.statusCode).toBe(204);
    expect((await s.detail(t.id)).fieldValues).toEqual({ [keep.id]: "ok" });
    expect((await s.backlogTasks()).find((x) => x.id === t.id)).toBeUndefined();
    const card = (await s.board()).columns.flatMap((c) => c.tasks).find((x) => x.id === t.id);
    expect(card?.fieldValues).toEqual({ [keep.id]: "ok" });
    const rows = await ctx.db
      .select()
      .from(schema.taskFieldValue)
      .where(eq(schema.taskFieldValue.fieldId, est.id));
    expect(rows).toEqual([]);
    expect(
      (await call(s.cookie, "DELETE", `/api/projects/${s.web.id}/fields/${est.id}`)).statusCode,
    ).toBe(404);
    expect((await s.put(t.id, est.id, 1)).statusCode).toBe(404);
  });

  /** Verrou de ligne sur le champ dans une transaction ouverte à part (comme le ferait une autre requête). */
  async function holdField(fieldId: string, mode: "share" | "update") {
    let release!: () => void;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    let locked!: (tx: Parameters<Parameters<typeof ctx.db.transaction>[0]>[0]) => void;
    const ready = new Promise<Parameters<Parameters<typeof ctx.db.transaction>[0]>[0]>((r) => {
      locked = r;
    });
    const done = ctx.db.transaction(async (tx) => {
      await tx
        .select({ id: schema.customField.id })
        .from(schema.customField)
        .where(eq(schema.customField.id, fieldId))
        .for(mode);
      locked(tx);
      await gate;
    });
    const tx = await ready;
    return {
      tx,
      commit: async () => {
        release();
        await done;
      },
    };
  }
  const isPending = async (p: Promise<unknown>) =>
    (await Promise.race([p.then(() => "done"), sleep(300).then(() => "pending")])) === "pending";

  it("an option removal waits for an in-flight value write, then clears the value it wrote", async () => {
    const s = await setup();
    const team = await s.mk({ name: "Équipe", type: "select", options: ["Front", "Back"] });
    const [front, back] = team.options as [Opt, Opt];
    const t = await s.task();
    const held = await holdField(team.id, "share");
    const removal = s.patch(team.id, { options: [{ id: back.id, label: "Back" }] });
    expect(await isPending(removal)).toBe(true);
    await held.tx
      .insert(schema.taskFieldValue)
      .values({ taskId: t.id, fieldId: team.id, value: front.id });
    await held.commit();
    expect((await removal).statusCode).toBe(200);
    const rows = await ctx.db
      .select()
      .from(schema.taskFieldValue)
      .where(eq(schema.taskFieldValue.fieldId, team.id));
    expect(rows).toEqual([]);
  });

  it("a value write waits for an in-flight option removal and is then rejected", async () => {
    const s = await setup();
    const team = await s.mk({ name: "Équipe", type: "select", options: ["Front", "Back"] });
    const [front, back] = team.options as [Opt, Opt];
    const t = await s.task();
    const held = await holdField(team.id, "update");
    const write = s.put(t.id, team.id, front.id);
    expect(await isPending(write)).toBe(true);
    await held.tx
      .update(schema.customField)
      .set({ options: [back] })
      .where(eq(schema.customField.id, team.id));
    await held.commit();
    expect((await write).statusCode).toBe(400);
    const rows = await ctx.db
      .select()
      .from(schema.taskFieldValue)
      .where(eq(schema.taskFieldValue.fieldId, team.id));
    expect(rows).toEqual([]);
  });

  it("a PUT racing an option removal never leaves a value on a removed option", async () => {
    const s = await setup();
    const team = await s.mk({ name: "Équipe", type: "select", options: ["Front", "Back"] });
    const [first, back] = team.options as [Opt, Opt];
    let frontId = first.id;
    const tasks = await Promise.all(Array.from({ length: 8 }, (_, i) => s.task(`T${i}`)));
    for (let round = 0; round < 3; round++) {
      const results = await Promise.all([
        ...tasks.map((t) => s.put(t.id, team.id, frontId)),
        s.patch(team.id, { options: [{ id: back.id, label: "Back" }] }),
      ]);
      expect(results.every((r) => [200, 400].includes(r.statusCode))).toBe(true);
      const rows = await ctx.db
        .select()
        .from(schema.taskFieldValue)
        .where(eq(schema.taskFieldValue.fieldId, team.id));
      expect(rows.filter((r) => r.value === frontId)).toEqual([]);
      // Remet une option « Front » (nouvel id) pour le tour suivant.
      const restored = await s.patch(team.id, {
        options: [{ id: back.id, label: "Back" }, { label: "Front" }],
      });
      expect(restored.statusCode).toBe(200);
      frontId = (restored.json() as Field).options.find((o) => o.label === "Front")?.id as string;
    }
  });

  it("5 concurrent field creations get positions 0..4", async () => {
    const s = await setup();
    const results = await Promise.all(
      Array.from({ length: 5 }, (_, i) => s.field({ name: `F${i}`, type: "text" })),
    );
    expect(results.map((r) => r.statusCode)).toEqual([201, 201, 201, 201, 201]);
    expect((await s.list()).map((f) => f.position)).toEqual([0, 1, 2, 3, 4]);
  });

  it("rejects an option label over 100 characters", async () => {
    const s = await setup();
    expect(
      (await s.field({ name: "X", type: "select", options: ["x".repeat(101)] })).statusCode,
    ).toBe(400);
    expect(
      (await s.field({ name: "Y", type: "select", options: ["x".repeat(100)] })).statusCode,
    ).toBe(201);
  });

  it("moving a task to another project drops the field values of the task and its subtasks", async () => {
    const s = await setup();
    const est = await s.mk({ name: "Estimation", type: "number" });
    const t = await s.task();
    const sub = (
      await call(s.cookie, "POST", `/api/tasks/${t.id}/subtasks`, { title: "sub" })
    ).json() as { id: string };
    await s.putOk(t.id, est.id, 3);
    await s.putOk(sub.id, est.id, 5);
    const moved = await call(s.cookie, "POST", `/api/tasks/${t.id}/move-project`, {
      projectId: s.int.id,
    });
    expect(moved.statusCode).toBe(200);
    expect((await s.detail(t.id)).fieldValues).toEqual({});
    expect((await s.detail(sub.id)).fieldValues).toEqual({});
    const rows = await ctx.db
      .select()
      .from(schema.taskFieldValue)
      .where(inArray(schema.taskFieldValue.taskId, [t.id, sub.id]));
    expect(rows).toEqual([]);
  });
});
