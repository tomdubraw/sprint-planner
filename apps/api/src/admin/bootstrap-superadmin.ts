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

async function main() {
  const { values } = parseArgs({
    options: {
      email: { type: "string" },
      name: { type: "string" },
      password: { type: "string" },
    },
  });
  const { email, name, password } = values;
  if (!email || !name || !password) {
    console.error("Usage: bootstrap-superadmin --email <e> --name <n> --password <p>");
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
