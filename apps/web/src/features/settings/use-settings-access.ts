import { useQuery } from "@tanstack/react-query";
import { capabilitiesQuery } from "../../api/queries/capabilities";
import { meQuery } from "../auth/me";
import { useCan } from "../permissions/use-can";

/** Which parts of the workspace settings the caller may use; all false until the rights are known. */
export function useSettingsAccess(workspaceId: string) {
  const can = useCan(workspaceId);
  const capabilities = useQuery(capabilitiesQuery(workspaceId));
  const me = useQuery(meQuery);
  const isOwner = capabilities.data?.roleKey === "owner";
  const general = can("workspace.update") || isOwner;
  const roles = can("role.manage");
  return {
    settled: workspaceId !== "" && !capabilities.isPending && !me.isPending,
    general,
    roles,
    /** Transfer and deletion belong to the owner, and to a super-admin who has the owner's rights. */
    owner: isOwner || me.data?.isSuperAdmin === true,
    any: general || roles,
  };
}
