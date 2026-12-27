import { useQuery } from "@tanstack/react-query";
import { createContext, type ReactNode, useContext, useState } from "react";
import { fieldsQuery } from "@/api/queries/fields";
import { isoDay } from "../backlog/sprint-date-field";
import { EMPTY_FILTER, matchTask, type TaskFilter, type ViewTask } from "./match";

type FilterState = [filter: TaskFilter, setFilter: (next: TaskFilter) => void];

const FilterContext = createContext<FilterState | null>(null);

/** Holds the task filter of one project, shared by its views; key it by project. */
export function TaskFilterProvider({ children }: { children: ReactNode }) {
  const [filter, setFilter] = useState(EMPTY_FILTER);
  return <FilterContext.Provider value={[filter, setFilter]}>{children}</FilterContext.Provider>;
}

export function useTaskFilter(): FilterState {
  const state = useContext(FilterContext);
  if (!state) throw new Error("useTaskFilter needs a TaskFilterProvider");
  return state;
}

/** Tells whether a task passes the current filter. */
export function useTaskMatcher(projectId: string, projectKey: string) {
  const [filter] = useTaskFilter();
  const fields = useQuery(fieldsQuery(projectId));
  const ctx = { projectKey, today: isoDay(new Date()), fields: fields.data ?? [] };
  return (task: ViewTask) => matchTask(task, filter, ctx);
}
