import { setTimeout as sleep } from "node:timers/promises";
import { createDb } from "@sp/db";
import { buildApp } from "./app";
import { purgeStorageGarbage } from "./attachments/garbage";
import { loadConfig } from "./config";
import { SmtpMailer } from "./mailer";
import { runDigests } from "./notifications/digest";

const config = loadConfig(process.env);
const app = await buildApp({
  db: createDb(config.DATABASE_URL),
  config,
  mailer: new SmtpMailer(config.SMTP_URL),
});
// Le port d'API_URL, sauf PORT explicite : un seul réglage suffit pour changer de port (le proxy du web le lit aussi).
const port = Number(process.env.PORT ?? (new URL(config.API_URL).port || 3000));
await app.listen({ port, host: process.env.LISTEN_HOST ?? "0.0.0.0" });
// Fichiers laissés par une suppression dont la purge n'a pas abouti (arrêt, stockage indisponible).
// Sans l'attendre : un stockage muet retiendrait les récapitulatifs. Ne rejette jamais.
void purgeStorageGarbage(app.deps.db, app.deps.storage, app.log);
// Récapitulatifs de notifications, tant que le processus vit ; une passe ne rejette jamais.
for (;;) {
  await runDigests({
    databaseUrl: config.DATABASE_URL,
    mailer: app.deps.mailer,
    config,
    log: app.log,
  });
  await sleep(30_000);
}
