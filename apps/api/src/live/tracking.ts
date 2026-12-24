import type { Db } from "@sp/db";
import { sql } from "drizzle-orm";
import type { FastifyRequest } from "fastify";
import type { ProjectRef } from "../http/access";

/** Projets touchés par une écriture, et projets reliés par une relation (valeur : projets touchés qui les relient). */
export type LiveTracking = {
  projects: Map<string, string>;
  linked: Map<string, Set<string>>;
  /** Tâche visée par un signal `task` quand la route n'a pas `:taskId` (suppression de pièce jointe). */
  taskId?: string;
};

/** Projets reliés à `projectId` par une relation, dans un sens ou dans l'autre : deux accès par index. */
async function linkedProjects(db: Db, projectId: string): Promise<string[]> {
  const { rows } = await db.execute<{ project_id: string }>(sql`
    select o.project_id from task t
      join task_relation r on r.source_task_id = t.id
      join task o on o.id = r.target_task_id
      where t.project_id = ${projectId} and o.project_id <> t.project_id
    union
    select o.project_id from task t
      join task_relation r on r.target_task_id = t.id
      join task o on o.id = r.source_task_id
      where t.project_id = ${projectId} and o.project_id <> t.project_id`);
  return rows.map((r) => r.project_id);
}

async function addLinked(db: Db, tracking: LiveTracking, projectId: string) {
  for (const other of await linkedProjects(db, projectId)) {
    const via = tracking.linked.get(other) ?? new Set<string>();
    via.add(projectId);
    tracking.linked.set(other, via);
  }
}

/**
 * Note `project` comme touché par l'écriture en cours, avec les projets qu'une relation y relie
 * avant l'écriture ; `completeTracking` ajoute ceux d'après. À appeler avant l'écriture.
 */
export async function trackProject(
  request: FastifyRequest,
  db: Db,
  project: ProjectRef,
  { withLinks = true } = {},
) {
  request.live ??= { projects: new Map(), linked: new Map() };
  request.live.projects.set(project.id, project.workspaceId);
  if (withLinks) await addLinked(db, request.live, project.id);
}

export const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/** Ajoute les projets reliés après l'écriture (relation créée, tâche déplacée). */
export async function completeTracking(db: Db, tracking: LiveTracking) {
  for (const id of tracking.projects.keys()) await addLinked(db, tracking, id);
  for (const id of tracking.projects.keys()) tracking.linked.delete(id);
}

declare module "fastify" {
  interface FastifyRequest {
    live: LiveTracking | null;
  }
}
