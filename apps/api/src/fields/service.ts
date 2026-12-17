import { createId } from "@paralleldrive/cuid2";
import { type Db, schema } from "@sp/db";
import { and, asc, eq, inArray, type SQL, sql } from "drizzle-orm";
import { recordActivity } from "../activity/service";
import { isUniqueViolation } from "../db-errors";
import { badRequest, conflict, notFound } from "../errors";
import { assertCan, type Membership } from "../http/access";
import type { Tx } from "../tasks/done";
import { lockProjects } from "../tasks/locks";
import { type FieldValue, validateValue } from "./values";

export const MAX_FIELDS_PER_PROJECT = 50;
export const MAX_OPTIONS_PER_FIELD = 100;
export const MAX_OPTION_LABEL = 100;

export type FieldDto = {
  id: string;
  projectId: string;
  name: string;
  type: schema.FieldType;
  options: schema.FieldOption[];
  required: boolean;
  position: number;
};
export type FieldValues = Record<string, FieldValue>;

type FieldRow = typeof schema.customField.$inferSelect;

const toDto = (r: FieldRow): FieldDto => ({
  id: r.id,
  projectId: r.projectId,
  name: r.name,
  type: r.type,
  options: r.options,
  required: r.required,
  position: r.position,
});

const hasOptions = (type: schema.FieldType) => type === "select" || type === "multi_select";
const nameTaken = () => conflict("A field with this name already exists");
const byPosition = [asc(schema.customField.position), asc(schema.customField.id)] as const;

/** Libellés rognés, non vides et uniques (sans casse) dans le champ ; ids conservés ou générés. */
function normalizeOptions(
  type: schema.FieldType,
  input: Array<{ id?: string; label: string }>,
  current: schema.FieldOption[],
): schema.FieldOption[] {
  if (!hasOptions(type)) {
    if (input.length > 0) throw badRequest("Only select fields have options");
    return [];
  }
  if (input.length > MAX_OPTIONS_PER_FIELD) {
    throw badRequest(`A field has at most ${MAX_OPTIONS_PER_FIELD} options`);
  }
  const known = new Set(current.map((o) => o.id));
  const ids = new Set<string>();
  const labels = new Set<string>();
  return input.map((o) => {
    const label = o.label.trim();
    if (label === "") throw badRequest("Option label cannot be empty");
    if (label.length > MAX_OPTION_LABEL) {
      throw badRequest(`An option label has at most ${MAX_OPTION_LABEL} characters`);
    }
    if (labels.has(label.toLowerCase())) throw badRequest("Option labels must be unique");
    labels.add(label.toLowerCase());
    if (o.id === undefined) return { id: createId(), label };
    if (!known.has(o.id)) throw badRequest("Unknown option");
    if (ids.has(o.id)) throw badRequest("Duplicate option");
    ids.add(o.id);
    return { id: o.id, label };
  });
}

export async function listFields(db: Pick<Db, "select">, projectId: string): Promise<FieldDto[]> {
  const rows = await db
    .select()
    .from(schema.customField)
    .where(eq(schema.customField.projectId, projectId))
    .orderBy(...byPosition);
  return rows.map(toDto);
}

export async function createField(
  db: Db,
  projectId: string,
  input: { name: string; type: schema.FieldType; options?: string[]; required?: boolean },
): Promise<FieldDto> {
  const options = normalizeOptions(
    input.type,
    (input.options ?? []).map((label) => ({ label })),
    [],
  );
  try {
    return await db.transaction(async (tx) => {
      await lockProjects(tx, [projectId]);
      const existing = await tx
        .select({ id: schema.customField.id })
        .from(schema.customField)
        .where(eq(schema.customField.projectId, projectId));
      if (existing.length >= MAX_FIELDS_PER_PROJECT) {
        throw badRequest(`A project has at most ${MAX_FIELDS_PER_PROJECT} fields`);
      }
      const [row] = await tx
        .insert(schema.customField)
        .values({
          id: createId(),
          projectId,
          name: input.name,
          type: input.type,
          options,
          required: input.required ?? false,
          position: existing.length,
        })
        .returning();
      return toDto(row as FieldRow);
    });
  } catch (err) {
    if (isUniqueViolation(err)) throw nameTaken();
    throw err;
  }
}

