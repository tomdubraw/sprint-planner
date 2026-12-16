import { fileURLToPath } from "node:url";
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";
import type { TestProject } from "vitest/node";

declare module "vitest" {
  export interface ProvidedContext {
    pgAdminUrl: string;
  }
}

let container: StartedPostgreSqlContainer | undefined;

export default async function setup(project: TestProject) {
  container = await new PostgreSqlContainer("postgres:17").start();
  const adminUrl = container.getConnectionUri();

  const admin = new pg.Client({ connectionString: adminUrl });
  await admin.connect();
  await admin.query("CREATE DATABASE sp_template");
  await admin.end();

  const templateUrl = withDatabase(adminUrl, "sp_template");
  const pool = new pg.Pool({ connectionString: templateUrl });
  await migrate(drizzle(pool), {
    migrationsFolder: fileURLToPath(new URL("../../migrations", import.meta.url)),
  });
  await pool.end();

  project.provide("pgAdminUrl", adminUrl);
}

export async function teardown() {
  await container?.stop();
}

function withDatabase(url: string, database: string): string {
  const u = new URL(url);
  u.pathname = `/${database}`;
  return u.toString();
}
