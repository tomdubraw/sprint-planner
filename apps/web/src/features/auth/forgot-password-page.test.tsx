import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { afterEach, describe, expect, it, vi } from "vitest";
import en from "../../i18n/en-US.json";
import { me } from "../../test/fixtures";
import { renderApp } from "../../test/render";
import { server } from "../../test/setup";

const unauth = () =>
  HttpResponse.json({ error: { code: "UNAUTHENTICATED", message: "x" } }, { status: 401 });

/** An API that knows nobody until the sign-in form is sent, and accepts every reset. */
function resetApi() {
  let signedIn = false;
  server.use(
    http.get("/api/me", () => (signedIn ? HttpResponse.json(me) : unauth())),
    http.get("/api/me/tasks", () => HttpResponse.json([])),
    http.post("/api/auth/request-password-reset", () => HttpResponse.json({ status: true })),
    http.post("/api/auth/reset-password", () => HttpResponse.json({ status: true })),
    http.post("/api/auth/sign-in/email", () => {
      signedIn = true;
      return HttpResponse.json({ ok: true });
    }),
  );
}

/** Asks for an e-mail from the page at `path`, then leaves. */
async function askForEmail(path: string) {
  const { unmount } = await renderApp(path);
  await userEvent.click(await screen.findByRole("button", { name: en.auth.forgot.submit }));
  await screen.findByText(en.auth.forgot.sent);
  unmount();
}

async function signIn(email: string) {
  await userEvent.type(await screen.findByLabelText(en.auth.login.email), email);
  await userEvent.type(screen.getByLabelText(en.auth.login.password), "longenough1");
  await userEvent.click(screen.getByRole("button", { name: en.auth.login.submit }));
}

/** Opens the link of the e-mail, changes the password, then signs in. */
async function resetAndSignIn(email: string) {
  const { router } = await renderApp("/reset-password/tok");
  await userEvent.type(await screen.findByLabelText(en.auth.reset.password), "longenough1");
  await userEvent.type(screen.getByLabelText(en.auth.reset.confirm), "longenough1");
  await userEvent.click(screen.getByRole("button", { name: en.auth.reset.submit }));
  await signIn(email);
  await waitFor(() => expect(router.state.location.pathname).not.toBe("/login"));
  return router;
}

const HOUR = 3_600_000;

