import { useDroppable } from "@dnd-kit/core";
import { SortableContext, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { BacklogSprint, BacklogTask } from "../../api/queries/backlog";
import { sectionDropId } from "./drop-target";

export const sectionButtonClass =
  "rounded border border-neutral-300 bg-white px-2 py-1 text-sm disabled:opacity-40";

function TaskRow({
  task,
  assigneeName,
  canMove,
  selected,
  onToggle,
  onOpen,
}: {
  task: BacklogTask;
  assigneeName?: string;
  canMove: boolean;
  selected: boolean;
  onToggle: (taskId: string) => void;
  onOpen: (taskId: string) => void;
}) {
  const { t } = useTranslation();
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: task.id,
    disabled: !canMove,
  });
  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={`flex items-center gap-2 border-t border-neutral-100 px-3 py-2 text-sm ${
        isDragging ? "opacity-50" : ""
      }`}
    >
      {canMove && (
        <>
          <input
            type="checkbox"
            aria-label={t("backlog.select", { key: task.key })}
            checked={selected}
            onChange={() => onToggle(task.id)}
          />
          <button
            type="button"
            aria-label={t("backlog.dragHandle", { key: task.key })}
            className="cursor-grab text-neutral-400"
            {...attributes}
            {...listeners}
          >
            ⠿
          </button>
        </>
      )}
      <span className="font-mono text-neutral-500">{task.key}</span>
      <button type="button" className="flex-1 text-left" onClick={() => onOpen(task.id)}>
        {task.title}
      </button>
      {task.priority !== "none" && (
        <span className="text-xs text-neutral-600">{t(`backlog.priority.${task.priority}`)}</span>
      )}
      {assigneeName !== undefined && (
        <span className="text-xs text-neutral-600">@{assigneeName}</span>
      )}
    </li>
  );
}

/** A droppable, sortable list of tasks; shared by sprint and backlog sections. */
export function TaskList({
  sectionId,
  tasks,
  assigneeNames,
  canMoveTask,
  selectedIds,
  onToggle,
  onOpen,
  empty,
}: {
  sectionId: string | null;
  tasks: BacklogTask[];
  assigneeNames: Map<string, string>;
  canMoveTask: (task: BacklogTask) => boolean;
  selectedIds: Set<string>;
  onToggle: (taskId: string) => void;
  onOpen: (taskId: string) => void;
  empty: string;
}) {
  const { setNodeRef } = useDroppable({ id: sectionDropId(sectionId) });
  return (
    <SortableContext items={tasks.map((task) => task.id)} strategy={verticalListSortingStrategy}>
      <ul ref={setNodeRef} className="min-h-8">
        {tasks.length === 0 && <li className="px-3 py-2 text-sm text-neutral-500">{empty}</li>}
        {tasks.map((task) => (
          <TaskRow
            key={task.id}
            task={task}
            assigneeName={task.assigneeId ? assigneeNames.get(task.assigneeId) : undefined}
            canMove={canMoveTask(task)}
            selected={selectedIds.has(task.id)}
            onToggle={onToggle}
            onOpen={onOpen}
          />
        ))}
      </ul>
    </SortableContext>
  );
}

export function SectionFrame({
  heading,
  actions,
  children,
}: {
  heading: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="rounded border border-neutral-200 bg-white">
      <header className="flex flex-wrap items-center gap-2 px-3 py-2">
        <div className="flex-1 text-sm">{heading}</div>
        {actions}
      </header>
      {children}
    </section>
  );
}

function formatDay(date: string, locale: string) {
  return new Date(`${date}T00:00:00`).toLocaleDateString(locale, {
    day: "2-digit",
    month: "2-digit",
  });
}

function daysLate(endDate: string | null, today = new Date()) {
  if (!endDate) return 0;
  const end = new Date(`${endDate}T00:00:00`);
  const start = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  return Math.max(0, Math.round((start.getTime() - end.getTime()) / 86_400_000));
}

export function SprintSection({
  sprint,
  assigneeNames,
  canMoveTask,
  canStart,
  canClose,
  canDelete,
  hasActive,
  selectedIds,
  onToggle,
  onOpen,
  onStart,
  onClose,
  onDelete,
}: {
  sprint: BacklogSprint;
  assigneeNames: Map<string, string>;
  canMoveTask: (task: BacklogTask) => boolean;
  canStart: boolean;
  canClose: boolean;
  canDelete: boolean;
  hasActive: boolean;
  selectedIds: Set<string>;
  onToggle: (taskId: string) => void;
  onOpen: (taskId: string) => void;
  onStart: (sprint: BacklogSprint) => void;
  onClose: (sprint: BacklogSprint) => void;
  onDelete: (sprint: BacklogSprint) => void;
}) {
  const { t, i18n } = useTranslation();
  const late = sprint.status === "active" ? daysLate(sprint.endDate) : 0;
  const dates =
    sprint.startDate && sprint.endDate
      ? `${formatDay(sprint.startDate, i18n.language)} → ${formatDay(sprint.endDate, i18n.language)}`
      : null;
  return (
    <SectionFrame
      heading={
        <>
          <span className="font-medium">{sprint.name}</span>
          {` · ${t(`backlog.status.${sprint.status}`)}`}
          {dates && ` · ${dates}`}
          {sprint.goal && ` · « ${sprint.goal} »`}
          {late > 0 && (
            <span className="ml-2 text-red-700">{t("backlog.late", { count: late })}</span>
          )}
          <span className="ml-2 text-neutral-500">
            {t("backlog.count", { done: sprint.counts.done, total: sprint.tasks.length })}
          </span>
        </>
      }
      actions={
        <>
          {sprint.status === "active" && canClose && (
            <button type="button" className={sectionButtonClass} onClick={() => onClose(sprint)}>
              {t("backlog.close")}
            </button>
          )}
          {sprint.status === "planned" && canStart && (
            <button
              type="button"
              className={sectionButtonClass}
              disabled={hasActive}
              onClick={() => onStart(sprint)}
            >
              {t("backlog.start")}
            </button>
          )}
          {sprint.status === "planned" && canDelete && (
            <button type="button" className={sectionButtonClass} onClick={() => onDelete(sprint)}>
              {t("backlog.delete")}
            </button>
          )}
        </>
      }
    >
      <TaskList
        sectionId={sprint.id}
        tasks={sprint.tasks}
        assigneeNames={assigneeNames}
        canMoveTask={canMoveTask}
        selectedIds={selectedIds}
        onToggle={onToggle}
        onOpen={onOpen}
        empty={t("backlog.emptySprint")}
      />
    </SectionFrame>
  );
}
