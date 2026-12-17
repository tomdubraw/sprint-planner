import { useNavigate, useSearch } from "@tanstack/react-router";

/** The task panel is driven by `?taskId=` so a task link is shareable and Back closes the panel. */
export function useTaskParam() {
  const { taskId } = useSearch({ strict: false }) as { taskId?: string };
  const navigate = useNavigate();
  return {
    taskId,
    openTask: (id: string) => {
      void navigate({ to: ".", search: (prev: object) => ({ ...prev, taskId: id }) });
    },
    closeTask: () => {
      void navigate({
        to: ".",
        replace: true,
        search: (prev: object) => ({ ...prev, taskId: undefined }),
      });
    },
  };
}
