import { createId } from "@paralleldrive/cuid2";
import { type Db, schema } from "@sp/db";
import { BUILT_IN_ROLES } from "@sp/permissions";
import { and, eq, inArray, isNull, notInArray } from "drizzle-orm";
import { recordActivity } from "../activity/service";
import type { AppDeps } from "../app";
import { badRequest, forbidden, notFound } from "../errors";
import {
  assertCoversGrants,
  assertTargetWithinActorScope,
  assertWithinActorScope,
  canSeeProject,
  coversGrants,
  type Membership,
  type ProjectAccess,
} from "../http/access";
import { createInvitation, findRole } from "../invitations/service";
import type { Tx } from "../tasks/done";
import { lockProjects } from "../tasks/locks";
import { lockWorkspaceAs } from "./lock";

type Deps = Pick<AppDeps, "db" | "config" | "mailer">;

export async function createWorkspace(
  deps: Deps,
  input: { name: string; ownerEmail: string; createdBy: string },
): Promise<{ id: string }> {
  const { db } = deps;
  const ownerEmail = input.ownerEmail.toLowerCase();
  const id = createId();
  const [owner] = await db
    .select({ id: schema.user.id, disabledAt: schema.user.disabledAt })
    .from(schema.user)
    .where(eq(schema.user.email, ownerEmail));
  if (owner?.disabledAt) throw badRequest("The owner account is disabled");

  await db.transaction(async (tx) => {
    await tx.insert(schema.workspace).values({ id, name: input.name });
    const roles = Object.entries(BUILT_IN_ROLES).map(([key, r]) => ({
      id: createId(),
      workspaceId: id,
      key,
      name: r.name,
      grants: r.grants,
      builtIn: true,
    }));
    await tx.insert(schema.role).values(roles);
    const ownerRole = roles.find((r) => r.key === "owner");
    if (owner && ownerRole) {
      await tx.insert(schema.workspaceMember).values({
        id: createId(),
        workspaceId: id,
        userId: owner.id,
        roleId: ownerRole.id,
        projectAccess: "all",
      });
    }
  });

  if (!owner) {
    await createInvitation(deps, {
      workspaceId: id,
      email: ownerEmail,
      roleKey: "owner",
      projectIds: null,
      invitedBy: input.createdBy,
      allowOwner: true,
    });
  }
  return { id };
}

export async function listWorkspaces(db: Db, userId: string, isSuperAdmin: boolean) {
  if (isSuperAdmin) {
    const rows = await db
      .select({
        id: schema.workspace.id,
        name: schema.workspace.name,
        roleKey: schema.role.key,
        roleName: schema.role.name,
      })
      .from(schema.workspace)
      .leftJoin(
        schema.workspaceMember,
        and(
          eq(schema.workspaceMember.workspaceId, schema.workspace.id),
          eq(schema.workspaceMember.userId, userId),
        ),
      )
      .leftJoin(schema.role, eq(schema.role.id, schema.workspaceMember.roleId))
      .orderBy(schema.workspace.name);
    return rows.map((r) => ({
      ...r,
      roleKey: r.roleKey ?? "owner",
      roleName: r.roleName ?? BUILT_IN_ROLES.owner.name,
    }));
  }
  return db
    .select({
      id: schema.workspace.id,
      name: schema.workspace.name,
      roleKey: schema.role.key,
      roleName: schema.role.name,
    })
    .from(schema.workspaceMember)
    .innerJoin(schema.workspace, eq(schema.workspace.id, schema.workspaceMember.workspaceId))
    .innerJoin(schema.role, eq(schema.role.id, schema.workspaceMember.roleId))
    .where(eq(schema.workspaceMember.userId, userId))
    .orderBy(schema.workspace.name);
}

