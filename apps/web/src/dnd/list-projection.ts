import type { SortingStrategy } from "@dnd-kit/sortable";

type List = { id: string | null; tasks: { id: string }[] };

/**
 * Lists with the dragged task moved next to the hovered one: after it when `below`, before it
 * otherwise; at the end when a list itself is hovered. Projected against full lists, so
 * filtered-out tasks remain valid rank neighbours. `null` when the task already sits there.
 */
export function projectListDrop<L extends List>(
  lists: L[],
  activeId: string,
  overId: string,
  below: boolean,
  containerOf: (id: string) => string | null | undefined,
): L[] | null {
  if (overId === activeId) return null;
  const task = lists.flatMap((list) => list.tasks).find((item) => item.id === activeId);
  if (!task) return null;
  const containerId = containerOf(overId);
  const target =
    containerId !== undefined
      ? lists.find((list) => list.id === containerId)
      : lists.find((list) => list.tasks.some((item) => item.id === overId));
  if (!target) return null;
  const rest = target.tasks.filter((item) => item.id !== activeId);
  const index =
    containerId !== undefined
      ? rest.length
      : rest.findIndex((item) => item.id === overId) + (below ? 1 : 0);
  if (target.tasks.findIndex((item) => item.id === activeId) === index) return null;
  return lists.map((list) => {
    if (list === target) return { ...list, tasks: rest.toSpliced(index, 0, task) };
    if (!list.tasks.some((item) => item.id === activeId)) return list;
    return { ...list, tasks: list.tasks.filter((item) => item.id !== activeId) };
  });
}

/** Whether the centre of the dragged row is below the middle of the hovered item. */
export function centreBelow(
  active: { rect: { current: { translated: { top: number; height: number } | null } } },
  over: { rect: { top: number; height: number } } | null,
): boolean {
  const dragged = active.rect.current.translated;
  if (!dragged || !over) return false;
  return dragged.top + dragged.height / 2 > over.rect.top + over.rect.height / 2;
}

/**
 * Once a drag left its list, the projected lists are shown as they are: no sortable shift on
 * top of them, so the screen shows exactly where the drop lands.
 */
export const projectedOrder: SortingStrategy = () => null;

/** Resolve the final projection without moving the task a second time. */
export function projectedListDrop(original: List[], projected: List[], activeId: string) {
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
