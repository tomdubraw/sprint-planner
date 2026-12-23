import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { beforeEach, describe, expect, it } from "vitest";
import en from "../../i18n/en-US.json";
import { capabilityHandlers, project } from "../../test/fixtures";
import { renderApp } from "../../test/render";
import { server } from "../../test/setup";

const other = { ...project, id: "p2", key: "INT", name: "Interne" };

function task(id: string, number: number, title: string, sprintId: string | null) {
  return {
    id,
    projectId: "p1",
    key: `APP-${number}`,
    number,
    title,
    description: null,
    columnId: "c1",
    priority: "high",
    assigneeId: null,
    authorId: "u1",
    sprintId,
    planRank: id,
    boardRank: id,
    startDate: null,
    dueDate: null,
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-01T00:00:00.000Z",
    parent: null,
    subtasks: { total: 0, done: 0 },
    labelIds: [] as string[],
  };
}

function setup(role: "admin" | "reader" = "admin") {
  server.use(
    ...capabilityHandlers(role),
    http.get("/api/workspaces", () =>
      HttpResponse.json([{ id: "w1", name: "Acme", roleKey: role }]),
    ),
    http.get("/api/workspaces/w1/projects", () => HttpResponse.json([project, other])),
    http.get("/api/projects/p1", () => HttpResponse.json(project)),
    http.get("/api/projects/:id", ({ params }) =>
      HttpResponse.json({ ...project, id: params.id, key: "INT", name: "Interne" }),
    ),
    http.get("/api/projects/:id/board", () => HttpResponse.json({ sprint: null, columns: [] })),
    http.get("/api/projects/p1/backlog", () =>
      HttpResponse.json({
        sprints: [
          {
            id: "s1",
            projectId: "p1",
            number: 1,
            name: "Sprint 1",
            goal: null,
            startDate: "2026-12-02",
            endDate: "2026-12-16",
            status: "active",
            startedAt: null,
            closedAt: null,
            tasks: [task("t2", 2, "Formulaire contact", "s1")],
            counts: { total: 1, done: 0 },
          },
        ],
        backlog: { tasks: [task("t3", 3, "Export PDF", null)] },
        closedSprints: [],
      }),
    ),
    http.get("/api/projects/p1/columns", () => HttpResponse.json([])),
    http.get("/api/workspaces/w1/members", () => HttpResponse.json([])),
    http.get("/api/tasks/:id", () =>
      HttpResponse.json({
        ...task("t2", 2, "Formulaire contact", "s1"),
        subtasks: [],
        relations: [],
      }),
    ),
    http.get("/api/tasks/:id/comments", () => HttpResponse.json([])),
  );
}

async function openPalette() {
  await screen.findByRole("navigation", { name: en.shell.nav });
  await userEvent.keyboard("{Control>}k{/Control}");
  return screen.findByPlaceholderText(en.command.placeholder);
}

beforeEach(() => {
  localStorage.clear();
  document.documentElement.classList.remove("dark");
});

describe("command palette", () => {
  it("opens with Ctrl+K, from the sidebar search button, and closes with Escape", async () => {
    setup();
    await renderApp("/p/p1/backlog");
    await openPalette();
    await userEvent.keyboard("{Escape}");
    await waitFor(() =>
      expect(screen.queryByPlaceholderText(en.command.placeholder)).not.toBeInTheDocument(),
    );
    await userEvent.click(screen.getByRole("button", { name: new RegExp(en.shell.search) }));
    expect(await screen.findByPlaceholderText(en.command.placeholder)).toBeInTheDocument();
  });

  it.each(["APP-2", "contact"])("finds the task of the displayed project by %s", async (query) => {
    setup();
    const { router } = await renderApp("/p/p1/backlog");
    const input = await openPalette();
    await userEvent.type(input, query);
    expect(screen.queryByRole("option", { name: /Export PDF/ })).not.toBeInTheDocument();
    await userEvent.click(await screen.findByRole("option", { name: /Formulaire contact/ }));
    await waitFor(() => expect(router.state.location.search).toMatchObject({ taskId: "t2" }));
    expect(screen.queryByPlaceholderText(en.command.placeholder)).not.toBeInTheDocument();
  });

  it("goes to the backlog of a chosen project", async () => {
    setup();
    const { router } = await renderApp("/p/p1/backlog");
    await openPalette();
    await userEvent.click(await screen.findByRole("option", { name: /Interne/ }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/p/p2/backlog"));
  });

  it("navigates with the Go to board action", async () => {
    setup();
    const { router } = await renderApp("/p/p1/backlog");
    await openPalette();
    await userEvent.click(await screen.findByRole("option", { name: en.command.goBoard }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/p/p1/board"));
  });

  it("opens the backlog quick create with Create a task", async () => {
    setup();
    const { router } = await renderApp("/p/p1/board");
    await openPalette();
    await userEvent.click(await screen.findByRole("option", { name: en.command.createTask }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/p/p1/backlog"));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByLabelText(en.backlog.newTaskTitle)).toBeInTheDocument();
    await waitFor(() =>
      expect((router.state.location.search as { newTask?: boolean }).newTask).toBeUndefined(),
    );
  });

  it("toggles the theme", async () => {
    setup();
    await renderApp("/p/p1/backlog");
    await openPalette();
    await userEvent.click(await screen.findByRole("option", { name: en.command.toggleTheme }));
    await waitFor(() => expect(document.documentElement).toHaveClass("dark"));
    expect(localStorage.getItem("sp.theme")).toBe("dark");
  });

  it("hides Create a task without task.create_backlog", async () => {
    setup("reader");
    await renderApp("/p/p1/backlog");
    await openPalette();
    await screen.findByRole("option", { name: en.command.goBoard });
    expect(screen.queryByRole("option", { name: en.command.createTask })).not.toBeInTheDocument();
  });

  it("offers no task nor project actions outside a project", async () => {
    setup();
    await renderApp("/w/w1");
    await openPalette();
    await screen.findByRole("option", { name: /Interne/ });
    expect(screen.queryByRole("option", { name: en.command.goBoard })).not.toBeInTheDocument();
    expect(screen.getByRole("option", { name: en.command.toggleTheme })).toBeInTheDocument();
  });
});
