import { describe, expect, it } from "vitest";
import { can, validateGrants } from "./index";

describe("can", () => {
  it("allows 'all' and denies missing grants", () => {
    expect(can({ "task.update": "all" }, "task.update")).toBe(true);
    expect(can({}, "task.update")).toBe(false);
  });

  it("allows 'own' only for the author", () => {
    const g = { "task.update": "own" } as const;
    expect(can(g, "task.update", { actorId: "u1", authorId: "u1" })).toBe(true);
    expect(can(g, "task.update", { actorId: "u1", authorId: "u2" })).toBe(false);
    expect(can(g, "task.update")).toBe(false);
  });

  it("denies a missing grant even on the actor's own resource", () => {
    expect(can({}, "task.update", { actorId: "u1", authorId: "u1" })).toBe(false);
    expect(can({ "task.move": "own" }, "task.update", { actorId: "u1", authorId: "u1" })).toBe(
      false,
    );
  });
});

describe("validateGrants", () => {
  it("rejects 'own' on a non-scopable permission", () => {
    expect(() => validateGrants({ "sprint.start": "own" })).toThrow(/sprint\.start/);
  });
  it("rejects unknown permissions", () => {
    expect(() => validateGrants({ nope: "all" })).toThrow(/nope/);
  });
  it("rejects invalid scopes and non-objects", () => {
    expect(() => validateGrants({ "task.update": "some" })).toThrow(/task\.update/);
    expect(() => validateGrants(null)).toThrow("Grants must be an object");
    expect(() => validateGrants("task.update")).toThrow("Grants must be an object");
    expect(() => validateGrants([])).toThrow("Grants must be an object");
  });
  it("returns valid grants", () => {
    expect(validateGrants({ "task.update": "own" })).toEqual({ "task.update": "own" });
  });
  it("accepts 'own' on every scopable permission", () => {
    const own = {
      "task.update": "own",
      "task.move": "own",
      "task.delete": "own",
      "comment.update": "own",
      "comment.delete": "own",
    };
    expect(validateGrants(own)).toEqual(own);
  });
});
