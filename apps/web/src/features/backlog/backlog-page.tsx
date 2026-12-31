import { PlusIcon } from "@animateicons/react/lucide/plus-icon";
import {
  DndContext,
  type DragEndEvent,
  type DragMoveEvent,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import { sortableKeyboardCoordinates } from "@dnd-kit/sortable";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { ChevronRight, CornerLeftUpIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useIconHover } from "@/lib/use-icon-hover";
import { cn } from "@/lib/utils";
import { ApiError, api } from "../../api/client";
import {
  applyMove,
  type BacklogData,
  type BacklogSprint,
  type BacklogTask,
  backlogQuery,
  type MovePlanBody,
  sprintQuery,
} from "../../api/queries/backlog";
import { membersQuery } from "../../api/queries/members";
import { columnsQuery, projectQuery } from "../../api/queries/projects";
import { ErrorText } from "../../components/field";
import { hoveredBelow, projectedListDrop, projectListDrop } from "../../dnd/list-projection";
import { useDndAccessibility } from "../dnd/use-dnd-accessibility";
import { FilterBar } from "../filters/filter-bar";
import { useTaskFilter, useTaskMatcher } from "../filters/filter-context";
import { usePauseLive } from "../live/use-live-project";
import { useCan, useCapabilitiesSettled } from "../permissions/use-can";
import { ProjectHeaderActions } from "../projects/project-header-slot";
import { useSearchFlag } from "../shell/use-search-flag";
import { heldBackParents } from "../tasks/subtasks";
import { TaskFilters } from "../tasks/task-filters";
import { useTaskParam } from "../tasks/use-task-param";
import { createBacklogCollision } from "./backlog-collision";
import { BacklogSection } from "./backlog-section";
import { CloseSprintDialog } from "./close-sprint-dialog";
import { resolveDrop, sectionDropId } from "./drop-target";
import { EditSprintDialog } from "./edit-sprint-dialog";
import { CreateTaskDialog, QuickCreate } from "./quick-create";
import { SelectionBar } from "./selection-bar";
import { SprintSection } from "./sprint-section";
import { StartSprintDialog } from "./start-sprint-dialog";
import { TaskRowPreview } from "./task-row";
import { useCloseSprint } from "./use-close-sprint";
import { useCollapsed } from "./use-collapsed";

/**
 * Each subtask right after its parent, both in the API's order; a subtask whose parent is not in
 * the snapshot keeps its own place.
 */
function nestSubtasks<T extends { taskId: string; parentTaskId: string | null }>(rows: T[]) {
  const ids = new Set(rows.map((r) => r.taskId));
  const children = new Map<string, T[]>();
  for (const r of rows) {
    if (r.parentTaskId === null || !ids.has(r.parentTaskId)) continue;
    const list = children.get(r.parentTaskId) ?? [];
    list.push(r);
    children.set(r.parentTaskId, list);
  }
  return rows
    .filter((r) => r.parentTaskId === null || !ids.has(r.parentTaskId))
    .flatMap((r) => [
      { row: r, parent: null },
      ...(children.get(r.taskId) ?? []).map((c) => ({ row: c, parent: r })),
    ]);
}

function ClosedSprint({
  id,
  name,
  projectKey,
  requested,
}: {
  id: string;
  name: string;
  projectKey: string;
  /** Named by `?sprintId=`: its recap opens. */
  requested: boolean;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const navigate = useNavigate();
  const row = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (!requested) return;
    setOpen(true);
    // The closed sprints are at the bottom of the page.
    row.current?.scrollIntoView();
    // Answered: asking again for the same sprint must change the URL to open it again.
    void navigate({
      to: ".",
      replace: true,
      search: (prev: object) => ({ ...prev, sprintId: undefined }),
    });
  }, [requested, navigate]);
  const detail = useQuery({ ...sprintQuery(id), enabled: open });
  return (
    <li ref={row} className="rounded-md border bg-card text-card-foreground">
      <button
        type="button"
        className="flex w-full items-center gap-1.5 px-3 py-2 text-left text-sm font-medium"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <ChevronRight
          className={cn("size-4 text-muted-foreground transition-transform", open && "rotate-90")}
        />
        {name}
      </button>
      {open && detail.isPending && <p className="px-3 py-2 text-sm">{t("common.loading")}</p>}
      {open && detail.isLoadingError && <ErrorText>{t("common.error")}</ErrorText>}
      {open && detail.data && (
        <ul>
          {(detail.data.snapshot ?? []).length === 0 && (
            <li className="border-t px-3 py-2 text-sm text-muted-foreground">
              {t("backlog.snapshotEmpty")}
            </li>
          )}
          {nestSubtasks(detail.data.snapshot ?? []).map(({ row, parent }) => (
            <li
              key={row.taskId}
              className={cn("flex gap-3 border-t px-3 py-2 text-sm", parent && "pl-9")}
            >
              <span className="flex items-center gap-2 font-mono text-xs text-muted-foreground">
                {projectKey}-{row.taskNumber}
                {parent && (
                  <span className="flex items-center gap-0.5" title={parent.taskTitle}>
                    <CornerLeftUpIcon aria-hidden className="size-3" />
                    <span aria-hidden>
                      {projectKey}-{parent.taskNumber}
                    </span>
                    <span className="sr-only">
                      {t("subtasks.parentOf", { key: `${projectKey}-${parent.taskNumber}` })}
                    </span>
                  </span>
                )}
              </span>
              <span className="flex-1">{row.taskTitle}</span>
              <span className="text-muted-foreground">{row.columnName}</span>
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
  const [filter, setFilter] = useTaskFilter();
  const matches = useTaskMatcher(projectId, project.data?.key ?? "");
  const [activeId, setActiveId] = useState<string | null>(null);
  // A refetch mid-drag would make the dragged row jump.
  usePauseLive(activeId !== null);
  const [preview, setPreview] = useState<{ id: string | null; tasks: BacklogTask[] }[] | null>(
    null,
  );
  const [targetId, setTargetId] = useState<string | null | undefined>(undefined);
  const [collision] = useState(createBacklogCollision);
  // The dragged row is gone (task moved or deleted elsewhere): no drag end will come.
  const draggedGone =
    activeId !== null &&
    backlog.data !== undefined &&
    ![...backlog.data.sprints.flatMap((s) => s.tasks), ...backlog.data.backlog.tasks].some(
      (task) => task.id === activeId,
    );
  useEffect(() => {
    if (!draggedGone) return;
    setActiveId(null);
    setPreview(null);
    setTargetId(undefined);
  }, [draggedGone]);
  const [creating, setCreating] = useState(false);
  const [newTask, setNewTask] = useSearchFlag("newTask");
  const [closedOpen, setClosedOpen] = useState(false);
  const { sprintId } = useSearch({ strict: false });
  useEffect(() => {
    if (sprintId) setClosedOpen(true);
  }, [sprintId]);
  const collapsed = useCollapsed(projectId);
  const { ref: sprintIconRef, triggerProps: sprintIconProps } = useIconHover();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [starting, setStarting] = useState<BacklogSprint | null>(null);
  const [closing, setClosing] = useState<BacklogSprint | null>(null);
  const [editing, setEditing] = useState<BacklogSprint | null>(null);
  const [deleting, setDeleting] = useState<BacklogSprint | null>(null);
  const { openTask } = useTaskParam();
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
  const canCreateTask = can("task.create_backlog");
  const canCreateInSprint = can("task.create_sprint");
  // `?newTask=true` (command palette) opens the same creation dialog as the header button.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs once when the flag appears.
  useEffect(() => {
    if (!newTask || !settled) return;
    if (canCreateTask) setCreating(true);
    setNewTask(false);
  }, [newTask, settled, canCreateTask]);
  const refresh = () => client.invalidateQueries({ queryKey: backlogQuery(projectId).queryKey });
  const fail = () => toast.error(t("backlog.actionError"));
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
    mutationFn: async (sprint: BacklogSprint) => {
      const { response } = await api.DELETE("/api/sprints/{sprintId}", {
        params: { path: { sprintId: sprint.id } },
      });
      if (!response.ok) throw new ApiError(response.status);
    },
    onSuccess: async (_data, sprint) => {
      toast.success(t("backlog.sprintDeleted", { name: sprint.name }));
      setDeleting(null);
      await refresh();
    },
    onError: fail,
  });
  const close = useCloseSprint(projectId, () => setClosing(null));
  // Which columns are « done » is only needed to explain what closing a sprint carries over.
  const columns = useQuery({ ...columnsQuery(projectId), enabled: closing !== null });
  const bulk = useMutation({
    mutationFn: async ({ taskIds, sprintId }: { taskIds: string[]; sprintId: string | null }) => {
      const { response } = await api.POST("/api/projects/{projectId}/tasks/bulk-move-plan", {
        params: { path: { projectId } },
        body: { taskIds, sprintId },
      });
      if (!response.ok) throw new ApiError(response.status);
    },
    onSuccess: async (_data, { taskIds }) => {
      setSelected((old) => new Set([...old].filter((id) => !taskIds.includes(id))));
      await refresh();
    },
    onError: fail,
  });
  const move = useMutation({
    mutationFn: async ({
      taskId,
      body,
    }: {
      taskId: string;
      body: MovePlanBody;
      /** The list as it was before the drop wrote the move into the cache: restored on failure. */
      previous: BacklogData | undefined;
    }) => {
      const { response } = await api.POST("/api/tasks/{taskId}/move-plan", {
        params: { path: { taskId } },
        body,
      });
      if (!response.ok) throw new ApiError(response.status);
    },
    onMutate: async ({ taskId, body }) => {
      await client.cancelQueries({ queryKey: backlogQuery(projectId).queryKey });
      // A refetch cancelled above restores the data it started from: move again (idempotent).
      client.setQueryData(
        backlogQuery(projectId).queryKey,
        (data) => data && applyMove(data, taskId, body),
      );
    },
    onError: (_error, { previous }) => {
      if (previous) client.setQueryData(backlogQuery(projectId).queryKey, previous);
      toast.error(t("backlog.moveError"));
    },
    onSettled: refresh,
  });

  if (backlog.isPending || project.isPending || !settled) return <p>{t("common.loading")}</p>;
  if (backlog.isLoadingError || project.isLoadingError)
    return <ErrorText>{t("backlog.loadError")}</ErrorText>;
  const data = backlog.data;
  const sprints = [...data.sprints].sort(
    (a, b) => Number(b.status === "active") - Number(a.status === "active") || a.number - b.number,
  );
  const planned = sprints.filter((s) => s.status === "planned");
  const hasActive = sprints.some((s) => s.status === "active");
  const names = new Map((members.data ?? []).map((member) => [member.userId, member.name]));
  const visible = (tasks: BacklogTask[]) => tasks.filter(matches);
  // Only what is on screen counts: tasks hidden by a filter or a collapsed sprint are not moved.
  const visibleIds = new Set(
    [
      ...sprints.filter((s) => !collapsed.isCollapsed(s.id)).flatMap((s) => visible(s.tasks)),
      ...visible(data.backlog.tasks),
    ].map((task) => task.id),
  );
  const selectedVisible = [...selected].filter((id) => visibleIds.has(id));
  const visibleSelection = new Set(selectedVisible);
  const dragged = activeId
    ? [...sprints.flatMap((s) => s.tasks), ...data.backlog.tasks].find(
        (task) => task.id === activeId,
      )
    : undefined;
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
  const sections = [
    ...sprints.map((s) => ({ id: s.id as string | null, tasks: s.tasks })),
    { id: null, tasks: data.backlog.tasks },
  ];
  const containerOf = (id: string) => (id.startsWith("section:") ? id.slice(8) || null : undefined);
  function clearDrag() {
    setActiveId(null);
    setPreview(null);
    setTargetId(undefined);
  }
  const listOf = (lists: typeof sections, over: string) => {
    const container = containerOf(over);
    return container !== undefined
      ? lists.find((list) => list.id === container)
      : lists.find((list) => list.tasks.some((task) => task.id === over));
  };
  /**
   * Inside its own list the sortable view moves the row. Once the drag left that list, the
   * preview places it before or after the hovered row, by the half the pointer is over.
   */
  function dragMove(event: DragMoveEvent) {
    const id = String(event.active.id);
    const active = sections.flatMap((section) => section.tasks).find((task) => task.id === id);
    if (!active || !canMoveTask(active) || !event.over) {
      setTargetId(undefined);
      return;
    }
    const over = String(event.over.id);
    const below = hoveredBelow(event.active, event.over, event.activatorEvent);
    setTargetId(listOf(preview ?? sections, over)?.id);
    setPreview((current) => {
      const lists = current ?? sections;
      const target = listOf(lists, over);
      const source = lists.find((list) => list.tasks.some((task) => task.id === id));
      if (!target || (!current && source?.id === target.id)) return current;
      return projectListDrop(lists, id, over, below, containerOf) ?? current;
    });
  }
  function dragEnd(event: DragEndEvent) {
    clearDrag();
    const active = [...sprints.flatMap((s) => s.tasks), ...data.backlog.tasks].find(
      (task) => task.id === String(event.active.id),
    );
    if (!event.over || !active || !canMoveTask(active)) return;
    const projected = preview && projectedListDrop(sections, preview, String(event.active.id));
    const body = preview
      ? projected && {
          sprintId: projected.listId,
          afterTaskId: projected.afterTaskId,
          beforeTaskId: projected.beforeTaskId,
        }
      : resolveDrop(sections, String(event.active.id), String(event.over.id));
    if (!body) return;
    const taskId = String(event.active.id);
    const previous = client.getQueryData(backlogQuery(projectId).queryKey);
    // Written in the render that ends the drag: the drop animation lands on the new place
    // instead of flying back to the old one.
    if (previous)
      client.setQueryData(backlogQuery(projectId).queryKey, applyMove(previous, taskId, body));
    move.mutate({ taskId, body, previous });
  }
  return (
    <div className="flex flex-col gap-4">
      <ProjectHeaderActions>
        <TaskFilters
          members={(members.data ?? []).map((member) => ({
            id: member.userId,
            name: member.name,
            disabled: member.disabled,
          }))}
          value={filter}
          onChange={setFilter}
        />
        {canCreateTask && (
          <Button type="button" size="sm" onClick={() => setCreating(true)}>
            {t("backlog.addTask")}
          </Button>
        )}
      </ProjectHeaderActions>
      <CreateTaskDialog projectId={projectId} open={creating} onOpenChange={setCreating} />
      <FilterBar projectId={projectId} workspaceId={workspaceId} />
      {canMoveAny && selectedVisible.length > 0 && (
        <SelectionBar
          count={selectedVisible.length}
          sprints={sprints.map((s) => ({ id: s.id, name: s.name }))}
          pending={bulk.isPending}
          onMove={(sprintId) => bulk.mutate({ taskIds: selectedVisible, sprintId })}
          onClear={() => setSelected(new Set())}
        />
      )}
      <DndContext
        sensors={sensors}
        collisionDetection={collision}
        accessibility={accessibility}
        onDragStart={(event) => setActiveId(String(event.active.id))}
        onDragCancel={clearDrag}
        onDragMove={dragMove}
        onDragOver={dragMove}
        onDragEnd={dragEnd}
      >
        {sprints.map((sprint) => (
          <SprintSection
            key={sprint.id}
            sprint={sprint}
            workspaceId={workspaceId}
            targeted={targetId === sprint.id}
            projected={preview !== null}
            assigneeNames={names}
            canMoveTask={canMoveTask}
            canStart={can("sprint.start")}
            canClose={can("sprint.close")}
            canEdit={can("sprint.manage")}
            canDelete={can("sprint.delete")}
            hasActive={hasActive}
            collapsed={collapsed.isCollapsed(sprint.id)}
            selectedIds={visibleSelection}
            visibleTasks={visible(
              preview?.find((section) => section.id === sprint.id)?.tasks ?? sprint.tasks,
            )}
            footer={canCreateInSprint && <QuickCreate projectId={projectId} sprintId={sprint.id} />}
            onToggleCollapse={collapsed.toggle}
            onToggle={toggle}
            onOpen={openTask}
            onStart={setStarting}
            onClose={setClosing}
            onEdit={setEditing}
            onDelete={setDeleting}
          />
        ))}
        {can("sprint.manage") && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="self-start text-muted-foreground"
            disabled={create.isPending}
            onClick={() => create.mutate()}
            {...sprintIconProps}
          >
            <PlusIcon ref={sprintIconRef} size={14} />
            {t("backlog.createSprint")}
          </Button>
        )}
        <BacklogSection
          workspaceId={workspaceId}
          total={data.backlog.tasks.length}
          targeted={targetId === null}
          projected={preview !== null}
          tasks={visible(
            preview?.find((section) => section.id === null)?.tasks ?? data.backlog.tasks,
          )}
          assigneeNames={names}
          canMoveTask={canMoveTask}
          selectedIds={visibleSelection}
          footer={canCreateTask && <QuickCreate projectId={projectId} sprintId={null} />}
          onToggle={toggle}
          onOpen={openTask}
        />
        <DragOverlay>
          {dragged && (
            <TaskRowPreview
              task={dragged}
              assigneeName={dragged.assigneeId ? names.get(dragged.assigneeId) : undefined}
            />
          )}
        </DragOverlay>
      </DndContext>
      {data.closedSprints.length > 0 && (
        <div className="flex flex-col gap-2">
          <button
            type="button"
            className="flex items-center gap-1.5 self-start text-sm font-medium text-muted-foreground"
            aria-expanded={closedOpen}
            onClick={() => setClosedOpen(!closedOpen)}
          >
            <ChevronRight
              className={cn("size-4 transition-transform", closedOpen && "rotate-90")}
            />
            {t("backlog.closedSprints", { count: data.closedSprints.length })}
          </button>
          {closedOpen && (
            <ul className="flex flex-col gap-2">
              {data.closedSprints.map((s) => (
                <ClosedSprint
                  key={s.id}
                  id={s.id}
                  name={s.name}
                  projectKey={project.data.key}
                  requested={s.id === sprintId}
                />
              ))}
            </ul>
          )}
        </div>
      )}
      {starting && (
        <StartSprintDialog
          sprint={starting}
          defaultSprintDays={project.data.defaultSprintDays}
          onDone={async () => setStarting(null)}
          onCancel={() => setStarting(null)}
        />
      )}
      {editing && (
        <EditSprintDialog
          sprint={editing}
          onDone={() => setEditing(null)}
          onCancel={() => setEditing(null)}
        />
      )}
      {closing && (
        <CloseSprintDialog
          sprintName={closing.name}
          done={closing.counts.done}
          unfinished={closing.counts.total - closing.counts.done}
          openSubtasks={heldBackParents(
            closing.tasks,
            new Set((columns.data ?? []).filter((c) => c.isDone).map((c) => c.id)),
          )}
          plannedSprints={planned}
          pending={close.isPending}
          onCancel={() => setClosing(null)}
          onConfirm={(destination) =>
            close.mutate({ sprintId: closing.id, name: closing.name, destination })
          }
        />
      )}
      {deleting && (
        <Dialog open onOpenChange={(open) => !open && setDeleting(null)}>
          <DialogContent aria-describedby={undefined}>
            <DialogHeader>
              <DialogTitle>{t("backlog.deleteConfirmAction")}</DialogTitle>
            </DialogHeader>
            <p className="text-sm">
              {t("backlog.deleteConfirm", { count: deleting.counts.total })}
            </p>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setDeleting(null)}>
                {t("backlog.cancel")}
              </Button>
              <Button
                type="button"
                variant="destructive"
                disabled={remove.isPending}
                onClick={() => remove.mutate(deleting)}
              >
                {t("backlog.deleteConfirmAction")}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}
