import { queryOptions } from "@tanstack/react-query";
import { ApiError, api } from "../client";

export const membersQuery = (workspaceId: string) =>
  queryOptions({
    queryKey: ["workspaces", workspaceId, "members"],
    queryFn: async () => {
      const { data, response } = await api.GET("/api/workspaces/{workspaceId}/members", {
        params: { path: { workspaceId } },
      });
      if (!data) throw new ApiError(response.status);
      return data;
    },
  });

export const invitationsQuery = (workspaceId: string) =>
  queryOptions({
    queryKey: ["workspaces", workspaceId, "invitations"],
    queryFn: async () => {
      const { data, response } = await api.GET("/api/workspaces/{workspaceId}/invitations", {
        params: { path: { workspaceId } },
      });
      if (!data) throw new ApiError(response.status);
      return data;
    },
  });
