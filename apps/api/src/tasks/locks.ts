import { schema } from "@sp/db";
import { eq, inArray } from "drizzle-orm";
import { conflict } from "../errors";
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

/**
 * Verrouille les projets des tâches `taskIds`, avant tout verrou de tâche : même ordre que les
 * écrivains du plan (projet puis tâches), donc pas d'interblocage avec eux. Relu sous le verrou :
 * une tâche passée entre-temps dans un autre projet n'est plus protégée par le verrou pris, 409.
 * Une tâche absente est ignorée : l'appelant répond 404.
 */
export async function lockTaskProjects(tx: Tx, taskIds: string[]) {
  const projectsOf = async () =>
    (
      await tx
        .select({ projectId: schema.task.projectId })
        .from(schema.task)
        .where(inArray(schema.task.id, taskIds))
    ).map((r) => r.projectId);
  const locked = new Set(await projectsOf());
  await lockProjects(tx, [...locked]);
  if ((await projectsOf()).some((id) => !locked.has(id))) {
    throw conflict("Task changed projects; retry");
  }
}
