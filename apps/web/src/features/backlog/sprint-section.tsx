import { EllipsisIcon } from "@animateicons/react/lucide/ellipsis-icon";
import { PlayIcon } from "@animateicons/react/lucide/play-icon";
import { useDroppable } from "@dnd-kit/core";
import { SortableContext, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { ChevronRight, Pencil, Trash2 } from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { BacklogSprint, BacklogTask } from "@/api/queries/backlog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { projectedOrder } from "@/dnd/list-projection";
import { daysOverdue, formatSprintRange } from "@/lib/format-date";
import { useIconHover } from "@/lib/use-icon-hover";
import { cn } from "@/lib/utils";
import { sectionDropId } from "./drop-target";
import { TaskRow } from "./task-row";

/** A droppable, sortable list of tasks; shared by sprint and backlog sections. */
export function TaskList({
  sectionId,
  workspaceId,
  tasks,
  assigneeNames,
  canMoveTask,
  selectedIds,
  onToggle,
  onOpen,
  empty,
  dashed,
  projected,
}: {
  sectionId: string | null;
  workspaceId: string;
  tasks: BacklogTask[];
  assigneeNames: Map<string, string>;
  canMoveTask: (task: BacklogTask) => boolean;
  selectedIds: Set<string>;
  onToggle: (taskId: string) => void;
  onOpen: (taskId: string) => void;
  empty: string;
  /** Empty drop zone look (a sprint with no task at all). */
  dashed: boolean;
  /** The drag left its list: rows are shown in the projected order, without sortable shifts. */
  projected: boolean;
}) {
  const { setNodeRef } = useDroppable({ id: sectionDropId(sectionId) });
  return (
    <SortableContext
      items={tasks.map((task) => task.id)}
      strategy={projected ? projectedOrder : verticalListSortingStrategy}
    >
      <ul ref={setNodeRef} className="min-h-8">
        {tasks.length === 0 && (
          <li
            className={cn(
              "px-3 py-2 text-sm text-muted-foreground",
              dashed && "mx-3 mb-2 rounded-md border border-dashed py-4 text-center",
            )}
          >
            {empty}
          </li>
        )}
        {tasks.map((task) => (
          <TaskRow
            key={task.id}
            task={task}
            workspaceId={workspaceId}
            assigneeName={task.assigneeId ? assigneeNames.get(task.assigneeId) : undefined}
            canMove={canMoveTask(task)}
            selected={selectedIds.has(task.id)}
            selectionActive={selectedIds.size > 0}
            onToggle={onToggle}
            onOpen={onOpen}
          />
        ))}
      </ul>
    </SortableContext>
  );
}

const headerClass = "flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2";

/** Invisible drop target covering a collapsed sprint's header. */
function CollapsedDropZone({ sprintId }: { sprintId: string }) {
  const { setNodeRef } = useDroppable({ id: sectionDropId(sprintId) });
  return <div ref={setNodeRef} aria-hidden className="pointer-events-none absolute inset-0" />;
}

/**
 * dnd-kit keeps one container per id: an expanded sprint is dropped on through its task list,
 * so only a collapsed one registers a drop zone (never both at once). The header itself stays
 * mounted so toggling does not lose the focus of the chevron button.
 */
function SprintHeader({
  sprintId,
  collapsed,
  children,
}: {
  sprintId: string;
  collapsed: boolean;
  children: ReactNode;
}) {
  return (
    <header className={cn(headerClass, "relative")}>
      {children}
      {collapsed && <CollapsedDropZone sprintId={sprintId} />}
    </header>
  );
}

export function SectionFrame({
  label,
  header,
  children,
  targeted,
}: {
  label: string;
  header: ReactNode;
  children?: ReactNode;
  targeted?: boolean;
}) {
  return (
    <section
      aria-label={label}
      className={cn(
        "overflow-hidden rounded-lg border bg-card text-card-foreground",
        targeted && "bg-accent/40 ring-1 ring-primary/50",
      )}
    >
      {header}
      {children}
    </section>
  );
}

export function SprintSection({
  sprint,
  workspaceId,
  targeted,
  projected,
  assigneeNames,
  canMoveTask,
  canStart,
  canClose,
  canEdit,
  canDelete,
  hasActive,
  collapsed,
  selectedIds,
  visibleTasks,
  footer,
  onToggleCollapse,
  onToggle,
  onOpen,
  onStart,
  onClose,
  onEdit,
  onDelete,
}: {
  sprint: BacklogSprint;
  workspaceId: string;
  targeted?: boolean;
  projected: boolean;
  assigneeNames: Map<string, string>;
  canMoveTask: (task: BacklogTask) => boolean;
  canStart: boolean;
  canClose: boolean;
  canEdit: boolean;
  canDelete: boolean;
  hasActive: boolean;
  collapsed: boolean;
  selectedIds: Set<string>;
  /** The sprint's tasks after the header filters. */
  visibleTasks: BacklogTask[];
  footer: ReactNode;
  onToggleCollapse: (sprintId: string) => void;
  onToggle: (taskId: string) => void;
  onOpen: (taskId: string) => void;
  onStart: (sprint: BacklogSprint) => void;
  onClose: (sprint: BacklogSprint) => void;
  onEdit: (sprint: BacklogSprint) => void;
  onDelete: (sprint: BacklogSprint) => void;
}) {
  const { t, i18n } = useTranslation();
  const { ref, triggerProps } = useIconHover();
  const { ref: menuRef, triggerProps: menuProps } = useIconHover();
  const late = sprint.status === "active" ? daysOverdue(sprint.endDate) : 0;
  const range = formatSprintRange(sprint.startDate, sprint.endDate, i18n.language);
  const total = sprint.tasks.length;
  const percent = total === 0 ? 0 : Math.round((sprint.counts.done / total) * 100);
  const showStart = sprint.status === "planned" && canStart;
  const showClose = sprint.status === "active" && canClose;
  const showDelete = sprint.status === "planned" && canDelete;
  const countText = t("backlog.count", { done: sprint.counts.done, total });
  return (
    <SectionFrame
      targeted={targeted}
      label={sprint.name}
      header={
        <SprintHeader sprintId={sprint.id} collapsed={collapsed}>
          <button
            type="button"
            aria-expanded={!collapsed}
            className="flex items-center gap-1.5 rounded-sm text-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring"
            onClick={() => onToggleCollapse(sprint.id)}
          >
            <ChevronRight
              className={cn(
                "size-4 text-muted-foreground transition-transform",
                !collapsed && "rotate-90",
              )}
            />
            {sprint.name}
          </button>
          {range && <span className="text-sm text-muted-foreground">{range}</span>}
          <Badge variant={sprint.status === "active" ? "default" : "secondary"}>
            {t(`backlog.status.${sprint.status}`)}
          </Badge>
          {sprint.goal && (
            <span className="max-w-64 truncate text-sm text-muted-foreground" title={sprint.goal}>
              « {sprint.goal} »
            </span>
          )}
          {late > 0 && (
            <span className="text-sm text-destructive">{t("backlog.late", { count: late })}</span>
          )}
          <div className="ml-auto flex flex-wrap items-center gap-3">
            <span className="whitespace-nowrap text-sm text-muted-foreground">
              {t("backlog.taskCount", { count: total })}
            </span>
            <div className="flex items-center gap-2 whitespace-nowrap text-sm text-muted-foreground">
              <div
                role="progressbar"
                aria-label={countText}
                aria-valuemin={0}
                aria-valuemax={total}
                aria-valuenow={sprint.counts.done}
                className="h-1.5 w-16 overflow-hidden rounded-full bg-muted"
              >
                <div className="h-full bg-primary" style={{ width: `${percent}%` }} />
              </div>
              {countText}
            </div>
            {(showStart || showClose) && (
              <Button
                type="button"
                size="sm"
                disabled={showStart && hasActive}
                onClick={() => (showStart ? onStart(sprint) : onClose(sprint))}
                {...triggerProps}
              >
                {showStart && <PlayIcon ref={ref} size={14} />}
                {showStart ? t("backlog.start") : t("backlog.close")}
              </Button>
            )}
            {(canEdit || showDelete) && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label={t("backlog.sprintMenu", { name: sprint.name })}
                    {...menuProps}
                  >
                    <EllipsisIcon ref={menuRef} size={16} />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  {canEdit && (
                    <DropdownMenuItem onSelect={() => onEdit(sprint)}>
                      <Pencil />
                      {t("backlog.edit")}
                    </DropdownMenuItem>
                  )}
                  {showDelete && (
                    <DropdownMenuItem variant="destructive" onSelect={() => onDelete(sprint)}>
                      <Trash2 />
                      {t("backlog.delete")}
                    </DropdownMenuItem>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </div>
        </SprintHeader>
      }
    >
      {!collapsed && (
        <>
          <TaskList
            sectionId={sprint.id}
            workspaceId={workspaceId}
            tasks={visibleTasks}
            assigneeNames={assigneeNames}
            canMoveTask={canMoveTask}
            selectedIds={selectedIds}
            onToggle={onToggle}
            onOpen={onOpen}
            empty={total === 0 ? t("backlog.emptySprint") : t("backlog.noMatch")}
            dashed={total === 0}
            projected={projected}
          />
          {footer}
        </>
      )}
    </SectionFrame>
  );
}
