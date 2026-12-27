import { queryOptions } from "@tanstack/react-query";
import { ApiError, api } from "../client";

/** Tasks of every visible project of a workspace that match `q`, best match first. */
export const workspaceSearchQuery = (workspaceId: string, q: string) =>
  queryOptions({
    queryKey: ["workspaces", workspaceId, "task-search", q],
    queryFn: async () => {
      const { data, response } = await api.GET("/api/workspaces/{workspaceId}/tasks/search", {
        params: { path: { workspaceId }, query: { q } },
      });
      if (!data) throw new ApiError(response.status);
      return data;
    },
  });

/** Prefix of both lists of « My tasks », with and without the done ones. */
export const MY_TASKS_KEY = ["me", "tasks"];

export const myTasksQuery = (includeDone: boolean) =>
  queryOptions({
    // Live signals only reach project pages.
    refetchInterval: 60_000,
    queryKey: [...MY_TASKS_KEY, { includeDone }],
    queryFn: async () => {
      const { data, response } = await api.GET("/api/me/tasks", {
        params: { query: { includeDone: includeDone ? "true" : "false" } },
      });
      if (!data) throw new ApiError(response.status);
      return data;
    },
  });
