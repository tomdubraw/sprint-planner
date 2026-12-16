import type { TFunction } from "i18next";

type Project = { id: string; name: string };

/** What the current user may manage: everything, or only what lies within its own projects. */
export type Scope = { limited: boolean };

/** A limited actor cannot manage an "all projects" target nor one holding projects it cannot see. */
export function canManageAccess(
  scope: Scope,
  target: { all: boolean; hasHiddenProjects: boolean },
): boolean {
  return !scope.limited || (!target.all && !target.hasHiddenProjects);
}

/** `projectIds` is null for "all projects". */
export function accessSummary(
  t: TFunction,
  projects: Project[],
  projectIds: string[] | null,
  hasHiddenProjects: boolean,
): string {
  if (projectIds === null) return t("members.accessAll");
  const names = projectIds
    .map((id) => projects.find((p) => p.id === id)?.name)
    .filter((name): name is string => name !== undefined)
    .join(", ");
  if (hasHiddenProjects) {
    return names === "" ? t("members.otherProjects") : t("members.withOtherProjects", { names });
  }
  return projectIds.length === 0 ? t("members.noAccess") : names;
}
