import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { describe, expect, it } from "vitest";
import en from "../../i18n/en-US.json";
import { renderApp } from "../../test/render";
import { server } from "../../test/setup";

const user = { id: "u1", email: "a@b.c", name: "A", image: null, isSuperAdmin: false };

describe("workspace list", () => {
  it("redirects to /login on 401", async () => {
    server.use(
      http.get("/api/me", () =>
        HttpResponse.json({ error: { code: "UNAUTHENTICATED", message: "x" } }, { status: 401 }),
      ),
    );
    const { router } = await renderApp("/");
    await waitFor(() => expect(router.state.location.pathname).toBe("/login"));
  });

  it("lists workspaces with translated roles; no create form for regular users", async () => {
    server.use(
      http.get("/api/me", () => HttpResponse.json(user)),
      http.get("/api/workspaces", () =>
        HttpResponse.json([{ id: "w1", name: "Acme", roleKey: "editor" }]),
      ),
    );
    await renderApp("/");
    const link = await screen.findByRole("link", { name: /Acme/ });
    expect(link).toHaveAttribute("href", "/w/w1");
    expect(within(link).getByText(en.roles.editor)).toBeInTheDocument();
    expect(screen.queryByLabelText(en.workspaces.ownerEmail)).not.toBeInTheDocument();
  });

  it("super-admin can create a workspace", async () => {
    let body: unknown;
    server.use(
      http.get("/api/me", () => HttpResponse.json({ ...user, isSuperAdmin: true })),
      http.get("/api/workspaces", () => HttpResponse.json([])),
      http.post("/api/workspaces", async ({ request }) => {
        body = await request.json();
        return HttpResponse.json({ id: "w2" }, { status: 201 });
      }),
    );
    await renderApp("/");
    await userEvent.type(await screen.findByLabelText(en.workspaces.name), "Beta");
    await userEvent.type(screen.getByLabelText(en.workspaces.ownerEmail), "o@b.c");
    await userEvent.click(screen.getByRole("button", { name: en.workspaces.create }));
    await waitFor(() => expect(body).toEqual({ name: "Beta", ownerEmail: "o@b.c" }));
  });
});
