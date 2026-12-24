import { createId } from "@paralleldrive/cuid2";
import { type Db, schema } from "@sp/db";
import {
  can,
  covers,
  GRANTABLE,
  type Grants,
  type Permission,
  validateGrants,
} from "@sp/permissions";
import { and, eq, isNull, sql } from "drizzle-orm";
import { isUniqueViolation } from "../db-errors";
import { badRequest, conflict, forbidden, notFound } from "../errors";
import { assertCoversGrants, type Membership } from "../http/access";
import { findRole } from "../invitations/service";
import type { Tx } from "../tasks/done";
import { lockWorkspaceAs } from "../workspaces/lock";

export type RoleDto = {
  key: string;
  name: string;
  builtIn: boolean;
  grants: Record<string, "all" | "own">;
  memberCount: number;
  /** Expirées comprises : une invitation expirée peut être renvoyée. */
  pendingInvitationCount: number;
  canAssign: boolean;
  canEdit: boolean;
};

type RoleRow = typeof schema.role.$inferSelect;

const BUILT_IN_ORDER = ["owner", "admin", "editor", "reader"];
const NAME_COLLATOR = new Intl.Collator("fr", { sensitivity: "base" });
const LISTING_PERMISSIONS: Permission[] = ["role.manage", "member.invite", "member.update"];

const pendingInvitation = and(
  isNull(schema.invitation.acceptedAt),
  isNull(schema.invitation.revokedAt),
);

type Viewer = { membership: Membership; isSuperAdmin: boolean };

function canAssign(viewer: Viewer, role: RoleRow): boolean {
  return role.key !== "owner" && covers(viewer.membership.grants, role.grants as Grants);
}

function canEdit(viewer: Viewer, role: RoleRow): boolean {
  const m = viewer.membership;
  return (
    can(m.grants, "role.manage") &&
    m.projectAccess === "all" &&
    role.key !== "owner" &&
    (viewer.isSuperAdmin || role.key !== m.roleKey) &&
    covers(m.grants, role.grants as Grants)
  );
}

function toDto(
  viewer: Viewer,
  role: RoleRow,
  counts: { members: number; invitations: number },
): RoleDto {
  return {
    key: role.key,
    name: role.name,
    builtIn: role.builtIn,
    grants: role.grants,
    memberCount: counts.members,
    pendingInvitationCount: counts.invitations,
    canAssign: canAssign(viewer, role),
    canEdit: canEdit(viewer, role),
  };
}

async function countsFor(db: Pick<Db, "select">, roleId: string) {
  const [members] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(schema.workspaceMember)
    .where(eq(schema.workspaceMember.roleId, roleId));
  const [invitations] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(schema.invitation)
    .where(and(eq(schema.invitation.roleId, roleId), pendingInvitation));
  return { members: members?.n ?? 0, invitations: invitations?.n ?? 0 };
}

/** Rôles de l'espace : intégrés d'abord, puis personnalisés par nom, avec ce que l'appelant peut en faire. */
export async function listRoles(db: Db, membership: Membership, isSuperAdmin: boolean) {
  if (!LISTING_PERMISSIONS.some((p) => can(membership.grants, p))) {
    throw forbidden("Missing permission");
  }
  const { workspaceId } = membership;
  const roles = await db.select().from(schema.role).where(eq(schema.role.workspaceId, workspaceId));
  const memberRows = await db
    .select({ roleId: schema.workspaceMember.roleId, n: sql<number>`count(*)::int` })
    .from(schema.workspaceMember)
    .where(eq(schema.workspaceMember.workspaceId, workspaceId))
    .groupBy(schema.workspaceMember.roleId);
  const invitationRows = await db
    .select({ roleId: schema.invitation.roleId, n: sql<number>`count(*)::int` })
    .from(schema.invitation)
    .where(and(eq(schema.invitation.workspaceId, workspaceId), pendingInvitation))
    .groupBy(schema.invitation.roleId);
  const members = new Map(memberRows.map((r) => [r.roleId, r.n]));
  const invitations = new Map(invitationRows.map((r) => [r.roleId, r.n]));

  const rank = (r: RoleRow) => (r.builtIn ? BUILT_IN_ORDER.indexOf(r.key) : BUILT_IN_ORDER.length);
  const viewer = { membership, isSuperAdmin };
  return roles
    .sort(
      (a, b) =>
        rank(a) - rank(b) || NAME_COLLATOR.compare(a.name, b.name) || a.key.localeCompare(b.key),
    )
    .map((r) =>
      toDto(viewer, r, {
        members: members.get(r.id) ?? 0,
        invitations: invitations.get(r.id) ?? 0,
      }),
    );
}

/** Un rôle s'applique à l'espace entier : seul un acteur qui voit tous les projets en écrit. */
function assertCanWriteRoles(actor: Membership) {
  if (actor.projectAccess !== "all") {
    throw forbidden("Missing permission");
  }
}

async function isSuperAdminAccount(tx: Tx, userId: string): Promise<boolean> {
  const [account] = await tx
    .select({ isSuperAdmin: schema.user.isSuperAdmin })
    .from(schema.user)
    .where(eq(schema.user.id, userId));
  return account?.isSuperAdmin === true;
}

/** On ne modifie ni ne supprime le rôle qu'on porte, sauf un super-admin. */
function assertNotOwnRole(actor: Membership, isSuperAdmin: boolean, role: RoleRow) {
  if (!isSuperAdmin && role.key === actor.roleKey) {
    throw badRequest("You cannot modify the role you carry");
  }
}

