import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { useTranslation } from "react-i18next";
import { ApiError, api } from "../../api/client";
import { type BacklogTask, backlogQuery } from "../../api/queries/backlog";
import { SectionFrame, sectionButtonClass, TaskList } from "./sprint-section";

function AddTask({ projectId, onError }: { projectId: string; onError: (error: unknown) => void }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState("");
  const create = useMutation({
    mutationFn: async (taskTitle: string) => {
      const { response } = await api.POST("/api/projects/{projectId}/tasks", {
        params: { path: { projectId } },
        body: { title: taskTitle },
      });
      if (!response.ok) throw new ApiError(response.status);
    },
    onSuccess: () => {
      setTitle("");
      return queryClient.invalidateQueries({ queryKey: backlogQuery(projectId).queryKey });
    },
    onError,
  });

  function submit(event: FormEvent) {
    event.preventDefault();
    const trimmed = title.trim();
    if (trimmed !== "") create.mutate(trimmed);
  }

  if (!open) {
    return (
      <button type="button" className={sectionButtonClass} onClick={() => setOpen(true)}>
        {t("backlog.addTask")}
      </button>
    );
  }
  return (
    <form onSubmit={submit} className="flex items-center gap-2">
      <input
        // biome-ignore lint/a11y/noAutofocus: the field appears on an explicit click.
        autoFocus
        aria-label={t("backlog.newTaskTitle")}
        className="rounded border border-neutral-300 px-2 py-1 text-sm"
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape") setOpen(false);
        }}
      />
      <button type="submit" disabled={create.isPending} className={sectionButtonClass}>
        {t("backlog.createTask")}
      </button>
    </form>
  );
}

export function BacklogSection({
  projectId,
  tasks,
  assigneeNames,
  canMoveTask,
  canCreate,
  selectedIds,
  onToggle,
  onOpen,
  onError,
}: {
  projectId: string;
  tasks: BacklogTask[];
  assigneeNames: Map<string, string>;
  canMoveTask: (task: BacklogTask) => boolean;
  canCreate: boolean;
  selectedIds: Set<string>;
  onToggle: (taskId: string) => void;
  onOpen: (taskId: string) => void;
  onError: (error: unknown) => void;
}) {
  const { t } = useTranslation();
  return (
    <SectionFrame
      heading={
        <span className="font-medium">{t("backlog.backlogTitle", { count: tasks.length })}</span>
      }
      actions={canCreate && <AddTask projectId={projectId} onError={onError} />}
    >
      <TaskList
        sectionId={null}
        tasks={tasks}
        assigneeNames={assigneeNames}
        canMoveTask={canMoveTask}
        selectedIds={selectedIds}
        onToggle={onToggle}
        onOpen={onOpen}
        empty={t("backlog.emptyBacklog")}
      />
    </SectionFrame>
  );
}
