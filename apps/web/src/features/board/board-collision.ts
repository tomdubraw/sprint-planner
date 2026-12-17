import {
  type CollisionDetection,
  closestCenter,
  closestCorners,
  pointerWithin,
} from "@dnd-kit/core";
import { COLUMN_PREFIX } from "./board-drop";

/**
 * Pointer drags hit what is under the pointer, so an empty (tall) column is reachable even when
 * the cards of the source column are nearer to the dragged card's corners. When the pointer is on
 * a column rather than a card (a gap between cards), the nearest card of that column wins so the
 * drop lands there; the column itself is kept when it is empty or the pointer is below its last card.
 * Keyboard drags have no pointer coordinates and fall back to `closestCorners`.
 */
export const boardCollision: CollisionDetection = (args) => {
  const underPointer = pointerWithin(args);
  const top = underPointer[0];
  if (!top) return closestCorners(args);
  const column = args.droppableRects.get(top.id);
  if (!String(top.id).startsWith(COLUMN_PREFIX) || !column || !args.pointerCoordinates)
    return underPointer;
  const cards = args.droppableContainers.filter((container) => {
    const rect = args.droppableRects.get(container.id);
    return (
      !String(container.id).startsWith(COLUMN_PREFIX) &&
      container.id !== args.active.id &&
      rect !== undefined &&
      rect.left >= column.left &&
      rect.right <= column.right &&
      rect.top >= column.top &&
      rect.bottom <= column.bottom
    );
  });
  const lastBottom = Math.max(...cards.map((c) => args.droppableRects.get(c.id)?.bottom ?? 0));
  if (cards.length === 0 || args.pointerCoordinates.y > lastBottom) return underPointer;
  return closestCenter({ ...args, droppableContainers: cards });
};