/** Droits d'un rôle à enregistrer : le catalogue accordable, `own` là où la portée existe. */
function parseGrants(input: Record<string, string>): Grants {
  let grants: Grants;
  try {
    grants = validateGrants(input);
  } catch (err) {
    throw badRequest((err as Error).message);
  }
  for (const key of Object.keys(grants)) {
    if (!GRANTABLE.includes(key as Permission))
      throw badRequest(`Permission ${key} cannot be granted`);
  }
  return grants;
}

export async function createRole(
  db: Db,
  actorId: string,
  workspaceId: string,
  input: { name: string; grants: Record<string, string> },
): Promise<RoleDto> {
  const name = input.name.trim();
  try {
    return await db.transaction(async (tx) => {
      const actor = await lockWorkspaceAs(tx, actorId, workspaceId, "role.manage");
      assertCanWriteRoles(actor);
      const grants = parseGrants(input.grants);
      assertCoversGrants(actor, grants);
      const [role] = await tx
        .insert(schema.role)
        .values({ id: createId(), workspaceId, key: createId(), name, grants, builtIn: false })
        .returning();
      if (!role) throw new Error("Role insert returned no row");
      const viewer = { membership: actor, isSuperAdmin: await isSuperAdminAccount(tx, actorId) };
      return toDto(viewer, role, { members: 0, invitations: 0 });
    });
  } catch (err) {
    // Noms uniques sans égard à la casse, rôles intégrés compris : index sur `lower(name)`.
    if (isUniqueViolation(err)) throw conflict("Role name already used");
    throw err;
  }
}

export async function updateRole(
  db: Db,
  actorId: string,
  workspaceId: string,
  roleKey: string,
  patch: { name?: string; grants?: Record<string, string> },
): Promise<RoleDto> {
  try {
    return await db.transaction(async (tx) => {
      const actor = await lockWorkspaceAs(tx, actorId, workspaceId, "role.manage");
      const role = await findRole(tx, workspaceId, roleKey);
      if (!role) throw notFound("Role not found");
      assertCanWriteRoles(actor);
      const isSuperAdmin = await isSuperAdminAccount(tx, actorId);

      const name = patch.name?.trim();
      if (role.key === "owner") throw badRequest("The owner role cannot be modified");
      if (role.builtIn && name !== undefined && name !== role.name) {
        throw badRequest("A built-in role cannot be renamed");
      }
      assertNotOwnRole(actor, isSuperAdmin, role);
      const grants = patch.grants ? parseGrants(patch.grants) : undefined;

      assertCoversGrants(actor, role.grants);
      if (grants) assertCoversGrants(actor, grants);

      const [updated] = await tx
        .update(schema.role)
        .set({ ...(name !== undefined ? { name } : {}), ...(grants ? { grants } : {}) })
        .where(eq(schema.role.id, role.id))
        .returning();
      if (!updated) throw new Error("Role update returned no row");
      return toDto({ membership: actor, isSuperAdmin }, updated, await countsFor(tx, role.id));
    });
  } catch (err) {
    if (isUniqueViolation(err)) throw conflict("Role name already used");
    throw err;
  }
}

/**
 * Supprime un rôle personnalisé. Membres et invitations en attente (expirées comprises) passent
 * au rôle de remplacement, requis s'il y en a. Les invitations acceptées ou annulées le suivent,
 * ou passent à Lecteur : elles référencent leur rôle en base mais n'accordent plus rien.
 */
export async function deleteRole(
  db: Db,
  actorId: string,
  workspaceId: string,
  roleKey: string,
  replacementKey?: string,
) {
  await db.transaction(async (tx) => {
    const actor = await lockWorkspaceAs(tx, actorId, workspaceId, "role.manage");
    const role = await findRole(tx, workspaceId, roleKey);
    if (!role) throw notFound("Role not found");
    assertCanWriteRoles(actor);
    const isSuperAdmin = await isSuperAdminAccount(tx, actorId);

    if (role.builtIn) throw badRequest("A built-in role cannot be deleted");
    assertNotOwnRole(actor, isSuperAdmin, role);
    let replacement: RoleRow | undefined;
    if (replacementKey !== undefined) {
      if (replacementKey === "owner") throw badRequest("The owner role cannot be a replacement");
      if (replacementKey === roleKey) throw badRequest("A role cannot replace itself");
      replacement = await findRole(tx, workspaceId, replacementKey);
      if (!replacement) throw badRequest("Unknown role");
    }

    assertCoversGrants(actor, role.grants);
    if (replacement) assertCoversGrants(actor, replacement.grants);

    const counts = await countsFor(tx, role.id);
    if (!replacement && (counts.members > 0 || counts.invitations > 0)) {
      throw conflict("Role is in use: choose a replacement role");
    }

    const target = replacement ?? (await findRole(tx, workspaceId, "reader"));
    if (!target) throw new Error("Built-in roles missing");
    await tx
      .update(schema.workspaceMember)
      .set({ roleId: target.id })
      .where(eq(schema.workspaceMember.roleId, role.id));
    await tx
      .update(schema.invitation)
      .set({ roleId: target.id })
      .where(eq(schema.invitation.roleId, role.id));
    await tx.delete(schema.role).where(eq(schema.role.id, role.id));
  });
}
