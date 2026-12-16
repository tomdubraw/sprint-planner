import { parseArgs } from "node:util";
import { createDb } from "@sp/db";
import { type Auth, createAuth, createCredentialUser } from "../auth/auth";
import { loadConfig } from "../config";

export interface BootstrapInput {
  email: string;
  name: string;
  password: string;
}

export function bootstrapSuperadmin(auth: Auth, input: BootstrapInput) {
  return createCredentialUser(auth, { ...input, isSuperAdmin: true });
}

/** Mot de passe depuis `SUPERADMIN_PASSWORD`, sinon depuis l'entrée standard (jamais en argument). */
export async function readPassword(
  env: Record<string, string | undefined>,
  readStdin: () => Promise<string>,
): Promise<string | undefined> {
  const password = env.SUPERADMIN_PASSWORD ?? (await readStdin()).replace(/\r?\n$/, "");
  return password === "" ? undefined : password;
}

async function stdinText() {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks).toString("utf8");
}

async function main() {
  const { values } = parseArgs({
    options: { email: { type: "string" }, name: { type: "string" } },
  });
  const { email, name } = values;
  const password = email && name ? await readPassword(process.env, stdinText) : undefined;
  if (!email || !name || !password) {
    console.error(
      "Usage: SUPERADMIN_PASSWORD=<p> bootstrap-superadmin --email <e> --name <n>\n   or: echo <p> | bootstrap-superadmin --email <e> --name <n>",
    );
    process.exit(2);
  }
  const config = loadConfig(process.env);
  const db = createDb(config.DATABASE_URL);
  try {
    const user = await bootstrapSuperadmin(createAuth(db, config), { email, name, password });
    console.log(`Super admin created: ${user.email}`);
  } finally {
    await db.$client.end();
  }
}

if (import.meta.main) await main();
