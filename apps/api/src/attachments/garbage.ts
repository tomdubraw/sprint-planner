import { type Db, schema } from "@sp/db";
import { eq } from "drizzle-orm";
import type { FastifyBaseLogger } from "fastify";
import type { Storage } from "./storage";

/**
 * Retire du stockage les fichiers dont la ligne `attachment` a disparu (suppression directe ou
 * cascade : le déclencheur `attachment_to_garbage` en note la clé). À appeler une fois la
 * transaction de suppression validée. Un échec laisse la clé dans la corbeille pour une
 * purge ultérieure ; ne rejette jamais : la suppression de l'appelant a déjà réussi.
 */
export async function purgeStorageGarbage(
  db: Db,
  storage: Storage,
  log: FastifyBaseLogger,
): Promise<void> {
  try {
    const keys = await db
      .select({ key: schema.storageGarbage.storageKey })
      .from(schema.storageGarbage);
    for (const { key } of keys) {
      try {
        await storage.delete(key);
        await db.delete(schema.storageGarbage).where(eq(schema.storageGarbage.storageKey, key));
      } catch (error) {
        log.error({ err: error, storageKey: key }, "storage purge failed");
      }
    }
  } catch (error) {
    log.error({ err: error }, "storage purge failed");
  }
}
