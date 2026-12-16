import { describe, expect, it } from "vitest";
import { BUILT_IN_ROLES, PERMISSIONS, validateGrants } from "./index";

describe("BUILT_IN_ROLES", () => {
  it("owner has everything and is not editable", () => {
    for (const p of PERMISSIONS) expect(BUILT_IN_ROLES.owner.grants[p]).toBe("all");
    expect(BUILT_IN_ROLES.owner.editable).toBe(false);
  });
  it("admin has everything but workspace.delete", () => {
    expect(BUILT_IN_ROLES.admin.grants["workspace.delete"]).toBeUndefined();
    expect(Object.keys(BUILT_IN_ROLES.admin.grants)).toHaveLength(PERMISSIONS.length - 1);
  });
  it("editor scopes comment update/delete to own", () => {
    const g = BUILT_IN_ROLES.editor.grants;
    expect(g["comment.update"]).toBe("own");
    expect(g["comment.delete"]).toBe("own");
    expect(g["comment.create"]).toBe("all");
    expect(g["sprint.start"]).toBe("all");
    expect(g["task.delete"]).toBe("all");
    expect(g["label.delete"]).toBe("all");
    expect(g["member.invite"]).toBeUndefined();
    expect(g["project.create"]).toBeUndefined();
  });
  it("reader has nothing", () => {
    expect(BUILT_IN_ROLES.reader.grants).toEqual({});
  });
  it("names and editable flags", () => {
    expect(BUILT_IN_ROLES.owner.name).toBe("Propriétaire");
    expect(BUILT_IN_ROLES.admin.name).toBe("Administrateur");
    expect(BUILT_IN_ROLES.editor.name).toBe("Éditeur");
    expect(BUILT_IN_ROLES.reader.name).toBe("Lecteur");
    expect(
      BUILT_IN_ROLES.admin.editable &&
        BUILT_IN_ROLES.editor.editable &&
        BUILT_IN_ROLES.reader.editable,
    ).toBe(true);
  });
  it("all built-in grants are valid", () => {
    for (const r of Object.values(BUILT_IN_ROLES))
      expect(() => validateGrants(r.grants)).not.toThrow();
  });
});
