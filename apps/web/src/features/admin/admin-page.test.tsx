import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { describe, expect, it } from "vitest";
import en from "../../i18n/en-US.json";
import { adminUser, adminWorkspace, me, superAdminMe } from "../../test/fixtures";
import { renderApp } from "../../test/render";
import { server } from "../../test/setup";

function setup(who: typeof me) {
  const adminCalls: string[] = [];
  server.use(
    http.get("/api/me", () => HttpResponse.json(who)),
    http.get("/api/workspaces", () => HttpResponse.json([])),
    http.get("/api/admin/*", ({ request }) => {
      const { pathname } = new URL(request.url);
      adminCalls.push(pathname);
      return HttpResponse.json(
        pathname.endsWith("/users") ? [adminUser("u1")] : [adminWorkspace("w1")],
      );
    }),
  );
  return adminCalls;
}

describe("administration access", () => {
  it("offers the link to a super-admin only, and it opens the console", async () => {
    setup(superAdminMe);
    await renderApp("/workspaces");
    await userEvent.click(await screen.findByRole("button", { name: en.shell.userMenu }));
    await userEvent.click(await screen.findByRole("menuitem", { name: en.shell.administration }));
    expect(
      await screen.findByRole("heading", { name: en.admin.title, level: 1 }),
    ).toBeInTheDocument();
  });

  it("has no link for another user", async () => {
    setup(me);
    await renderApp("/workspaces");
    await userEvent.click(await screen.findByRole("button", { name: en.shell.userMenu }));
    expect(await screen.findByRole("menuitem", { name: en.header.signOut })).toBeInTheDocument();
    expect(
      screen.queryByRole("menuitem", { name: en.shell.administration }),
    ).not.toBeInTheDocument();
  });

  it("sends another user back to the home page without calling /api/admin", async () => {
    const calls = setup(me);
    const { router } = await renderApp("/admin");
    await waitFor(() => expect(router.state.location.pathname).not.toBe("/admin"));
    expect(await screen.findByRole("heading", { name: en.workspaces.title })).toBeInTheDocument();
    expect(calls).toEqual([]);
  });
});
