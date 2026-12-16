import { queryOptions } from "@tanstack/react-query";
import { ApiError, api } from "../client";
import type { paths } from "../schema";

export type BacklogData =
  paths["/api/projects/{projectId}/backlog"]["get"]["responses"]["200"]["content"]["application/json"];
export type BacklogSprint = BacklogData["sprints"][number];
export type BacklogTask = BacklogData["backlog"]["tasks"][number];
export type SprintDetail =
  paths["/api/sprints/{sprintId}"]["get"]["responses"]["200"]["content"]["application/json"];

export type MovePlanBody = { sprintId: string | null; beforeTaskId?: string; afterTaskId?: string };

export const backlogQuery = (projectId: string) =>
  queryOptions({
    queryKey: ["projects", projectId, "backlog"],
    queryFn: async () => {
      const { data, response } = await api.GET("/api/projects/{projectId}/backlog", {
        params: { path: { projectId } },
      });
      if (!data) throw new ApiError(response.status);
      return data;
    },
  });

export const sprintQuery = (sprintId: string) =>
  queryOptions({
    queryKey: ["sprints", sprintId],
    queryFn: async () => {
      const { data, response } = await api.GET("/api/sprints/{sprintId}", {
        params: { path: { sprintId } },
      });
      if (!data) throw new ApiError(response.status);
      return data;
    },
  });

/** Applies a move-plan to a cached backlog, mirroring what the API will do (optimistic update). */
export function applyMove(data: BacklogData, taskId: string, move: MovePlanBody): BacklogData {
  const all = [...data.sprints.flatMap((s) => s.tasks), ...data.backlog.tasks];
  const task = all.find((t) => t.id === taskId);
  if (!task) return data;
  const without = (tasks: BacklogTask[]) => tasks.filter((t) => t.id !== taskId);
  const insert = (tasks: BacklogTask[]): BacklogTask[] => {
    const moved = { ...task, sprintId: move.sprintId };
    const rest = without(tasks);
    let index = rest.length;
    if (move.beforeTaskId !== undefined) {
      const found = rest.findIndex((t) => t.id === move.beforeTaskId);
      if (found >= 0) index = found;
    } else if (move.afterTaskId !== undefined) {
      const found = rest.findIndex((t) => t.id === move.afterTaskId);
      if (found >= 0) index = found + 1;
    }
    return [...rest.slice(0, index), moved, ...rest.slice(index)];
  };
  const resize = (sprint: BacklogSprint, tasks: BacklogTask[]): BacklogSprint => ({
    ...sprint,
    tasks,
    counts: { ...sprint.counts, total: tasks.length },
  });
  return {
    ...data,
    sprints: data.sprints.map((s) =>
      s.id === move.sprintId
        ? resize(s, insert(s.tasks))
        : s.tasks.some((t) => t.id === taskId)
          ? resize(s, without(s.tasks))
          : s,
    ),
    backlog: {
      ...data.backlog,
      tasks: move.sprintId === null ? insert(data.backlog.tasks) : without(data.backlog.tasks),
    },
  };
}
