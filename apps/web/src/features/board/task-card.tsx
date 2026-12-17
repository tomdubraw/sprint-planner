import { GripVerticalIcon } from "@animateicons/react/lucide/grip-vertical-icon";
import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { CornerLeftUpIcon } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { BoardTask } from "@/api/queries/board";
import { PriorityIcon } from "@/components/task/priority-icon";
import { UserAvatar } from "@/components/user-avatar";
import { formatSprintRange } from "@/lib/format-date";
import { useIconHover } from "@/lib/use-icon-hover";
import { cn } from "@/lib/utils";
import { TaskLabelChips } from "../labels/label-chip";
import { BlockedIndicator } from "../tasks/blocked-indicator";
import { TaskFieldChips } from "../tasks/field-chips";
import { SubtaskCounter } from "../tasks/subtasks";

function CardContent({
  task,
  workspaceId,
  assigneeName,
}: {
  task: BoardTask;
  workspaceId: string;
  assigneeName?: string;
}) {
  const { t, i18n } = useTranslation();
  return (
    <>
      <span className="flex items-center gap-2 font-mono text-xs text-muted-foreground">
        {task.key}
        {task.blocked && <BlockedIndicator />}
        {task.parent && (
          <span className="flex items-center gap-0.5" title={task.parent.title}>
            <CornerLeftUpIcon aria-hidden className="size-3" />
            <span aria-hidden>{task.parent.key}</span>
            <span className="sr-only">{t("subtasks.parentOf", { key: task.parent.key })}</span>
          </span>
        )}
      </span>
      <span className="text-sm leading-snug">{task.title}</span>
      <TaskLabelChips workspaceId={workspaceId} labelIds={task.labelIds} className="flex-wrap" />
      <TaskFieldChips projectId={task.projectId} fieldValues={task.fieldValues} />
      {(task.priority !== "none" ||
        task.assigneeId !== null ||
        task.dueDate ||
        task.subtasks.total > 0) && (
        <span className="flex items-center gap-2">
          <SubtaskCounter counts={task.subtasks} />
          {task.priority !== "none" && <PriorityIcon priority={task.priority} />}
          {task.dueDate && (
            <span className="text-xs text-muted-foreground">
              {formatSprintRange(null, task.dueDate, i18n.language)}
            </span>
          )}
          {task.assigneeId !== null && (
            <UserAvatar name={assigneeName ?? "?"} className="ml-auto" />
          )}
        </span>
      )}
    </>
  );
}

/** What follows the pointer while a card is dragged (the column may clip the original). */
export function TaskCardPreview({
  task,
  workspaceId,
  assigneeName,
}: {
  task: BoardTask;
  workspaceId: string;
  assigneeName?: string;
}) {
  return (
    <div className="flex w-full flex-col gap-2 rounded-lg border bg-card p-3 text-card-foreground shadow-lg">
      <CardContent task={task} workspaceId={workspaceId} assigneeName={assigneeName} />
    </div>
  );
}

export function TaskCard({
  task,
  workspaceId,
  assigneeName,
  canMove,
  onOpen,
}: {
  task: BoardTask;
  workspaceId: string;
  assigneeName?: string;
  canMove: boolean;
  onOpen: (taskId: string) => void;
}) {
  const { t } = useTranslation();
  const grip = useIconHover();
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: task.id,
    disabled: !canMove,
  });
  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={cn(
        "group relative rounded-lg border bg-card text-card-foreground shadow-xs transition-colors hover:border-ring/50",
        isDragging && "opacity-40",
      )}
    >
      <button
        type="button"
        className="flex w-full flex-col gap-2 rounded-lg p-3 text-left outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
        onClick={() => onOpen(task.id)}
      >
        <CardContent task={task} workspaceId={workspaceId} assigneeName={assigneeName} />
      </button>
      {canMove && (
        <button
          type="button"
          aria-label={t("board.dragHandle", { key: task.key })}
          className="absolute top-2 right-2 cursor-grab rounded p-0.5 text-muted-foreground outline-none transition-opacity md:opacity-0 md:group-hover:opacity-100 focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring"
          {...grip.triggerProps}
          {...attributes}
          {...listeners}
        >
          <GripVerticalIcon ref={grip.ref} size={16} />
        </button>
      )}
    </li>
  );
}
