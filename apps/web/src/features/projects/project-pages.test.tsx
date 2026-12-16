import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { describe, expect, it } from "vitest";
import en from "../../i18n/en-US.json";
import { capabilityHandlers, project } from "../../test/fixtures";
import { renderApp } from "../../test/render";
import { server } from "../../test/setup";

describe("workspace page", () => {
  it("lists projects and creates one when allowed", async () => {
    let body: unknown;
    server.use(
      ...capabilityHandlers("admin"),
      http.get("/api/workspaces", () =>
        HttpResponse.json([{ id: "w1", name: "Acme", roleKey: "admin" }]),
      ),
      http.get("/api/workspaces/w1/projects", () => HttpResponse.json([project])),
      http.post("/api/workspaces/w1/projects", async ({ request }) => {
        body = await request.json();
        return HttpResponse.json(project, { status: 201 });
      }),
    );
    await renderApp("/w/w1");
    expect(await screen.findByRole("heading", { name: "Acme" })).toBeInTheDocument();
    const link = await screen.findByRole("link", { name: /APP/ });
    expect(link).toHaveAttribute("href", "/p/p1/backlog");
    expect(screen.getByRole("link", { name: en.projects.membersLink })).toHaveAttribute(
      "href",
      "/w/w1/members",
    );
    await userEvent.type(screen.getByLabelText(en.projects.name), "Beta");
    await userEvent.type(screen.getByLabelText(en.projects.key), "BET");
    await userEvent.click(screen.getByRole("button", { name: en.projects.create }));
    await waitFor(() => expect(body).toEqual({ name: "Beta", key: "BET" }));
  });

  it("hides the create form without project.create", async () => {
    server.use(
      ...capabilityHandlers("reader"),
      http.get("/api/workspaces", () =>
        HttpResponse.json([{ id: "w1", name: "Acme", roleKey: "reader" }]),
      ),
      http.get("/api/workspaces/w1/projects", () => HttpResponse.json([project])),
    );
    await renderApp("/w/w1");
    await screen.findByRole("link", { name: /APP/ });
    expect(screen.queryByLabelText(en.projects.key)).not.toBeInTheDocument();
  });
});

describe("project layout", () => {
  it("renders a translated not-found page on 404", async () => {
    server.use(
      ...capabilityHandlers("reader"),
      http.get("/api/projects/nope", () =>
        HttpResponse.json({ error: { code: "NOT_FOUND", message: "x" } }, { status: 404 }),
      ),
    );
    await renderApp("/p/nope/backlog");
    expect(await screen.findByText(en.common.notFound)).toBeInTheDocument();
  });

  it("keeps a single main landmark when settings is not permitted", async () => {
    server.use(
      ...capabilityHandlers("reader"),
      http.get("/api/projects/p1", () => HttpResponse.json(project)),
    );
    await renderApp("/p/p1/settings");
    expect(await screen.findByText(en.common.notFound)).toBeInTheDocument();
    expect(screen.getAllByRole("main")).toHaveLength(1);
  });

  it("shows the settings tab only with project.update", async () => {
    server.use(
      ...capabilityHandlers("editor"),
      http.get("/api/projects/p1", () => HttpResponse.json(project)),
    );
    await renderApp("/p/p1/backlog");
    expect(await screen.findByRole("link", { name: en.project.tabs.board })).toHaveAttribute(
      "href",
      "/p/p1/board",
    );
    expect(screen.getByRole("link", { name: en.project.tabs.backlog })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: en.project.tabs.settings })).not.toBeInTheDocument();
  });
});
