import type { Grants, Permission } from "./catalog";

export function can(
  grants: Grants,
  permission: Permission,
  target?: { actorId: string; authorId: string },
): boolean {
  const scope = grants[permission];
  if (scope === "all") return true;
  if (scope === "own") return target !== undefined && target.actorId === target.authorId;
  return false;
}
