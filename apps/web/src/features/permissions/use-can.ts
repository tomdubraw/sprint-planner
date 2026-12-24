import { can, type Grants, type Permission } from "@sp/permissions";
import { useQuery } from "@tanstack/react-query";
import { capabilitiesQuery } from "../../api/queries/capabilities";
import { meQuery } from "../auth/me";

/** True once the grants have settled (loaded or failed); false while loading or with no workspace yet. */
export function useCapabilitiesSettled(workspaceId: string): boolean {
  const capabilities = useQuery(capabilitiesQuery(workspaceId));
  return workspaceId !== "" && !capabilities.isPending;
}

/** Returns a checker; everything is denied until grants and the current user are loaded. */
export function useCan(workspaceId: string) {
  const capabilities = useQuery(capabilitiesQuery(workspaceId));
  const me = useQuery(meQuery);
  const grants = capabilities.data?.grants ?? {};
  const actorId = me.data?.id;
  return (permission: Permission, target?: { authorId: string }): boolean =>
    can(grants, permission, target && actorId ? { actorId, authorId: target.authorId } : undefined);
}

/** The caller's grants in this workspace; empty until loaded. */
export function useGrants(workspaceId: string): Grants {
  const capabilities = useQuery(capabilitiesQuery(workspaceId));
  return (capabilities.data?.grants ?? {}) as Grants;
}
