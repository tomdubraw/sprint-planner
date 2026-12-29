import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getTestDb } from "@sp/db/testing";
import { type AppDeps, buildApp } from "../app";
import type { Storage } from "../attachments/storage";
import { type Config, loadConfig } from "../config";
import { type Mailer, MemoryMailer } from "../mailer";

export function testConfig(databaseUrl: string, storageDir = "./data/attachments"): Config {
  return loadConfig({
    DATABASE_URL: databaseUrl,
    APP_URL: "http://localhost:5173",
    API_URL: "http://localhost:3000",
    SMTP_URL: "smtp://localhost:1025",
    AUTH_SECRET: "test-secret-test-secret-test-secret",
    STORAGE_DIR: storageDir,
  });
}

export type TestContext = Awaited<ReturnType<typeof createTestContext>>;

export async function createTestContext(
  opts: {
    storage?: Storage;
    config?: Partial<Omit<Config, "STORAGE_DIR">>;
    /** Remplace le courrier en mémoire (échec, silence) ; `ctx.mailer` reste celui du test. */
    mailer?: Mailer;
    logger?: AppDeps["logger"];
    liveHeartbeatMs?: number;
  } = {},
) {
  const testDb = await getTestDb();
  const mailer = new MemoryMailer();
  const storageDir = await mkdtemp(join(tmpdir(), "sp-attachments-"));
  let app: Awaited<ReturnType<typeof buildApp>>;
  try {
    app = await buildApp({
      db: testDb.db,
      config: { ...testConfig(testDb.url, storageDir), ...opts.config },
      mailer: opts.mailer ?? mailer,
      storage: opts.storage,
      logger: opts.logger ?? false,
      liveHeartbeatMs: opts.liveHeartbeatMs,
    });
  } catch (error) {
    await rm(storageDir, { recursive: true, force: true });
    await testDb.close();
    throw error;
  }
  return {
    app,
    auth: app.auth,
    db: testDb.db,
    mailer,
    storage: app.deps.storage,
    storageDir,
    async close() {
      await app.close();
      await testDb.close();
      await rm(storageDir, { recursive: true, force: true });
    },
  };
}
