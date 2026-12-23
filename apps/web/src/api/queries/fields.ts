import { type QueryClient, queryOptions } from "@tanstack/react-query";
import { ApiError, api } from "../client";
import type { paths } from "../schema";

export type Field =
  paths["/api/projects/{projectId}/fields"]["get"]["responses"]["200"]["content"]["application/json"][number];
export type FieldValue = string | number | boolean | string[];

export const fieldsQuery = (projectId: string) =>
  queryOptions({
    queryKey: ["projects", projectId, "fields"],
    queryFn: async () => {
      const { data, response } = await api.GET("/api/projects/{projectId}/fields", {
        params: { path: { projectId } },
      });
      if (!data) throw new ApiError(response.status);
      return data;
    },
  });

/**
 * A field was created, renamed, reordered or deleted, or its options changed: the field list, every
 * backlog and board of the project (their tasks carry field values) and every open task panel show it.
 */
export function refreshFieldViews(client: QueryClient, projectId: string) {
  return Promise.all([
    client.invalidateQueries({ queryKey: ["projects", projectId] }),
    client.invalidateQueries({ queryKey: ["tasks"] }),
  ]);
}
