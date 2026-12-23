import { createId } from "@paralleldrive/cuid2";
import { type Db, schema } from "@sp/db";
import { asc, eq, sql } from "drizzle-orm";
import { canSeeProject, type Membership, superAdminIds } from "../http/access";
import type { Tx } from "../tasks/done";

export type ActivityType =
  | "created"
  | "field_changed"
  | "status_changed"
  | "sprint_changed"
  | "project_moved"
  | "subtask_added"
  | "subtask_removed"
  | "labels_changed"
  | "relation_added"
  | "relation_removed"
  | "field_value_changed"
  | "comment_added"
  | "attachment_added"
  | "attachment_removed";

export type ActivityEntry = {
  taskId: string;
  actorId: string;
  type: ActivityType;
  data: Record<string, unknown>;
};

export type ActivityDto = {
  id: string;
  type: string;
  actorId: string;
  actorIsSuperAdmin: boolean;
  data: Record<string, unknown>;
  createdAt: string;
};

/** Écrit les entrées dans la transaction de la mutation qui les provoque. */
export async function recordActivity(tx: Tx, entries: ActivityEntry[]): Promise<void> {
  if (entries.length === 0) return;
  const task = schema.task;
  await tx.insert(schema.taskActivity).values(
    entries.map((e) => ({
      id: createId(),
      ...e,
      // Projet de la tâche à cet instant : borne ce que chacun peut relire plus tard.
      projectId: sql<string>`(select ${task.projectId} from ${task} where ${task.id} = ${e.taskId})`,
    })),
  );
}

/**
 * Du plus ancien au plus récent. Une entrée écrite dans un projet que `m` ne voit pas est omise ;
 * un `project_moved` visible dont le projet d'origine ne l'est pas masque la clé d'origine ;
 * une entrée de relation dont l'autre projet est invisible ou inconnu est omise.
 */
export async function listActivity(db: Db, m: Membership, taskId: string): Promise<ActivityDto[]> {
  const rows = await db
    .select()
    .from(schema.taskActivity)
    .where(eq(schema.taskActivity.taskId, taskId))
    .orderBy(asc(schema.taskActivity.seq));
  const superAdmins = await superAdminIds(
    db,
    rows.map((r) => r.actorId),
  );
  return rows
    .filter((r) => canSeeProject(m, r.projectId))
    .filter(
      (r) =>
        !r.type.startsWith("relation_") ||
        (typeof r.data.projectId === "string" && canSeeProject(m, r.data.projectId)),
    )
    .map(({ id, type, actorId, data, createdAt }) => {
      const from = data.fromProjectId;
      const hidden =
        type === "project_moved" && typeof from === "string" && !canSeeProject(m, from);
      return {
        id,
        type,
        actorId,
        actorIsSuperAdmin: superAdmins.has(actorId),
        data: hidden ? { ...data, fromKey: null, fromProjectId: null } : data,
        createdAt: createdAt.toISOString(),
      };
    });
}
