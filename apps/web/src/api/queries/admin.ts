import type { QueryClient } from "@tanstack/react-query";
import { queryOptions } from "@tanstack/react-query";
import { ApiError, api } from "../client";
import type { paths } from "../schema";

export type AdminUser =
  paths["/api/admin/users"]["get"]["responses"]["200"]["content"]["application/json"][number];

export const adminWorkspacesQuery = queryOptions({
  queryKey: ["admin", "workspaces"],
  queryFn: async () => {
    const { data, response } = await api.GET("/api/admin/workspaces");
    if (!data) throw new ApiError(response.status);
    return data;
  },
});

export const adminUsersQuery = queryOptions({
  queryKey: ["admin", "users"],
  queryFn: async () => {
    const { data, response } = await api.GET("/api/admin/users");
    if (!data) throw new ApiError(response.status);
    return data;
  },
});

/**
 * An account was disabled, enabled or promoted: the console lists, and every workspace view that
 * names its members (members, assignees) follow.
 */
export function refreshAdminViews(client: QueryClient) {
  return Promise.all([
    client.invalidateQueries({ queryKey: ["admin"] }),
    client.invalidateQueries({ queryKey: ["workspaces"] }),
  ]);
}
