import type { QueryClient } from "@tanstack/react-query";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { describe, expect, it } from "vitest";
import en from "../../i18n/en-US.json";
import { renderApp } from "../../test/render";
import { server } from "../../test/setup";

const me = { id: "u1", email: "a@b.c", name: "A", image: null, isSuperAdmin: false };
const unauth = () =>
  HttpResponse.json({ error: { code: "UNAUTHENTICATED", message: "x" } }, { status: 401 });

/** What the account signed in before left behind. */
const previous = { workspaces: ["workspaces"], bell: ["notifications", "list"] };
function visitedBefore(client: QueryClient) {
  client.setQueryData(previous.workspaces, [{ id: "old", name: "Old", roleKey: "admin" }]);
  client.setQueryData(previous.bell, { pages: [], pageParams: [] });
}

describe("accept invitation page", () => {
  it("keeps nothing of the previous account after signing out", async () => {
    let signedOut = false;
    server.use(
      http.get("/api/invitations/tok", () =>
        HttpResponse.json({ workspaceName: "Acme", email: "x@b.c", accountExists: true }),
      ),
      http.get("/api/me", () => (signedOut ? unauth() : HttpResponse.json(me))),
      http.post("/api/auth/sign-out", () => {
        signedOut = true;
        return HttpResponse.json({ success: true });
      }),
    );
    const { queryClient } = await renderApp("/invitations/tok");
    visitedBefore(queryClient);
    await userEvent.click(await screen.findByRole("button", { name: en.header.signOut }));
    expect(await screen.findByLabelText(en.auth.login.password)).toBeInTheDocument();
    expect(queryClient.getQueryData(previous.workspaces)).toBeUndefined();
    expect(queryClient.getQueryData(previous.bell)).toBeUndefined();
  });

  it("reads everything again once accepted", async () => {
    server.use(
      http.get("/api/invitations/tok", () =>
        HttpResponse.json({ workspaceName: "Acme", email: "a@b.c", accountExists: true }),
      ),
      http.get("/api/me", () => HttpResponse.json(me)),
      http.post("/api/invitations/tok/accept", () => HttpResponse.json({ ok: true })),
      http.get("/api/workspaces", () =>
        HttpResponse.json([{ id: "w1", name: "Acme", roleKey: "reader" }]),
      ),
      http.get("/api/workspaces/w1/capabilities", () =>
        HttpResponse.json({ roleKey: "reader", grants: {} }),
      ),
    );
    const { queryClient, router } = await renderApp("/invitations/tok");
    visitedBefore(queryClient);
    await userEvent.click(await screen.findByRole("button", { name: en.invitation.accept }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/w/w1"));
    expect(queryClient.getQueryData(previous.bell)).toBeUndefined();
  });

  it("signed in but refused: says why, and keeps nothing of the previous account", async () => {
    let signedIn = false;
    server.use(
      http.get("/api/invitations/tok", () =>
        HttpResponse.json({ workspaceName: "Acme", email: "a@b.c", accountExists: true }),
      ),
      http.get("/api/me", () => (signedIn ? HttpResponse.json(me) : unauth())),
      http.post("/api/auth/sign-in/email", () => {
        signedIn = true;
        return HttpResponse.json({ ok: true });
      }),
      http.post("/api/invitations/tok/accept", () =>
        HttpResponse.json({ error: { code: "CONFLICT", message: "x" } }, { status: 409 }),
      ),
    );
    const { queryClient } = await renderApp("/invitations/tok");
    visitedBefore(queryClient);
    await userEvent.type(
      await screen.findByLabelText(en.auth.login.password),
      "secret-password{Enter}",
    );
    expect(await screen.findByText(en.invitation.alreadyMember)).toBeInTheDocument();
    expect(
      await screen.findByText(en.invitation.signedInAs.replace("{{email}}", "a@b.c")),
    ).toBeInTheDocument();
    expect(queryClient.getQueryData(previous.workspaces)).toBeUndefined();
    expect(queryClient.getQueryData(previous.bell)).toBeUndefined();
  });
  it("asks for name and password when no account exists, then accepts", async () => {
    let body: unknown;
    server.use(
      http.get("/api/invitations/tok", () =>
        HttpResponse.json({ workspaceName: "Acme", email: "new@b.c", accountExists: false }),
      ),
      http.post("/api/invitations/tok/accept", async ({ request }) => {
        body = await request.json();
        return HttpResponse.json({ ok: true });
      }),
      http.get("/api/me", () => HttpResponse.json(me)),
      http.get("/api/workspaces", () => HttpResponse.json([])),
    );
    const { router } = await renderApp("/invitations/tok");
    await userEvent.type(await screen.findByLabelText(en.invitation.name), "Newbie");
    await userEvent.type(screen.getByLabelText(en.invitation.password), "longenough1");
    await userEvent.click(screen.getByRole("button", { name: en.invitation.accept }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/"));
    expect(body).toEqual({ name: "Newbie", password: "longenough1", locale: "en-US" });
  });

  it("sends the displayed language when accepting", async () => {
    let body: unknown;
    server.use(
      http.get("/api/invitations/tok", () =>
        HttpResponse.json({ workspaceName: "Acme", email: "new@b.c", accountExists: false }),
      ),
      http.post("/api/invitations/tok/accept", async ({ request }) => {
        body = await request.json();
        return HttpResponse.json({ ok: true });
      }),
      http.get("/api/me", () => HttpResponse.json(me)),
    );
    await renderApp("/invitations/tok", "fr-FR");
    await userEvent.type(await screen.findByLabelText("Nom"), "Newbie");
    await userEvent.type(screen.getByLabelText(/^Mot de passe/), "longenough1");
    await userEvent.click(screen.getByRole("button", { name: "Accepter l'invitation" }));
    await waitFor(() => expect(body).toMatchObject({ locale: "fr-FR" }));
  });

  it("offers no forgotten-password link, so the invitation is never left", async () => {
    server.use(
      http.get("/api/invitations/tok", () =>
        HttpResponse.json({ workspaceName: "Acme", email: "a@b.c", accountExists: true }),
      ),
      http.get("/api/me", unauth),
    );
    await renderApp("/invitations/tok");
    await screen.findByLabelText(en.auth.login.password);
    expect(screen.queryByRole("link", { name: en.auth.login.forgot })).not.toBeInTheDocument();
  });

  it("rejects a password shorter than 8 characters without calling the API", async () => {
    server.use(
      http.get("/api/invitations/tok", () =>
        HttpResponse.json({ workspaceName: "Acme", email: "new@b.c", accountExists: false }),
      ),
    );
    await renderApp("/invitations/tok");
    await userEvent.type(await screen.findByLabelText(en.invitation.name), "Newbie");
    await userEvent.type(screen.getByLabelText(en.invitation.password), "short");
    await userEvent.click(screen.getByRole("button", { name: en.invitation.accept }));
    expect(await screen.findByText(en.invitation.passwordTooShort)).toBeInTheDocument();
  });

  it("shows the expired message on 410", async () => {
    server.use(
      http.get("/api/invitations/old", () =>
        HttpResponse.json({ error: { code: "GONE", message: "x" } }, { status: 410 }),
      ),
    );
    await renderApp("/invitations/old");
    expect(await screen.findByText(en.invitation.expired)).toBeInTheDocument();
  });

  it("shows the not-found message on 404", async () => {
    server.use(
      http.get("/api/invitations/nope", () =>
        HttpResponse.json({ error: { code: "NOT_FOUND", message: "x" } }, { status: 404 }),
      ),
    );
    await renderApp("/invitations/nope");
    expect(await screen.findByText(en.invitation.notFound)).toBeInTheDocument();
  });

  it("existing account, signed out: email is read-only, signs in then accepts", async () => {
    let signedIn = false;
    let accepted = false;
    server.use(
      http.get("/api/invitations/tok", () =>
        HttpResponse.json({ workspaceName: "Acme", email: "a@b.c", accountExists: true }),
      ),
      http.get("/api/me", () => (signedIn ? HttpResponse.json(me) : unauth())),
      http.post("/api/auth/sign-in/email", () => {
        signedIn = true;
        return HttpResponse.json({ ok: true });
      }),
      http.post("/api/invitations/tok/accept", () => {
        accepted = true;
        return HttpResponse.json({ ok: true });
      }),
      http.get("/api/workspaces", () => HttpResponse.json([])),
    );
    const { router } = await renderApp("/invitations/tok");
    const email = await screen.findByLabelText(en.auth.login.email);
    expect(email).toHaveValue("a@b.c");
    expect(email).toHaveAttribute("readonly");
    await userEvent.type(screen.getByLabelText(en.auth.login.password), "secret-password");
    await userEvent.click(screen.getByRole("button", { name: en.auth.login.submit }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/"));
    expect(accepted).toBe(true);
  });

  it("existing account, signed in as someone else: 403 shows wrongAccount", async () => {
    server.use(
      http.get("/api/invitations/tok", () =>
        HttpResponse.json({ workspaceName: "Acme", email: "x@b.c", accountExists: true }),
      ),
      http.get("/api/me", () => HttpResponse.json(me)),
      http.post("/api/invitations/tok/accept", () =>
        HttpResponse.json({ error: { code: "FORBIDDEN", message: "x" } }, { status: 403 }),
      ),
    );
    await renderApp("/invitations/tok");
    await userEvent.click(await screen.findByRole("button", { name: en.invitation.accept }));
    expect(await screen.findByText(en.invitation.wrongAccount)).toBeInTheDocument();
  });

  it("signed in as someone else: signing out lets the user continue signed out", async () => {
    let signedOut = false;
    server.use(
      http.get("/api/invitations/tok", () =>
        HttpResponse.json({ workspaceName: "Acme", email: "x@b.c", accountExists: true }),
      ),
      http.get("/api/me", () => (signedOut ? unauth() : HttpResponse.json(me))),
      http.post("/api/auth/sign-out", () => {
        signedOut = true;
        return HttpResponse.json({ success: true });
      }),
    );
    await renderApp("/invitations/tok");
    await userEvent.click(await screen.findByRole("button", { name: en.header.signOut }));
    expect(await screen.findByLabelText(en.auth.login.password)).toBeInTheDocument();
    expect(screen.getByLabelText(en.auth.login.email)).toHaveValue("x@b.c");
    expect(screen.queryByRole("button", { name: en.invitation.accept })).not.toBeInTheDocument();
  });

  it("shows the already-a-member message on 409", async () => {
    server.use(
      http.get("/api/invitations/tok", () =>
        HttpResponse.json({ workspaceName: "Acme", email: "new@b.c", accountExists: false }),
      ),
      http.post("/api/invitations/tok/accept", () =>
        HttpResponse.json(
          { error: { code: "CONFLICT", message: "Already a member" } },
          { status: 409 },
        ),
      ),
    );
    await renderApp("/invitations/tok");
    await userEvent.type(await screen.findByLabelText(en.invitation.name), "Newbie");
    await userEvent.type(screen.getByLabelText(en.invitation.password), "longenough1");
    await userEvent.click(screen.getByRole("button", { name: en.invitation.accept }));
    expect(await screen.findByText(en.invitation.alreadyMember)).toBeInTheDocument();
  });
});
