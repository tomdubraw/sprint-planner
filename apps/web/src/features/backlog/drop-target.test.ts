import { describe, expect, it } from "vitest";
import { resolveDrop, type Section, sectionDropId } from "./drop-target";

const sections: Section[] = [
  { id: "s1", tasks: [{ id: "a" }, { id: "b" }, { id: "c" }] },
  { id: "s2", tasks: [{ id: "t1" }, { id: "t2" }] },
  { id: "s3", tasks: [] },
  { id: null, tasks: [{ id: "x" }, { id: "y" }] },
];

describe("resolveDrop", () => {
  it("drops from another section before the hovered task, with its predecessor", () => {
    expect(resolveDrop(sections, "x", "t2")).toEqual({
      sprintId: "s2",
      afterTaskId: "t1",
      beforeTaskId: "t2",
    });
  });

  it("drops on the first task of another section without afterTaskId", () => {
    expect(resolveDrop(sections, "x", "t1")).toStrictEqual({ sprintId: "s2", beforeTaskId: "t1" });
  });

  it("moves the last task of a section onto another section container", () => {
    expect(resolveDrop(sections, "c", sectionDropId("s3"))).toEqual({ sprintId: "s3" });
    expect(resolveDrop(sections, "y", sectionDropId("s1"))).toEqual({ sprintId: "s1" });
  });

  it("moves a task that is not last to the end of its own section via the container", () => {
    expect(resolveDrop(sections, "a", sectionDropId("s1"))).toEqual({ sprintId: "s1" });
  });

  it("drops on an empty section container", () => {
    expect(resolveDrop(sections, "x", sectionDropId("s3"))).toEqual({ sprintId: "s3" });
  });

  it("drops on the backlog container with a null sprint", () => {
    expect(resolveDrop(sections, "a", sectionDropId(null))).toEqual({ sprintId: null });
  });

  it("moving down inside a section inserts after the hovered task", () => {
    expect(resolveDrop(sections, "a", "b")).toEqual({
      sprintId: "s1",
      afterTaskId: "b",
      beforeTaskId: "c",
    });
    expect(resolveDrop(sections, "a", "c")).toStrictEqual({ sprintId: "s1", afterTaskId: "c" });
  });

  it("moving up inside a section inserts before the hovered task", () => {
    expect(resolveDrop(sections, "c", "b")).toEqual({
      sprintId: "s1",
      afterTaskId: "a",
      beforeTaskId: "b",
    });
    expect(resolveDrop(sections, "c", "a")).toStrictEqual({ sprintId: "s1", beforeTaskId: "a" });
  });

  it("returns null when the order would not change", () => {
    expect(resolveDrop(sections, "b", "b")).toBeNull();
    expect(resolveDrop(sections, "c", sectionDropId("s1"))).toBeNull();
  });

  it("returns null for unknown ids", () => {
    expect(resolveDrop(sections, "nope", "a")).toBeNull();
    expect(resolveDrop(sections, "a", "nope")).toBeNull();
    expect(resolveDrop(sections, "a", sectionDropId("nope"))).toBeNull();
  });
});
