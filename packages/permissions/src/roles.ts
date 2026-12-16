import { type Grants, PERMISSIONS, type Permission } from "./catalog";

export type BuiltInRole = { name: string; grants: Grants; editable: boolean };

function allExcept(excluded: readonly Permission[]): Grants {
  const grants: Grants = {};
  for (const p of PERMISSIONS) if (!excluded.includes(p)) grants[p] = "all";
  return grants;
}

const editorGrants: Grants = {};
for (const p of PERMISSIONS) {
  if (p.startsWith("sprint.") || p.startsWith("task.") || p.startsWith("label.")) {
    editorGrants[p] = "all";
  }
}
editorGrants["comment.create"] = "all";
editorGrants["comment.update"] = "own";
editorGrants["comment.delete"] = "own";

export const BUILT_IN_ROLES: Record<"owner" | "admin" | "editor" | "reader", BuiltInRole> = {
  owner: { name: "Propriétaire", grants: allExcept([]), editable: false },
  admin: { name: "Administrateur", grants: allExcept(["workspace.delete"]), editable: true },
  editor: { name: "Éditeur", grants: editorGrants, editable: true },
  reader: { name: "Lecteur", grants: {}, editable: true },
};