/** Membres de l'espace ; un appelant limité ne voit que les projets de son périmètre. */
export async function listMembers(db: Db, viewer: Membership, withEmail: boolean) {
  const { workspaceId } = viewer;
  const rows = await db
    .select({
      memberId: schema.workspaceMember.id,
      userId: schema.user.id,
      name: schema.user.name,
      image: schema.user.image,
      email: schema.user.email,
      disabledAt: schema.user.disabledAt,
      roleKey: schema.role.key,
      roleName: schema.role.name,
      roleGrants: schema.role.grants,
      projectAccess: schema.workspaceMember.projectAccess,
    })
    .from(schema.workspaceMember)
    .innerJoin(schema.user, eq(schema.user.id, schema.workspaceMember.userId))
    .innerJoin(schema.role, eq(schema.role.id, schema.workspaceMember.roleId))
    .where(eq(schema.workspaceMember.workspaceId, workspaceId))
    .orderBy(schema.user.name);
  const links = await db
    .select({
      memberId: schema.workspaceMemberProject.memberId,
      projectId: schema.workspaceMemberProject.projectId,
    })
    .from(schema.workspaceMemberProject)
    .innerJoin(
      schema.workspaceMember,
      eq(schema.workspaceMember.id, schema.workspaceMemberProject.memberId),
    )
    .where(eq(schema.workspaceMember.workspaceId, workspaceId));
  return rows.map(({ memberId, email, projectAccess, disabledAt, roleGrants, ...m }) => {
    const own = links.filter((l) => l.memberId === memberId).map((l) => l.projectId);
    const visible = own.filter((id) => canSeeProject(viewer, id));
    return {
      ...m,
      disabled: disabledAt !== null,
      roleCovered: coversGrants(viewer, roleGrants),
      projectAccess: projectAccess === "all" ? ("all" as const) : { projectIds: visible },
      hasHiddenProjects: projectAccess !== "all" && visible.length < own.length,
      ...(withEmail ? { email } : {}),
    };
  });
}

export async function renameWorkspace(db: Db, workspaceId: string, name: string) {
  await db.update(schema.workspace).set({ name }).where(eq(schema.workspace.id, workspaceId));
  return { id: workspaceId, name };
}

export async function deleteWorkspace(db: Db, workspaceId: string) {
  await db.delete(schema.workspace).where(eq(schema.workspace.id, workspaceId));
}

async function loadMember(db: Pick<Db, "select">, workspaceId: string, userId: string) {
  const [m] = await db
    .select({
      id: schema.workspaceMember.id,
      userId: schema.workspaceMember.userId,
      roleKey: schema.role.key,
      roleGrants: schema.role.grants,
      projectAccess: schema.workspaceMember.projectAccess,
    })
    .from(schema.workspaceMember)
    .innerJoin(schema.role, eq(schema.role.id, schema.workspaceMember.roleId))
    .where(
      and(
        eq(schema.workspaceMember.workspaceId, workspaceId),
        eq(schema.workspaceMember.userId, userId),
      ),
    );
  if (!m) throw notFound("Member not found");
  return m;
}

async function unassignTasks(
  tx: Tx,
  actorId: string,
  workspaceId: string,
  userId: string,
  keepProjectIds?: string[],
) {
  const projects = tx
    .select({ id: schema.project.id })
    .from(schema.project)
    .where(
      keepProjectIds?.length
        ? and(
            eq(schema.project.workspaceId, workspaceId),
            notInArray(schema.project.id, keepProjectIds),
          )
        : eq(schema.project.workspaceId, workspaceId),
    );
  const assigned = and(
    eq(schema.task.assigneeId, userId),
    inArray(schema.task.projectId, projects),
  );
  // Projets d'abord, comme les écrivains du plan. Le verrou d'espace empêche une nouvelle assignation.
  // Les projets gardés aussi : l'appelant y rattache ensuite le membre, ce qui les verrouille.
  const locked = await tx
    .selectDistinct({ id: schema.task.projectId })
    .from(schema.task)
    .where(assigned);
  await lockProjects(tx, [...locked.map((p) => p.id), ...(keepProjectIds ?? [])]);
  const unassigned = await tx
    .update(schema.task)
    .set({ assigneeId: null })
    .where(assigned)
    .returning({ id: schema.task.id });
  await recordActivity(
    tx,
    unassigned.map((t) => ({
      taskId: t.id,
      actorId,
      type: "field_changed" as const,
      data: { field: "assignee", from: userId, to: null },
    })),
  );
}

