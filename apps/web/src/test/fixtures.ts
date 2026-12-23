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
