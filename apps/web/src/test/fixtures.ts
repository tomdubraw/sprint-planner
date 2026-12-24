import { BUILT_IN_ROLES } from "@sp/permissions";
import { HttpResponse, http } from "msw";

export const me = { id: "u1", email: "a@b.c", name: "A", image: null, isSuperAdmin: false };

export function capabilityHandlers(roleKey: "admin" | "editor" | "reader", workspaceId = "w1") {
  return [
    http.get("/api/me", () => HttpResponse.json(me)),
    http.get(`/api/workspaces/${workspaceId}/capabilities`, () =>
      HttpResponse.json({ roleKey, grants: BUILT_IN_ROLES[roleKey].grants }),
    ),
  ];
}

export const project = {
  id: "p1",
  workspaceId: "w1",
  key: "APP",
  name: "App",
  defaultSprintDays: 14,
  archivedAt: null,
};

/** A custom role holding exactly these grants (scope `all` or `own`). */
export function grantHandlers(grants: Record<string, string>, workspaceId = "w1") {
  return [
    http.get("/api/me", () => HttpResponse.json(me)),
    http.get(`/api/workspaces/${workspaceId}/capabilities`, () =>
      HttpResponse.json({ roleKey: "custom", grants }),
    ),
  ];
}

/** A custom role that may only move the tasks it authored. */
export function ownMoveHandlers(workspaceId = "w1") {
  return [
    http.get("/api/me", () => HttpResponse.json(me)),
    http.get(`/api/workspaces/${workspaceId}/capabilities`, () =>
      HttpResponse.json({ roleKey: "custom", grants: { "task.move": "own" } }),
    ),
  ];
}

export type RoleFixture = {
  key: string;
  name: string;
  builtIn: boolean;
  grants: Record<string, "all" | "own">;
  memberCount: number;
  pendingInvitationCount: number;
  canAssign: boolean;
  canEdit: boolean;
};

/** A custom role as `GET /roles` returns it; override any field. */
export function roleFixture(key: string, over: Partial<RoleFixture> = {}): RoleFixture {
  return {
    key,
    name: key,
    builtIn: false,
    grants: {},
    memberCount: 0,
    pendingInvitationCount: 0,
    canAssign: true,
    canEdit: true,
    ...over,
  };
}

/** The four built-in roles, named in French as the API stores them. */
export function builtInRoleFixtures(): RoleFixture[] {
  return (["owner", "admin", "editor", "reader"] as const).map((key) =>
    roleFixture(key, {
      name: BUILT_IN_ROLES[key].name,
      builtIn: true,
      grants: BUILT_IN_ROLES[key].grants as RoleFixture["grants"],
      canAssign: key !== "owner",
      canEdit: key !== "owner",
    }),
  );
}

export const superAdminMe = { ...me, isSuperAdmin: true };

/** An account as `GET /api/admin/users` returns it; override any field. */
export function adminUser(id: string, over: Record<string, unknown> = {}) {
  return {
    id,
    name: id,
    email: `${id}@x.y`,
    isSuperAdmin: false,
    disabled: false,
    createdAt: "2026-12-01T00:00:00.000Z",
    workspaces: [] as { id: string; name: string; roleKey: string; roleName: string }[],
    ...over,
  };
}

/** A workspace as `GET /api/admin/workspaces` returns it; override any field. */
export function adminWorkspace(id: string, over: Record<string, unknown> = {}) {
  return {
    id,
    name: id,
    createdAt: "2026-12-01T00:00:00.000Z",
    memberCount: 1,
    projectCount: 0,
    owner: { userId: "o1", name: "Olive", email: "olive@x.y", disabled: false },
    pendingOwnerEmail: null,
    ...over,
  };
}
