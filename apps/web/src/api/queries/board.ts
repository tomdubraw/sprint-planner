import { queryOptions } from "@tanstack/react-query";
import { ApiError, api } from "../client";
import type { paths } from "../schema";

export type BoardData =
  paths["/api/projects/{projectId}/board"]["get"]["responses"]["200"]["content"]["application/json"];
export type BoardColumn = BoardData["columns"][number];
export type BoardTask = BoardColumn["tasks"][number];
export type TaskDetail =
  paths["/api/tasks/{taskId}"]["get"]["responses"]["200"]["content"]["application/json"];
export type TaskPatch = NonNullable<
  paths["/api/tasks/{taskId}"]["patch"]["requestBody"]
>["content"]["application/json"];

export type MoveBoardBody = { columnId: string; beforeTaskId?: string; afterTaskId?: string };

export const boardQuery = (projectId: string) =>
  queryOptions({
    queryKey: ["projects", projectId, "board"],
    queryFn: async () => {
      const { data, response } = await api.GET("/api/projects/{projectId}/board", {
        params: { path: { projectId } },
      });
      if (!data) throw new ApiError(response.status);
      return data;
    },
  });

export const taskQuery = (taskId: string) =>
  queryOptions({
    queryKey: ["tasks", taskId],
    // A task that does not exist (or is out of reach) will not appear by retrying.
    retry: (count, error) => !(error instanceof ApiError && error.status === 404) && count < 3,
    queryFn: async () => {
      const { data, response } = await api.GET("/api/tasks/{taskId}", {
        params: { path: { taskId } },
      });
      if (!data) throw new ApiError(response.status);
      return data;
    },
  });

/** Applies a move-board to a cached board, mirroring what the API will do (optimistic update). */
export function applyBoardMove(data: BoardData, taskId: string, move: MoveBoardBody): BoardData {
  const task = data.columns.flatMap((c) => c.tasks).find((t) => t.id === taskId);
  if (!task) return data;
  return {
    ...data,
    columns: data.columns.map((column) => {
      const rest = column.tasks.filter((t) => t.id !== taskId);
      if (column.id !== move.columnId) return { ...column, tasks: rest };
      let index = rest.length;
      if (move.beforeTaskId !== undefined) {
        const found = rest.findIndex((t) => t.id === move.beforeTaskId);
        if (found >= 0) index = found;
      } else if (move.afterTaskId !== undefined) {
        const found = rest.findIndex((t) => t.id === move.afterTaskId);
        if (found >= 0) index = found + 1;
      }
      const moved = { ...task, columnId: move.columnId };
      return { ...column, tasks: [...rest.slice(0, index), moved, ...rest.slice(index)] };
    }),
  };
}
