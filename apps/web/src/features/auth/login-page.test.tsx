import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { describe, expect, it } from "vitest";
import en from "../../i18n/en-US.json";
import { renderApp } from "../../test/render";
import { server } from "../../test/setup";

const me = { id: "u1", email: "a@b.c", name: "A", image: null, isSuperAdmin: false };

describe("login page", () => {
  it("signs in then lands on the workspace list", async () => {
    let body: unknown;
    server.use(
      http.post("/api/auth/sign-in/email", async ({ request }) => {
        body = await request.json();
        return HttpResponse.json({ ok: true });
      }),
      http.get("/api/me", () => HttpResponse.json(me)),
      http.get("/api/workspaces", () => HttpResponse.json([])),
    );
    const { router } = await renderApp("/login");
    await userEvent.type(await screen.findByLabelText(en.auth.login.email), "a@b.c");
    await userEvent.type(screen.getByLabelText(en.auth.login.password), "secret-password");
    await userEvent.click(screen.getByRole("button", { name: en.auth.login.submit }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/"));
    expect(body).toEqual({ email: "a@b.c", password: "secret-password" });
  });

  it("leaves /login for / when the visitor arrived through the auth guard", async () => {
    let signedIn = false;
    server.use(
      http.post("/api/auth/sign-in/email", () => {
        signedIn = true;
        return HttpResponse.json({ ok: true });
      }),
      http.get("/api/me", () =>
        signedIn
          ? HttpResponse.json(me)
          : HttpResponse.json(
              { error: { code: "UNAUTHENTICATED", message: "x" } },
              { status: 401 },
            ),
      ),
      http.get("/api/workspaces", () => HttpResponse.json([])),
    );
    const { router } = await renderApp("/");
    await waitFor(() => expect(router.state.location.pathname).toBe("/login"));
    await userEvent.type(await screen.findByLabelText(en.auth.login.email), "a@b.c");
    await userEvent.type(screen.getByLabelText(en.auth.login.password), "secret-password");
    await userEvent.click(screen.getByRole("button", { name: en.auth.login.submit }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/"));
    expect(router.state.location.href).toBe("/");
    expect(screen.queryByLabelText(en.auth.login.password)).not.toBeInTheDocument();
  });

  it("shows the translated error on 401", async () => {
    server.use(
      http.post("/api/auth/sign-in/email", () =>
        HttpResponse.json({ code: "INVALID_EMAIL_OR_PASSWORD", message: "x" }, { status: 401 }),
      ),
    );
    const { router } = await renderApp("/login", "fr-FR");
    await userEvent.type(await screen.findByLabelText("E-mail"), "a@b.c");
    await userEvent.type(screen.getByLabelText("Mot de passe"), "wrong-password");
    await userEvent.click(screen.getByRole("button", { name: "Se connecter" }));
    expect(await screen.findByText("E-mail ou mot de passe incorrect.")).toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/login");
  });

  it("tells a disabled account apart from wrong credentials", async () => {
    server.use(
      http.post("/api/auth/sign-in/email", () =>
        HttpResponse.json({ code: "ACCOUNT_DISABLED", message: "x" }, { status: 403 }),
      ),
    );
    const { router } = await renderApp("/login");
    await userEvent.type(await screen.findByLabelText(en.auth.login.email), "a@b.c");
    await userEvent.type(screen.getByLabelText(en.auth.login.password), "secret-password");
    await userEvent.click(screen.getByRole("button", { name: en.auth.login.submit }));
    expect(await screen.findByText(en.auth.login.disabled)).toBeInTheDocument();
    expect(screen.queryByText(en.auth.login.invalid)).not.toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/login");
  });
});
