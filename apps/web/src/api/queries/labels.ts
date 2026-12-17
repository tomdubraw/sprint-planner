import { type QueryClient, queryOptions } from "@tanstack/react-query";
import { ApiError, api } from "../client";
import type { paths } from "../schema";

export type Label =
  paths["/api/workspaces/{workspaceId}/labels"]["get"]["responses"]["200"]["content"]["application/json"][number];
export type LabelColor = Label["color"];

export const labelsQuery = (workspaceId: string) =>
  queryOptions({
    queryKey: ["workspaces", workspaceId, "labels"],
    queryFn: async () => {
      const { data, response } = await api.GET("/api/workspaces/{workspaceId}/labels", {
        params: { path: { workspaceId } },
      });
      if (!data) throw new ApiError(response.status);
      return data;
    },
  });

/**
 * A label was renamed, recoloured or deleted: the list, every backlog and board (their tasks carry
 * label ids) and every open task panel show it.
 */
export function refreshLabelViews(client: QueryClient, workspaceId: string) {
  return Promise.all([
    client.invalidateQueries({ queryKey: labelsQuery(workspaceId).queryKey }),
    client.invalidateQueries({ queryKey: ["projects"] }),
    client.invalidateQueries({ queryKey: ["tasks"] }),
  ]);
}
