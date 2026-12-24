import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { describe, expect, it } from "vitest";
import en from "../../i18n/en-US.json";
import { me } from "../../test/fixtures";
import { renderApp } from "../../test/render";
import { server } from "../../test/setup";

const unauth = () =>
  HttpResponse.json({ error: { code: "UNAUTHENTICATED", message: "x" } }, { status: 401 });

async function fill(password: string, confirm: string) {
  await userEvent.type(await screen.findByLabelText(en.auth.reset.password), password);
  await userEvent.type(screen.getByLabelText(en.auth.reset.confirm), confirm);
  await userEvent.click(screen.getByRole("button", { name: en.auth.reset.submit }));
}

describe("reset password", () => {
  it("refuses two different entries without calling the API", async () => {
    let called = false;
    server.use(
      http.post("/api/auth/reset-password", () => {
        called = true;
        return HttpResponse.json({ status: true });
      }),
    );
    await renderApp("/reset-password/tok");
    await fill("longenough1", "longenough2");
    expect(await screen.findByText(en.auth.reset.mismatch)).toBeInTheDocument();
    expect(called).toBe(false);
  });

  it("refuses fewer than 8 characters without calling the API", async () => {
    let called = false;
    server.use(
      http.post("/api/auth/reset-password", () => {
        called = true;
        return HttpResponse.json({ status: true });
      }),
    );
    await renderApp("/reset-password/tok");
    await fill("short", "short");
    expect(await screen.findByText(en.invitation.passwordTooShort)).toBeInTheDocument();
    expect(called).toBe(false);
  });

  it("sends the token, then goes to the login page with a confirmation", async () => {
    let body: unknown;
    server.use(
      http.post("/api/auth/reset-password", async ({ request }) => {
        body = await request.json();
        return HttpResponse.json({ status: true });
      }),
      http.get("/api/me", unauth),
    );
    const { router } = await renderApp("/reset-password/tok");
    await fill("longenough1", "longenough1");
    await waitFor(() => expect(router.state.location.pathname).toBe("/login"));
    expect(body).toEqual({ token: "tok", newPassword: "longenough1" });
    expect(await screen.findByText(en.auth.reset.done)).toBeInTheDocument();
  });

  it("works while signed in and drops the cached session data", async () => {
    server.use(
      http.get("/api/me", () => HttpResponse.json(me)),
      http.post("/api/auth/reset-password", () => HttpResponse.json({ status: true })),
    );
    const { router, queryClient } = await renderApp("/reset-password/tok");
    queryClient.setQueryData(["me"], me);
    await fill("longenough1", "longenough1");
    await waitFor(() => expect(router.state.location.pathname).toBe("/login"));
    expect(queryClient.getQueryData(["me"])).toBeUndefined();
  });

  it.each(["INVALID_TOKEN", "USER_NOT_FOUND"])(
    "explains a %s link and offers to ask for a new one",
    async (code) => {
      server.use(
        http.post("/api/auth/reset-password", () =>
          HttpResponse.json({ code, message: "x" }, { status: 400 }),
        ),
      );
      const { router } = await renderApp("/reset-password/old");
      await fill("longenough1", "longenough1");
      expect(await screen.findByText(en.auth.reset.invalidToken)).toBeInTheDocument();
      await userEvent.click(screen.getByRole("link", { name: en.auth.reset.askAgain }));
      await waitFor(() => expect(router.state.location.pathname).toBe("/forgot-password"));
    },
  );

  it("shows a generic error on a network failure and keeps the form", async () => {
    server.use(http.post("/api/auth/reset-password", () => HttpResponse.error()));
    await renderApp("/reset-password/tok");
    await fill("longenough1", "longenough1");
    expect(await screen.findByText(en.common.error)).toBeInTheDocument();
    expect(screen.getByLabelText(en.auth.reset.password)).toHaveValue("longenough1");
  });

  it("replaces the reset URL in the history on success", async () => {
    server.use(
      http.post("/api/auth/reset-password", () => HttpResponse.json({ status: true })),
      http.get("/api/me", unauth),
    );
    const { router } = await renderApp("/reset-password/tok");
    await fill("longenough1", "longenough1");
    await waitFor(() => expect(router.state.location.pathname).toBe("/login"));
    expect(router.history.canGoBack()).toBe(false);
  });

  it("starts with empty fields when another token is opened", async () => {
    const { router } = await renderApp("/reset-password/one");
    await userEvent.type(await screen.findByLabelText(en.auth.reset.password), "longenough1");
    await router.navigate({ to: "/reset-password/$token", params: { token: "two" } });
    await waitFor(() => expect(screen.getByLabelText(en.auth.reset.password)).toHaveValue(""));
  });

  it("moves focus to the explanation of an invalid link", async () => {
    server.use(
      http.post("/api/auth/reset-password", () =>
        HttpResponse.json({ code: "INVALID_TOKEN", message: "x" }, { status: 400 }),
      ),
    );
    await renderApp("/reset-password/old");
    await fill("longenough1", "longenough1");
    const text = await screen.findByText(en.auth.reset.invalidToken);
    await waitFor(() => expect(document.activeElement).toContainElement(text));
  });
});
