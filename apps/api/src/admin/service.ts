import { type Db, schema } from "@sp/db";
import { and, asc, count, eq, isNull, or } from "drizzle-orm";
import { badRequest, conflict, forbidden, notFound } from "../errors";

export type AdminWorkspaceDto = {
  id: string;
  name: string;
  createdAt: string;
  memberCount: number;
  projectCount: number;
  owner: { userId: string; name: string; email: string; disabled: boolean } | null;
  pendingOwnerEmail: string | null;
};

export type AdminUserDto = {
  id: string;
  name: string;
  email: string;
  isSuperAdmin: boolean;
  disabled: boolean;
  createdAt: string;
  workspaces: { id: string; name: string; roleKey: string; roleName: string }[];
};

/** Cinq requêtes, quel que soit le nombre d'espaces. */
export async function listAdminWorkspaces(db: Db): Promise<AdminWorkspaceDto[]> {
  const [workspaces, members, projects, owners, pending] = await Promise.all([
    db
      .select()
      .from(schema.workspace)
      .orderBy(asc(schema.workspace.name), asc(schema.workspace.id)),
    db
      .select({ id: schema.workspaceMember.workspaceId, n: count() })
      .from(schema.workspaceMember)
      .groupBy(schema.workspaceMember.workspaceId),
    db
      .select({ id: schema.project.workspaceId, n: count() })
      .from(schema.project)
      .groupBy(schema.project.workspaceId),
    db
      .select({
        workspaceId: schema.workspaceMember.workspaceId,
        userId: schema.user.id,
        name: schema.user.name,
        email: schema.user.email,
        disabledAt: schema.user.disabledAt,
      })
      .from(schema.workspaceMember)
      .innerJoin(schema.role, eq(schema.role.id, schema.workspaceMember.roleId))
      .innerJoin(schema.user, eq(schema.user.id, schema.workspaceMember.userId))
      .where(eq(schema.role.key, "owner")),
    db
      .select({ workspaceId: schema.invitation.workspaceId, email: schema.invitation.email })
      .from(schema.invitation)
      .innerJoin(schema.role, eq(schema.role.id, schema.invitation.roleId))
      .where(
        and(
          eq(schema.role.key, "owner"),
          isNull(schema.invitation.acceptedAt),
          isNull(schema.invitation.revokedAt),
        ),
      )
      .orderBy(asc(schema.invitation.expiresAt)),
  ]);
  const memberCount = new Map(members.map((r) => [r.id, r.n]));
  const projectCount = new Map(projects.map((r) => [r.id, r.n]));
  const owner = new Map(owners.map((r) => [r.workspaceId, r]));
  const pendingEmail = new Map(pending.map((r) => [r.workspaceId, r.email]));
  return workspaces.map((w) => {
    const o = owner.get(w.id);
    return {
      id: w.id,
      name: w.name,
      createdAt: w.createdAt.toISOString(),
      memberCount: memberCount.get(w.id) ?? 0,
      projectCount: projectCount.get(w.id) ?? 0,
      owner: o
        ? { userId: o.userId, name: o.name, email: o.email, disabled: o.disabledAt !== null }
        : null,
      pendingOwnerEmail: o ? null : (pendingEmail.get(w.id) ?? null),
    };
  });
}

/** Deux requêtes (comptes, puis appartenances), quel que soit le nombre de comptes. */
export async function listAdminUsers(db: Pick<Db, "select">, userId?: string) {
  const where = userId === undefined ? undefined : eq(schema.user.id, userId);
  const [users, memberships] = await Promise.all([
    db
      .select({
        id: schema.user.id,
        name: schema.user.name,
        email: schema.user.email,
        isSuperAdmin: schema.user.isSuperAdmin,
        disabledAt: schema.user.disabledAt,
        createdAt: schema.user.createdAt,
      })
      .from(schema.user)
      .where(where)
      .orderBy(asc(schema.user.email), asc(schema.user.id)),
    db
      .select({
        userId: schema.workspaceMember.userId,
        id: schema.workspace.id,
        name: schema.workspace.name,
        roleKey: schema.role.key,
        roleName: schema.role.name,
      })
      .from(schema.workspaceMember)
      .innerJoin(schema.workspace, eq(schema.workspace.id, schema.workspaceMember.workspaceId))
      .innerJoin(schema.role, eq(schema.role.id, schema.workspaceMember.roleId))
      .where(userId === undefined ? undefined : eq(schema.workspaceMember.userId, userId))
      .orderBy(asc(schema.workspace.name), asc(schema.workspace.id)),
  ]);
  const byUser = new Map<string, AdminUserDto["workspaces"]>();
  for (const { userId: uid, ...w } of memberships) {
    const list = byUser.get(uid);
    if (list) list.push(w);
    else byUser.set(uid, [w]);
  }
  return users.map(
    (u): AdminUserDto => ({
      id: u.id,
      name: u.name,
      email: u.email,
      isSuperAdmin: u.isSuperAdmin,
      disabled: u.disabledAt !== null,
      createdAt: u.createdAt.toISOString(),
      workspaces: byUser.get(u.id) ?? [],
    }),
  );
}

/**
 * Désactive / réactive un compte, nomme / retire un super-admin. Les lignes des super-admins et
 * de la cible sont verrouillées dans l'ordre des `id` (deux requêtes croisées ne s'interbloquent
 * pas), puis l'acteur est relu : un super-admin retiré ou désactivé entre-temps est refusé.
 * Comme l'acteur est actif et ne peut pas se retirer lui-même, il reste toujours un super-admin actif.
 */
export async function updateAdminUser(
  db: Db,
  actorId: string,
  targetId: string,
  patch: { disabled?: boolean; isSuperAdmin?: boolean },
): Promise<AdminUserDto> {
  await db.transaction(async (tx) => {
    const locked = await tx
      .select({
        id: schema.user.id,
        isSuperAdmin: schema.user.isSuperAdmin,
        disabledAt: schema.user.disabledAt,
      })
      .from(schema.user)
      .where(or(eq(schema.user.isSuperAdmin, true), eq(schema.user.id, targetId)))
      .orderBy(asc(schema.user.id))
      .for("update");
    // `for update` (et non `no key update`) : il bloque aussi l'insertion d'une session, voir `auth.ts`.
    const actor = locked.find((u) => u.id === actorId);
    if (!actor?.isSuperAdmin || actor.disabledAt) throw forbidden("Super-admin only");
    const target = locked.find((u) => u.id === targetId);
    if (!target) throw notFound("User not found");

    if (targetId === actorId) {
      if (patch.disabled === true) throw badRequest("You cannot disable your own account");
      if (patch.isSuperAdmin === false)
        throw badRequest("You cannot remove your own super-admin role");
    }
    const disabledAfter = patch.disabled ?? target.disabledAt !== null;
    if (patch.isSuperAdmin === true && !target.isSuperAdmin && disabledAfter) {
      throw conflict("A disabled account cannot become super-admin");
    }

    const set: Partial<typeof schema.user.$inferInsert> = {};
    if (patch.isSuperAdmin !== undefined) set.isSuperAdmin = patch.isSuperAdmin;
    if (patch.disabled === true && !target.disabledAt) set.disabledAt = new Date();
    if (patch.disabled === false) set.disabledAt = null;
    if (Object.keys(set).length > 0) {
      await tx.update(schema.user).set(set).where(eq(schema.user.id, targetId));
    }
    if (patch.disabled === true) {
      await tx.delete(schema.session).where(eq(schema.session.userId, targetId));
    }
  });
  const [dto] = await listAdminUsers(db, targetId);
  if (!dto) throw notFound("User not found");
  return dto;
}