/** 403 si l'acteur est limité et que le membre a accès à un projet hors de son périmètre. */
async function assertMemberWithinActorScope(
  tx: Tx,
  actor: Membership,
  target: { id: string; projectAccess: string },
) {
  if (actor.projectAccess === "all") return;
  const links =
    target.projectAccess === "all"
      ? null
      : await tx
          .select({ projectId: schema.workspaceMemberProject.projectId })
          .from(schema.workspaceMemberProject)
          .where(eq(schema.workspaceMemberProject.memberId, target.id));
  assertTargetWithinActorScope(actor, links ? links.map((l) => l.projectId) : null);
}

export async function removeMember(db: Db, actorId: string, workspaceId: string, userId: string) {
  await db.transaction(async (tx) => {
    const actor = await lockWorkspaceAs(tx, actorId, workspaceId, "member.remove");
    const target = await loadMember(tx, workspaceId, userId);
    if (target.roleKey === "owner") throw badRequest("The owner cannot be removed");
    assertCoversGrants(actor, target.roleGrants);
    await assertMemberWithinActorScope(tx, actor, target);
    await unassignTasks(tx, actor.userId, workspaceId, userId);
    await tx.delete(schema.workspaceMember).where(eq(schema.workspaceMember.id, target.id));
  });
}

/** Propriétaire ou super-admin, relu sous le verrou : le propriétaire peut avoir changé entre-temps. */
export async function transferOwnership(
  db: Db,
  actorId: string,
  workspaceId: string,
  newOwnerUserId: string,
) {
  await db.transaction(async (tx) => {
    const actor = await lockWorkspaceAs(tx, actorId, workspaceId);
    const [account] = await tx
      .select({ isSuperAdmin: schema.user.isSuperAdmin })
      .from(schema.user)
      .where(eq(schema.user.id, actorId));
    if (actor.roleKey !== "owner" && !account?.isSuperAdmin) throw forbidden("Owner only");

    const target = await loadMember(tx, workspaceId, newOwnerUserId);
    if (target.roleKey === "owner") throw badRequest("Target is already the owner");
    const [targetAccount] = await tx
      .select({ disabledAt: schema.user.disabledAt })
      .from(schema.user)
      .where(eq(schema.user.id, newOwnerUserId));
    if (targetAccount?.disabledAt) throw badRequest("The account is disabled");
    const ownerRole = await findRole(tx, workspaceId, "owner");
    const adminRole = await findRole(tx, workspaceId, "admin");
    if (!ownerRole || !adminRole) throw new Error("Built-in roles missing");

    // Un seul propriétaire : une invitation « owner » en attente ne doit plus pouvoir aboutir.
    await tx
      .update(schema.invitation)
      .set({ revokedAt: new Date() })
      .where(
        and(
          eq(schema.invitation.workspaceId, workspaceId),
          eq(schema.invitation.roleId, ownerRole.id),
          isNull(schema.invitation.acceptedAt),
          isNull(schema.invitation.revokedAt),
        ),
      );
    await tx
      .update(schema.workspaceMember)
      .set({ roleId: adminRole.id })
      .where(
        and(
          eq(schema.workspaceMember.workspaceId, workspaceId),
          eq(schema.workspaceMember.roleId, ownerRole.id),
        ),
      );
    const promoted = await tx
      .update(schema.workspaceMember)
      .set({ roleId: ownerRole.id, projectAccess: "all" })
      .where(eq(schema.workspaceMember.id, target.id))
      .returning({ id: schema.workspaceMember.id });
    if (promoted.length !== 1) throw notFound("Member not found");
    await tx
      .delete(schema.workspaceMemberProject)
      .where(eq(schema.workspaceMemberProject.memberId, target.id));
  });
}

