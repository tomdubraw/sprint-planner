import { describe, expect, it } from "vitest";
import { projectedListDrop, projectListDrop, settleListDrop } from "./list-projection";

const original = [
  { id: "source", tasks: [{ id: "a" }, { id: "b" }] },
  { id: "target", tasks: [{ id: "hidden" }, { id: "c" }, { id: "d" }] },
  { id: "empty", tasks: [] },
];
const container = (id: string) => (id.startsWith(":") ? id.slice(1) : undefined);

describe("projectListDrop", () => {
  it("moves into an empty list", () => {
    const result = projectListDrop(original, "a", ":empty", container);
    expect(result?.lists[2]?.tasks.map((t) => t.id)).toEqual(["a"]);
    expect(result?.drop).toEqual({ listId: "empty" });
  });
  it("inserts above a hovered item using unfiltered adjacent neighbours", () => {
    const result = projectListDrop(original, "a", "c", container);
    expect(result?.lists[1]?.tasks.map((t) => t.id)).toEqual(["hidden", "a", "c", "d"]);
    expect(result?.drop).toEqual({ listId: "target", afterTaskId: "hidden", beforeTaskId: "c" });
    if (!result) throw new Error("Expected projection");
    expect(projectedListDrop(original, result.lists, "a")).toEqual({
      listId: "target",
      afterTaskId: "hidden",
      beforeTaskId: "c",
    });
  });
  it("appends over a populated container", () => {
    const result = projectListDrop(original, "a", ":target", container);
    expect(result?.lists[1]?.tasks.map((t) => t.id)).toEqual(["hidden", "c", "d", "a"]);
    expect(result?.drop).toEqual({ listId: "target" });
  });
  it("can return to the source after a cross-list projection, ending where it started", () => {
    const first = projectListDrop(original, "a", "c", container);
    const back = first && projectListDrop(first.lists, "a", "b", container);
    if (!back) throw new Error("Expected projections");
    expect(settleListDrop(original, back.lists, "a", "a", container)).toBeNull();
  });
  it("can return to the source after a cross-list projection", () => {
    const first = projectListDrop(original, "a", "c", container);
    expect(first).not.toBeNull();
    if (!first) return;
    const back = projectListDrop(first.lists, "a", "b", container);
    expect(back?.lists[0]?.tasks.map((t) => t.id)).toEqual(["a", "b"]);
    if (!back) throw new Error("Expected return projection");
    expect(projectedListDrop(original, back.lists, "a")).toBeNull();
  });
});

describe("settleListDrop", () => {
  // `a` entered the target list above `c`: the sortable view then moves it onto the hovered item.
  const entered = projectListDrop(original, "a", "c", container)?.lists ?? [];

  it("drops after the hovered item it entered above, as the sortable view shows it", () => {
    expect(settleListDrop(original, entered, "a", "c", container)).toEqual({
      listId: "target",
      afterTaskId: "c",
      beforeTaskId: "d",
    });
  });
  it("keeps the projected slot when the dragged item itself is hovered", () => {
    expect(settleListDrop(original, entered, "a", "a", container)).toEqual({
      listId: "target",
      afterTaskId: "hidden",
      beforeTaskId: "c",
    });
  });
  it("moves within the projected list like a sortable list, up and down", () => {
    expect(settleListDrop(original, entered, "a", "d", container)).toEqual({
      listId: "target",
      afterTaskId: "d",
    });
    expect(settleListDrop(original, entered, "a", "hidden", container)).toEqual({
      listId: "target",
      beforeTaskId: "hidden",
    });
  });
  it("appends when released over the list itself", () => {
    expect(settleListDrop(original, entered, "a", ":target", container)).toEqual({
      listId: "target",
      afterTaskId: "d",
    });
  });
});
