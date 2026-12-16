import {
  closestCorners,
  DndContext,
  type DragEndEvent,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import { sortableKeyboardCoordinates } from "@dnd-kit/sortable";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ApiError, api } from "../../api/client";
import {
  applyMove,
  type BacklogSprint,
  backlogQuery,
  type MovePlanBody,
  sprintQuery,
} from "../../api/queries/backlog";
import { membersQuery } from "../../api/queries/members";
import { projectQuery } from "../../api/queries/projects";
import { ErrorText } from "../../components/field";
import { useDndAccessibility } from "../dnd/use-dnd-accessibility";
import { useCan, useCapabilitiesSettled } from "../permissions/use-can";
import { TaskPanel } from "../tasks/task-panel";
import { BacklogSection } from "./backlog-section";
import { type CloseDestination, CloseSprintDialog } from "./close-sprint-dialog";
import { resolveDrop, sectionDropId } from "./drop-target";
import { SprintSection, sectionButtonClass } from "./sprint-section";
import { StartSprintDialog } from "./start-sprint-dialog";

function ClosedSprint({ id, name, projectKey }: { id: string; name: string; projectKey: string }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const detail = useQuery({ ...sprintQuery(id), enabled: open });
  return (
    <li className="rounded border border-neutral-200 bg-white">
      <button
        type="button"
        className="w-full px-3 py-2 text-left"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {name} {open ? "▾" : "▸"}
      </button>
      {open && detail.isPending && <p>{t("common.loading")}</p>}
      {open && detail.isError && <ErrorText>{t("common.error")}</ErrorText>}
      {open && detail.data && (
        <ul>
          {(detail.data.snapshot ?? []).length === 0 && <li>{t("backlog.snapshotEmpty")}</li>}
          {(detail.data.snapshot ?? []).map((row) => (
            <li key={row.taskId} className="flex gap-3 border-t px-3 py-2 text-sm">
              <span>
                {projectKey}-{row.taskNumber}
              </span>
              <span>{row.taskTitle}</span>
              <span>{row.columnName}</span>
              {row.done && <span>{t("backlog.doneMark")}</span>}
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

export function BacklogPage({ projectId }: { projectId: string }) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const project = useQuery(projectQuery(projectId));
  const workspaceId = project.data?.workspaceId ?? "";
  const can = useCan(workspaceId);
  const settled = useCapabilitiesSettled(workspaceId);
  const backlog = useQuery(backlogQuery(projectId));
  const members = useQuery({ ...membersQuery(workspaceId), enabled: !!workspaceId });
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [starting, setStarting] = useState<BacklogSprint | null>(null);
  const [closing, setClosing] = useState<BacklogSprint | null>(null);
  const [deleting, setDeleting] = useState<BacklogSprint | null>(null);
  const [openTaskId, setOpenTaskId] = useState<string | null>(null);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const accessibility = useDndAccessibility(() => {
    const tasks = new Map<string, string>();
    const targets = new Map<string, string>([[sectionDropId(null), t("backlog.title")]]);
    for (const task of backlog.data?.backlog.tasks ?? []) tasks.set(task.id, task.key);
    for (const sprint of backlog.data?.sprints ?? []) {
      targets.set(sectionDropId(sprint.id), sprint.name);
      for (const task of sprint.tasks) tasks.set(task.id, task.key);
    }
    return { tasks, targets };
  });
  const refresh = () => client.invalidateQueries({ queryKey: backlogQuery(projectId).queryKey });
  const fail = () => setError(t("backlog.actionError"));
  const create = useMutation({
    mutationFn: async () => {
      const { response } = await api.POST("/api/projects/{projectId}/sprints", {
        params: { path: { projectId } },
        body: {},
      });
      if (!response.ok) throw new ApiError(response.status);
    },
    onSuccess: refresh,
    onError: fail,
  });
  const remove = useMutation({
    mutationFn: async (sprintId: string) => {
      const { response } = await api.DELETE("/api/sprints/{sprintId}", {
        params: { path: { sprintId } },
      });
      if (!response.ok) throw new ApiError(response.status);
    },
    onSuccess: async () => {
      setDeleting(null);
      await refresh();
    },
    onError: fail,
  });
  const close = useMutation({
    mutationFn: async ({
      sprintId,
      destination,
    }: {
      sprintId: string;
      destination: CloseDestination;
    }) => {
      const { response } = await api.POST("/api/sprints/{sprintId}/close", {
        params: { path: { sprintId } },
        body: { destination },
      });
      if (!response.ok) throw new ApiError(response.status);
    },
    onSuccess: async () => {
      setClosing(null);
      await client.invalidateQueries({ queryKey: ["projects", projectId] });
    },
    onError: fail,
  });
  const bulk = useMutation({
    mutationFn: async (sprintId: string | null) => {
      const { response } = await api.POST("/api/projects/{projectId}/tasks/bulk-move-plan", {
        params: { path: { projectId } },
        body: { taskIds: [...selected], sprintId },
      });
      if (!response.ok) throw new ApiError(response.status);
    },
    onSuccess: async () => {
      setSelected(new Set());
      await refresh();
    },
    onError: fail,
  });
  const move = useMutation({
    mutationFn: async ({ taskId, body }: { taskId: string; body: MovePlanBody }) => {
      const { response } = await api.POST("/api/tasks/{taskId}/move-plan", {
        params: { path: { taskId } },
        body,
      });
      if (!response.ok) throw new ApiError(response.status);
    },
    onMutate: async ({ taskId, body }) => {
      setError(null);
      await client.cancelQueries({ queryKey: backlogQuery(projectId).queryKey });
      const previous = client.getQueryData(backlogQuery(projectId).queryKey);
      if (previous)
        client.setQueryData(backlogQuery(projectId).queryKey, applyMove(previous, taskId, body));
      return { previous };
    },
    onError: (_error, _variables, context) => {
      if (context?.previous)
        client.setQueryData(backlogQuery(projectId).queryKey, context.previous);
      setError(t("backlog.moveError"));
    },
    onSettled: refresh,
  });

  if (backlog.isPending || project.isPending || !settled) return <p>{t("common.loading")}</p>;
  if (backlog.isError || project.isError) return <ErrorText>{t("backlog.loadError")}</ErrorText>;
  const data = backlog.data;
  const sprints = [...data.sprints].sort(
    (a, b) => Number(b.status === "active") - Number(a.status === "active") || a.number - b.number,
  );
  const planned = sprints.filter((s) => s.status === "planned");
  const hasActive = sprints.some((s) => s.status === "active");
  const names = new Map((members.data ?? []).map((member) => [member.userId, member.name]));
  const canMoveTask = (task: { authorId: string }) =>
    !move.isPending && can("task.move", { authorId: task.authorId });
  const canMoveAny = [...sprints.flatMap((s) => s.tasks), ...data.backlog.tasks].some((task) =>
    can("task.move", { authorId: task.authorId }),
  );
  function toggle(id: string) {
    setSelected((old) => {
      const next = new Set(old);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }
  function dragEnd(event: DragEndEvent) {
    const active = [...sprints.flatMap((s) => s.tasks), ...data.backlog.tasks].find(
      (task) => task.id === String(event.active.id),
    );
    if (!event.over || !active || !canMoveTask(active)) return;
    const sections = [
      ...sprints.map((s) => ({ id: s.id, tasks: s.tasks })),
      { id: null, tasks: data.backlog.tasks },
    ];
    const body = resolveDrop(sections, String(event.active.id), String(event.over.id));
    if (body) move.mutate({ taskId: String(event.active.id), body });
  }
  return (
    <div className="flex flex-col gap-3">
      {error && <ErrorText>{error}</ErrorText>}
      {canMoveAny && selected.size > 0 && (
        <label className="flex items-center gap-2 text-sm">
          {t("backlog.selected", { count: selected.size })}
          <select
            aria-label={t("backlog.moveTo")}
            className="rounded border px-2 py-1"
            value=""
            disabled={bulk.isPending}
            onChange={(e) => {
              if (e.target.value)
                bulk.mutate(e.target.value === "backlog" ? null : e.target.value.slice(7));
            }}
          >
            <option value="">{t("backlog.moveTo")}</option>
            <option value="backlog">{t("backlog.moveToBacklog")}</option>
            {sprints.map((s) => (
              <option key={s.id} value={`sprint:${s.id}`}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
      )}
      <DndContext
        sensors={sensors}
        collisionDetection={closestCorners}
        accessibility={accessibility}
        onDragEnd={dragEnd}
      >
        {sprints.map((sprint) => (
          <SprintSection
            key={sprint.id}
            sprint={sprint}
            assigneeNames={names}
            canMoveTask={canMoveTask}
            canStart={can("sprint.start")}
            canClose={can("sprint.close")}
            canDelete={can("sprint.delete")}
            hasActive={hasActive}
            selectedIds={selected}
            onToggle={toggle}
            onOpen={setOpenTaskId}
            onStart={setStarting}
            onClose={setClosing}
            onDelete={setDeleting}
          />
        ))}
        {can("sprint.manage") && (
          <button
            type="button"
            className={`${sectionButtonClass} self-start`}
            disabled={create.isPending}
            onClick={() => create.mutate()}
          >
            {t("backlog.createSprint")}
          </button>
        )}
        <BacklogSection
          projectId={projectId}
          tasks={data.backlog.tasks}
          assigneeNames={names}
          canMoveTask={canMoveTask}
          canCreate={can("task.create_backlog")}
          selectedIds={selected}
          onToggle={toggle}
          onOpen={setOpenTaskId}
          onError={fail}
        />
      </DndContext>
      <details>
        <summary className="cursor-pointer text-sm">
          {t("backlog.closedSprints", { count: data.closedSprints.length })}
        </summary>
        <ul className="mt-2 flex flex-col gap-2">
          {data.closedSprints.map((s) => (
            <ClosedSprint key={s.id} id={s.id} name={s.name} projectKey={project.data.key} />
          ))}
        </ul>
      </details>
      {openTaskId && (
        <TaskPanel
          taskId={openTaskId}
          projectId={projectId}
          workspaceId={workspaceId}
          onClose={() => setOpenTaskId(null)}
        />
      )}
      {starting && (
        <StartSprintDialog
          sprint={starting}
          defaultSprintDays={project.data.defaultSprintDays}
          onDone={async () => setStarting(null)}
          onCancel={() => setStarting(null)}
        />
      )}
      {closing && (
        <CloseSprintDialog
          sprintName={closing.name}
          done={closing.counts.done}
          unfinished={closing.counts.total - closing.counts.done}
          plannedSprints={planned}
          pending={close.isPending}
          onCancel={() => setClosing(null)}
          onConfirm={(destination) => close.mutate({ sprintId: closing.id, destination })}
        />
      )}
      {deleting && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={t("backlog.deleteConfirmAction")}
          className="fixed inset-0 z-10 flex items-center justify-center bg-black/30"
        >
          <div className="rounded bg-white p-4">
            <p>{t("backlog.deleteConfirm", { count: deleting.counts.total })}</p>
            <div className="mt-3 flex justify-end gap-2">
              <button
                type="button"
                className={sectionButtonClass}
                onClick={() => setDeleting(null)}
              >
                {t("backlog.cancel")}
              </button>
              <button
                type="button"
                className={sectionButtonClass}
                disabled={remove.isPending}
                onClick={() => remove.mutate(deleting.id)}
              >
                {t("backlog.deleteConfirmAction")}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
