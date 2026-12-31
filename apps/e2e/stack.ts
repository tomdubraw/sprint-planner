import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { GenericContainer, Wait } from "testcontainers";
import {
  ADMIN,
  API_URL,
  APP_URL,
  DATABASE_URL,
  DB_PORT,
  DIGEST_MINUTES,
  MAILPIT_URL,
  SMTP_PORT,
} from "./env.ts";

/** Joignable depuis cette machine seulement : les identifiants de la pile sont publics. */
class LocalContainer extends GenericContainer {
  protected override async beforeContainerCreated() {
    for (const bindings of Object.values<{ HostIp?: string }[]>(this.hostConfig.PortBindings ?? {}))
      for (const binding of bindings) binding.HostIp = "127.0.0.1";
  }
}

/** Base, serveur d'e-mails, API et front, neufs et jetables. Lancé par `playwright.config.ts`. */
const root = fileURLToPath(new URL("../..", import.meta.url));
const files = mkdtempSync(join(tmpdir(), "sp-e2e-"));
const [db, mailpit] = await Promise.all([
  new LocalContainer("postgres:17")
    .withEnvironment({ POSTGRES_USER: "e2e", POSTGRES_PASSWORD: "e2e", POSTGRES_DB: "e2e" })
    .withExposedPorts({ container: 5432, host: DB_PORT })
    // Le premier message vient du serveur d'initialisation, qui s'arrête ensuite.
    .withWaitStrategy(Wait.forLogMessage(/ready to accept connections/, 2))
    .start(),
  new LocalContainer("axllent/mailpit")
    .withExposedPorts(
      { container: 1025, host: SMTP_PORT },
      { container: 8025, host: Number(new URL(MAILPIT_URL).port) },
    )
    .start(),
]);

const env = {
  ...process.env,
  DATABASE_URL,
  APP_URL,
  API_URL,
  LISTEN_HOST: "127.0.0.1",
  SMTP_URL: `smtp://localhost:${SMTP_PORT}`,
  AUTH_SECRET: "e2e-secret-e2e-secret-e2e-secret-e2e",
  STORAGE_DRIVER: "disk",
  STORAGE_DIR: files,
  NOTIFICATION_DIGEST_MINUTES: String(DIGEST_MINUTES),
  SUPERADMIN_PASSWORD: ADMIN.password,
};
const pnpm = (filter: string, ...args: string[]) => ["--dir", root, "--filter", filter, ...args];
const run = (...args: Parameters<typeof pnpm>) =>
  execFileSync("pnpm", pnpm(...args), { env, stdio: "inherit" });
run("@sp/db", "db:migrate");
run(
  "@sp/api",
  ...["exec", "tsx", "src/admin/bootstrap-superadmin.ts"],
  ...["--email", ADMIN.email, "--name", ADMIN.name],
);

const servers: ChildProcess[] = [
  spawn("pnpm", pnpm("@sp/api", "exec", "tsx", "src/server.ts"), { env, stdio: "inherit" }),
  spawn("pnpm", pnpm("@sp/web", "exec", "vite", "--port", new URL(APP_URL).port), {
    env,
    stdio: "inherit",
  }),
];

let stopping = false;
async function stop(code: number) {
  if (stopping) return;
  stopping = true;
  for (const server of servers) server.kill();
  await Promise.all([db.stop(), mailpit.stop()]);
  rmSync(files, { recursive: true, force: true });
  process.exit(code);
}
for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, () => void stop(0));
// Un serveur tombé fait échouer la suite tout de suite, au lieu de tests qui expirent un à un.
for (const server of servers) server.on("exit", () => void stop(1));
