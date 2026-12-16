import { queryOptions } from "@tanstack/react-query";
import { ApiError, api } from "../client";

export const capabilitiesQuery = (workspaceId: string) =>
  queryOptions({
    enabled: workspaceId !== "",
    queryKey: ["workspaces", workspaceId, "capabilities"],
    queryFn: async () => {
      const { data, response } = await api.GET("/api/workspaces/{workspaceId}/capabilities", {
        params: { path: { workspaceId } },
      });
      if (!data) throw new ApiError(response.status);
      return data;
    },
  });
