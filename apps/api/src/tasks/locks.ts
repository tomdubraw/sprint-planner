import { schema } from "@sp/db";
import { eq } from "drizzle-orm";
import type { Tx } from "./done";

/** Verrou de ligne des projets, pris dans l'ordre des ids (pas d'interblocage entre transactions). */
export async function lockProjects(tx: Tx, ids: string[]) {
  for (const id of [...ids].sort()) {
    await tx
      .select({ id: schema.project.id })
      .from(schema.project)
      .where(eq(schema.project.id, id))
      .for("update");
  }
}
