import type { Db } from "@sp/db";

/** Transaction Drizzle ; module feuille, importable de partout sans cycle. */
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

/** Terminée : dans une colonne « terminé » et toutes ses sous-tâches le sont aussi. */
export function isTaskDone(
  task: { columnId: string },
  columnsById: Map<string, { isDone: boolean }>,
  subtasks: { columnId: string }[] = [],
): boolean {
  return (
    columnsById.get(task.columnId)?.isDone === true &&
    subtasks.every((t) => columnsById.get(t.columnId)?.isDone === true)
  );
}

/** Regroupe les sous-tâches de `rows` par parente (ordre de `rows` conservé). */
export function groupByParent<T extends { id: string; parentId: string | null }>(
  rows: T[],
): Map<string, T[]> {
  const byParent = new Map<string, T[]>();
  for (const t of rows) {
    if (t.parentId !== null) byParent.set(t.parentId, [...(byParent.get(t.parentId) ?? []), t]);
  }
  return byParent;
}
