import type { MovePlanBody } from "../../api/queries/backlog";
import { resolveListDrop } from "../../dnd/list-drop";

/** An ordered list of tasks; `id` is the sprint id, or null for the backlog. */
export type Section = { id: string | null; tasks: { id: string }[] };

const SECTION_PREFIX = "section:";

/** Droppable id of a section container (what dnd-kit reports as `over` for an empty section). */
export const sectionDropId = (sprintId: string | null) => `${SECTION_PREFIX}${sprintId ?? ""}`;

/** Translates a dnd-kit drop into a `move-plan` body; `null` when nothing changes. */
export function resolveDrop(
  sections: Section[],
  activeTaskId: string,
  overId: string,
): MovePlanBody | null {
  const drop = resolveListDrop(sections, activeTaskId, overId, (id) =>
    id.startsWith(SECTION_PREFIX) ? id.slice(SECTION_PREFIX.length) || null : undefined,
  );
  if (!drop) return null;
  const { listId, ...neighbours } = drop;
  return { sprintId: listId, ...neighbours };
}
