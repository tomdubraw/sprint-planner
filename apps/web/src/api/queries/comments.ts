import { queryOptions } from "@tanstack/react-query";
import { ApiError, api } from "../client";
import type { paths } from "../schema";

export type TaskComment =
  paths["/api/tasks/{taskId}/comments"]["get"]["responses"]["200"]["content"]["application/json"][number];

export const commentsQuery = (taskId: string) =>
  queryOptions({
    queryKey: ["tasks", taskId, "comments"],
    queryFn: async () => {
      const { data, response } = await api.GET("/api/tasks/{taskId}/comments", {
        params: { path: { taskId } },
      });
      if (!data) throw new ApiError(response.status);
      return data;
    },
  });
