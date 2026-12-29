import { createId } from "@paralleldrive/cuid2";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { schema } from "./index";
import { getTestDb, type TestDb } from "./testing/test-db";

// drizzle enveloppe l'erreur pg : le code SQLSTATE 23505 (unique_violation) est dans `cause`.
const UNIQUE_VIOLATION = { cause: { code: "23505" } };

function must<T>(row: T | undefined): T {
  if (row === undefined) throw new Error("ligne attendue");
  return row;
}

let t: TestDb;
beforeAll(async () => {
  t = await getTestDb();
});
afterAll(async () => {
  await t.close();
});

async function seedProject(key: string) {
  const [ws] = await t.db
    .insert(schema.workspace)
    .values({ id: createId(), name: `ws-${key}` })
    .returning();
  const [project] = await t.db
    .insert(schema.project)
    .values({ id: createId(), workspaceId: must(ws).id, key, name: key })
    .returning();
  return must(project);
}

async function seedSprint(projectId: string, number: number) {
  const [s] = await t.db
    .insert(schema.sprint)
    .values({ id: createId(), projectId, number, name: `Sprint ${number}` })
    .returning();
  return must(s);
}

const setActive = (id: string) =>
  t.db.update(schema.sprint).set({ status: "active" }).where(eq(schema.sprint.id, id));

describe("schéma", () => {
  it("refuse un second sprint actif dans le même projet", async () => {
    const p = await seedProject("AAA");
    const s1 = await seedSprint(p.id, 1);
    const s2 = await seedSprint(p.id, 2);
    await setActive(s1.id);
    await expect(setActive(s2.id)).rejects.toMatchObject(UNIQUE_VIOLATION);
  });

  it("refuse deux tâches avec le même numéro dans un projet", async () => {
    const p = await seedProject("BBB");
    const userId = createId();
    await t.db
      .insert(schema.user)
      .values({ id: userId, name: "U", email: `${userId}@example.com` });
    const [col] = await t.db
      .insert(schema.column)
      .values({ id: createId(), projectId: p.id, name: "Todo", isDone: false, position: 0 })
      .returning();
    const task = (number: number) =>
      t.db.insert(schema.task).values({
        id: createId(),
        projectId: p.id,
        number,
        title: "t",
        columnId: must(col).id,
        authorId: userId,
        planRank: "a0",
        boardRank: "a0",
      });
    await task(1);
    await expect(task(1)).rejects.toMatchObject(UNIQUE_VIOLATION);
  });

  it("autorise un sprint actif dans chacun de deux projets", async () => {
    const p1 = await seedProject("CCC");
    const p2 = await seedProject("DDD");
    const s1 = await seedSprint(p1.id, 1);
    const s2 = await seedSprint(p2.id, 1);
    await setActive(s1.id);
    await expect(setActive(s2.id)).resolves.toBeDefined();
  });

  it("refuse une notification sans tâche ni sprint, ou avec les deux", async () => {
    const p = await seedProject("EEE");
    const sprint = await seedSprint(p.id, 1);
    const userId = createId();
    await t.db
      .insert(schema.user)
      .values({ id: userId, name: "U", email: `${userId}@example.com` });
    const [col] = await t.db
      .insert(schema.column)
      .values({ id: createId(), projectId: p.id, name: "Todo", position: 0 })
      .returning();
    const [task] = await t.db
      .insert(schema.task)
      .values({
        id: createId(),
        projectId: p.id,
        number: 1,
        title: "t",
        columnId: must(col).id,
        authorId: userId,
        planRank: "a0",
        boardRank: "a0",
      })
      .returning();
    const add = (subject: { taskId?: string; sprintId?: string }) =>
      t.db
        .insert(schema.notification)
        .values({ userId, actorId: userId, projectId: p.id, type: "assigned", ...subject });
    const CHECK_VIOLATION = { cause: { code: "23514" } };
    await expect(add({})).rejects.toMatchObject(CHECK_VIOLATION);
    await expect(add({ taskId: must(task).id, sprintId: sprint.id })).rejects.toMatchObject(
      CHECK_VIOLATION,
    );
    await expect(add({ taskId: must(task).id })).resolves.toBeDefined();
    await expect(add({ sprintId: sprint.id })).resolves.toBeDefined();
  });

  it("donne à un rôle sans grants un objet vide, pas un tableau", async () => {
    const [ws] = await t.db
      .insert(schema.workspace)
      .values({ id: createId(), name: "ws-grants" })
      .returning();
    const [role] = await t.db
      .insert(schema.role)
      .values({ id: createId(), workspaceId: must(ws).id, key: "custom", name: "Custom" })
      .returning();
    expect(must(role).grants).toEqual({});
  });
});
