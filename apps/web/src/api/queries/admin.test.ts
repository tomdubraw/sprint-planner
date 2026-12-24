import { QueryClient } from "@tanstack/react-query";
import { HttpResponse, http } from "msw";
import { describe, expect, it } from "vitest";
import { adminUser, adminWorkspace } from "../../test/fixtures";
import { server } from "../../test/setup";
import { adminUsersQuery, adminWorkspacesQuery, refreshAdminViews } from "./admin";

describe("admin queries", () => {
  it("return the lists the API sends", async () => {
    server.use(
      http.get("/api/admin/workspaces", () => HttpResponse.json([adminWorkspace("w1")])),
      http.get("/api/admin/users", () => HttpResponse.json([adminUser("u1")])),
    );
    const client = new QueryClient();
    expect(await client.fetchQuery(adminWorkspacesQuery)).toEqual([adminWorkspace("w1")]);
    expect(await client.fetchQuery(adminUsersQuery)).toEqual([adminUser("u1")]);
  });

  it("reject with the status when the workspace list is refused", async () => {
    server.use(http.get("/api/admin/workspaces", () => HttpResponse.json({}, { status: 403 })));
    await expect(new QueryClient().fetchQuery(adminWorkspacesQuery)).rejects.toMatchObject({
      status: 403,
    });
  });

  it("reject with the status when the user list is refused", async () => {
    server.use(http.get("/api/admin/users", () => HttpResponse.json({}, { status: 403 })));
    await expect(new QueryClient().fetchQuery(adminUsersQuery)).rejects.toMatchObject({
      status: 403,
    });
  });
});

describe("refreshAdminViews", () => {
  it("refreshes the console lists and the workspace views, nothing else", async () => {
    const client = new QueryClient();
    const keys = [
      adminWorkspacesQuery.queryKey,
      adminUsersQuery.queryKey,
      ["workspaces"],
      ["workspaces", "w1", "members"],
      ["me"],
    ];
    for (const queryKey of keys) client.setQueryData(queryKey, []);
    await refreshAdminViews(client);
    const invalidated = keys.map((queryKey) => client.getQueryState(queryKey)?.isInvalidated);
    expect(invalidated).toEqual([true, true, true, true, false]);
  });
});
