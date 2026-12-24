import { createDb } from "@sp/db";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { captureLogger } from "./testing/capture-logger";
import { createTestContext, type TestContext } from "./testing/context";

/** Un redémarrage de PostgreSQL coupe les connexions du pool : l'API le journalise et continue. */
describe("lost database connections", () => {
  let ctx: TestContext;
  const log = captureLogger();
  const lost = () => log.lines.filter((l) => l.includes("Database connection lost"));

  beforeAll(async () => {
    ctx = await createTestContext({ logger: log.logger as never });
  });
  afterAll(() => ctx.close());

  async function cutConnections() {
    const admin = createDb(ctx.app.deps.config.DATABASE_URL);
    try {
      await admin.execute(
        sql`select pg_terminate_backend(pid) from pg_stat_activity where datname = current_database() and pid <> pg_backend_pid()`,
      );
    } finally {
      await admin.$client.end();
    }
  }

  it("survives the loss of an idle connection, logs it without secrets and reconnects", async () => {
    await ctx.db.execute(sql`select 1`);
    const before = lost().length;
    await cutConnections();
    await vi.waitFor(() => expect(lost().length).toBe(before + 1));
    expect(lost().at(-1)).toContain('"code":"57P01"');
    expect(lost().at(-1)).not.toMatch(/password|connectionParameters/);
    expect((await ctx.db.execute(sql`select 1 as one`)).rows).toEqual([{ one: 1 }]);
  });

  it("fails only the transaction whose connection is lost between two queries", async () => {
    const before = lost().length;
    const pending = ctx.db.transaction(async (tx) => {
      await tx.execute(sql`select 1`);
      await cutConnections();
      await vi.waitFor(() => expect(lost().length).toBeGreaterThan(before));
      await tx.execute(sql`select 1`);
    });
    await expect(pending).rejects.toThrow();
    // `pg` émet une ou deux erreurs ici : le message de PostgreSQL, puis la fermeture du socket.
    expect(lost().length).toBeGreaterThan(before);
    expect((await ctx.db.execute(sql`select 1 as one`)).rows).toEqual([{ one: 1 }]);
  });
});
