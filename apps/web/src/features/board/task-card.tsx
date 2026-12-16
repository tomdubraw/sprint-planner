import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { useTranslation } from "react-i18next";
import type { BoardTask } from "../../api/queries/board";

export function TaskCard({
  task,
  assigneeName,
  canMove,
  onOpen,
}: {
  task: BoardTask;
  assigneeName?: string;
  canMove: boolean;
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
      className={`flex items-start gap-2 rounded border border-neutral-200 bg-white p-2 text-sm ${
        isDragging ? "opacity-50" : ""
      }`}
    >
      {canMove && (
        <button
          type="button"
          aria-label={t("board.dragHandle", { key: task.key })}
          className="cursor-grab text-neutral-400"
          {...attributes}
          {...listeners}
        >
          ⠿
        </button>
      )}
      <button
        type="button"
        className="flex flex-1 flex-col gap-1 text-left"
        onClick={() => onOpen(task.id)}
      >
        <span className="font-mono text-xs text-neutral-500">{task.key}</span>
        <span>{task.title}</span>
        <span className="flex gap-2 text-xs text-neutral-600">
          {task.priority !== "none" && <span>{t(`task.priority.${task.priority}`)}</span>}
          {assigneeName !== undefined && <span>@{assigneeName}</span>}
        </span>
      </button>
    </li>
  );
}
