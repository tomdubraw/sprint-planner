import { createDb } from "@sp/db";
import { buildApp } from "./app";
import { purgeStorageGarbage } from "./attachments/garbage";
import { loadConfig } from "./config";
import { SmtpMailer } from "./mailer";

const config = loadConfig(process.env);
const app = await buildApp({
  db: createDb(config.DATABASE_URL),
  config,
  mailer: new SmtpMailer(config.SMTP_URL),
});
await app.listen({ port: Number(process.env.PORT ?? 3000), host: "0.0.0.0" });
// Fichiers laissés par une suppression dont la purge n'a pas abouti (arrêt, stockage indisponible).
await purgeStorageGarbage(app.deps.db, app.deps.storage, app.log);
