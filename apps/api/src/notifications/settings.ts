import { type Db, schema } from "@sp/db";
import { asc, eq } from "drizzle-orm";
import { badRequest } from "../errors";

const { notificationSettings, workspace, workspaceMember } = schema;

export type SettingsDto = {
  email: boolean;
  types: Record<schema.NotificationType, boolean>;
  workspaces: { id: string; name: string; enabled: boolean }[];
};

/** Espaces dont `userId` est réellement membre : un super-admin extérieur n'y est jamais notifié. */
const memberWorkspaces = (db: Db, userId: string) =>
  db
    .select({ id: workspace.id, name: workspace.name })
    .from(workspaceMember)
    .innerJoin(workspace, eq(workspace.id, workspaceMember.workspaceId))
    .where(eq(workspaceMember.userId, userId))
    .orderBy(asc(workspace.name), asc(workspace.id));

/** Préférences d'e-mail de `userId`. Seul ce qui est coupé est enregistré : le reste est actif. */
export async function getSettings(db: Db, userId: string): Promise<SettingsDto> {
  const [row] = await db
    .select({
      email: notificationSettings.email,
      mutedTypes: notificationSettings.mutedTypes,
      mutedWorkspaces: notificationSettings.mutedWorkspaces,
    })
    .from(notificationSettings)
    .where(eq(notificationSettings.userId, userId));
  const workspaces = await memberWorkspaces(db, userId);
  return {
    email: row?.email ?? true,
    types: Object.fromEntries(
      schema.NOTIFICATION_TYPES.map((type) => [type, !row?.mutedTypes.includes(type)]),
    ) as SettingsDto["types"],
    workspaces: workspaces.map((w) => ({ ...w, enabled: !row?.mutedWorkspaces.includes(w.id) })),
  };
}

/** Remplace les préférences ; l'état des envois, sur la même ligne, n'est pas touché. */
export async function saveSettings(
  db: Db,
  userId: string,
  input: { email: boolean; mutedTypes: schema.NotificationType[]; mutedWorkspaces: string[] },
): Promise<SettingsDto> {
  const mine = (await memberWorkspaces(db, userId)).map((w) => w.id);
  if (input.mutedWorkspaces.some((id) => !mine.includes(id))) throw badRequest("Unknown workspace");
  const values = {
    email: input.email,
    mutedTypes: schema.NOTIFICATION_TYPES.filter((type) => input.mutedTypes.includes(type)),
    mutedWorkspaces: [...new Set(input.mutedWorkspaces)],
  };
  await db
    .insert(notificationSettings)
    .values({ userId, ...values })
    .onConflictDoUpdate({ target: notificationSettings.userId, set: values });
  return getSettings(db, userId);
}
