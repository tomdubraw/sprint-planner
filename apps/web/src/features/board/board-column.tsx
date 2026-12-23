import { useDroppable } from "@dnd-kit/core";
import { SortableContext, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { useTranslation } from "react-i18next";
import type { BoardColumn as BoardColumnData, BoardTask } from "@/api/queries/board";
import { projectedOrder } from "@/dnd/list-projection";
import { cn } from "@/lib/utils";
import { columnDropId } from "./board-drop";
import { TaskCard } from "./task-card";

export function BoardColumn({
  column,
  workspaceId,
  targeted,
  projected,
  assigneeNames,
  canMoveTask,
  onOpen,
}: {
  column: BoardColumnData;
  workspaceId: string;
  targeted?: boolean;
  /** The drag left its column: cards are shown in the projected order, without sortable shifts. */
  projected: boolean;
  assigneeNames: Map<string, string>;
  canMoveTask: (task: BoardTask) => boolean;
  onOpen: (taskId: string) => void;
}) {
  const { t } = useTranslation();
  const { setNodeRef } = useDroppable({ id: columnDropId(column.id) });
  return (
    <section
      className={cn(
        "flex min-w-64 flex-1 flex-col gap-2 self-stretch rounded-lg bg-muted/50 p-2",
        targeted && "bg-accent/40 ring-1 ring-primary/50",
      )}
    >
      <h3 className="flex items-center gap-2 px-1 text-sm font-medium">
        {column.name}
        <span className="text-muted-foreground">{column.tasks.length}</span>
      </h3>
      <SortableContext
        items={column.tasks.map((task) => task.id)}
        strategy={projected ? projectedOrder : verticalListSortingStrategy}
      >
        <ul ref={setNodeRef} className="flex min-h-12 flex-1 flex-col gap-2">
          {column.tasks.length === 0 && (
            <li className="px-1 text-sm text-muted-foreground">{t("board.emptyColumn")}</li>
          )}
          {column.tasks.map((task) => (
            <TaskCard
              key={task.id}
              task={task}
              workspaceId={workspaceId}
              assigneeName={task.assigneeId ? assigneeNames.get(task.assigneeId) : undefined}
              canMove={canMoveTask(task)}
              onOpen={onOpen}
            />
          ))}
        </ul>
      </SortableContext>
    </section>
  );
}
