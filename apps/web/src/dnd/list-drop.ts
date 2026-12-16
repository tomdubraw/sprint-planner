/** An ordered list of tasks; `id` identifies the list (sprint, column…), null for the backlog. */
export type DropList = { id: string | null; tasks: { id: string }[] };

export type ListDrop = { listId: string | null; afterTaskId?: string; beforeTaskId?: string };

/**
 * Translates a dnd-kit drop into a position. `afterTaskId` is the task that must end up just
 * before the moved one, `beforeTaskId` the one just after. `containerOf` maps an `over` id to the
 * list id when it designates a list container (undefined for a task id). `null` when nothing changes.
 */
export function resolveListDrop(
  lists: DropList[],
  activeTaskId: string,
  overId: string,
  containerOf: (overId: string) => string | null | undefined,
): ListDrop | null {
  const source = lists.find((l) => l.tasks.some((t) => t.id === activeTaskId));
  if (!source) return null;
  const activeIndex = source.tasks.findIndex((t) => t.id === activeTaskId);

  const containerId = containerOf(overId);
  if (containerId !== undefined) {
    const target = lists.find((l) => l.id === containerId);
    if (!target) return null;
    if (target === source && activeIndex === source.tasks.length - 1) return null;
    return { listId: containerId };
  }

  if (overId === activeTaskId) return null;
  const target = lists.find((l) => l.tasks.some((t) => t.id === overId));
  if (!target) return null;
  const overIndex = target.tasks.findIndex((t) => t.id === overId);

  if (target !== source || activeIndex > overIndex) {
    const after = target.tasks[overIndex - 1]?.id;
    return {
      listId: target.id,
      ...(after !== undefined && { afterTaskId: after }),
      beforeTaskId: overId,
    };
  }
  const before = target.tasks[overIndex + 1]?.id;
  return {
    listId: target.id,
    afterTaskId: overId,
    ...(before !== undefined && { beforeTaskId: before }),
  };
}