/** Retire des valeurs les options supprimées ; une valeur qui devient vide disparaît. */
async function removeOptionValues(tx: Tx, field: FieldRow, removed: string[]) {
  if (removed.length === 0) return;
  const v = schema.taskFieldValue;
  const inRemoved = (expr: SQL) =>
    sql`${expr} in (${sql.join(
      removed.map((id) => sql`${id}`),
      sql`, `,
    )})`;
  if (field.type === "select") {
    await tx.delete(v).where(and(eq(v.fieldId, field.id), inRemoved(sql`${v.value} #>> '{}'`)));
    return;
  }
  // Seules les valeurs qui contiennent une option retirée sont réécrites, l'ordre des autres est conservé.
  await tx
    .update(v)
    .set({
      value: sql`coalesce((select jsonb_agg(e.val order by e.ord) from jsonb_array_elements(${v.value}) with ordinality as e(val, ord) where not (${inRemoved(sql`e.val #>> '{}'`)})), '[]'::jsonb)`,
    })
    .where(
      and(
        eq(v.fieldId, field.id),
        sql`exists (select 1 from jsonb_array_elements(${v.value}) x where ${inRemoved(sql`x #>> '{}'`)})`,
      ),
    );
  await tx.delete(v).where(and(eq(v.fieldId, field.id), sql`${v.value} = '[]'::jsonb`));
}

export async function updateField(
  db: Db,
  projectId: string,
  fieldId: string,
  input: {
    name?: string;
    required?: boolean;
    position?: number;
    options?: Array<{ id?: string; label: string }>;
  },
): Promise<FieldDto> {
  try {
    return await db.transaction(async (tx) => {
      await lockProjects(tx, [projectId]);
      // Verrou exclusif : les `PUT` de valeur en cours (FOR UPDATE/SHARE) se terminent avant le nettoyage.
      const [field] = await tx
        .select()
        .from(schema.customField)
        .where(and(eq(schema.customField.id, fieldId), eq(schema.customField.projectId, projectId)))
        .for("update");
      if (!field) throw notFound("Field not found");

      const set: Partial<typeof schema.customField.$inferInsert> = {};
      if (input.name !== undefined) set.name = input.name;
      if (input.required !== undefined) set.required = input.required;
      if (input.options !== undefined) {
        const options = normalizeOptions(field.type, input.options, field.options);
        const kept = new Set(options.map((o) => o.id));
        await removeOptionValues(
          tx,
          field,
          field.options.filter((o) => !kept.has(o.id)).map((o) => o.id),
        );
        set.options = options;
      }
      if (Object.keys(set).length > 0) {
        await tx.update(schema.customField).set(set).where(eq(schema.customField.id, fieldId));
      }
      if (input.position !== undefined) {
        const all = await tx
          .select({ id: schema.customField.id, position: schema.customField.position })
          .from(schema.customField)
          .where(eq(schema.customField.projectId, projectId))
          .orderBy(...byPosition);
        const order = all.map((f) => f.id).filter((id) => id !== fieldId);
        order.splice(Math.min(input.position, order.length), 0, fieldId);
        const current = new Map(all.map((f) => [f.id, f.position]));
        for (const [i, id] of order.entries()) {
          if (current.get(id) !== i) {
            await tx
              .update(schema.customField)
              .set({ position: i })
              .where(eq(schema.customField.id, id));
          }
        }
      }
      const [row] = await tx
        .select()
        .from(schema.customField)
        .where(eq(schema.customField.id, fieldId));
      return toDto(row as FieldRow);
    });
  } catch (err) {
    if (isUniqueViolation(err)) throw nameTaken();
    throw err;
  }
}

/** Supprime le champ et ses valeurs (cascade) ; les autres champs se resserrent. */
export async function deleteField(db: Db, projectId: string, fieldId: string) {
  await db.transaction(async (tx) => {
    await lockProjects(tx, [projectId]);
    const [field] = await tx
      .select({ position: schema.customField.position })
      .from(schema.customField)
      .where(and(eq(schema.customField.id, fieldId), eq(schema.customField.projectId, projectId)))
      .for("update");
    if (!field) throw notFound("Field not found");
    await tx.delete(schema.customField).where(eq(schema.customField.id, fieldId));
    await tx
      .update(schema.customField)
      .set({ position: sql`${schema.customField.position} - 1` })
      .where(
        and(
          eq(schema.customField.projectId, projectId),
          sql`${schema.customField.position} > ${field.position}`,
        ),
      );
  });
}

