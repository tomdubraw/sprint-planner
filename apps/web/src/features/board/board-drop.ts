import { resolveListDrop } from "../../dnd/list-drop";

export type BoardColumnTasks = { id: string; tasks: { id: string }[] };
export type BoardDrop = { columnId: string; beforeTaskId?: string; afterTaskId?: string };

export const COLUMN_PREFIX = "column:";

/** Droppable id of a column container (what dnd-kit reports as `over` for an empty column). */
export const columnDropId = (columnId: string) => `${COLUMN_PREFIX}${columnId}`;

/** Translates a dnd-kit drop into a `move-board` body; `null` when nothing changes. */
export function resolveBoardDrop(
  columns: BoardColumnTasks[],
  activeTaskId: string,
  overId: string,
): BoardDrop | null {
  const drop = resolveListDrop(columns, activeTaskId, overId, (id) =>
    id.startsWith(COLUMN_PREFIX) ? id.slice(COLUMN_PREFIX.length) : undefined,
  );
  if (!drop || drop.listId === null) return null;
  const { listId, ...neighbours } = drop;
  return { columnId: listId, ...neighbours };
}
