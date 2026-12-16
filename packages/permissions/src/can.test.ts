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
    expect(() => validateGrants(null)).toThrow();
  });
  it("returns valid grants", () => {
    expect(validateGrants({ "task.update": "own" })).toEqual({ "task.update": "own" });
  });
});