/**
 * Pose (`value`) ou efface (`null`) la valeur d'un champ. Le verrou partagé sur la ligne du champ
 * empêche `updateField` de retirer l'option choisie avant la fin de la transaction.
 */
export async function setFieldValue(
  db: Db,
  m: Membership,
  taskId: string,
  fieldId: string,
  value: unknown,
): Promise<{ value: FieldValue | null }> {
  const [first] = await db
    .select({ authorId: schema.task.authorId })
    .from(schema.task)
    .where(eq(schema.task.id, taskId));
  if (!first) throw notFound("Task not found");
  assertCan(m, "task.update", first.authorId);
  return db.transaction(async (tx) => {
    // Verrou exclusif sur la tâche : un déplacement de projet ne passe pas entre la vérification et l'écriture.
    const [task] = await tx
      .select({ projectId: schema.task.projectId })
      .from(schema.task)
      .where(eq(schema.task.id, taskId))
      .for("update");
    if (!task) throw notFound("Task not found");
    const [field] = await tx
      .select()
      .from(schema.customField)
      .where(
        and(eq(schema.customField.id, fieldId), eq(schema.customField.projectId, task.projectId)),
      )
      .for("share");
    if (!field) throw notFound("Field not found");

    // Un texte vide ou une sélection multiple vide équivaut à aucune valeur.
    const cleared =
      value === null ||
      (field.type === "multi_select" && isEmptyArray(value)) ||
      (field.type === "text" && typeof value === "string" && value.trim() === "");
    const next = cleared ? null : validateValue(field, value);

    const [existing] = await tx
      .select({ value: schema.taskFieldValue.value })
      .from(schema.taskFieldValue)
      .where(
        and(eq(schema.taskFieldValue.taskId, taskId), eq(schema.taskFieldValue.fieldId, fieldId)),
      );
    // Rien à effacer : sans effet, même sur un champ obligatoire.
    if (next === null && !existing) return { value: null };
    if (next === null && field.required) throw badRequest("A required field cannot be cleared");
    const changed = JSON.stringify(existing?.value ?? null) !== JSON.stringify(next);
    if (!changed) return { value: next };
    if (next === null) {
      await tx
        .delete(schema.taskFieldValue)
        .where(
          and(eq(schema.taskFieldValue.taskId, taskId), eq(schema.taskFieldValue.fieldId, fieldId)),
        );
    } else {
      await tx
        .insert(schema.taskFieldValue)
        .values({ taskId, fieldId, value: next })
        .onConflictDoUpdate({
          target: [schema.taskFieldValue.taskId, schema.taskFieldValue.fieldId],
          set: { value: next },
        });
    }
    await recordActivity(tx, [
      { taskId, actorId: m.userId, type: "field_value_changed", data: { field: field.name } },
    ]);
    return { value: next };
  });
}

const isEmptyArray = (v: unknown) => Array.isArray(v) && v.length === 0;

function group(rows: { taskId: string; fieldId: string; value: FieldValue }[]) {
  const out = new Map<string, FieldValues>();
  for (const r of rows) out.set(r.taskId, { ...out.get(r.taskId), [r.fieldId]: r.value });
  return out;
}

/** Valeurs de champs d'une tâche (clé = id du champ) ; tâche sans valeur absente de la map. */
export async function fieldValuesByTask(
  db: Pick<Db, "select">,
  taskIds: string[],
): Promise<Map<string, FieldValues>> {
  if (taskIds.length === 0) return new Map();
  return group(
    await db
      .select({
        taskId: schema.taskFieldValue.taskId,
        fieldId: schema.taskFieldValue.fieldId,
        value: schema.taskFieldValue.value,
      })
      .from(schema.taskFieldValue)
      .where(inArray(schema.taskFieldValue.taskId, taskIds)),
  );
}

/** Comme `fieldValuesByTask`, pour les tâches qui satisfont `where` (une jointure, sans liste d'ids). */
export async function fieldValuesWhere(
  db: Pick<Db, "select">,
  where: SQL,
): Promise<Map<string, FieldValues>> {
  return group(
    await db
      .select({
        taskId: schema.taskFieldValue.taskId,
        fieldId: schema.taskFieldValue.fieldId,
        value: schema.taskFieldValue.value,
      })
      .from(schema.taskFieldValue)
      .innerJoin(schema.task, eq(schema.task.id, schema.taskFieldValue.taskId))
      .where(where),
  );
}
