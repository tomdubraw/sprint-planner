import { getTestDb } from "@sp/db/testing";
import { buildApp } from "../app";
import type { Config } from "../config";
import { MemoryMailer } from "../mailer";

export function testConfig(databaseUrl: string): Config {
  return {
    DATABASE_URL: databaseUrl,
    APP_URL: "http://localhost:5173",
    API_URL: "http://localhost:3000",
    SMTP_URL: "smtp://localhost:1025",
    AUTH_SECRET: "test-secret-test-secret-test-secret",
  };
}

export async function createTestContext() {
  const testDb = await getTestDb();
  const mailer = new MemoryMailer();
  const app = await buildApp({
    db: testDb.db,
    config: testConfig(testDb.url),
    mailer,
    logger: false,
  });
  return {
    app,
    auth: app.auth,
    db: testDb.db,
    mailer,
    async close() {
      await app.close();
      await testDb.close();
    },
  };
}
