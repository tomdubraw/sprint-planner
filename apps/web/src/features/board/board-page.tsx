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
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ApiError, api } from "../../api/client";
import { applyBoardMove, boardQuery, type MoveBoardBody } from "../../api/queries/board";
import { membersQuery } from "../../api/queries/members";
import { projectQuery } from "../../api/queries/projects";
import { ErrorText } from "../../components/field";
import { useDndAccessibility } from "../dnd/use-dnd-accessibility";
import { ListView } from "../list/list-view";
import { useCan, useCapabilitiesSettled } from "../permissions/use-can";
import { TaskPanel } from "../tasks/task-panel";
import { BoardColumn } from "./board-column";
import { columnDropId, resolveBoardDrop } from "./board-drop";

type View = "board" | "list";
const viewKey = (projectId: string) => `sp.view.${projectId}`;
const DAY_MS = 86_400_000;

/** Whole days between the end date and today, both as UTC dates; 0 when not past. */
function daysOverdue(endDate: string | null, now = Date.now()) {
  if (!endDate) return 0;
  const today = new Date(now).toISOString().slice(0, 10);
  if (endDate >= today) return 0;
  return Math.round((Date.parse(today) - Date.parse(endDate)) / DAY_MS);
}

function formatDay(date: string, locale: string) {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString(locale, {
    day: "2-digit",
    month: "2-digit",
    timeZone: "UTC",
  });
}

const toggleClass = (active: boolean) =>
  `rounded border px-2 py-1 text-sm ${active ? "border-neutral-900 bg-neutral-900 text-white" : "border-neutral-300 bg-white"}`;

export function BoardPage({ projectId }: { projectId: string }) {
  const { t, i18n } = useTranslation();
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
  const [openTaskId, setOpenTaskId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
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
  const move = useMutation({
    mutationFn: async ({ taskId, body }: { taskId: string; body: MoveBoardBody }) => {
      const { response } = await api.POST("/api/tasks/{taskId}/move-board", {
        params: { path: { taskId } },
        body,
      });
      if (!response.ok) throw new ApiError(response.status);
    },
    onMutate: async ({ taskId, body }) => {
      setError(null);
      await client.cancelQueries({ queryKey: key });
      const previous = client.getQueryData(key);
      if (previous) client.setQueryData(key, applyBoardMove(previous, taskId, body));
      return { previous };
    },
    onError: (_error, _variables, context) => {
      if (context?.previous) client.setQueryData(key, context.previous);
      setError(t("board.moveError"));
    },
    onSettled: () => client.invalidateQueries({ queryKey: ["projects", projectId] }),
  });

  if (board.isPending || project.isPending || !settled) return <p>{t("common.loading")}</p>;
  if (board.isError || project.isError) return <ErrorText>{t("board.loadError")}</ErrorText>;

  const { sprint, columns } = board.data;
  if (!sprint) {
    return (
      <div className="flex flex-col items-start gap-3">
        <p>{t("board.empty")}</p>
        <div className="flex gap-2">
          {can("sprint.start") && (
            <Link
              to="/p/$projectId/backlog"
              params={{ projectId }}
              className="rounded bg-neutral-900 px-3 py-1 text-sm text-white"
            >
              {t("board.startNext")}
            </Link>
          )}
          <Link
            to="/p/$projectId/backlog"
            params={{ projectId }}
            className="rounded border border-neutral-300 px-3 py-1 text-sm"
          >
            {t("board.goBacklog")}
          </Link>
        </div>
      </div>
    );
  }

  const names = new Map((members.data ?? []).map((member) => [member.userId, member.name]));
  const canMoveTask = (task: { authorId: string }) =>
    !move.isPending && can("task.move", { authorId: task.authorId });
  const overdue = daysOverdue(sprint.endDate);
  const dates =
    sprint.startDate && sprint.endDate
      ? `${formatDay(sprint.startDate, i18n.language)} → ${formatDay(sprint.endDate, i18n.language)}`
      : null;
  const flat = columns.flatMap((column) => column.tasks);

  function setView(next: View) {
    localStorage.setItem(viewKey(projectId), next);
    setViewState(next);
  }
  function dragEnd(event: DragEndEvent) {
    const taskId = String(event.active.id);
    const active = flat.find((task) => task.id === taskId);
    if (!event.over || !active || !canMoveTask(active)) return;
    const body = resolveBoardDrop(columns, taskId, String(event.over.id));
    if (body) move.mutate({ taskId, body });
  }

  return (
    <div className="flex flex-col gap-3">
      <header className="flex flex-wrap items-center gap-2">
        <div className="flex-1 text-sm">
          <span className="text-base font-medium">{sprint.name}</span>
          {dates && ` · ${dates}`}
          {sprint.goal && ` · « ${sprint.goal} »`}
          {overdue > 0 && (
            <span className="ml-2 text-red-700">{t("board.overdue", { count: overdue })}</span>
          )}
        </div>
        <div className="flex gap-1">
          <button
            type="button"
            aria-pressed={view === "board"}
            className={toggleClass(view === "board")}
            onClick={() => setView("board")}
          >
            {t("board.viewBoard")}
          </button>
          <button
            type="button"
            aria-pressed={view === "list"}
            className={toggleClass(view === "list")}
            onClick={() => setView("list")}
          >
            {t("board.viewList")}
          </button>
        </div>
      </header>
      {error && <ErrorText>{error}</ErrorText>}
      {view === "board" ? (
        <DndContext
          sensors={sensors}
          collisionDetection={closestCorners}
          accessibility={accessibility}
          onDragEnd={dragEnd}
        >
          <div className="flex gap-3 overflow-x-auto">
            {columns.map((column) => (
              <BoardColumn
                key={column.id}
                column={column}
                assigneeNames={names}
                canMoveTask={canMoveTask}
                onOpen={setOpenTaskId}
              />
            ))}
          </div>
        </DndContext>
      ) : (
        <ListView tasks={flat} columns={columns} assigneeNames={names} onOpen={setOpenTaskId} />
      )}
      {openTaskId && (
        <TaskPanel
          taskId={openTaskId}
          projectId={projectId}
          workspaceId={workspaceId}
          onClose={() => setOpenTaskId(null)}
        />
      )}
    </div>
  );
}
