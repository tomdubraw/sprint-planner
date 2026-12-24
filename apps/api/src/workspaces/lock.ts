import { schema } from "@sp/db";
import { can, type Permission } from "@sp/permissions";
import { eq } from "drizzle-orm";
import { forbidden, notFound } from "../errors";
import { loadMembership, type Membership } from "../http/access";
import type { Tx } from "../tasks/done";

/**
 * Verrou d'espace : sérialise les décisions qui dépendent des rôles et de l'appartenance.
 * `for no key update` ne gêne pas les insertions qui référencent l'espace.
 * Faux si l'espace n'existe plus.
 */
export async function lockWorkspace(tx: Tx, workspaceId: string): Promise<boolean> {
  const rows = await tx
    .select({ id: schema.workspace.id })
    .from(schema.workspace)
    .where(eq(schema.workspace.id, workspaceId))
    .for("no key update");
  return rows.length > 0;
}

/**
 * Prend le verrou d'espace, puis relit l'appartenance de l'acteur : 404 s'il n'est plus membre,
 * 403 s'il n'a plus `permission`. Toute lecture de décision doit suivre cet appel.
 */
export async function lockWorkspaceAs(
  tx: Tx,
  actorId: string,
  workspaceId: string,
  permission?: Permission,
): Promise<Membership> {
  if (!(await lockWorkspace(tx, workspaceId))) throw notFound("Workspace not found");
  const membership = await loadMembership(tx, actorId, workspaceId);
  if (!membership) throw notFound("Workspace not found");
  if (permission && !can(membership.grants, permission)) throw forbidden("Missing permission");
  return membership;
}
