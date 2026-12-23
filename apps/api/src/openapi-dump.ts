import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createDb } from "@sp/db";
import { buildApp } from "./app";
import { MemoryMailer } from "./mailer";

// The pg pool is lazy: this URL is never queried, the server is never started.
const app = await buildApp({
  db: createDb("postgres://openapi-dump:unused@localhost:5432/unused"),
  config: {
    DATABASE_URL: "postgres://openapi-dump:unused@localhost:5432/unused",
    APP_URL: "http://localhost:5173",
    API_URL: "http://localhost:3000",
    SMTP_URL: "smtp://localhost:1025",
    AUTH_SECRET: "openapi-dump-secret-not-used",
    STORAGE_DRIVER: "disk",
    STORAGE_DIR: "./data/attachments",
    ATTACHMENT_MAX_BYTES: 26214400,
    REQUEST_TIMEOUT_MS: 600_000,
    S3_FORCE_PATH_STYLE: false,
  },
  mailer: new MemoryMailer(),
  logger: false,
});
await app.ready();

const target = resolve(dirname(fileURLToPath(import.meta.url)), "../../web/src/api/openapi.json");
await mkdir(dirname(target), { recursive: true });
await writeFile(target, `${JSON.stringify(app.swagger(), null, 2)}\n`);
await app.close();
process.exit(0);
