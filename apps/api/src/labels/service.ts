import { createId } from "@paralleldrive/cuid2";
import { type Db, schema } from "@sp/db";
import { and, asc, eq, inArray, type SQL, sql } from "drizzle-orm";
import { recordActivity } from "../activity/service";
import { isUniqueViolation } from "../db-errors";
import { badRequest, conflict, notFound } from "../errors";
import { assertCan, type Membership } from "../http/access";

export const LABEL_COLORS = [
  "gray",
  "red",
  "orange",
  "yellow",
  "green",
  "teal",
  "blue",
  "purple",
  "pink",
] as const;
export type LabelColor = (typeof LABEL_COLORS)[number];

export type LabelDto = { id: string; workspaceId: string; name: string; color: LabelColor };

type LabelRow = typeof schema.label.$inferSelect;

function toDto(row: LabelRow): LabelDto {
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    name: row.name,
    color: row.color as LabelColor,
  };
}

/** Ordre d'affichage des labels : nom sans casse, puis id. */
const byName = [sql`lower(${schema.label.name})`, asc(schema.label.id)] as const;

const taken = () => conflict("A label with this name already exists");

export async function listLabels(db: Db, workspaceId: string): Promise<LabelDto[]> {
  const rows = await db
    .select()
    .from(schema.label)
    .where(eq(schema.label.workspaceId, workspaceId))
    .orderBy(...byName);
  return rows.map(toDto);
}

export async function createLabel(
  db: Db,
  workspaceId: string,
  input: { name: string; color: LabelColor },
): Promise<LabelDto> {
  try {
    const [row] = await db
      .insert(schema.label)
      .values({ id: createId(), workspaceId, ...input })
      .returning();
    return toDto(row as LabelRow);
  } catch (err) {
    if (isUniqueViolation(err)) throw taken();
    throw err;
  }
}

export async function updateLabel(
  db: Db,
  workspaceId: string,
  labelId: string,
  input: { name?: string; color?: LabelColor },
): Promise<LabelDto> {
  const set = Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined));
  try {
    const [row] =
      Object.keys(set).length === 0
        ? await db
            .select()
            .from(schema.label)
            .where(and(eq(schema.label.id, labelId), eq(schema.label.workspaceId, workspaceId)))
        : await db
            .update(schema.label)
            .set(set)
            .where(and(eq(schema.label.id, labelId), eq(schema.label.workspaceId, workspaceId)))
            .returning();
    if (!row) throw notFound("Label not found");
    return toDto(row);
  } catch (err) {
    if (isUniqueViolation(err)) throw taken();
    throw err;
  }
}

/**
 * Les tâches perdent le label (cascade). Aucune entrée d'historique n'est écrite sur elles :
 * ce n'est pas un changement de la tâche, et les entrées passées gardent le nom du label.
 */
export async function deleteLabel(db: Db, workspaceId: string, labelId: string) {
  const deleted = await db
    .delete(schema.label)
    .where(and(eq(schema.label.id, labelId), eq(schema.label.workspaceId, workspaceId)))
    .returning({ id: schema.label.id });
  if (deleted.length === 0) throw notFound("Label not found");
}

/** Ids des labels de chaque tâche, dans l'ordre des noms ; tâche sans label absente de la map. */
export async function labelIdsByTask(
  db: Pick<Db, "select">,
  taskIds: string[],
): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  if (taskIds.length === 0) return out;
  const rows = await db
    .select({ taskId: schema.taskLabel.taskId, labelId: schema.label.id })
    .from(schema.taskLabel)
    .innerJoin(schema.label, eq(schema.label.id, schema.taskLabel.labelId))
    .where(inArray(schema.taskLabel.taskId, taskIds))
    .orderBy(...byName);
  for (const r of rows) out.set(r.taskId, [...(out.get(r.taskId) ?? []), r.labelId]);
  return out;
}

/** Comme `labelIdsByTask`, pour les tâches qui satisfont `where` (une jointure, sans liste d'ids). */
export async function labelIdsWhere(
  db: Pick<Db, "select">,
  where: SQL,
): Promise<Map<string, string[]>> {
  const rows = await db
    .select({ taskId: schema.taskLabel.taskId, labelId: schema.label.id })
    .from(schema.taskLabel)
    .innerJoin(schema.label, eq(schema.label.id, schema.taskLabel.labelId))
    .innerJoin(schema.task, eq(schema.task.id, schema.taskLabel.taskId))
    .where(where)
    .orderBy(...byName);
  const out = new Map<string, string[]>();
  for (const r of rows) out.set(r.taskId, [...(out.get(r.taskId) ?? []), r.labelId]);
  return out;
}

/** Remplace atomiquement les labels de la tâche ; l'historique ne note que les noms ajoutés/retirés. */
export async function setTaskLabels(
  db: Db,
  m: Membership,
  taskId: string,
  labelIds: string[],
): Promise<{ labelIds: string[] }> {
  const wanted = [...new Set(labelIds)];
  const [first] = await db
    .select({ authorId: schema.task.authorId })
    .from(schema.task)
    .where(eq(schema.task.id, taskId));
  if (!first) throw notFound("Task not found");
  assertCan(m, "task.update", first.authorId);
  return db.transaction(async (tx) => {
    const [locked] = await tx
      .select({ id: schema.task.id })
      .from(schema.task)
      .where(eq(schema.task.id, taskId))
      .for("update");
    if (!locked) throw notFound("Task not found");
    // Verrou partagé : un label ne peut pas être supprimé avant la fin de la transaction.
    const found =
      wanted.length === 0
        ? []
        : await tx
            .select()
            .from(schema.label)
            .where(
              and(inArray(schema.label.id, wanted), eq(schema.label.workspaceId, m.workspaceId)),
            )
            .orderBy(...byName)
            .for("share");
    if (found.length !== wanted.length) throw badRequest("Unknown label");
    const current = await tx
      .select({ id: schema.label.id, name: schema.label.name })
      .from(schema.taskLabel)
      .innerJoin(schema.label, eq(schema.label.id, schema.taskLabel.labelId))
      .where(eq(schema.taskLabel.taskId, taskId))
      .orderBy(...byName);

    const wantedIds = new Set(wanted);
    const currentIds = new Set(current.map((l) => l.id));
    const added = found.filter((l) => !currentIds.has(l.id));
    const removed = current.filter((l) => !wantedIds.has(l.id));
    if (removed.length > 0) {
      await tx.delete(schema.taskLabel).where(
        and(
          eq(schema.taskLabel.taskId, taskId),
          inArray(
            schema.taskLabel.labelId,
            removed.map((l) => l.id),
          ),
        ),
      );
    }
    if (added.length > 0) {
      await tx.insert(schema.taskLabel).values(added.map((l) => ({ taskId, labelId: l.id })));
    }
    if (added.length + removed.length > 0) {
      // `added` et `removed` suivent l'ordre des noms (requêtes ci-dessus).
      const names = (list: { name: string }[]) => list.map((l) => l.name);
      await recordActivity(tx, [
        {
          taskId,
          actorId: m.userId,
          type: "labels_changed",
          data: { added: names(added), removed: names(removed) },
        },
      ]);
    }
    return { labelIds: (await labelIdsByTask(tx, [taskId])).get(taskId) ?? [] };
  });
}
