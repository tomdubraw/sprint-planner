import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { describe, expect, it } from "vitest";
import en from "../../i18n/en-US.json";
import { renderApp } from "../../test/render";
import { server } from "../../test/setup";

const me = { id: "u1", email: "a@b.c", name: "A", image: null, isSuperAdmin: false };

/** An API that knows nobody until the sign-in form is sent. */
function signedOutApi() {
  let signedIn = false;
  server.use(
    http.post("/api/auth/sign-in/email", () => {
      signedIn = true;
      return HttpResponse.json({ ok: true });
    }),
    http.get("/api/me", () =>
      signedIn
        ? HttpResponse.json(me)
        : HttpResponse.json({ error: { code: "UNAUTHENTICATED", message: "x" } }, { status: 401 }),
    ),
    http.get("/api/me/tasks", () => HttpResponse.json([])),
  );
}
async function submitSignIn() {
  await userEvent.type(await screen.findByLabelText(en.auth.login.email), "a@b.c");
  await userEvent.type(screen.getByLabelText(en.auth.login.password), "secret-password");
  await userEvent.click(screen.getByRole("button", { name: en.auth.login.submit }));
}

describe("login page", () => {
  it("comes back to the guarded page with its search", async () => {
    signedOutApi();
    const { router } = await renderApp("/workspaces?create=true");
    await screen.findByLabelText(en.auth.login.email);
    expect(router.state.location.pathname).toBe("/login");
    expect(router.state.location.search).toEqual({ redirect: "/workspaces?create=true" });
    await submitSignIn();
    await waitFor(() => expect(router.state.location.href).toBe("/workspaces?create=true"));
  });

  it("asks for no return to /", async () => {
    signedOutApi();
    const { router } = await renderApp("/");
    await screen.findByLabelText(en.auth.login.email);
    expect(router.state.location.href).toBe("/login");
  });

  it.each(["//host/x", "https://host/x", "/x/..//host", "/login", "42"])(
    "never leaves the site nor stays on the form with redirect=%s",
    async (value) => {
      signedOutApi();
      const { router } = await renderApp(`/login?redirect=${encodeURIComponent(value)}`);
      await submitSignIn();
      await waitFor(() => expect(router.state.location.href).toBe("/"));
    },
  );

  it("still says the password was reset when a return is asked for", async () => {
    signedOutApi();
    const { router } = await renderApp("/login?reset=true&redirect=%2Fmy-tasks");
    expect(await screen.findByText(en.auth.reset.done)).toBeInTheDocument();
    await submitSignIn();
    await waitFor(() => expect(router.state.location.href).toBe("/my-tasks"));
  });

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
