import { type Db, schema } from "@sp/db";
import {
  BUILT_IN_ROLES,
  can,
  covers,
  type Grants,
  type Permission,
  validateGrants,
} from "@sp/permissions";
import { and, eq, inArray, type SQL, sql } from "drizzle-orm";
import { type AnyPgColumn, alias } from "drizzle-orm/pg-core";
import type { FastifyRequest } from "fastify";
import { badRequest, forbidden, notFound } from "../errors";
import { SAFE_METHODS, trackProject } from "../live/tracking";
import { requireSession } from "./auth-hooks";

export type ProjectAccess = "all" | { projectIds: string[] };

/**
 * Parmi `userIds`, ceux qui sont super-admins. L'interface ne nomme que les membres de l'espace :
 * l'indicateur lui permet d'étiqueter un super-admin qui n'en est pas membre.
 */
export async function superAdminIds(
  db: Pick<Db, "select">,
  userIds: string[],
): Promise<Set<string>> {
  if (userIds.length === 0) return new Set();
  const rows = await db
    .select({ id: schema.user.id })
    .from(schema.user)
    .where(and(inArray(schema.user.id, [...new Set(userIds)]), eq(schema.user.isSuperAdmin, true)));
  return new Set(rows.map((r) => r.id));
}

export type Membership = {
  /** `null` pour un super-admin qui n'est pas membre de l'espace. */
  memberId: string | null;
  workspaceId: string;
  userId: string;
  roleKey: string;
  grants: Grants;
  projectAccess: ProjectAccess;
};

/**
 * Appartenance effective de `userId` à l'espace, ou `null`. Un super-admin non
 * membre reçoit un `Membership` synthétique aux droits `owner` sur tous les projets ;
 * un super-admin membre garde son `memberId`/`roleKey` réels mais a les droits `owner`.
 */
export async function loadMembership(
  db: Pick<Db, "select">,
  userId: string,
  workspaceId: string,
): Promise<Membership | null> {
  const [u] = await db
    .select({ isSuperAdmin: schema.user.isSuperAdmin })
    .from(schema.user)
    .where(eq(schema.user.id, userId));
  const isSuperAdmin = u?.isSuperAdmin === true;

  const [row] = await db
    .select({
      memberId: schema.workspaceMember.id,
      projectAccess: schema.workspaceMember.projectAccess,
      roleKey: schema.role.key,
      grants: schema.role.grants,
    })
    .from(schema.workspaceMember)
    .innerJoin(schema.role, eq(schema.role.id, schema.workspaceMember.roleId))
    .where(
      and(
        eq(schema.workspaceMember.workspaceId, workspaceId),
        eq(schema.workspaceMember.userId, userId),
      ),
    );

  if (row) {
    let projectAccess: ProjectAccess = "all";
    if (row.projectAccess === "selected") {
      const rows = await db
        .select({ projectId: schema.workspaceMemberProject.projectId })
        .from(schema.workspaceMemberProject)
        .where(eq(schema.workspaceMemberProject.memberId, row.memberId));
      projectAccess = { projectIds: rows.map((r) => r.projectId) };
    }
    return {
      memberId: row.memberId,
      workspaceId,
      userId,
      roleKey: row.roleKey,
      grants: isSuperAdmin ? BUILT_IN_ROLES.owner.grants : validateGrants(row.grants),
      projectAccess: isSuperAdmin ? "all" : projectAccess,
    };
  }

  if (!isSuperAdmin) return null;
  const [ws] = await db
    .select({ id: schema.workspace.id })
    .from(schema.workspace)
    .where(eq(schema.workspace.id, workspaceId));
  if (!ws) return null;
  return {
    memberId: null,
    workspaceId,
    userId,
    roleKey: "owner",
    grants: BUILT_IN_ROLES.owner.grants,
    projectAccess: "all",
  };
}

