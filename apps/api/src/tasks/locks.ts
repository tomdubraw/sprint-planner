import { schema } from "@sp/db";
import { eq, inArray } from "drizzle-orm";
import { conflict, notFound } from "../errors";
import { canSeeProject, type Membership } from "../http/access";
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
 * Verrouille une tâche pour y écrire, et vérifie qu'elle est toujours dans le projet où l'accès a
 * été contrôlé : 404 si l'acteur ne voit pas son nouveau projet, 409 s'il le voit. Le projet passe
 * d'abord, comme chez les écrivains du plan ; en `key share`, les écritures de tâches d'un même
 * projet ne s'attendent pas entre elles.
 */
export async function lockTaskInScope(
  tx: Tx,
  m: Membership,
  taskId: string,
  strength: "share" | "update",
): Promise<typeof schema.task.$inferSelect> {
  const [first] = await tx
    .select({ projectId: schema.task.projectId })
    .from(schema.task)
    .where(eq(schema.task.id, taskId));
  if (!first) throw notFound("Task not found");
  await tx
    .select({ id: schema.project.id })
    .from(schema.project)
    .where(eq(schema.project.id, first.projectId))
    .for("key share");
  const [task] = await tx
    .select()
    .from(schema.task)
    .where(eq(schema.task.id, taskId))
    .for(strength);
  if (!task || !canSeeProject(m, task.projectId)) throw notFound("Task not found");
  if (task.projectId !== first.projectId) throw conflict("Task changed projects; retry");
  return task;
}

/**
 * Verrouille les projets des tâches `taskIds`, avant tout verrou de tâche : même ordre que les
 * écrivains du plan (projet puis tâches), donc pas d'interblocage avec eux. Relu sous le verrou :
 * une tâche passée entre-temps dans un autre projet n'est plus protégée par le verrou pris, 409 si
 * l'acteur voit ce projet, 404 sinon.
 * Une tâche absente est ignorée : l'appelant répond 404.
 */
export async function lockTaskProjects(tx: Tx, m: Membership, taskIds: string[]) {
  const projectsOf = async () =>
    (
      await tx
        .select({ projectId: schema.task.projectId })
        .from(schema.task)
        .where(inArray(schema.task.id, taskIds))
    ).map((r) => r.projectId);
  const locked = new Set(await projectsOf());
  await lockProjects(tx, [...locked]);
  const moved = (await projectsOf()).filter((id) => !locked.has(id));
  if (moved.some((id) => !canSeeProject(m, id))) throw notFound("Task not found");
  if (moved.length > 0) throw conflict("Task changed projects; retry");
}
