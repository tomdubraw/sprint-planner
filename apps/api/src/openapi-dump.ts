import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createDb } from "@sp/db";
import { buildApp } from "./app";
import { loadConfig } from "./config";
import { MemoryMailer } from "./mailer";

// The pg pool is lazy: this URL is never queried, the server is never started.
const app = await buildApp({
  db: createDb("postgres://openapi-dump:unused@localhost:5432/unused"),
  config: loadConfig({
    DATABASE_URL: "postgres://openapi-dump:unused@localhost:5432/unused",
    APP_URL: "http://localhost:5173",
    API_URL: "http://localhost:3000",
    SMTP_URL: "smtp://localhost:1025",
    AUTH_SECRET: "openapi-dump-secret-not-used-anywhere",
  }),
  mailer: new MemoryMailer(),
  logger: false,
});
await app.ready();

const target = resolve(dirname(fileURLToPath(import.meta.url)), "../../web/src/api/openapi.json");
await mkdir(dirname(target), { recursive: true });
await writeFile(target, `${JSON.stringify(app.swagger(), null, 2)}\n`);
await app.close();
process.exit(0);
