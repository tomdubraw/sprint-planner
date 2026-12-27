import { queryOptions } from "@tanstack/react-query";
import { ApiError, api } from "../client";
import type { paths } from "../schema";

export type SavedFilter =
  paths["/api/projects/{projectId}/filters"]["get"]["responses"]["200"]["content"]["application/json"][number];

/** The caller's own saved filters of a project, by name. */
export const filtersQuery = (projectId: string) =>
  queryOptions({
    queryKey: ["projects", projectId, "filters"],
    queryFn: async () => {
      const { data, response } = await api.GET("/api/projects/{projectId}/filters", {
        params: { path: { projectId } },
      });
      if (!data) throw new ApiError(response.status);
      return data;
    },
  });
