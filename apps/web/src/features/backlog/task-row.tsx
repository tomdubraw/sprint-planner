import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { GripVertical } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { BacklogTask } from "@/api/queries/backlog";
import { PriorityIcon } from "@/components/task/priority-icon";
import { Checkbox } from "@/components/ui/checkbox";
import { UserAvatar } from "@/components/user-avatar";
import { cn } from "@/lib/utils";
import { TaskLabelChips } from "../labels/label-chip";
import { BlockedIndicator } from "../tasks/blocked-indicator";
import { SubtaskCounter } from "../tasks/subtasks";

/** Priority icon; « none » keeps its width so the keys stay aligned. */
function RowPriority({ priority }: { priority: BacklogTask["priority"] }) {
  return priority === "none" ? (
    <span aria-hidden className="size-4 shrink-0" />
  ) : (
    <PriorityIcon priority={priority} />
  );
}

/** What follows the pointer while a row is dragged (the list itself may clip the original). */
export function TaskRowPreview({
  task,
  assigneeName,
}: {
  task: BacklogTask;
  assigneeName?: string;
}) {
  return (
    <div className="flex h-9 items-center gap-2 rounded-md border bg-card px-3 text-sm text-card-foreground shadow-lg">
      {/* Same leading columns as the row (checkbox, handle): the overlay sits exactly on it. */}
      <span className="size-4 shrink-0" />
      <GripVertical className="size-4 shrink-0 text-muted-foreground" />
      <RowPriority priority={task.priority} />
      <span className="w-16 shrink-0 font-mono text-xs text-muted-foreground">{task.key}</span>
      <span className="min-w-0 flex-1 truncate">{task.title}</span>
      <UserAvatar name={assigneeName} />
    </div>
  );
}

/** Dense sortable row: checkbox and drag handle on hover, priority, key, title, assignee. */
export function TaskRow({
  task,
  workspaceId,
  assigneeName,
  canMove,
  selected,
  selectionActive,
  onToggle,
  onOpen,
}: {
  task: BacklogTask;
  workspaceId: string;
  assigneeName?: string;
  canMove: boolean;
  selected: boolean;
  /** Any task is checked: every checkbox stays visible. */
  selectionActive: boolean;
  onToggle: (taskId: string) => void;
  onOpen: (taskId: string) => void;
}) {
  const { t } = useTranslation();
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: task.id,
    disabled: !canMove,
  });
  const reveal =
    "opacity-0 group-hover:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100 max-md:opacity-100";
  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: the title button inside is the keyboard target.
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={cn(
        "group flex h-9 cursor-pointer items-center gap-2 border-t bg-card px-3 text-sm hover:bg-muted/50",
        selected && "bg-muted/60",
        isDragging && "opacity-40",
      )}
      onClick={() => onOpen(task.id)}
    >
      {canMove ? (
        <>
          {/* biome-ignore lint/a11y/noStaticElementInteractions: only stops the row click. */}
          <span
            className={cn(
              "flex size-4 items-center justify-center",
              selected || selectionActive
                ? ""
                : "opacity-0 focus-within:opacity-100 group-hover:opacity-100 pointer-coarse:opacity-100 max-md:opacity-100",
            )}
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => e.stopPropagation()}
          >
            <Checkbox
              aria-label={t("backlog.select", { key: task.key })}
              checked={selected}
              onCheckedChange={() => onToggle(task.id)}
            />
          </span>
          <button
            type="button"
            aria-label={t("backlog.dragHandle", { key: task.key })}
            className={cn(
              "cursor-grab text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring",
              reveal,
            )}
            onClick={(e) => e.stopPropagation()}
            {...attributes}
            {...listeners}
          >
            <GripVertical className="size-4" />
          </button>
        </>
      ) : (
        <span className="w-10 shrink-0" />
      )}
      <RowPriority priority={task.priority} />
      <span className="w-16 shrink-0 font-mono text-xs text-muted-foreground">{task.key}</span>
      <button
        type="button"
        className="min-w-0 flex-1 truncate text-left outline-none focus-visible:underline"
      >
        {task.title}
      </button>
      {task.blocked && <BlockedIndicator />}
      <TaskLabelChips
        workspaceId={workspaceId}
        labelIds={task.labelIds}
        className="hidden max-w-[40%] overflow-hidden md:flex"
      />
      <SubtaskCounter counts={task.subtasks} />
      <UserAvatar name={assigneeName} />
    </li>
  );
}
