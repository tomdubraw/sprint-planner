import { describe, expect, it } from "vitest";
import { projectedListDrop, projectListDrop } from "./list-projection";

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
