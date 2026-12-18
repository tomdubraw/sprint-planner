import { resolveListDrop } from "./list-drop";

/** Project against full lists, so filtered-out tasks remain valid rank neighbours. */
export function projectListDrop<
  T extends { id: string },
  L extends { id: string | null; tasks: T[] },
>(
  lists: L[],
  activeId: string,
  overId: string,
  containerOf: (id: string) => string | null | undefined,
) {
  const drop = resolveListDrop(lists, activeId, overId, containerOf);
  if (!drop) return null;
  const task = lists.flatMap((list) => list.tasks).find((item) => item.id === activeId);
  if (!task) return null;
  const projected = lists.map((list) => {
    if (list.id !== drop.listId && !list.tasks.some((item) => item.id === activeId)) return list;
    const tasks = list.tasks.filter((item) => item.id !== activeId);
    if (list.id === drop.listId) {
      const index = drop.beforeTaskId
        ? tasks.findIndex((item) => item.id === drop.beforeTaskId)
        : tasks.length;
      tasks.splice(index, 0, task);
    }
    return { ...list, tasks };
  });
  return { lists: projected, drop };
}

/**
 * Final position of a drag that crossed lists. Inside its list, the sortable view shows the
 * projection with the task moved onto the hovered item: the drop applies that same move.
 */
export function settleListDrop<L extends { id: string | null; tasks: { id: string }[] }>(
  original: L[],
  projected: L[],
  activeId: string,
  overId: string,
  containerOf: (id: string) => string | null | undefined,
) {
  const settled = projectListDrop(projected, activeId, overId, containerOf)?.lists ?? projected;
  return projectedListDrop(original, settled, activeId);
}

/** Resolve the final projection without moving the task a second time. */
export function projectedListDrop(
  original: { id: string | null; tasks: { id: string }[] }[],
  projected: { id: string | null; tasks: { id: string }[] }[],
  activeId: string,
) {
  const source = original.find((list) => list.tasks.some((task) => task.id === activeId));
  const target = projected.find((list) => list.tasks.some((task) => task.id === activeId));
  if (!source || !target) return null;
  const index = target.tasks.findIndex((task) => task.id === activeId);
  if (source.id === target.id && source.tasks.findIndex((task) => task.id === activeId) === index)
    return null;
  const after = target.tasks[index - 1]?.id;
  const before = target.tasks[index + 1]?.id;
  return {
    listId: target.id,
    ...(after && { afterTaskId: after }),
    ...(before && { beforeTaskId: before }),
  };
}
