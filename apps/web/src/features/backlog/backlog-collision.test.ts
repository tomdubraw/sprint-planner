import type { CollisionDetection } from "@dnd-kit/core";
import { describe, expect, it } from "vitest";
import { createBacklogCollision } from "./backlog-collision";

type Args = Parameters<CollisionDetection>[0];

const rect = (top: number, height: number) => ({
  left: 0,
  top,
  width: 1000,
  height,
  right: 1000,
  bottom: top + height,
});

/** An empty sprint above the backlog; its header and the backlog's are no drop targets. */
const before = {
  "section:s1": rect(200, 54),
  "section:": rect(400, 120),
  a: rect(400, 40),
  b: rect(440, 40),
};
/** The preview put `a` in the sprint: it shrinks to one row and the backlog moves up. */
const after = {
  "section:s1": rect(200, 40),
  a: rect(200, 40),
  "section:": rect(386, 80),
  b: rect(386, 40),
};

function args(rects: Record<string, ReturnType<typeof rect>>, y: number | null): Args {
  return {
    active: { id: "a" },
    collisionRect: rect((y ?? 330) - 10, 40),
    droppableRects: new Map(Object.entries(rects)),
    droppableContainers: Object.entries(rects).map(([id, value]) => ({
      id,
      key: id,
      data: { current: undefined },
      disabled: false,
      node: { current: null },
      rect: { current: value },
    })),
    pointerCoordinates: y === null ? null : { x: 500, y },
  } as unknown as Args;
}

describe("createBacklogCollision", () => {
  it("targets the row under the pointer, or its list where there is no row", () => {
    const collision = createBacklogCollision();
    expect(collision(args(before, 450))[0]?.id).toBe("b");
    expect(collision(args(before, 500))[0]?.id).toBe("section:");
    expect(collision(args(before, 230))[0]?.id).toBe("section:s1");
  });

  it("keeps the target between two lists, whatever row is the nearest", () => {
    const collision = createBacklogCollision();
    collision(args(before, 253));
    // Same pointer: the sprint shrank under it. Another target would undo the move, endlessly.
    expect(collision(args(after, 253)).map((hit) => hit.id)).toEqual(["section:s1"]);
    expect(collision(args(after, 370)).map((hit) => hit.id)).toEqual(["section:s1"]);
    expect(collision(args(after, 390))[0]?.id).toBe("b");
    expect(collision(args(after, 370)).map((hit) => hit.id)).toEqual(["b"]);
  });

  it("falls back to the nearest one when the kept target is gone", () => {
    const collision = createBacklogCollision();
    collision(args(before, 230));
    const { "section:s1": _gone, ...rest } = before;
    expect(collision(args(rest, 330))[0]?.id).toBe("a");
  });

  it("uses the nearest corners with the keyboard", () => {
    expect(createBacklogCollision()(args(before, null))[0]?.id).toBe("a");
  });
});
