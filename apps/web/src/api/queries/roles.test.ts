import { QueryClient } from "@tanstack/react-query";
import { HttpResponse, http } from "msw";
import { describe, expect, it } from "vitest";
import { roleFixture } from "../../test/fixtures";
import { server } from "../../test/setup";
import { ApiError } from "../client";
import { capabilitiesQuery } from "./capabilities";
import { invitationsQuery, membersQuery } from "./members";
import { isStaleDataError, refreshRoleViews, rolesQuery } from "./roles";

describe("isStaleDataError", () => {
  it.each([400, 403, 404])("is true for an API %i", (status) => {
    expect(isStaleDataError(new ApiError(status))).toBe(true);
  });

  it.each([401, 409, 500])("is false for an API %i", (status) => {
    expect(isStaleDataError(new ApiError(status))).toBe(false);
  });

  it("is false for an error that is not an ApiError, whatever its status", () => {
    expect(isStaleDataError(Object.assign(new Error("x"), { status: 404 }))).toBe(false);
    expect(isStaleDataError(undefined)).toBe(false);
  });
});

describe("rolesQuery", () => {
  it("returns the roles of the workspace", async () => {
    server.use(
      http.get("/api/workspaces/w1/roles", () => HttpResponse.json([roleFixture("editor")])),
    );
    expect(await new QueryClient().fetchQuery(rolesQuery("w1"))).toEqual([roleFixture("editor")]);
  });

  it("rejects with the status when the list is refused", async () => {
    server.use(http.get("/api/workspaces/w1/roles", () => HttpResponse.json({}, { status: 403 })));
    const failure = await new QueryClient()
      .fetchQuery({ ...rolesQuery("w1"), retry: false })
      .catch((e) => e);
    expect(failure).toBeInstanceOf(ApiError);
    expect(failure.status).toBe(403);
  });

  it("is cached under its workspace, so leaving the workspace drops it", async () => {
    server.use(http.get("/api/workspaces/w1/roles", () => HttpResponse.json([])));
    const client = new QueryClient();
    await client.fetchQuery(rolesQuery("w1"));
    client.removeQueries({ queryKey: ["workspaces", "w1"] });
    expect(client.getQueryData(rolesQuery("w1").queryKey)).toBeUndefined();
  });
});

describe("refreshRoleViews", () => {
  it("refreshes the role, member, invitation and rights views and the workspace list, nothing else", async () => {
    const client = new QueryClient();
    const keys = [
      rolesQuery("w1").queryKey,
      membersQuery("w1").queryKey,
      invitationsQuery("w1").queryKey,
      capabilitiesQuery("w1").queryKey,
      ["workspaces"],
      // untouched: another workspace, another list of this one, another cache
      rolesQuery("w2").queryKey,
      ["workspaces", "w1", "projects"],
      ["me"],
    ];
    for (const queryKey of keys) client.setQueryData(queryKey, []);
    await refreshRoleViews(client, "w1");
    const invalidated = keys.map((queryKey) => client.getQueryState(queryKey)?.isInvalidated);
    expect(invalidated).toEqual([true, true, true, true, true, false, false, false]);
  });
});
