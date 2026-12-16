import { type Db, schema } from "@sp/db";
import { BUILT_IN_ROLES, can, type Grants, type Permission, validateGrants } from "@sp/permissions";
import { and, eq } from "drizzle-orm";
import type { FastifyRequest } from "fastify";
import { forbidden, notFound } from "../errors";
import { requireSession } from "./auth-hooks";

export type ProjectAccess = "all" | { projectIds: string[] };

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
  db: Db,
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

export function canSeeProject(m: Membership, projectId: string): boolean {
  return m.projectAccess === "all" || m.projectAccess.projectIds.includes(projectId);
}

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

declare module "fastify" {
  interface FastifyRequest {
    membership: Membership;
  }
}
