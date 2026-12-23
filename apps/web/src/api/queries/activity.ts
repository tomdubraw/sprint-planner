import { queryOptions } from "@tanstack/react-query";
import { ApiError, api } from "../client";
import type { paths } from "../schema";

export type ActivityEntry =
  paths["/api/tasks/{taskId}/activity"]["get"]["responses"]["200"]["content"]["application/json"][number];

export const activityQuery = (taskId: string) =>
  queryOptions({
    queryKey: ["tasks", taskId, "activity"],
    queryFn: async () => {
      const { data, response } = await api.GET("/api/tasks/{taskId}/activity", {
        params: { path: { taskId } },
      });
      if (!data) throw new ApiError(response.status);
      return data;
    },
  });
