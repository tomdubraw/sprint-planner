import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import * as schema from "./schema";

export function createDb(url: string) {
  const pool = new pg.Pool({ connectionString: url });
  return drizzle(pool, { schema });
}

export type Db = ReturnType<typeof createDb>;

/**
 * Une connexion unique, hors pool, à ouvrir par `$client.connect()`. Perdue, elle n'est pas
 * remplacée : tout ce qui suit échoue, et le verrou de session qu'elle tenait est rendu.
 */
export function createDbConnection(config: pg.ClientConfig) {
  return drizzle(new pg.Client(config), { schema });
}

export type DbConnection = ReturnType<typeof createDbConnection>;
