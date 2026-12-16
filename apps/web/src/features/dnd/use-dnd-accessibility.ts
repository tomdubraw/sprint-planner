import type { Announcements, DndContextProps } from "@dnd-kit/core";
import { useTranslation } from "react-i18next";

/** Display names for what dnd-kit reports by id: task keys, and drop targets (sprint, backlog, column). */
export type DndNames = { tasks: Map<string, string>; targets: Map<string, string> };

/** Localised dnd-kit screen-reader texts that name tasks by key and targets by name, never by id. */
export function useDndAccessibility(names: () => DndNames): DndContextProps["accessibility"] {
  const { t } = useTranslation();
  const label = (id: string | number, map: Map<string, string>) => map.get(String(id));
  const announcements: Announcements = {
    onDragStart({ active }) {
      const { tasks } = names();
      return t("dnd.pickedUp", { key: label(active.id, tasks) ?? t("dnd.task") });
    },
    onDragOver({ active, over }) {
      const { tasks, targets } = names();
      const key = label(active.id, tasks) ?? t("dnd.task");
      const target = over ? (label(over.id, targets) ?? label(over.id, tasks)) : undefined;
      return target ? t("dnd.movedOver", { key, target }) : undefined;
    },
    onDragEnd({ active, over }) {
      const { tasks, targets } = names();
      const key = label(active.id, tasks) ?? t("dnd.task");
      const target = over ? (label(over.id, targets) ?? label(over.id, tasks)) : undefined;
      return target ? t("dnd.droppedOn", { key, target }) : t("dnd.droppedNowhere", { key });
    },
    onDragCancel({ active }) {
      const { tasks } = names();
      return t("dnd.cancelled", { key: label(active.id, tasks) ?? t("dnd.task") });
    },
  };
  return { screenReaderInstructions: { draggable: t("dnd.instructions") }, announcements };
}
