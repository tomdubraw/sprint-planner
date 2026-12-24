import { type Grants, PERMISSIONS, type Permission } from "./catalog";

/** Droits qu'un rôle peut porter : tout le catalogue sauf `workspace.delete`. */
export const GRANTABLE: readonly Permission[] = PERMISSIONS.filter((p) => p !== "workspace.delete");

/**
 * `actor` détient chaque droit de `target`, avec une portée au moins aussi large
 * (`all` couvre `own`, `own` ne couvre pas `all`). Un ensemble vide est couvert par tous.
 */
export function covers(actor: Grants, target: Grants): boolean {
  for (const permission of PERMISSIONS) {
    const wanted = target[permission];
    if (wanted === undefined) continue;
    const held = actor[permission];
    if (held === undefined) return false;
    if (wanted === "all" && held !== "all") return false;
  }
  return true;
}
