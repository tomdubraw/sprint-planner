import {
  type CollisionDetection,
  closestCorners,
  pointerWithin,
  type UniqueIdentifier,
} from "@dnd-kit/core";

/**
 * Pointer drags hit what is under the pointer. Between two lists (a header, a gap), the last target
 * stays: the lists change height as the preview moves the row, so the nearest row could be back in
 * the list just left, and the row would go back and forth without the pointer moving.
 * Keyboard drags have no pointer and use `closestCorners`.
 */
export function createBacklogCollision(): CollisionDetection {
  let last: UniqueIdentifier | undefined;
  return (args) => {
    if (!args.pointerCoordinates) return closestCorners(args);
    const underPointer = pointerWithin(args);
    if (underPointer[0]) {
      last = underPointer[0].id;
      return underPointer;
    }
    const kept = args.droppableContainers.find((container) => container.id === last);
    return kept
      ? [{ id: kept.id, data: { droppableContainer: kept, value: 0 } }]
      : closestCorners(args);
  };
}
