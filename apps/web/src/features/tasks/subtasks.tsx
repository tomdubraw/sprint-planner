import { useTranslation } from "react-i18next";
import { toast } from "sonner";

/** The `subtasks` counter every board and backlog task carries. */
export type SubtaskCount = { total: number; done: number };

/** A parent task as the board and backlog list it. */
export type CountedTask = {
  key: string;
  columnId: string;
  parent: unknown;
  subtasks: SubtaskCount;
};

/** `2/3` on a parent; nothing on a task that has no subtask. */
export function SubtaskCounter({ counts }: { counts: SubtaskCount }) {
  const { t } = useTranslation();
  if (counts.total === 0) return null;
  return (
    <span
      role="img"
      aria-label={t("subtasks.counter", { count: counts.done, total: counts.total })}
      className="font-mono text-xs text-muted-foreground tabular-nums"
    >
      {counts.done}/{counts.total}
    </span>
  );
}

/**
 * Parents that sit in a done column but still have open subtasks: the API counts them as not
 * done (and carries them over when the sprint closes).
 */
export function heldBackParents(
  tasks: CountedTask[],
  doneColumnIds: ReadonlySet<string>,
): { key: string; open: number }[] {
  return tasks
    .filter(
      (task) =>
        task.parent === null &&
        doneColumnIds.has(task.columnId) &&
        task.subtasks.done < task.subtasks.total,
    )
    .map((task) => ({ key: task.key, open: task.subtasks.total - task.subtasks.done }));
}

/** Warns (the move itself already happened) that a task was marked done with open subtasks. */
export function useOpenSubtasksWarning() {
  const { t } = useTranslation();
  return (open: number) => {
    if (open > 0) toast.warning(t("subtasks.doneWarning", { count: open }));
  };
}
