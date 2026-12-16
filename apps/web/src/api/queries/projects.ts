import { queryOptions } from "@tanstack/react-query";
import { ApiError, api } from "../client";

export const projectsQuery = (workspaceId: string) =>
  queryOptions({
    queryKey: ["workspaces", workspaceId, "projects"],
    queryFn: async () => {
      const { data, response } = await api.GET("/api/workspaces/{workspaceId}/projects", {
        params: { path: { workspaceId } },
      });
      if (!data) throw new ApiError(response.status);
      return data;
    },
  });

export const projectQuery = (projectId: string) =>
  queryOptions({
    queryKey: ["projects", projectId],
    retry: false,
    queryFn: async () => {
      const { data, response } = await api.GET("/api/projects/{projectId}", {
        params: { path: { projectId } },
      });
      if (!data) throw new ApiError(response.status);
      return data;
    },
  });

export const columnsQuery = (projectId: string) =>
  queryOptions({
    queryKey: ["projects", projectId, "columns"],
    queryFn: async () => {
      const { data, response } = await api.GET("/api/projects/{projectId}/columns", {
        params: { path: { projectId } },
      });
      if (!data) throw new ApiError(response.status);
      return data;
    },
  });
