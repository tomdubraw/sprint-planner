import { schema } from "@sp/db";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestContext, type TestContext } from "../testing/context";
import { addMember, createUser, signIn } from "../testing/factories";
import { holdTx, waitsForLock } from "../testing/tx-hold";

type Id = { id: string };
type Saved = { id: string; name: string; filter: unknown };

const EMPTY = { text: "", conditions: [] };
const withCondition = (condition: object) => ({ text: "", conditions: [condition] });
const statusIs = (...values: string[]) => withCondition({ field: "status", op: "is", values });

describe("saved filters", () => {
  let ctx: TestContext;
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
    method: "GET" | "POST" | "PUT" | "DELETE",
    url: string,
    payload?: object,
  ) => ctx.app.inject({ method, url, headers: { cookie }, payload });

  async function setup() {
    n++;
    const post = async (url: string, payload: object) => {
      const res = await call(root, "POST", url, payload);
      expect(res.statusCode).toBe(201);
      return res.json() as Id;
    };
    const ws = await post("/api/workspaces", { name: `W${n}`, ownerEmail: "root@example.com" });
    const web = await post(`/api/workspaces/${ws.id}/projects`, { name: "Web", key: "WEB" });
    const int = await post(`/api/workspaces/${ws.id}/projects`, { name: "Int", key: "INT" });
    const member = async (roleKey: string, projectIds: string[] | null = null) => {
      n++;
      const email = `sf-m${n}@example.com`;
      const user = await createUser(ctx, { email });
      await addMember(ctx, { workspaceId: ws.id, userId: user.id, roleKey, projectIds });
      return { id: user.id, cookie: await signIn(ctx.app, email) };
    };
    return { web: web.id, int: int.id, member, me: await member("editor") };
  }

  const url = (projectId: string) => `/api/projects/${projectId}/filters`;
  const put = (cookie: string, projectId: string, name: unknown, filter: unknown = EMPTY) =>
    call(cookie, "PUT", url(projectId), { name, filter });
  const list = async (cookie: string, projectId: string) => {
    const res = await call(cookie, "GET", url(projectId));
    expect(res.statusCode).toBe(200);
    return res.json() as Saved[];
  };
  const names = async (cookie: string, projectId: string) =>
    (await list(cookie, projectId)).map((f) => f.name);
  const rows = (projectId: string) =>
    ctx.db.select().from(schema.savedFilter).where(eq(schema.savedFilter.projectId, projectId));
  const seed = (userId: string, projectId: string, count: number) =>
    ctx.db.insert(schema.savedFilter).values(
      Array.from({ length: count }, (_, i) => ({
        id: `${projectId}-${i}`,
        userId,
        projectId,
        name: `seed ${i}`,
        filter: EMPTY,
      })),
    );
  /** Garde la ligne du compte : deux enregistrements s'y arrêtent, puis repartent ensemble. */
  const holdUser = (userId: string) =>
    holdTx(ctx.db, (tx) =>
      tx.select().from(schema.user).where(eq(schema.user.id, userId)).for("update"),
    );

  it("saves a filter and gives it back unchanged, references unchecked", async () => {
    const s = await setup();
    const filter = {
      text: "devis %",
      conditions: [
        { field: "status", op: "is", values: ["deleted-column"] },
        { field: "assignee", op: "isNot", values: ["deleted-user"], empty: true },
        { field: "priority", op: "is", values: ["high"] },
        { field: "label", op: "is", values: [], empty: true },
        { field: "sprint", op: "is", values: ["x"] },
        { field: "startDate", op: "is", values: ["overdue", "today", "next7"] },
        { field: "dueDate", op: "is", values: ["2026-12-01..2026-12-31"] },
        { field: "field:deleted-field", op: "is", values: ["none"] },
      ],
    };
    const res = await put(s.me.cookie, s.web, "  Mine  ", filter);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ id: expect.any(String), name: "Mine", filter });
    expect(await list(s.me.cookie, s.web)).toEqual([res.json()]);
    expect(await rows(s.web)).toMatchObject([
      { id: res.json().id, userId: s.me.id, projectId: s.web, name: "Mine", filter },
    ]);
  });

  it("replaces the filter of the same name, ignoring case", async () => {
    const s = await setup();
    const first = (await put(s.me.cookie, s.web, "Urgent", statusIs("a"))).json() as Saved;
    const res = await put(s.me.cookie, s.web, "URGENT", statusIs("b"));
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ id: first.id, name: "URGENT", filter: statusIs("b") });
    expect(await rows(s.web)).toMatchObject([{ name: "URGENT", filter: statusIs("b") }]);
  });

  it("lists by name, ignoring case, for this project only", async () => {
    const s = await setup();
    for (const name of ["banana", "Cherry", "apple"]) await put(s.me.cookie, s.web, name);
    await put(s.me.cookie, s.int, "apple");
    expect(await names(s.me.cookie, s.web)).toEqual(["apple", "banana", "Cherry"]);
    expect(await names(s.me.cookie, s.int)).toEqual(["apple"]);
  });

  it("deletes a filter, only through its own project", async () => {
    const s = await setup();
    const { id } = (await put(s.me.cookie, s.web, "Mine")).json() as Saved;
    expect((await call(s.me.cookie, "DELETE", `${url(s.int)}/${id}`)).statusCode).toBe(404);
    expect(await rows(s.web)).toHaveLength(1);
    expect((await call(s.me.cookie, "DELETE", `${url(s.web)}/${id}`)).statusCode).toBe(204);
    expect(await rows(s.web)).toEqual([]);
    const again = await call(s.me.cookie, "DELETE", `${url(s.web)}/${id}`);
    expect(again.statusCode).toBe(404);
    expect(again.json().error).toEqual({ code: "NOT_FOUND", message: "Filter not found" });
  });

  it("keeps another member's filters out of reach, same name included", async () => {
    const s = await setup();
    const other = await s.member("admin");
    const { id } = (await put(s.me.cookie, s.web, "Mine", statusIs("a"))).json() as Saved;
    expect(await list(other.cookie, s.web)).toEqual([]);
    expect((await call(other.cookie, "DELETE", `${url(s.web)}/${id}`)).statusCode).toBe(404);
    expect((await put(other.cookie, s.web, "Mine", statusIs("b"))).statusCode).toBe(200);
    expect(await list(s.me.cookie, s.web)).toEqual([{ id, name: "Mine", filter: statusIs("a") }]);
    expect(await rows(s.web)).toHaveLength(2);
  });

  it("lets a reader save and delete", async () => {
    const s = await setup();
    const reader = await s.member("reader");
    const res = await put(reader.cookie, s.web, "Mine");
    expect(res.statusCode).toBe(200);
    expect(await names(reader.cookie, s.web)).toEqual(["Mine"]);
    const del = await call(reader.cookie, "DELETE", `${url(s.web)}/${res.json().id}`);
    expect(del.statusCode).toBe(204);
  });

  it("answers 404 outside the member's projects, access withdrawn included", async () => {
    const s = await setup();
    const limited = await s.member("editor", [s.int]);
    const { id } = (await put(limited.cookie, s.int, "Mine")).json() as Saved;
    await ctx.db
      .delete(schema.workspaceMemberProject)
      .where(eq(schema.workspaceMemberProject.projectId, s.int));
    for (const projectId of [s.web, s.int]) {
      expect((await call(limited.cookie, "GET", url(projectId))).statusCode).toBe(404);
      expect((await put(limited.cookie, projectId, "New")).statusCode).toBe(404);
      const del = await call(limited.cookie, "DELETE", `${url(projectId)}/${id}`);
      expect(del.statusCode).toBe(404);
    }
    expect(await rows(s.web)).toEqual([]);
    expect(await rows(s.int)).toMatchObject([{ id, name: "Mine" }]);
  });

  it("accepts the largest allowed filter", async () => {
    const s = await setup();
    const filter = {
      text: "t".repeat(200),
      conditions: Array.from({ length: 20 }, () => ({
        field: "label",
        op: "is",
        values: Array.from({ length: 50 }, () => "é".repeat(200)),
      })),
    };
    expect((await put(s.me.cookie, s.web, "n".repeat(50), filter)).statusCode).toBe(200);
    expect(await list(s.me.cookie, s.web)).toMatchObject([{ filter }]);
  });

  const condition = { field: "status", op: "is", values: ["a"] };
  it.each<[string, object]>([
    ["no name", { filter: EMPTY }],
    ["blank name", { name: "   ", filter: EMPTY }],
    ["51-character name", { name: "n".repeat(51), filter: EMPTY }],
    ["NUL in the name", { name: "a\u0000", filter: EMPTY }],
    ["no filter", { name: "F" }],
    ["no conditions", { name: "F", filter: { text: "" } }],
    ["201-character text", { name: "F", filter: { ...EMPTY, text: "t".repeat(201) } }],
    ["NUL in the text", { name: "F", filter: { ...EMPTY, text: "a\u0000" } }],
    ["21 conditions", { name: "F", filter: { text: "", conditions: Array(21).fill(condition) } }],
    ...(
      [
        ["51 values", { values: Array(51).fill("a") }],
        ["201-character value", { values: ["a".repeat(201)] }],
        ["NUL in a value", { values: ["a\u0000"] }],
        ["half a surrogate pair in a value", { values: ["\ud800"] }],
        ["value that is not a string", { values: [1] }],
        ["no values", { values: undefined }],
        ["unknown operator", { op: "contains" }],
        ["unknown field", { field: "title" }],
        ["field with something before", { field: "xstatus" }],
        ["field with something after", { field: "statusx" }],
        ["custom field without id", { field: "field:" }],
        ["201-character field", { field: `field:${"a".repeat(195)}` }],
        ["empty: false", { empty: false }],
        ["unknown period", { field: "dueDate", values: ["tomorrow"] }],
        ["unknown period after a known one", { field: "dueDate", values: ["today", "tomorrow"] }],
        ["single date", { field: "startDate", values: ["2026-12-01"] }],
        ["impossible date", { field: "dueDate", values: ["2026-02-01..2026-02-30"] }],
        ["three dates", { field: "dueDate", values: ["2026-12-01..2026-12-02..2026-12-03"] }],
      ] as const
    ).map(([name, patch]): [string, object] => [
      name,
      { name: "F", filter: withCondition({ ...condition, ...patch }) },
    ]),
  ])("refuses a malformed body: %s", async (_name, body) => {
    const s = await setup();
    const res = await call(s.me.cookie, "PUT", url(s.web), body);
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe("VALIDATION");
    expect(await rows(s.web)).toEqual([]);
  });

  it.each([
    [{ field: "title" }, "Unknown field"],
    [{ field: "dueDate" }, "Invalid period"],
    [{ values: ["a\u0000"] }, "Invalid characters"],
  ])("says why %j is refused", async (patch, message) => {
    const s = await setup();
    const res = await put(s.me.cookie, s.web, "F", withCondition({ ...condition, ...patch }));
    expect(res.json().error.message).toContain(message);
  });

  it("refuses the 51st filter of a project, but still replaces one of the 50", async () => {
    const s = await setup();
    await seed(s.me.id, s.web, 49);
    expect((await put(s.me.cookie, s.web, "50th")).statusCode).toBe(200);
    const refused = await put(s.me.cookie, s.web, "51st");
    expect(refused.statusCode).toBe(409);
    expect(refused.json().error).toEqual({
      code: "CONFLICT",
      message: "A project holds at most 50 saved filters",
    });
    expect((await put(s.me.cookie, s.web, "50TH", statusIs("b"))).statusCode).toBe(200);
    const saved = await rows(s.web);
    expect(saved).toHaveLength(50);
    expect(saved.find((r) => r.name === "50TH")?.filter).toEqual(statusIs("b"));
    // Le plafond vaut par personne et par projet.
    expect((await put(s.me.cookie, s.int, "51st")).statusCode).toBe(200);
    const other = await s.member("editor");
    expect((await put(other.cookie, s.web, "51st")).statusCode).toBe(200);
  });

  it("keeps one row when the same name is saved twice at once", async () => {
    const s = await setup();
    const held = await holdUser(s.me.id);
    const saves = [
      put(s.me.cookie, s.web, "Mine", statusIs("a")),
      put(s.me.cookie, s.web, "MINE", statusIs("b")),
    ];
    await waitsForLock(ctx.db, Promise.race(saves), 2);
    await held.finish();
    expect((await Promise.all(saves)).map((r) => r.statusCode)).toEqual([200, 200]);
    expect(await rows(s.web)).toHaveLength(1);
  });

  it("never exceeds 50 when two new names are saved at once", async () => {
    const s = await setup();
    await seed(s.me.id, s.web, 49);
    const held = await holdUser(s.me.id);
    const saves = [put(s.me.cookie, s.web, "One"), put(s.me.cookie, s.web, "Two")];
    await waitsForLock(ctx.db, Promise.race(saves), 2);
    await held.finish();
    expect((await Promise.all(saves)).map((r) => r.statusCode).sort()).toEqual([200, 409]);
    expect(await rows(s.web)).toHaveLength(50);
  });

  it("answers 404 when the project is deleted while the save waits", async () => {
    const s = await setup();
    const held = await holdTx(ctx.db, (tx) =>
      tx.delete(schema.project).where(eq(schema.project.id, s.web)),
    );
    const save = put(s.me.cookie, s.web, "Mine");
    await waitsForLock(ctx.db, save);
    await held.finish();
    expect((await save).json().error).toEqual({ code: "NOT_FOUND", message: "Project not found" });
  });

  it("disappears with its project", async () => {
    const s = await setup();
    await put(s.me.cookie, s.web, "Mine");
    expect((await call(root, "DELETE", `/api/projects/${s.web}`)).statusCode).toBe(204);
    expect(await rows(s.web)).toEqual([]);
  });
});
