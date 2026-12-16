import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { describe, expect, it } from "vitest";
import en from "../../i18n/en-US.json";
import { renderApp } from "../../test/render";
import { server } from "../../test/setup";

const user = { id: "u1", email: "a@b.c", name: "A", image: null, isSuperAdmin: false };

describe("app header", () => {
  it("switching language persists sp.lang and re-renders", async () => {
    server.use(
      http.get("/api/me", () => HttpResponse.json(user)),
      http.get("/api/workspaces", () => HttpResponse.json([])),
    );
    await renderApp("/");
    await userEvent.selectOptions(await screen.findByLabelText(en.header.language), "fr-FR");
    expect(localStorage.getItem("sp.lang")).toBe("fr-FR");
    expect(await screen.findByRole("button", { name: "Se déconnecter" })).toBeInTheDocument();
  });

  it("sign-out posts then goes to /login", async () => {
    let signedOut = false;
    server.use(
      http.get("/api/me", () =>
        signedOut
          ? HttpResponse.json({ error: { code: "UNAUTHENTICATED", message: "x" } }, { status: 401 })
          : HttpResponse.json(user),
      ),
      http.get("/api/workspaces", () => HttpResponse.json([])),
      http.post("/api/auth/sign-out", () => {
        signedOut = true;
        return HttpResponse.json({ success: true });
      }),
    );
    const { router } = await renderApp("/");
    await userEvent.click(await screen.findByRole("button", { name: en.header.signOut }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/login"));
  });
});
