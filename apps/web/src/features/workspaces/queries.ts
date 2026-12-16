import { queryOptions } from "@tanstack/react-query";
import { ApiError, api } from "../../api/client";

export const workspacesQuery = queryOptions({
  queryKey: ["workspaces"],
  queryFn: async () => {
    const { data, response } = await api.GET("/api/workspaces");
    if (!data) throw new ApiError(response.status);
    return data;
  },
});
