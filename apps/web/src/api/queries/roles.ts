import { type QueryClient, queryOptions } from "@tanstack/react-query";
import { ApiError, api } from "../client";
import type { paths } from "../schema";
import { capabilitiesQuery } from "./capabilities";
import { invitationsQuery, membersQuery } from "./members";

export type Role =
  paths["/api/workspaces/{workspaceId}/roles"]["get"]["responses"]["200"]["content"]["application/json"][number];

/** 400/403/404: what the screen holds (a role, a member) no longer matches the server. */
export const isStaleDataError = (error: unknown) =>
  error instanceof ApiError && [400, 403, 404].includes(error.status);

export const rolesQuery = (workspaceId: string) =>
  queryOptions({
    queryKey: ["workspaces", workspaceId, "roles"],
    queryFn: async () => {
      const { data, response } = await api.GET("/api/workspaces/{workspaceId}/roles", {
        params: { path: { workspaceId } },
      });
      if (!data) throw new ApiError(response.status);
      return data;
    },
  });

/**
 * A role was created, changed or deleted: the role list, the member and invitation lists (they name
 * their role), the caller's own rights and the workspace list (it names the caller's role) follow.
 */
export function refreshRoleViews(client: QueryClient, workspaceId: string) {
  return Promise.all([
    client.invalidateQueries({ queryKey: rolesQuery(workspaceId).queryKey }),
    client.invalidateQueries({ queryKey: membersQuery(workspaceId).queryKey }),
    client.invalidateQueries({ queryKey: invitationsQuery(workspaceId).queryKey }),
    client.invalidateQueries({ queryKey: capabilitiesQuery(workspaceId).queryKey }),
    client.invalidateQueries({ queryKey: ["workspaces"], exact: true }),
  ]);
}