describe("forgot password", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("is reached from the login page and keeps the typed e-mail", async () => {
    server.use(http.get("/api/me", unauth));
    const { router } = await renderApp("/login");
    await userEvent.type(await screen.findByLabelText(en.auth.login.email), "a@b.c");
    await userEvent.click(screen.getByRole("link", { name: en.auth.login.forgot }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/forgot-password"));
    expect(await screen.findByLabelText(en.auth.login.email)).toHaveValue("a@b.c");
  });

  it("leads back, once the password is changed, to the page asked for at first", async () => {
    resetApi();
    const first = await renderApp("/my-tasks");
    await userEvent.type(await screen.findByLabelText(en.auth.login.email), "a@b.c");
    await userEvent.click(screen.getByRole("link", { name: en.auth.login.forgot }));
    expect(await screen.findByRole("link", { name: en.auth.forgot.back })).toHaveAttribute(
      "href",
      "/login?redirect=%2Fmy-tasks",
    );
    await userEvent.click(screen.getByRole("button", { name: en.auth.forgot.submit }));
    await screen.findByText(en.auth.forgot.sent);
    first.unmount();

    // The link of the e-mail, in another tab of the same browser.
    const router = await resetAndSignIn("A@b.c");
    expect(router.state.location.href).toBe("/my-tasks");
    // Used once.
    expect(JSON.stringify(localStorage)).not.toContain("my-tasks");
  });

  it("never leads another account to the page asked for by the first", async () => {
    resetApi();
    await askForEmail("/forgot-password?email=a%40b.c&redirect=%2Fmy-tasks");
    const router = await resetAndSignIn("bob@b.c");
    expect(router.state.location.pathname).not.toBe("/my-tasks");
  });

  it("forgets the page of a request abandoned for more than a day", async () => {
    resetApi();
    await askForEmail("/forgot-password?email=a%40b.c&redirect=%2Fmy-tasks");
    vi.setSystemTime(Date.now() + 25 * HOUR);
    const router = await resetAndSignIn("a@b.c");
    expect(router.state.location.pathname).not.toBe("/my-tasks");
  });

  it("ignores and forgets the page when the password was not changed after all", async () => {
    resetApi();
    await askForEmail("/forgot-password?email=a%40b.c&redirect=%2Fmy-tasks");
    const { router } = await renderApp("/login");
    await signIn("a@b.c");
    await waitFor(() => expect(router.state.location.pathname).not.toBe("/login"));
    expect(router.state.location.pathname).not.toBe("/my-tasks");
    expect(JSON.stringify(localStorage)).not.toContain("my-tasks");
  });

  it("keeps a single address in the browser", async () => {
    resetApi();
    await askForEmail("/forgot-password?email=a%40b.c&redirect=%2Fmy-tasks");
    await askForEmail("/forgot-password?email=bob%40b.c&redirect=%2Fmy-tasks");
    expect(JSON.stringify(localStorage)).toContain("bob@b.c");
    expect(JSON.stringify(localStorage)).not.toContain("a@b.c");
  });

  it("still leads to the page asked for when the first link had expired", async () => {
    resetApi();
    await askForEmail("/forgot-password?email=a%40b.c&redirect=%2Fmy-tasks");
    server.use(
      http.post(
        "/api/auth/reset-password",
        () => HttpResponse.json({ code: "INVALID_TOKEN", message: "x" }, { status: 400 }),
        { once: true },
      ),
    );
    // The link lasts an hour.
    vi.setSystemTime(Date.now() + 2 * HOUR);
    const expired = await renderApp("/reset-password/old");
    await userEvent.type(await screen.findByLabelText(en.auth.reset.password), "longenough1");
    await userEvent.type(screen.getByLabelText(en.auth.reset.confirm), "longenough1");
    await userEvent.click(screen.getByRole("button", { name: en.auth.reset.submit }));
    await userEvent.click(await screen.findByRole("link", { name: en.auth.reset.askAgain }));
    await userEvent.type(await screen.findByLabelText(en.auth.login.email), "a@b.c");
    await userEvent.click(screen.getByRole("button", { name: en.auth.forgot.submit }));
    await screen.findByText(en.auth.forgot.sent);
    expired.unmount();

    const router = await resetAndSignIn("a@b.c");
    expect(router.state.location.pathname).toBe("/my-tasks");
  });

  it.each(["null", "{broken"])("signs in when the page kept reads %s", async (kept) => {
    resetApi();
    localStorage.setItem("sp.resetRedirect", kept);
    const router = await resetAndSignIn("a@b.c");
    expect(router.state.location.pathname).not.toBe("/login");
    expect(localStorage.getItem("sp.resetRedirect")).toBeNull();
  });

  it("confirms the request even when the browser cannot remember the page", async () => {
    resetApi();
    await askForEmail("/forgot-password?email=a%40b.c&redirect=%2Fmy-tasks");
    const { unmount } = await renderApp("/forgot-password?email=a%40b.c&redirect=%2Fsettings");
    const submit = await screen.findByRole("button", { name: en.auth.forgot.submit });
    const full = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("full", "QuotaExceededError");
    });
    await userEvent.click(submit);
    expect(await screen.findByText(en.auth.forgot.sent)).toBeInTheDocument();
    expect(full).toHaveBeenCalled();
    full.mockRestore();
    unmount();

    // Nor does it keep the page of the request before.
    const router = await resetAndSignIn("a@b.c");
    expect(router.state.location.pathname).not.toBe("/my-tasks");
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
