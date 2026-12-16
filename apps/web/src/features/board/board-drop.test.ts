import { describe, expect, it } from "vitest";
import { columnDropId, resolveBoardDrop } from "./board-drop";

const columns = [
  { id: "todo", tasks: [{ id: "a" }, { id: "b" }, { id: "c" }] },
  { id: "doing", tasks: [{ id: "t1" }, { id: "t2" }] },
  { id: "empty", tasks: [] },
];

describe("resolveBoardDrop", () => {
  it("drops in an empty column with only the column id", () => {
    expect(resolveBoardDrop(columns, "a", columnDropId("empty"))).toEqual({ columnId: "empty" });
  });

  it("drops between two cards of another column with both neighbours", () => {
    expect(resolveBoardDrop(columns, "a", "t2")).toEqual({
      columnId: "doing",
      afterTaskId: "t1",
      beforeTaskId: "t2",
    });
  });

  it("drops on the first card of another column without a predecessor", () => {
    expect(resolveBoardDrop(columns, "a", "t1")).toEqual({ columnId: "doing", beforeTaskId: "t1" });
  });

  it("moving down inside a column goes after the hovered card", () => {
    expect(resolveBoardDrop(columns, "a", "b")).toEqual({
      columnId: "todo",
      afterTaskId: "b",
      beforeTaskId: "c",
    });
    expect(resolveBoardDrop(columns, "a", "c")).toEqual({ columnId: "todo", afterTaskId: "c" });
  });

  it("moving up inside a column goes before the hovered card", () => {
    expect(resolveBoardDrop(columns, "c", "b")).toEqual({
      columnId: "todo",
      afterTaskId: "a",
      beforeTaskId: "b",
    });
  });

  it("drops on another column container", () => {
    expect(resolveBoardDrop(columns, "a", columnDropId("doing"))).toEqual({ columnId: "doing" });
  });

  it("returns null when nothing changes or ids are unknown", () => {
    expect(resolveBoardDrop(columns, "b", "b")).toBeNull();
    expect(resolveBoardDrop(columns, "c", columnDropId("todo"))).toBeNull();
    expect(resolveBoardDrop(columns, "nope", "a")).toBeNull();
    expect(resolveBoardDrop(columns, "a", "nope")).toBeNull();
    expect(resolveBoardDrop(columns, "a", columnDropId("nope"))).toBeNull();
  });
});
