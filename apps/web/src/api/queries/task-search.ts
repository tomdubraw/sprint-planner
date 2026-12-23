import { keepPreviousData, queryOptions } from "@tanstack/react-query";
import { ApiError, api } from "../client";
import type { paths } from "../schema";

export type FoundTask =
  paths["/api/projects/{projectId}/tasks/search"]["get"]["responses"]["200"]["content"]["application/json"][number];

/** Tasks of a project (any state, subtasks included) whose key or title contains `q`. */
export const taskSearchQuery = (projectId: string, q: string) =>
  queryOptions({
    queryKey: ["projects", projectId, "task-search", q],
    // Keeps the previous list on screen while the next one loads.
    placeholderData: keepPreviousData,
    queryFn: async () => {
      const { data, response } = await api.GET("/api/projects/{projectId}/tasks/search", {
        params: { path: { projectId }, query: { q } },
      });
      if (!data) throw new ApiError(response.status);
      return data;
    },
  });