/** 403 si `m` n'a pas `permission` ; avec `authorId`, la portée « les miennes » est évaluée. */
export function assertCan(m: Membership, permission: Permission, authorId?: string) {
  const ok = can(
    m.grants,
    permission,
    authorId === undefined ? undefined : { actorId: m.userId, authorId },
  );
  if (!ok) throw forbidden("Missing permission");
}

export function coversGrants(actor: Membership, target: unknown): boolean {
  return covers(actor.grants, validateGrants(target));
}

/** Plafond : un acteur n'accorde, ne modifie ni ne retire que des droits qu'il détient lui-même. */
export function assertCoversGrants(actor: Membership, target: unknown) {
  if (!coversGrants(actor, target)) throw forbidden("Missing permission");
}

export function canSeeProject(m: Membership, projectId: string): boolean {
  return m.projectAccess === "all" || m.projectAccess.projectIds.includes(projectId);
}

// Sans alias, ces tables masqueraient celle d'une colonne passée en `userId`, comparée alors à
// elle-même : vrai pour tout le monde. `${table} ${alias}` : l'alias seul s'écrit sans sa table.
const su = alias(schema.user, "su");
const wm = alias(schema.workspaceMember, "wm");
const wmp = alias(schema.workspaceMemberProject, "wmp");

const isSuperAdmin = (userId: string | AnyPgColumn) => sql`exists (
  select 1 from ${schema.user} ${su}
  where ${su.id} = ${userId} and ${su.isSuperAdmin}
)`;

/**
 * Condition SQL sur `project` : visible, et `userId` est réellement membre de l'espace. Même règle
 * que `loadMembership` + `canSeeProject` avec un `memberId`. `project` est la table de la requête ;
 * `userId`, une valeur ou une colonne de cette requête.
 */
export const memberProjects = (userId: string | AnyPgColumn): SQL => sql`exists (
  select 1 from ${schema.workspaceMember} ${wm}
  where ${wm.workspaceId} = ${schema.project.workspaceId}
    and ${wm.userId} = ${userId}
    and (
      ${wm.projectAccess} = 'all'
      or exists (
        select 1 from ${schema.workspaceMemberProject} ${wmp}
        where ${wmp.memberId} = ${wm.id}
          and ${wmp.projectId} = ${schema.project.id}
      )
      or ${isSuperAdmin(userId)}
    )
)`;

/** Condition SQL sur `project` : ce que `userId` peut lire, tout pour un super-admin même extérieur. */
export const visibleProjects = (userId: string): SQL =>
  sql`(${isSuperAdmin(userId)} or ${memberProjects(userId)})`;

/**
 * preHandler : ouvre la session si besoin, charge `request.membership` depuis
 * `params.workspaceId`. Non membre → 404, permission manquante → 403.
 */
export function requireWorkspace(permission?: Permission) {
  return async (request: FastifyRequest, reply: Parameters<typeof requireSession>[1]) => {
    if (!request.user) await requireSession(request, reply);
    const { workspaceId } = request.params as { workspaceId: string };
    const membership = await loadMembership(request.server.deps.db, request.user.id, workspaceId);
    if (!membership) throw notFound("Workspace not found");
    if (permission && !can(membership.grants, permission)) {
      throw forbidden("Missing permission");
    }
    request.membership = membership;
  };
}

/**
 * Un acteur limité ne peut accorder que des projets de son propre périmètre : jamais
 * « tous », et un projet hors périmètre se déclare « inconnu » pour ne rien révéler.
 */
export function assertWithinActorScope(actor: Membership, requested: string[] | null) {
  if (actor.projectAccess === "all") return;
  if (requested === null) throw forbidden("Missing permission");
  const scope = actor.projectAccess.projectIds;
  if (requested.some((id) => !scope.includes(id))) throw badRequest("Unknown project");
}

/**
 * Un acteur limité ne gère (retire, révoque) qu'une cible dont l'accès tient entièrement
 * dans son périmètre : jamais « tous », jamais un projet qu'il ne voit pas.
 */
