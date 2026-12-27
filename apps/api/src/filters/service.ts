import { createId } from "@paralleldrive/cuid2";
import { type Db, schema } from "@sp/db";
import { and, asc, count, eq, sql } from "drizzle-orm";
import { conflict, notFound } from "../errors";

const MAX_FILTERS = 50;

export type SavedFilterDto = { id: string; name: string; filter: schema.TaskFilter };

const { savedFilter } = schema;
const dto = { id: savedFilter.id, name: savedFilter.name, filter: savedFilter.filter };

const mine = (userId: string, projectId: string) =>
  and(eq(savedFilter.userId, userId), eq(savedFilter.projectId, projectId));

export async function listFilters(
  db: Db,
  userId: string,
  projectId: string,
): Promise<SavedFilterDto[]> {
  return db
    .select(dto)
    .from(savedFilter)
    .where(mine(userId, projectId))
    .orderBy(sql`lower(${savedFilter.name})`, asc(savedFilter.id));
}

/** Crée le filtre, ou remplace celui du même nom (sans tenir compte de la casse). */
export async function saveFilter(
  db: Db,
  userId: string,
  projectId: string,
  input: { name: string; filter: schema.TaskFilter },
): Promise<SavedFilterDto> {
  return db.transaction(async (tx) => {
    const [project] = await tx
      .select({ id: schema.project.id })
      .from(schema.project)
      .where(eq(schema.project.id, projectId))
      .for("key share");
    if (!project) throw notFound("Project not found");
    // Sérialise les enregistrements d'une même personne : le nom et le plafond se lisent sous ce verrou.
    await tx
      .select({ id: schema.user.id })
      .from(schema.user)
      .where(eq(schema.user.id, userId))
      .for("no key update");
    const [replaced] = await tx
      .update(savedFilter)
      .set(input)
      .where(and(mine(userId, projectId), sql`lower(${savedFilter.name}) = lower(${input.name})`))
      .returning(dto);
    if (replaced) return replaced;
    const [saved] = await tx
      .select({ n: count() })
      .from(savedFilter)
      .where(mine(userId, projectId));
    if ((saved?.n ?? 0) >= MAX_FILTERS) {
      throw conflict(`A project holds at most ${MAX_FILTERS} saved filters`);
    }
    const [created] = await tx
      .insert(savedFilter)
      .values({ id: createId(), userId, projectId, ...input })
      .returning(dto);
    return created as SavedFilterDto;
  });
}

export async function deleteFilter(db: Db, userId: string, projectId: string, filterId: string) {
  const deleted = await db
    .delete(savedFilter)
    .where(and(eq(savedFilter.id, filterId), mine(userId, projectId)))
    .returning({ id: savedFilter.id });
  if (deleted.length === 0) throw notFound("Filter not found");
}