export async function updateMember(
  db: Db,
  actorId: string,
  workspaceId: string,
  userId: string,
  patch: { roleKey?: string; projectAccess?: ProjectAccess },
) {
  if (userId === actorId) throw badRequest("You cannot modify your own membership");
  await db.transaction(async (tx) => {
    const actor = await lockWorkspaceAs(tx, actorId, workspaceId, "member.update");
    const target = await loadMember(tx, workspaceId, userId);
    if (target.roleKey === "owner") throw badRequest("The owner's membership cannot be modified");
    if (patch.roleKey === "owner") throw badRequest("The owner role is assigned by transfer only");

    const role = patch.roleKey ? await findRole(tx, workspaceId, patch.roleKey) : undefined;
    if (patch.roleKey && !role) throw badRequest("Unknown role");
    assertCoversGrants(actor, target.roleGrants);
    if (role) {
      assertCoversGrants(actor, role.grants);
      // Un rôle vaut sur tous les projets du membre, y compris ceux que l'acteur ne voit pas.
      await assertMemberWithinActorScope(tx, actor, target);
    }

    let projectIds: string[] | undefined;
    if (patch.projectAccess) {
      // Réduire un accès « tous » retirerait des projets que l'acteur ne voit pas.
      if (actor.projectAccess !== "all" && target.projectAccess === "all") {
        throw forbidden("Missing permission");
      }
      assertWithinActorScope(
        actor,
        patch.projectAccess === "all" ? null : patch.projectAccess.projectIds,
      );
    }
    if (patch.projectAccess && patch.projectAccess !== "all") {
      projectIds = [...new Set(patch.projectAccess.projectIds)];
      if (projectIds.length > 0) {
        const found = await tx
          .select({ id: schema.project.id })
          .from(schema.project)
          .where(
            and(
              eq(schema.project.workspaceId, workspaceId),
              inArray(schema.project.id, projectIds),
            ),
          );
        if (found.length !== projectIds.length) throw badRequest("Unknown project");
      }
      if (actor.projectAccess !== "all") {
        // Les projets de la cible que l'acteur ne voit pas ne lui appartiennent pas : on les conserve.
        const current = await tx
          .select({ projectId: schema.workspaceMemberProject.projectId })
          .from(schema.workspaceMemberProject)
          .where(eq(schema.workspaceMemberProject.memberId, target.id));
        projectIds = [
          ...new Set([
            ...projectIds,
            ...current.map((l) => l.projectId).filter((id) => !canSeeProject(actor, id)),
          ]),
        ];
      }
    }

    if (role) {
      await tx
        .update(schema.workspaceMember)
        .set({ roleId: role.id })
        .where(eq(schema.workspaceMember.id, target.id));
    }
    if (patch.projectAccess) {
      await tx
        .update(schema.workspaceMember)
        .set({ projectAccess: projectIds ? "selected" : "all" })
        .where(eq(schema.workspaceMember.id, target.id));
      // Verrouille les projets avant de toucher aux liens, comme la suppression d'un projet.
      if (projectIds) await unassignTasks(tx, actor.userId, workspaceId, userId, projectIds);
      await tx
        .delete(schema.workspaceMemberProject)
        .where(eq(schema.workspaceMemberProject.memberId, target.id));
      // Relus sous leur verrou : un projet supprimé depuis n'a plus de lien à recevoir.
      const projects = projectIds?.length
        ? await tx
            .select({ id: schema.project.id })
            .from(schema.project)
            .where(inArray(schema.project.id, projectIds))
        : [];
      if (projects.length > 0) {
        await tx
          .insert(schema.workspaceMemberProject)
          .values(projects.map((p) => ({ memberId: target.id, projectId: p.id })));
      }
    }
  });
}
