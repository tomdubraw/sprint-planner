import { describe, expect, it } from "vitest";
import { BUILT_IN_ROLES, covers, GRANTABLE, PERMISSIONS } from "./index";

describe("covers", () => {
  it("is satisfied by any actor when the target grants nothing", () => {
    expect(covers({}, {})).toBe(true);
    expect(covers({ "task.update": "own" }, {})).toBe(true);
  });

  it("lets `all` cover `own` and `all`", () => {
    expect(covers({ "task.update": "all" }, { "task.update": "own" })).toBe(true);
    expect(covers({ "task.update": "all" }, { "task.update": "all" })).toBe(true);
  });

  it("lets `own` cover `own` but not `all`", () => {
    expect(covers({ "task.update": "own" }, { "task.update": "own" })).toBe(true);
    expect(covers({ "task.update": "own" }, { "task.update": "all" })).toBe(false);
  });

  it("fails when the actor lacks a granted permission", () => {
    expect(covers({ "task.update": "all" }, { "task.delete": "own" })).toBe(false);
    expect(covers({}, { "label.create": "all" })).toBe(false);
  });

  it("orders the built-in roles: owner over admin, admin over admin, not the reverse", () => {
    const { owner, admin } = BUILT_IN_ROLES;
    expect(covers(owner.grants, admin.grants)).toBe(true);
    expect(covers(admin.grants, owner.grants)).toBe(false);
    expect(covers(admin.grants, admin.grants)).toBe(true);
  });
});

describe("GRANTABLE", () => {
  it("is the whole catalog but workspace.delete", () => {
    expect([...GRANTABLE].sort()).toEqual(
      PERMISSIONS.filter((p) => p !== "workspace.delete").sort(),
    );
  });
});
