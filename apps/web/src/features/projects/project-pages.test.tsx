import { onlineManager } from "@tanstack/react-query";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { beforeEach, describe, expect, it, vi } from "vitest";
import en from "../../i18n/en-US.json";
import { FakeWebSocket } from "../../test/fake-websocket";
import { capabilityHandlers, project } from "../../test/fixtures";
import { renderApp } from "../../test/render";
import { server } from "../../test/setup";
import { suggestKey } from "./create-project-form";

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
    const link = await within(await screen.findByRole("main")).findByRole("link", { name: /APP/ });
    expect(link).toHaveAttribute("href", "/p/p1/backlog");
    await userEvent.click(screen.getByRole("button", { name: en.projects.new }));
    const dialog = await screen.findByRole("dialog");
    await userEvent.type(within(dialog).getByLabelText(en.projects.name), "Beta");
    await userEvent.clear(within(dialog).getByLabelText(en.projects.key));
    await userEvent.type(within(dialog).getByLabelText(en.projects.key), "BET");
    await userEvent.click(within(dialog).getByRole("button", { name: en.projects.create }));
    await waitFor(() => expect(body).toEqual({ name: "Beta", key: "BET" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("suggests a key from the name and stops once the key is edited by hand", async () => {
    server.use(
      ...capabilityHandlers("admin"),
      http.get("/api/workspaces", () =>
        HttpResponse.json([{ id: "w1", name: "Acme", roleKey: "admin" }]),
      ),
      http.get("/api/workspaces/w1/projects", () => HttpResponse.json([project])),
    );
    await renderApp("/w/w1");
    await userEvent.click(await screen.findByRole("button", { name: en.projects.new }));
    const dialog = await screen.findByRole("dialog");
    const name = within(dialog).getByLabelText(en.projects.name);
    const key = within(dialog).getByLabelText(en.projects.key);
    await userEvent.type(name, "Site web");
    expect(key).toHaveValue("SW");
    await userEvent.clear(key);
    await userEvent.type(key, "WEB");
    await userEvent.type(name, " public");
    expect(key).toHaveValue("WEB");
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
    await within(await screen.findByRole("main")).findByRole("link", { name: /APP/ });
    expect(screen.queryByRole("button", { name: en.projects.new })).not.toBeInTheDocument();
  });
});

describe("project layout", () => {
  beforeEach(() => FakeWebSocket.install());

  it("opens the project's live connection, and closes it when leaving the project", async () => {
    server.use(
      ...capabilityHandlers("reader"),
      http.get("/api/projects/p1", () => HttpResponse.json(project)),
    );
    const { router } = await renderApp("/p/p1/settings");
    await screen.findByRole("main");
    expect(FakeWebSocket.last.url).toMatch(/\/api\/projects\/p1\/live$/);
    const socket = FakeWebSocket.last;
    await act(() => router.navigate({ to: "/" }));
    expect(socket.closed).toBe(true);
  });

  it("keeps the page when a background refetch of the project fails", async () => {
    server.use(
      ...capabilityHandlers("reader"),
      http.get("/api/projects/p1", () => HttpResponse.json(project)),
    );
    const { queryClient } = await renderApp("/p/p1/backlog");
    expect(await screen.findByRole("heading", { name: /App/ })).toBeInTheDocument();
    server.use(http.get("/api/projects/p1", () => HttpResponse.json({}, { status: 500 })));
    await act(() => queryClient.invalidateQueries({ queryKey: ["projects", "p1"] }));
    await waitFor(() =>
      expect(queryClient.getQueryState(["projects", "p1"])?.status).toBe("error"),
    );
    expect(screen.getByRole("heading", { name: /App/ })).toBeInTheDocument();
    expect(screen.queryByText(en.common.error)).not.toBeInTheDocument();
  });

  it("sends the visitor to the login screen when the live connection ends with 4401", async () => {
    server.use(
      ...capabilityHandlers("reader"),
      http.get("/api/projects/p1", () => HttpResponse.json(project)),
    );
    await renderApp("/p/p1/backlog");
    await screen.findByRole("heading", { name: /App/ });
    server.use(
      http.get("/api/me", () =>
        HttpResponse.json({ error: { code: "UNAUTHORIZED", message: "x" } }, { status: 401 }),
      ),
    );
    act(() => FakeWebSocket.last.drop(4401));
    expect(await screen.findByRole("button", { name: en.auth.login.submit })).toBeInTheDocument();
  });

  it("leads to the login screen when the live connection is refused and the session is gone", async () => {
    server.use(
      ...capabilityHandlers("reader"),
      http.get("/api/projects/p1", () => HttpResponse.json(project)),
    );
    await renderApp("/p/p1/backlog");
    await screen.findByRole("heading", { name: /App/ });
    server.use(
      http.get("/api/me", () =>
        HttpResponse.json({ error: { code: "UNAUTHORIZED", message: "x" } }, { status: 401 }),
      ),
    );
    act(() => FakeWebSocket.last.drop(1006));
    expect(await screen.findByRole("button", { name: en.auth.login.submit })).toBeInTheDocument();
  });

  it("keeps the screen when the live connection is refused and the API is only down", async () => {
    server.use(
      ...capabilityHandlers("reader"),
      http.get("/api/projects/p1", () => HttpResponse.json(project)),
    );
    const { queryClient } = await renderApp("/p/p1/backlog");
    await screen.findByRole("heading", { name: /App/ });
    server.use(
      http.get("/api/me", () => HttpResponse.json({}, { status: 500 })),
      http.get("/api/projects/p1", () => HttpResponse.json({}, { status: 500 })),
    );
    act(() => FakeWebSocket.last.drop(1006));
    await waitFor(() => expect(queryClient.getQueryState(["me"])?.status).toBe("error"));
    expect(screen.getByRole("heading", { name: /App/ })).toBeInTheDocument();
  });

  it("without a live connection, shows the others' changes and warns only while the API does not answer", async () => {
    let name = "App";
    let status = 200;
    server.use(
      ...capabilityHandlers("reader"),
      http.get("/api/projects/p1", () => HttpResponse.json({ ...project, name }, { status })),
    );
    await renderApp("/p/p1/backlog");
    await screen.findByRole("heading", { name: /App/ });
    act(() => FakeWebSocket.last.open());
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      act(() => FakeWebSocket.last.drop(1006));
      // No later attempt ever opens, as behind a proxy that blocks WebSockets.
      name = "Renamed";
      act(() => vi.advanceTimersByTime(10_000));
      expect(await screen.findByRole("heading", { name: /Renamed/ })).toBeInTheDocument();
      expect(screen.queryByText(en.project.offline)).not.toBeInTheDocument();
      status = 502;
      act(() => vi.advanceTimersByTime(15_000));
      expect(await screen.findByText(en.project.offline)).toBeInTheDocument();
      expect(screen.getByRole("heading", { name: /Renamed/ })).toBeInTheDocument();
      status = 200;
      act(() => vi.advanceTimersByTime(15_000));
      await waitFor(() => expect(screen.queryByText(en.project.offline)).not.toBeInTheDocument());
    } finally {
      vi.useRealTimers();
    }
  });

  it("warns when the browser itself is offline, where reads wait instead of failing", async () => {
    server.use(
      ...capabilityHandlers("reader"),
      http.get("/api/projects/p1", () => HttpResponse.json(project)),
    );
    await renderApp("/p/p1/backlog");
    await screen.findByRole("heading", { name: /App/ });
    act(() => FakeWebSocket.last.open());
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      act(() => FakeWebSocket.last.drop(1006));
      act(() => onlineManager.setOnline(false));
      act(() => vi.advanceTimersByTime(10_000));
      expect(await screen.findByText(en.project.offline)).toBeInTheDocument();
    } finally {
      act(() => onlineManager.setOnline(true));
      vi.useRealTimers();
    }
  });

  it("does not warn for one failed read while the live connection is up", async () => {
    server.use(
      ...capabilityHandlers("reader"),
      http.get("/api/projects/p1", () => HttpResponse.json(project)),
    );
    const { queryClient } = await renderApp("/p/p1/backlog");
    await screen.findByRole("heading", { name: /App/ });
    act(() => FakeWebSocket.last.open());
    server.use(http.get("/api/projects/p1", () => HttpResponse.json({}, { status: 500 })));
    await act(() => queryClient.invalidateQueries({ queryKey: ["projects", "p1"] }));
    await waitFor(() =>
      expect(queryClient.getQueryState(["projects", "p1"])?.status).toBe("error"),
    );
    expect(screen.queryByText(en.project.offline)).not.toBeInTheDocument();
  });

  it("opens no live connection for a project that is not found", async () => {
    server.use(
      ...capabilityHandlers("reader"),
      http.get("/api/projects/nope", () =>
        HttpResponse.json({ error: { code: "NOT_FOUND", message: "x" } }, { status: 404 }),
      ),
    );
    await renderApp("/p/nope/backlog");
    expect(await screen.findByText(en.common.notFound)).toBeInTheDocument();
    expect(FakeWebSocket.instances).toHaveLength(0);
  });

  it("shows not-found when a refetch finds the project gone, data or not", async () => {
    server.use(
      ...capabilityHandlers("reader"),
      http.get("/api/projects/p1", () => HttpResponse.json(project)),
    );
    const { queryClient } = await renderApp("/p/p1/backlog");
    await screen.findByRole("heading", { name: /App/ });
    server.use(
      http.get("/api/projects/p1", () =>
        HttpResponse.json({ error: { code: "NOT_FOUND", message: "x" } }, { status: 404 }),
      ),
    );
    await act(() => queryClient.invalidateQueries({ queryKey: ["projects", "p1"] }));
    expect(await screen.findByText(en.common.notFound)).toBeInTheDocument();
  });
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

describe("suggestKey", () => {
  it("always gives 2 to 5 uppercase letters", () => {
    expect(suggestKey("Site web")).toBe("SW");
    expect(suggestKey("Interne")).toBe("INT");
    expect(suggestKey("Équipe produit très long nom ici")).toBe("EPTLN");
    expect(suggestKey("2026 12")).toBe("PRJ");
    expect(suggestKey("a")).toBe("PRJ");
    expect(suggestKey("")).toBe("");
    expect(suggestKey("  ")).toBe("");
  });
});

describe("task panel driven by ?taskId=", () => {
  const task = {
    id: "t1",
    projectId: "p1",
    key: "APP-1",
    number: 1,
    title: "Export PDF",
    description: null,
    columnId: "c1",
    priority: "high",
    assigneeId: null,
    authorId: "u1",
    sprintId: null,
    planRank: "a",
    boardRank: "a",
    startDate: null,
    dueDate: null,
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-01T00:00:00.000Z",
    parent: null,
    subtasks: [],
    relations: [],
    labelIds: [] as string[],
  };

  function setup(taskStatus = 200) {
    server.use(
      ...capabilityHandlers("admin"),
      http.get("/api/workspaces", () =>
        HttpResponse.json([{ id: "w1", name: "Acme", roleKey: "admin" }]),
      ),
      http.get("/api/workspaces/w1/projects", () => HttpResponse.json([project])),
      http.get("/api/projects/p1", () => HttpResponse.json(project)),
      http.get("/api/projects/p1/backlog", () =>
        HttpResponse.json({ sprints: [], backlog: { tasks: [] }, closedSprints: [] }),
      ),
      http.get("/api/projects/p1/columns", () =>
        HttpResponse.json([
          { id: "c1", projectId: "p1", name: "To do", isDone: false, position: 0 },
        ]),
      ),
      http.get("/api/workspaces/w1/members", () => HttpResponse.json([])),
      http.get("/api/tasks/:id/comments", () => HttpResponse.json([])),
      http.get("/api/tasks/:id", () =>
        taskStatus === 200
          ? HttpResponse.json(task)
          : HttpResponse.json(
              { error: { code: "NOT_FOUND", message: "x" } },
              { status: taskStatus },
            ),
      ),
    );
  }

  it("shows the panel of the task in the URL and closing removes taskId", async () => {
    setup();
    const { router } = await renderApp("/p/p1/backlog?taskId=t1");
    expect(await screen.findByLabelText(en.task.title)).toHaveValue("Export PDF");
    await userEvent.click(screen.getByRole("button", { name: en.task.close }));
    await waitFor(() => expect(router.state.location.search).not.toHaveProperty("taskId"));
    expect(screen.queryByLabelText(en.task.title)).not.toBeInTheDocument();
  });

  it("closes the panel with a message when the task belongs to another project", async () => {
    setup();
    server.use(http.get("/api/tasks/t1", () => HttpResponse.json({ ...task, projectId: "other" })));
    const { router } = await renderApp("/p/p1/backlog?taskId=t1");
    expect(await screen.findByText(en.task.gone)).toBeInTheDocument();
    await waitFor(() => expect(router.state.location.search).not.toHaveProperty("taskId"));
    expect(screen.queryByLabelText(en.task.title)).not.toBeInTheDocument();
  });

  it("opens a moved task whose old project is still cached, and shows nothing until it is read", async () => {
    setup();
    const { router, queryClient } = await renderApp("/p/p1/backlog");
    await screen.findByRole("heading", { name: /App/ });
    queryClient.setQueryData(["tasks", "t1"], { ...task, projectId: "old", title: "Stale" });
    let answer = () => {};
    const held = new Promise<void>((resolve) => {
      answer = resolve;
    });
    server.use(
      http.get("/api/tasks/t1", async () => {
        await held;
        return HttpResponse.json(task);
      }),
    );
    await act(() => router.navigate({ to: ".", search: { taskId: "t1" } }));
    await waitFor(() =>
      expect(queryClient.getQueryState(["tasks", "t1"])?.fetchStatus).toBe("fetching"),
    );
    expect(screen.queryByRole("dialog", { name: en.task.panel })).not.toBeInTheDocument();
    answer();
    expect(await screen.findByLabelText(en.task.title)).toHaveValue("Export PDF");
    expect(screen.queryByText(en.task.gone)).not.toBeInTheDocument();
    expect(router.state.location.search).toEqual({ taskId: "t1" });
  });

  it("follows a task to its new project while its panel is open in the old one", async () => {
    setup();
    const moved = { ...project, id: "p2", key: "INT", name: "Interne" };
    server.use(
      http.get("/api/projects/p2", () => HttpResponse.json(moved)),
      http.get("/api/projects/p2/backlog", () =>
        HttpResponse.json({ sprints: [], backlog: { tasks: [] }, closedSprints: [] }),
      ),
      http.get("/api/projects/p2/columns", () => HttpResponse.json([])),
    );
    const { router, queryClient } = await renderApp("/p/p1/backlog?taskId=t1");
    await screen.findByLabelText(en.task.title);
    queryClient.setQueryData(["projects", "p2"], moved);
    // Moved by someone else, and no signal has said so yet.
    server.use(
      http.get("/api/tasks/t1", () =>
        HttpResponse.json({ ...task, projectId: "p2", title: "Moved" }),
      ),
    );
    await act(() =>
      router.navigate({
        to: "/p/$projectId/backlog",
        params: { projectId: "p2" },
        search: { taskId: "t1" },
      }),
    );
    await waitFor(() => expect(screen.getByLabelText(en.task.title)).toHaveValue("Moved"));
    expect(screen.queryByText(en.task.gone)).not.toBeInTheDocument();
    expect(router.state.location.search).toEqual({ taskId: "t1" });
  });

  it("closes the panel and drops taskId when the task is unknown", async () => {
    setup(404);
    const { router } = await renderApp("/p/p1/backlog?taskId=nope");
    await waitFor(() => expect(router.state.location.search).not.toHaveProperty("taskId"));
    expect(screen.queryByRole("complementary", { name: en.task.panel })).not.toBeInTheDocument();
    expect(await screen.findByRole("link", { name: en.project.tabs.board })).toBeInTheDocument();
  });
});
