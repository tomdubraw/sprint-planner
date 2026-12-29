import { schema } from "@sp/db";
import { and, asc, eq, inArray, isNull, ne, or, sql } from "drizzle-orm";
import { memberProjects } from "../http/access";
import type { Tx } from "../tasks/done";

const { notification, project, user, workspaceMember } = schema;

/** Verrou consultatif des insertions de notifications ; ce numéro n'est employé nulle part ailleurs. */
const INSERT_LOCK = 7_301;

export type NotificationEvent = { actorId: string; projectId: string } & (
  | { type: "assigned"; taskId: string }
  | { type: "commented"; taskId: string; commentId: string }
  | { type: "status_changed"; taskId: string; data: { from: string; to: string } }
  | { type: "sprint_started" | "sprint_closed"; sprintId: string }
);

/**
 * Parmi `candidates`, ceux à notifier : ni l'acteur, ni un compte désactivé, ni quelqu'un sans accès
 * réel au projet. À appeler après les verrous d'espace, de projet et de tâche, et avant la première
 * écriture : une clé étrangère verrouille aussi la personne citée, or `updateAdminUser` tient ces
 * lignes dans l'ordre des ids. L'acteur est donc verrouillé avec les candidats, dans ce même ordre.
 */
export async function lockRecipients(
  tx: Tx,
  input: { actorId: string; projectId: string; candidates: string[] | "members" },
): Promise<string[]> {
  const { actorId, projectId, candidates } = input;
  const ids =
    candidates === "members"
      ? tx
          .select({ id: workspaceMember.userId })
          .from(workspaceMember)
          .innerJoin(project, eq(project.workspaceId, workspaceMember.workspaceId))
          .where(eq(project.id, projectId))
      : candidates;
  const locked = await tx
    .select({ id: user.id })
    .from(user)
    .where(or(eq(user.id, actorId), inArray(user.id, ids)))
    .orderBy(asc(user.id))
    .for("key share");
  // Relu sous le verrou : une désactivation attendue juste avant est vue ici.
  const recipients = await tx
    .select({ id: user.id })
    .from(user)
    .innerJoin(project, eq(project.id, projectId))
    .where(
      and(
        inArray(
          user.id,
          locked.map((u) => u.id),
        ),
        ne(user.id, actorId),
        isNull(user.disabledAt),
        memberProjects(user.id),
      ),
    );
  return recipients.map((r) => r.id);
}

/**
 * Notifie `recipients` (voir `lockRecipients`). Dernière écriture de sa transaction : le verrou, tenu
 * jusqu'à la validation, fait paraître les ids dans l'ordre. Sans lui, un id plus petit validé après
 * la lecture de la liste serait marqué lu sans avoir été affiché.
 */
export async function notify(tx: Tx, event: NotificationEvent, recipients: string[]) {
  if (recipients.length === 0) return;
  await tx.execute(sql`select pg_advisory_xact_lock(${INSERT_LOCK})`);
  await tx.insert(notification).values(recipients.map((userId) => ({ ...event, userId })));
}
