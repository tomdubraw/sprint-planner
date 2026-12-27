import { fireEvent, screen, waitFor, within } from "@testing-library/react";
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

const found = {
  id: "t2",
  key: "APP-2",
  title: "Formulaire contact",
  projectId: "p1",
  projectName: "App",
  done: false,
};

/** Texts the workspace search was asked for. */
let searches: string[] = [];

/** The workspace search answers what `answer` gives for the text. */
function searchAnswers(answer: (q: string) => Response | Promise<Response>, workspaceId = "w1") {
  server.use(
    http.get(`/api/workspaces/${workspaceId}/tasks/search`, ({ request }) => {
      const q = new URL(request.url).searchParams.get("q") ?? "";
      searches.push(q);
      return answer(q);
    }),
  );
}

function setup(role: "admin" | "reader" = "admin") {
  searches = [];
  searchAnswers(() => HttpResponse.json([found]));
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

  it("lists what the server found in the workspace and opens the chosen task", async () => {
    setup();
    const { router } = await renderApp("/p/p1/backlog");
    const input = await openPalette();
    await userEvent.type(input, "contact");
    const option = await screen.findByRole("option", { name: /Formulaire contact/ });
    expect(option).toHaveTextContent("APP-2");
    expect(option).toHaveTextContent("App");
    // In the displayed backlog, but not in the server's answer.
    expect(screen.queryByRole("option", { name: /Export PDF/ })).not.toBeInTheDocument();
    await userEvent.click(option);
    await waitFor(() => expect(router.state.location.search).toMatchObject({ taskId: "t2" }));
    expect(router.state.location.pathname).toBe("/p/p1/backlog");
    expect(screen.queryByPlaceholderText(en.command.placeholder)).not.toBeInTheDocument();
  });

  it("opens a task of another project in the backlog of that project", async () => {
    setup();
    searchAnswers(() =>
      HttpResponse.json([{ ...found, id: "t9", key: "INT-9", projectId: "p2", title: "Paie" }]),
    );
    server.use(
      http.get("/api/tasks/t9", () =>
        HttpResponse.json({
          ...task("t9", 9, "Paie", null),
          projectId: "p2",
          subtasks: [],
          relations: [],
        }),
      ),
    );
    const { router } = await renderApp("/p/p1/board");
    fireEvent.change(await openPalette(), { target: { value: "paie" } });
    await screen.findByRole("option", { name: /Paie/ });
    // The first result is selected: Enter is enough.
    await userEvent.keyboard("{Enter}");
    await waitFor(() => expect(router.state.location.pathname).toBe("/p/p2/backlog"));
    expect(router.state.location.search).toEqual({ taskId: "t9" });
  });

  it("asks the server once the typing pauses for 200 ms", async () => {
    setup();
    let askedAt = 0;
    searchAnswers(() => {
      askedAt = performance.now();
      return HttpResponse.json([found]);
    });
    await renderApp("/p/p1/backlog");
    const input = await openPalette();
    fireEvent.change(input, { target: { value: "con" } });
    fireEvent.change(input, { target: { value: " contact " } });
    const typedAt = performance.now();
    await screen.findByRole("option", { name: /Formulaire contact/ });
    expect(searches).toEqual(["contact"]);
    // A timer may fire a fraction of a millisecond early.
    expect(askedAt - typedAt).toBeGreaterThanOrEqual(195);
  });

  it("keeps every server result, in its order, while projects and actions are filtered", async () => {
    setup();
    searchAnswers(() =>
      HttpResponse.json([
        { ...found, id: "t8", key: "APP-8", title: "Zone client", done: true },
        { ...found, id: "t7", key: "APP-7", title: "Accueil" },
      ]),
    );
    await renderApp("/p/p1/backlog");
    // Matches no title: only the server knows why it found these.
    fireEvent.change(await openPalette(), { target: { value: "interne" } });
    await screen.findByRole("option", { name: /Zone client/ });
    expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual([
      expect.stringContaining("Interne"),
      expect.stringContaining("Zone client"),
      expect.stringContaining("Accueil"),
    ]);
    expect(screen.getByRole("option", { name: /Zone client/ })).toHaveTextContent(
      en.relations.done,
    );
    expect(screen.getByRole("option", { name: /Accueil/ })).not.toHaveTextContent(
      en.relations.done,
    );
  });

  it("never shows a late answer for an older text", async () => {
    setup();
    let answerOld = () => {};
    let answerNew = () => {};
    searchAnswers(async (q) => {
      await new Promise<void>((resolve) => {
        if (q === "old") answerOld = resolve;
        else answerNew = resolve;
      });
      return HttpResponse.json([{ ...found, id: q, title: `Result of ${q}` }]);
    });
    const { queryClient } = await renderApp("/p/p1/backlog");
    const input = await openPalette();
    fireEvent.change(input, { target: { value: "old" } });
    await waitFor(() => expect(searches).toEqual(["old"]));
    fireEvent.change(input, { target: { value: "new" } });
    answerOld();
    await waitFor(() =>
      expect(queryClient.getQueryData(["workspaces", "w1", "task-search", "old"])).toBeDefined(),
    );
    expect(screen.queryByRole("option", { name: /Result of old/ })).not.toBeInTheDocument();
    expect(screen.getByText(en.common.loading)).toBeInTheDocument();
    expect(screen.queryByText(en.command.empty)).not.toBeInTheDocument();
    await waitFor(() => expect(searches).toEqual(["old", "new"]));
    expect(screen.queryByRole("option", { name: /Result of old/ })).not.toBeInTheDocument();
    answerNew();
    expect(await screen.findByRole("option", { name: /Result of new/ })).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: /Result of old/ })).not.toBeInTheDocument();
    expect(screen.queryByText(en.common.loading)).not.toBeInTheDocument();
  });

  it("says a failed search, and does not call it an empty result", async () => {
    setup();
    searchAnswers((q) =>
      q === "zzz" ? HttpResponse.json([]) : HttpResponse.json({}, { status: 500 }),
    );
    await renderApp("/p/p1/backlog");
    const input = await openPalette();
    fireEvent.change(input, { target: { value: "xqx" } });
    expect(await screen.findByRole("alert")).toHaveTextContent(en.relations.searchError);
    expect(screen.queryByText(en.command.empty)).not.toBeInTheDocument();
    fireEvent.change(input, { target: { value: "zzz" } });
    expect(await screen.findByText(en.command.empty)).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("never replays an earlier answer: access may have been withdrawn since", async () => {
    setup();
    await renderApp("/p/p1/backlog");
    const input = await openPalette();
    fireEvent.change(input, { target: { value: "contact" } });
    await screen.findByRole("option", { name: /Formulaire contact/ });
    fireEvent.change(input, { target: { value: "other" } });
    await waitFor(() => expect(searches).toEqual(["contact", "other"]));
    let refuse = () => {};
    searchAnswers(async () => {
      await new Promise<void>((resolve) => {
        refuse = resolve;
      });
      return HttpResponse.json({}, { status: 404 });
    });
    searches = [];
    fireEvent.change(input, { target: { value: "contact" } });
    await waitFor(() => expect(searches).toEqual(["contact"]));
    expect(screen.queryByRole("option", { name: /Formulaire contact/ })).not.toBeInTheDocument();
    expect(screen.getByText(en.common.loading)).toBeInTheDocument();
    refuse();
    expect(await screen.findByRole("alert")).toHaveTextContent(en.relations.searchError);
    expect(screen.queryByRole("option", { name: /Formulaire contact/ })).not.toBeInTheDocument();
  });

  it("names its field and list, and announces the wait, then the number of tasks", async () => {
    setup();
    await renderApp("/p/p1/backlog");
    await openPalette();
    const input = screen.getByRole("combobox", { name: en.common.commandTitle });
    expect(screen.getByRole("listbox", { name: en.common.commandTitle })).toBeInTheDocument();
    const status = within(screen.getByRole("dialog")).getByRole("status");
    expect(status).toBeEmptyDOMElement();
    fireEvent.change(input, { target: { value: "contact" } });
    expect(status).toHaveTextContent(en.common.loading);
    await waitFor(() => expect(status).toHaveTextContent("1 task found"));
    searchAnswers(() => HttpResponse.json([]));
    fireEvent.change(input, { target: { value: "zzz" } });
    await waitFor(() => expect(status).toHaveTextContent("0 tasks found"));
  });

  it("cuts a pasted text to the 100 characters the search accepts", async () => {
    setup();
    await renderApp("/p/p1/backlog");
    await userEvent.click(await openPalette());
    await userEvent.paste("a".repeat(120));
    await waitFor(() => expect(searches).toEqual(["a".repeat(100)]));
  });

  it("without text asks nothing and lists no task", async () => {
    setup();
    await renderApp("/p/p1/backlog");
    const input = await openPalette();
    await screen.findByRole("option", { name: /Interne/ });
    fireEvent.change(input, { target: { value: "contact" } });
    await screen.findByRole("option", { name: /Formulaire contact/ });
    fireEvent.change(input, { target: { value: "  " } });
    expect(screen.queryByRole("option", { name: /APP-/ })).not.toBeInTheDocument();
    expect(screen.queryByText(en.command.tasks)).not.toBeInTheDocument();
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(searches).toEqual(["contact"]);
  });

  it("outside a workspace searches the last one visited, and names it", async () => {
    setup();
    localStorage.setItem("sp.lastWorkspace", "w1");
    await renderApp("/workspaces");
    const input = await openPalette();
    const dialog = screen.getByRole("dialog");
    expect(await within(dialog).findByText(/Acme/)).toBeInTheDocument();
    expect(await screen.findByRole("option", { name: /Interne/ })).toBeInTheDocument();
    fireEvent.change(input, { target: { value: "contact" } });
    expect(await screen.findByRole("option", { name: /Formulaire contact/ })).toBeInTheDocument();
  });

  it("does not search a last workspace that is no longer accessible", async () => {
    setup();
    searchAnswers(() => HttpResponse.json([found]), "gone");
    localStorage.setItem("sp.lastWorkspace", "gone");
    await renderApp("/workspaces");
    fireEvent.change(await openPalette(), { target: { value: "contact" } });
    expect(await screen.findByText(en.command.empty)).toBeInTheDocument();
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(searches).toEqual([]);
  });

  it("in a workspace searches that one, whatever the last one visited, and does not name it", async () => {
    setup();
    localStorage.setItem("sp.lastWorkspace", "w2");
    await renderApp("/w/w1");
    fireEvent.change(await openPalette(), { target: { value: "contact" } });
    await screen.findByRole("option", { name: /Formulaire contact/ });
    expect(within(screen.getByRole("dialog")).queryByText(/Acme/)).not.toBeInTheDocument();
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
