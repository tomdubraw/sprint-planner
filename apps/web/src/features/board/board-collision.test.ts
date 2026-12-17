import { type CollisionDetection, closestCorners } from "@dnd-kit/core";
import { describe, expect, it } from "vitest";
import { boardCollision } from "./board-collision";

type Args = Parameters<CollisionDetection>[0];

const rect = (left: number, top: number, width: number, height: number) => ({
  left,
  top,
  width,
  height,
  right: left + width,
  bottom: top + height,
});

function args(
  pointer: { x: number; y: number } | null,
  extra: Record<string, ReturnType<typeof rect>> = {},
): Args {
  const rects = new Map(
    Object.entries({
      "task-a": rect(0, 0, 200, 60),
      "column:c1": rect(0, 0, 200, 600),
      "column:c2": rect(220, 0, 200, 600),
      ...extra,
    }),
  );
  return {
    active: {
      id: "task-a",
      data: { current: undefined },
      rect: { current: { initial: null, translated: null } },
    },
    // The dragged card still sits close to its source column's cards.
    collisionRect: rect(150, 100, 200, 60),
    droppableRects: rects,
    droppableContainers: [...rects.keys()].map((id) => ({
      id,
      key: id,
      data: { current: undefined },
      disabled: false,
      node: { current: null },
      rect: { current: rects.get(id) ?? null },
    })),
    pointerCoordinates: pointer,
  } as unknown as Args;
}

const twoCards = { "task-b": rect(220, 0, 200, 60), "task-c": rect(220, 80, 200, 60) };

describe("boardCollision", () => {
  it("targets the empty column under the pointer", () => {
    expect(boardCollision(args({ x: 320, y: 300 }))[0]?.id).toBe("column:c2");
  });

  it("targets a card, not the column, in the gap between two cards", () => {
    const id = boardCollision(args({ x: 320, y: 70 }, twoCards))[0]?.id;
    expect(["task-b", "task-c"]).toContain(id);
  });

  it("targets the column when the pointer is below the last card", () => {
    expect(boardCollision(args({ x: 320, y: 300 }, twoCards))[0]?.id).toBe("column:c2");
  });

  it("falls back to closestCorners without a pointer (keyboard)", () => {
    const keyboard = args(null);
    expect(boardCollision(keyboard)).toEqual(closestCorners(keyboard));
  });
});
