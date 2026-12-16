import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { ApiError, api } from "../../api/client";
import { type TaskDetail, type TaskPatch, taskQuery } from "../../api/queries/board";
import { membersQuery } from "../../api/queries/members";
import { columnsQuery } from "../../api/queries/projects";
import { ErrorText } from "../../components/field";
import { useCan } from "../permissions/use-can";

const PRIORITIES = ["none", "low", "medium", "high", "urgent"] as const;
const inputClass =
  "rounded border border-neutral-300 bg-white px-2 py-1 text-sm disabled:bg-neutral-100";

function LabeledField({ label, children }: { label: string; children: (id: string) => ReactNode }) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-sm font-medium text-neutral-700">
        {label}
      </label>
      {children(id)}
    </div>
  );
}

function TaskForm({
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
  const columns = useQuery(columnsQuery(projectId));
  const members = useQuery({ ...membersQuery(workspaceId), enabled: workspaceId !== "" });
  const [title, setTitle] = useState(task.title);
  const [description, setDescription] = useState(task.description ?? "");
  const [error, setError] = useState<string | null>(null);

  const target = { authorId: task.authorId };
  const canUpdate = can("task.update", target);
  const canAssign = can("task.assign", target);
  const canMove = can("task.move", target);

  const refresh = async () => {
    await Promise.all([
      client.invalidateQueries({ queryKey: ["projects", projectId] }),
      client.invalidateQueries({ queryKey: taskQuery(task.id).queryKey }),
    ]);
  };
  const patch = useMutation({
    mutationFn: async (body: TaskPatch) => {
      const { response } = await api.PATCH("/api/tasks/{taskId}", {
        params: { path: { taskId: task.id } },
        body,
      });
      if (!response.ok) throw new ApiError(response.status);
    },
    onMutate: () => setError(null),
    onSuccess: refresh,
    onError: async (e, body) => {
      setError(
        e instanceof ApiError && e.status === 400 && "assigneeId" in body
          ? t("task.assigneeError")
          : t("task.saveError"),
      );
      await refresh();
    },
  });
  const moveToColumn = useMutation({
    mutationFn: async (columnId: string) => {
      const { response } = await api.POST("/api/tasks/{taskId}/move-board", {
        params: { path: { taskId: task.id } },
        body: { columnId },
      });
      if (!response.ok) throw new ApiError(response.status);
    },
    onMutate: () => setError(null),
    onSuccess: refresh,
    onError: async () => {
      setError(t("task.saveError"));
      await refresh();
    },
  });

  const eligible = (members.data ?? []).filter(
    (m) =>
      m.userId === task.assigneeId ||
      m.roleKey === "owner" ||
      m.projectAccess === "all" ||
      m.projectAccess.projectIds.includes(projectId),
  );
  const dateChange = (field: "startDate" | "dueDate") => (value: string) =>
    patch.mutate({ [field]: value === "" ? null : value });

  return (
    <div className="flex flex-col gap-3">
      <p className="font-mono text-sm text-neutral-500">{task.key}</p>
      {error && <ErrorText>{error}</ErrorText>}
      <LabeledField label={t("task.title")}>
        {(id) => (
          <input
            id={id}
            className={inputClass}
            value={title}
            disabled={!canUpdate}
            onChange={(e) => setTitle(e.target.value)}
            onBlur={() => {
              const trimmed = title.trim();
              if (trimmed === "") setTitle(task.title);
              else if (trimmed !== task.title) patch.mutate({ title: trimmed });
            }}
          />
        )}
      </LabeledField>
      <LabeledField label={t("task.description")}>
        {(id) => (
          <textarea
            id={id}
            className={inputClass}
            rows={5}
            value={description}
            disabled={!canUpdate}
            onChange={(e) => setDescription(e.target.value)}
            onBlur={() => {
              if (description !== (task.description ?? ""))
                patch.mutate({ description: description === "" ? null : description });
            }}
          />
        )}
      </LabeledField>
      <LabeledField label={t("task.status")}>
        {(id) => (
          <select
            id={id}
            className={inputClass}
            value={task.columnId}
            disabled={!canMove || moveToColumn.isPending}
            onChange={(e) => moveToColumn.mutate(e.target.value)}
          >
            {(columns.data ?? []).map((column) => (
              <option key={column.id} value={column.id}>
                {column.name}
              </option>
            ))}
          </select>
        )}
      </LabeledField>
      <LabeledField label={t("task.priorityLabel")}>
        {(id) => (
          <select
            id={id}
            className={inputClass}
            value={task.priority}
            disabled={!canUpdate}
            onChange={(e) => patch.mutate({ priority: e.target.value as TaskDetail["priority"] })}
          >
            {PRIORITIES.map((priority) => (
              <option key={priority} value={priority}>
                {t(`task.priority.${priority}`)}
              </option>
            ))}
          </select>
        )}
      </LabeledField>
      <LabeledField label={t("task.assignee")}>
        {(id) => (
          <select
            id={id}
            className={inputClass}
            value={task.assigneeId ?? ""}
            disabled={!canAssign}
            onChange={(e) =>
              patch.mutate({ assigneeId: e.target.value === "" ? null : e.target.value })
            }
          >
            <option value="">{t("task.unassigned")}</option>
            {eligible.map((member) => (
              <option key={member.userId} value={member.userId}>
                {member.name}
              </option>
            ))}
          </select>
        )}
      </LabeledField>
      <LabeledField label={t("task.startDate")}>
        {(id) => (
          <input
            id={id}
            type="date"
            className={inputClass}
            value={task.startDate ?? ""}
            disabled={!canUpdate}
            onChange={(e) => dateChange("startDate")(e.target.value)}
          />
        )}
      </LabeledField>
      <LabeledField label={t("task.dueDate")}>
        {(id) => (
          <input
            id={id}
            type="date"
            className={inputClass}
            value={task.dueDate ?? ""}
            disabled={!canUpdate}
            onChange={(e) => dateChange("dueDate")(e.target.value)}
          />
        )}
      </LabeledField>
    </div>
  );
}

/** Side panel editing one task; fields save on blur / change. */
export function TaskPanel({
  taskId,
  projectId,
  workspaceId,
  onClose,
}: {
  taskId: string;
  projectId: string;
  workspaceId: string;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const task = useQuery(taskQuery(taskId));
  return (
    <aside
      aria-label={t("task.panel")}
      className="fixed inset-y-0 right-0 z-10 flex w-96 flex-col gap-3 overflow-y-auto border-l border-neutral-200 bg-white p-4 shadow-lg"
    >
      <button type="button" className="self-end text-sm" onClick={onClose}>
        {t("task.close")}
      </button>
      {task.isPending && <p>{t("common.loading")}</p>}
      {task.isError && <ErrorText>{t("task.loadError")}</ErrorText>}
      {task.data && (
        <TaskForm
          // Remount when the task changes so local drafts never leak between tasks.
          key={task.data.id}
          task={task.data}
          workspaceId={workspaceId}
          projectId={projectId}
        />
      )}
    </aside>
  );
}
