import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { describe, expect, it } from "vitest";
import en from "../../i18n/en-US.json";
import { renderApp } from "../../test/render";
import { server } from "../../test/setup";

const unauth = () =>
  HttpResponse.json({ error: { code: "UNAUTHENTICATED", message: "x" } }, { status: 401 });

describe("forgot password", () => {
  it("is reached from the login page and keeps the typed e-mail", async () => {
    server.use(http.get("/api/me", unauth));
    const { router } = await renderApp("/login");
    await userEvent.type(await screen.findByLabelText(en.auth.login.email), "a@b.c");
    await userEvent.click(screen.getByRole("link", { name: en.auth.login.forgot }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/forgot-password"));
    expect(await screen.findByLabelText(en.auth.login.email)).toHaveValue("a@b.c");
  });

  it("answers the same way whatever the address", async () => {
    const bodies: unknown[] = [];
    server.use(
      http.post("/api/auth/request-password-reset", async ({ request }) => {
        bodies.push(await request.json());
        return HttpResponse.json({ status: true, message: "x" });
      }),
    );
    await renderApp("/forgot-password");
    await userEvent.type(await screen.findByLabelText(en.auth.login.email), "ghost@b.c");
    await userEvent.click(screen.getByRole("button", { name: en.auth.forgot.submit }));
    const sent = await screen.findByText(en.auth.forgot.sent);
    await waitFor(() => expect(sent).toHaveFocus());
    expect(bodies).toEqual([{ email: "ghost@b.c" }]);
  });

  it("shows an error and keeps the input when the network fails", async () => {
    server.use(http.post("/api/auth/request-password-reset", () => HttpResponse.error()));
    await renderApp("/forgot-password");
    await userEvent.type(await screen.findByLabelText(en.auth.login.email), "a@b.c");
    await userEvent.click(screen.getByRole("button", { name: en.auth.forgot.submit }));
    expect(await screen.findByText(en.common.error)).toBeInTheDocument();
    expect(screen.queryByText(en.auth.forgot.sent)).not.toBeInTheDocument();
    expect(screen.getByLabelText(en.auth.login.email)).toHaveValue("a@b.c");
  });

  it("reports a malformed address", async () => {
    server.use(
      http.post("/api/auth/request-password-reset", () =>
        HttpResponse.json({ code: "INVALID_EMAIL", message: "x" }, { status: 400 }),
      ),
    );
    await renderApp("/forgot-password");
    await userEvent.type(await screen.findByLabelText(en.auth.login.email), "nope");
    await userEvent.click(screen.getByRole("button", { name: en.auth.forgot.submit }));
    expect(await screen.findByText(en.auth.forgot.invalidEmail)).toBeInTheDocument();
    expect(screen.queryByText(en.auth.forgot.sent)).not.toBeInTheDocument();
  });
});
