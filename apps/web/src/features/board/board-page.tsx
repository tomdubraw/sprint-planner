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
import { Link } from "@tanstack/react-router";
import { KanbanSquare } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { ApiError, api } from "../../api/client";
import { backlogQuery } from "../../api/queries/backlog";
import {
  applyBoardMove,
  type BoardData,
  boardQuery,
  type MoveBoardBody,
} from "../../api/queries/board";
import { membersQuery } from "../../api/queries/members";
import { projectQuery } from "../../api/queries/projects";
import { EmptyState } from "../../components/empty-state";
import { ErrorText } from "../../components/field";
import { Button } from "../../components/ui/button";
import { hoveredBelow, projectedListDrop, projectListDrop } from "../../dnd/list-projection";
import { CloseSprintDialog } from "../backlog/close-sprint-dialog";
import { StartSprintDialog } from "../backlog/start-sprint-dialog";
import { useCloseSprint } from "../backlog/use-close-sprint";
import { useDndAccessibility } from "../dnd/use-dnd-accessibility";
import { FilterBar } from "../filters/filter-bar";
import { useTaskFilter, useTaskMatcher } from "../filters/filter-context";
import { ListView } from "../list/list-view";
import { usePauseLive } from "../live/use-live-project";
import { useCan, useCapabilitiesSettled } from "../permissions/use-can";
import { ProjectHeaderActions } from "../projects/project-header-slot";
import { heldBackParents, useOpenSubtasksWarning } from "../tasks/subtasks";
import { TaskFilters } from "../tasks/task-filters";
import { useTaskParam } from "../tasks/use-task-param";
import { boardCollision } from "./board-collision";
import { BoardColumn } from "./board-column";
import { columnDropId, resolveBoardDrop } from "./board-drop";
import { SprintHeader } from "./sprint-header";
import { TaskCardPreview } from "./task-card";
import { type View, ViewToggle } from "./view-toggle";

