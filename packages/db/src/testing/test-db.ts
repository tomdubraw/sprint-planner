import { randomBytes } from "node:crypto";
import { once } from "node:events";
import pg from "pg";
import { inject } from "vitest";
import { createDb, type Db } from "../client";

export interface TestDb {
  db: Db;
  url: string;
  close(): Promise<void>;
}

/** Clone isolée de la base modèle migrée (sp_template) créée par global-setup. */
export async function getTestDb(): Promise<TestDb> {
  const adminUrl = inject("pgAdminUrl");
  const name = `sp_test_${randomBytes(8).toString("hex")}`;

  const admin = new pg.Client({ connectionString: adminUrl });
  await admin.connect();
  try {
    await admin.query(`CREATE DATABASE ${name} TEMPLATE sp_template`);
  } finally {
    await admin.end();
  }

  const u = new URL(adminUrl);
  u.pathname = `/${name}`;
  const url = u.toString();
  const db = createDb(url);
  let open = 0;
  db.$client.on("connect", () => open++);
  db.$client.on("remove", () => open--);

  return {
    db,
    url,
    async close() {
      await db.$client.end();
      // `end()` rend la main avant la fermeture réelle des connexions, que le DROP forcé couperait.
      while (open > 0) await once(db.$client, "remove");
      const a = new pg.Client({ connectionString: adminUrl });
      await a.connect();
      try {
        await a.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
      } finally {
        await a.end();
      }
    },
  };
}