export function assertTargetWithinActorScope(actor: Membership, targetProjectIds: string[] | null) {
  if (actor.projectAccess === "all") return;
  if (targetProjectIds === null || targetProjectIds.some((id) => !canSeeProject(actor, id))) {
    throw forbidden("Missing permission");
  }
}

export type ProjectRef = { id: string; workspaceId: string };

/**
 * Résout chaque paramètre de ressource présent ; tous doivent désigner le même projet,
 * sinon `null` (→ 404). Aucun paramètre présent : erreur de programmation de la route.
 */
async function resolveProject(db: Db, params: Record<string, string | undefined>) {
  const { projectId, columnId, taskId, sprintId, attachmentId } = params;
  const pick = { id: schema.project.id, workspaceId: schema.project.workspaceId };
  const lookups: Promise<ProjectRef[]>[] = [];
  if (projectId) {
    lookups.push(db.select(pick).from(schema.project).where(eq(schema.project.id, projectId)));
  }
  if (columnId) {
    lookups.push(
      db
        .select(pick)
        .from(schema.column)
        .innerJoin(schema.project, eq(schema.project.id, schema.column.projectId))
        .where(eq(schema.column.id, columnId)),
    );
  }
  if (taskId) {
    lookups.push(
      db
        .select(pick)
        .from(schema.task)
        .innerJoin(schema.project, eq(schema.project.id, schema.task.projectId))
        .where(eq(schema.task.id, taskId)),
    );
  }
  if (sprintId) {
    lookups.push(
      db
        .select(pick)
        .from(schema.sprint)
        .innerJoin(schema.project, eq(schema.project.id, schema.sprint.projectId))
        .where(eq(schema.sprint.id, sprintId)),
    );
  }
  if (attachmentId) {
    lookups.push(
      db
        .select(pick)
        .from(schema.attachment)
        .innerJoin(schema.task, eq(schema.task.id, schema.attachment.taskId))
        .innerJoin(schema.project, eq(schema.project.id, schema.task.projectId))
        .where(eq(schema.attachment.id, attachmentId)),
    );
  }
  if (lookups.length === 0) {
    throw new Error(
      "requireProject: route has no projectId/columnId/taskId/sprintId/attachmentId param",
    );
  }
  const found = (await Promise.all(lookups)).map((rows) => rows[0]);
  const [first] = found;
  if (!first || found.some((p) => p?.id !== first.id)) return null;
  return first;
}

/**
 * preHandler : retrouve le projet depuis `params.projectId`, `columnId`, `taskId`,
 * `sprintId` ou `attachmentId`, puis charge `request.project` et `request.membership`.
 * Ressource absente, non-membre ou projet hors accès → 404 ; permission manquante → 403.
 * Les permissions à portée `own` sont tranchées par le service.
 */
export function requireProject(permission?: Permission) {
  return async (request: FastifyRequest, reply: Parameters<typeof requireSession>[1]) => {
    if (!request.user) await requireSession(request, reply);
    const db = request.server.deps.db;
    const project = await resolveProject(db, request.params as Record<string, string | undefined>);
    if (!project) throw notFound("Project not found");
    const membership = await loadMembership(db, request.user.id, project.workspaceId);
    if (!membership || !canSeeProject(membership, project.id)) throw notFound("Project not found");
    if (permission && !can(membership.grants, permission)) {
      throw forbidden("Missing permission");
    }
    request.project = project;
    request.membership = membership;
    // Les projets reliés d'avant l'écriture : une suppression de relation ou de tâche les retire après.
    // Un signal `task` ne passe pas par les projets reliés : inutile de les chercher.
    if (!SAFE_METHODS.has(request.method)) {
      const withLinks = request.routeOptions.config.live !== "task";
      await trackProject(request, db, project, { withLinks });
    }
  };
}

declare module "fastify" {
  interface FastifyRequest {
    membership: Membership;
    project: ProjectRef;
  }
}