const viewKey = (projectId: string) => `sp.view.${projectId}`;
export function BoardPage({ projectId }: { projectId: string }) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const project = useQuery(projectQuery(projectId));
  const workspaceId = project.data?.workspaceId ?? "";
  const can = useCan(workspaceId);
  const settled = useCapabilitiesSettled(workspaceId);
  const board = useQuery(boardQuery(projectId));
  const members = useQuery({ ...membersQuery(workspaceId), enabled: workspaceId !== "" });
  const [view, setViewState] = useState<View>(() =>
    localStorage.getItem(viewKey(projectId)) === "list" ? "list" : "board",
  );
  const needsSprints = can("sprint.start") || can("sprint.close");
  const backlog = useQuery({ ...backlogQuery(projectId), enabled: needsSprints });
  const { openTask } = useTaskParam();
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useTaskFilter();
  const matches = useTaskMatcher(projectId, project.data?.key ?? "");
  const [starting, setStarting] = useState(false);
  const [closing, setClosing] = useState(false);
  const [activeId, setActiveId] = useState<string | null>(null);
  // A refetch mid-drag would make the dragged card jump.
  usePauseLive(activeId !== null);
  const [preview, setPreview] = useState<NonNullable<typeof board.data>["columns"] | null>(null);
  const [targetId, setTargetId] = useState<string | undefined>();
  // The dragged card is gone (task moved or deleted elsewhere, sprint closed): no drag end will come.
  const draggedGone =
    activeId !== null &&
    board.data !== undefined &&
    !board.data.columns.some((column) => column.tasks.some((task) => task.id === activeId));
  useEffect(() => {
    if (!draggedGone) return;
    setActiveId(null);
    setPreview(null);
    setTargetId(undefined);
  }, [draggedGone]);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const key = boardQuery(projectId).queryKey;
  const accessibility = useDndAccessibility(() => {
    const tasks = new Map<string, string>();
    const targets = new Map<string, string>();
    for (const column of board.data?.columns ?? []) {
      targets.set(columnDropId(column.id), column.name);
      for (const task of column.tasks) tasks.set(task.id, task.key);
    }
    return { tasks, targets };
  });
  const warnOpenSubtasks = useOpenSubtasksWarning();
  const move = useMutation({
    mutationFn: async ({
      taskId,
      body,
    }: {
      taskId: string;
      body: MoveBoardBody;
      /** Open subtasks of a parent that enters a done column: warned about once the move is saved. */
      openSubtasks: number;
      /** The board as it was before the drop wrote the move into the cache: restored on failure. */
      previous: BoardData | undefined;
    }) => {
      const { response } = await api.POST("/api/tasks/{taskId}/move-board", {
        params: { path: { taskId } },
        body,
      });
      if (!response.ok) throw new ApiError(response.status);
    },
    onMutate: async ({ taskId, body }) => {
      setError(null);
      await client.cancelQueries({ queryKey: key });
      // A refetch cancelled above restores the data it started from: move again (idempotent).
      client.setQueryData(key, (data) => data && applyBoardMove(data, taskId, body));
    },
    onSuccess: (_data, { openSubtasks }) => warnOpenSubtasks(openSubtasks),
    onError: (_error, { previous }) => {
      if (previous) client.setQueryData(key, previous);
      setError(t("board.moveError"));
    },
    onSettled: () => client.invalidateQueries({ queryKey: ["projects", projectId] }),
  });
  const close = useCloseSprint(projectId, () => setClosing(false));

  if (board.isPending || project.isPending || !settled) return <p>{t("common.loading")}</p>;
  if (board.isLoadingError || project.isLoadingError)
    return <ErrorText>{t("board.loadError")}</ErrorText>;

  const { sprint, columns } = board.data;
  const planned = (backlog.data?.sprints ?? [])
    .filter((s) => s.status === "planned")
    .sort((x, y) => x.number - y.number);
  const next = planned[0];
  const backlogError = needsSprints && backlog.isLoadingError && (
    <ErrorText>{t("board.backlogError")}</ErrorText>
  );
  if (!sprint) {
    return (
      <>
        {backlogError}
        <EmptyState
          icon={KanbanSquare}
          title={t("board.emptyTitle")}
          description={t("board.emptyDescription")}
          action={
            <div className="flex flex-wrap justify-center gap-2">
              {next && can("sprint.start") && (
                <Button type="button" onClick={() => setStarting(true)}>
                  {t("board.startNext", { name: next.name })}
                </Button>
              )}
              <Button variant="outline" asChild>
                <Link to="/p/$projectId/backlog" params={{ projectId }}>
                  {t("board.goBacklog")}
                </Link>
              </Button>
            </div>
          }
        />
        {starting && next && (
          <StartSprintDialog
            sprint={next}
            defaultSprintDays={project.data.defaultSprintDays}
            onDone={async () => setStarting(false)}
            onCancel={() => setStarting(false)}
          />
        )}
      </>
    );
  }

  const names = new Map((members.data ?? []).map((member) => [member.userId, member.name]));
  const disabledIds = new Set((members.data ?? []).filter((m) => m.disabled).map((m) => m.userId));
  const canMoveTask = (task: { authorId: string }) =>
    !move.isPending && can("task.move", { authorId: task.authorId });
  const flat = columns.flatMap((column) => column.tasks);
  const visible = (preview ?? columns).map((column) => ({
    ...column,
    tasks: column.tasks.filter(matches),
  }));
  const dragged = activeId ? flat.find((task) => task.id === activeId) : undefined;
  const visibleTasks = visible.flatMap((column) => column.tasks);
  // Subtasks are cards of their own, but the sprint counts (and the API) are about parents.
  const parents = flat.filter((task) => task.parent === null);
  const doneColumnIds = new Set(columns.filter((c) => c.isDone).map((c) => c.id));
  const openSubtasks = heldBackParents(parents, doneColumnIds);
  const done =
    parents.filter((task) => doneColumnIds.has(task.columnId)).length - openSubtasks.length;

  function setView(next: View) {
    localStorage.setItem(viewKey(projectId), next);
    setViewState(next);
  }
  const containerOf = (id: string) => (id.startsWith("column:") ? id.slice(7) : undefined);
  function clearDrag() {
    setActiveId(null);
    setPreview(null);
    setTargetId(undefined);
  }
  const columnOf = (lists: typeof columns, over: string) => {
    const container = containerOf(over);
    return container !== undefined
      ? lists.find((list) => list.id === container)
      : lists.find((list) => list.tasks.some((task) => task.id === over));
  };
  /**
   * Inside its own column the sortable view moves the card. Once the drag left that column, the
   * preview places it before or after the hovered card, by the half the pointer is over.
   */
  function dragMove(event: DragMoveEvent) {
    const id = String(event.active.id);
    const active = flat.find((task) => task.id === id);
    if (!active || !canMoveTask(active) || !event.over) {
      setTargetId(undefined);
      return;
    }
    const over = String(event.over.id);
    const below = hoveredBelow(event.active, event.over, event.activatorEvent);
    setTargetId(columnOf(preview ?? columns, over)?.id);
    setPreview((current) => {
      const lists = current ?? columns;
      const target = columnOf(lists, over);
      const source = lists.find((list) => list.tasks.some((task) => task.id === id));
      if (!target || (!current && source?.id === target.id)) return current;
      return projectListDrop(lists, id, over, below, containerOf) ?? current;
    });
  }
  function dragEnd(event: DragEndEvent) {
    clearDrag();
    const taskId = String(event.active.id);
    const active = flat.find((task) => task.id === taskId);
    if (!event.over || !active || !canMoveTask(active)) return;
    // Resolve against the full columns: filtered-out neighbours still hold ranks.
    const projected = preview && projectedListDrop(columns, preview, taskId);
    const body = preview
      ? projected &&
        projected.listId !== null && {
          columnId: projected.listId,
          afterTaskId: projected.afterTaskId,
          beforeTaskId: projected.beforeTaskId,
        }
      : resolveBoardDrop(columns, taskId, String(event.over.id));
    if (!body) return;
    // Entering a done column with subtasks still open is allowed, but worth a warning.
    const enters = doneColumnIds.has(body.columnId) && !doneColumnIds.has(active.columnId);
    const previous = client.getQueryData(key);
    // Written in the render that ends the drag: the drop animation lands on the new place
    // instead of flying back to the old one.
    if (previous) client.setQueryData(key, applyBoardMove(previous, taskId, body));
    move.mutate({
      taskId,
      body,
      openSubtasks: enters ? active.subtasks.total - active.subtasks.done : 0,
      previous,
    });
  }

  return (
    <div className="flex flex-col gap-4">
      <ProjectHeaderActions>
        <TaskFilters
          members={(members.data ?? []).map((m) => ({
            id: m.userId,
            name: m.name,
            disabled: m.disabled,
          }))}
          value={filter}
          onChange={setFilter}
        />
        {can("task.create_backlog") && (
          <Button asChild size="sm">
            <Link to="/p/$projectId/backlog" params={{ projectId }} search={{ newTask: true }}>
              {t("backlog.addTask")}
            </Link>
          </Button>
        )}
        <ViewToggle view={view} onChange={setView} />
      </ProjectHeaderActions>
      <SprintHeader
        sprint={sprint}
        canClose={can("sprint.close")}
        closeReady={backlog.isSuccess}
        onClose={() => setClosing(true)}
      />
      {backlogError}
      {error && <ErrorText>{error}</ErrorText>}
      <FilterBar projectId={projectId} workspaceId={workspaceId} />
      {view === "board" ? (
        <DndContext
          sensors={sensors}
          collisionDetection={boardCollision}
          onDragStart={(event) => setActiveId(String(event.active.id))}
          onDragCancel={clearDrag}
          onDragMove={dragMove}
          onDragOver={dragMove}
          accessibility={accessibility}
          onDragEnd={dragEnd}
        >
          <div className="flex min-h-[calc(100dvh-19rem)] gap-3 overflow-x-auto pb-2">
            {visible.map((column) => (
              <BoardColumn
                key={column.id}
                column={column}
                workspaceId={workspaceId}
                targeted={targetId === column.id}
                projected={preview !== null}
                assigneeNames={names}
                canMoveTask={canMoveTask}
                onOpen={openTask}
              />
            ))}
          </div>
          <DragOverlay>
            {dragged && (
              <TaskCardPreview
                task={dragged}
                workspaceId={workspaceId}
                assigneeName={dragged.assigneeId ? names.get(dragged.assigneeId) : undefined}
              />
            )}
          </DragOverlay>
        </DndContext>
      ) : (
        <ListView
          tasks={visibleTasks}
          columns={columns}
          assigneeNames={names}
          disabledAssignees={disabledIds}
          onOpen={openTask}
          filtered={flat.length > 0}
        />
      )}
      {closing && (
        <CloseSprintDialog
          sprintName={sprint.name}
          done={done}
          unfinished={parents.length - done}
          openSubtasks={openSubtasks}
          plannedSprints={planned}
          pending={close.isPending}
          onCancel={() => setClosing(false)}
          onConfirm={(destination) =>
            close.mutate({ sprintId: sprint.id, name: sprint.name, destination })
          }
        />
      )}
    </div>
  );
}
