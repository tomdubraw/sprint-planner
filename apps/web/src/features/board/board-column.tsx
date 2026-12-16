import { useDroppable } from "@dnd-kit/core";
import { SortableContext, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { useTranslation } from "react-i18next";
import type { BoardColumn as BoardColumnData, BoardTask } from "../../api/queries/board";
import { columnDropId } from "./board-drop";
import { TaskCard } from "./task-card";

export function BoardColumn({
  column,
  assigneeNames,
  canMoveTask,
  onOpen,
}: {
  column: BoardColumnData;
  assigneeNames: Map<string, string>;
  canMoveTask: (task: BoardTask) => boolean;
  onOpen: (taskId: string) => void;
}) {
  const { t } = useTranslation();
  const { setNodeRef } = useDroppable({ id: columnDropId(column.id) });
  return (
    <section className="flex w-64 shrink-0 flex-col gap-2 rounded bg-neutral-100 p-2">
      <h3 className="text-sm font-medium">
        {column.name} <span className="text-neutral-500">({column.tasks.length})</span>
      </h3>
      <SortableContext
        items={column.tasks.map((task) => task.id)}
        strategy={verticalListSortingStrategy}
      >
        <ul ref={setNodeRef} className="flex min-h-12 flex-col gap-2">
          {column.tasks.length === 0 && (
            <li className="text-sm text-neutral-500">{t("board.emptyColumn")}</li>
          )}
          {column.tasks.map((task) => (
            <TaskCard
              key={task.id}
              task={task}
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
