import type { MovePlanBody } from "../../api/queries/backlog";

/** An ordered list of tasks; `id` is the sprint id, or null for the backlog. */
export type Section = { id: string | null; tasks: { id: string }[] };

const SECTION_PREFIX = "section:";

/** Droppable id of a section container (what dnd-kit reports as `over` for an empty section). */
export const sectionDropId = (sprintId: string | null) => `${SECTION_PREFIX}${sprintId ?? ""}`;

/**
 * Translates a dnd-kit drop into a `move-plan` body. `afterTaskId` is the task that must end up
 * just before the moved one, `beforeTaskId` the one just after. `null` when nothing changes.
 */
export function resolveDrop(
  sections: Section[],
  activeTaskId: string,
  overId: string,
): MovePlanBody | null {
  const source = sections.find((s) => s.tasks.some((t) => t.id === activeTaskId));
  if (!source) return null;
  const activeIndex = source.tasks.findIndex((t) => t.id === activeTaskId);

  if (overId.startsWith(SECTION_PREFIX)) {
    const sprintId = overId.slice(SECTION_PREFIX.length) || null;
    const target = sections.find((s) => s.id === sprintId);
    if (!target) return null;
    if (target === source && activeIndex === source.tasks.length - 1) return null;
    return { sprintId };
  }

  if (overId === activeTaskId) return null;
  const target = sections.find((s) => s.tasks.some((t) => t.id === overId));
  if (!target) return null;
  const overIndex = target.tasks.findIndex((t) => t.id === overId);
  const sprintId = target.id;

  if (target !== source || activeIndex > overIndex) {
    const after = target.tasks[overIndex - 1]?.id;
    return {
      sprintId,
      ...(after !== undefined && { afterTaskId: after }),
      beforeTaskId: overId,
    };
  }
  const before = target.tasks[overIndex + 1]?.id;
  return { sprintId, afterTaskId: overId, ...(before !== undefined && { beforeTaskId: before }) };
}
