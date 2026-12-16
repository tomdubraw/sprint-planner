import { createId } from "@paralleldrive/cuid2";
import { type Db, schema } from "@sp/db";
import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import { conflict, notFound } from "../errors";
import type { Membership } from "../http/access";

export const DEFAULT_COLUMNS = [
  { name: "À faire", isDone: false },
  { name: "En cours", isDone: false },
  { name: "En revue", isDone: false },
  { name: "Terminé", isDone: true },
];

const projectFields = {
  id: schema.project.id,
  workspaceId: schema.project.workspaceId,
  key: schema.project.key,
  name: schema.project.name,
  defaultSprintDays: schema.project.defaultSprintDays,
  archivedAt: schema.project.archivedAt,
};

type ProjectRow = {
  id: string;
  workspaceId: string;
  key: string;
  name: string;
  defaultSprintDays: number;
  archivedAt: Date | null;
};

const toDto = (p: ProjectRow) => ({ ...p, archivedAt: p.archivedAt?.toISOString() ?? null });

function isUniqueViolation(err: unknown): boolean {
  const e = err as { code?: string; cause?: { code?: string } };
  return e?.code === "23505" || e?.cause?.code === "23505";
}

export async function createProject(db: Db, m: Membership, input: { name: string; key: string }) {
  const id = createId();
  try {
    await db.transaction(async (tx) => {
      await tx.insert(schema.project).values({
        id,
        workspaceId: m.workspaceId,
        key: input.key,
        name: input.name,
      });
      await tx.insert(schema.column).values(
        DEFAULT_COLUMNS.map((c, position) => ({
          id: createId(),
          projectId: id,
          name: c.name,
          isDone: c.isDone,
          position,
        })),
      );
      if (m.memberId && m.projectAccess !== "all") {
        await tx
          .insert(schema.workspaceMemberProject)
          .values({ memberId: m.memberId, projectId: id });
      }
    });
  } catch (err) {
    if (isUniqueViolation(err)) throw conflict("Project key already used in this workspace");
    throw err;
  }
  return getProject(db, id);
}

export async function listProjects(db: Db, m: Membership) {
  const conditions = [
    eq(schema.project.workspaceId, m.workspaceId),
    isNull(schema.project.archivedAt),
  ];
  if (m.projectAccess !== "all") {
    if (m.projectAccess.projectIds.length === 0) return [];
    conditions.push(inArray(schema.project.id, m.projectAccess.projectIds));
  }
  const rows = await db
    .select(projectFields)
    .from(schema.project)
    .where(and(...conditions))
    .orderBy(asc(schema.project.name));
  return rows.map(toDto);
}

export async function getProject(db: Db, projectId: string) {
  const [row] = await db
    .select(projectFields)
    .from(schema.project)
    .where(eq(schema.project.id, projectId));
  if (!row) throw notFound("Project not found");
  return toDto(row);
}

export async function updateProject(
  db: Db,
  projectId: string,
  input: { name?: string; defaultSprintDays?: number },
) {
  const patch: { name?: string; defaultSprintDays?: number } = {};
  if (input.name !== undefined) patch.name = input.name;
  if (input.defaultSprintDays !== undefined) patch.defaultSprintDays = input.defaultSprintDays;
  if (Object.keys(patch).length > 0) {
    await db.update(schema.project).set(patch).where(eq(schema.project.id, projectId));
  }
  return getProject(db, projectId);
}

export async function archiveProject(db: Db, projectId: string) {
  await db
    .update(schema.project)
    .set({ archivedAt: new Date() })
    .where(and(eq(schema.project.id, projectId), isNull(schema.project.archivedAt)));
}

export async function deleteProject(db: Db, projectId: string) {
  await db.delete(schema.project).where(eq(schema.project.id, projectId));
}
