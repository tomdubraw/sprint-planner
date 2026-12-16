export const PERMISSIONS = [
  "workspace.update",
  "workspace.delete",
  "member.invite",
  "member.update",
  "member.remove",
  "role.manage",
  "project.create",
  "project.update",
  "project.delete",
  "sprint.manage",
  "sprint.start",
  "sprint.close",
  "sprint.delete",
  "task.create_backlog",
  "task.create_sprint",
  "task.update",
  "task.move",
  "task.assign",
  "task.delete",
  "comment.create",
  "comment.update",
  "comment.delete",
  "label.create",
  "label.update",
  "label.delete",
] as const;

export type Permission = (typeof PERMISSIONS)[number];

export const SCOPABLE: ReadonlySet<Permission> = new Set<Permission>([
  "task.update",
  "task.move",
  "task.delete",
  "comment.update",
  "comment.delete",
]);

export type Scope = "all" | "own";
export type Grants = Partial<Record<Permission, Scope>>;

export function validateGrants(g: unknown): Grants {
  if (typeof g !== "object" || g === null || Array.isArray(g)) {
    throw new Error("Grants must be an object");
  }
  const known: ReadonlySet<string> = new Set(PERMISSIONS);
  for (const [key, scope] of Object.entries(g)) {
    if (!known.has(key)) throw new Error(`Unknown permission: ${key}`);
    if (scope !== "all" && scope !== "own") {
      throw new Error(`Invalid scope for permission ${key}`);
    }
    if (scope === "own" && !SCOPABLE.has(key as Permission)) {
      throw new Error(`Permission ${key} cannot be scoped to "own"`);
    }
  }
  return g as Grants;
}
