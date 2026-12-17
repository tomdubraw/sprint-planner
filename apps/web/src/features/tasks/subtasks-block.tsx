import { CircleCheckIcon } from "@animateicons/react/lucide/circle-check-icon";
import { CircleIcon } from "@animateicons/react/lucide/circle-icon";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { useTranslation } from "react-i18next";
import { ApiError, api } from "@/api/client";
import { activityQuery } from "@/api/queries/activity";
import { type TaskDetail, taskQuery } from "@/api/queries/board";
import { ErrorText } from "@/components/field";
import { Input } from "@/components/ui/input";
import { useCan } from "../permissions/use-can";
import { useTaskParam } from "./use-task-param";

/** « Sous-tâches » of a parent task: progress, rows that open the subtask, quick add. */
export function SubtasksBlock({
  task,
  workspaceId,
  projectId,
}: {
  task: TaskDetail;
  workspaceId: string;
  projectId: string;
}) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const can = useCan(workspaceId);
  const { openTask } = useTaskParam();
  const [title, setTitle] = useState("");
  const [error, setError] = useState(false);
  // A subtask lives in its parent's sprint, so the parent's sprint tells which permission applies.
  const canAdd = can(task.sprintId === null ? "task.create_backlog" : "task.create_sprint");
  const add = useMutation({
    mutationFn: async (value: string) => {
      const { response } = await api.POST("/api/tasks/{taskId}/subtasks", {
        params: { path: { taskId: task.id } },
        body: { title: value },
      });
      if (!response.ok) throw new ApiError(response.status);
    },
    onMutate: () => setError(false),
    onSuccess: (_data, value) => {
      // Keep what was typed meanwhile. The refetches are not awaited: the field is free at once.
      setTitle((current) => (current.trim() === value ? "" : current));
      void client.invalidateQueries({ queryKey: ["projects", projectId] });
      void client.invalidateQueries({ queryKey: taskQuery(task.id).queryKey, exact: true });
      void client.invalidateQueries({ queryKey: activityQuery(task.id).queryKey });
    },
    onError: () => setError(true),
  });

  const total = task.subtasks.length;
  if (total === 0 && !canAdd) return null;
  const done = task.subtasks.filter((subtask) => subtask.done).length;

  function submit(event: FormEvent) {
    event.preventDefault();
    const value = title.trim();
    if (value !== "" && !add.isPending) add.mutate(value);
  }

  return (
    <section aria-label={t("subtasks.title")} className="flex flex-col gap-2 px-2">
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-sm font-medium">{t("subtasks.title")}</h3>
        {total > 0 && (
          <div className="flex items-center gap-2">
            <div
              role="progressbar"
              aria-label={t("subtasks.progress")}
              aria-valuemin={0}
              aria-valuemax={total}
              aria-valuenow={done}
              className="h-1.5 w-24 overflow-hidden rounded-full bg-muted"
            >
              <div
                className="h-full bg-primary transition-[width]"
                style={{ width: `${(done / total) * 100}%` }}
              />
            </div>
            <span className="font-mono text-xs text-muted-foreground tabular-nums">
              {done}/{total}
            </span>
          </div>
        )}
      </div>
      {total > 0 && (
        <ul className="flex flex-col">
          {task.subtasks.map((subtask) => (
            <li key={subtask.id}>
              <button
                type="button"
                className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm outline-none transition-colors hover:bg-muted/50 focus-visible:ring-[3px] focus-visible:ring-ring/50"
                onClick={() => openTask(subtask.id)}
              >
                {subtask.done ? (
                  <CircleCheckIcon aria-hidden size={16} className="shrink-0 text-emerald-500" />
                ) : (
                  <CircleIcon aria-hidden size={16} className="shrink-0 text-muted-foreground" />
                )}
                {subtask.done && <span className="sr-only">{t("subtasks.done")}</span>}
                <span className="shrink-0 font-mono text-xs text-muted-foreground">
                  {subtask.key}
                </span>
                <span className="min-w-0 flex-1 truncate">{subtask.title}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {canAdd && (
        <form onSubmit={submit}>
          <Input
            aria-label={t("subtasks.add")}
            placeholder={t("subtasks.add")}
            value={title}
            onChange={(event) => setTitle(event.target.value)}
          />
        </form>
      )}
      {error && <ErrorText>{t("subtasks.addError")}</ErrorText>}
    </section>
  );
}
