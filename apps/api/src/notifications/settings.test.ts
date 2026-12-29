import { schema } from "@sp/db";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createTestContext, type TestContext } from "../testing/context";
import {
  type NotificationFixtures,
  type NotificationSetup,
  notificationFixtures,
  type Person,
} from "./test-helpers";

type Settings = {
  email: boolean;
  types: Record<string, boolean>;
  workspaces: { id: string; name: string; enabled: boolean }[];
};
const ALL_ON = {
  assigned: true,
  commented: true,
  status_changed: true,
  sprint_started: true,
  sprint_closed: true,
};
const URL = "/api/me/notification-settings";

describe("notification settings", () => {
  let ctx: TestContext;
  let f: NotificationFixtures;
  let s: NotificationSetup;

  beforeAll(async () => {
    ctx = await createTestContext();
    f = await notificationFixtures(ctx);
  });
  afterAll(() => ctx.close());
  beforeEach(async () => {
    await ctx.db.delete(schema.workspace);
    await ctx.db.delete(schema.notificationSettings);
    s = await f.setup();
  });

  const read = (who: Person) => f.send<Settings>(who, "GET", URL);
  const save = (who: Person, body: object) =>
    f.call(who, "PUT", URL, { email: true, mutedTypes: [], mutedWorkspaces: [], ...body });
  const rows = () => ctx.db.select().from(schema.notificationSettings);

  it("has everything on without a saved row", async () => {
    expect(await read(f.ann)).toEqual({
      email: true,
      types: ALL_ON,
      workspaces: [{ id: s.ws.id, name: "Atelier", enabled: true }],
    });
    expect(await rows()).toEqual([]);
  });

  it("keeps what is saved, for its owner only, and turns it on again", async () => {
    const saved = {
      email: false,
      types: { ...ALL_ON, commented: false, sprint_closed: false },
      workspaces: [{ id: s.ws.id, name: "Atelier", enabled: false }],
    };
    const res = await save(f.ann, {
      email: false,
      mutedTypes: ["sprint_closed", "commented", "commented"],
      mutedWorkspaces: [s.ws.id, s.ws.id],
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual(saved);
    expect(await read(f.ann)).toEqual(saved);
    expect(await rows()).toMatchObject([
      { userId: f.ann.id, mutedTypes: ["commented", "sprint_closed"], mutedWorkspaces: [s.ws.id] },
    ]);
    expect((await read(f.bob)).types).toEqual(ALL_ON);

    expect((await save(f.ann, {})).statusCode).toBe(200);
    expect(await read(f.ann)).toEqual({
      email: true,
      types: ALL_ON,
      workspaces: [{ id: s.ws.id, name: "Atelier", enabled: true }],
    });
  });

  it("lists real memberships only, by name, even for a super-admin", async () => {
    expect((await read(f.root)).workspaces).toEqual([]);
    const other = await f.send(f.root, "POST", "/api/workspaces", {
      name: "Accueil",
      ownerEmail: f.owner.email,
    });
    expect((await read(f.owner)).workspaces.map((w) => w.id)).toEqual([other.id, s.ws.id]);
    expect((await read(f.ann)).workspaces.map((w) => w.id)).toEqual([s.ws.id]);
  });

  it("refuses an unknown type, and a workspace the caller does not belong to", async () => {
    const other = await f.send(f.root, "POST", "/api/workspaces", {
      name: "Accueil",
      ownerEmail: f.owner.email,
    });
    for (const [who, body] of [
      [f.ann, { mutedTypes: ["mentioned"] }],
      [f.ann, { mutedWorkspaces: [s.ws.id, other.id] }],
      [f.ann, { mutedWorkspaces: ["nope\u0000"] }],
      [f.root, { mutedWorkspaces: [s.ws.id] }],
    ] as const) {
      const res = await save(who, body);
      expect(res.statusCode, JSON.stringify(body)).toBe(400);
      expect(res.json().error.code).toBe("VALIDATION");
    }
    expect(await rows()).toEqual([]);
  });

  it("leaves the sending state alone", async () => {
    const sending = {
      lastSentAt: new Date("2026-12-01T10:00:00Z"),
      attempts: 3,
      nextAttemptAt: new Date("2026-12-01T10:04:00Z"),
    };
    await ctx.db.insert(schema.notificationSettings).values({ userId: f.ann.id, ...sending });
    expect((await save(f.ann, { email: false })).statusCode).toBe(200);
    expect(await rows()).toMatchObject([{ email: false, ...sending }]);
  });

  it("a workspace joined later is on; one left since is dropped by the next save", async () => {
    await save(f.ann, { mutedWorkspaces: [s.ws.id] });
    const first = s.ws.id;
    const later = (await f.setup()).ws.id;
    const enabled = async () =>
      Object.fromEntries((await read(f.ann)).workspaces.map((w) => [w.id, w.enabled]));
    expect(await enabled()).toEqual({ [first]: false, [later]: true });

    await f.send(f.owner, "DELETE", `/api/workspaces/${first}/members/${f.ann.id}`);
    expect(await enabled()).toEqual({ [later]: true });
    expect((await save(f.ann, { mutedWorkspaces: [later] })).statusCode).toBe(200);
    const [row] = await ctx.db
      .select()
      .from(schema.notificationSettings)
      .where(eq(schema.notificationSettings.userId, f.ann.id));
    expect(row?.mutedWorkspaces).toEqual([later]);
  });

  it("asks for a session", async () => {
    const stranger = { ...f.ann, cookie: "" };
    expect((await f.call(stranger, "GET", URL)).statusCode).toBe(401);
    expect((await save(stranger, {})).statusCode).toBe(401);
  });
});
