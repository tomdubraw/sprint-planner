import { describe, expect, it } from "vitest";
import { hoveredBelow, projectedListDrop, projectListDrop } from "./list-projection";

const original = [
  { id: "source", tasks: [{ id: "a" }, { id: "b" }] },
  { id: "target", tasks: [{ id: "hidden" }, { id: "c" }, { id: "d" }] },
  { id: "empty", tasks: [] },
];
const container = (id: string) => (id.startsWith(":") ? id.slice(1) : undefined);
const ids = (lists: typeof original | null, index: number) =>
  lists?.[index]?.tasks.map((t) => t.id);

describe("projectListDrop", () => {
  it("moves into an empty list", () => {
    const lists = projectListDrop(original, "a", ":empty", false, container);
    expect(ids(lists, 0)).toEqual(["b"]);
    expect(ids(lists, 2)).toEqual(["a"]);
    expect(lists && projectedListDrop(original, lists, "a")).toEqual({ listId: "empty" });
  });
  it("goes before the hovered item in its upper half, between unfiltered neighbours", () => {
    const lists = projectListDrop(original, "a", "c", false, container);
    expect(ids(lists, 1)).toEqual(["hidden", "a", "c", "d"]);
    expect(lists && projectedListDrop(original, lists, "a")).toEqual({
      listId: "target",
      afterTaskId: "hidden",
      beforeTaskId: "c",
    });
  });
  it("goes after the hovered item in its lower half", () => {
    const lists = projectListDrop(original, "a", "c", true, container);
    expect(ids(lists, 1)).toEqual(["hidden", "c", "a", "d"]);
    expect(lists && projectedListDrop(original, lists, "a")).toEqual({
      listId: "target",
      afterTaskId: "c",
      beforeTaskId: "d",
    });
  });
  it("appends over a populated list", () => {
    const lists = projectListDrop(original, "a", ":target", false, container);
    expect(ids(lists, 1)).toEqual(["hidden", "c", "d", "a"]);
  });
  it("changes nothing when the task already sits on that side, or over itself", () => {
    const entered = projectListDrop(original, "a", "c", false, container);
    if (!entered) throw new Error("Expected a projection");
    expect(projectListDrop(entered, "a", "c", false, container)).toBeNull();
    expect(projectListDrop(entered, "a", "hidden", true, container)).toBeNull();
    expect(projectListDrop(entered, "a", "a", true, container)).toBeNull();
    expect(projectListDrop(original, "b", ":source", false, container)).toBeNull();
  });
  it("follows the hovered half within the list it entered, both ways", () => {
    const entered = projectListDrop(original, "a", "c", false, container);
    if (!entered) throw new Error("Expected a projection");
    expect(ids(projectListDrop(entered, "a", "d", true, container), 1)).toEqual([
      "hidden",
      "c",
      "d",
      "a",
    ]);
    expect(ids(projectListDrop(entered, "a", "hidden", false, container), 1)).toEqual([
      "a",
      "hidden",
      "c",
      "d",
    ]);
  });
  it("moves nothing when it returns to where it started", () => {
    const entered = projectListDrop(original, "a", "c", false, container);
    const back = entered && projectListDrop(entered, "a", "b", false, container);
    expect(ids(back, 0)).toEqual(["a", "b"]);
    expect(back && projectedListDrop(original, back, "a")).toBeNull();
  });
});

describe("hoveredBelow", () => {
  // Hovered item spans 100-140 (middle 120). The dragged card is 100 high and was grabbed by a
  // handle 10px below its top (it started at top 0): its centre sits 40px below the pointer.
  const over = { rect: { top: 100, height: 40 } };
  const dragged = (top: number | null) => ({
    rect: {
      current: {
        initial: { top: 0, height: 100 },
        translated: top === null ? null : { top, height: 100 },
      },
    },
  });
  const grab = new MouseEvent("pointerdown", { clientY: 10 });
  it("follows the pointer, not the dragged card's centre", () => {
    // Pointer at 115: upper half, although the card's centre (155) is in the lower half.
    expect(hoveredBelow(dragged(105), over, grab)).toBe(false);
    expect(hoveredBelow(dragged(111), over, grab)).toBe(true);
  });
  it("reads touch coordinates", () => {
    const touch = { touches: [{ clientY: 10 }] } as unknown as Event;
    expect(hoveredBelow(dragged(105), over, touch)).toBe(false);
    expect(hoveredBelow(dragged(111), over, touch)).toBe(true);
  });
  it("falls back to the dragged card's centre for keyboard drags", () => {
    const key = new KeyboardEvent("keydown", { key: " " });
    expect(hoveredBelow(dragged(70), over, key)).toBe(false);
    expect(hoveredBelow(dragged(71), over, key)).toBe(true);
  });
  it("is false without a hovered item or a measured dragged card", () => {
    expect(hoveredBelow(dragged(200), null, grab)).toBe(false);
    expect(hoveredBelow(dragged(null), over, grab)).toBe(false);
  });
});
