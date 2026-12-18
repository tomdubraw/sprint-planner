import { schema } from "@sp/db";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadMembership } from "../http/access";
import { createTestContext } from "../testing/context";
import { createUser, signIn } from "../testing/factories";
import { setFieldValue } from "./service";
import { validateValue } from "./values";

type Ctx = Awaited<ReturnType<typeof createTestContext>>;
type Opt = { id: string; label: string };
type Field = {
  id: string;
  name: string;
  type: string;
  options: Opt[];
  required: boolean;
  position: number;
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const isPending = async (p: Promise<unknown>) =>
  (await Promise.race([p.then(() => "done"), sleep(300).then(() => "pending")])) === "pending";
const msg = (res: { json(): unknown }) =>
  (res.json() as { error: { message: string } }).error.message;

describe("validateValue (mutation hardening)", () => {
  const opts = [
    { id: "a", label: "A" },
    { id: "b", label: "B" },
  ];
  const f = (type: string) => ({ type, options: opts }) as Parameters<typeof validateValue>[0];

  it("explains each rejection with a 400 that names the expected shape", () => {
    const fail = (type: string, value: unknown) => {
      try {
        validateValue(f(type), value);
      } catch (err) {
        return err as { status?: number; message: string };
      }
      throw new Error("expected a rejection");
    };
    expect(fail("text", 12)).toMatchObject({
      status: 400,
      message: "Text must be a string of at most 2000 characters",
    });
    expect(fail("text", "x".repeat(2001)).message).toBe(
      "Text must be a string of at most 2000 characters",
    );
    expect(fail("number", "3")).toMatchObject({
      status: 400,
      message: "Value must be a finite number",
    });
    expect(fail("number", Number.NaN).message).toBe("Value must be a finite number");
    expect(fail("date", "abc")).toMatchObject({
      status: 400,
      message: "Value must be a date (YYYY-MM-DD)",
    });
    expect(fail("date", "2026-02-30").message).toBe("Value must be a date (YYYY-MM-DD)");
    expect(fail("select", "zzz")).toMatchObject({ status: 400, message: "Unknown option" });
    expect(fail("multi_select", ["a", "zzz"])).toMatchObject({
      status: 400,
      message: "Value must be a list of distinct options",
    });
    expect(fail("multi_select", ["a", "a"]).message).toBe(
      "Value must be a list of distinct options",
    );
    expect(fail("multi_select", [1]).message).toBe("Value must be a list of distinct options");
    expect(fail("checkbox", "true")).toMatchObject({
      status: 400,
      message: "Value must be a boolean",
    });
  });

  it("rejects a multi-select list as soon as one entry is not an option", () => {
    expect(() => validateValue(f("multi_select"), ["a", "zzz"])).toThrowError(/distinct options/);
    expect(() => validateValue(f("multi_select"), ["zzz", "a"])).toThrowError(/distinct options/);
    expect(validateValue(f("multi_select"), [])).toEqual([]);
  });

  it("measures the 2000-character limit on the trimmed text", () => {
    const padded = `  ${"x".repeat(2000)}  `;
    expect(validateValue(f("text"), padded)).toBe("x".repeat(2000));
    expect(() => validateValue(f("text"), `  ${"x".repeat(2001)}  `)).toThrowError(/at most 2000/);
  });
});

describe("custom fields (mutation hardening)", () => {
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
    const ownerEmail = `fm-owner${n}@example.com`;
    const owner = await createUser(ctx, { email: ownerEmail });
    const ws = (await call(root, "POST", "/api/workspaces", { name: `WS ${n}`, ownerEmail })).json()
      .id as string;
    const cookie = await signIn(ctx.app, ownerEmail);
    const mkProject = async (key: string) =>
      (await call(cookie, "POST", `/api/workspaces/${ws}/projects`, { name: key, key })).json() as {
        id: string;
      };
    const web = await mkProject("WEB");
    const int = await mkProject("INT");
    const task = async (title = "T", pid = web.id) =>
      (await call(cookie, "POST", `/api/projects/${pid}/tasks`, { title })).json() as {
        id: string;
      };
    const field = (body: object, pid = web.id) =>
      call(cookie, "POST", `/api/projects/${pid}/fields`, body);
    const mk = async (body: object, pid = web.id) => (await field(body, pid)).json() as Field;
    const list = async (pid = web.id) =>
      (await call(cookie, "GET", `/api/projects/${pid}/fields`)).json() as Field[];
    const patch = (fieldId: string, body: object, pid = web.id) =>
      call(cookie, "PATCH", `/api/projects/${pid}/fields/${fieldId}`, body);
    const del = (fieldId: string, pid = web.id) =>
      call(cookie, "DELETE", `/api/projects/${pid}/fields/${fieldId}`);
    const put = (taskId: string, fieldId: string, value: unknown) =>
      call(cookie, "PUT", `/api/tasks/${taskId}/fields/${fieldId}`, { value });
    const stored = async (taskId: string, fieldId: string) =>
      (
        await ctx.db
          .select({ value: schema.taskFieldValue.value })
          .from(schema.taskFieldValue)
          .where(
            and(
              eq(schema.taskFieldValue.taskId, taskId),
              eq(schema.taskFieldValue.fieldId, fieldId),
            ),
          )
      ).map((r) => r.value);
    return { ws, owner, cookie, web, int, task, field, mk, list, patch, del, put, stored };
  }

  /** Tient un verrou de ligne dans une transaction ouverte à part, jusqu'à `release`. */
  async function hold(table: "project" | "task", id: string, work?: (tx: Tx) => Promise<void>) {
    let release!: () => void;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    let locked!: () => void;
    const ready = new Promise<void>((r) => {
      locked = r;
    });
    const t = table === "project" ? schema.project : schema.task;
    const done = ctx.db.transaction(async (tx) => {
      await tx.select({ id: t.id }).from(t).where(eq(t.id, id)).for("update");
      locked();
      await gate;
      await work?.(tx);
    });
    await ready;
    return async () => {
      release();
      await done;
    };
  }
  type Tx = Parameters<Parameters<Ctx["db"]["transaction"]>[0]>[0];

  it("reports a taken name with its message, on creation and on rename", async () => {
    const s = await setup();
    await s.mk({ name: "Estimation", type: "number" });
    const other = await s.mk({ name: "Autre", type: "text" });
    const dup = await s.field({ name: "ESTIMATION", type: "text" });
    expect(dup.statusCode).toBe(409);
    expect(msg(dup)).toBe("A field with this name already exists");
    const rename = await s.patch(other.id, { name: "estimation" });
    expect(rename.statusCode).toBe(409);
    expect(msg(rename)).toBe("A field with this name already exists");
  });

  it("explains option errors on creation", async () => {
    const s = await setup();
    const onNumber = await s.field({ name: "N", type: "number", options: ["a"] });
    expect([onNumber.statusCode, msg(onNumber)]).toEqual([400, "Only select fields have options"]);
    const labels = Array.from({ length: 101 }, (_, i) => `O${i}`);
    const tooMany = await s.field({ name: "Big", type: "select", options: labels });
    expect([tooMany.statusCode, msg(tooMany)]).toEqual([400, "A field has at most 100 options"]);
    const empty = await s.field({ name: "E", type: "select", options: ["a", "   "] });
    expect([empty.statusCode, msg(empty)]).toEqual([400, "Option label cannot be empty"]);
    const long = await s.field({ name: "L", type: "select", options: ["x".repeat(101)] });
    expect([long.statusCode, msg(long)]).toEqual([
      400,
      "An option label has at most 100 characters",
    ]);
    const same = await s.field({ name: "D", type: "select", options: ["Front", "front"] });
    expect([same.statusCode, msg(same)]).toEqual([400, "Option labels must be unique"]);
    expect(await s.list()).toEqual([]);
    // 100 labels of exactly 100 characters are fine.
    const edge = await s.field({
      name: "Edge",
      type: "select",
      options: [`${"y".repeat(99)}0`, "y".repeat(100)],
    });
    expect(edge.statusCode).toBe(201);
  });

  it("explains option errors on update, including a repeated id", async () => {
    const s = await setup();
    const f = await s.mk({ name: "Équipe", type: "select", options: ["Front", "Back"] });
    const [front, back] = f.options as [Opt, Opt];
    const unknown = await s.patch(f.id, { options: [{ id: "nope", label: "X" }] });
    expect([unknown.statusCode, msg(unknown)]).toEqual([400, "Unknown option"]);
    const repeated = await s.patch(f.id, {
      options: [
        { id: front.id, label: "Front" },
        { id: front.id, label: "Other" },
      ],
    });
    expect([repeated.statusCode, msg(repeated)]).toEqual([400, "Duplicate option"]);
    const text = await s.mk({ name: "Notes", type: "text" });
    const onText = await s.patch(text.id, { options: [{ label: "a" }] });
    expect([onText.statusCode, msg(onText)]).toEqual([400, "Only select fields have options"]);
    // The field is untouched by the rejected updates.
    expect((await s.list()).find((x) => x.id === f.id)?.options).toEqual([front, back]);
  });

  it("limits a project to 50 fields with a message", async () => {
    const s = await setup();
    for (let i = 0; i < 50; i++) await s.mk({ name: `F${i}`, type: "text" });
    const over = await s.field({ name: "F50", type: "text" });
    expect([over.statusCode, msg(over)]).toEqual([400, "A project has at most 50 fields"]);
  });

  it("removes several options at once from select and multi-select values", async () => {
    const s = await setup();
    const sel = await s.mk({ name: "Équipe", type: "select", options: ["A", "B", "C"] });
    const multi = await s.mk({ name: "Tags", type: "multi_select", options: ["A", "B", "C", "D"] });
    const [selA, , selC] = sel.options as [Opt, Opt, Opt];
    const [mA, mB, mC, mD] = multi.options as [Opt, Opt, Opt, Opt];
    const t1 = await s.task("one");
    const t2 = await s.task("two");
    const t3 = await s.task("three");
    expect((await s.put(t1.id, sel.id, selA.id)).statusCode).toBe(200);
    expect((await s.put(t2.id, sel.id, selC.id)).statusCode).toBe(200);
    expect((await s.put(t1.id, multi.id, [mD.id, mA.id, mB.id])).statusCode).toBe(200);
    expect((await s.put(t2.id, multi.id, [mC.id])).statusCode).toBe(200);
    expect((await s.put(t3.id, multi.id, [mD.id, mC.id])).statusCode).toBe(200);
    // Drop A and C (select), then A, B and C (multi): two ids each.
    expect((await s.patch(sel.id, { options: [sel.options[1] as Opt] })).statusCode).toBe(200);
    expect((await s.patch(multi.id, { options: [{ id: mD.id, label: "D" }] })).statusCode).toBe(
      200,
    );
    expect(await s.stored(t1.id, sel.id)).toEqual([]);
    expect(await s.stored(t2.id, sel.id)).toEqual([]);
    expect(await s.stored(t1.id, multi.id)).toEqual([[mD.id]]);
    expect(await s.stored(t2.id, multi.id)).toEqual([]);
    expect(await s.stored(t3.id, multi.id)).toEqual([[mD.id]]);
  });

  it("404s a PATCH or DELETE on an unknown field or on a field of another project", async () => {
    const s = await setup();
    const own = await s.mk({ name: "Own", type: "text" }, s.int.id);
    for (const res of [
      await s.patch("nope", { name: "X" }),
      await s.patch(own.id, { name: "X" }), // exists, but in INT
      await s.del("nope"),
      await s.del(own.id), // exists, but in INT
    ]) {
      expect([res.statusCode, msg(res)]).toEqual([404, "Field not found"]);
    }
    expect((await s.list(s.int.id)).map((f) => f.name)).toEqual(["Own"]);
  });

  it("PATCH changes only what is sent: required alone, name alone keeps the position", async () => {
    const s = await setup();
    await s.mk({ name: "A", type: "text" });
    const b = await s.mk({ name: "B", type: "text" });
    await s.mk({ name: "C", type: "text" });
    const req = await s.patch(b.id, { required: true });
    expect(req.json()).toMatchObject({ id: b.id, name: "B", required: true, position: 1 });
    const unreq = await s.patch(b.id, { required: false });
    expect(unreq.json()).toMatchObject({ required: false, position: 1 });
    const ren = await s.patch(b.id, { name: "B2" });
    expect(ren.json()).toMatchObject({ name: "B2", position: 1 });
    expect((await s.list()).map((f) => [f.name, f.position, f.required])).toEqual([
      ["A", 0, false],
      ["B2", 1, false],
      ["C", 2, false],
    ]);
  });

  it("keeps positions contiguous when moving to the same slot or past the end", async () => {
    const s = await setup();
    const a = await s.mk({ name: "A", type: "text" });
    await s.mk({ name: "B", type: "text" });
    await s.mk({ name: "C", type: "text" });
    await s.patch(a.id, { position: 0 });
    expect((await s.list()).map((f) => f.name)).toEqual(["A", "B", "C"]);
    await s.patch(a.id, { position: 99 });
    expect((await s.list()).map((f) => [f.name, f.position])).toEqual([
      ["B", 0],
      ["C", 1],
      ["A", 2],
    ]);
  });

  it("closes the gap when a field is deleted", async () => {
    const s = await setup();
    await s.mk({ name: "A", type: "text" });
    const b = await s.mk({ name: "B", type: "text" });
    await s.mk({ name: "C", type: "text" });
    expect((await s.del(b.id)).statusCode).toBe(204);
    expect((await s.list()).map((f) => [f.name, f.position])).toEqual([
      ["A", 0],
      ["C", 1],
    ]);
  });

  it("updateField and deleteField wait for the project lock", async () => {
    const s = await setup();
    const a = await s.mk({ name: "A", type: "text" });
    const b = await s.mk({ name: "B", type: "text" });
    const release = await hold("project", s.web.id);
    const upd = s.patch(a.id, { name: "A2" });
    const rm = s.del(b.id);
    expect(await isPending(upd)).toBe(true);
    expect(await isPending(rm)).toBe(true);
    await release();
    expect((await upd).statusCode).toBe(200);
    expect((await rm).statusCode).toBe(204);
  });

  it("explains an unknown field or task on a value write", async () => {
    const s = await setup();
    const t = await s.task();
    const missingField = await s.put(t.id, "nope", "x");
    expect([missingField.statusCode, msg(missingField)]).toEqual([404, "Field not found"]);
    const m = await loadMembership(ctx.db, s.owner.id, s.ws);
    const f = await s.mk({ name: "Notes", type: "text" });
    await expect(
      setFieldValue(ctx.db, m as NonNullable<typeof m>, "missing-task", f.id, "x"),
    ).rejects.toMatchObject({ status: 404, message: "Task not found" });
  });

  it("answers 404 when the task is deleted while the write waits for its lock", async () => {
    const s = await setup();
    const t = await s.task();
    const f = await s.mk({ name: "Notes", type: "text" });
    const m = (await loadMembership(ctx.db, s.owner.id, s.ws)) as NonNullable<
      Awaited<ReturnType<typeof loadMembership>>
    >;
    const release = await hold("task", t.id, async (tx) => {
      await tx.delete(schema.task).where(eq(schema.task.id, t.id));
    });
    const write = setFieldValue(ctx.db, m, t.id, f.id, "hello");
    const outcome = write.then(
      () => "resolved",
      (err: { status: number; message: string }) => `${err.status} ${err.message}`,
    );
    expect(await isPending(write.catch(() => undefined))).toBe(true);
    await release();
    expect(await outcome).toBe("404 Task not found");
  });

  it("only an empty list clears a multi-select; other types reject it or an all-blank string", async () => {
    const s = await setup();
    const t = await s.task();
    const sel = await s.mk({ name: "Équipe", type: "select", options: ["A"] });
    const num = await s.mk({ name: "Num", type: "number" });
    const date = await s.mk({ name: "Due", type: "date" });
    const chk = await s.mk({ name: "Ok", type: "checkbox" });
    const txt = await s.mk({ name: "Txt", type: "text" });
    const opt = (sel.options[0] as Opt).id;
    expect((await s.put(t.id, sel.id, opt)).statusCode).toBe(200);
    expect((await s.put(t.id, num.id, 4)).statusCode).toBe(200);
    expect((await s.put(t.id, date.id, "2026-12-17")).statusCode).toBe(200);

    const bad: [Field, unknown, string][] = [
      [sel, [], "Unknown option"],
      [sel, "", "Unknown option"],
      [sel, "  ", "Unknown option"],
      [num, [], "Value must be a finite number"],
      [num, "  ", "Value must be a finite number"],
      [date, "", "Value must be a date (YYYY-MM-DD)"],
      [chk, "  ", "Value must be a boolean"],
      [chk, [], "Value must be a boolean"],
      [txt, 5, "Text must be a string of at most 2000 characters"],
      [txt, [], "Text must be a string of at most 2000 characters"],
    ];
    for (const [f, value, message] of bad) {
      const res = await s.put(t.id, f.id, value);
      expect([f.type, JSON.stringify(value), res.statusCode, msg(res)]).toEqual([
        f.type,
        JSON.stringify(value),
        400,
        message,
      ]);
    }
    // The rejected writes did not clear the values already stored.
    expect(await s.stored(t.id, sel.id)).toEqual([opt]);
    expect(await s.stored(t.id, num.id)).toEqual([4]);
    expect(await s.stored(t.id, date.id)).toEqual(["2026-12-17"]);
  });

  it("explains why a required field cannot be cleared, and keeps its value", async () => {
    const s = await setup();
    const t = await s.task();
    const f = await s.mk({ name: "Est", type: "number", required: true });
    expect((await s.put(t.id, f.id, 3)).statusCode).toBe(200);
    const res = await s.put(t.id, f.id, null);
    expect([res.statusCode, msg(res)]).toEqual([400, "A required field cannot be cleared"]);
    expect(await s.stored(t.id, f.id)).toEqual([3]);
  });

  it("clears a value with null, and a blank text or empty list is stored as nothing", async () => {
    const s = await setup();
    const t = await s.task();
    const txt = await s.mk({ name: "Txt", type: "text" });
    const multi = await s.mk({ name: "Tags", type: "multi_select", options: ["A"] });
    const set = await s.put(t.id, txt.id, "  hello ");
    expect([set.statusCode, set.json()]).toEqual([200, { value: "hello" }]);
    expect(await s.stored(t.id, txt.id)).toEqual(["hello"]);
    expect((await s.put(t.id, multi.id, [(multi.options[0] as Opt).id])).statusCode).toBe(200);
    expect((await s.put(t.id, txt.id, "   ")).json()).toEqual({ value: null });
    expect((await s.put(t.id, multi.id, [])).json()).toEqual({ value: null });
    expect(await s.stored(t.id, txt.id)).toEqual([]);
    expect(await s.stored(t.id, multi.id)).toEqual([]);
  });
});
